import { Hono } from "hono";
import { addDays, isLocked } from "../shared/week";
import type { AppEnv, Env } from "./env";

const SITE = "https://quittah.com";
const FROM = { email: "reminders@quittah.com", name: "Quittah" };
/** Players with no logging activity for this many days stop getting reminders. */
const ACTIVE_WINDOW_DAYS = 14;

// Reminder windows in the player's local time. The cron runs every 15 minutes and
// reminder_log dedupes, so a window only needs to be wide enough to survive a skipped run.
const EVENING = { from: 20 * 60 + 30, until: 23 * 60 }; // 8:30pm–11pm, about today
const MORNING = { from: 9 * 60, until: 11 * 60 + 30 }; // 9am–11:30am, about yesterday (locks at midnight tonight)

export type ReminderKind = "evening" | "morning";

export interface LocalClock {
  date: string;
  /** Minutes since local midnight. */
  minutes: number;
}

export function localClock(now: Date, timeZone: string): LocalClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

/**
 * Which reminder, if any, a player should get right now.
 * `checkedIn` holds the local dates the player has already logged.
 */
export function dueReminder(
  clock: LocalClock,
  startDate: string,
  checkedIn: Set<string>,
): { kind: ReminderKind; date: string } | null {
  const inWindow = (w: { from: number; until: number }) => clock.minutes >= w.from && clock.minutes < w.until;
  if (inWindow(EVENING) && clock.date >= startDate && !checkedIn.has(clock.date)) {
    return { kind: "evening", date: clock.date };
  }
  const yesterday = addDays(clock.date, -1);
  if (
    inWindow(MORNING) &&
    yesterday >= startDate &&
    !checkedIn.has(yesterday) &&
    !isLocked(yesterday, { date: clock.date })
  ) {
    return { kind: "morning", date: yesterday };
  }
  return null;
}

interface Candidate {
  id: string;
  name: string;
  email: string;
  timezone: string;
  start_date: string;
  unsubscribe_token: string;
}

/**
 * Which reminder a player should get right now, if any, and for which leagues. Each league is logged
 * separately, so a reminder goes out when any league that day is still unlogged; leagues only count from the
 * day the player joined them.
 */
export function dueLeagueReminder(
  clock: LocalClock,
  startDate: string,
  leagues: { id: string; name: string; joined: string; logged: Set<string> }[],
): { kind: ReminderKind; date: string; leagues: string[]; leagueId: string } | null {
  let due: { kind: ReminderKind; date: string; leagues: string[]; leagueId: string } | null = null;
  for (const l of leagues) {
    const r = dueReminder(clock, l.joined > startDate ? l.joined : startDate, l.logged);
    if (!r) continue;
    // The email's link opens the first league that still needs logging.
    if (!due) due = { ...r, leagues: [l.name], leagueId: l.id };
    else if (due.kind === r.kind && due.date === r.date) due.leagues.push(l.name);
  }
  return due;
}

