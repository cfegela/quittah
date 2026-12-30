import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ACTIVITIES, ACTIVITY_GROUPS, type ActivityType } from "../../shared/rules";
import { api, ApiError, type LeagueRole, type LeagueView, type Me } from "../api";
import { Avatar } from "../App";
import { addDays, sundaysBetween } from "../../shared/week";
import { CUSTOM_LIMITS, describeCustom, validateCustom, type CustomActivity } from "../../shared/custom";
import { formatDay, formatRange } from "../dates";
import { FitName } from "../FitName";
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
  const season = view.league.season;
  const winners = season?.ended && view.standings.length > 0 ? view.standings.filter((_, i) => ranks[i] === 1) : [];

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
        <p className="muted small">
          {!season
            ? "All-time running totals."
            : season.ended
              ? `Season over: ${formatRange(season.start, season.end)}. Final results.`
              : `Season: ${formatRange(season.start, season.end)}. Only points from this season count.`}{" "}
          Nobody sees what you logged.
        </p>
        {winners.length > 0 && (
          <div className="season-winner">
            <span className="season-winner-label">🏆 {winners.length === 1 ? "Season champion" : "Season champions"}</span>
            {winners.map((w) => (
              <span key={w.userId} className="player-name"><FitName name={w.name} /></span>
            ))}
          </div>
        )}

        <ol className="leaderboard">
          {view.standings.map((s, i) => (
            <li key={s.userId} className={`lb-row ${s.userId === me.user.id ? "me" : ""} rank-${ranks[i]}`}>
              <span className="rank">{medal(ranks[i])}</span>
              <span className="player-name"><FitName name={s.name} /></span>
              <span className={`num score ${s.score < 0 ? "neg" : ""}`}>{s.score.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      </section>

      {view.league.myRole === "commissioner" && <SeasonCard view={view} today={me.today} onChanged={load} />}

      {view.league.canManage && <ScoringCard view={view} onChanged={load} />}

      <MembersCard view={view} onChanged={load} />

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

function RoleBadge({ role }: { role: LeagueRole }) {
  if (role === "member") return null;
  const title = role === "commissioner" ? "Commissioner" : "Co-commissioner";
  return (
    <span className={`role-badge ${role}`} title={title}>
      {role === "commissioner" ? "Commish" : "Co-commish"}
    </span>
  );
}

/** The commissioner sets when the season ends, or starts a new one once the last has ended. */
function SeasonCard({ view, today, onChanged }: { view: LeagueView; today: string; onChanged: () => Promise<void> }) {
  const season = view.league.season;
  const running = season !== null && !season.ended;
  const [end, setEnd] = useState(running ? season.end : "");
  // Seasons end on a Sunday, up to a year out.
  const sundays = sundaysBetween(today, addDays(today, 366));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEnd(running ? season.end : "");
  }, [running, season?.end]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!end) return;
    if (!running && !confirm(`Start a new season today, ending ${formatDay(end)}? Everyone's league score starts fresh.`)) return;
    setSaving(true);
    setError(null);
    try {
      await api.setSeason(view.league.id, end);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <h2>Season</h2>
      <p className="muted small">
        {running
          ? `Running ${formatRange(season.start, season.end)}. It ends at midnight in each player's timezone, then the standings freeze.`
          : season
            ? "The last season is over and its final standings are showing. Start the next one when you're ready."
            : "Start a season to count only points earned from today until the end date. Until then, the leaderboard shows all-time totals."}
      </p>
      <form className="season-form" onSubmit={save}>
        <label className="season-field">
          <span className="small muted">{running ? "Season ends Sunday" : "Ends Sunday"}</span>
          <select value={end} required onChange={(e) => setEnd(e.target.value)}>
            {!running && <option value="">Pick a Sunday…</option>}
            {running && !sundays.includes(season.end) && <option value={season.end}>{formatDay(season.end)}</option>}
            {sundays.map((d) => (
              <option key={d} value={d}>
                {formatDay(d)}
                {d === today ? " (today)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          disabled={saving || !end || (running && end === season.end)}
        >
          {saving ? "Saving…" : running ? "Change end date" : season ? "Start next season" : "Start season"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Which activities count in this league. Only shown to commissioners and co-commissioners. */
function ScoringCard({ view, onChanged }: { view: LeagueView; onChanged: () => Promise<void> }) {
  const [counted, setCounted] = useState<Set<ActivityType>>(
    () => new Set(view.activities.filter((a) => a.counted).map((a) => a.type)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  async function removeCustom(a: CustomActivity) {
    if (!confirm(`Delete "${a.label}"? Players can't log it any more. Points already logged for it still count.`)) return;
    setDeleting(a.id);
    setError(null);
    try {
      await api.deleteCustomActivity(view.league.id, a.id);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
    } finally {
      setDeleting(null);
    }
  }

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
        Choose which activities count in this league. Changes apply from this week on; past weeks keep the rules they had.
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
                  <label className={`rule-row editable ${on ? "" : "off"}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={saving || last}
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
      {view.customActivities.length > 0 && (
        <div className="activity-group custom">
          <h3 className="group-label">Custom</h3>
          <ul className="rule-list">
            {view.customActivities.map((a) => (
              <li key={a.id}>
                <div className="rule-row">
                  <span className="activity-emoji" aria-hidden="true">{a.emoji}</span>
                  <span className="rule-text">
                    <span className="activity-label">{a.label}</span>
                    <span className="activity-rule">{describeCustom(a)}</span>
                  </span>
                  <button
                    className="btn btn-ghost btn-small danger rule-delete"
                    disabled={deleting !== null}
                    onClick={() => removeCustom(a)}
                  >
                    {deleting === a.id ? "…" : "Delete"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button className="link-button add-custom" onClick={() => setAdding(true)}>
        + Add Custom Activity
      </button>
      {error && <p className="error">{error}</p>}
      {adding && (
        <CustomActivityModal
          leagueId={view.league.id}
          onClose={() => setAdding(false)}
          onAdded={async () => {
            setAdding(false);
            await onChanged();
          }}
        />
      )}
    </section>
  );
}

const BLANK_CUSTOM = { label: "", unit: "", firstPoints: "50", afterPoints: "50", dailyMax: "" };

/** Form for a new custom activity. Claude picks its emoji on save. */
function CustomActivityModal({
  leagueId,
  onClose,
  onAdded,
}: {
  leagueId: string;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(BLANK_CUSTOM);
  const [sameAfter, setSameAfter] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const set = (k: keyof typeof BLANK_CUSTOM) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const toInt = (v: string) => (v.trim() === "" ? NaN : Number(v));
  const input = {
    label: form.label,
    unit: form.unit,
    firstPoints: toInt(form.firstPoints),
    afterPoints: sameAfter ? toInt(form.firstPoints) : toInt(form.afterPoints),
    dailyMax: form.dailyMax.trim() === "" ? null : toInt(form.dailyMax),
  };
  const checked = validateCustom(input);
  const preview = "error" in checked ? null : describeCustom(checked);

  async function save(e: FormEvent) {
    e.preventDefault();
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.addCustomActivity(leagueId, checked);
      await onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the activity");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} onCancel={onClose}>
      <form className="modal-body" onSubmit={save}>
        <h2>Add Custom Activity</h2>
        <p className="muted small">It counts only in this league. AI picks its emoji when you save.</p>
        <label className="field">
          <span>Name</span>
          <input value={form.label} onChange={set("label")} maxLength={CUSTOM_LIMITS.label} placeholder="Meditate" required autoFocus />
        </label>
        <label className="field">
          <span>Logged per</span>
          <input value={form.unit} onChange={set("unit")} maxLength={CUSTOM_LIMITS.unit} placeholder="10 min, glass, time…" required />
        </label>
        <div className="field-row">
          <label className="field">
            <span>{sameAfter ? "Points each" : "Points, first of the day"}</span>
            <input type="number" inputMode="numeric" step={1} min={-CUSTOM_LIMITS.points} max={CUSTOM_LIMITS.points} value={form.firstPoints} onChange={set("firstPoints")} required />
          </label>
          {!sameAfter && (
            <label className="field">
              <span>Points, each after</span>
              <input type="number" inputMode="numeric" step={1} min={-CUSTOM_LIMITS.points} max={CUSTOM_LIMITS.points} value={form.afterPoints} onChange={set("afterPoints")} required />
            </label>
          )}
        </div>
        <label className="check">
          <input type="checkbox" checked={!sameAfter} onChange={(e) => setSameAfter(!e.target.checked)} />
          <span>Score the first one of the day differently (like red wine: +50 first, −50 after)</span>
        </label>
        <label className="field">
          <span>Daily limit</span>
          <input type="number" inputMode="numeric" step={1} min={1} max={CUSTOM_LIMITS.dailyMax} value={form.dailyMax} onChange={set("dailyMax")} placeholder="No limit" />
        </label>
        <p className="small muted">Use negative points for something to cut back on.</p>
        {preview && <p className="preview">Scoring: <strong>{preview}</strong></p>}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn" disabled={saving}>
            {saving ? "Picking an emoji…" : "Add activity"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** League members and their roles. Only the commissioner can promote or demote co-commissioners. */
function MembersCard({ view, onChanged }: { view: LeagueView; onChanged: () => Promise<void> }) {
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
      {view.league.myRole === "commissioner" && (
        <p className="muted small">Co-commissioners can change scoring. Only you can add or remove them.</p>
      )}
      <ul className="member-list">
        {members.map((m) => (
          <li key={m.userId} className="member-row">
            <span className="member-avatar"><Avatar name={m.name} picture={m.picture} size={30} /></span>
            <span className="player-name"><FitName name={m.name} /></span>
            <span className="player-meta">
              <RoleBadge role={m.role} />
            </span>
            {view.league.myRole === "commissioner" && m.role !== "commissioner" && (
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
