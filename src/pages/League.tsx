import { useCallback, useEffect, useRef, useState } from "react";
import { ACTIVITIES, ACTIVITY_GROUPS, type ActivityType } from "../../shared/rules";
import { api, ApiError, type LeagueRole, type LeagueView, type Me } from "../api";
import { Avatar } from "../App";
import { Link, navigate } from "../router";

const POLL_MS = 5 * 60 * 1000; // Safety net in case the live connection misses an update.

export function LeaguePage({ id, me, onLeft }: { id: string; me: Me; onLeft: () => Promise<void> }) {
  const [view, setView] = useState<LeagueView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await api.league(id));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "League not found." : "Could not load the leaderboard.");
    }
  }, [id]);

  useEffect(() => {
    setView(null);
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  useLiveUpdates(id, load, setLive);

  if (error) {
    return (
      <div className="card">
        <p>{error}</p>
        <Link href="/" className="btn">Back home</Link>
      </div>
    );
  }
  if (!view) return <div className="center-screen"><div className="spinner" /></div>;

  const inviteUrl = `${window.location.origin}/join/${view.league.inviteCode}`;

  async function copyInvite() {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: `Join ${view!.league.name} on Quittah`, url: inviteUrl });
        return;
      }
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // User cancelled the share sheet.
    }
  }

  async function leave() {
    if (!confirm(`Leave ${view!.league.name}? Your scores stay with you.`)) return;
    await api.leaveLeague(id);
    await onLeft();
    navigate("/");
  }

  const ranks = rankStandings(view.standings.map((s) => s.score));

  return (
    <div className="stack">
      <Link href="/" className="back">← Home</Link>
      <section className="card">
        <div className="league-head">
          <h1>{view.league.name}</h1>
          <span className={`live ${live ? "on" : ""}`} title={live ? "Updating live" : "Reconnecting…"}>
            <span className="dot" /> {live ? "Live" : "Offline"}
          </span>
        </div>
        <p className="muted small">This week's scores. Totals only: nobody sees what you logged.</p>

        <ol className="leaderboard">
          <li className="lb-head" aria-hidden="true">
            <span />
            <span>Player</span>
            <span className="num">This week</span>
            <span className="num">Last week</span>
          </li>
          {view.standings.map((s, i) => (
            <li key={s.userId} className={`lb-row ${s.userId === me.user.id ? "me" : ""} rank-${ranks[i]}`}>
              <span className="rank">{medal(ranks[i])}</span>
              <span className="player">
                <Avatar name={s.name} picture={s.picture} size={32} />
                <span className="player-name">{s.name}{s.userId === me.user.id && <em> (you)</em>}</span>
                <RoleBadge role={s.role} compact />
              </span>
              <span className={`num score ${s.score < 0 ? "neg" : ""}`}>{s.score.toLocaleString()}</span>
              <span className="num muted">{s.lastWeek === null ? "—" : s.lastWeek.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      </section>

      <ScoringCard view={view} onChanged={load} />

      <MembersCard view={view} meId={me.user.id} onChanged={load} />

      <section className="card">
        <h2>Invite players</h2>
        <p className="muted small">Anyone with this link can join after signing in with Google.</p>
        <div className="invite">
          <input readOnly value={inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
          <button className="btn" onClick={copyInvite}>{copied ? "Copied!" : "Share link"}</button>
        </div>
      </section>

      <button className="btn btn-ghost danger" onClick={leave}>Leave league</button>
    </div>
  );
}

function RoleBadge({ role, compact = false }: { role: LeagueRole; compact?: boolean }) {
  if (role === "member") return null;
  const title = role === "commissioner" ? "Commissioner" : "Co-commissioner";
  if (compact) {
    return (
      <span className="role-icon" title={title} aria-label={title} role="img">
        {role === "commissioner" ? "👑" : "⭐"}
      </span>
    );
  }
  return (
    <span className={`role-badge ${role}`} title={title}>
      {role === "commissioner" ? "Commish" : "Co-commish"}
    </span>
  );
}

/** Which activities count in this league. Commissioners can edit; everyone else sees the rules. */
function ScoringCard({ view, onChanged }: { view: LeagueView; onChanged: () => Promise<void> }) {
  const [counted, setCounted] = useState<Set<ActivityType>>(
    () => new Set(view.activities.filter((a) => a.counted).map((a) => a.type)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = view.league.canManage;

  // Pick up changes made by another commissioner.
  useEffect(() => {
    setCounted(new Set(view.activities.filter((a) => a.counted).map((a) => a.type)));
  }, [view.activities]);

  async function toggle(type: ActivityType) {
    const next = new Set(counted);
    if (next.has(type)) next.delete(type);
    else next.add(type);
    if (next.size === 0) return;
    setCounted(next);
    setSaving(true);
    setError(null);
    try {
      await api.setLeagueActivities(view.league.id, [...next]);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      setCounted(counted);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <h2>Scoring</h2>
      <p className="muted small">
        {editable
          ? "Choose which activities count in this league. Changes apply to this week's scores right away."
          : "Activities that count in this league. Commissioners choose these."}
      </p>
      {ACTIVITY_GROUPS.map((g) => (
        <div key={g.group} className={`activity-group ${g.group}`}>
          <h3 className="group-label">{g.label}</h3>
          <ul className="rule-list">
            {ACTIVITIES.filter((a) => a.group === g.group).map((a) => {
              const on = counted.has(a.type);
              const last = on && counted.size === 1;
              return (
                <li key={a.type}>
                  <label className={`rule-row ${editable ? "editable" : ""} ${on ? "" : "off"}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!editable || saving || last}
                      title={last ? "A league needs at least one activity" : undefined}
                      onChange={() => toggle(a.type)}
                    />
                    <span className="activity-emoji" aria-hidden="true">{a.emoji}</span>
                    <span className="rule-text">
                      <span className="activity-label">{a.label}</span>
                      <span className="activity-rule">{a.rule}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** League members and their roles. Commissioners can promote or demote co-commissioners. */
function MembersCard({ view, meId, onChanged }: { view: LeagueView; meId: string; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const members = [...view.standings].sort(
    (a, b) => roleOrder(a.role) - roleOrder(b.role) || a.name.localeCompare(b.name),
  );

  async function setRole(memberId: string, role: "co" | "member") {
    setBusy(memberId);
    setError(null);
    try {
      await api.setMemberRole(view.league.id, memberId, role);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card">
      <h2>Members</h2>
      {view.league.canManage && (
        <p className="muted small">Co-commissioners can change scoring and manage other co-commissioners.</p>
      )}
      <ul className="member-list">
        {members.map((m) => (
          <li key={m.userId} className="member-row">
            <Avatar name={m.name} picture={m.picture} size={30} />
            <span className="player-name">{m.name}{m.userId === meId && <em> (you)</em>}</span>
            <RoleBadge role={m.role} />
            {view.league.canManage && m.role !== "commissioner" && (
              <button
                className="btn btn-ghost btn-small"
                disabled={busy !== null}
                onClick={() => setRole(m.userId, m.role === "co" ? "member" : "co")}
              >
                {busy === m.userId ? "…" : m.role === "co" ? "Remove co-commish" : "Make co-commish"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function roleOrder(role: LeagueRole): number {
  return role === "commissioner" ? 0 : role === "co" ? 1 : 2;
}

/** Competition ranking: ties share a rank (1, 2, 2, 4). */
function rankStandings(scores: number[]): number[] {
  let rank = 0;
  return scores.map((s, i) => (i > 0 && scores[i - 1] === s ? rank : (rank = i + 1)));
}

function medal(rank: number): string {
  return rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : String(rank);
}

/** Opens the league's WebSocket and refetches whenever a member's score changes. */
function useLiveUpdates(id: string, onChange: () => void, setLive: (v: boolean) => void) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;
    let closed = false;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/leagues/${encodeURIComponent(id)}/ws`);
      ws.onopen = () => {
        if (attempts > 0) onChangeRef.current(); // Catch up on anything missed while disconnected.
        attempts = 0;
        setLive(true);
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
      };
      ws.onmessage = (e) => {
        if (e.data !== "pong") onChangeRef.current();
      };
      ws.onclose = () => {
        setLive(false);
        clearInterval(ping);
        if (closed) return;
        attempts++;
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempts, 5)));
      };
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(ping);
      ws?.close();
    };
  }, [id, setLive]);
}