/** Cron entry point: email every active, opted-in player with a league that still needs logging. */
export async function sendDueReminders(env: Env, at = new Date()): Promise<{ sent: number; failed: number }> {
  const since = addDays(at.toISOString().slice(0, 10), -ACTIVE_WINDOW_DAYS);
  const recentCutoff = at.getTime() - ACTIVE_WINDOW_DAYS * 86_400_000;
  const [usersRes, leaguesRes, loggedRes] = await env.DB.batch([
    // "Active" = logged something recently, or signed up recently.
    env.DB.prepare(
      `SELECT id, COALESCE(display_name, name) AS name, email, timezone, start_date, unsubscribe_token FROM users
       WHERE reminders_enabled = 1 AND timezone IS NOT NULL AND start_date IS NOT NULL AND unsubscribe_token IS NOT NULL
         AND (created_at >= ? OR EXISTS (SELECT 1 FROM entries e WHERE e.user_id = users.id AND e.date >= ?))`,
    ).bind(recentCutoff, since),
    env.DB.prepare(
      "SELECT m.user_id, m.league_id, m.joined_at, l.name FROM league_members m JOIN leagues l ON l.id = m.league_id",
    ),
    env.DB.prepare("SELECT DISTINCT user_id, league_id, date FROM entries WHERE date >= ? AND league_id IS NOT NULL").bind(
      addDays(since, 12),
    ),
  ]);
  const logged = new Map<string, Set<string>>();
  for (const row of loggedRes.results as { user_id: string; league_id: string; date: string }[]) {
    const key = `${row.user_id}|${row.league_id}`;
    if (!logged.has(key)) logged.set(key, new Set());
    logged.get(key)!.add(row.date);
  }
  const memberships = new Map<string, { league_id: string; joined_at: number; name: string }[]>();
  for (const row of leaguesRes.results as { user_id: string; league_id: string; joined_at: number; name: string }[]) {
    if (!memberships.has(row.user_id)) memberships.set(row.user_id, []);
    memberships.get(row.user_id)!.push(row);
  }

  let sent = 0;
  let failed = 0;
  for (const user of usersRes.results as unknown as Candidate[]) {
    const leagues = (memberships.get(user.id) ?? []).map((m) => ({
      id: m.league_id,
      name: m.name,
      joined: localClock(new Date(m.joined_at), user.timezone).date,
      logged: logged.get(`${user.id}|${m.league_id}`) ?? new Set<string>(),
    }));
    const due = dueLeagueReminder(localClock(at, user.timezone), user.start_date, leagues);
    if (!due) continue;
    // Claim the reminder first so overlapping runs can't double-send.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO reminder_log (user_id, date, kind, sent_at) VALUES (?, ?, ?, ?)",
    )
      .bind(user.id, due.date, due.kind, at.getTime())
      .run();
    if (claim.meta.changes === 0) continue;
    try {
      // Naming leagues only helps when there's more than one.
      await env.EMAIL.send(reminderEmail(user, due.kind, leagues.length > 1 ? due.leagues : [], due.leagueId));
      sent++;
    } catch (err) {
      failed++;
      console.error("reminder send failed", { user: user.id, kind: due.kind, error: String(err) });
      // Release the claim so the next run can retry within the window.
      await env.DB.prepare("DELETE FROM reminder_log WHERE user_id = ? AND date = ? AND kind = ?")
        .bind(user.id, due.date, due.kind)
        .run();
    }
  }
  if (sent || failed) console.log("reminders", { sent, failed });
  return { sent, failed };
}

