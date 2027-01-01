import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { navigate, usePath } from "./router";

/**
 * The menu in the top right: a round button in the brand gradient that opens Messages, Settings, and Sign Out.
 * A dot on the button and a count beside Messages show unread posts. Closes on a choice, a tap outside, or Escape.
 */
export function MainMenu({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Close on any page change, including the browser's Back button.
  const path = usePath();
  useEffect(() => setOpen(false), [path]);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function go(path: string) {
    setOpen(false);
    navigate(path);
  }

  async function signOut() {
    setOpen(false);
    await api.logout();
    window.location.href = "/";
  }

  return (
    <div className="main-menu" ref={root}>
      <button
        ref={button}
        className="menu-button"
        aria-label={unread > 0 ? `Menu, ${unread} unread ${unread === 1 ? "message" : "messages"}` : "Menu"}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 7h14M5 12h14M5 17h14" />
        </svg>
        {unread > 0 && <span className="menu-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div className="menu-panel" role="menu">
          <button role="menuitem" onClick={() => go("/messages")}>
            Messages
            {unread > 0 && <span className="menu-count">{unread > 99 ? "99+" : unread}</span>}
          </button>
          <button role="menuitem" onClick={() => go("/settings")}>Settings</button>
          <button role="menuitem" className="menu-signout" onClick={signOut}>Sign Out</button>
        </div>
      )}
    </div>
  );
}
