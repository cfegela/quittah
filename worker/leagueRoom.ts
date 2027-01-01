import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

/**
 * One instance per league. Holds the open WebSockets (hibernatable) for its leaderboard and message board,
 * and tells clients what changed: "scores" (refetch the leaderboard) or "messages" (refetch the board).
 */
export class LeagueRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async notify(kind: "scores" | "messages" = "scores"): Promise<void> {
    const msg = JSON.stringify({ type: kind });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        // Socket already closing; ignore.
      }
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") ws.send("pong");
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }
}
