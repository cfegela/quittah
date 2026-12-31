import { customPoints, type CustomActivity } from "./custom";
import {
  WEEKLY_START_POINTS,
  dayPoints,
  type ActivityType,
  type DayCounts,
} from "./rules";

// Dates are plain "YYYY-MM-DD" strings in the player's own timezone.

export interface LocalNow {
  date: string;
  hour: number;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function localNow(now: Date, timeZone: string): LocalNow {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/** Weeks end on Sunday, so a season ends on one too. */
export function isSunday(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

/** Sundays from `from` through `to`, inclusive. */
export function sundaysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = addDays(weekStart(from), 6); d <= to; d = addDays(d, 7)) out.push(d);
  return out;
}

/** The same day `n` calendar months later, clamped to the month's last day (Nov 30 + 3 months is Feb 28 or 29). */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** A season lasts at most this many calendar months from its start date. */
export const SEASON_MAX_MONTHS = 3;

/** The latest date a season that starts on `start` may end. */
export const seasonLatestEnd = (start: string) => addMonths(start, SEASON_MAX_MONTHS);

/** A day stays open through the end of the following day (e.g. Tuesday locks at midnight ending Wednesday). */
export function isLocked(date: string, now: Pick<LocalNow, "date">): boolean {
  return now.date > addDays(date, 1);
}

/** A player may log for today or yesterday. Never for the future. */
export function canLog(date: string, now: LocalNow): boolean {
  return date <= now.date && !isLocked(date, now);
}

/** "unlogged" = the day locked with nothing logged. It scores 0; there is no penalty. */
export type DayStatus = "future" | "before-start" | "open" | "done" | "unlogged";

export interface DaySummary {
  date: string;
  counts: DayCounts;
  points: number;
  checkedIn: boolean;
  status: DayStatus;
}

export interface WeekSummary {
  start: string;
  end: string;
  days: DaySummary[];
  total: number;
}

export interface PlayerData {
  /** Local date the player joined. Days before it are never penalized. */
  startDate: string;
  /** Entries as (date, type) rows. `type` is a built-in activity type or a custom one. */
  entries: { date: string; type: string }[];
  /** Dates the player logged at least one activity for. */
  checkins: Set<string>;
}

export function summarizeWeek(
  start: string,
  data: PlayerData,
  now: LocalNow,
  counted?: ReadonlySet<ActivityType>,
  /** A league's custom activities, which always count in that league. Omit them for the overall score. */
  custom?: readonly CustomActivity[],
): WeekSummary {
  const countsByDate = new Map<string, DayCounts>();
  for (const e of data.entries) {
    // Days before the player started (in a league: before they joined it) don't count, e.g. old entries
    // from an earlier stint in a league they've rejoined.
    if (e.date < data.startDate) continue;
    const c = countsByDate.get(e.date) ?? {};
    c[e.type] = (c[e.type] ?? 0) + 1;
    countsByDate.set(e.date, c);
  }

  const days: DaySummary[] = [];
  let total = WEEKLY_START_POINTS;
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    const counts = countsByDate.get(date) ?? {};
    let points = dayPoints(counts, counted, date);
    for (const a of custom ?? []) points += customPoints(a, counts[a.type] ?? 0);
    const checkedIn = date >= data.startDate && data.checkins.has(date);
    let status: DayStatus;
    if (date > now.date) status = "future";
    else if (date < data.startDate) status = "before-start";
    else if (checkedIn) status = "done";
    else if (isLocked(date, now)) status = "unlogged";
    else status = "open";
    total += points;
    days.push({ date, counts, points, checkedIn, status });
  }
  return { start, end: addDays(start, 6), days, total };
}

/** Inclusive local dates that bound a score, e.g. a league season. */
export interface DateWindow {
  from: string;
  to: string;
}

/**
 * Running total since the player started: every week adds its own 500 starting points plus that
 * week's activity points, so a week that ends at 800 carries into the next Monday as 1,300.
 * With a `window` (a league season), only days inside it count, and the 500 is added for each week
 * of the window the player played in, including a partial first or last week.
 * `countedFor(weekStart)` gives the activities that count for that week, when scoring for a league.
 */
export function runningTotal(
  data: PlayerData,
  now: LocalNow,
  opts: {
    countedFor?: (weekStart: string) => ReadonlySet<ActivityType> | undefined;
    window?: DateWindow;
    custom?: readonly CustomActivity[];
    /** The custom activities that count for a week, when the league turned some off. Defaults to `custom`. */
    customFor?: (weekStart: string) => readonly CustomActivity[];
  } = {},
): number {
  const { countedFor, window, custom, customFor } = opts;
  const from = window && window.from > data.startDate ? window.from : data.startDate;
  const last = window && window.to < now.date ? window.to : now.date;
  if (from > last) return 0;
  let total = 0;
  for (let w = weekStart(from); w <= last; w = addDays(w, 7)) {
    const { days } = summarizeWeek(w, data, now, countedFor?.(w), customFor ? customFor(w) : custom);
    total += WEEKLY_START_POINTS;
    for (const d of days) if (d.date >= from && d.date <= last) total += d.points;
  }
  return total;
}
