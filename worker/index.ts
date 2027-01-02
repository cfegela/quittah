import { Hono, type Context } from "hono";
import { ACTIVITIES, ACTIVITY_BY_TYPE, isActivityType } from "../shared/rules";
import { countedAt, customOffAt, localMidnightUtc, parseDisabled, type RulesChange } from "../shared/leagueRules";
import { CUSTOM_LIMITS, customIdOf, customType, validateCustom, type CustomActivity } from "../shared/custom";
import { PERSONAL_LIMITS, validatePersonal, type PersonalActivity, type PersonalFlag } from "../shared/personal";
import {
  addDays,
  canLog,
  isSunday,
  seasonLatestEnd,
  isValidTimeZone,
  localNow,
  runningTotal,
  summarizeWeek,
  weekStart,
  type DateWindow,
  type LocalNow,
  type WeekSummary,
} from "../shared/week";
import { authRoutes, clearSessionCookie, deleteStaleSessions, getSessionUserId } from "./auth";
import { createLeague } from "./leagues";
import { finalizeDue, rankOf, rolloverDue, seasonFor, seasonWindow, withRanks, type Season, type Standing } from "../shared/season";
import type { AppEnv, Env } from "./env";
import { emailRoutes, localClock, sendDueReminders } from "./reminders";
import { aiSummary, dueWeeklySummary, fallbackSummary, personalWeek, summaryEmail, weekFacts, type WeekFacts } from "./summary";

export { LeagueRoom } from "./leagueRoom";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface UserRow {
  id: string;
  reminders_enabled?: number;
  weekly_summary_enabled?: number;
  /** Display name if set, else the Google name. */
  name: string;
  google_name?: string;
  display_name?: string | null;
  email: string;
  timezone: string | null;
  start_date: string | null;
}
interface EntryRow {
  user_id: string;
  date: string;
  /** When it was logged (ms). On the day a player joins a league, only entries logged after joining count there. */
  created_at: number;
  /** A built-in activity type, or "custom:<id>". */
  type: string;
}

interface CustomRow {
  id: string;
  league_id: string;
  label: string;
  unit: string;
  first_points: number;
  after_points: number;
  daily_max: number | null;
  deleted_at: number | null;
}

const CUSTOM_COLUMNS = "a.id, a.league_id, a.label, a.unit, a.first_points, a.after_points, a.daily_max, a.deleted_at";

function toCustom(r: CustomRow): CustomActivity {
  return {
    id: r.id,
    type: customType(r.id),
    label: r.label,
    unit: r.unit,
    firstPoints: r.first_points,
    afterPoints: r.after_points,
    dailyMax: r.daily_max,
  };
}

/** Custom activities by league. Deleted ones are kept for scoring, since entries logged before still count. */
function groupCustom(rows: CustomRow[]): Map<string, { all: CustomActivity[]; active: CustomActivity[] }> {
  const byLeague = new Map<string, { all: CustomActivity[]; active: CustomActivity[] }>();
  for (const r of rows) {
    if (!byLeague.has(r.league_id)) byLeague.set(r.league_id, { all: [], active: [] });
    const g = byLeague.get(r.league_id)!;
    const a = toCustom(r);
    g.all.push(a);
    if (r.deleted_at === null) g.active.push(a);
  }
  return byLeague;
}
interface PlayerScore {
  now: LocalNow;
  /** Score in the league (this season, if it has one), with 500 added every Monday. */
  total: number;
  week: WeekSummary;
  lastWeekSummary: WeekSummary;
}

/**
 * Score one player in one league. `entries` are that league's entries (any players; this filters to the
 * player). Scoring starts on the later of the player's start date and the day they joined the league, so a
 * new or newly joined league starts at that week's 500. With the league's rule history, only its activities
 * count: this week uses the current rules, each past week the rules in effect when it ended for this player
 * (or when the season ended, if that came first). With a season, the total counts only its days; an
 * open-ended season's window ends on "9999-12-31".
 */
function scorePlayer(
  user: UserRow,
  entries: EntryRow[],
  at: Date,
  opts: { joinedAt?: number | null; rules?: readonly RulesChange[]; season?: DateWindow | null; custom?: readonly CustomActivity[] } = {},
): PlayerScore {
  const { rules, season, custom } = opts;
  const tz = user.timezone ?? "UTC";
  const now = localNow(at, tz);
  const joined = opts.joinedAt != null ? localNow(new Date(opts.joinedAt), tz).date : null;
  const userStart = user.start_date ?? now.date;
  const startDate = joined && joined > userStart ? joined : userStart;
  // On the day they joined, only what they logged after joining counts, so a new league starts at 500.
  const mine = entries.filter(
    (e) => e.user_id === user.id && !(joined && e.date === joined && opts.joinedAt != null && e.created_at < opts.joinedAt),
  );
  // A day counts as logged in a league when it has at least one entry there.
  const data = { startDate, entries: mine, checkins: new Set(mine.map((e) => e.date)) };
  const thisStart = weekStart(now.date);
  const lastStart = addDays(thisStart, -7);
  // Each week is scored with the league's rules as they stood when it ended (or now, for this week).
  const cutoffFor = (start: string) => {
    let cutoff = Math.min(at.getTime(), localMidnightUtc(addDays(start, 7), tz) - 1);
    if (season && season.to < "9999-12-31") cutoff = Math.min(cutoff, localMidnightUtc(addDays(season.to, 1), tz) - 1);
    return cutoff;
  };
  const countedFor = (start: string) => (rules ? countedAt(rules, cutoffFor(start)) : undefined);
  const customFor = (start: string) => {
    const off = rules ? customOffAt(rules, cutoffFor(start)) : new Set<string>();
    return (custom ?? []).filter((a) => !off.has(a.type));
  };
  const week = summarizeWeek(thisStart, data, now, countedFor(thisStart), customFor(thisStart));
  const lastWeekSummary = summarizeWeek(lastStart, data, now, countedFor(lastStart), customFor(lastStart));
  const total = runningTotal(data, now, { countedFor, window: season ?? undefined, customFor });
  return { now, total, week, lastWeekSummary };
}

interface RuleRow {
  league_id: string;
  effective_at: number;
  disabled: string;
}

function groupRules(rows: RuleRow[]): Map<string, RulesChange[]> {
  const byLeague = new Map<string, RulesChange[]>();
  for (const r of rows) {
    if (!byLeague.has(r.league_id)) byLeague.set(r.league_id, []);
    byLeague.get(r.league_id)!.push({ effectiveAt: r.effective_at, disabled: parseDisabled(r.disabled) });
  }
  return byLeague;
}

export type LeagueRole = "commissioner" | "co" | "member";

const app = new Hono<AppEnv>();

