import { ACTIVITY_BY_TYPE, ACTIVITY_GROUPS, WEEKLY_START_POINTS, isActivityType, pointsFor } from "../shared/rules";
import { addDays, summarizeWeek, type PlayerData } from "../shared/week";
import type { Env } from "./env";
import type { LocalClock } from "./reminders";

const SITE = "https://quittah.com";
const FROM = { email: "reminders@quittah.com", name: "Quittah" };
export const SUMMARY_MODEL = "@cf/openai/gpt-oss-120b";
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Monday, 10am–12:30pm local: the window for last week's summary. The cron runs every 15 minutes. */
const WINDOW = { from: 10 * 60, until: 12 * 60 + 30 };

/** If it's summary time for this player, the Monday that started the week to summarize. */
export function dueWeeklySummary(clock: LocalClock): string | null {
  const weekday = new Date(`${clock.date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  if (weekday !== 1 || clock.minutes < WINDOW.from || clock.minutes >= WINDOW.until) return null;
  return addDays(clock.date, -7);
}

export interface WeekFacts {
  weekStart: string;
  weekEnd: string;
  /** Activity points for the week (built-in activities, before the weekly 500). */
  points: number;
  /** The same for the week before, or null if the player hadn't started yet. */
  previousPoints: number | null;
  daysLogged: number;
  days: { day: string; points: number; logged: boolean }[];
  activities: { label: string; group: string; count: number; points: number }[];
  /** League-only activities, by name. They count only in their league, so no points here. */
  leagueActivities: { label: string; count: number }[];
  /** Each league, as of the week's last day: the season the player was in, their score in it, and their rank. */
  leagues: { name: string; season: number; seasonEnded: boolean; score: number; rank: number | null; of: number }[];
}

/**
 * The facts a summary is written from. `data` is the player's full log; `customLabels` maps
 * custom activity types ("custom:<id>") to their names.
 */
export function weekFacts(opts: {
  data: PlayerData;
  weekStart: string;
  today: string;
  customLabels: Map<string, string>;
  leagues: WeekFacts["leagues"];
}): WeekFacts {
  const { data, weekStart, today, customLabels } = opts;
  const now = { date: today, hour: 12 };
  const week = summarizeWeek(weekStart, data, now);
  const prevStart = addDays(weekStart, -7);
  const previous = addDays(prevStart, 6) >= data.startDate ? summarizeWeek(prevStart, data, now) : null;

  const totals = new Map<string, { count: number; points: number }>();
  for (const d of week.days) {
    for (const [type, n] of Object.entries(d.counts)) {
      if (!n) continue;
      const t = totals.get(type) ?? { count: 0, points: 0 };
      t.count += n;
      if (isActivityType(type)) t.points += pointsFor(type, n, d.date);
      totals.set(type, t);
    }
  }
  const groupLabel = (g: string) => ACTIVITY_GROUPS.find((x) => x.group === g)?.label ?? g;
  const activities = [...totals]
    .filter(([type]) => isActivityType(type))
    .map(([type, t]) => {
      const def = ACTIVITY_BY_TYPE[type as keyof typeof ACTIVITY_BY_TYPE];
      return { label: def.label, group: groupLabel(def.group), count: t.count, points: t.points };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const leagueActivities = [...totals]
    .filter(([type]) => customLabels.has(type))
    .map(([type, t]) => ({ label: customLabels.get(type)!, count: t.count }))
    .sort((a, b) => b.count - a.count);

  return {
    weekStart,
    weekEnd: addDays(weekStart, 6),
    points: week.total - WEEKLY_START_POINTS,
    previousPoints: previous ? previous.total - WEEKLY_START_POINTS : null,
    daysLogged: week.days.filter((d) => d.checkedIn).length,
    days: week.days.map((d, i) => ({ day: DAY_NAMES[i], points: d.points, logged: d.checkedIn })),
    activities,
    leagueActivities,
    leagues: opts.leagues,
  };
}

const INSTRUCTIONS = `You write the weekly recap email for Quittah, a harm reduction game. Every log means the player did that activity that day.
- "Cut Back" activities (alcoholic drinks, restaurant meals, social media) cost points each time they're logged. Logging one means the player did it, so never describe a logged Cut Back activity as cutting back or a reduction; a low count compared with the week before is the win.
- "In Moderation" activities (red wine, THC) earn points for the first one of a day and cost points for each one after.
- "Do More" activities (exercise, sleep, reading, hobbies, chores, healthcare, salads, intimacy) earn points.
Everyone also gets 500 points every Monday; that bonus isn't part of the activity points below.

Write a short, warm recap of the player's week from the facts given, in the second person.
- About 100 to 150 words, in two short paragraphs, then one line that starts with "This week, try:" and gives one small, concrete suggestion.
- Notice what went well first. Mention trends against the week before when it helps.
- Use only the facts and totals given. Never add up or compute numbers yourself, and don't invent reasons.
- Be encouraging and matter-of-fact. Never shame, scold, moralize, or diagnose. No medical, legal, or drug-use advice beyond gentle, general encouragement.
- Plain text only: no greeting, no sign-off, no markdown, no emoji, no headings, no bullet points.`;

/** The facts as the model sees them: activity counts and points only, no names, emails, or league names. */
export function factsPrompt(f: WeekFacts): string {
  const lines = [
    `Week: ${f.weekStart} to ${f.weekEnd}.`,
    `Days logged: ${f.daysLogged} of 7.`,
    `Activity points this week: ${f.points}.`,
    f.previousPoints === null ? "No week before to compare with (new player)." : `Activity points the week before: ${f.previousPoints}.`,
    `Points by day: ${f.days.map((d) => `${d.day} ${d.logged ? d.points : "not logged"}`).join(", ")}.`,
  ];
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const earned = f.activities.filter((a) => a.points > 0);
  const lost = f.activities.filter((a) => a.points < 0);
  const even = f.activities.filter((a) => a.points === 0);
  const list = (xs: WeekFacts["activities"]) =>
    xs.map((a) => `${a.label} (${a.group}): logged ${a.count} time${a.count === 1 ? "" : "s"}, ${signed(a.points)} points`).join("; ");
  if (!f.activities.length) lines.push("No activities logged.");
  if (earned.length) {
    lines.push(`Points earned: ${signed(earned.reduce((n, a) => n + a.points, 0))} in total, from ${list(earned)}.`);
  }
  if (lost.length) lines.push(`Points lost: ${lost.reduce((n, a) => n + a.points, 0)} in total, from ${list(lost)}.`);
  if (even.length) lines.push(`Logged with no net points: ${list(even)}.`);
  if (f.leagueActivities.length) {
    // Their names are written by commissioners, so only the count goes to the model.
    lines.push(`League-only activities logged: ${f.leagueActivities.reduce((n, a) => n + a.count, 0)} times.`);
  }
  return lines.join("\n");
}

/** Pull the text out of a Workers AI response (Responses or Chat Completions shape). */
function responseText(out: unknown): string | null {
  const o = out as {
    output_text?: string;
    response?: string;
    choices?: { message?: { content?: string | null } }[];
    output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  };
  if (typeof o?.output_text === "string" && o.output_text.trim()) return o.output_text;
  if (typeof o?.response === "string" && o.response.trim()) return o.response;
  const chat = o?.choices?.[0]?.message?.content;
  if (typeof chat === "string" && chat.trim()) return chat;
  const parts = (o?.output ?? [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((c) => c.type === "output_text" && typeof c.text === "string")
    .map((c) => c.text!);
  return parts.length ? parts.join("\n") : null;
}

/** Clean model output into plain paragraphs, or null if it doesn't look usable. */
export function cleanSummary(text: string): string | null {
  const cleaned = text
    .replace(/\r/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (cleaned.length < 40) return null;
  return cleaned.length > 1500 ? `${cleaned.slice(0, 1500).replace(/\s+\S*$/, "")}…` : cleaned;
}

/** Ask Workers AI for the recap. Returns null on any failure, so the caller can fall back. */
export async function aiSummary(env: Env, facts: WeekFacts): Promise<string | null> {
  try {
    const out = await env.AI.run(SUMMARY_MODEL, {
      instructions: INSTRUCTIONS,
      input: factsPrompt(facts),
      reasoning: { effort: "low" },
      max_output_tokens: 1200,
    });
    const text = responseText(out);
    return text ? cleanSummary(text) : null;
  } catch (err) {
    console.error("weekly summary AI failed", String(err));
    return null;
  }
}

/** A plain recap from the numbers, used when the AI isn't available. */
export function fallbackSummary(f: WeekFacts): string {
  if (f.daysLogged === 0) {
    return "You didn't log any days last week. A fresh week starts today, with 500 new points.\n\nThis week, try: log tonight, even if it's just one thing.";
  }
  const trend =
    f.previousPoints === null
      ? ""
      : f.points > f.previousPoints
        ? ` That's up from ${f.previousPoints} the week before.`
        : f.points < f.previousPoints
          ? ` The week before you had ${f.previousPoints}.`
          : " The same as the week before.";
  const top = f.activities.filter((a) => a.points > 0).slice(0, 2).map((a) => a.label.toLowerCase());
  const best = top.length ? ` Your biggest wins came from ${top.join(" and ")}.` : "";
  return `You logged ${f.daysLogged} of 7 days and earned ${f.points >= 0 ? "" : "a net "}${f.points} activity points.${trend}${best}\n\nThis week, try: log every day, even the quiet ones.`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** League names can be up to 60 characters; keep the stats table's label column short. */
export function shortName(name: string, max = 28): string {
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

function formatRange(from: string, to: string): string {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${fmt(from)} – ${fmt(to)}`;
}

export function summaryEmail(
  user: { name: string; email: string; unsubscribe_token: string },
  facts: WeekFacts,
  summary: string,
) {
  const first = user.name.trim().split(/\s+/)[0] || "there";
  const unsubscribe = `${SITE}/email/unsubscribe-summary?t=${user.unsubscribe_token}`;
  const range = formatRange(facts.weekStart, facts.weekEnd);
  const subject = `Your Week As A Quittah: ${range}`;
  const paragraphs = summary.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const stats: [string, string][] = [
    ["Activity points", signed(facts.points)],
    ...(facts.previousPoints !== null ? ([["Week before", signed(facts.previousPoints)]] as [string, string][]) : []),
    ["Days logged", `${facts.daysLogged} of 7`],
    // e.g. "Book Club · Season 2: 1,250 · 2nd of 5", or "… Season 1 final" when the season ended that Sunday.
    ...facts.leagues.map((l): [string, string] => [
      `${shortName(l.name)} · Season ${l.season}${l.seasonEnded ? " final" : ""}`,
      `${l.score.toLocaleString("en-US")}${l.rank !== null ? ` · ${ordinal(l.rank)} of ${l.of}` : ""}`,
    ]),
  ];

  const text = `Hi ${first},

Here's your week, ${range}.

${paragraphs.join("\n\n")}

${stats.map(([k, v]) => `${k}: ${v}`).join("\n")}

Open Quittah: ${SITE}/

This recap was written by AI from the activities you logged.
Turn off weekly summaries: ${unsubscribe}`;

  const statRows = stats
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#b3abcf;font-size:14px;word-break:break-word">${escapeHtml(k)}</td><td align="right" style="padding:6px 0;font-weight:800;font-size:14px;color:#fbf1dc;white-space:nowrap">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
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
        <tr><td style="font-size:13px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#b3abcf;padding-bottom:6px">Your week · ${escapeHtml(range)}</td></tr>
        <tr><td style="font-size:16px;line-height:1.5;padding-bottom:12px">Hi ${escapeHtml(first)},</td></tr>
        ${paragraphs.map((p) => `<tr><td style="font-size:16px;line-height:1.55;padding-bottom:12px">${escapeHtml(p)}</td></tr>`).join("\n        ")}
        <tr><td style="padding:8px 0 20px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #3a3566;border-bottom:1px solid #3a3566">${statRows}</table>
        </td></tr>
        <tr><td align="center" style="text-align:center">
          <a href="${SITE}/" style="display:inline-block;background:#ffc53d;color:#2a1300;font-weight:800;text-decoration:none;padding:12px 22px;border-radius:999px">Open Quittah</a>
        </td></tr>
      </table>
      <p style="max-width:480px;font-size:12px;line-height:1.5;color:#b3abcf;margin:16px 0 0">
        This recap was written by AI from the activities you logged.
        <a href="${unsubscribe}" style="color:#b3abcf">Turn off weekly summaries</a>.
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
