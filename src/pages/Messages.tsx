import { Link } from "../router";

/** The league message board. Placeholder until it's built. */
export function MessagesPage() {
  return (
    <div className="stack">
      <Link href="/" className="back">« Home</Link>
      <section className="card">
        <h2>Messages</h2>
        <p className="muted">The message board is coming soon.</p>
      </section>
    </div>
  );
}
