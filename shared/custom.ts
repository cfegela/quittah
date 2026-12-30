// Custom activities: commissioners add these to one league, and they count only in that league.

/** Entry type stored for a custom activity, so it shares the entries table with built-in activities. */
export const CUSTOM_PREFIX = "custom:";

export const customType = (id: string) => `${CUSTOM_PREFIX}${id}`;

export function customIdOf(type: string): string | null {
  return type.startsWith(CUSTOM_PREFIX) ? type.slice(CUSTOM_PREFIX.length) : null;
}

/** What a commissioner enters. The emoji is picked by AI when the activity is created. */
export interface CustomActivityInput {
  label: string;
  /** What one entry is, e.g. "30 min" or "glass". */
  unit: string;
  /** Points for the first entry each day. */
  firstPoints: number;
  /** Points for each entry after the first that day. */
  afterPoints: number;
  /** Max entries per day, or null for unlimited. */
  dailyMax: number | null;
}

export interface CustomActivity extends CustomActivityInput {
  id: string;
  emoji: string;
  /** The `type` its entries are stored under. */
  type: string;
}

export const CUSTOM_LIMITS = {
  label: 40,
  unit: 20,
  points: 500,
  dailyMax: 20,
  perLeague: 20,
} as const;

/** Points for `count` entries of a custom activity on one day. Entries past the daily limit score nothing. */
export function customPoints(a: Pick<CustomActivityInput, "firstPoints" | "afterPoints" | "dailyMax">, count: number): number {
  if (count <= 0) return 0;
  const n = a.dailyMax === null ? count : Math.min(count, a.dailyMax);
  return a.firstPoints + a.afterPoints * (n - 1);
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** Short description of the scoring, in the same style as the built-in activities. */
export function describeCustom(a: CustomActivityInput): string {
  let rule: string;
  if (a.dailyMax === 1) return `${signed(a.firstPoints)}, once a day`;
  if (a.firstPoints === a.afterPoints) rule = `${signed(a.firstPoints)} per ${a.unit}`;
  else rule = `${signed(a.firstPoints)} first ${a.unit} of the day, ${signed(a.afterPoints)} after`;
  if (a.dailyMax !== null) rule += `, up to ${a.dailyMax} a day`;
  return rule;
}

/** Check and tidy what a commissioner entered. Returns the cleaned activity, or an error to show them. */
export function validateCustom(raw: unknown): CustomActivityInput | { error: string } {
  const v = (raw ?? {}) as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" ? x.trim().replace(/\s+/g, " ") : "");
  const label = text(v.label);
  const unit = text(v.unit);
  if (!label || label.length > CUSTOM_LIMITS.label) return { error: `Name must be 1–${CUSTOM_LIMITS.label} characters.` };
  if (!unit || unit.length > CUSTOM_LIMITS.unit) return { error: `Unit must be 1–${CUSTOM_LIMITS.unit} characters.` };
  const points = (x: unknown) =>
    typeof x === "number" && Number.isInteger(x) && Math.abs(x) <= CUSTOM_LIMITS.points ? x : null;
  const firstPoints = points(v.firstPoints);
  const afterPoints = points(v.afterPoints);
  if (firstPoints === null || afterPoints === null) {
    return { error: `Points must be whole numbers from −${CUSTOM_LIMITS.points} to ${CUSTOM_LIMITS.points}.` };
  }
  if (firstPoints === 0 && afterPoints === 0) return { error: "An activity has to be worth some points." };
  let dailyMax: number | null = null;
  if (v.dailyMax !== null && v.dailyMax !== undefined) {
    const m = v.dailyMax;
    if (typeof m !== "number" || !Number.isInteger(m) || m < 1 || m > CUSTOM_LIMITS.dailyMax) {
      return { error: `Daily limit must be 1–${CUSTOM_LIMITS.dailyMax}, or left blank for no limit.` };
    }
    dailyMax = m;
  }
  // With one a day there is no "after", so keep the two values consistent.
  return { label, unit, firstPoints, afterPoints: dailyMax === 1 ? firstPoints : afterPoints, dailyMax };
}
