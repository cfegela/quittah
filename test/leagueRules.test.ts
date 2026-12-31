import { describe, expect, it } from "vitest";
import { ALL_ACTIVITY_TYPES, countedAt, customOffAt, lastLogoutUtc, localMidnightUtc, parseDisabled } from "../shared/leagueRules";
import { dayPoints } from "../shared/rules";
import { summarizeWeek } from "../shared/week";

describe("countedAt", () => {
  it("counts everything before any change", () => {
    expect(countedAt([], Date.now())).toBe(ALL_ACTIVITY_TYPES);
  });

  it("applies the latest change at or before the instant", () => {
    const history = [
      { effectiveAt: 100, disabled: ["thc" as const] },
      { effectiveAt: 200, disabled: ["drink" as const, "wine" as const] },
    ];
    expect(countedAt(history, 50).has("thc")).toBe(true);
    expect(countedAt(history, 150).has("thc")).toBe(false);
    expect(countedAt(history, 250).has("thc")).toBe(true);
    expect(countedAt(history, 250).has("drink")).toBe(false);
    expect(countedAt(history, 250).has("salad")).toBe(true);
  });
});

describe("league scoring", () => {
  it("ignores activities the league doesn't count", () => {
    const counts = { drink: 2, salad: 1 };
    expect(dayPoints(counts)).toBe(-100 + 50);
    expect(dayPoints(counts, new Set(["salad"]))).toBe(50);
  });

  it("keeps last week's rules after a mid-week change", () => {
    const tz = "America/New_York";
    const thisMonday = localMidnightUtc("2026-12-28", tz);
    // Drinks stop counting on Wednesday of this week.
    const history = [{ effectiveAt: thisMonday + 2 * 86_400_000, disabled: ["drink" as const] }];
    const data = {
      startDate: "2026-12-01",
      entries: [{ date: "2026-12-22", type: "drink" as const }],
      checkins: new Set(["2026-12-22"]),
    };
    const now = { date: "2026-12-30", hour: 20 };
    const lastWeek = summarizeWeek("2026-12-21", data, now, countedAt(history, thisMonday - 1));
    expect(lastWeek.total).toBe(450); // the drink still counted last week
  });

  it("ignores unknown activity types in stored rules", () => {
    expect(parseDisabled('["thc","teleport"]')).toEqual(["thc"]);
    expect(parseDisabled("not json")).toEqual([]);
  });
});

describe("localMidnightUtc", () => {
  it("finds local midnight, including across DST", () => {
    expect(new Date(localMidnightUtc("2026-12-28", "America/New_York")).toISOString()).toBe("2026-12-28T05:00:00.000Z");
    expect(new Date(localMidnightUtc("2026-07-06", "America/New_York")).toISOString()).toBe("2026-07-06T04:00:00.000Z");
    expect(new Date(localMidnightUtc("2026-12-28", "Asia/Kolkata")).toISOString()).toBe("2026-12-27T18:30:00.000Z");
  });
});

describe("custom activities in a league's rules", () => {
  const history = [
    { effectiveAt: 100, disabled: ["drink", "custom:a"] },
    { effectiveAt: 200, disabled: ["custom:b"] },
  ];
  it("tracks which custom activities were off at each point", () => {
    expect([...customOffAt(history, 50)]).toEqual([]);
    expect([...customOffAt(history, 150)]).toEqual(["custom:a"]);
    expect([...customOffAt(history, 250)]).toEqual(["custom:b"]);
  });
  it("leaves custom types out of the built-in activities that count", () => {
    expect(countedAt(history, 150).has("drink")).toBe(false);
    expect(countedAt(history, 250).has("drink")).toBe(true);
  });
  it("keeps custom types when parsing stored rules", () => {
    expect(parseDisabled('["drink","custom:x","bogus"]')).toEqual(["drink", "custom:x"]);
  });
});

describe("nightly logout", () => {
  const at = (iso: string) => Date.parse(iso);
  it("is 2am today once 2am has passed, in the player's timezone", () => {
    // 10am in New York on Dec 31 (EST, UTC-5): the last logout was 2am that morning.
    expect(lastLogoutUtc(at("2026-12-31T15:00:00Z"), "America/New_York")).toBe(at("2026-12-31T07:00:00Z"));
  });
  it("is 2am yesterday before 2am", () => {
    // 1am in New York on Dec 31: the last logout was 2am on Dec 30.
    expect(lastLogoutUtc(at("2026-12-31T06:00:00Z"), "America/New_York")).toBe(at("2026-12-30T07:00:00Z"));
  });
  it("uses each player's own clock", () => {
    expect(lastLogoutUtc(at("2026-12-31T15:00:00Z"), "Asia/Tokyo")).toBe(at("2026-12-31T17:00:00Z") - 24 * 3600 * 1000);
    expect(lastLogoutUtc(at("2026-12-31T15:00:00Z"), "UTC")).toBe(at("2026-12-31T02:00:00Z"));
  });
  it("handles the night clocks go back", () => {
    // Nov 1, 2026: New York goes from EDT (UTC-4) to EST (UTC-5) at 2am EDT.
    expect(lastLogoutUtc(at("2026-11-01T12:00:00Z"), "America/New_York")).toBe(at("2026-11-01T07:00:00Z"));
  });
});
