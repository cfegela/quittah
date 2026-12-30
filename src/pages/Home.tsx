import { useState, type FormEvent } from "react";
import { ACTIVITIES, ACTIVITY_GROUPS, WEEKLY_START_POINTS, pointsFor, type ActivityType } from "../../shared/rules";
import { addDays, type DaySummary } from "../../shared/week";
import { api, type Me } from "../api";
import { formatPoints } from "../App";
import { Link, navigate } from "../router";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Home({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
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
      <section className="card score-card">
        <div className="score-label">This week</div>
        <div className={`score-big ${me.week.total < 0 ? "neg" : ""}`}>{me.week.total.toLocaleString()}</div>
        <div className="score-sub">
          Started at {WEEKLY_START_POINTS} · {formatRange(me.week.start, me.week.end)}
          {me.lastWeek !== null && <> · Last week: <strong>{me.lastWeek.toLocaleString()}</strong></>}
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
          <div className="seg" role="tablist">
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

        {ACTIVITY_GROUPS.map((g) => (
          <section key={g.group} className={`activity-group ${g.group}`} aria-label={g.label}>
            <h3 className="group-label">{g.label}</h3>
            <ul className="activities">
              {ACTIVITIES.filter((a) => a.group === g.group).map((a) => {
                const count = day.counts[a.type] ?? 0;
                const atMax = a.dailyMax !== null && count >= a.dailyMax;
                const next = pointsFor(a.type, count + 1) - pointsFor(a.type, count);
                return (
                  <li key={a.type} className="activity">
                    <span className="activity-emoji" aria-hidden="true">{a.emoji}</span>
                    <div className="activity-text">
                      <div className="activity-label">{a.label}</div>
                      <div className="activity-rule">{a.rule}</div>
                    </div>
                    <div className="counter">
                      <button
                        className="round"
                        aria-label={`Remove one ${a.unit}`}
                        disabled={busy || count === 0}
                        onClick={() => run(() => api.removeEntry(date, a.type as ActivityType))}
                      >
                        −
                      </button>
                      <span className="count" aria-label={`${count} logged`}>
                        {count}
                        {a.dailyMax !== null && <small>/{a.dailyMax}</small>}
                      </span>
                      <button
                        className={`round add ${next < 0 ? "costs" : "earns"}`}
                        aria-label={`Log one ${a.unit} (${formatPoints(next)})`}
                        title={atMax ? "Daily limit reached" : `${formatPoints(next)} points`}
                        disabled={busy || atMax}
                        onClick={() => run(() => api.addEntry(date, a.type as ActivityType))}
                      >
                        +
                      </button>
                    </div>
                  </li>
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
          <p className="hint">
            You can log today or yesterday. Each day stays open until midnight the next day.
          </p>
        </div>
      </section>

      <Leagues me={me} />
    </div>
  );
}

function WeekStrip({ days, today }: { days: DaySummary[]; today: string }) {
  return (
    <ol className="week-strip">
      {days.map((d, i) => {
        return (
          <li key={d.date} className={`wday ${d.status} ${d.date === today ? "today" : ""}`} title={dayTitle(d)}>
            <span className="wday-name">{DAY_NAMES[i]}</span>
            <span className="wday-pts">
              {d.status === "future" || d.status === "before-start" || d.status === "unlogged" ? "·" : formatPoints(d.points)}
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

function formatRange(start: string, end: string): string {
  const fmt = (s: string) =>
    new Date(`${s}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  return `${fmt(start)} – ${fmt(end)}`;
}

function Leagues({ me }: { me: Me }) {
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const { id } = await api.createLeague(name.trim());
      navigate(`/leagues/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create league");
      setCreating(false);
    }
  }

  return (
    <section className="card">
      <h2>Your leagues</h2>
      {me.leagues.length === 0 ? (
        <p className="muted">You're not in a league yet. Start one and send the invite link to your crew.</p>
      ) : (
        <ul className="league-list">
          {me.leagues.map((l) => (
            <li key={l.id}>
              <Link href={`/leagues/${l.id}`} className="league-row">
                <span className="league-name">🏆 {l.name}</span>
                <span className="league-meta">
                  <span className="league-score">{l.score.toLocaleString()}</span>
                  <span className="muted">{l.memberCount} {l.memberCount === 1 ? "player" : "players"} →</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={create}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New league name"
          maxLength={60}
          aria-label="New league name"
        />
        <button className="btn" disabled={creating || !name.trim()}>Create</button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
