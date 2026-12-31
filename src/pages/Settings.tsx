import { useMemo, useState, type FormEvent } from "react";
import { ACTIVITIES, WEEKLY_START_POINTS } from "../../shared/rules";
import { ActivityIcon, ExtraIcon } from "../ActivityIcon";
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

  async function deleteAccount() {
    const ok = confirm(
      "Delete your Quittah account? This permanently removes your profile, every entry you've logged, and your league memberships. It can't be undone.",
    );
    if (!ok) return;
    try {
      await api.deleteAccount();
      window.location.href = "/";
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not delete your account");
    }
  }

  async function signOut() {
    await api.logout();
    window.location.href = "/";
  }

  return (
    <div className="stack">
      <Link href="/" className="back">← Home</Link>
      <ProfileCard me={me} setMe={setMe} />
      <button className="btn btn-ghost" onClick={signOut}>Sign out</button>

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
        <h2>Reminder emails</h2>
        <label className="toggle-row">
          <span>
            <strong>Remind me to log</strong>
            <span className="muted small">
              An email at 8:30pm if you haven’t logged today, and at 9am if yesterday still isn’t logged.
              Sent to {me.user.email}.
            </span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={me.user.remindersEnabled}
            disabled={saving}
            onChange={async (e) => {
              setSaving(true);
              try {
                setMe(await api.setReminders(e.target.checked));
              } finally {
                setSaving(false);
              }
            }}
          />
        </label>
      </section>

      <section className="card">
        <h2>How scoring works</h2>
        <ul className="rules">
          <li>Your score is a running total. Every Monday at 12:00am you get <strong>{WEEKLY_START_POINTS}</strong> more points.</li>
          {ACTIVITIES.map((a) => (
            <li key={a.type} className={`rule-item ${a.group}`}><ActivityIcon type={a.type} /> <strong>{a.label}:</strong> {a.rule}</li>
          ))}
          <li className="rule-item extra"><ExtraIcon name="clock" /> You can log today or yesterday: each day stays open until midnight the next day.</li>
          <li className="rule-item extra"><ExtraIcon name="once" /> Do not double dip activities.</li>
          <li className="rule-item extra"><ExtraIcon name="honor" /> It's all on the honor system.</li>
        </ul>
      </section>

      <section className="card danger-zone">
        <h2>Delete my account</h2>
        <p className="muted small">
          Permanently removes your profile, everything you've logged, and your league memberships. Leagues you created
          pass to another member. This can't be undone.
        </p>
        <button className="btn btn-ghost danger" onClick={deleteAccount}>Delete my account</button>
      </section>
    </div>
  );
}

/** Avatar, display name (editable) and email. */
function ProfileCard({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.user.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveName(value: string | null) {
    setSaving(true);
    setError(null);
    try {
      const next = await api.setDisplayName(value);
      setMe(next);
      setName(next.user.name);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your name");
    } finally {
      setSaving(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === me.user.name) {
      setEditing(false);
      setName(me.user.name);
      return;
    }
    void saveName(trimmed === me.user.googleName ? null : trimmed);
  }

  return (
    <section className="card">
      <div className="profile">
        <Avatar name={me.user.name} size={56} />
        <div className="profile-main">
          {editing ? (
            <form className="name-form" onSubmit={submit}>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                autoFocus
                aria-label="Display name"
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setEditing(false);
                    setName(me.user.name);
                  }
                }}
              />
              <button className="btn btn-small" disabled={saving}>Save</button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  setEditing(false);
                  setName(me.user.name);
                }}
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="profile-name-row">
              <span className="profile-name">{me.user.name}</span>
              <button className="link-button" onClick={() => setEditing(true)}>Edit name</button>
            </div>
          )}
          <div className="muted small">{me.user.email}</div>
        </div>
      </div>
      <p className="muted small profile-hint">
        This is the name other players see on leaderboards.
        {me.user.hasCustomName && (
          <>
            {" "}
            <button className="link-button" disabled={saving} onClick={() => saveName(null)}>
              Use my Google name ({me.user.googleName})
            </button>
          </>
        )}
      </p>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
