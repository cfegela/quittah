import { ACTIVITY_BY_TYPE, ACTIVITY_GROUPS, WEEKLY_START_POINTS, isActivityType, pointsFor, type ActivityType } from "../shared/rules";
import { customPoints, type CustomActivity } from "../shared/custom";
import type { PersonalFlag } from "../shared/personal";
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

/** One league's week for one player. Each league is scored and summarized separately. */
export interface WeekFacts {
  weekStart: string;
  weekEnd: string;
  /** Activity points for the week in this league (its counted activities, before the weekly 500). */
  points: number;
  /** The same for the week before, or null if the player hadn't started yet. */
  previousPoints: number | null;
  daysLogged: number;
  days: { day: string; points: number; logged: boolean }[];
  activities: { label: string; group: string; count: number; points: number }[];
  /** This league's custom activities, by name, with their points. */
  leagueActivities: { label: string; count: number; points: number }[];
  /** The league as of the week's last day: the season the player was in, their score in it, and their rank. */
  league: LeagueStanding;
  /** The player's personal flags, on one section only (they belong to no league), so the recap mentions them once. */
  personal?: PersonalWeek | null;
}

/** A player's personal (unscored) activities over the week: counts by flag, and by activity for the email. */
export interface PersonalWeek {
  green: { count: number; previous: number };
  red: { count: number; previous: number };
  /** By name, for the player's own email. Names never go to the model. */
  activities: { label: string; flag: PersonalFlag; count: number }[];
}

/** The week's personal logs, or null if there were none this week or the week before. */
export function personalWeek(
  activities: readonly { id: string; label: string; flag: PersonalFlag }[],
  logs: readonly { activity_id: string; date: string }[],
  weekStart: string,
): PersonalWeek | null {
  const weekEnd = addDays(weekStart, 6);
  const prevStart = addDays(weekStart, -7);
  const byId = new Map(activities.map((a) => [a.id, a] as const));
  const result: PersonalWeek = { green: { count: 0, previous: 0 }, red: { count: 0, previous: 0 }, activities: [] };
  const counts = new Map<string, number>();
  for (const e of logs) {
    const a = byId.get(e.activity_id);
    if (!a) continue;
    if (e.date >= weekStart && e.date <= weekEnd) {
      result[a.flag].count++;
      counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
    } else if (e.date >= prevStart && e.date < weekStart) {
      result[a.flag].previous++;
    }
  }
  if (result.green.count + result.red.count + result.green.previous + result.red.previous === 0) return null;
  result.activities = activities
    .filter((a) => counts.has(a.id))
    .map((a) => ({ label: a.label, flag: a.flag, count: counts.get(a.id)! }))
    .sort((a, b) => (a.flag === b.flag ? b.count - a.count : a.flag === "green" ? -1 : 1));
  return result;
}

export interface LeagueStanding {
  name: string;
  season: number;
  seasonEnded: boolean;
  score: number;
  /** Null in a league of one, where a rank says nothing. */
  rank: number | null;
  of: number;
}

/**
 * The facts a league's summary is written from. `data` is the player's log in that league; `counted` is the
 * built-in activities it counts and `custom` its custom activities.
 */