/**
 * Security headers on every response, including the app's own files. The CSP and HSTS apply only in
 * production: Vite's dev server injects inline scripts for hot reload, and localhost isn't HTTPS.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // Inline styles: React style attributes and the small unsubscribe pages.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

app.use("*", async (c, next) => {
  await next();
  // A WebSocket upgrade must pass through untouched: copying it would drop the socket.
  if (c.res.status === 101) return;
  // Responses from the asset store have read-only headers, so copy before adding to them.
  c.res = new Response(c.res.body, c.res);
  const h = c.res.headers;
  h.set("X-Frame-Options", "DENY");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (c.env.CANONICAL_HOST) {
    h.set("Content-Security-Policy", CSP);
    h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
});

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
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    if (!(await c.env.WRITE_LIMITER.limit({ key: userId })).success) {
      return c.json({ error: "Too many changes at once. Wait a moment and try again." }, 429);
    }
    // Creating things gets a tighter limit than logging.
    const p = new URL(c.req.url).pathname;
    const creates =
      c.req.method === "POST" &&
      (p === "/api/leagues" ||
        /\/custom-activities$/.test(p) ||
        p === "/api/personal-activities" ||
        /\/messages$/.test(p) ||
        /^\/api\/invites\/[^/]+\/join$/.test(p));
    if (creates && !(await c.env.CREATE_LIMITER.limit({ key: userId })).success) {
      return c.json({ error: "You're creating things too quickly. Wait a minute and try again." }, 429);
    }
  }
  await next();
});

async function loadUser(env: Env, userId: string): Promise<UserRow> {
  const user = await env.DB.prepare(
    "SELECT id, COALESCE(display_name, name) AS name, email, timezone, start_date FROM users WHERE id = ?",
  )
    .bind(userId)
    .first<UserRow>();
  if (!user) throw new Error("User not found");
  return user;
}

/** The league a player is logging in: their chosen one if they're still in it, else their oldest. */
function currentLeagueOf<T extends { id: string }>(leagues: T[], chosen: string | null | undefined): T | null {
  return leagues.find((l) => l.id === chosen) ?? leagues[0] ?? null;
}

async function meState(env: Env, userId: string) {
  const at = new Date();
  // Personal logs from a little before today anywhere, for today's and yesterday's counts.
  const recent = addDays(at.toISOString().slice(0, 10), -3);
  const [userRes, entriesRes, leaguesRes, rulesRes, customRes, previousRes, unreadRes, personalRes, personalLogRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, COALESCE(display_name, name) AS name, name AS google_name, display_name, email,
              timezone, start_date, reminders_enabled, weekly_summary_enabled, current_league_id
       FROM users WHERE id = ?`,
    ).bind(userId),
    env.DB.prepare("SELECT user_id, date, type, created_at FROM entries WHERE user_id = ?").bind(userId),
    env.DB.prepare(
      `SELECT l.id, l.name, l.season_number, l.season_start, l.season_end, m.joined_at,
              (SELECT COUNT(*) FROM league_members x WHERE x.league_id = l.id) AS member_count
       FROM leagues l JOIN league_members m ON m.league_id = l.id
       WHERE m.user_id = ? ORDER BY m.joined_at`,
    ).bind(userId),
    env.DB.prepare(
      `SELECT r.league_id, r.effective_at, r.disabled FROM league_rule_changes r
       JOIN league_members m ON m.league_id = r.league_id WHERE m.user_id = ?`,
    ).bind(userId),
    env.DB.prepare(
      `SELECT ${CUSTOM_COLUMNS} FROM league_activities a
       JOIN league_members m ON m.league_id = a.league_id WHERE m.user_id = ? ORDER BY a.label`,
    ).bind(userId),
    // Each league's last finished season, for the hours when one has just rolled over.
    env.DB.prepare(
      `SELECT s.league_id, s.number, s.start_date, s.end_date FROM league_seasons s
       JOIN league_members m ON m.league_id = s.league_id AND m.user_id = ?
       WHERE s.number = (SELECT MAX(x.number) FROM league_seasons x WHERE x.league_id = s.league_id)`,
    ).bind(userId),
    // Unread posts on each league's board: others' posts since you last read it (or since you joined).
    env.DB.prepare(
      `SELECT m.league_id, COUNT(msg.id) AS n FROM league_members m
       JOIN league_messages msg ON msg.league_id = m.league_id AND msg.user_id != m.user_id
         AND msg.created_at > COALESCE(
           (SELECT r.read_at FROM message_reads r WHERE r.user_id = m.user_id AND r.league_id = m.league_id), m.joined_at)
       WHERE m.user_id = ? GROUP BY m.league_id`,
    ).bind(userId),
    env.DB.prepare("SELECT id, label, flag FROM personal_activities WHERE user_id = ? ORDER BY created_at").bind(userId),
    env.DB.prepare(
      "SELECT activity_id, date, COUNT(*) AS n FROM personal_entries WHERE user_id = ? AND date >= ? GROUP BY activity_id, date",
    ).bind(userId, recent),
  ]);
  const unread = new Map((unreadRes.results as { league_id: string; n: number }[]).map((r) => [r.league_id, r.n] as const));
  const previous = new Map(
    (previousRes.results as unknown as ArchivedRow[]).map((r) => [r.league_id, archivedSeason(r)] as const),
  );
  const rules = groupRules(rulesRes.results as unknown as RuleRow[]);
  const custom = groupCustom(customRes.results as unknown as CustomRow[]);
  const myLeagues = leaguesRes.results as (LeagueSeasonRow & { id: string; name: string; member_count: number; joined_at: number })[];
  const user = (userRes.results as unknown as (UserRow & { current_league_id: string | null })[])[0];
  // Logs are shared: every league scores the same entries, under its own rules, from the day you joined it.
  const entries = entriesRes.results as unknown as EntryRow[];
  const today = localNow(at, user.timezone ?? "UTC").date;
  const current = currentLeagueOf(myLeagues, user.current_league_id);

  const leagues = myLeagues.map((l) => {
    const season = seasonFor(storedSeason(l), previous.get(l.id) ?? null, today);
    const c = custom.get(l.id);
    const score = scorePlayer(user, entries, at, {
      joinedAt: l.joined_at,
      rules: rules.get(l.id) ?? [],
      season: seasonWindow(season),
      custom: c?.all,
    });
    return {
      id: l.id,
      name: l.name,
      memberCount: l.member_count,
      season,
      score: score.total,
      current: l.id === current?.id,
      // Posts on its message board you haven't read.
      unreadMessages: unread.get(l.id) ?? 0,
      // Its live custom activities (logged on Home under the league's name), and which it has turned off.
      customActivities: c?.active ?? [],
      customOff: [...customOffAt(rules.get(l.id) ?? [], at.getTime())],
      _score: score,
    };
  });

  // The day's logs across everything (what Home's counters show), from your own start date.
  const all = scorePlayer(user, entries, at);
  const yesterday = addDays(all.now.date, -1);
  const findDay = (s: PlayerScore, date: string) => [...s.week.days, ...s.lastWeekSummary.days].find((d) => d.date === date)!;
  // Built-in activities to offer on Home: those at least one of your leagues counts right now.
  // With no leagues yet, every activity is offered so Home is never empty.
  const inPlay = new Set<string>();
  for (const l of myLeagues) for (const type of countedAt(rules.get(l.id) ?? [], at.getTime())) inPlay.add(type);
  const activities = ACTIVITIES.map((a) => a.type).filter((type) => myLeagues.length === 0 || inPlay.has(type));
  // The score panel: the selected league's score, week, and each day's points under its rules.
  const panel = current ? leagues.find((l) => l.id === current.id)!._score : null;
  // Personal activities aren't scored: just what you logged today and yesterday.
  const personalLogs = personalLogRes.results as { activity_id: string; date: string; n: number }[];
  const personalCount = (id: string, date: string) => personalLogs.find((r) => r.activity_id === id && r.date === date)?.n ?? 0;
  const personal = (personalRes.results as unknown as PersonalActivity[]).map((a) => ({
    id: a.id,
    label: a.label,
    flag: a.flag,
    counts: { today: personalCount(a.id, today), yesterday: personalCount(a.id, yesterday) },
  }));

  return {
    user: {
      id: user.id,
      name: user.name,
      googleName: user.google_name,
      hasCustomName: user.display_name != null,
      email: user.email,
      timezone: user.timezone,
      remindersEnabled: user.reminders_enabled === 1,
      weeklySummaryEnabled: user.weekly_summary_enabled === 1,
    },
    today,
    yesterdayOpen: user.start_date !== null && yesterday >= user.start_date && canLog(yesterday, all.now),
    // Today's and yesterday's logs, across all your leagues.
    day: { today: findDay(all, today), yesterday: findDay(all, yesterday) },
    activities,
    personal,
    leagues: leagues.map(({ _score, ...l }) => l),
    current: panel
      ? {
          leagueId: current!.id,
          week: panel.week,
          // Today's and yesterday's points under this league's rules.
          points: { today: findDay(panel, today).points, yesterday: findDay(panel, yesterday).points },
        }
      : null,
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

/** Tell a league's open pages what changed: its scores (the default) or its message board. */
function notifyLeague(env: Env, leagueId: string, kind: "scores" | "messages" = "scores") {
  return env.LEAGUE_ROOM.get(env.LEAGUE_ROOM.idFromName(leagueId)).notify(kind);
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
         SELECT user_id FROM league_members WHERE league_id = leagues.id AND user_id != ?1
         ORDER BY role = 'co' DESC, joined_at LIMIT 1)
       WHERE owner_id = ?1 AND EXISTS (SELECT 1 FROM league_members WHERE league_id = leagues.id AND user_id != ?1)`,
    ).bind(userId),
    // ...and delete the ones nobody else is in.
    c.env.DB.prepare("DELETE FROM leagues WHERE owner_id = ?").bind(userId),
    // Past seasons' saved standings keep names, so take this player out of them.
    c.env.DB.prepare(
      `UPDATE league_seasons SET standings = (
         SELECT json_group_array(json(value)) FROM json_each(league_seasons.standings)
         WHERE json_extract(value, '$.userId') != ?1)
       WHERE standings IS NOT NULL AND instr(standings, ?1) > 0`,
    ).bind(userId),
    // Sessions, entries, check-ins and memberships cascade from the user row.
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  // Leagues the player had left (but still owned) are covered above; clean up any now-empty ones.
  await c.env.DB.prepare("DELETE FROM leagues WHERE NOT EXISTS (SELECT 1 FROM league_members m WHERE m.league_id = leagues.id)").run();
  clearSessionCookie(c);
  c.executionCtx.waitUntil(Promise.all(leagues.map((l) => notifyLeague(c.env, l.league_id))));
  return c.json({ ok: true });
});

