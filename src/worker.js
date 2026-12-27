import { DurableObject } from "cloudflare:workers";
const MAX = 8;

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== "/ws") return new Response("Not found", { status: 404 });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const room = (url.searchParams.get("room") || "").toUpperCase();
    if (!/^[A-Z0-9]{3,8}$/.test(room)) return new Response("Bad room code", { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(req);
  }
};

// One Room per code. It only passes messages between riders.
export class Room extends DurableObject {
  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    const others = this.ctx.getWebSockets();
    this.ctx.acceptWebSocket(server);
    if (others.length >= MAX) { server.close(4000, "Room full"); }
    else {
      const id = crypto.randomUUID().slice(0, 8);
      server.serializeAttachment({ id });
      server.send(JSON.stringify({ t: "hi", peers: others.map(w => w.deserializeAttachment()?.id).filter(Boolean) }));
      this.send(server, { t: "join", id });
    }
    return new Response(null, { status: 101, webSocket: client });
  }
  send(from, msg) {
    const text = JSON.stringify(msg);
    for (const w of this.ctx.getWebSockets()) {
      if (w !== from && w.deserializeAttachment()) { try { w.send(text); } catch {} }
    }
  }
  webSocketMessage(ws, data) {
    const a = ws.deserializeAttachment();
    if (!a || typeof data !== "string" || data.length > 2000) return;
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m && (m.t === "s" || m.t === "c")) this.send(ws, { ...m, id: a.id });
  }
  webSocketClose(ws) { this.leave(ws); }
  webSocketError(ws) { this.leave(ws); }
  leave(ws) {
    const a = ws.deserializeAttachment();
    if (a) this.send(ws, { t: "leave", id: a.id });
    try { ws.close(1000); } catch {}
  }
}
