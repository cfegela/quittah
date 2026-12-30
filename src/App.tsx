import { useCallback, useEffect, useState } from "react";
import { api, ApiError, signInUrl, type Me } from "./api";
import { Link, navigate, usePath } from "./router";
import { Home } from "./pages/Home";
import { LeaguePage } from "./pages/League";
import { JoinPage } from "./pages/Join";
import { SettingsPage } from "./pages/Settings";
import { LegalFooter, PrivacyPage, TermsPage } from "./pages/Legal";

type State = { status: "loading" } | { status: "signed-out" } | { status: "error"; message: string } | { status: "ready"; me: Me };

export function App() {
  const path = usePath();
  const [state, setState] = useState<State>({ status: "loading" });

  const load = useCallback(async () => {
    try {
      let me = await api.me();
      if (!me.user.timezone) {
        me = await api.setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
      }
      setState({ status: "ready", me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setState({ status: "signed-out" });
      else setState({ status: "error", message: e instanceof Error ? e.message : "Could not load" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Refresh when the tab comes back (scores and deadlines move with the clock).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && state.status === "ready") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load, state.status]);

  // Legal pages are public: they render the same whether or not you're signed in.
  if (path === "/privacy") return <PrivacyPage />;
  if (path === "/terms") return <TermsPage />;

  if (state.status === "loading") return <div className="center-screen"><div className="spinner" /></div>;
  if (state.status === "signed-out") return <Landing redirect={path} />;
  if (state.status === "error") {
    return (
      <div className="center-screen">
        <p>{state.message}</p>
        <button className="btn" onClick={() => void load()}>Try again</button>
      </div>
    );
  }

  const { me } = state;
  const setMe = (next: Me) => setState({ status: "ready", me: next });

  let page;
  const leagueMatch = path.match(/^\/leagues\/([^/]+)$/);
  const joinMatch = path.match(/^\/join\/([^/]+)$/);
  if (leagueMatch) page = <LeaguePage id={decodeURIComponent(leagueMatch[1])} me={me} onLeft={load} />;
  else if (joinMatch) page = <JoinPage code={decodeURIComponent(joinMatch[1])} onJoined={load} />;
  else if (path === "/settings") page = <SettingsPage me={me} setMe={setMe} />;
  else page = <Home me={me} setMe={setMe} />;

  return (
    <div className="app">
      <header className="topbar">
        <Link href="/" className="brand">
          Quittah
        </Link>
        <nav className="topnav">
          <Link href="/settings" className="avatar-link" aria-label="Settings">
            <Avatar name={me.user.name} picture={me.user.picture} size={34} />
          </Link>
        </nav>
      </header>
      <main>{page}</main>
      <LegalFooter />
    </div>
  );
}

function Landing({ redirect }: { redirect: string }) {
  const joining = redirect.startsWith("/join/");
  return (
    <div className="landing">
      <div className="landing-inner">
        <div className="landing-top">
          <span className="landing-word">Quittah</span>
          <span className="landing-tag">Level up your life</span>
        </div>
        <img className="landing-phoenix" src="/phoenix.png" alt="Quittah phoenix" width={640} height={640} />
        <h1 className="landing-title">
          Rise every <span>Monday.</span>
        </h1>
        <p className="landing-pitch">
          A harm reduction game you play with friends. Everyone gets 500 points every Monday. Make good choices, keep
          your points, and climb your league's leaderboard.
        </p>
        <a className="btn btn-google" href={signInUrl(redirect)}>
          <GoogleMark />
          {joining ? "Sign in with Google to join" : "Sign in with Google"}
        </a>
        <p className="landing-note">Totals only. Nobody sees what you log.</p>
        <LegalFooter links={false} />
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function Avatar({ name, picture, size = 36 }: { name: string; picture: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (picture && !broken) {
    return (
      <img
        className="avatar"
        src={picture}
        alt=""
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className="avatar avatar-initial" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

export function formatPoints(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}

export { navigate };
