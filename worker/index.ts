import { Hono, type Context } from "hono";
import { ACTIVITY_BY_TYPE, isActivityType, type ActivityType } from "../shared/rules";
import {
  addDays,
  canLog,
  isValidTimeZone,
  localNow,
  summarizeWeek,
  weekStart,
  type LocalNow,
  type WeekSummary,
} from "../shared/week";
import { authRoutes, clearSessionCookie, getSessionUserId, randomToken } from "./auth";
import type { AppEnv, Env } from "./env";
import { emailRoutes, sendDueReminders } from "./reminders";

export { LeagueRoom } from "./leagueRoom";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface UserRow {
  id: string;
  reminders_enabled?: number;
  name: string;
  email: string;
  picture: string | null;
  timezone: string | null;
  start_date: string | null;
}
interface EntryRow {
  user_id: string;
  date: string;
  type: ActivityType;
}
interface CheckinRow {
  user_id: string;
  date: string;
}

interface PlayerScore {
  now: LocalNow;
  week: WeekSummary;
  /** Final total for the previous week, or null if the player hadn't started yet. */
  lastWeek: number | null;
  lastWeekSummary: WeekSummary;
}

function scorePlayer(user: UserRow, entries: EntryRow[], checkins: CheckinRow[], at: Date): PlayerScore {
  const now = localNow(at, user.timezone ?? "UTC");
  const startDate = user.start_date ?? now.date;
  const mine = entries.filter((e) => e.user_id === user.id);
  const data = {
    startDate,
    entries: mine,
    checkins: new Set(checkins.filter((ch) => ch.user_id === user.id).map((ch) => ch.date)),
  };
  const thisStart = weekStart(now.date);
  const lastStart = addDays(thisStart, -7);
  const week = summarizeWeek(thisStart, data, now);
  const lastWeekSummary = summarizeWeek(lastStart, data, now);
  const lastWeek = startDate > lastWeekSummary.end ? null : lastWeekSummary.total;
  return { now, week, lastWeek, lastWeekSummary };
}

/** Earliest local date any timezone could need for this week and last week. */
function minRelevantDate(at: Date): string {
  return addDays(at.toISOString().slice(0, 10), -16);
}

const app = new Hono<AppEnv>();

// Send www.quittah.com and the workers.dev URL to the canonical origin.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  const canonical = c.env.CANONICAL_HOST;
  if (canonical && url.hostname !== canonical && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    url.protocol = "https:";
    url.host = canonical;
    return c.redirect(url.toString(), 301);
  }
  await next();
});

app.route("/auth", authRoutes);
app.route("/email", emailRoutes);

const api = new Hono<AppEnv>();

// Reject cross-site writes; the session cookie is SameSite=Lax, this is belt and braces.
api.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("Origin");
    if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Bad origin" }, 403);
  }
  const userId = await getSessionUserId(c);
  if (!userId) return c.json({ error: "Not signed in" }, 401);
  c.set("userId", userId);
  await next();
});

async function loadUser(env: Env, userId: string): Promise<UserRow> {
  const user = await env.DB.prepare(
    "SELECT id, name, email, picture, timezone, start_date FROM users WHERE id = ?",
  )
    .bind(userId)
    .first<UserRow>();
  if (!user) throw new Error("User not found");
  return user;
}

