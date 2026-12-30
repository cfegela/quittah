import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Env } from "./env";

const SESSION_COOKIE = "quittah_session";
const STATE_COOKIE = "quittah_oauth";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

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
  const row = await c.env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?")
    .bind(await sha256(token))
    .first<{ user_id: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return null;
  return row.user_id;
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
  profile: { sub: string; email: string; name: string; picture: string | null },
): Promise<string> {
  const row = await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, name, picture, created_at, unsubscribe_token)
     VALUES (?, ?, ?, ?, ?, ?, lower(hex(randomblob(16))))
     ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name, picture = excluded.picture
     RETURNING id`,
  )
    .bind(crypto.randomUUID(), profile.sub, profile.email, profile.name, profile.picture, Date.now())
    .first<{ id: string }>();
  return row!.id;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1] ?? "";
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export const authRoutes = new Hono<AppEnv>();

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

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/auth/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return c.text("Google sign-in failed.", 502);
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
    name: String(claims.name ?? claims.email),
    picture: typeof claims.picture === "string" ? claims.picture : null,
  });
  await startSession(c, userId);
  return c.redirect(safePath(expected.redirect));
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
    picture: null,
  });
  await startSession(c, userId);
  return c.redirect(safePath(c.req.query("redirect")));
});
