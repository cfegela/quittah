// Custom activities: commissioners add these to one league, and they count only in that league.

/** Entry type stored for a custom activity, so it shares the entries table with built-in activities. */
export const CUSTOM_PREFIX = "custom:";

export const customType = (id: string) => `${CUSTOM_PREFIX}${id}`;

export function customIdOf(type: string): string | null {
  return type.startsWith(CUSTOM_PREFIX) ? type.slice(CUSTOM_PREFIX.length) : null;
}

/** What a commissioner enters. */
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
  const each = a.unit === UNIT.each;
  if (a.dailyMax === 1) return `${signed(a.firstPoints)}, once a day`;
  if (a.firstPoints === a.afterPoints) rule = each ? `${signed(a.firstPoints)} each` : `${signed(a.firstPoints)} per ${a.unit}`;
  else if (each) rule = `${signed(a.firstPoints)} first of the day, ${signed(a.afterPoints)} after`;
  else rule = `${signed(a.firstPoints)} first ${a.unit} of the day, ${signed(a.afterPoints)} after`;
  if (a.dailyMax !== null) {
    rule += a.unit === UNIT.halfHour ? `, up to ${formatHours(a.dailyMax / 2)}` : `, up to ${a.dailyMax} a day`;
  }
  return rule;
}

const formatHours = (h: number) => (h === 1 ? "1 hr" : `${h} hrs`);

// ---- The choices the Add/Edit form offers, and how they map onto the settings above ----

export type CustomCategory = "negative" | "moderation" | "positive";
export type CustomIncrement = "each" | "halfHour";
export type CustomLimit = "none" | "once" | "twice" | "oneHour" | "twoHours" | "threeHours";

export const CATEGORY_CHOICES: { value: CustomCategory; label: string; hint: string }[] = [
  { value: "negative", label: "Cut back", hint: "Costs points every time" },
  { value: "moderation", label: "In moderation", hint: "First one each day earns, each after costs" },
  { value: "positive", label: "Do more", hint: "Earns points" },
];
export const POINT_CHOICES = [25, 50, 100] as const;
export const INCREMENT_CHOICES: { value: CustomIncrement; label: string }[] = [
  { value: "each", label: "Each time" },
  { value: "halfHour", label: "Per 30 min" },
];
// Shown as a 2-column grid: counts down the left, hours down the right.
export const LIMIT_CHOICES: { value: CustomLimit; label: string }[] = [
  { value: "none", label: "No limit" },
  { value: "oneHour", label: "1 hr/day" },
  { value: "once", label: "1x/day" },
  { value: "twoHours", label: "2 hrs/day" },
  { value: "twice", label: "2x/day" },
  { value: "threeHours", label: "3 hrs/day" },
];

const UNIT = { each: "time", halfHour: "30 min" } as const;
const LIMIT_MAX: Record<CustomLimit, number | null> = { none: null, once: 1, twice: 2, oneHour: 2, twoHours: 4, threeHours: 6 };

export interface CustomChoices {
  label: string;
  category: CustomCategory;
  points: number;
  increment: CustomIncrement;
  limit: CustomLimit;
}

/**
 * Which limits fit the other choices: 1x/day and 2x/day go with "each time" (1x/day not with "In moderation",
 * which needs an "after"), and the time limits go with "per 30 min".
 */
export function limitAllowed(category: CustomCategory, increment: CustomIncrement, limit: CustomLimit): boolean {
  if (limit === "none") return true;
  if (limit === "once") return increment === "each" && category !== "moderation";
  if (limit === "twice") return increment === "each";
  return increment === "halfHour";
}

export function fromChoices(c: CustomChoices): CustomActivityInput {
  const limit = limitAllowed(c.category, c.increment, c.limit) ? c.limit : "none";
  const p = c.points;
  const [firstPoints, afterPoints] =
    c.category === "negative" ? [-p, -p] : c.category === "moderation" ? [p, -p] : [p, p];
  return { label: c.label, unit: UNIT[c.increment], firstPoints, afterPoints, dailyMax: LIMIT_MAX[limit] };
}

/** Which type an activity is, from how it scores. Custom activities show a flag in this type's color. */
export function categoryOf(a: Pick<CustomActivityInput, "firstPoints" | "afterPoints">): CustomCategory {
  return a.firstPoints < 0 ? "negative" : a.afterPoints < 0 ? "moderation" : "positive";
}

/** The closest form choices for an existing activity, for editing it. */
export function toChoices(a: CustomActivityInput): CustomChoices {
  const category = categoryOf(a);
  const size = Math.abs(a.firstPoints) || Math.abs(a.afterPoints);
  const points = POINT_CHOICES.reduce((best, p) => (Math.abs(p - size) < Math.abs(best - size) ? p : best), POINT_CHOICES[0]);
  const increment: CustomIncrement = a.unit === UNIT.halfHour ? "halfHour" : "each";
  let limit: CustomLimit = "none";
  if (a.dailyMax !== null) {
    if (increment === "halfHour") limit = a.dailyMax <= 2 ? "oneHour" : a.dailyMax <= 4 ? "twoHours" : "threeHours";
    else if (a.dailyMax === 1 && category !== "moderation") limit = "once";
    else if (a.dailyMax === 2) limit = "twice";
  }
  return { label: a.label, category, points, increment, limit };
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