async function meState(env: Env, userId: string) {
  const at = new Date();
  const since = minRelevantDate(at);
  const [userRes, entriesRes, checkinsRes, leaguesRes] = await env.DB.batch([
    env.DB.prepare(
      "SELECT id, name, email, picture, timezone, start_date, reminders_enabled FROM users WHERE id = ?",
    ).bind(userId),
    env.DB.prepare("SELECT user_id, date, type FROM entries WHERE user_id = ? AND date >= ?").bind(userId, since),
    env.DB.prepare("SELECT user_id, date FROM checkins WHERE user_id = ? AND date >= ?").bind(userId, since),
    env.DB.prepare(
      `SELECT l.id, l.name, (SELECT COUNT(*) FROM league_members x WHERE x.league_id = l.id) AS member_count
       FROM leagues l JOIN league_members m ON m.league_id = l.id
       WHERE m.user_id = ? ORDER BY m.joined_at`,
    ).bind(userId),
  ]);
  const user = (userRes.results as unknown as UserRow[])[0];
  const score = scorePlayer(
    user,
    entriesRes.results as unknown as EntryRow[],
    checkinsRes.results as unknown as CheckinRow[],
    at,
  );
  const yesterday = addDays(score.now.date, -1);
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      picture: user.picture,
      timezone: user.timezone,
      remindersEnabled: user.reminders_enabled === 1,
    },
    today: score.now.date,
    yesterdayOpen: user.start_date !== null && yesterday >= user.start_date && canLog(yesterday, score.now),
    yesterday: [...score.week.days, ...score.lastWeekSummary.days].find((d) => d.date === yesterday)!,
    week: score.week,
    lastWeek: score.lastWeek,
    leagues: (leaguesRes.results as { id: string; name: string; member_count: number }[]).map((l) => ({
      id: l.id,
      name: l.name,
      memberCount: l.member_count,
    })),
  };
}

/** Tell every league this player belongs to that the leaderboard changed. */
function notifyLeaguesOf(c: Context<AppEnv>, userId: string) {
  c.executionCtx.waitUntil(
    (async () => {
      const { results } = await c.env.DB.prepare("SELECT league_id FROM league_members WHERE user_id = ?")
        .bind(userId)
        .all<{ league_id: string }>();
      await Promise.all(results.map((r) => notifyLeague(c.env, r.league_id)));
    })(),
  );
}

function notifyLeague(env: Env, leagueId: string) {
  return env.LEAGUE_ROOM.get(env.LEAGUE_ROOM.idFromName(leagueId)).notify();
}

async function readJson<T>(c: Context<AppEnv>): Promise<Partial<T>> {
  try {
    return (await c.req.json()) as Partial<T>;
  } catch {
    return {};
  }
}

api.get("/me", async (c) => c.json(await meState(c.env, c.get("userId"))));

// Permanently delete the account and everything logged under it.
api.delete("/me", async (c) => {
  const userId = c.get("userId");
  const { results: leagues } = await c.env.DB.prepare("SELECT league_id FROM league_members WHERE user_id = ?")
    .bind(userId)
    .all<{ league_id: string }>();
  await c.env.DB.batch([
    // Hand leagues this player owns to their longest-standing other member...
    c.env.DB.prepare(
      `UPDATE leagues SET owner_id = (
         SELECT user_id FROM league_members WHERE league_id = leagues.id AND user_id != ?1 ORDER BY joined_at LIMIT 1)
       WHERE owner_id = ?1 AND EXISTS (SELECT 1 FROM league_members WHERE league_id = leagues.id AND user_id != ?1)`,
    ).bind(userId),
    // ...and delete the ones nobody else is in.
    c.env.DB.prepare("DELETE FROM leagues WHERE owner_id = ?").bind(userId),
    // Sessions, entries, check-ins and memberships cascade from the user row.
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  // Leagues the player had left (but still owned) are covered above; clean up any now-empty ones.
  await c.env.DB.prepare("DELETE FROM leagues WHERE NOT EXISTS (SELECT 1 FROM league_members m WHERE m.league_id = leagues.id)").run();
  clearSessionCookie(c);
  c.executionCtx.waitUntil(Promise.all(leagues.map((l) => notifyLeague(c.env, l.league_id))));
  return c.json({ ok: true });
});

api.put("/me", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ timezone: string; reminders: boolean }>(c);
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== "string" || !isValidTimeZone(body.timezone)) {
      return c.json({ error: "Invalid timezone" }, 400);
    }
    const today = localNow(new Date(), body.timezone).date;
    await c.env.DB.prepare("UPDATE users SET timezone = ?, start_date = COALESCE(start_date, ?) WHERE id = ?")
      .bind(body.timezone, today, userId)
      .run();
    notifyLeaguesOf(c, userId);
  }
  if (body.reminders !== undefined) {
    if (typeof body.reminders !== "boolean") return c.json({ error: "Invalid reminders setting" }, 400);
    await c.env.DB.prepare("UPDATE users SET reminders_enabled = ? WHERE id = ?")
      .bind(body.reminders ? 1 : 0, userId)
      .run();
  }
  return c.json(await meState(c.env, userId));
});

