import type { LeagueRoom } from "./leagueRoom";

export interface Env {
  DB: D1Database;
  LEAGUE_ROOM: DurableObjectNamespace<LeagueRoom>;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  /** "true" enables /auth/dev on localhost. Local development only. */
  DEV_LOGIN?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { userId: string };
};
