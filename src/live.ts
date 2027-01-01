import { useEffect, useRef } from "react";

/** Opens the league's WebSocket and calls `onChange` whenever something in it changes (scores, or the message board). */
export function useLiveUpdates(id: string, onChange: () => void, setLive: (v: boolean) => void) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;
    let closed = false;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/api/leagues/${encodeURIComponent(id)}/ws`);
      ws.onopen = () => {
        if (attempts > 0) onChangeRef.current(); // Catch up on anything missed while disconnected.
        attempts = 0;
        setLive(true);
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
      };
      ws.onmessage = (e) => {
        if (e.data !== "pong") onChangeRef.current();
      };
      ws.onclose = () => {
        setLive(false);
        clearInterval(ping);
        if (closed) return;
        attempts++;
        retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempts, 5)));
      };
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(ping);
      ws?.close();
    };
  }, [id, setLive]);
}
