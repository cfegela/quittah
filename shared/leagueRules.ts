import { CUSTOM_PREFIX } from "./custom";
import { ACTIVITIES, isActivityType, type ActivityType } from "./rules";

/**
 * One edit to a league's scoring. Leagues store what's turned *off*, so new activities count by default.
 * `disabled` holds built-in activity types and custom ones ("custom:<id>").
 */
export interface RulesChange {
  effectiveAt: number; // ms since epoch
  disabled: string[];
}

function latestAt(history: readonly RulesChange[], at: number): RulesChange | undefined {
  let latest: RulesChange | undefined;
  for (const change of history) {
    if (change.effectiveAt <= at && (!latest || change.effectiveAt >= latest.effectiveAt)) latest = change;
  }
  return latest;
}

export const ALL_ACTIVITY_TYPES: ReadonlySet<ActivityType> = new Set(ACTIVITIES.map((a) => a.type));

/** Activities a league counted at instant `at`. Before any change, a league counts everything. */
export function countedAt(history: readonly RulesChange[], at: number): ReadonlySet<ActivityType> {
  const latest = latestAt(history, at);
  if (!latest) return ALL_ACTIVITY_TYPES;
  const off = new Set(latest.disabled);
  return new Set(ACTIVITIES.map((a) => a.type).filter((t) => !off.has(t)));
}

/** Custom activity types ("custom:<id>") a league had turned off at instant `at`. */
export function customOffAt(history: readonly RulesChange[], at: number): ReadonlySet<string> {
  return new Set(latestAt(history, at)?.disabled.filter((t) => t.startsWith(CUSTOM_PREFIX)) ?? []);
}

export function parseDisabled(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v)
      ? v.filter((t): t is string => isActivityType(t) || (typeof t === "string" && t.startsWith(CUSTOM_PREFIX)))
      : [];
  } catch {
    return [];
  }
}

/** The UTC instant of local midnight starting `date` in `timeZone`. */
export function localMidnightUtc(date: string, timeZone: string): number {
  return localTimeUtc(date, timeZone, 0);
}

/** The UTC instant of `hour`:00 on local `date` in `timeZone` (DST-safe). */
export function localTimeUtc(date: string, timeZone: string, hour: number): number {
  const target = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let t = target;
  // Converge on the instant whose wall-clock time in `timeZone` is the target (handles DST shifts).
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const diff = wall - target;
    if (diff === 0) break;
    t -= diff;
  }
  return t;
}

/** Sessions end at this local hour every night, in the player's timezone. */
export const LOGOUT_HOUR = 2;

/** The most recent nightly logout (2am local in `timeZone`) at or before instant `now`. */
export function lastLogoutUtc(now: number, timeZone: string): number {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const todays = localTimeUtc(today, timeZone, LOGOUT_HOUR);
  if (todays <= now) return todays;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return localTimeUtc(d.toISOString().slice(0, 10), timeZone, LOGOUT_HOUR);
}
