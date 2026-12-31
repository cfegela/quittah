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

export function Home({ me, setMe, league }: { me: Me; setMe: (m: Me) => void; league: Me["leagues"][number] | null }) {
  const yesterday = addDays(me.today, -1);
  // Reminder emails link to /?day=yesterday.
  const [selected, setSelected] = useState<"today" | "yesterday">(() =>
    new URLSearchParams(window.location.search).get("day") === "yesterday" ? "yesterday" : "today",
  );
  const date = selected === "yesterday" && me.yesterdayOpen ? yesterday : me.today;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Yesterday may belong to last week (on Mondays), so the server sends it separately.
  const day: DaySummary = date === yesterday ? me.yesterday : me.week.days.find((d) => d.date === date)!;
  const yesterdayPending = me.yesterdayOpen && !me.yesterday.checkedIn;
  const loggedDays = me.week.days.filter((d) => d.checkedIn).length;
  // Only activities one of your leagues counts, plus any already logged on this day so they can be undone.
  const inPlay = new Set(me.activities);
  const shown = ACTIVITIES.filter((a) => inPlay.has(a.type) || (day.counts[a.type] ?? 0) > 0);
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
    <div className="stack">
      <section className="score-hero" aria-label="Your score">
        <div className="score-top">
          <WeekRing logged={loggedDays} />
          <div className="score-text">
            {league ? (
              <>
                <div className="score-label">
                  <span className="score-league">{league.name}</span> · Season {league.season.number}
                </div>
                <div className={`score-big ${league.score < 0 ? "neg" : ""}`}>{league.score.toLocaleString()}</div>
              </>
            ) : (
              <>
                <div className="score-label">This week</div>
                <div className={`score-big ${me.week.total < 0 ? "neg" : ""}`}>{me.week.total.toLocaleString()}</div>
              </>
            )}
            <div className="score-days">
              {loggedDays} of 7 days logged
            </div>
          </div>
        </div>
        <WeekStrip days={me.week.days} today={me.today} />
      </section>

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
          <div className={`day-points ${day.points < 0 ? "neg" : day.points > 0 ? "pos" : ""}`}>
            {formatPoints(day.points)} pts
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
          .map((l) => ({
            ...l,
            // Custom activities the league counts, plus any already logged on this day so they can be undone
            // (even ones the league has since turned off or deleted).
            customActivities: [
              ...l.customActivities.filter((a) => !l.customOff.includes(a.type) || (day.counts[a.type] ?? 0) > 0),
              ...l.customDeleted.filter((a) => (day.counts[a.type] ?? 0) > 0),
            ],
          }))
          .filter((l) => l.customActivities.length > 0)
          .map((l) => (
            <section key={l.id} className="activity-group custom" aria-label={`${l.name} activities`}>
              <GroupLabel
                id={`league-${l.id}`}
                label={`${l.name} Only`}
                open={!collapsed.has(`league:${l.id}`)}
                onToggle={() => toggleSection(`league:${l.id}`)}
              />
              <ul className="activities" id={`league-${l.id}`} hidden={collapsed.has(`league:${l.id}`)}>
                {l.customActivities.map((a) => {
                  const count = day.counts[a.type] ?? 0;
                  const deleted = l.customDeleted.some((d) => d.id === a.id);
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
                      addDisabledReason={deleted ? "This activity was deleted" : undefined}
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

      <Leagues me={me} />
    </div>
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
  /** Set when more can't be logged for a reason other than the daily limit, e.g. the activity was deleted. */
  addDisabledReason?: string;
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
          title={props.addDisabledReason ?? (atMax ? "Daily limit reached" : `${formatPoints(next)} points`)}
          disabled={busy || atMax || props.addDisabledReason !== undefined}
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

function Leagues({ me }: { me: Me }) {
  const [creating, setCreating] = useState(false);

  return (
    <section className="card">
      <h2>Your Leagues</h2>
      {me.leagues.length === 0 ? (
        <p className="muted">You're not in a league yet. Start one and send the invite link to your crew.</p>
      ) : (
        <ul className="league-list">
          {me.leagues.map((l) => (
            <li key={l.id}>
              <div className="league-row">
                <span className="league-name">{l.name}</span>
                <Link href={`/leagues/${l.id}`} className="btn btn-small league-view">
                  View
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button className="link-button add-custom" onClick={() => setCreating(true)}>
        + Create New League
      </button>
      {creating && <CreateLeagueModal onClose={() => setCreating(false)} />}
    </section>
  );
}

/** Name a new league; creating it opens its page, where you can invite players. */
function CreateLeagueModal({ onClose }: { onClose: () => void }) {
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
