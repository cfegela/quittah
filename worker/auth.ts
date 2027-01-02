import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Env } from "./env";
import { lastLogoutUtc } from "../shared/leagueRules";
import { createLeague, DEFAULT_LEAGUE_NAME, randomToken } from "./leagues";

const SESSION_COOKIE = "quittah_session";
const STATE_COOKIE = "quittah_oauth";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Only allow same-site relative redirects. */
function safePath(p: string | undefined | null): string {
  if (!p || !p.startsWith("/") || p.startsWith("//") || p.startsWith("/\\")) return "/";
  return p;
}

function isLocalhost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export async function getSessionUserId(c: Context<AppEnv>): Promise<string | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const id = await sha256(token);
  const row = await c.env.DB.prepare(
    "SELECT s.user_id, s.expires_at, u.timezone FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?",
  )
    .bind(id)
    .first<{ user_id: string; expires_at: number; timezone: string | null }>();
  if (!row) return null;
  const now = Date.now();
  // Every session is created with the same lifetime, so its sign-in time is its expiry minus that.
  const signedInAt = row.expires_at - SESSION_TTL_SECONDS * 1000;
  // Players are signed out nightly at 2am in their own timezone, as well as when the session's lifetime runs out.
  if (row.expires_at < now || signedInAt < lastLogoutUtc(now, row.timezone ?? "UTC")) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    return null;
  }
  return row.user_id;
}

/**
 * Delete sessions that can no longer be used. A session ends at the first 2am after sign-in in the player's
 * timezone, which is always within 25 hours (24, plus an hour when clocks change), or when its lifetime runs out.
 */
export async function deleteStaleSessions(env: Env, at = Date.now()): Promise<void> {
  const signedInBefore = at - 25 * 3600 * 1000;
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ? OR expires_at - ? < ?")
    .bind(at, SESSION_TTL_SECONDS * 1000, signedInBefore)
    .run();
}

/**
 * Finish signing in: send the player on. The page itself is revalidated on every load and its scripts have
 * content-hashed names, so they land on the latest version. (Not Clear-Site-Data: clearing the cache can stall
 * the browser on this redirect for a long time.)
 */
function signedInRedirect(c: Context<AppEnv>, path: string) {
  c.header("Cache-Control", "no-store");
  return c.redirect(path);
}

async function startSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken();
  await c.env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, Date.now() + SESSION_TTL_SECONDS * 1000)
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: !isLocalhost(new URL(c.req.url)),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

async function upsertUser(
  env: Env,
  profile: { sub: string; email: string; name: string },
): Promise<string> {
  const id = crypto.randomUUID();
  const row = await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, name, created_at, unsubscribe_token)
     VALUES (?, ?, ?, ?, ?, lower(hex(randomblob(16))))
     ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name
     RETURNING id`,
  )
    .bind(id, profile.sub, profile.email, profile.name, Date.now())
    .first<{ id: string }>();
  // A brand-new player (the insert kept our id) starts as commissioner of their own Default league.
  if (row!.id === id) await createLeague(env, id, DEFAULT_LEAGUE_NAME);
  return row!.id;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1] ?? "";
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export const authRoutes = new Hono<AppEnv>();

// Sign-in is limited per IP address, so the login and callback endpoints can't be hammered.
authRoutes.use("*", async (c, next) => {
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  if (!(await c.env.AUTH_LIMITER.limit({ key: ip })).success) {
    return c.text("Too many sign-in attempts. Wait a minute and try again.", 429);
  }
  await next();
});

authRoutes.get("/login", (c) => {
  const url = new URL(c.req.url);
  const state = randomToken(16);
  const redirect = safePath(c.req.query("redirect"));
  setCookie(c, STATE_COOKIE, JSON.stringify({ state, redirect }), {
    httpOnly: true,
    secure: !isLocalhost(url),
    sameSite: "Lax",
    path: "/auth",
    maxAge: 600,
  });
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

authRoutes.get("/callback", async (c) => {
  const url = new URL(c.req.url);
  const saved = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/auth" });
  let expected: { state: string; redirect: string } | null = null;
  try {
    expected = saved ? JSON.parse(saved) : null;
  } catch {
    expected = null;
  }
  const code = c.req.query("code");
  if (!expected || !code || c.req.query("state") !== expected.state) {
    return c.text("Sign-in expired. Please try again.", 400);
  }

  // Give up on a slow reply rather than leave the player on a blank page.
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/auth/callback`,
      grant_type: "authorization_code",
    }),
  }).catch(() => null);
  if (!tokenRes?.ok) return c.text("Google sign-in failed. Please try again.", 502);
  const { id_token } = (await tokenRes.json()) as { id_token?: string };
  if (!id_token) return c.text("Google sign-in failed.", 502);

  // The ID token came straight from Google's token endpoint over TLS, so its
  // signature need not be re-verified (OIDC Core 3.1.3.7); check its claims.
  const claims = decodeJwtPayload(id_token);
  const validIssuer = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!validIssuer || claims.aud !== c.env.GOOGLE_CLIENT_ID || Number(claims.exp) * 1000 < Date.now()) {
    return c.text("Google sign-in could not be verified.", 400);
  }
  if (claims.email_verified !== true) return c.text("Your Google email is not verified.", 400);

  const userId = await upsertUser(c.env, {
    sub: String(claims.sub),
    email: String(claims.email),
    // Google's token also carries a profile photo address; Quittah doesn't keep it.
    name: String(claims.name ?? claims.email),
  });
  await startSession(c, userId);
  return signedInRedirect(c, safePath(expected.redirect));
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// Local development sign-in, so the app can be tried without Google credentials.
authRoutes.get("/dev", async (c) => {
  const url = new URL(c.req.url);
  if (c.env.DEV_LOGIN !== "true" || !isLocalhost(url)) return c.notFound();
  const name = (c.req.query("name") ?? "Dev Player").slice(0, 40);
  const userId = await upsertUser(c.env, {
    sub: `dev:${name.toLowerCase()}`,
    email: `${name.toLowerCase().replace(/\W+/g, ".")}@dev.local`,
    name,
  });
  await startSession(c, userId);
  return signedInRedirect(c, safePath(c.req.query("redirect")));
});
