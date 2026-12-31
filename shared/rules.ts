// Scoring rules for Quittah. Shared by the worker (authoritative) and the UI (display).

export const WEEKLY_START_POINTS = 500;

export type ActivityType =
  | "drink"
  | "thc"
  | "wine"
  | "exercise"
  | "hobbies"
  | "social"
  | "reading"
  | "meds"
  | "sleep"
  | "restaurant"
  | "salad"
  | "sex"
  | "chores";

export type ActivityGroup = "negative" | "moderation" | "positive";

export const ACTIVITY_GROUPS: { group: ActivityGroup; label: string }[] = [
  { group: "negative", label: "Cut Back" },
  { group: "moderation", label: "In Moderation" },
  { group: "positive", label: "Do More" },
];

export interface ActivityDef {
  type: ActivityType;
  group: ActivityGroup;
  label: string;
  unit: string;
  emoji: string;
  /** Max entries per day, or null for unlimited. */
  dailyMax: number | null;
  /** Short human description of the scoring. */
  rule: string;
  /** One line on what counts as this activity, shown in Settings' scoring rules. */
  about: string;
}

const ACTIVITY_LIST: ActivityDef[] = [
  { type: "drink", group: "negative", label: "Alcoholic Drinks", unit: "drink", emoji: "🍺", dailyMax: null, rule: "−50 each", about: "Beer, spirits, cocktails, or any wine that isn't red." },
  { type: "social", group: "negative", label: "Social & Network Media", unit: "30 min", emoji: "📱", dailyMax: null, rule: "−25 per 30 min", about: "Time scrolling social apps, network news, and video sites." },
  { type: "hobbies", group: "positive", label: "Hobbies", unit: "30 min", emoji: "🎨", dailyMax: 4, rule: "+25 per 30 min, up to 2 hrs", about: "Something you enjoy making or doing: music, art, crafts, games, gardening." },
  { type: "restaurant", group: "negative", label: "Restaurant Meals", unit: "meal", emoji: "🍔", dailyMax: null, rule: "−50 each", about: "Eating out, fast food, takeout, or delivery." },
  // In moderation: the first of the day earns points, every one after costs them.
  { type: "thc", group: "moderation", label: "THC", unit: "use", emoji: "🌿", dailyMax: null, rule: "+50 first of the day, −50 after", about: "Cannabis in any form: smoked, vaped, or edible." },
  { type: "wine", group: "moderation", label: "Red Wine", unit: "glass", emoji: "🍷", dailyMax: null, rule: "+50 first glass of the day, −50 after", about: "A glass of red, with dinner or on its own." },
  { type: "exercise", group: "positive", label: "Physical Exercise", unit: "30 min", emoji: "🏃", dailyMax: 4, rule: "+25 per 30 min, up to 2 hrs", about: "Workouts, walks, sports, yoga: anything that gets you moving." },
  { type: "reading", group: "positive", label: "Read Books", unit: "30 min", emoji: "📚", dailyMax: 4, rule: "+25 per 30 min, up to 2 hrs", about: "Books in print, on a reader, or as audiobooks." },
  { type: "meds", group: "positive", label: "Healthcare & Wellbeing", unit: "30 min", emoji: "💊", dailyMax: 2, rule: "+25 per 30 min, up to 1 hr", about: "Taking your medications, a doctor or therapy visit, or other care for physical or mental health." },
  { type: "sleep", group: "positive", label: "Full Night's Sleep", unit: "night", emoji: "😴", dailyMax: 1, rule: "+50, once a day", about: "A full night of at least 8 hours." },
  { type: "salad", group: "positive", label: "Eat Salad", unit: "salad", emoji: "🥗", dailyMax: 1, rule: "+50, once a day", about: "A real salad, as a meal or a side." },
  { type: "chores", group: "positive", label: "Chores & Adulting", unit: "30 min", emoji: "🧹", dailyMax: 2, rule: "+25 per 30 min, up to 1 hr", about: "Cleaning, laundry, errands, bills, and other life admin." },
  { type: "sex", group: "positive", label: "Sexual Activity", unit: "time", emoji: "💕", dailyMax: 1, rule: "+50, once a day", about: "Intimacy with a partner or on your own." },
];

// Display order: groups as listed in ACTIVITY_GROUPS, activities alphabetical within each group.
export const ACTIVITIES: ActivityDef[] = [...ACTIVITY_LIST].sort(
  (a, b) =>
    ACTIVITY_GROUPS.findIndex((g) => g.group === a.group) - ACTIVITY_GROUPS.findIndex((g) => g.group === b.group) ||
    a.label.localeCompare(b.label),
);

export const ACTIVITY_BY_TYPE: Record<ActivityType, ActivityDef> = Object.fromEntries(
  ACTIVITIES.map((a) => [a.type, a]),
) as Record<ActivityType, ActivityDef>;

export function isActivityType(v: unknown): v is ActivityType {
  return typeof v === "string" && v in ACTIVITY_BY_TYPE;
}

/** Entries per activity on one day, keyed by entry type (built-in activity types and custom ones). */
export type DayCounts = { [type: string]: number | undefined };

/**
 * Healthcare & Wellbeing became +25 per 30 min (up to 1 hr) on this local date. Earlier days keep the old
 * +50 once a day, so the change never lowers anyone's past points.
 */
export const MEDS_PER_30_MIN_FROM = "2026-12-31";

/** Points earned for `count` entries of one activity on a single day. Pass the local date when a rule changed over time. */
export function pointsFor(type: ActivityType, count: number, date?: string): number {
  if (count <= 0) return 0;
  switch (type) {
    case "drink":
      return -50 * count;
    case "thc":
    case "wine":
      return 50 - 50 * (count - 1);
    case "exercise":
    case "hobbies":
      return 25 * Math.min(count, 4);
    case "social":
      return -25 * count;
    case "reading":
      return 25 * Math.min(count, 4);
    case "meds":
      if (date !== undefined && date < MEDS_PER_30_MIN_FROM) return 50 * Math.min(count, 1);
      return 25 * Math.min(count, 2);
    case "sleep":
      return 50 * Math.min(count, 1);
    case "restaurant":
      return -50 * count;
    case "salad":
      return 50 * Math.min(count, 1);
    case "sex":
      return 50 * Math.min(count, 1);
    case "chores":
      return 25 * Math.min(count, 2);
  }
}

/** Points for one day. `counted` limits scoring to a league's activities; omit it to count everything. */
export function dayPoints(counts: DayCounts, counted?: ReadonlySet<ActivityType>, date?: string): number {
  let total = 0;
  for (const a of ACTIVITIES) {
    if (counted && !counted.has(a.type)) continue;
    total += pointsFor(a.type, counts[a.type] ?? 0, date);
  }
  return total;
}