const TIMEZONE_CHANGE_INTERVAL_MS = 7 * 86_400_000;

api.put("/me", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{
    timezone: string;
    reminders: boolean;
    weeklySummary: boolean;
    displayName: string | null;
    currentLeagueId: string;
  }>(c);
  if (body.currentLeagueId !== undefined) {
    // The league shown in Home's score panel.
    if (typeof body.currentLeagueId !== "string" || !(await isMember(c.env, body.currentLeagueId, userId))) {
      return c.json({ error: "You're not in that league." }, 400);
    }
    await c.env.DB.prepare("UPDATE users SET current_league_id = ? WHERE id = ?").bind(body.currentLeagueId, userId).run();
  }
  if (body.displayName !== undefined) {
    // An empty name (or null) goes back to the name from Google.
    const name = typeof body.displayName === "string" ? body.displayName.replace(/\s+/g, " ").trim() : null;
    if (body.displayName !== null && typeof body.displayName !== "string") return c.json({ error: "Invalid name" }, 400);
    if (name && name.length > 40) return c.json({ error: "Names can be up to 40 characters." }, 400);
    await c.env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?")
      .bind(name || null, userId)
      .run();
    notifyLeaguesOf(c, userId);
  }
  if (body.timezone !== undefined) {
    if (typeof body.timezone !== "string" || !isValidTimeZone(body.timezone)) {
      return c.json({ error: "Invalid timezone" }, 400);
    }
    const current = await c.env.DB.prepare("SELECT timezone, timezone_changed_at FROM users WHERE id = ?")
      .bind(userId)
      .first<{ timezone: string | null; timezone_changed_at: number | null }>();
    if (current?.timezone !== body.timezone) {
      // Days open and close in the player's timezone, so switching zones could reopen a closed day or open a
      // future one. The first timezone is free; after that, one change a week.
      const now = Date.now();
      const last = current?.timezone ? current.timezone_changed_at : null;
      if (last !== null && last !== undefined && now - last < TIMEZONE_CHANGE_INTERVAL_MS) {
        const days = Math.ceil((TIMEZONE_CHANGE_INTERVAL_MS - (now - last)) / 86_400_000);
        return c.json({ error: `You can change your timezone once a week. Try again in ${days} day${days === 1 ? "" : "s"}.` }, 429);
      }
      const today = localNow(new Date(now), body.timezone).date;
      await c.env.DB.prepare(
        `UPDATE users SET timezone = ?, start_date = COALESCE(start_date, ?),
           timezone_changed_at = CASE WHEN timezone IS NULL THEN timezone_changed_at ELSE ? END
         WHERE id = ?`,
      )
        .bind(body.timezone, today, now, userId)
        .run();
      notifyLeaguesOf(c, userId);
    }
  }
  if (body.reminders !== undefined) {
    if (typeof body.reminders !== "boolean") return c.json({ error: "Invalid reminders setting" }, 400);
    await c.env.DB.prepare("UPDATE users SET reminders_enabled = ? WHERE id = ?")
      .bind(body.reminders ? 1 : 0, userId)
      .run();
  }
  if (body.weeklySummary !== undefined) {
    if (typeof body.weeklySummary !== "boolean") return c.json({ error: "Invalid weekly summary setting" }, 400);
    await c.env.DB.prepare("UPDATE users SET weekly_summary_enabled = ? WHERE id = ?")
      .bind(body.weeklySummary ? 1 : 0, userId)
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

/**
 * The daily limit for an activity this player may log: any built-in one, or a live custom activity of a
 * league they're in. Null when the activity is unknown or not theirs to log.
 */
async function loggableActivity(env: Env, userId: string, type: unknown): Promise<{ max: number | null } | null> {
  if (isActivityType(type)) return { max: ACTIVITY_BY_TYPE[type].dailyMax };
  const id = typeof type === "string" ? customIdOf(type) : null;
  if (!id) return null;
  const row = await env.DB.prepare(
    `SELECT a.daily_max FROM league_activities a
     JOIN league_members m ON m.league_id = a.league_id AND m.user_id = ?
     WHERE a.id = ? AND a.deleted_at IS NULL`,
  )
    .bind(userId, id)
    .first<{ daily_max: number | null }>();
  return row ? { max: row.daily_max } : null;
}

// One log counts in every league the player is in that counts that activity (a custom activity only in its own
// league), from the day they joined it.
api.post("/entries", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; type: string }>(c);
  const activity = await loggableActivity(c.env, userId, body.type);
  if (!activity || typeof body.type !== "string") return c.json({ error: "Unknown activity" }, 400);
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;

  const max = activity.max;
  // The count check and insert run as one statement so concurrent taps can't exceed the cap.
  const insert = await c.env.DB.prepare(
    `INSERT INTO entries (id, user_id, date, type, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE ?6 IS NULL OR (SELECT COUNT(*) FROM entries WHERE user_id = ?2 AND date = ?3 AND type = ?4) < ?6`,
  )
    .bind(crypto.randomUUID(), userId, date, body.type, Date.now(), max)
    .run();
  if (insert.meta.changes === 0) {
    return c.json({ error: "You've hit today's limit for that one." }, 409);
  }
  notifyLeaguesOf(c, userId);
  return c.json(await meState(c.env, userId));
});

