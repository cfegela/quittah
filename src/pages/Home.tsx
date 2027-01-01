import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { categoryOf, customPoints, describeCustom } from "../../shared/custom";
import { ActivityIcon } from "../ActivityIcon";
import { Flag } from "../Flag";
import { ACTIVITIES, ACTIVITY_GROUPS, pointsFor } from "../../shared/rules";
import { addDays, type DaySummary } from "../../shared/week";
import { api, type Me } from "../api";
import { formatPoints } from "../App";
import { Link, navigate } from "../router";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Home({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const league = me.leagues.find((l) => l.current) ?? null;
  return (
    <div className="stack">
      {me.current && league ? (
        <ScorePanel me={me} current={me.current} league={league} />
      ) : (
        <section className="card">
          <h2>Start a League</h2>
          <p className="muted">Scores live in leagues. Create one below, or join one with an invite link.</p>
        </section>
      )}
      <DayLog me={me} setMe={setMe} />
      <Leagues me={me} setMe={setMe} />
    </div>
  );
}

/** The selected league's score and week. Selecting another league in Your Leagues switches this panel. */
function ScorePanel({ me, current, league }: { me: Me; current: NonNullable<Me["current"]>; league: Me["leagues"][number] }) {
  const loggedDays = current.week.days.filter((d) => d.checkedIn).length;
  return (
    <section className="score-hero" aria-label="Your score">
      <div className="score-top">
        <WeekRing logged={loggedDays} />
        <div className="score-text">
          <div className="score-label">
            {league.name} · Season {league.season.number}
          </div>
          <div className={`score-big ${league.score < 0 ? "neg" : ""}`}>{league.score.toLocaleString()}</div>
          <div className="score-days">
            {loggedDays} of 7 days logged
          </div>
        </div>
      </div>
      <WeekStrip days={current.week.days} today={me.today} />
    </section>
  );
}

/**
 * Logging for today or yesterday: every activity from all your leagues. One log counts in each league that
 * counts that activity; a league's custom activities are listed under its name and count only there.
 */
function DayLog({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const yesterday = addDays(me.today, -1);
  // Reminder emails link to /?day=yesterday.
  const [selected, setSelected] = useState<"today" | "yesterday">(() =>
    new URLSearchParams(window.location.search).get("day") === "yesterday" ? "yesterday" : "today",
  );
  const onYesterday = selected === "yesterday" && me.yesterdayOpen;
  const date = onYesterday ? yesterday : me.today;
  const day: DaySummary = onYesterday ? me.day.yesterday : me.day.today;
  // The header shows the day's points in the league on the score panel.
  const points = me.current ? me.current.points[onYesterday ? "yesterday" : "today"] : day.points;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const yesterdayPending = me.yesterdayOpen && !me.day.yesterday.checkedIn;
  const counted = new Set(me.activities);
  const shown = ACTIVITIES.filter((a) => counted.has(a.type));
  const [collapsed, toggleSection] = useCollapsedSections();

  async function run(fn: () => Promise<Me>) {
    setBusy(true);
    setError(null);
    try {
      setMe(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {yesterdayPending && selected === "today" && (
        <button className="banner" onClick={() => setSelected("yesterday")}>
          <strong>Yesterday isn't logged yet.</strong> You can still add to it until midnight tonight. →
        </button>
      )}

      <section className="card">
        <div className="log-header">
          <div className="day-tabs" role="tablist">
            <button role="tab" aria-selected={selected === "today"} className={selected === "today" ? "on" : ""} onClick={() => setSelected("today")}>
              Today
            </button>
            <button
              role="tab"
              aria-selected={selected === "yesterday"}
              className={selected === "yesterday" ? "on" : ""}
              onClick={() => setSelected("yesterday")}
              disabled={!me.yesterdayOpen}
              title={me.yesterdayOpen ? undefined : "Yesterday was before you started"}
            >
              Yesterday
            </button>
          </div>
          <div className={`day-points ${points < 0 ? "neg" : points > 0 ? "pos" : ""}`}>
            {formatPoints(points)} pts
          </div>
        </div>

        {ACTIVITY_GROUPS.filter((g) => shown.some((a) => a.group === g.group)).map((g) => (
          <section key={g.group} className={`activity-group ${g.group}`} aria-label={g.label}>
            <GroupLabel id={`group-${g.group}`} label={g.label} open={!collapsed.has(g.group)} onToggle={() => toggleSection(g.group)} />
            <ul className="activities" id={`group-${g.group}`} hidden={collapsed.has(g.group)}>
              {shown.filter((a) => a.group === g.group).map((a) => {
                const count = day.counts[a.type] ?? 0;
                return (
                  <ActivityRow
                    key={a.type}
                    emoji={<ActivityIcon type={a.type} />}
                    label={a.label}
                    rule={a.rule}
                    unit={a.unit}
                    dailyMax={a.dailyMax}
                    count={count}
                    next={pointsFor(a.type, count + 1, date) - pointsFor(a.type, count, date)}
                    busy={busy}
                    onAdd={() => run(() => api.addEntry(date, a.type))}
                    onRemove={() => run(() => api.removeEntry(date, a.type))}
                  />
                );
              })}
            </ul>
          </section>
        ))}

        {me.leagues
          .map((l) => ({ ...l, live: l.customActivities.filter((a) => !l.customOff.includes(a.type)) }))
          .filter((l) => l.live.length > 0)
          .map((l) => (
            <section key={l.id} className="activity-group custom" aria-label={`${l.name} activities`}>
              <GroupLabel
                id={`league-${l.id}`}
                label={`${l.name} Only`}
                open={!collapsed.has(`league:${l.id}`)}
                onToggle={() => toggleSection(`league:${l.id}`)}
              />
              <ul className="activities" id={`league-${l.id}`} hidden={collapsed.has(`league:${l.id}`)}>
                {l.live.map((a) => {
                  const count = day.counts[a.type] ?? 0;
                  return (
                    <ActivityRow
                      key={a.id}
                      emoji={<Flag category={categoryOf(a)} />}
                      label={a.label}
                      rule={describeCustom(a)}
                      unit={a.unit}
                      dailyMax={a.dailyMax}
                      count={count}
                      next={customPoints(a, count + 1) - customPoints(a, count)}
                      busy={busy}
                      onAdd={() => run(() => api.addEntry(date, a.type))}
                      onRemove={() => run(() => api.removeEntry(date, a.type))}
                    />
                  );
                })}
              </ul>
            </section>
          ))}

        {error && <p className="error">{error}</p>}

        <div className="checkin">
          {day.checkedIn ? (
            <span className="checked">✓ {selected === "today" ? "Today" : "Yesterday"} is logged. Keep adding if anything changes.</span>
          ) : (
            <span className="pending">{selected === "today" ? "Today" : "Yesterday"} isn’t logged yet.</span>
          )}
        </div>
      </section>
    </>
  );
}

function ActivityRow(props: {
  /** An emoji, or the flag icon for a custom activity. */
  emoji: ReactNode;
  label: string;
  rule: string;
  unit: string;
  dailyMax: number | null;
  count: number;
  /** Points the next entry would add (negative if it costs points). */
  next: number;
  busy: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const { emoji, label, rule, unit, dailyMax, count, next, busy } = props;
  const atMax = dailyMax !== null && count >= dailyMax;
  return (
    <li className="activity">
      <span className="activity-tile" aria-hidden="true">{emoji}</span>
      <div className="activity-text">
        <div className="activity-label">{label}</div>
        <div className="activity-rule">{rule}</div>
      </div>
      <div className="counter">
        <button className="round" aria-label={`Remove one ${unit}`} disabled={busy || count === 0} onClick={props.onRemove}>
          −
        </button>
        <span className="count" aria-label={`${count} logged`}>
          {count}
          {dailyMax !== null && <small>/{dailyMax}</small>}
        </span>
        <button
          className={`round add ${next < 0 ? "costs" : "earns"}`}
          aria-label={`Log one ${unit} (${formatPoints(next)})`}
          title={atMax ? "Daily limit reached" : `${formatPoints(next)} points`}
          disabled={busy || atMax}
          onClick={props.onAdd}
        >
          +
        </button>
      </div>
    </li>
  );
}

const RING_R = 66;
const RING_C = 2 * Math.PI * RING_R;

/** The phoenix inside a ring that fills as the player logs each day of the week. */
function WeekRing({ logged }: { logged: number }) {
  const filled = (Math.min(logged, 7) / 7) * RING_C;
  return (
    <div className="week-ring">
      <svg viewBox="0 0 150 150" role="img" aria-label={`${logged} of 7 days logged this week`}>
        <defs>
          <linearGradient id="ember-ring" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#e8261f" />
            <stop offset="0.55" stopColor="#ff6a1f" />
            <stop offset="1" stopColor="#ffc53d" />
          </linearGradient>
        </defs>
        <circle cx="75" cy="75" r={RING_R} fill="none" stroke="var(--card-2)" strokeWidth="10" />
        {logged > 0 && (
          <circle
            cx="75"
            cy="75"
            r={RING_R}
            fill="none"
            stroke="url(#ember-ring)"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${RING_C}`}
            transform="rotate(-90 75 75)"
          />
        )}
      </svg>
      <img src="/phoenix-360.png" alt="" width={360} height={360} />
    </div>
  );
}

function WeekStrip({ days, today }: { days: DaySummary[]; today: string }) {
  return (
    <ol className="week-strip" aria-label="This week">
      {days.map((d, i) => {
        const shown = d.status === "done" || (d.status === "open" && d.checkedIn);
        return (
          <li
            key={d.date}
            className={`wday ${d.status} ${d.checkedIn ? "logged" : ""} ${d.date === today ? "today" : ""}`}
            title={dayTitle(d)}
          >
            <span className="wday-dot">{DAY_NAMES[i].charAt(0)}</span>
            <span className={`wday-pts ${d.points < 0 ? "neg" : d.points > 0 ? "pos" : ""}`}>
              {shown ? formatPoints(d.points) : "–"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function dayTitle(d: DaySummary): string {
  switch (d.status) {
    case "unlogged":
      return `${d.date}: not logged`;
    case "future":
      return d.date;
    case "before-start":
      return `${d.date}: before you started`;
    case "open":
      return `${d.date}: still open`;
    default:
      return `${d.date}: ${formatPoints(d.points)}`;
  }
}

/** Your leagues: the one on Home's score panel is marked Current; Select switches the panel to another. */
function Leagues({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function select(id: string) {
    setSwitching(id);
    setError(null);
    try {
      setMe(await api.setCurrentLeague(id));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch leagues");
    } finally {
      setSwitching(null);
    }
  }

  return (
    <section className="card">
      <h2>Your Leagues</h2>
      {me.leagues.length === 0 ? (
        <p className="muted">You're not in a league yet. Start one and send the invite link to your crew.</p>
      ) : (
        <ul className="league-list">
          {me.leagues.map((l) => (
            <li key={l.id}>
              <div className={`league-row ${l.current ? "current" : ""}`}>
                <span className="league-name">{l.name}</span>
                <span className="league-actions">
                  {l.current ? (
                    <span className="current-badge">Current</span>
                  ) : (
                    <button className="btn btn-ghost btn-small select-league" disabled={switching !== null} onClick={() => select(l.id)}>
                      {switching === l.id ? "…" : "Select"}
                    </button>
                  )}
                  <Link href={`/leagues/${l.id}`} className="btn btn-small league-view">
                    View
                  </Link>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
      <button className="link-button add-custom" onClick={() => setCreating(true)}>
        + Create New League
      </button>
      {creating && <CreateLeagueModal onClose={() => setCreating(false)} setMe={setMe} />}
    </section>
  );
}

/** Name a new league; creating it opens its page, where you can invite players. */
function CreateLeagueModal({ onClose, setMe }: { onClose: () => void; setMe: (m: Me) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const { id } = await api.createLeague(name.trim());
      // The new league is now your current one.
      setMe(await api.me());
      navigate(`/leagues/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create league");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} onCancel={onClose}>
      <form className="modal-body" onSubmit={create}>
        <h2>Create New League</h2>
        <p className="muted small">You'll be its commissioner. Share the invite link from the league page.</p>
        <label className="field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn" disabled={saving || !name.trim()}>
            {saving ? "Creating…" : "Create league"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

const COLLAPSED_KEY = "quittah.collapsedSections";

/** Which activity sections on Home are folded away, remembered on this device. */
function useCollapsedSections(): [ReadonlySet<string>, (key: string) => void] {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === "string") : []);
    } catch {
      return new Set();
    }
  });
  function toggle(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        // Private browsing can refuse storage; the toggle still works for this visit.
      }
      return next;
    });
  }
  return [collapsed, toggle];
}

/** A section heading with a chevron that shows or hides the section's activities. */
function GroupLabel({ id, label, open, onToggle }: { id: string; label: string; open: boolean; onToggle: () => void }) {
  return (
    <h3 className="group-label">
      <button type="button" className="group-toggle" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        {label}
        <svg className={`chevron ${open ? "open" : ""}`} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
    </h3>
  );
}
