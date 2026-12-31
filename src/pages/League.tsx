import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ACTIVITIES, ACTIVITY_GROUPS } from "../../shared/rules";
import { api, ApiError, type LeagueRole, type LeagueView, type Me } from "../api";
import { addDays, seasonLatestEnd, sundaysBetween } from "../../shared/week";
import {
  CATEGORY_CHOICES,
  CUSTOM_LIMITS,
  INCREMENT_CHOICES,
  LIMIT_CHOICES,
  POINT_CHOICES,
  categoryOf,
  describeCustom,
  fromChoices,
  limitAllowed,
  toChoices,
  validateCustom,
  type CustomActivity,
  type CustomChoices,
} from "../../shared/custom";
import { formatDay, formatRange } from "../dates";
import { FitName } from "../FitName";
import { ActivityIcon } from "../ActivityIcon";
import { Flag } from "../Flag";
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
      setError(
        e instanceof ApiError && e.status === 404
          ? "This league doesn't exist any more, or you're not in it."
          : "Could not load the leaderboard.",
      );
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

  async function deleteLeague() {
    const players = view!.standings.length;
    const ok = confirm(
      `Delete ${view!.league.name} for everyone? Its leaderboard, past seasons, and custom activities are removed for ` +
        `${players === 1 ? "you" : `all ${players} players`}, along with anything logged for those custom activities. ` +
        "This can't be undone.",
    );
    if (!ok) return;
    try {
      await api.deleteLeague(id);
      await onLeft();
      navigate("/");
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not delete the league");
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
  // For the first week of a new season, the last one's champion gets a shout-out.
  const lastSeason = view.pastSeasons[0];
  const winners =
    lastSeason && season.start && me.today < addDays(season.start, 7)
      ? lastSeason.standings.filter((s) => s.rank === 1)
      : [];

  return (
    <div className="stack">
      <Link href="/" className="back">« Home</Link>
      <section className="card">
        <div className="league-head">
          <LeagueName view={view} onChanged={load} />
          <span className={`live ${live ? "on" : ""}`} title={live ? "Updating live" : "Reconnecting…"}>
            <span className="dot" /> {live ? "Live" : "Offline"}
          </span>
        </div>
        <p className="muted small">{seasonText(season)}</p>
        {winners.length > 0 && (
          <div className="season-winner">
            <span className="season-winner-label">
              Season {lastSeason.number} {winners.length === 1 ? "Champion" : "Champions"}
            </span>
            {winners.map((w) => (
              <span key={w.userId} className="player-name"><FitName name={w.name} /></span>
            ))}
          </div>
        )}

        <ol className="leaderboard">
          {view.standings.map((s, i) => (
            <li key={s.userId} className={`lb-row ${s.userId === me.user.id ? "me" : ""} rank-${ranks[i]}`}>
              <span className="rank">{ranks[i]}</span>
              <span className="player-name"><FitName name={s.name} /></span>
              <span className={`num score ${s.score < 0 ? "neg" : ""}`}>{s.score.toLocaleString()}</span>
            </li>
          ))}
        </ol>
      </section>

      {view.league.canManage && <ScoringCard view={view} onChanged={load} />}

      <MembersCard view={view} onChanged={load} />

      {view.league.myRole === "commissioner" && <SeasonCard view={view} today={me.today} onChanged={load} />}

      {view.pastSeasons.length > 0 && <PastSeasonsCard view={view} myId={me.user.id} />}

      <section className="card">
        <h2>Invite Players</h2>
        <p className="muted small">Anyone with this link can join after signing in with Google.</p>
        <div className="invite">
          <input readOnly value={inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
          <button className="btn" onClick={copyInvite}>{copied ? "Copied!" : "Share link"}</button>
        </div>
      </section>

      <div className="league-exit">
        <button className="btn btn-ghost danger" onClick={leave}>Leave League</button>
        {view.league.myRole === "commissioner" && (
          <button className="btn btn-ghost danger delete-league" onClick={deleteLeague}>Delete League</button>
        )}
      </div>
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

/** The league's name, with an inline rename for commissioners and co-commissioners, like editing your own name. */
function LeagueName({ view, onChanged }: { view: LeagueView; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(view.league.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function cancel() {
    setEditing(false);
    setName(view.league.name);
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === view.league.name) return cancel();
    setSaving(true);
    setError(null);
    try {
      await api.renameLeague(view.league.id, trimmed);
      await onChanged();
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rename the league");
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <div className="league-name-edit">
        <form className="name-form" onSubmit={submit}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            autoFocus
            aria-label="League name"
            onKeyDown={(e) => {
              if (e.key === "Escape") cancel();
            }}
          />
          <button className="btn btn-small" disabled={saving}>Save</button>
          <button type="button" className="btn btn-ghost btn-small" onClick={cancel}>
            Cancel
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }
  return (
    <div className="league-name-row">
      <h1>{view.league.name}</h1>
      {view.league.canManage && (
        <button
          className="link-button"
          onClick={() => {
            setName(view.league.name);
            setEditing(true);
          }}
        >
          Edit name
        </button>
      )}
    </div>
  );
}

/** "Season 2: Jan 4 – Mar 28", "Season 2 · since Jan 4", or "Season 1". */
function seasonText(s: LeagueView["league"]["season"]): string {
  if (s.end) return `Season ${s.number}: ${s.start ? formatRange(s.start, s.end) : `ends ${formatDay(s.end)}`}.`;
  return s.start ? `Season ${s.number} · since ${formatDay(s.start)}.` : `Season ${s.number}.`;
}

/**
 * The commissioner sets or clears the current season's end date. Scores carry on; once the end date passes,
 * the next season starts on Monday and everyone's league score starts over.
 */
function SeasonCard({ view, today, onChanged }: { view: LeagueView; today: string; onChanged: () => Promise<void> }) {
  const season = view.league.season;
  const [end, setEnd] = useState(season.end ?? "");
  // Seasons end on a Sunday, at most three months after they start (Season 1: three months from today).
  const sundays = sundaysBetween(today, seasonLatestEnd(season.start ?? today));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEnd(season.end ?? "");
  }, [season.number, season.end]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.setSeason(view.league.id, end || null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <h2>Season {season.number}</h2>
      <form className="season-form" onSubmit={save}>
        <label className="season-field">
          <span className="small muted">Ends Sunday</span>
          <select value={end} onChange={(e) => setEnd(e.target.value)}>
            <option value="">No end date</option>
            {season.end && !sundays.includes(season.end) && <option value={season.end}>{formatDay(season.end)}</option>}
            {sundays.map((d) => (
              <option key={d} value={d}>
                {formatDay(d)}
                {d === today ? " (today)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" disabled={saving || end === (season.end ?? "")}>
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

/** Finished seasons, newest first: dates and champion, opening to the final standings. */
function PastSeasonsCard({ view, myId }: { view: LeagueView; myId: string }) {
  return (
    <section className="card">
      <h2>Past Seasons</h2>
      <ul className="past-seasons">
        {view.pastSeasons.map((s) => {
          const champs = s.standings.filter((x) => x.rank === 1).map((x) => x.name);
          return (
            <li key={s.number}>
              <details>
                <summary>
                  <span className="past-title">
                    Season {s.number}
                    <span className="muted small"> · {s.start ? formatRange(s.start, s.end) : `ended ${formatDay(s.end)}`}</span>
                  </span>
                  {champs.length > 0 && <span className="past-champ">{champs.join(", ")}</span>}
                </summary>
                {!s.final && <p className="muted small">Final on Tuesday, once the last Sunday can't be logged.</p>}
                <ol className="leaderboard past-board">
                  {s.standings.map((x) => (
                    <li key={x.userId} className={`lb-row ${x.userId === myId ? "me" : ""} rank-${x.rank}`}>
                      <span className="rank">{x.rank}</span>
                      <span className="player-name"><FitName name={x.name} /></span>
                      <span className={`num score ${x.score < 0 ? "neg" : ""}`}>{x.score.toLocaleString()}</span>
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Which activities count in this league. Only shown to commissioners and co-commissioners. */
function ScoringCard({ view, onChanged }: { view: LeagueView; onChanged: () => Promise<void> }) {
  // Built-in and custom ("custom:<id>") activities that count in this league right now.
  const countedNow = (v: LeagueView) =>
    new Set<string>([
      ...v.activities.filter((a) => a.counted).map((a) => a.type),
      ...v.customActivities.filter((a) => !v.customOff.includes(a.type)).map((a) => a.type),
    ]);
  const [counted, setCounted] = useState<Set<string>>(() => countedNow(view));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // undefined: closed; null: adding a new one; an activity: editing it.
  const [modal, setModal] = useState<CustomActivity | null | undefined>(undefined);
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
    setCounted(countedNow(view));
  }, [view.activities, view.customActivities, view.customOff]);

  async function toggle(type: string) {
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
                    <span className="activity-tile" aria-hidden="true"><ActivityIcon type={a.type} /></span>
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
            {view.customActivities.map((a) => {
              const on = counted.has(a.type);
              const last = on && counted.size === 1;
              return (
                <li key={a.id}>
                  <div className={`rule-row ${on ? "" : "off"}`}>
                    <label className="rule-toggle">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={saving || last}
                        title={last ? "A league needs at least one activity" : undefined}
                        onChange={() => toggle(a.type)}
                      />
                      <span className="activity-tile" aria-hidden="true"><Flag category={categoryOf(a)} /></span>
                      <span className="rule-text">
                        <span className="activity-label">{a.label}</span>
                        <span className="activity-rule">{describeCustom(a)}</span>
                      </span>
                    </label>
                    <button
                      className="btn btn-ghost btn-small rule-edit"
                      disabled={deleting !== null}
                      onClick={() => setModal(a)}
                    >
                      Edit
                    </button>
                    <button
                      className="btn btn-ghost btn-small danger rule-delete"
                      disabled={deleting !== null}
                      onClick={() => removeCustom(a)}
                    >
                      {deleting === a.id ? "…" : "Delete"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <button className="link-button add-custom" onClick={() => setModal(null)}>
        + Add Custom Activity
      </button>
      {error && <p className="error">{error}</p>}
      {modal !== undefined && (
        <CustomActivityModal
          leagueId={view.league.id}
          activity={modal ?? undefined}
          onClose={() => setModal(undefined)}
          onSaved={async () => {
            setModal(undefined);
            await onChanged();
          }}
        />
      )}
    </section>
  );
}

/** Add or edit a custom activity. */
function CustomActivityModal({
  leagueId,
  activity,
  onClose,
  onSaved,
}: {
  leagueId: string;
  /** The activity being edited, or undefined to add a new one. */
  activity?: CustomActivity;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choices, setChoices] = useState<CustomChoices>(() =>
    activity ? toChoices(activity) : { label: "", category: "positive", points: 50, increment: "each", limit: "none" },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const pick = <K extends keyof CustomChoices>(k: K, v: CustomChoices[K]) =>
    setChoices((c) => {
      const next = { ...c, [k]: v };
      // Drop a limit that no longer fits (e.g. 1x/day after switching to per 30 min).
      if (!limitAllowed(next.category, next.increment, next.limit)) next.limit = "none";
      return next;
    });
  const input = fromChoices(choices);
  const checked = validateCustom(input);

  async function save(e: FormEvent) {
    e.preventDefault();
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (activity) await api.updateCustomActivity(leagueId, activity.id, checked);
      else await api.addCustomActivity(leagueId, checked);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the activity");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} onCancel={onClose}>
      <form className="modal-body" onSubmit={save}>
        <h2>{activity ? "Edit Custom Activity" : "Add Custom Activity"}</h2>
        <p className="muted small">
          {activity
            ? "Changes apply to points already logged for it, too."
            : "It counts only in this league."}
        </p>
        <label className="field">
          <span>Name</span>
          <input
            value={choices.label}
            onChange={(e) => pick("label", e.target.value)}
            maxLength={CUSTOM_LIMITS.label}
            placeholder="Meditate"
            required
            autoFocus
          />
        </label>

        <fieldset className="choice-group">
          <legend>Type</legend>
          {CATEGORY_CHOICES.map((o) => (
            <label key={o.value} className={`choice ${o.value} ${choices.category === o.value ? "on" : ""}`}>
              <input
                type="radio"
                name="category"
                value={o.value}
                checked={choices.category === o.value}
                onChange={() => pick("category", o.value)}
              />
              <span className="choice-text">
                <span className="choice-label">{o.label}</span>
                <span className="choice-hint">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="choice-group inline">
          <legend>Points</legend>
          {POINT_CHOICES.map((p) => (
            <label key={p} className={`choice ${choices.points === p ? "on" : ""}`}>
              <input type="radio" name="points" value={p} checked={choices.points === p} onChange={() => pick("points", p)} />
              <span className="choice-label">{p}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="choice-group inline">
          <legend>Increments</legend>
          {INCREMENT_CHOICES.map((o) => (
            <label key={o.value} className={`choice ${choices.increment === o.value ? "on" : ""}`}>
              <input
                type="radio"
                name="increment"
                value={o.value}
                checked={choices.increment === o.value}
                onChange={() => pick("increment", o.value)}
              />
              <span className="choice-label">{o.label}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="choice-group grid-2">
          <legend>Limit</legend>
          {LIMIT_CHOICES.map((o) => {
            const allowed = limitAllowed(choices.category, choices.increment, o.value);
            return (
              <label
                key={o.value}
                className={`choice ${choices.limit === o.value ? "on" : ""} ${allowed ? "" : "disabled"}`}
                title={
                  allowed
                    ? undefined
                    : o.value === "once"
                      ? choices.increment === "halfHour"
                        ? "1x/day goes with each time"
                        : "In moderation needs more than one a day"
                      : "Time limits go with per 30 min"
                }
              >
                <input
                  type="radio"
                  name="limit"
                  value={o.value}
                  checked={choices.limit === o.value}
                  disabled={!allowed}
                  onChange={() => pick("limit", o.value)}
                />
                <span className="choice-label">{o.label}</span>
              </label>
            );
          })}
        </fieldset>

        <p className="preview">
          Scoring: <strong>{describeCustom(input)}</strong>
        </p>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn" disabled={saving || !choices.label.trim()}>
            {saving ? "Saving…" : activity ? "Save changes" : "Add activity"}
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
  const isCommissioner = view.league.myRole === "commissioner";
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
      <h2>Players</h2>
      <ul className="member-list">
        {members.map((m) => (
          <li key={m.userId} className="member-row">
            <span className="player-name"><FitName name={m.name} /></span>
            {m.role === "commissioner" ? (
              <RoleBadge role="commissioner" />
            ) : m.role === "co" ? (
              <span className="role-badge co" title="Co-commissioner">
                {isCommissioner && (
                  <button
                    className="badge-x"
                    aria-label={`Remove ${m.name} as co-commissioner`}
                    title="Remove co-commish status"
                    disabled={busy !== null}
                    onClick={() => setRole(m.userId, "member")}
                  >
                    {busy === m.userId ? "…" : "×"}
                  </button>
                )}
                Co-commish
              </span>
            ) : (
              isCommissioner && (
                <button
                  className="role-add"
                  aria-label={`Make ${m.name} a co-commissioner`}
                  title="Make co-commish"
                  disabled={busy !== null}
                  onClick={() => setRole(m.userId, "co")}
                >
                  {busy === m.userId ? "…" : "+ Co-commish"}
                </button>
              )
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