api.post("/entries/remove", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; type: string }>(c);
  // Removing only ever touches the player's own entries, so any activity type will do, including a custom
  // activity a commissioner has since deleted.
  if (typeof body.type !== "string" || !(isActivityType(body.type) || customIdOf(body.type))) {
    return c.json({ error: "Unknown activity" }, 400);
  }
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;
  await c.env.DB.prepare(
    `DELETE FROM entries WHERE id = (
       SELECT id FROM entries WHERE user_id = ? AND date = ? AND type = ? ORDER BY created_at DESC LIMIT 1)`,
  )
    .bind(userId, date, body.type)
    .run();
  notifyLeaguesOf(c, userId);
  return c.json(await meState(c.env, userId));
});

// ---- Personal activities: the player's own, unscored, seen only by them ----

api.post("/personal-activities", async (c) => {
  const userId = c.get("userId");
  const input = validatePersonal(await readJson(c));
  if ("error" in input) return c.json(input, 400);
  // The cap and the insert run as one statement so a burst of taps can't pass it.
  const insert = await c.env.DB.prepare(
    `INSERT INTO personal_activities (id, user_id, label, flag, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM personal_activities WHERE user_id = ?2) < ?6`,
  )
    .bind(crypto.randomUUID(), userId, input.label, input.flag, Date.now(), PERSONAL_LIMITS.perPlayer)
    .run();
  if (insert.meta.changes === 0) {
    return c.json({ error: `You can have up to ${PERSONAL_LIMITS.perPlayer} personal activities.` }, 409);
  }
  return c.json(await meState(c.env, userId));
});

api.put("/personal-activities/:id", async (c) => {
  const userId = c.get("userId");
  const input = validatePersonal(await readJson(c));
  if ("error" in input) return c.json(input, 400);
  const res = await c.env.DB.prepare("UPDATE personal_activities SET label = ?, flag = ? WHERE id = ? AND user_id = ?")
    .bind(input.label, input.flag, c.req.param("id"), userId)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json(await meState(c.env, userId));
});

// Deleting one deletes its logs too.
api.delete("/personal-activities/:id", async (c) => {
  const userId = c.get("userId");
  const res = await c.env.DB.prepare("DELETE FROM personal_activities WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), userId)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "Not found" }, 404);
  return c.json(await meState(c.env, userId));
});

// Logging one: any number a day, on the same days you can log anything else. No league hears about it.
api.post("/personal-entries", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; activityId: string }>(c);
  if (typeof body.activityId !== "string") return c.json({ error: "Unknown activity" }, 400);
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;
  // Checks the activity is yours in the same statement, so one deleted a moment ago is refused, not an error.
  const insert = await c.env.DB.prepare(
    `INSERT INTO personal_entries (id, user_id, activity_id, date, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM personal_activities WHERE id = ?3 AND user_id = ?2)`,
  )
    .bind(crypto.randomUUID(), userId, body.activityId, date, Date.now())
    .run();
  if (insert.meta.changes === 0) return c.json({ error: "Unknown activity" }, 400);
  return c.json(await meState(c.env, userId));
});

api.post("/personal-entries/remove", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ date: string; activityId: string }>(c);
  if (typeof body.activityId !== "string") return c.json({ error: "Unknown activity" }, 400);
  const date = await checkLoggable(c, body.date);
  if (date instanceof Response) return date;
  await c.env.DB.prepare(
    `DELETE FROM personal_entries WHERE id = (
       SELECT id FROM personal_entries WHERE user_id = ? AND activity_id = ? AND date = ? ORDER BY created_at DESC LIMIT 1)`,
  )
    .bind(userId, body.activityId, date)
    .run();
  return c.json(await meState(c.env, userId));
});

// ---- Leagues ----

async function isMember(env: Env, leagueId: string, userId: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 AS ok FROM league_members WHERE league_id = ? AND user_id = ?")
    .bind(leagueId, userId)
    .first();
  return row !== null;
}

async function roleIn(env: Env, leagueId: string, userId: string): Promise<LeagueRole | null> {
  const row = await env.DB.prepare(
    `SELECT m.role, l.owner_id FROM league_members m JOIN leagues l ON l.id = m.league_id
     WHERE m.league_id = ? AND m.user_id = ?`,
  )
    .bind(leagueId, userId)
    .first<{ role: string; owner_id: string }>();
  if (!row) return null;
  if (row.owner_id === userId) return "commissioner";
  return row.role === "co" ? "co" : "member";
}

const canManage = (role: LeagueRole | null) => role === "commissioner" || role === "co";

interface LeagueSeasonRow {
  season_number: number;
  season_start: string | null;
  season_end: string | null;
}

/** The league's current season, as stored. It may have ended already for players past its end date. */
function storedSeason(row: LeagueSeasonRow): Season {
  return { number: row.season_number, start: row.season_start, end: row.season_end };
}

interface ArchivedRow {
  league_id: string;
  number: number;
  start_date: string | null;
  end_date: string;
  standings?: string | null;
}

const archivedSeason = (r: ArchivedRow): Season => ({ number: r.number, start: r.start_date, end: r.end_date });

async function lastArchivedSeason(env: Env, leagueId: string): Promise<Season | null> {
  const row = await env.DB.prepare(
    "SELECT league_id, number, start_date, end_date FROM league_seasons WHERE league_id = ? ORDER BY number DESC LIMIT 1",
  )
    .bind(leagueId)
    .first<ArchivedRow>();
  return row ? archivedSeason(row) : null;
}

/** Record that a season has ended: archive it and start the next one on the Monday after. Safe to repeat. */
async function rolloverLeague(env: Env, leagueId: string, season: Season) {
  if (!season.end) return;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO league_seasons (league_id, number, start_date, end_date) VALUES (?, ?, ?, ?)",
    ).bind(leagueId, season.number, season.start, season.end),
    env.DB.prepare(
      "UPDATE leagues SET season_number = season_number + 1, season_start = ?, season_end = NULL WHERE id = ? AND season_number = ?",
    ).bind(addDays(season.end, 1), leagueId, season.number),
  ]);
}

const isRealDate = (d: unknown): d is string => typeof d === "string" && DATE_RE.test(d) && addDays(d, 0) === d;

api.post("/leagues", async (c) => {
  const userId = c.get("userId");
  const body = await readJson<{ name: string }>(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 60) return c.json({ error: "League name must be 1–60 characters" }, 400);
  const id = await createLeague(c.env, userId, name);
  // A new league becomes the one you're playing in.
  await c.env.DB.prepare("UPDATE users SET current_league_id = ? WHERE id = ?").bind(id, userId).run();
  return c.json({ id });
});

