import { useMemo, useState, type FormEvent } from "react";
import { ACTIVITIES } from "../../shared/rules";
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
      <Link href="/" className="back">« Home</Link>
      <ProfileCard me={me} setMe={setMe} />
      <button className="btn btn-ghost" onClick={signOut}>Sign Out</button>

      <section className="card">
        <h2>Timezone</h2>
        <p className="muted small">Your days and weeks start at midnight in this timezone. You can change it once a week.</p>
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
        <h2>Reminder Emails</h2>
        <label className="toggle-row">
          <span>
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

      <WeeklySummaryCard me={me} setMe={setMe} />

      <section className="card">
        <h2>How Scoring Works</h2>
        <ul className="rules">
          {ACTIVITIES.map((a) => (
            <li key={a.type} className={`rule-item ${a.group}`}><ActivityIcon type={a.type} /> <strong>{a.label}</strong><span className="rule-points">{a.rule}</span><span className="rule-about">{a.about}</span></li>
          ))}
          <li className="rule-item extra"><ExtraIcon name="once" /> Do not double dip activities.</li>
          <li className="rule-item extra"><ExtraIcon name="honor" /> It's all on the honor system.</li>
        </ul>
      </section>

      <section className="card danger-zone">
        <h2>Delete My Account</h2>
        <p className="muted small">
          Permanently removes your profile, everything you've logged, and your league memberships. Leagues you created
          pass to another member. This can't be undone.
        </p>
        <button className="btn btn-ghost danger" onClick={deleteAccount}>Delete My Account</button>
      </section>
    </div>
  );
}

/** Avatar, display name (editable) and email. */
/** The Monday recap email: on/off, and a button to get last week's now. */
function WeeklySummaryCard({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function sendNow() {
    setSending(true);
    setStatus(null);
    try {
      const res = await api.sendWeeklySummary();
      setStatus({ ok: true, text: `Sent to ${res.sentTo}.${res.usedAi ? "" : " (The AI was unavailable, so it's a plain recap.)"}` });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : "Could not send the summary" });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card">
      <h2>Weekly Summary</h2>
      <label className="toggle-row">
        <span>
          <span className="muted small">
            Monday at 10am, an AI-written recap of your last week: your points, trends, and one idea for the week ahead.
          </span>
        </span>
        <input
          type="checkbox"
          className="switch"
          checked={me.user.weeklySummaryEnabled}
          disabled={saving}
          onChange={async (e) => {
            setSaving(true);
            try {
              setMe(await api.setWeeklySummary(e.target.checked));
            } finally {
              setSaving(false);
            }
          }}
        />
      </label>
      <button className="link-button add-custom" disabled={sending} onClick={sendNow}>
        {sending ? "Writing your summary…" : "Send me last week’s summary now"}
      </button>
      {status && <p className={status.ok ? "small" : "error"}>{status.text}</p>}
    </section>
  );
}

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
