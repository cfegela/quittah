import { addDays, type DateWindow } from "./week";

/**
 * Leagues are always in a numbered season. Season 1 runs from when the league started. A season with an
 * end date (always a Sunday) ends at midnight that night in each player's timezone; the next season starts
 * on Monday with no end date, and everyone's league score starts over. Scores are computed from the log,
 * so a season is just a window of local dates.
 */
export interface Season {
  number: number;
  /** First local date, or null for Season 1, which counts everything since the league began. */
  start: string | null;
  /** Last local date (a Sunday), or null while no end date is set. */
  end: string | null;
}

/** The season a player whose local date is `today` is in. `previous` is the last archived season, if any. */
export function seasonFor(current: Season, previous: Season | null, today: string): Season {
  // The stored season is over for this player: they're in the next one, which starts the Monday after.
  if (current.end && today > current.end) return { number: current.number + 1, start: addDays(current.end, 1), end: null };
  // The next season has been recorded already, but it's still the old season's last day where this player is.
  if (current.start && today < current.start && previous) return previous;
  return current;
}

/** The days a season's scores count. */
export function seasonWindow(s: Season): DateWindow {
  return { from: s.start ?? "0000-01-01", to: s.end ?? "9999-12-31" };
}

/**
 * When to record the next season: once it's Monday everywhere (noon UTC Monday is past midnight in
 * every timezone, the latest being UTC−12).
 */
export function rolloverDue(end: string, nowMs: number): boolean {
  return nowMs >= Date.parse(`${addDays(end, 1)}T12:00:00Z`);
}

/** When to fix a finished season's final standings: once its last Sunday can't be logged anywhere (it locks at midnight Monday). */
export function finalizeDue(end: string, nowMs: number): boolean {
  return nowMs >= Date.parse(`${addDays(end, 2)}T12:00:00Z`);
}

export interface Standing {
  userId: string;
  name: string;
  score: number;
  rank: number;
}

/** Competition ranking, used everywhere a rank is shown: 100, 90, 90, 80 rank 1, 2, 2, 4. */
export function rankOf(scores: readonly number[], score: number): number {
  return scores.filter((s) => s > score).length + 1;
}

/** The rank of each score in `scores`. */
export function ranksOf(scores: readonly number[]): number[] {
  return scores.map((s) => rankOf(scores, s));
}

/** Standings with each one's rank. */
export function withRanks<T extends { score: number }>(standings: T[]): (T & { rank: number })[] {
  const scores = standings.map((s) => s.score);
  return standings.map((s) => ({ ...s, rank: rankOf(scores, s.score) }));
}