// Commissioners and co-commissioners can rename the league.
api.put("/leagues/:id/name", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!canManage(await roleIn(c.env, leagueId, userId))) {
    return c.json({ error: "Only the commissioner or a co-commissioner can rename the league." }, 403);
  }
  const body = await readJson<{ name: string }>(c);
  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
  if (name.length < 1 || name.length > 60) return c.json({ error: "League name must be 1–60 characters" }, 400);
  await c.env.DB.prepare("UPDATE leagues SET name = ? WHERE id = ?").bind(name, leagueId).run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

api.get("/leagues/:id", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  const league = await c.env.DB.prepare(
    "SELECT id, name, owner_id, invite_code, season_number, season_start, season_end FROM leagues WHERE id = ?",
  )
    .bind(leagueId)
    .first<LeagueSeasonRow & { id: string; name: string; owner_id: string; invite_code: string }>();
  const myRole = league ? await roleIn(c.env, leagueId, userId) : null;
  if (!league || !myRole) return c.json({ error: "League not found" }, 404);

  const at = new Date();
  const [me, archivedRes] = await Promise.all([
    loadUser(c.env, userId),
    c.env.DB.prepare(
      "SELECT league_id, number, start_date, end_date, standings FROM league_seasons WHERE league_id = ? ORDER BY number DESC",
    )
      .bind(leagueId)
      .all<ArchivedRow>(),
  ]);
  const myToday = localNow(at, me.timezone ?? "UTC").date;
  const archived = archivedRes.results;
  const stored = storedSeason(league);
  const season = seasonFor(stored, archived[0] ? archivedSeason(archived[0]) : null, myToday);
  const { rules, custom, standings } = await leagueScores(c.env, league, at, season);
  const counted = countedAt(rules, at.getTime());

  // Finished seasons, newest first. One that just ended isn't final until its last Sunday locks, so its
  // standings are worked out live until then.
  const finished: Season[] = [
    ...(season.number > stored.number ? [stored] : []),
    ...archived.map(archivedSeason).filter((s) => s.number < season.number),
  ];
  const pastSeasons = await Promise.all(
    finished.map(async (s) => {
      const saved = archived.find((r) => r.number === s.number)?.standings;
      const final = typeof saved === "string";
      const results: Standing[] = final
        ? (JSON.parse(saved) as Standing[])
        : withRanks((await leagueScores(c.env, league, at, s)).standings).map(({ userId, name, score, rank }) => ({
            userId,
            name,
            score,
            rank,
          }));
      return { ...s, final, standings: results };
    }),
  );

  return c.json({
    league: {
      id: league.id,
      name: league.name,
      inviteCode: league.invite_code,
      myRole,
      canManage: canManage(myRole),
      // The season you're in now (it changes at midnight in your timezone when one ends).
      season,
    },
    pastSeasons,
    activities: ACTIVITIES.map((a) => ({ type: a.type, counted: counted.has(a.type) })),
    customActivities: custom.active,
    // Custom activity types the league currently has turned off.
    customOff: [...customOffAt(rules, at.getTime())],
    standings,
  });
});

