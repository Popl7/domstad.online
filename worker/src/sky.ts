// The sky over the Dom: other visitors' cameras, shown on the site as pigeons circling the tower.
//
// One Durable Object for the whole site holds every visitor's WebSocket (Hibernation API, so it sleeps
// between messages and costs nothing while nobody moves). It only relays: a visitor sends its camera
// ("cam" = [x, y, z, target x, target z], scene metres) when it moves and every HEARTBEAT_S; the object
// keeps the last one on that socket and passes it on to everyone else. A newcomer gets everyone's
// current camera. No timers, nothing stored: a visitor is a random id that lives as long as its socket.
//
// Messages to the browser (JSON):  {"you": id}  ·  {"all": [[id, ...cam], ...]}  ·  {"cam": [id, ...cam]}
//                                  {"gone": id}
import { DurableObject } from 'cloudflare:workers';

const MAX_SOCKETS = 300;       // more visitors than this: no pigeon for the newcomer (503)
const MAX_MESSAGE = 120;       // chars; a camera is ~40
const MIN_GAP_MS = 800;        // a visitor sending faster than this is ignored in between
const LIMIT = { xz: 15000, yMin: -50, yMax: 9000 };

interface Seat { id: string; cam: number[] | null; at: number }

export class Sky extends DurableObject {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('websocket only', { status: 426 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('the sky is full', { status: 503 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const seat: Seat = { id: crypto.randomUUID().slice(0, 8), cam: null, at: 0 };
    server.serializeAttachment(seat);
    const all = [];
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment() as Seat | null;
      if (ws !== server && s?.cam) all.push([s.id, ...s.cam]);
    }
    server.send(JSON.stringify({ you: seat.id }));
    server.send(JSON.stringify({ all }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    if (typeof msg !== 'string' || msg.length > MAX_MESSAGE) return;
    const seat = ws.deserializeAttachment() as Seat | null;
    const now = Date.now();
    if (!seat || now - seat.at < MIN_GAP_MS) return;
    const cam = parseCam(msg);
    if (!cam) return;
    seat.cam = cam;
    seat.at = now;
    ws.serializeAttachment(seat);
    this.broadcast(JSON.stringify({ cam: [seat.id, ...cam] }), ws);
  }

  async webSocketClose(ws: WebSocket) { this.leave(ws); }
  async webSocketError(ws: WebSocket) { this.leave(ws); }

  private leave(ws: WebSocket) {
    const seat = ws.deserializeAttachment() as Seat | null;
    try { ws.close(1000); } catch { /* already closed */ }
    if (seat?.cam) this.broadcast(JSON.stringify({ gone: seat.id }), ws);
  }

  private broadcast(text: string, except: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(text); } catch { /* closing; its close handler cleans up */ }
    }
  }
}

/** [x, y, z, tx, tz]: five finite numbers inside the scene (rounded to 1 m), or null. */
function parseCam(msg: string): number[] | null {
  let a: unknown;
  try { a = JSON.parse(msg); } catch { return null; }
  if (!Array.isArray(a) || a.length !== 5 || !a.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const [x, y, z, tx, tz] = a as number[];
  const xz = (n: number) => Math.abs(n) <= LIMIT.xz;
  if (!xz(x) || !xz(z) || !xz(tx) || !xz(tz) || y < LIMIT.yMin || y > LIMIT.yMax) return null;
  return [x, y, z, tx, tz].map(Math.round);
}