/** Validate that `date` may be logged right now in the player's timezone. */
async function checkLoggable(c: Context<AppEnv>, date: unknown): Promise<string | Response> {
  if (typeof date !== "string" || !DATE_RE.test(date)) return c.json({ error: "Invalid date" }, 400);
  const user = await loadUser(c.env, c.get("userId"));
  if (!user.timezone || !user.start_date) return c.json({ error: "Set your timezone first" }, 409);
  if (date < user.start_date) return c.json({ error: "That day is before you started playing." }, 409);
  const now = localNow(new Date(), user.timezone);
  if (date > now.date) return c.json({ error: "You can't log a day that hasn't happened yet." }, 409);
  if (!canLog(date, now)) {
    return c.json({ error: "That day is locked. Each day closes at midnight at the end of the next day." }, 409);
  }
  return date;
}

api.post("/entries", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; type: string }>(c);
  if (!isActivityType(body.type)) return c.json({ error: "Unknown activity" }, 400);
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;

  const max = ACTIVITY_BY_TYPE[body.type].dailyMax;
  const id = crypto.randomUUID();
  // The count check and insert run as one statement so concurrent taps can't exceed the cap.
  const insert = await c.env.DB.prepare(
    `INSERT INTO entries (id, user_id, date, type, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE ?6 IS NULL OR (SELECT COUNT(*) FROM entries WHERE user_id = ?2 AND date = ?3 AND type = ?4) < ?6`,
  )
    .bind(id, userId, date, body.type, Date.now(), max)
    .run();
  if (insert.meta.changes === 0) {
    return c.json({ error: "You've hit today's limit for that one." }, 409);
  }
  await c.env.DB.prepare("INSERT OR IGNORE INTO checkins (user_id, date) VALUES (?, ?)").bind(userId, date).run();
  notifyLeaguesOf(c, userId);
  return c.json(await meState(c.env, userId));
});

api.post("/entries/remove", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; type: string }>(c);
  if (!isActivityType(body.type)) return c.json({ error: "Unknown activity" }, 400);
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;
  await c.env.DB.prepare(
    `DELETE FROM entries WHERE id = (
       SELECT id FROM entries WHERE user_id = ? AND date = ? AND type = ? ORDER BY created_at DESC LIMIT 1)`,
  )
    .bind(userId, date, body.type)
    .run();
  // A day counts as logged only while it has at least one entry.
  await c.env.DB.prepare(
    "DELETE FROM checkins WHERE user_id = ?1 AND date = ?2 AND NOT EXISTS (SELECT 1 FROM entries WHERE user_id = ?1 AND date = ?2)",
  )
    .bind(userId, date)
    .run();
  notifyLeaguesOf(c, userId);
  return c.json(await meState(c.env, userId));
});

// ---- Leagues ----

async function isMember(env: Env, leagueId: string, userId: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 AS ok FROM league_members WHERE league_id = ? AND user_id = ?")
    .bind(leagueId, userId)
    .first();
  return row !== null;
}

api.post("/leagues", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ name: string }>(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 60) return c.json({ error: "League name must be 1–60 characters" }, 400);
  const id = crypto.randomUUID();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO leagues (id, name, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)").bind(
      id,
      name,
      userId,
      randomToken(9),
      now,
    ),
    c.env.DB.prepare("INSERT INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)").bind(
      id,
      userId,
      now,
    ),
  ]);
  return c.json({ id });
});