export function weekFacts(opts: {
  data: PlayerData;
  weekStart: string;
  today: string;
  counted?: ReadonlySet<ActivityType>;
  custom?: readonly CustomActivity[];
  league: LeagueStanding;
}): WeekFacts {
  const { data, weekStart, today, counted } = opts;
  const custom = opts.custom ?? [];
  const now = { date: today, hour: 12 };
  const week = summarizeWeek(weekStart, data, now, counted, custom);
  const prevStart = addDays(weekStart, -7);
  const previous = addDays(prevStart, 6) >= data.startDate ? summarizeWeek(prevStart, data, now, counted, custom) : null;
  const customByType = new Map(custom.map((a) => [a.type, a] as const));

  const totals = new Map<string, { count: number; points: number }>();
  for (const d of week.days) {
    for (const [type, n] of Object.entries(d.counts)) {
      if (!n) continue;
      const t = totals.get(type) ?? { count: 0, points: 0 };
      t.count += n;
      if (isActivityType(type) && (!counted || counted.has(type))) t.points += pointsFor(type, n, d.date);
      const def = customByType.get(type);
      if (def) t.points += customPoints(def, n);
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
    .filter(([type]) => customByType.has(type))
    .map(([type, t]) => ({ label: customByType.get(type)!.label, count: t.count, points: t.points }))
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
    league: opts.league,
  };
}

const INSTRUCTIONS = `You write the weekly recap email for Quittah, a harm reduction game. Every log means the player did that activity that day.
- "Cut Back" activities (alcoholic drinks, restaurant meals, social media) cost points each time they're logged. Logging one means the player did it, so never describe a logged Cut Back activity as cutting back or a reduction; a low count compared with the week before is the win.
- "In Moderation" activities (red wine, THC) earn points for the first one of a day and cost points for each one after.
- "Do More" activities (exercise, sleep, reading, hobbies, chores, healthcare, salads, intimacy) earn points.
Everyone also gets 500 points every Monday; that bonus isn't part of the activity points below.
Some weeks also include the player's personal flags: private activities they track for themselves, not scored. Green flags are things they want to do more; red flags are things they want to avoid, so fewer red flags than the week before is a win. If they're given, mention them briefly, in one sentence, and never call them points.

Write a short, warm recap of the player's week from the facts given, in the second person.
- About 100 to 150 words, in two short paragraphs, then one line that starts with "This week, try:" and gives one small, concrete suggestion.
- Notice what went well first. Mention trends against the week before when it helps.
- Use only the facts and totals given. Never add up or compute numbers yourself, and don't invent reasons. When you mention the week's overall result, quote the net activity points exactly as given.
- Be encouraging and matter-of-fact. Never shame, scold, moralize, or diagnose. No medical, legal, or drug-use advice beyond gentle, general encouragement.
- Plain text only: no greeting, no sign-off, no markdown, no emoji, no headings, no bullet points.`;

/** The facts as the model sees them: activity counts and points only, no names, emails, or league names. */
export function factsPrompt(f: WeekFacts): string {
  const lines = [
    `Week: ${f.weekStart} to ${f.weekEnd}.`,
    `Days logged: ${f.daysLogged} of 7.`,
    `Net activity points this week (earned minus lost): ${f.points}.`,
    f.previousPoints === null ? "No week before to compare with (new player)." : `Activity points the week before: ${f.previousPoints}.`,
    `Points by day: ${f.days.map((d) => `${d.day} ${d.logged ? d.points : "not logged"}`).join(", ")}.`,
  ];
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const times = (n: number) => `${n} time${n === 1 ? "" : "s"}`;
  const earned = f.activities.filter((a) => a.points > 0);
  const lost = f.activities.filter((a) => a.points < 0);
  const even = f.activities.filter((a) => a.points === 0);
  const list = (xs: WeekFacts["activities"]) =>
    xs.map((a) => `${a.label} (${a.group}): logged ${times(a.count)}, ${signed(a.points)} points`).join("; ");
  if (!f.activities.length) lines.push("No activities logged.");
  if (earned.length) {
    lines.push(`Points earned: ${signed(earned.reduce((n, a) => n + a.points, 0))} in total, from ${list(earned)}.`);
  }
  if (lost.length) lines.push(`Points lost: ${lost.reduce((n, a) => n + a.points, 0)} in total, from ${list(lost)}.`);
  if (even.length) lines.push(`Logged with no net points: ${list(even)}.`);
  if (f.leagueActivities.length) {
    // Their names are written by commissioners, so only counts and points go to the model.
    const n = f.leagueActivities.reduce((sum, a) => sum + a.count, 0);
    const pts = f.leagueActivities.reduce((sum, a) => sum + a.points, 0);
    lines.push(`League-only activities (names not shared): logged ${times(n)}, ${signed(pts)} points in total.`);
  }
  if (f.personal) {
    // Only counts by flag color: the names are the player's own.
    const p = f.personal;
    lines.push(
      `Personal flags (not scored, names not shared): green flags logged ${times(p.green.count)} (${p.green.previous} the week before); red flags logged ${times(p.red.count)} (${p.red.previous} the week before).`,
    );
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
  const p = f.personal;
  const flags = p ? ` On your personal flags: ${p.green.count} green and ${p.red.count} red.` : "";
  return `You logged ${f.daysLogged} of 7 days and earned ${f.points >= 0 ? "" : "a net "}${f.points} activity points.${trend}${best}${flags}\n\nThis week, try: log every day, even the quiet ones.`;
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

/** One league's part of the Monday email: its facts and the recap written from them. */
export interface SummarySection {
  facts: WeekFacts;
  summary: string;
}

export function summaryEmail(user: { name: string; email: string; unsubscribe_token: string }, sections: SummarySection[]) {
  const first = user.name.trim().split(/\s+/)[0] || "there";
  const unsubscribe = `${SITE}/email/unsubscribe-summary?t=${user.unsubscribe_token}`;
  const { weekStart, weekEnd } = sections[0].facts;
  const range = formatRange(weekStart, weekEnd);
  const subject = `Your Week As A Quittah: ${range}`;
  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const parts = sections.map(({ facts, summary }) => {
    const l = facts.league;
    const title = `${shortName(l.name, 40)} · Season ${l.season}${l.seasonEnded ? " final" : ""}`;
    const paragraphs = summary.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
    const stats: [string, string][] = [
      ["Activity points", signed(facts.points)],
      ...(facts.previousPoints !== null ? ([["Week before", signed(facts.previousPoints)]] as [string, string][]) : []),
      ["Days logged", `${facts.daysLogged} of 7`],
      [`Season ${l.season} score`, `${l.score.toLocaleString("en-US")}${l.rank !== null ? ` · ${ordinal(l.rank)} of ${l.of}` : ""}`],
    ];
    return { title, paragraphs, stats };
  });
  // Personal flags, once, after the leagues: just the counts, by activity.
  const personal = sections.find((x) => x.facts.personal)?.facts.personal;
  if (personal && personal.activities.length) {
    parts.push({
      title: "Personal Flags",
      paragraphs: [],
      stats: personal.activities.map(
        (a) => [`${a.label} (${a.flag} flag)`, `${a.count} time${a.count === 1 ? "" : "s"}`] as [string, string],
      ),
    });
  }

  const text = `Hi ${first},

Here's your week, ${range}.

${parts
  .map((p) => [p.title.toUpperCase(), ...p.paragraphs, p.stats.map(([k, v]) => `${k}: ${v}`).join("\n")].join("\n\n"))
  .join("\n\n")}

Open Quittah: ${SITE}/

This recap was written by AI from the activities you logged.
Turn off weekly summaries: ${unsubscribe}`;

  const statRows = (stats: [string, string][]) =>
    stats
      .map(
        ([k, v]) =>
          `<tr><td style="padding:6px 12px 6px 0;color:#b3abcf;font-size:14px;word-break:break-word">${escapeHtml(k)}</td><td align="right" style="padding:6px 0;font-weight:800;font-size:14px;color:#fbf1dc;white-space:nowrap">${escapeHtml(v)}</td></tr>`,
      )
      .join("");
  const sectionRows = parts
    .map(
      (p) => `<tr><td style="padding:8px 0 6px;font-size:15px;font-weight:900;color:#ffc53d;word-break:break-word">${escapeHtml(p.title)}</td></tr>
        ${p.paragraphs.map((x) => `<tr><td style="font-size:16px;line-height:1.55;padding-bottom:12px">${escapeHtml(x)}</td></tr>`).join("\n        ")}
        <tr><td style="padding:4px 0 20px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #3a3566;border-bottom:1px solid #3a3566">${statRows(p.stats)}</table>
        </td></tr>`,
    )
    .join("\n        ");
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
        ${sectionRows}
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
