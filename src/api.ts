import type { PersonalActivity, PersonalFlag } from "../shared/personal";
import type { CustomActivity, CustomActivityInput } from "../shared/custom";
import type { ActivityType } from "../shared/rules";
import type { DaySummary, WeekSummary } from "../shared/week";
import type { Season, Standing } from "../shared/season";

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
  /** Yesterday can still be logged. */
  yesterdayOpen: boolean;
  /** Today's and yesterday's logs, across all your leagues (logs are shared). */
  day: { today: DaySummary; yesterday: DaySummary };
  /** Built-in activities at least one of your leagues counts (all of them if you're in no league). */
  activities: ActivityType[];
  /** Your personal activities (unscored, seen only by you), with what you logged today and yesterday. */
  personal: (PersonalActivity & { counts: { today: number; yesterday: number } })[];
  leagues: {
    id: string;
    name: string;
    memberCount: number;
    /** The season you're in now in this league. */
    season: Season;
    /** Your score this season. */
    score: number;
    /** The league shown in Home's score panel. */
    current: boolean;
    /** Posts on its message board you haven't read. */
    unreadMessages: number;
    /** Its live custom activities; they count only in this league. */
    customActivities: CustomActivity[];
    /** Custom activity types it has turned off. */
    customOff: string[];
  }[];
  /** The score panel: the selected league's week, and today's and yesterday's points under its rules. */
  current: {
    leagueId: string;
    week: WeekSummary;
    points: { today: number; yesterday: number };
  } | null;
}

export type LeagueRole = "commissioner" | "co" | "member";

export interface LeagueView {
  league: {
    id: string;
    name: string;
    inviteCode: string;
    myRole: LeagueRole;
    canManage: boolean;
    /** The season you're in now. */
    season: Season;
  };
  /** Finished seasons, newest first. `final` once the last Sunday can't be logged any more. */
  pastSeasons: (Season & { end: string; final: boolean; standings: Standing[] })[];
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

export interface Message {
  id: string;
  userId: string;
  name: string;
  body: string;
  createdAt: number;
  editedAt: number | null;
  mine: boolean;
  /** Yours, or you're a commissioner or co-commissioner. */
  canDelete: boolean;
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
  /** Log one. It counts in every league you're in that counts it. */
  addEntry: (date: string, type: string) => request<Me>("POST", "/entries", { date, type }),
  removeEntry: (date: string, type: string) => request<Me>("POST", "/entries/remove", { date, type }),
  addPersonal: (label: string, flag: PersonalFlag) => request<Me>("POST", "/personal-activities", { label, flag }),
  editPersonal: (id: string, label: string, flag: PersonalFlag) =>
    request<Me>("PUT", `/personal-activities/${encodeURIComponent(id)}`, { label, flag }),
  deletePersonal: (id: string) => request<Me>("DELETE", `/personal-activities/${encodeURIComponent(id)}`),
  logPersonal: (date: string, activityId: string) => request<Me>("POST", "/personal-entries", { date, activityId }),
  unlogPersonal: (date: string, activityId: string) => request<Me>("POST", "/personal-entries/remove", { date, activityId }),
  /** A league's message board, newest first. Reading it marks it read. */
  /**
   * `before` ("<createdAt>:<id>" of the oldest post shown) loads the page before it; `from` (the same) reloads
   * everything from it to now.
   */
  messages: (leagueId: string, opts: { before?: string; from?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.before) q.set("before", opts.before);
    if (opts.from) q.set("from", opts.from);
    const query = q.toString();
    return request<{ messages: Message[]; more: boolean }>(
      "GET",
      `/leagues/${encodeURIComponent(leagueId)}/messages${query ? `?${query}` : ""}`,
    );
  },
  postMessage: (leagueId: string, body: string) =>
    request<{ ok: true }>("POST", `/leagues/${encodeURIComponent(leagueId)}/messages`, { body }),
  editMessage: (leagueId: string, messageId: string, body: string) =>
    request<{ ok: true }>(
      "PUT",
      `/leagues/${encodeURIComponent(leagueId)}/messages/${encodeURIComponent(messageId)}`,
      { body },
    ),
  deleteMessage: (leagueId: string, messageId: string) =>
    request<{ ok: true }>("DELETE", `/leagues/${encodeURIComponent(leagueId)}/messages/${encodeURIComponent(messageId)}`),
  /** Choose the league shown in Home's score panel. */
  setCurrentLeague: (leagueId: string) => request<Me>("PUT", "/me", { currentLeagueId: leagueId }),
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
  /** Set the current season's end date (a Sunday), or clear it with null. */
  setSeason: (id: string, end: string | null) =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/season`, { end }),
  setMemberRole: (id: string, memberId: string, role: "co" | "member") =>
    request<{ ok: true }>("PUT", `/leagues/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`, { role }),
  leaveLeague: (id: string) => request<{ ok: true }>("POST", `/leagues/${encodeURIComponent(id)}/leave`),
  /** Commissioner only: delete the league for everyone. */
  deleteLeague: (id: string) => request<{ ok: true }>("DELETE", `/leagues/${encodeURIComponent(id)}`),
  invite: (code: string) => request<InviteView>("GET", `/invites/${encodeURIComponent(code)}`),
  joinInvite: (code: string) => request<{ id: string }>("POST", `/invites/${encodeURIComponent(code)}/join`),
  logout: () => fetch("/auth/logout", { method: "POST", credentials: "same-origin" }),
};

export function signInUrl(redirect: string): string {
  return `/auth/login?redirect=${encodeURIComponent(redirect)}`;
}