api.get("/leagues/:id", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  const league = await c.env.DB.prepare("SELECT id, name, owner_id, invite_code FROM leagues WHERE id = ?")
    .bind(leagueId)
    .first<{ id: string; name: string; owner_id: string; invite_code: string }>();
  if (!league || !(await isMember(c.env, leagueId, userId))) return c.json({ error: "League not found" }, 404);

  const at = new Date();
  const since = minRelevantDate(at);
  const [usersRes, entriesRes, checkinsRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT u.id, u.name, u.email, u.picture, u.timezone, u.start_date
       FROM league_members m JOIN users u ON u.id = m.user_id WHERE m.league_id = ?`,
    ).bind(leagueId),
    c.env.DB.prepare(
      `SELECT e.user_id, e.date, e.type FROM entries e JOIN league_members m ON m.user_id = e.user_id
       WHERE m.league_id = ? AND e.date >= ?`,
    ).bind(leagueId, since),
    c.env.DB.prepare(
      `SELECT ch.user_id, ch.date FROM checkins ch JOIN league_members m ON m.user_id = ch.user_id
       WHERE m.league_id = ? AND ch.date >= ?`,
    ).bind(leagueId, since),
  ]);
  const entries = entriesRes.results as unknown as EntryRow[];
  const checkins = checkinsRes.results as unknown as CheckinRow[];
  // Totals only: individual activities stay private.
  const standings = (usersRes.results as unknown as UserRow[])
    .map((u) => {
      const s = scorePlayer(u, entries, checkins, at);
      return { userId: u.id, name: u.name, picture: u.picture, score: s.week.total, lastWeek: s.lastWeek };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  return c.json({
    league: {
      id: league.id,
      name: league.name,
      inviteCode: league.invite_code,
      isOwner: league.owner_id === userId,
    },
    standings,
  });
});

api.get("/leagues/:id/ws", async (c) => {
  const leagueId = c.req.param("id");
  if (!(await isMember(c.env, leagueId, c.get("userId")))) return c.json({ error: "League not found" }, 404);
  if (c.req.header("Upgrade") !== "websocket") return c.json({ error: "Expected WebSocket" }, 426);
  return c.env.LEAGUE_ROOM.get(c.env.LEAGUE_ROOM.idFromName(leagueId)).fetch(c.req.raw);
});

api.post("/leagues/:id/leave", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM league_members WHERE league_id = ? AND user_id = ?").bind(leagueId, userId).run();
  // Remove a league once its last member leaves.
  await c.env.DB.prepare(
    "DELETE FROM leagues WHERE id = ? AND NOT EXISTS (SELECT 1 FROM league_members WHERE league_id = ?)",
  )
    .bind(leagueId, leagueId)
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

api.get("/invites/:code", async (c) => {
  const league = await c.env.DB.prepare(
    `SELECT l.id, l.name, (SELECT COUNT(*) FROM league_members m WHERE m.league_id = l.id) AS member_count
     FROM leagues l WHERE l.invite_code = ?`,
  )
    .bind(c.req.param("code"))
    .first<{ id: string; name: string; member_count: number }>();
  if (!league) return c.json({ error: "This invite link is not valid." }, 404);
  return c.json({
    league: { id: league.id, name: league.name, memberCount: league.member_count },
    isMember: await isMember(c.env, league.id, c.get("userId")),
  });
});

api.post("/invites/:code/join", async (c) => {
  const userId = c.get("userId");
  const league = await c.env.DB.prepare("SELECT id FROM leagues WHERE invite_code = ?")
    .bind(c.req.param("code"))
    .first<{ id: string }>();
  if (!league) return c.json({ error: "This invite link is not valid." }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)")
    .bind(league.id, userId, Date.now())
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, league.id));
  return c.json({ id: league.id });
});

app.route("/api", api);

// Everything else is the SPA and its static files.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Something went wrong" }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendDueReminders(env));
  },
} satisfies ExportedHandler<Env>;