/** "Book Club", "Book Club and Default", "A, B, and C". */
function listNames(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

export function reminderEmail(
  user: Pick<Candidate, "name" | "email" | "unsubscribe_token">,
  kind: ReminderKind,
  /** Leagues still to log, when the player is in more than one. */
  leagues: string[] = [],
  /** The league the link opens on Home. */
  leagueId?: string,
) {
  const first = user.name.trim().split(/\s+/)[0] || "there";
  const unsubscribe = `${SITE}/email/unsubscribe?t=${user.unsubscribe_token}`;
  const params = new URLSearchParams();
  if (leagueId) params.set("league", leagueId);
  if (kind === "morning") params.set("day", "yesterday");
  const query = params.toString();
  const link = `${SITE}/${query ? `?${query}` : ""}`;
  const subject = kind === "evening" ? "Log your day on Quittah" : "Yesterday isn’t logged yet. You have until midnight";
  const where = leagues.length ? ` in ${listNames(leagues)}` : "";
  const lead =
    kind === "evening"
      ? `You haven’t logged today${where} yet. Take a few seconds to record your day.`
      : `Yesterday still isn’t logged${where}. You can add to it until midnight tonight.`;
  const button = kind === "evening" ? "Log today" : "Log yesterday";

  const text = `Hi ${first},

${lead}

${button}: ${link}

You're getting this because reminders are on for your Quittah account.
Turn them off: ${unsubscribe}`;

  const html = `<!doctype html>
<html><body style="margin:0;background:#16142e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#fbf1dc">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#16142e;padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#221f45;border:1px solid #3a3566;border-radius:18px;padding:28px">
        <tr><td style="padding-bottom:16px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="padding-right:8px;vertical-align:middle"><img src="${SITE}/phoenix-240.png" width="32" height="32" alt="" style="display:block;border:0"></td>
            <td style="font-size:22px;font-weight:900;color:#ffc53d;vertical-align:middle">Quittah</td>
          </tr></table>
        </td></tr>
        <tr><td style="font-size:16px;line-height:1.5;padding-bottom:8px">Hi ${escapeHtml(first)},</td></tr>
        <tr><td style="font-size:16px;line-height:1.5;padding-bottom:24px">${escapeHtml(lead)}</td></tr>
        <tr><td>
          <a href="${link}" style="display:inline-block;background:#ffc53d;color:#2a1300;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:999px">${button}</a>
        </td></tr>
      </table>
      <p style="max-width:480px;font-size:12px;line-height:1.5;color:#b3abcf;margin:16px 0 0">
        You’re getting this because reminders are on for your Quittah account.
        <a href="${unsubscribe}" style="color:#b3abcf">Turn off reminders</a>.
      </p>
    </td></tr>
  </table>
</body></html>`;

  return {
    to: user.email,
    from: FROM,
    subject,
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${unsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

// ---- Unsubscribe (token links from emails; no sign-in needed) ----

export const emailRoutes = new Hono<AppEnv>();

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Quittah</title><link rel="icon" href="/favicon.png" type="image/png">
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#16142e;color:#fbf1dc;font-family:system-ui,sans-serif;padding:24px}
.c{max-width:420px;background:#221f45;border:1px solid #3a3566;border-radius:18px;padding:28px;text-align:center}
h1{color:#ffc53d;font-size:1.4rem;margin:0 0 10px}p{color:#b3abcf;line-height:1.5}a{color:#ffc53d}
button{font:inherit;font-weight:800;border:0;border-radius:999px;padding:12px 22px;background:#ffc53d;color:#2a1300;cursor:pointer}</style></head>
<body><div class="c">${body}</div></body></html>`;
}

async function unsubscribe(
  env: Env,
  token: string | undefined,
  column: "reminders_enabled" | "weekly_summary_enabled" = "reminders_enabled",
): Promise<boolean> {
  if (!token || !/^[0-9a-f]{32}$/.test(token)) return false;
  const res = await env.DB.prepare(`UPDATE users SET ${column} = 0 WHERE unsubscribe_token = ?`).bind(token).run();
  return res.meta.changes > 0;
}

// The link shows a confirmation button, so link scanners that prefetch URLs don't unsubscribe people.
emailRoutes.get("/unsubscribe", (c) => {
  const token = c.req.query("t") ?? "";
  if (!/^[0-9a-f]{32}$/.test(token)) return c.html(page("Link not valid", "<h1>Link not valid</h1><p>This unsubscribe link is incomplete.</p>"), 400);
  return c.html(
    page(
      "Turn off reminders",
      `<h1>Turn off reminder emails?</h1><p>You’ll stop getting “log your day” emails. You can turn them back on anytime in Settings.</p>
       <form method="post" action="/email/unsubscribe?t=${token}"><button type="submit">Turn off reminders</button></form>`,
    ),
  );
});

// Handles both the confirmation form and RFC 8058 one-click unsubscribe from mail clients.
emailRoutes.post("/unsubscribe", async (c) => {
  const ok = await unsubscribe(c.env, c.req.query("t"));
  if (!ok) return c.html(page("Link not valid", "<h1>Link not valid</h1><p>We couldn’t find that subscription.</p>"), 404);
  return c.html(
    page(
      "Reminders off",
      `<h1>Reminders are off</h1><p>You won’t get any more reminder emails. Changed your mind? Turn them back on in <a href="/settings">Settings</a>.</p>`,
    ),
  );
});

// The weekly summary has its own link, so turning it off leaves daily reminders alone (and the other way round).
emailRoutes.get("/unsubscribe-summary", (c) => {
  const token = c.req.query("t") ?? "";
  if (!/^[0-9a-f]{32}$/.test(token)) return c.html(page("Link not valid", "<h1>Link not valid</h1><p>This unsubscribe link is incomplete.</p>"), 400);
  return c.html(
    page(
      "Turn off weekly summaries",
      `<h1>Turn off weekly summaries?</h1><p>You’ll stop getting the Monday recap of your week. You can turn it back on anytime in Settings.</p>
       <form method="post" action="/email/unsubscribe-summary?t=${token}"><button type="submit">Turn off weekly summaries</button></form>`,
    ),
  );
});

emailRoutes.post("/unsubscribe-summary", async (c) => {
  const ok = await unsubscribe(c.env, c.req.query("t"), "weekly_summary_enabled");
  if (!ok) return c.html(page("Link not valid", "<h1>Link not valid</h1><p>We couldn’t find that subscription.</p>"), 404);
  return c.html(
    page(
      "Weekly summaries off",
      `<h1>Weekly summaries are off</h1><p>You won’t get any more Monday recaps. Changed your mind? Turn them back on in <a href="/settings">Settings</a>.</p>`,
    ),
  );
});
