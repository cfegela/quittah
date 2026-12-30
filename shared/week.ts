import {
  LOG_DEADLINE_HOUR,
  MISSED_DAY_PENALTY,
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

/** A day's log is locked once its deadline (noon the next day) has passed. */
export function isLocked(date: string, now: LocalNow): boolean {
  const next = addDays(date, 1);
  if (now.date > next) return true;
  if (now.date === next) return now.hour >= LOG_DEADLINE_HOUR;
  return false;
}

/** A player may log for today, or for yesterday until noon. Never for the future. */
export function canLog(date: string, now: LocalNow): boolean {
  return date <= now.date && !isLocked(date, now);
}

export type DayStatus = "future" | "before-start" | "open" | "done" | "missed";

export interface DaySummary {
  date: string;
  counts: DayCounts;
  points: number;
  checkedIn: boolean;
  penalty: number;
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
  /** Entries as (date, type) rows. */
  entries: { date: string; type: ActivityType }[];
  /** Dates the player closed out, either by logging or by "nothing to log". */
  checkins: Set<string>;
}

export function summarizeWeek(start: string, data: PlayerData, now: LocalNow): WeekSummary {
  const countsByDate = new Map<string, DayCounts>();
  for (const e of data.entries) {
    const c = countsByDate.get(e.date) ?? {};
    c[e.type] = (c[e.type] ?? 0) + 1;
    countsByDate.set(e.date, c);
  }

  const days: DaySummary[] = [];
  let total = WEEKLY_START_POINTS;
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    const counts = countsByDate.get(date) ?? {};
    const points = dayPoints(counts);
    const checkedIn = data.checkins.has(date);
    let status: DayStatus;
    let penalty = 0;
    if (date > now.date) status = "future";
    else if (date < data.startDate) status = "before-start";
    else if (checkedIn) status = "done";
    else if (isLocked(date, now)) {
      status = "missed";
      penalty = MISSED_DAY_PENALTY;
    } else status = "open";
    total += points - penalty;
    days.push({ date, counts, points, checkedIn, penalty, status });
  }
  return { start, end: addDays(start, 6), days, total };
}
