import type { CustomActivity, CustomActivityInput } from "../shared/custom";
import type { ActivityType } from "../shared/rules";
import type { DaySummary, WeekSummary } from "../shared/week";

export interface Me {
  user: {
    id: string;
    /** What other players see: the display name if set, else the Google name. */
    name: string;
    googleName: string;
    hasCustomName: boolean;
    email: string;
    timezone: string | null;
    remindersEnabled: boolean;
    weeklySummaryEnabled: boolean;
  };
  today: string;
  yesterdayOpen: boolean;
  yesterday: DaySummary;
  /** Running total since the player started, with 500 added every Monday. */
  total: number;
  week: WeekSummary;
  /** Built-in activities at least one of your leagues counts (all of them if you're in no league). */
  activities: ActivityType[];
  leagues: {
    id: string;
    name: string;
    memberCount: number;
    score: number;
    seasonEnded: boolean;
    /** Custom activities you can log for this league. They count only in its score. */
    customActivities: CustomActivity[];
    /** Custom activity types this league has turned off. */
    customOff: string[];
    /** Custom activities the league has deleted; shown only on a day one was logged, so it can be undone. */
    customDeleted: CustomActivity[];
  }[];
}

export type LeagueRole = "commissioner" | "co" | "member";

export interface LeagueView {
  league: {
    id: string;
    name: string;
    inviteCode: string;
    myRole: LeagueRole;
    canManage: boolean;
    /** Current or most recent season as inclusive local dates; null if the league never had one. */
    season: {
      start: string;
      end: string;
      ended: boolean;
      /** The season keeps all-time running totals instead of counting only its own days. */
      keepsScores: boolean;
    } | null;
  };
  activities: { type: ActivityType; counted: boolean }[];
  customActivities: CustomActivity[];
  /** Custom activity types the league has turned off. */
  customOff: string[];
  standings: {
    userId: string;
    name: string;
    role: LeagueRole;
    score: number;
  }[];
}

export interface InviteView {
  league: { id: string; name: string; memberCount: number };
  isMember: boolean;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  me: () => request<Me>("GET", "/me"),
  deleteAccount: () => request<{ ok: true }>("DELETE", "/me"),
  setTimezone: (timezone: string) => request<Me>("PUT", "/me", { timezone }),
  setReminders: (reminders: boolean) => request<Me>("PUT", "/me", { reminders }),
  setWeeklySummary: (weeklySummary: boolean) => request<Me>("PUT", "/me", { weeklySummary }),
  /** Emails you last week's summary now. */
  sendWeeklySummary: () => request<{ ok: true; sentTo: string; usedAi: boolean }>("POST", "/me/weekly-summary"),
  setDisplayName: (displayName: string | null) => request<Me>("PUT", "/me", { displayName }),
  addEntry: (date: string, type: string) => request<Me>("POST", "/entries", { date, type }),
  removeEntry: (date: string, type: string) => request<Me>("POST", "/entries/remove", { date, type }),
  createLeague: (name: string) => request<{ id: string }>("POST", "/leagues", { name }),
  league: (id: string) => request<LeagueView>("GET", `/leagues/${encodeURIComponent(id)}`),
  /** `counted` lists built-in types and custom ones ("custom:<id>") that count; the rest are turned off. */
  setLeagueActivities: (id: string, counted: string[]) =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/activities`, { counted }),
  addCustomActivity: (id: string, activity: CustomActivityInput) =>
    request<{ ok: true; id: string }>("POST", `/leagues/${encodeURIComponent(id)}/custom-activities`, activity),
  updateCustomActivity: (id: string, activityId: string, activity: CustomActivityInput) =>
    request<{ ok: true }>(
      "PUT",
      `/leagues/${encodeURIComponent(id)}/custom-activities/${encodeURIComponent(activityId)}`,
      activity,
    ),
  deleteCustomActivity: (id: string, activityId: string) =>
    request<{ ok: true }>(
      "DELETE",
      `/leagues/${encodeURIComponent(id)}/custom-activities/${encodeURIComponent(activityId)}`,
    ),
  renameLeague: (id: string, name: string) =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/name`, { name }),
  setSeason: (id: string, end: string, keepScores = false) =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/season`, { end, keepScores }),
  setMemberRole: (id: string, memberId: string, role: "co" | "member") =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`, { role }),
  leaveLeague: (id: string) => request<{ ok: true }>("POST", `/leagues/${encodeURIComponent(id)}/leave`),
  invite: (code: string) => request<InviteView>("GET", `/invites/${encodeURIComponent(code)}`),
  joinInvite: (code: string) => request<{ id: string }>("POST", `/invites/${encodeURIComponent(code)}/join`),
  logout: () => fetch("/auth/logout", { method: "POST", credentials: "same-origin" }),
};

export function signInUrl(redirect: string): string {
  return `/auth/login?redirect=${encodeURIComponent(redirect)}`;
}
