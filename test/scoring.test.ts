import { describe, expect, it } from "vitest";
import { dayPoints, pointsFor } from "../shared/rules";
import { addDays, canLog, isLocked, localNow, summarizeWeek, weekStart } from "../shared/week";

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
    expect(pointsFor("salad", 2)).toBe(50);
    expect(pointsFor("sex", 1)).toBe(50);
    expect(pointsFor("hobbies", 4)).toBe(100);
    expect(pointsFor("hobbies", 5)).toBe(100);
    expect(pointsFor("social", 3)).toBe(-75); // no daily cap
    expect(pointsFor("reading", 4)).toBe(100);
    expect(pointsFor("reading", 6)).toBe(100);
    expect(pointsFor("meds", 1)).toBe(50);
    expect(pointsFor("sleep", 1)).toBe(50);
  });
  it("sums a perfect day to 600", () => {
    expect(dayPoints({ thc: 1, wine: 1, exercise: 4, reading: 4, hobbies: 4, meds: 1, sleep: 1, salad: 1, sex: 1 })).toBe(600);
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
