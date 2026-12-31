import { describe, expect, it } from "vitest";
import { dueLeagueReminder, dueReminder, localClock, reminderEmail } from "../worker/reminders";

const at = (date: string, hh: number, mm = 0) => ({ date, minutes: hh * 60 + mm });
const START = "2026-12-01";

describe("dueReminder", () => {
  it("sends the evening reminder from 8:30pm when today isn't logged", () => {
    expect(dueReminder(at("2026-12-30", 20, 29), START, new Set())).toBeNull();
    expect(dueReminder(at("2026-12-30", 20, 30), START, new Set())).toEqual({ kind: "evening", date: "2026-12-30" });
    expect(dueReminder(at("2026-12-30", 22, 45), START, new Set())).toEqual({ kind: "evening", date: "2026-12-30" });
    expect(dueReminder(at("2026-12-30", 23, 0), START, new Set())).toBeNull();
  });

  it("skips the evening reminder once today is logged", () => {
    expect(dueReminder(at("2026-12-30", 21), START, new Set(["2026-12-30"]))).toBeNull();
  });

  it("sends the morning reminder about yesterday until it locks", () => {
    expect(dueReminder(at("2026-12-31", 8, 59), START, new Set())).toBeNull();
    expect(dueReminder(at("2026-12-31", 9), START, new Set())).toEqual({ kind: "morning", date: "2026-12-30" });
    expect(dueReminder(at("2026-12-31", 11, 29), START, new Set())).toEqual({ kind: "morning", date: "2026-12-30" });
    expect(dueReminder(at("2026-12-31", 11, 30), START, new Set())).toBeNull();
    expect(dueReminder(at("2026-12-31", 9), START, new Set(["2026-12-30"]))).toBeNull();
  });

  it("never reminds about days before the player started", () => {
    expect(dueReminder(at("2026-12-31", 9), "2026-12-31", new Set())).toBeNull();
    expect(dueReminder(at("2026-12-31", 21), "2026-12-31", new Set())).toEqual({ kind: "evening", date: "2026-12-31" });
  });
});

describe("localClock", () => {
  it("uses the player's timezone, including half-hour offsets", () => {
    const t = new Date("2026-12-31T01:30:00Z");
    expect(localClock(t, "America/New_York")).toEqual({ date: "2026-12-30", minutes: 20 * 60 + 30 });
    expect(localClock(t, "Asia/Kolkata")).toEqual({ date: "2026-12-31", minutes: 7 * 60 });
  });
});

describe("reminderEmail", () => {
  const user = { name: "Alex Rivera", email: "alex@example.com", unsubscribe_token: "a".repeat(32) };

  it("includes one-click unsubscribe headers", () => {
    const m = reminderEmail(user, "evening");
    expect(m.headers["List-Unsubscribe"]).toBe(`<https://quittah.com/email/unsubscribe?t=${"a".repeat(32)}>`);
    expect(m.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(m.text).toContain("Hi Alex,");
  });

  it("links the morning reminder to yesterday", () => {
    expect(reminderEmail(user, "morning").html).toContain("https://quittah.com/?day=yesterday");
  });

  it("escapes names in HTML", () => {
    expect(reminderEmail({ ...user, name: "<b>x</b>" }, "evening").html).toContain("&#60;b&#62;x&#60;/b&#62;");
  });
});

describe("reminders across leagues", () => {
  const evening = at("2026-12-30", 21);
  it("reminds when any league is still unlogged, naming those leagues", () => {
    const due = dueLeagueReminder(evening, START, [
      { id: "d", name: "Default", joined: START, logged: new Set(["2026-12-30"]) },
      { id: "b", name: "Book Club", joined: START, logged: new Set() },
    ]);
    expect(due).toEqual({ kind: "evening", date: "2026-12-30", leagues: ["Book Club"], leagueId: "b" });
  });
  it("stays quiet once every league is logged", () => {
    const logged = new Set(["2026-12-30"]);
    expect(dueLeagueReminder(evening, START, [{ id: "a", name: "A", joined: START, logged }, { id: "b", name: "B", joined: START, logged }])).toBeNull();
  });
  it("doesn't count a league before the day it was joined", () => {
    const morning = at("2026-12-31", 9);
    expect(dueLeagueReminder(morning, START, [{ id: "n", name: "New", joined: "2026-12-31", logged: new Set() }])).toBeNull();
  });
  it("names the leagues in the email", () => {
    const mail = reminderEmail({ name: "Sam", email: "s@example.com", unsubscribe_token: "a".repeat(32) }, "evening", ["Book Club", "Default"]);
    expect(mail.text).toContain("You haven’t logged today in Book Club and Default yet.");
    const morning = reminderEmail({ name: "Sam", email: "s@example.com", unsubscribe_token: "a".repeat(32) }, "morning", [], "lg1");
    expect(morning.text).toContain("https://quittah.com/?league=lg1&day=yesterday");
  });
});
