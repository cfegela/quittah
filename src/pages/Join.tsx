import { useEffect, useState } from "react";
import { api, type InviteView } from "../api";
import { Link, navigate } from "../router";

export function JoinPage({ code, onJoined }: { code: string; onJoined: () => Promise<void> }) {
  const [invite, setInvite] = useState<InviteView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    api.invite(code).then(setInvite, (e) => setError(e instanceof Error ? e.message : "Invalid invite"));
  }, [code]);

  async function join() {
    setJoining(true);
    try {
      const { id } = await api.joinInvite(code);
      await onJoined();
      navigate(`/leagues/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not join");
      setJoining(false);
    }
  }

  if (error) {
    return (
      <div className="card join-card">
        <p>{error}</p>
        <Link href="/" className="btn">Go home</Link>
      </div>
    );
  }
  if (!invite) return <div className="center-screen"><div className="spinner" /></div>;

  return (
    <div className="card join-card">
      <img className="join-phoenix" src="/phoenix-360.png" alt="" width={360} height={360} />
      <p className="muted">You've been invited to</p>
      <h1>{invite.league.name}</h1>
      <p className="muted">
        {invite.league.memberCount} {invite.league.memberCount === 1 ? "player" : "players"}
      </p>
      {invite.isMember ? (
        <Link href={`/leagues/${invite.league.id}`} className="btn">You're already in. View leaderboard</Link>
      ) : (
        <>
          <button className="btn btn-big" onClick={join} disabled={joining}>
            {joining ? "Joining…" : "Join league"}
          </button>
          <p className="hint">Your weekly score counts in every league you join.</p>
        </>
      )}
    </div>
  );
}
