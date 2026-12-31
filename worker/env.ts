import type { LeagueRoom } from "./leagueRoom";

export interface Env {
  DB: D1Database;
  LEAGUE_ROOM: DurableObjectNamespace<LeagueRoom>;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  /** Workers AI, for the weekly summary emails. */
  AI: Ai;
  /** Sign-in requests, keyed by IP address. */
  AUTH_LIMITER: RateLimit;
  /** API writes, keyed by player. */
  WRITE_LIMITER: RateLimit;
  /** Creating leagues and custom activities and joining leagues, keyed by player. */
  CREATE_LIMITER: RateLimit;
  /** Hostname that all traffic is redirected to; empty in development. */
  CANONICAL_HOST: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** "true" enables /auth/dev on localhost. Local development only. */
  DEV_LOGIN?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { userId: string };
};
