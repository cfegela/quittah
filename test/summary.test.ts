import { describe, expect, it } from "vitest";
import { cleanSummary, dueWeeklySummary, factsPrompt, fallbackSummary, personalWeek, shortName, summaryEmail, weekFacts } from "../worker/summary";

const at = (date: string, hh: number, mm = 0) => ({ date, minutes: hh * 60 + mm });

describe("dueWeeklySummary", () => {
  it("is due Monday from 10am to 12:30pm, for the week that just ended", () => {
    // Jan 4, 2027 is a Monday.
    expect(dueWeeklySummary(at("2027-01-04", 9, 59))).toBeNull();
    expect(dueWeeklySummary(at("2027-01-04", 10))).toBe("2026-12-28");
    expect(dueWeeklySummary(at("2027-01-04", 12, 29))).toBe("2026-12-28");
    expect(dueWeeklySummary(at("2027-01-04", 12, 30))).toBeNull();
  });
  it("is never due on other days", () => {
    expect(dueWeeklySummary(at("2027-01-05", 10))).toBeNull();
    expect(dueWeeklySummary(at("2027-01-03", 10))).toBeNull();
  });
});

describe("weekFacts", () => {
  const entries = [
    { date: "2026-12-28", type: "exercise" },
    { date: "2026-12-28", type: "exercise" },
    { date: "2026-12-29", type: "drink" },
    { date: "2026-12-30", type: "salad" },
    { date: "2026-12-30", type: "custom:abc" },
    { date: "2026-12-22", type: "salad" }, // the week before
  ];
  const data = {
    startDate: "2026-12-21",
    entries,
    checkins: new Set(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-22"]),
  };
  const facts = weekFacts({
    data,
    weekStart: "2026-12-28",
    today: "2027-01-04",
    custom: [{ id: "abc", type: "custom:abc", label: "Walk the dog", unit: "time", firstPoints: 25, afterPoints: 25, dailyMax: null }],
    league: { name: "Book Club", season: 2, seasonEnded: false, score: 1234, rank: 2, of: 5 },
  });

  it("totals the week's activity points and compares with the week before", () => {
    expect(facts.points).toBe(50 - 50 + 50 + 25); // exercise x2, a drink, a salad, the league's walk
    expect(facts.previousPoints).toBe(50);
    expect(facts.daysLogged).toBe(3);
    expect(facts.days.map((d) => d.day)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  });

  it("lists activities by how often they were logged, with league-only ones apart", () => {
    expect(facts.activities[0]).toMatchObject({ label: "Physical Exercise", count: 2, points: 50 });
    expect(facts.leagueActivities).toEqual([{ label: "Walk the dog", count: 1, points: 25 }]);
  });

  it("counts only the activities the league counts", () => {
    const noDrinks = weekFacts({
      data,
      weekStart: "2026-12-28",
      today: "2027-01-04",
      counted: new Set(["exercise", "salad"]),
      league: { name: "L", season: 1, seasonEnded: false, score: 0, rank: null, of: 1 },
    });
    expect(noDrinks.points).toBe(50 + 50); // the drink doesn't count here
  });

  it("has no week before for a player who just started", () => {
    const fresh = weekFacts({ data: { ...data, startDate: "2026-12-28" }, weekStart: "2026-12-28", today: "2027-01-04", league: { name: "L", season: 1, seasonEnded: false, score: 0, rank: null, of: 1 } });
    expect(fresh.previousPoints).toBeNull();
  });

  it("keeps names out of what the model sees", () => {
    const prompt = factsPrompt(facts);
    expect(prompt).toContain("Physical Exercise");
    expect(prompt).not.toContain("Walk the dog");
    expect(prompt).not.toContain("Book Club");
    expect(prompt).toContain("League-only activities (names not shared): logged 1 times, +25 points in total.");
  });
});

describe("cleanSummary", () => {
  it("strips markdown and rejects empty output", () => {
    expect(cleanSummary("## Nice week\n\n**You** did great this week, with more exercise than before.\n- Try more sleep"))
      .toBe("Nice week\n\nYou did great this week, with more exercise than before.\nTry more sleep");
    expect(cleanSummary("   ")).toBeNull();
  });
});

describe("summary email", () => {
  const facts = weekFacts({
    data: { startDate: "2026-12-28", entries: [], checkins: new Set() },
    weekStart: "2026-12-28",
    today: "2027-01-04",
    league: { name: "<b>Crew</b>", season: 1, seasonEnded: true, score: 900, rank: 1, of: 3 },
  });
  const other = weekFacts({
    data: { startDate: "2026-12-28", entries: [{ date: "2026-12-29", type: "salad" }], checkins: new Set(["2026-12-29"]) },
    weekStart: "2026-12-28",
    today: "2027-01-04",
    league: { name: "Default", season: 3, seasonEnded: false, score: 550, rank: null, of: 1 },
  });

  it("falls back to a plain recap", () => {
    expect(fallbackSummary(facts)).toContain("didn't log any days");
  });

  it("escapes league names and links its own unsubscribe", () => {
    const mail = summaryEmail({ name: "Sam Lee", email: "sam@example.com", unsubscribe_token: "a".repeat(32) }, [
      { facts, summary: "A good week.\n\nThis week, try: rest." },
      { facts: other, summary: fallbackSummary(other) },
    ]);
    expect(mail.subject).toBe("Your Week As A Quittah: Dec 28 – Jan 3");
    expect(mail.html).toContain("&#60;b&#62;Crew&#60;/b&#62;");
    expect(mail.html).not.toContain("<b>Crew</b>");
    expect(mail.text).toContain("Hi Sam,");
    // A section per league, each with its own recap and score.
    expect(mail.text).toContain("<B>CREW</B> · SEASON 1 FINAL");
    expect(mail.text).toContain("Season 1 score: 900 · 1st of 3");
    expect(mail.text).toContain("DEFAULT · SEASON 3");
    expect(mail.text).toContain("Season 3 score: 550");
    expect(mail.text).not.toContain("550 · ");
    expect(mail.headers["List-Unsubscribe"]).toContain("/email/unsubscribe-summary?t=");
  });
});

describe("shortName", () => {
  it("keeps short league names and shortens long ones", () => {
    expect(shortName("Book Club")).toBe("Book Club");
    const long = "The Extremely Long Named Sober October Fantasy League";
    expect(shortName(long)).toBe("The Extremely Long Named So…");
    expect([...shortName(long)].length).toBe(28);
  });
});

describe("personal flags", () => {
  const activities = [
    { id: "m", label: "Meditate", flag: "green" as const },
    { id: "d", label: "Doomscrolling", flag: "red" as const },
    { id: "q", label: "Quiet one", flag: "green" as const },
  ];
  const logs = [
    { activity_id: "m", date: "2026-12-28" },
    { activity_id: "m", date: "2026-12-30" },
    { activity_id: "d", date: "2027-01-03" },
    { activity_id: "d", date: "2026-12-22" }, // the week before
    { activity_id: "d", date: "2026-12-23" },
    { activity_id: "gone", date: "2026-12-29" }, // deleted since
  ];

  it("counts by flag against the week before, and by activity for the email", () => {
    const p = personalWeek(activities, logs, "2026-12-28")!;
    expect(p.green).toEqual({ count: 2, previous: 0 });
    expect(p.red).toEqual({ count: 1, previous: 2 });
    expect(p.activities).toEqual([
      { label: "Meditate", flag: "green", count: 2 },
      { label: "Doomscrolling", flag: "red", count: 1 },
    ]);
  });

  it("is left out when nothing was logged either week", () => {
    expect(personalWeek(activities, [], "2026-12-28")).toBeNull();
    expect(personalWeek([], logs, "2026-12-28")).toBeNull();
  });

  const facts = {
    ...weekFacts({
      data: { startDate: "2026-12-21", entries: [], checkins: new Set<string>() },
      weekStart: "2026-12-28",
      today: "2027-01-04",
      league: { name: "L", season: 1, seasonEnded: false, score: 500, rank: null, of: 1 },
    }),
    personal: personalWeek(activities, logs, "2026-12-28"),
  };

  it("gives the model counts by flag only, never names", () => {
    const prompt = factsPrompt(facts);
    expect(prompt).toContain("green flags logged 2 times (0 the week before); red flags logged 1 times (2 the week before)");
    expect(prompt).not.toContain("Meditate");
    expect(prompt).not.toContain("Doomscrolling");
  });

  it("lists them by name once, in the player's own email", () => {
    const mail = summaryEmail({ name: "Pam", email: "pam@example.com", unsubscribe_token: "b".repeat(32) }, [
      { facts, summary: fallbackSummary(facts) },
      { facts: { ...facts, personal: undefined }, summary: fallbackSummary(facts) },
    ]);
    expect(mail.text).toContain("PERSONAL FLAGS\n\nMeditate (green flag): 2 times\nDoomscrolling (red flag): 1 time");
    expect(mail.text.match(/PERSONAL FLAGS/g)).toHaveLength(1);
  });
});
