import { describe, expect, it } from "vitest";
import { finalizeDue, rolloverDue, seasonFor, seasonWindow, withRanks } from "../shared/season";
import { runningTotal } from "../shared/week";

describe("seasonFor", () => {
  const s1 = { number: 1, start: null, end: "2027-01-03" }; // Season 1 ends Sunday, Jan 3

  it("stays in the season through its last day", () => {
    expect(seasonFor(s1, null, "2027-01-03")).toEqual(s1);
  });
  it("moves to the next season on the Monday after, with no end date", () => {
    expect(seasonFor(s1, null, "2027-01-04")).toEqual({ number: 2, start: "2027-01-04", end: null });
  });
  it("keeps a player on the old season's last day after the next one is recorded", () => {
    const s2 = { number: 2, start: "2027-01-04", end: null };
    expect(seasonFor(s2, s1, "2027-01-03")).toEqual(s1);
    expect(seasonFor(s2, s1, "2027-01-04")).toEqual(s2);
  });
  it("leaves a season with no end date running", () => {
    expect(seasonFor({ number: 1, start: null, end: null }, null, "2030-01-01").number).toBe(1);
  });
});

describe("season timing", () => {
  it("records the next season once it's Monday everywhere", () => {
    expect(rolloverDue("2027-01-03", Date.parse("2027-01-04T11:59:00Z"))).toBe(false);
    expect(rolloverDue("2027-01-03", Date.parse("2027-01-04T12:00:00Z"))).toBe(true);
  });
  it("fixes final standings once the last Sunday is locked everywhere", () => {
    expect(finalizeDue("2027-01-03", Date.parse("2027-01-05T11:59:00Z"))).toBe(false);
    expect(finalizeDue("2027-01-03", Date.parse("2027-01-05T12:00:00Z"))).toBe(true);
  });
});

describe("season scores", () => {
  const entries = [
    { date: "2026-12-30", type: "salad" }, // Season 1
    { date: "2027-01-05", type: "salad" }, // Season 2
  ];
  const data = { startDate: "2026-12-28", entries, checkins: new Set(entries.map((e) => e.date)) };

  it("counts Season 1 from the start and freezes it at its end", () => {
    const s1 = seasonWindow({ number: 1, start: null, end: "2027-01-03" });
    expect(runningTotal(data, { date: "2027-01-10", hour: 9 }, { window: s1 })).toBe(500 + 50);
  });
  it("starts the next season over at Monday's 500", () => {
    const s2 = seasonWindow({ number: 2, start: "2027-01-04", end: null });
    expect(runningTotal(data, { date: "2027-01-04", hour: 9 }, { window: s2 })).toBe(500);
    expect(runningTotal(data, { date: "2027-01-05", hour: 9 }, { window: s2 })).toBe(550);
  });
});

describe("withRanks", () => {
  it("shares ranks on ties", () => {
    expect(withRanks([{ score: 100 }, { score: 90 }, { score: 90 }, { score: 80 }]).map((s) => s.rank)).toEqual([1, 2, 2, 4]);
  });
});
