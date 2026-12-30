import type { LeagueRoom } from "./leagueRoom";

export interface Env {
  DB: D1Database;
  LEAGUE_ROOM: DurableObjectNamespace<LeagueRoom>;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  /** Hostname that all traffic is redirected to; empty in development. */
  CANONICAL_HOST: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** Used to pick emoji for custom activities. Optional; without it they get a default. */
  ANTHROPIC_API_KEY?: string;
  /** "true" enables /auth/dev on localhost. Local development only. */
  DEV_LOGIN?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { userId: string };
};
