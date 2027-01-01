import { describe, expect, it } from "vitest";
import {
  customPoints,
  customType,
  describeCustom,
  fromChoices,
  limitAllowed,
  toChoices,
  validateCustom,
  type CustomChoices,
} from "../shared/custom";
import { dayPoints, MEDS_PER_30_MIN_FROM, pointsFor, type ActivityType } from "../shared/rules";
import {
  addDays,
  addMonths,
  canLog,
  isLocked,
  isSunday,
  localNow,
  runningTotal,
  seasonLatestEnd,
  summarizeWeek,
  sundaysBetween,
  weekStart,
} from "../shared/week";

describe("pointsFor", () => {
  it("deducts 50 per drink", () => {
    expect(pointsFor("drink", 0)).toBe(0);
    expect(pointsFor("drink", 3)).toBe(-150);
  });
  it("rewards the first THC use and deducts each one after", () => {
    expect(pointsFor("thc", 1)).toBe(50);
    expect(pointsFor("thc", 2)).toBe(0);
    expect(pointsFor("thc", 4)).toBe(-100);
  });
  it("scores red wine like THC", () => {
    expect(pointsFor("wine", 1)).toBe(50);
    expect(pointsFor("wine", 2)).toBe(0);
    expect(pointsFor("wine", 3)).toBe(-50);
  });
  it("caps capped activities", () => {
    expect(pointsFor("exercise", 4)).toBe(100);
    expect(pointsFor("exercise", 6)).toBe(100);
    expect(pointsFor("restaurant", 3)).toBe(-150);
    expect(pointsFor("restaurant", 5)).toBe(-250); // no daily cap
    expect(pointsFor("salad", 2)).toBe(100); // no daily cap
    expect(pointsFor("sex", 1)).toBe(50);
    expect(pointsFor("sex", 2)).toBe(100);
    expect(pointsFor("sex", 3)).toBe(100); // up to 2 a day
    expect(pointsFor("hobbies", 4)).toBe(100);
    expect(pointsFor("hobbies", 5)).toBe(100);
    expect(pointsFor("social", 3)).toBe(-75); // no daily cap
    expect(pointsFor("reading", 4)).toBe(100);
    expect(pointsFor("reading", 6)).toBe(100);
    expect(pointsFor("meds", 1)).toBe(25);
    expect(pointsFor("meds", 3)).toBe(50);
    expect(pointsFor("chores", 1)).toBe(25);
    expect(pointsFor("chores", 5)).toBe(50);
    expect(pointsFor("sleep", 1)).toBe(50);
  });
  it("sums a perfect day to 600", () => {
    expect(dayPoints({ thc: 1, wine: 1, exercise: 4, reading: 4, hobbies: 4, meds: 2, sleep: 1, salad: 1, sex: 1 })).toBe(600);
  });
  it("keeps Healthcare & Wellbeing at +50 once a day before the change", () => {
    expect(pointsFor("meds", 1, "2026-12-30")).toBe(50);
    expect(pointsFor("meds", 2, "2026-12-30")).toBe(50);
    expect(pointsFor("meds", 1, MEDS_PER_30_MIN_FROM)).toBe(25);
    expect(pointsFor("meds", 2, MEDS_PER_30_MIN_FROM)).toBe(50);
    expect(dayPoints({ meds: 1 }, undefined, "2026-12-01")).toBe(50);
    expect(dayPoints({ meds: 1 }, undefined, "2027-01-04")).toBe(25);
  });
});

describe("dates", () => {
  it("finds Monday", () => {
    expect(weekStart("2026-12-28")).toBe("2026-12-28"); // Monday
    expect(weekStart("2027-01-03")).toBe("2026-12-28"); // Sunday
    expect(weekStart("2026-12-30")).toBe("2026-12-28");
  });
  it("crosses month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
  });
  it("converts to the player's timezone", () => {
    const t = new Date("2026-12-29T03:30:00Z");
    expect(localNow(t, "UTC")).toEqual({ date: "2026-12-29", hour: 3 });
    expect(localNow(t, "America/New_York")).toEqual({ date: "2026-12-28", hour: 22 });
    expect(localNow(t, "Asia/Tokyo")).toEqual({ date: "2026-12-29", hour: 12 });
  });
  it("locks a day at midnight at the end of the next day", () => {
    // Monday's log stays open all of Tuesday and locks when Wednesday begins.
    expect(isLocked("2026-12-28", { date: "2026-12-28" })).toBe(false);
    expect(isLocked("2026-12-28", { date: "2026-12-29" })).toBe(false);
    expect(isLocked("2026-12-28", { date: "2026-12-30" })).toBe(true);
    expect(canLog("2026-12-30", { date: "2026-12-29", hour: 9 })).toBe(false); // future
  });
});

