import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, type Me, type Message } from "../api";
import { useLiveUpdates } from "../live";
import { PencilIcon, TrashIcon } from "../icons";
import { Link } from "../router";

const MAX = 500;
/** Posts per page (the server's page size). */
const PAGE = 50;

/** "just now", "5m ago", "3h ago", or a date and time for older posts. */
function when(ms: number, now = Date.now()): string {
  const mins = Math.floor((now - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h ago`;
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Each league's message board: a flat, text-only feed, newest first, visible only to its members. */
export function MessagesPage({ me, onRead }: { me: Me; onRead: () => Promise<void> }) {
  const [leagueId, setLeagueId] = useState<string | null>(
    () => (me.leagues.find((l) => l.current) ?? me.leagues[0])?.id ?? null,
  );
  const league = me.leagues.find((l) => l.id === leagueId) ?? null;

  if (!league) {
    return (
      <div className="stack">
        <Link href="/" className="back">« Home</Link>
        <section className="card">
          <h2>Messages</h2>
          <p className="muted">Join or create a league to use its message board.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="stack">
      <Link href="/" className="back">« Home</Link>
      {me.leagues.length > 1 && (
        <div className="board-tabs" role="tablist" aria-label="League boards">
          {me.leagues.map((l) => (
            <button
              key={l.id}
              role="tab"
              aria-selected={l.id === league.id}
              className={`board-tab ${l.id === league.id ? "on" : ""}`}
              onClick={() => setLeagueId(l.id)}
            >
              {l.name}
              {l.unreadMessages > 0 && l.id !== league.id && <span className="board-unread">{l.unreadMessages}</span>}
            </button>
          ))}
        </div>
      )}
      {/* Keyed by league, so switching boards starts fresh. */}
      <Board key={league.id} league={league} onRead={onRead} />
    </div>
  );
}

function Board({ league, onRead }: { league: Me["leagues"][number]; onRead: () => Promise<void> }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [more, setMore] = useState(false);
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  // After the next render: jump to the newest post, or keep the view steady when older posts are added above.
  const afterRender = useRef<{ kind: "bottom" } | { kind: "keep"; height: number } | null>({ kind: "bottom" });

  /** Whether the reader is at (or near) the newest post, so live posts should keep them there. */
  const nearBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;

  // The oldest post on screen, so a reload brings back everything from it on (older ones included), not just the
  // latest page. Once you've loaded older posts, it's past the first page.
  const oldestShown = useRef<string | undefined>(undefined);
  const oldest = messages && messages.length > PAGE ? messages[messages.length - 1] : undefined;
  oldestShown.current = oldest ? `${oldest.createdAt}:${oldest.id}` : undefined;

  const load = useCallback(async (toBottom = false) => {
    try {
      const follow = toBottom || nearBottom();
      const from = oldestShown.current;
      const res = await api.messages(league.id, { from });
      if (follow) afterRender.current = { kind: "bottom" };
      setMessages(res.messages);
      // A reload from the oldest post shown says nothing about older ones, so keep what we knew.
      if (!from) setMore(res.more);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load messages");
    }
  }, [league.id]);

  useLayoutEffect(() => {
    const next = afterRender.current;
    if (!next || messages === null) return;
    afterRender.current = null;
    if (next.kind === "bottom") bottom.current?.scrollIntoView({ block: "end" });
    else window.scrollBy(0, document.documentElement.scrollHeight - next.height);
  }, [messages]);

  useEffect(() => {
    void load(true).then(() => {
      // Reading the board marks it read; refresh the unread badges.
      if (league.unreadMessages > 0) void onRead();
    });
  }, [load]);

  // New posts, edits, and deletions arrive live, over the league's connection.
  useLiveUpdates(league.id, load, setLive, "messages");

  async function post(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setPosting(true);
    setError(null);
    try {
      await api.postMessage(league.id, body);
      setDraft("");
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post");
    } finally {
      setPosting(false);
    }
  }

  async function loadOlder() {
    if (!messages?.length) return;
    const oldest = messages[messages.length - 1];
    const res = await api.messages(league.id, { before: `${oldest.createdAt}:${oldest.id}` });
    // Older posts go above; keep what you were reading in place.
    afterRender.current = { kind: "keep", height: document.documentElement.scrollHeight };
    setMessages([...messages, ...res.messages]);
    setMore(res.more);
  }

  return (
    <section className="card board">
      <div className="league-head">
        <h2>{league.name}</h2>
        <span className={`live ${live ? "on" : ""}`} title={live ? "Updating live" : "Reconnecting…"}>
          <span className="dot" /> {live ? "Live" : "Offline"}
        </span>
      </div>

      {more && (
        <button className="link-button board-older" onClick={loadOlder}>
          Show older messages
        </button>
      )}

      {messages === null ? (
        <div className="spinner board-spinner" />
      ) : messages.length === 0 ? null : (
        // Oldest first, newest at the bottom, like a messaging app (the server sends newest first).
        <ul className="message-list">
          {[...messages].reverse().map((m) => (
            <MessageItem key={m.id} leagueId={league.id} message={m} onChanged={() => load()} />
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}

      {/* The compose box stays at the bottom of the screen while you scroll. */}
      <form className="composer composer-dock" onSubmit={post}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter posts on a keyboard; Shift+Enter adds a line. On phones, the Post button posts.
            // Not while an input method is composing (Japanese, Chinese, Korean): there Enter confirms a character.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(hover: hover)").matches) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={MAX}
          rows={2}
          placeholder={`Message ${league.name}…`}
          aria-label={`Message ${league.name}`}
        />
        <div className="composer-side">
          <button className="btn btn-small" disabled={posting || !draft.trim()}>{posting ? "…" : "Post"}</button>
          {draft.length > MAX - 100 && (
            <span className={`small ${draft.length > MAX - 20 ? "warn" : "muted"}`}>{MAX - draft.length}</span>
          )}
        </div>
      </form>
      <div ref={bottom} />
    </section>
  );
}

function MessageItem({ leagueId, message: m, onChanged }: { leagueId: string; message: Message; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A commissioner removing someone else's post (your own are deleted from the edit modal).
  async function remove() {
    if (!confirm(`Delete ${m.name}'s message?`)) return;
    setBusy(true);
    try {
      await api.deleteMessage(leagueId, m.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete");
      setBusy(false);
    }
  }

  return (
    <li className={`message ${m.mine ? "mine" : ""}`}>
      <div className="message-meta">
        <span className="message-name">{m.name}</span>
        <span className="message-side">
          <span className="muted small">
            {when(m.createdAt)}
            {m.editedAt && " · edited"}
          </span>
          {/* Every post keeps this slot, filled or not, so timestamps line up for everyone. */}
          <span className="icon-slot">
            {m.mine ? (
              <button className="icon-button" onClick={() => setEditing(true)} aria-label="Edit message" title="Edit">
                <PencilIcon />
              </button>
            ) : (
              m.canDelete && (
                <button
                  className="icon-button danger-icon"
                  disabled={busy}
                  onClick={remove}
                  aria-label={`Delete ${m.name}'s message`}
                  title="Delete"
                >
                  <TrashIcon />
                </button>
              )
            )}
          </span>
        </span>
      </div>
      <p className="message-body">{m.body}</p>
      {error && <p className="error">{error}</p>}
      {editing && <EditMessageModal leagueId={leagueId} message={m} onChanged={onChanged} onClose={() => setEditing(false)} />}
    </li>
  );
}

/** Edit or delete your own post. */
function EditMessageModal({
  leagueId,
  message: m,
  onChanged,
  onClose,
}: {
  leagueId: string;
  message: Message;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(m.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      dialog.current?.close();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    if (body === m.body) return dialog.current?.close();
    void act(() => api.editMessage(leagueId, m.id, body));
  }

  function remove() {
    if (!confirm("Delete your message?")) return;
    void act(() => api.deleteMessage(leagueId, m.id));
  }

  return (
    <dialog ref={dialog} className="modal" onClose={onClose} onCancel={onClose}>
      <form className="modal-body" onSubmit={save}>
        <h2>Edit Message</h2>
        <label className="field">
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX} rows={5} autoFocus aria-label="Message" />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost danger" disabled={busy} onClick={remove}>
            Delete
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn" disabled={busy || !text.trim()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