/** Every member's league score, best first. Totals only: individual activities stay private. */
async function leagueScores(
  env: Env,
  league: { id: string; owner_id: string },
  at: Date,
  season: Season,
) {
  const leagueId = league.id;
  const [usersRes, entriesRes, rulesRes, customRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT u.id, COALESCE(u.display_name, u.name) AS name, u.email, u.timezone, u.start_date, m.role, m.joined_at
       FROM league_members m JOIN users u ON u.id = m.user_id WHERE m.league_id = ?`,
    ).bind(leagueId),
    env.DB.prepare(
      "SELECT e.user_id, e.date, e.type, e.created_at FROM entries e JOIN league_members m ON m.user_id = e.user_id WHERE m.league_id = ?",
    ).bind(leagueId),
    env.DB.prepare("SELECT league_id, effective_at, disabled FROM league_rule_changes WHERE league_id = ?").bind(
      leagueId,
    ),
    env.DB.prepare(`SELECT ${CUSTOM_COLUMNS} FROM league_activities a WHERE a.league_id = ? ORDER BY a.label`).bind(
      leagueId,
    ),
  ]);
  const custom = groupCustom(customRes.results as unknown as CustomRow[]).get(leagueId) ?? { all: [], active: [] };
  const entries = entriesRes.results as unknown as EntryRow[];
  const rules = groupRules(rulesRes.results as unknown as RuleRow[]).get(leagueId) ?? [];
  const users = usersRes.results as unknown as (UserRow & { role: string; joined_at: number })[];
  const window = seasonWindow(season);
  const standings = users
    .map((u) => {
      const s = scorePlayer(u, entries, at, { joinedAt: u.joined_at, rules, season: window, custom: custom.all });
      const role: LeagueRole = u.id === league.owner_id ? "commissioner" : u.role === "co" ? "co" : "member";
      return { userId: u.id, name: u.name, role, score: s.total };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return { users, rules, custom, standings };
}

// The commissioner sets or clears the current season's end date (a Sunday, at most three months after the
// season's start). Scores carry on as they are; when the end date passes, the next season starts on Monday.
api.put("/leagues/:id/season", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if ((await roleIn(c.env, leagueId, userId)) !== "commissioner") {
    return c.json({ error: "Only the commissioner can set the season." }, 403);
  }
  const body = await readJson<{ end: string | null }>(c);
  if (body.end !== null && !isRealDate(body.end)) return c.json({ error: "Invalid date" }, 400);
  const [league, user] = await Promise.all([
    c.env.DB.prepare("SELECT season_number, season_start, season_end FROM leagues WHERE id = ?")
      .bind(leagueId)
      .first<LeagueSeasonRow>(),
    loadUser(c.env, userId),
  ]);
  if (!league) return c.json({ error: "League not found" }, 404);
  const today = localNow(new Date(), user.timezone ?? "UTC").date;
  let current = storedSeason(league);
  // The season already ended where the commissioner is: record that first, then edit the new one.
  if (current.end && today > current.end) {
    await rolloverLeague(c.env, leagueId, current);
    current = { number: current.number + 1, start: addDays(current.end, 1), end: null };
  }
  if (body.end !== null) {
    if (body.end < today) return c.json({ error: "The season can't end before today." }, 400);
    if (!isSunday(body.end)) return c.json({ error: "A season has to end on a Sunday." }, 400);
    // Season 1 counts from the league's start, so its 3 months run from today instead.
    if (body.end > seasonLatestEnd(current.start ?? today)) {
      return c.json({ error: "A season can last up to 3 months from its start." }, 400);
    }
  }
  await c.env.DB.prepare("UPDATE leagues SET season_end = ? WHERE id = ? AND season_number = ?")
    .bind(body.end, leagueId, current.number)
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

/**
 * Cron: record seasons that have ended everywhere (the next one starts Monday), and fix the final standings
 * of finished seasons once their last Sunday can't be logged any more.
 */
async function rollSeasons(env: Env, at = new Date()): Promise<void> {
  const now = at.getTime();
  const due = await env.DB.prepare(
    "SELECT id, season_number, season_start, season_end FROM leagues WHERE season_end IS NOT NULL",
  ).all<LeagueSeasonRow & { id: string }>();
  for (const l of due.results) {
    if (l.season_end && rolloverDue(l.season_end, now)) {
      await rolloverLeague(env, l.id, storedSeason(l));
      await notifyLeague(env, l.id);
    }
  }
  const pending = await env.DB.prepare(
    `SELECT s.league_id, s.number, s.start_date, s.end_date, l.owner_id FROM league_seasons s
     JOIN leagues l ON l.id = s.league_id WHERE s.standings IS NULL`,
  ).all<ArchivedRow & { owner_id: string }>();
  for (const r of pending.results) {
    if (!finalizeDue(r.end_date, now)) continue;
    const { standings } = await leagueScores(env, { id: r.league_id, owner_id: r.owner_id }, at, archivedSeason(r));
    const final: Standing[] = withRanks(standings).map(({ userId, name, score, rank }) => ({ userId, name, score, rank }));
    await env.DB.prepare(
      "UPDATE league_seasons SET standings = ?, finalized_at = ? WHERE league_id = ? AND number = ? AND standings IS NULL",
    )
      .bind(JSON.stringify(final), now, r.league_id, r.number)
      .run();
  }
}

// Commissioners and co-commissioners choose which activities count in the league.
api.put("/leagues/:id/activities", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!canManage(await roleIn(c.env, leagueId, userId))) {
    return c.json({ error: "Only commissioners can change scoring." }, 403);
  }
  // `counted` lists the built-in and custom ("custom:<id>") activities that count; everything else is turned off.
  const body = await readJson<{ counted: string[] }>(c);
  const liveRes = await c.env.DB.prepare("SELECT id FROM league_activities WHERE league_id = ? AND deleted_at IS NULL")
    .bind(leagueId)
    .all<{ id: string }>();
  const customTypes = liveRes.results.map((r) => customType(r.id));
  const known = new Set<string>([...ACTIVITIES.map((a) => a.type), ...customTypes]);
  if (!Array.isArray(body.counted) || !body.counted.every((t) => typeof t === "string" && known.has(t))) {
    return c.json({ error: "Invalid activities" }, 400);
  }
  const counted = new Set<string>(body.counted);
  if (counted.size === 0) return c.json({ error: "A league needs at least one activity." }, 400);
  const disabled = [...ACTIVITIES.map((a) => a.type), ...customTypes].filter((t) => !counted.has(t));
  await c.env.DB.prepare(
    "INSERT INTO league_rule_changes (league_id, effective_at, disabled, changed_by) VALUES (?, ?, ?, ?)",
  )
    .bind(leagueId, Date.now(), JSON.stringify(disabled), userId)
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

// Commissioners and co-commissioners add custom activities.
api.post("/leagues/:id/custom-activities", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!canManage(await roleIn(c.env, leagueId, userId))) {
    return c.json({ error: "Only commissioners can add activities." }, 403);
  }
  const input = validateCustom(await readJson(c));
  if ("error" in input) return c.json({ error: input.error }, 400);
  const existing = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM league_activities WHERE league_id = ? AND deleted_at IS NULL",
  )
    .bind(leagueId)
    .first<{ n: number }>();
  if ((existing?.n ?? 0) >= CUSTOM_LIMITS.perLeague) {
    return c.json({ error: `A league can have up to ${CUSTOM_LIMITS.perLeague} custom activities.` }, 409);
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO league_activities (id, league_id, label, unit, first_points, after_points, daily_max, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, leagueId, input.label, input.unit, input.firstPoints, input.afterPoints, input.dailyMax, userId, Date.now())
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true, id });
});

// Edits apply to points already logged too.
api.put("/leagues/:id/custom-activities/:activityId", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!canManage(await roleIn(c.env, leagueId, userId))) {
    return c.json({ error: "Only commissioners can edit activities." }, 403);
  }
  const input = validateCustom(await readJson(c));
  if ("error" in input) return c.json({ error: input.error }, 400);
  const activityId = c.req.param("activityId");
  const res = await c.env.DB.prepare(
    `UPDATE league_activities SET label = ?, unit = ?, first_points = ?, after_points = ?, daily_max = ?
     WHERE id = ? AND league_id = ? AND deleted_at IS NULL`,
  )
    .bind(input.label, input.unit, input.firstPoints, input.afterPoints, input.dailyMax, activityId, leagueId)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "That activity isn't in this league." }, 404);
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

// Deleting stops new logs. Entries already logged keep counting, so past standings don't change.
api.delete("/leagues/:id/custom-activities/:activityId", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!canManage(await roleIn(c.env, leagueId, userId))) {
    return c.json({ error: "Only commissioners can delete activities." }, 403);
  }
  const res = await c.env.DB.prepare(
    "UPDATE league_activities SET deleted_at = ? WHERE id = ? AND league_id = ? AND deleted_at IS NULL",
  )
    .bind(Date.now(), c.req.param("activityId"), leagueId)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "That activity isn't in this league." }, 404);
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

// Promote a member to co-commissioner, or demote one. Only the commissioner can do this.
api.put("/leagues/:id/members/:memberId", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  const memberId = c.req.param("memberId");
  if ((await roleIn(c.env, leagueId, userId)) !== "commissioner") {
    return c.json({ error: "Only the commissioner can change roles." }, 403);
  }
  const body = await readJson<{ role: string }>(c);
  if (body.role !== "co" && body.role !== "member") return c.json({ error: "Invalid role" }, 400);
  const target = await roleIn(c.env, leagueId, memberId);
  if (!target) return c.json({ error: "That player isn't in this league." }, 404);
  if (target === "commissioner") return c.json({ error: "The commissioner's role can't be changed." }, 409);
  await c.env.DB.prepare("UPDATE league_members SET role = ? WHERE league_id = ? AND user_id = ?")
    .bind(body.role, leagueId, memberId)
    .run();
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

api.get("/leagues/:id/ws", async (c) => {
  const leagueId = c.req.param("id");
  if (!(await isMember(c.env, leagueId, c.get("userId")))) return c.json({ error: "League not found" }, 404);
  if (c.req.header("Upgrade") !== "websocket") return c.json({ error: "Expected WebSocket" }, 426);
  return c.env.LEAGUE_ROOM.get(c.env.LEAGUE_ROOM.idFromName(leagueId)).fetch(c.req.raw);
});

// The commissioner can delete the league for everyone: its board, seasons, rules, and custom activities, along
// with entries logged for those custom activities (they count nowhere else). Players' other logs are kept.
api.delete("/leagues/:id", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if ((await roleIn(c.env, leagueId, userId)) !== "commissioner") {
    return c.json({ error: "Only the commissioner can delete the league." }, 403);
  }
  await c.env.DB.batch([
    // Entries for its custom activities count nowhere else, so they go too. Other logs are kept.
    c.env.DB.prepare(
      "DELETE FROM entries WHERE type IN (SELECT 'custom:' || id FROM league_activities WHERE league_id = ?)",
    ).bind(leagueId),
    // Members, rule changes, custom activities, and past seasons cascade from the league row.
    c.env.DB.prepare("DELETE FROM leagues WHERE id = ?").bind(leagueId),
  ]);
  // Open boards refresh and find the league gone.
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId));
  return c.json({ ok: true });
});

api.post("/leagues/:id/leave", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  await c.env.DB.prepare("DELETE FROM league_members WHERE league_id = ? AND user_id = ?").bind(leagueId, userId).run();
  // If the commissioner left, a co-commissioner takes over, or else the longest-standing member.
  await c.env.DB.prepare(
    `UPDATE leagues SET owner_id = (
       SELECT user_id FROM league_members WHERE league_id = ?1 ORDER BY role = 'co' DESC, joined_at LIMIT 1)
     WHERE id = ?1 AND owner_id = ?2 AND EXISTS (SELECT 1 FROM league_members WHERE league_id = ?1)`,
  )
    .bind(leagueId, userId)
    .run();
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
  const joined = await c.env.DB.prepare(
    "INSERT OR IGNORE INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)",
  )
    .bind(league.id, userId, Date.now())
    .run();
  // Joining a league makes it the one you're playing in.
  if (joined.meta.changes > 0) {
    await c.env.DB.prepare("UPDATE users SET current_league_id = ? WHERE id = ?").bind(league.id, userId).run();
  }
  c.executionCtx.waitUntil(notifyLeague(c.env, league.id));
  return c.json({ id: league.id });
});

// ---- Weekly summary emails ----

interface SummaryUser extends UserRow {
  unsubscribe_token: string;
}


/**
 * Last week, league by league, for one player: their (shared) log scored by each league's rules, with the player's
 * season score and rank as of Sunday. Leagues they joined after the week ended are left out.
 */
async function weeklyFacts(env: Env, user: SummaryUser, weekStart: string, at: Date): Promise<WeekFacts[]> {
  const leaguesRes = await env.DB.prepare(
    `SELECT l.id, l.name, l.owner_id, l.season_number, l.season_start, l.season_end, m.joined_at
     FROM leagues l JOIN league_members m ON m.league_id = l.id WHERE m.user_id = ? ORDER BY m.joined_at`,
  )
    .bind(user.id)
    .all<LeagueSeasonRow & { id: string; name: string; owner_id: string; joined_at: number }>();
  const tz = user.timezone ?? "UTC";
  const today = localNow(at, tz).date;
  const weekEnd = addDays(weekStart, 6);
  // Logs are shared across leagues; each league scores them under its own rules.
  const entries = (
    await env.DB.prepare("SELECT user_id, date, type, created_at FROM entries WHERE user_id = ?").bind(user.id).all<EntryRow>()
  ).results;
  const sections: WeekFacts[] = [];
  for (const l of leaguesRes.results) {
    const joined = localNow(new Date(l.joined_at), tz).date;
    if (joined > weekEnd) continue;
    // The season the player was in on Sunday, scored through Sunday.
    const season = seasonFor(storedSeason(l), await lastArchivedSeason(env, l.id), weekEnd);
    const upToSunday: Season = { ...season, end: season.end && season.end < weekEnd ? season.end : weekEnd };
    const { standings, rules, custom } = await leagueScores(env, l, at, upToSunday);
    const mine = standings.find((s) => s.userId === user.id);
    if (!mine) continue;
    const userStart = user.start_date ?? today;
    // As on the board: on the day they joined, only what they logged after joining counts.
    const counts = entries.filter((e) => !(e.date === joined && e.created_at < l.joined_at));
    const data = {
      startDate: joined > userStart ? joined : userStart,
      entries: counts,
      checkins: new Set(counts.map((e) => e.date)),
    };
    const sundayNight = localMidnightUtc(addDays(weekEnd, 1), tz) - 1;
    sections.push(
      weekFacts({
        data,
        weekStart,
        today,
        counted: countedAt(rules, sundayNight),
        custom: custom.all.filter((a) => !customOffAt(rules, sundayNight).has(a.type)),
        league: {
          name: l.name,
          season: season.number,
          seasonEnded: season.end === weekEnd,
          score: mine.score,
          // A rank in a league of one says nothing.
          rank: standings.length > 1 ? rankOf(standings.map((s) => s.score), mine.score) : null,
          of: standings.length,
        },
      }),
    );
  }
  // Personal flags belong to no league: they go on the first section, so the email mentions them once.
  if (sections.length) {
    const [activitiesRes, logsRes] = await env.DB.batch([
      env.DB.prepare("SELECT id, label, flag FROM personal_activities WHERE user_id = ? ORDER BY created_at").bind(user.id),
      env.DB.prepare("SELECT activity_id, date FROM personal_entries WHERE user_id = ? AND date >= ? AND date <= ?").bind(
        user.id,
        addDays(weekStart, -7),
        weekEnd,
      ),
    ]);
    sections[0].personal = personalWeek(
      activitiesRes.results as unknown as { id: string; label: string; flag: PersonalFlag }[],
      logsRes.results as unknown as { activity_id: string; date: string }[],
      weekStart,
    );
  }
  return sections;
}

/**
 * Write and send one player's weekly summary: a section per league, each with its own recap (a plain one if
 * the AI is unavailable). Sends nothing if the player had no league that week.
 */
async function sendWeeklySummary(env: Env, user: SummaryUser, weekStart: string, at: Date) {
  const facts = await weeklyFacts(env, user, weekStart, at);
  if (facts.length === 0) return { sent: false, usedAi: false };
  const written = await Promise.all(facts.map((f) => aiSummary(env, f)));
  await env.EMAIL.send(
    summaryEmail(
      user,
      facts.map((f, i) => ({ facts: f, summary: written[i] ?? fallbackSummary(f) })),
    ),
  );
  return { sent: true, usedAi: written.every((w) => w !== null) };
}

const SUMMARY_USER_COLUMNS =
  "id, COALESCE(display_name, name) AS name, email, timezone, start_date, unsubscribe_token";

/** Cron entry point: on Monday mornings, send last week's summary to every opted-in player who was playing then. */
async function sendDueSummaries(env: Env, at = new Date()): Promise<void> {
  const usersRes = await env.DB.prepare(
    `SELECT ${SUMMARY_USER_COLUMNS} FROM users
     WHERE weekly_summary_enabled = 1 AND timezone IS NOT NULL AND start_date IS NOT NULL AND unsubscribe_token IS NOT NULL`,
  ).all<SummaryUser>();
  let sent = 0;
  let failed = 0;
  for (const user of usersRes.results) {
    const weekStart = dueWeeklySummary(localClock(at, user.timezone!));
    // Everyone gets one, even for a week with nothing logged, except players who started after it ended.
    if (!weekStart || addDays(weekStart, 6) < user.start_date!) continue;
    // Claim it first so overlapping cron runs can't double-send.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO reminder_log (user_id, date, kind, sent_at) VALUES (?, ?, 'weekly', ?)",
    )
      .bind(user.id, weekStart, at.getTime())
      .run();
    if (claim.meta.changes === 0) continue;
    try {
      await sendWeeklySummary(env, user, weekStart, at);
      sent++;
    } catch (err) {
      failed++;
      console.error("weekly summary failed", { user: user.id, error: String(err) });
      await env.DB.prepare("DELETE FROM reminder_log WHERE user_id = ? AND date = ? AND kind = 'weekly'")
        .bind(user.id, weekStart)
        .run();
    }
  }
  if (sent || failed) console.log("weekly summaries", { sent, failed });
}

const SUMMARY_PREVIEWS_PER_DAY = 3;

// Send yourself last week's summary now, to see what Monday's email looks like.
api.post("/me/weekly-summary", async (c) => {
  const userId = c.get("userId");
  const user = await c.env.DB.prepare(`SELECT ${SUMMARY_USER_COLUMNS} FROM users WHERE id = ?`)
    .bind(userId)
    .first<SummaryUser>();
  if (!user) return c.json({ error: "Not signed in" }, 401);
  if (!user.timezone || !user.unsubscribe_token) return c.json({ error: "Set your timezone first" }, 409);
  const at = new Date();
  // Each preview costs an AI call and an email: at most 3 a day, and not twice within 2 minutes.
  const recent = await c.env.DB.prepare(
    "SELECT MAX(sent_at) AS last, COUNT(*) AS n FROM reminder_log WHERE user_id = ? AND kind = 'weekly-test' AND sent_at > ?",
  )
    .bind(userId, at.getTime() - 86_400_000)
    .first<{ last: number | null; n: number }>();
  if ((recent?.n ?? 0) >= SUMMARY_PREVIEWS_PER_DAY) {
    return c.json({ error: `You can preview your summary ${SUMMARY_PREVIEWS_PER_DAY} times a day. Try again tomorrow.` }, 429);
  }
  if (recent?.last && at.getTime() - recent.last < 2 * 60 * 1000) {
    return c.json({ error: "A summary was just sent. Try again in a couple of minutes." }, 429);
  }
  await c.env.DB.prepare("INSERT INTO reminder_log (user_id, date, kind, sent_at) VALUES (?, ?, 'weekly-test', ?)")
    .bind(userId, String(at.getTime()), at.getTime())
    .run();
  const lastWeek = addDays(weekStart(localNow(at, user.timezone).date), -7);
  const { sent, usedAi } = await sendWeeklySummary(c.env, user, lastWeek, at);
  if (!sent) return c.json({ error: "There's nothing to summarize yet: you weren't in a league last week." }, 409);
  return c.json({ ok: true, sentTo: user.email, usedAi });
});

// ---- Message boards: a flat, text-only feed per league, visible only to its members ----

const MESSAGE_MAX = 500;
const MESSAGE_PAGE = 50;
/** The most a reload (?from=) returns: everything a reader could have scrolled back to. */
const MESSAGE_RELOAD_MAX = 500;

/** Tidy a post: drop control characters (keeping line breaks), trim, and collapse runs of blank lines. */
function cleanMessage(body: unknown): string | null {
  if (typeof body !== "string") return null;
  const text = body
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length >= 1 && text.length <= MESSAGE_MAX ? text : null;
}

// The latest posts, newest first. Older ones with ?before=<createdAt>:<id> (the oldest shown). ?from=<createdAt>:<id>
// reloads everything from the oldest shown to now (up to 500), so live updates keep older posts on screen. Reading
// marks the board read.
api.get("/leagues/:id/messages", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  const role = await roleIn(c.env, leagueId, userId);
  if (!role) return c.json({ error: "League not found" }, 404);
  const cursor = (name: string) => {
    const [ms, id] = (c.req.query(name) ?? "").split(":");
    const at = Number(ms);
    return Number.isFinite(at) && at > 0 && id ? { at, id } : null;
  };
  const before = cursor("before");
  const from = cursor("from");
  const limit = from ? MESSAGE_RELOAD_MAX : MESSAGE_PAGE;
  // Posts made in the same millisecond are ordered by id, so paging never skips or repeats one.
  const rows = await c.env.DB.prepare(
    `SELECT msg.id, msg.user_id, COALESCE(u.display_name, u.name) AS name, msg.body, msg.created_at, msg.edited_at
     FROM league_messages msg JOIN users u ON u.id = msg.user_id
     WHERE msg.league_id = ?1
       AND (?2 = 0 OR msg.created_at < ?3 OR (msg.created_at = ?3 AND msg.id < ?4))
       AND (?5 = 0 OR msg.created_at > ?6 OR (msg.created_at = ?6 AND msg.id >= ?7))
     ORDER BY msg.created_at DESC, msg.id DESC LIMIT ?8`,
  )
    .bind(
      leagueId,
      before ? 1 : 0,
      before?.at ?? 0,
      before?.id ?? "",
      from ? 1 : 0,
      from?.at ?? 0,
      from?.id ?? "",
      limit + 1,
    )
    .all<{ id: string; user_id: string; name: string; body: string; created_at: number; edited_at: number | null }>();
  await c.env.DB.prepare(
    `INSERT INTO message_reads (user_id, league_id, read_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, league_id) DO UPDATE SET read_at = excluded.read_at`,
  )
    .bind(userId, leagueId, Date.now())
    .run();
  const page = rows.results.slice(0, limit);
  return c.json({
    messages: page.map((m) => ({
      id: m.id,
      userId: m.user_id,
      name: m.name,
      body: m.body,
      createdAt: m.created_at,
      editedAt: m.edited_at,
      mine: m.user_id === userId,
      // Authors can delete their own posts; commissioners and co-commissioners can delete any.
      canDelete: m.user_id === userId || canManage(role),
    })),
    more: rows.results.length > limit,
  });
});

api.post("/leagues/:id/messages", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  if (!(await isMember(c.env, leagueId, userId))) return c.json({ error: "League not found" }, 404);
  const body = cleanMessage((await readJson<{ body: string }>(c)).body);
  if (!body) return c.json({ error: `Messages can be 1–${MESSAGE_MAX} characters.` }, 400);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO league_messages (id, league_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)").bind(
      crypto.randomUUID(),
      leagueId,
      userId,
      body,
      now,
    ),
    // Your own post doesn't count as unread for you.
    c.env.DB.prepare(
      `INSERT INTO message_reads (user_id, league_id, read_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, league_id) DO UPDATE SET read_at = excluded.read_at`,
    ).bind(userId, leagueId, now),
  ]);
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId, "messages"));
  return c.json({ ok: true });
});

// Authors can edit their own posts.
api.put("/leagues/:id/messages/:messageId", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  // Only current members can edit, like deleting: leaving a league ends your say on its board.
  if (!(await isMember(c.env, leagueId, userId))) return c.json({ error: "League not found" }, 404);
  const body = cleanMessage((await readJson<{ body: string }>(c)).body);
  if (!body) return c.json({ error: `Messages can be 1–${MESSAGE_MAX} characters.` }, 400);
  const res = await c.env.DB.prepare(
    "UPDATE league_messages SET body = ?, edited_at = ? WHERE id = ? AND league_id = ? AND user_id = ?",
  )
    .bind(body, Date.now(), c.req.param("messageId"), leagueId, userId)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "You can only edit your own messages." }, 404);
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId, "messages"));
  return c.json({ ok: true });
});

// Authors can delete their own posts; commissioners and co-commissioners can delete any post in their league.
api.delete("/leagues/:id/messages/:messageId", async (c) => {
  const userId = c.get("userId");
  const leagueId = c.req.param("id");
  const role = await roleIn(c.env, leagueId, userId);
  if (!role) return c.json({ error: "League not found" }, 404);
  const res = await c.env.DB.prepare(
    "DELETE FROM league_messages WHERE id = ? AND league_id = ? AND (user_id = ? OR ?)",
  )
    .bind(c.req.param("messageId"), leagueId, userId, canManage(role) ? 1 : 0)
    .run();
  if (res.meta.changes === 0) return c.json({ error: "You can't delete that message." }, 404);
  c.executionCtx.waitUntil(notifyLeague(c.env, leagueId, "messages"));
  return c.json({ ok: true });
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
    ctx.waitUntil(sendDueSummaries(env));
    ctx.waitUntil(deleteStaleSessions(env));
    ctx.waitUntil(rollSeasons(env));
  },
} satisfies ExportedHandler<Env>;