describe("summarizeWeek", () => {
  const start = "2026-12-28";

  it("starts at 500 for a player who joined today", () => {
    const now = { date: "2026-12-30", hour: 9 };
    const w = summarizeWeek(start, { startDate: "2026-12-30", entries: [], checkins: new Set() }, now);
    expect(w.total).toBe(500);
    expect(w.days.map((d) => d.status)).toEqual([
      "before-start", "before-start", "open", "future", "future", "future", "future",
    ]);
  });

  it("scores a blank day as 0 once it locks, with no penalty", () => {
    const now = { date: "2026-12-31", hour: 13 }; // Thursday
    const w = summarizeWeek(
      start,
      {
        startDate: "2026-12-01",
        entries: [{ date: "2026-12-28", type: "salad" }],
        checkins: new Set(["2026-12-28"]),
      },
      now,
    );
    // Mon done (+50 salad), Tue locked with nothing logged (0), Wed (yesterday) still open.
    expect(w.days[0].status).toBe("done");
    expect(w.days[1].status).toBe("unlogged");
    expect(w.days[2].status).toBe("open");
    expect(w.total).toBe(500 + 50);
  });

  it("keeps yesterday open all day", () => {
    const now = { date: "2026-12-30", hour: 23 };
    const w = summarizeWeek(start, { startDate: "2026-12-01", entries: [], checkins: new Set(["2026-12-28"]) }, now);
    expect(w.days[1].status).toBe("open");
    expect(w.total).toBe(500);
  });

  it("can go negative", () => {
    const now = { date: "2026-12-28", hour: 22 };
    const entries = Array.from({ length: 12 }, () => ({ date: "2026-12-28", type: "drink" as const }));
    const w = summarizeWeek(start, { startDate: "2026-12-01", entries, checkins: new Set(["2026-12-28"]) }, now);
    expect(w.total).toBe(-100);
  });
});

