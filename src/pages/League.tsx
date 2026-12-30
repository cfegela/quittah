import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type LeagueView, type Me } from "../api";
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
              </span>
              <span className={`num score ${s.score < 0 ? "neg" : ""}`}>{s.score.toLocaleString()}</span>
              <span className="num muted">{s.lastWeek === null ? "—" : s.lastWeek.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      </section>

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
