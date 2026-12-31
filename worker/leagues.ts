import type { Env } from "./env";

export function randomToken(bytes = 32): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The league every new player starts in, so they can choose its activities before inviting anyone. */
export const DEFAULT_LEAGUE_NAME = "Default";

/** Creates a league with `userId` as its commissioner and only member. */
export async function createLeague(env: Env, userId: string, name: string): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO leagues (id, name, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)").bind(
      id,
      name,
      userId,
      randomToken(9),
      now,
    ),
    env.DB.prepare("INSERT INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)").bind(id, userId, now),
  ]);
  return id;
}