describe("runningTotal", () => {
  it("adds 500 every Monday on top of the previous week's total", () => {
    // Week of Dec 21: +300 from exercise and reading, ending at 800. Week of Dec 28: one salad.
    const entries = [
      ...Array.from({ length: 4 }, () => ({ date: "2026-12-21", type: "exercise" as const })),
      ...Array.from({ length: 4 }, () => ({ date: "2026-12-22", type: "reading" as const })),
      { date: "2026-12-23", type: "salad" as const },
      { date: "2026-12-23", type: "sleep" as const },
      { date: "2026-12-28", type: "salad" as const },
    ];
    const data = { startDate: "2026-12-21", entries, checkins: new Set(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-28"]) };
    expect(runningTotal(data, { date: "2026-12-27", hour: 23 })).toBe(800);
    expect(runningTotal(data, { date: "2026-12-28", hour: 0 })).toBe(800 + 500 + 50);
  });

  it("gives a player who joins mid-week the full 500", () => {
    const data = { startDate: "2026-12-30", entries: [], checkins: new Set<string>() };
    expect(runningTotal(data, { date: "2026-12-30", hour: 9 })).toBe(500);
  });

  it("scores each week with that week's rules", () => {
    const entries = [
      { date: "2026-12-21", type: "salad" as const },
      { date: "2026-12-28", type: "salad" as const },
    ];
    const data = { startDate: "2026-12-21", entries, checkins: new Set(["2026-12-21", "2026-12-28"]) };
    const noSalad = new Set<ActivityType>(["drink"]);
    // Salads stopped counting this week only.
    const total = runningTotal(data, { date: "2026-12-29", hour: 9 }, {
      countedFor: (w) => (w === "2026-12-28" ? noSalad : undefined),
    });
    expect(total).toBe(550 + 500);
  });
});

describe("runningTotal with a season", () => {
  const entries = [
    { date: "2026-12-22", type: "salad" as const }, // before the season
    { date: "2026-12-30", type: "salad" as const }, // in the season
    { date: "2027-01-05", type: "salad" as const }, // in the season, its second week
    { date: "2027-01-12", type: "salad" as const }, // after the season
  ];
  const data = { startDate: "2026-12-01", entries, checkins: new Set(entries.map((e) => e.date)) };
  const season = { from: "2026-12-30", to: "2027-01-06" };

  it("counts only season days, with 500 for each week of the season", () => {
    expect(runningTotal(data, { date: "2026-12-31", hour: 9 }, { window: season })).toBe(500 + 50);
    expect(runningTotal(data, { date: "2027-01-06", hour: 9 }, { window: season })).toBe(500 + 50 + 500 + 50);
  });

  it("freezes once the season is over", () => {
    expect(runningTotal(data, { date: "2027-01-20", hour: 9 }, { window: season })).toBe(1100);
  });

  it("starts a player who joins mid-season with that week's 500", () => {
    const late = { ...data, startDate: "2027-01-05" };
    expect(runningTotal(late, { date: "2027-01-06", hour: 9 }, { window: season })).toBe(500 + 50);
  });

  it("keeps all-time totals in a season that keeps scores, then freezes at its end", () => {
    const keeps = { from: "0000-01-01", to: season.to };
    // Six weeks from Nov 30 through the season's end, plus three salads; the Jan 12 salad is after it.
    expect(runningTotal(data, { date: "2027-01-06", hour: 9 }, { window: keeps })).toBe(6 * 500 + 150);
    expect(runningTotal(data, { date: "2027-01-20", hour: 9 }, { window: keeps })).toBe(6 * 500 + 150);
    expect(runningTotal(data, { date: "2027-01-06", hour: 9 })).toBe(6 * 500 + 150);
  });

  it("gives 0 to a player who joined after the season ended", () => {
    const after = { ...data, startDate: "2027-01-10" };
    expect(runningTotal(after, { date: "2027-01-12", hour: 9 }, { window: season })).toBe(0);
  });
});

describe("season end dates", () => {
  it("knows Sundays", () => {
    expect(isSunday("2027-01-03")).toBe(true);
    expect(isSunday("2027-01-04")).toBe(false);
  });
  it("ends at most 3 calendar months after the start", () => {
    expect(seasonLatestEnd("2026-12-31")).toBe("2027-03-31");
    expect(seasonLatestEnd("2026-11-30")).toBe("2027-02-28");
    expect(seasonLatestEnd("2027-11-30")).toBe("2028-02-29");
    expect(addMonths("2026-10-15", 3)).toBe("2027-01-15");
  });
  it("lists Sundays in a range, including today if it's Sunday", () => {
    expect(sundaysBetween("2026-12-30", "2027-01-17")).toEqual(["2027-01-03", "2027-01-10", "2027-01-17"]);
    expect(sundaysBetween("2027-01-03", "2027-01-09")).toEqual(["2027-01-03"]);
  });
});

describe("custom activities", () => {
  const meditate = { label: "Meditate", unit: "10 min", firstPoints: 25, afterPoints: 25, dailyMax: 3 };
  const soda = { label: "Soda", unit: "can", firstPoints: 25, afterPoints: -25, dailyMax: null };

  it("scores with a daily limit and a different first entry", () => {
    expect(customPoints(meditate, 0)).toBe(0);
    expect(customPoints(meditate, 2)).toBe(50);
    expect(customPoints(meditate, 5)).toBe(75); // capped at 3
    expect(customPoints(soda, 1)).toBe(25);
    expect(customPoints(soda, 3)).toBe(-25);
  });

  it("describes the scoring like the built-in activities", () => {
    expect(describeCustom(meditate)).toBe("+25 per 10 min, up to 3 a day");
    expect(describeCustom(soda)).toBe("+25 first can of the day, −25 after");
    expect(describeCustom({ ...meditate, dailyMax: 1 })).toBe("+25, once a day");
  });

  it("validates what a commissioner enters", () => {
    expect(validateCustom({ ...meditate, label: "  Deep   breaths " })).toMatchObject({ label: "Deep breaths" });
    expect(validateCustom({ ...meditate, label: "" })).toHaveProperty("error");
    expect(validateCustom({ ...meditate, firstPoints: 1.5 })).toHaveProperty("error");
    expect(validateCustom({ ...meditate, firstPoints: 0, afterPoints: 0 })).toHaveProperty("error");
    expect(validateCustom({ ...meditate, dailyMax: 0 })).toHaveProperty("error");
    expect(validateCustom({ ...soda, dailyMax: 1 })).toMatchObject({ afterPoints: 25 });
  });

  it("counts in a league's total only when passed in", () => {
    const a = { ...meditate, id: "m1", type: customType("m1") };
    const entries = [
      { date: "2026-12-30", type: a.type },
      { date: "2026-12-30", type: a.type },
      { date: "2026-12-30", type: "salad" },
    ];
    const data = { startDate: "2026-12-28", entries, checkins: new Set(["2026-12-30"]) };
    const now = { date: "2026-12-30", hour: 9 };
    expect(runningTotal(data, now)).toBe(550);
    expect(runningTotal(data, now, { custom: [a] })).toBe(600);
  });

  it("skips a custom activity in the weeks the league had it turned off", () => {
    const a = { ...meditate, id: "m1", type: customType("m1") };
    const entries = [
      { date: "2026-12-23", type: a.type }, // a week it was turned off
      { date: "2026-12-30", type: a.type }, // a week it counted
    ];
    const data = { startDate: "2026-12-21", entries, checkins: new Set(entries.map((e) => e.date)) };
    const now = { date: "2026-12-30", hour: 9 };
    const customFor = (week: string) => (week === "2026-12-21" ? [] : [a]);
    expect(runningTotal(data, now, { customFor })).toBe(1000 + customPoints(a, 1));
  });
});

describe("custom activity form choices", () => {
  const base = { label: "X", points: 50 } as const;

  it("maps each type onto the built-in scoring patterns", () => {
    const rule = (c: Partial<CustomChoices>) =>
      describeCustom(fromChoices({ ...base, category: "positive", increment: "each", limit: "none", ...c }));
    expect(rule({ category: "negative" })).toBe("−50 each");
    expect(rule({ category: "moderation", points: 25 })).toBe("+25 first of the day, −25 after");
    expect(rule({ points: 25, increment: "halfHour", limit: "twoHours" })).toBe("+25 per 30 min, up to 2 hrs");
    expect(rule({ points: 25, increment: "halfHour", limit: "threeHours" })).toBe("+25 per 30 min, up to 3 hrs");
    expect(rule({ limit: "twice" })).toBe("+50 each, up to 2 a day");
    expect(rule({ increment: "halfHour", limit: "oneHour" })).toBe("+50 per 30 min, up to 1 hr");
    expect(rule({ points: 100, limit: "once" })).toBe("+100, once a day");
    expect(rule({ category: "negative", increment: "halfHour" })).toBe("−50 per 30 min");
  });

  it("drops limits that don't fit the other choices", () => {
    expect(limitAllowed("moderation", "each", "once")).toBe(false);
    expect(limitAllowed("positive", "halfHour", "once")).toBe(false);
    expect(limitAllowed("positive", "each", "twoHours")).toBe(false);
    expect(limitAllowed("moderation", "each", "twice")).toBe(true);
    expect(limitAllowed("positive", "halfHour", "twice")).toBe(false);
    expect(limitAllowed("positive", "each", "threeHours")).toBe(false);
    expect(fromChoices({ ...base, category: "moderation", increment: "each", limit: "once" }).dailyMax).toBeNull();
  });

  it("round-trips every valid combination for editing", () => {
    for (const category of ["negative", "moderation", "positive"] as const) {
      for (const increment of ["each", "halfHour"] as const) {
        for (const limit of ["none", "once", "twice", "oneHour", "twoHours", "threeHours"] as const) {
          if (!limitAllowed(category, increment, limit)) continue;
          const c = { ...base, category, increment, limit };
          expect(toChoices(fromChoices(c))).toEqual(c);
        }
      }
    }
  });
});
