import { describe, expect, it } from "vitest";
import { cleanSummary, dueWeeklySummary, factsPrompt, fallbackSummary, shortName, summaryEmail, weekFacts } from "../worker/summary";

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
    customLabels: new Map([["custom:abc", "Walk the dog"]]),
    leagues: [{ name: "Book Club", season: 2, seasonEnded: false, score: 1234, rank: 2, of: 5 }],
  });

  it("totals the week's activity points and compares with the week before", () => {
    expect(facts.points).toBe(50 - 50 + 50); // exercise x2, a drink, a salad
    expect(facts.previousPoints).toBe(50);
    expect(facts.daysLogged).toBe(3);
    expect(facts.days.map((d) => d.day)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  });

  it("lists activities by how often they were logged, with league-only ones apart", () => {
    expect(facts.activities[0]).toMatchObject({ label: "Physical Exercise", count: 2, points: 50 });
    expect(facts.leagueActivities).toEqual([{ label: "Walk the dog", count: 1 }]);
  });

  it("has no week before for a player who just started", () => {
    const fresh = weekFacts({ ...{ data: { ...data, startDate: "2026-12-28" } }, weekStart: "2026-12-28", today: "2027-01-04", customLabels: new Map(), leagues: [] });
    expect(fresh.previousPoints).toBeNull();
  });

  it("keeps names out of what the model sees", () => {
    const prompt = factsPrompt(facts);
    expect(prompt).toContain("Physical Exercise");
    expect(prompt).not.toContain("Walk the dog");
    expect(prompt).not.toContain("Book Club");
    expect(prompt).toContain("League-only activities logged: 1 times.");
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
    customLabels: new Map(),
    leagues: [{ name: "<b>Crew</b>", season: 1, seasonEnded: true, score: 900, rank: 1, of: 3 }],
  });

  it("falls back to a plain recap", () => {
    expect(fallbackSummary(facts)).toContain("didn't log any days");
  });

  it("escapes league names and links its own unsubscribe", () => {
    const mail = summaryEmail({ name: "Sam Lee", email: "sam@example.com", unsubscribe_token: "a".repeat(32) }, facts, "A good week.\n\nThis week, try: rest.");
    expect(mail.subject).toBe("Your Week As A Quittah: Dec 28 – Jan 3");
    expect(mail.html).toContain("&#60;b&#62;Crew&#60;/b&#62;");
    expect(mail.html).not.toContain("<b>Crew</b>");
    expect(mail.text).toContain("Hi Sam,");
    expect(mail.text).toContain("<b>Crew</b> · Season 1 final: 900 · 1st of 3");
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
