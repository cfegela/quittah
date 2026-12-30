import { useMemo, useState } from "react";
import { ACTIVITIES, LOG_DEADLINE_HOUR, MISSED_DAY_PENALTY, WEEKLY_START_POINTS } from "../../shared/rules";
import { api, type Me } from "../api";
import { Avatar } from "../App";
import { Link } from "../router";

export function SettingsPage({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    return Array.from(new Set([me.user.timezone ?? browserTz, browserTz, ...all]));
  }, [me.user.timezone, browserTz]);
  const [tz, setTz] = useState(me.user.timezone ?? browserTz);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      setMe(await api.setTimezone(tz));
      setMsg("Saved.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await api.logout();
    window.location.href = "/";
  }

  return (
    <div className="stack">
      <Link href="/" className="back">← Home</Link>
      <section className="card profile">
        <Avatar name={me.user.name} picture={me.user.picture} size={56} />
        <div>
          <div className="profile-name">{me.user.name}</div>
          <div className="muted small">{me.user.email}</div>
        </div>
      </section>

      <section className="card">
        <h2>Timezone</h2>
        <p className="muted small">Your days and weeks start at midnight in this timezone.</p>
        <div className="inline-form">
          <select value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Timezone">
            {zones.map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, " ")}{z === browserTz ? " (this device)" : ""}</option>
            ))}
          </select>
          <button className="btn" onClick={save} disabled={saving || tz === me.user.timezone}>Save</button>
        </div>
        {msg && <p className="small">{msg}</p>}
      </section>

      <section className="card">
        <h2>How scoring works</h2>
        <ul className="rules">
          <li>Every week starts Monday at 12:00am with <strong>{WEEKLY_START_POINTS}</strong> points and ends Sunday at midnight.</li>
          {ACTIVITIES.map((a) => (
            <li key={a.type}>{a.emoji} <strong>{a.label}:</strong> {a.rule}</li>
          ))}
          <li>⏰ Log each day, or tap “nothing to log”, by {LOG_DEADLINE_HOUR === 12 ? "noon" : `${LOG_DEADLINE_HOUR}:00`} the next day. Days left blank cost <strong>{MISSED_DAY_PENALTY}</strong> points.</li>
          <li>🤝 It's all on the honor system.</li>
        </ul>
      </section>

      <button className="btn btn-ghost" onClick={signOut}>Sign out</button>
    </div>
  );
}
