// Other visitors' cameras, from the Sky Durable Object (worker/src/sky.ts) over a WebSocket on the
// site's own origin (/api/sky; Vite proxies it to `wrangler dev` locally). Connected only while the tab
// is visible and eco mode is off. Our own camera goes out when it has moved, at most once a second,
// and every HEARTBEAT_S so the others' view of us doesn't go stale.
import { stats } from '../state.svelte';

/** [x, y, z, target x, target z] in scene metres */
export type Cam = [number, number, number, number, number];

const SEND_EVERY_S = 1;
const HEARTBEAT_S = 20;
const MOVED_M = 4;            // smaller camera moves aren't sent
const FORGET_MS = 75_000;     // a visitor not heard from this long (no heartbeat) is dropped
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

export class SkyLink {
  /** other visitors: id -> their last camera and when it came */
  readonly others = new Map<string, { cam: Cam; at: number }>();
  private ws?: WebSocket;
  private me = '';
  private want = false;
  private retryMs = RETRY_MIN_MS;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private sent?: Cam;
  private sentAt = 0;
  private sinceSend = 0;

  /** Connect (true) or disconnect (false); safe to call every frame. */
  setActive(on: boolean) {
    if (on === this.want) return;
    this.want = on;
    if (on) this.open();
    else this.shut();
  }

  /** Called every frame with our camera; sends it when due. */
  update(dt: number, cam: Cam) {
    this.sinceSend += dt;
    if (this.ws?.readyState !== WebSocket.OPEN || this.sinceSend < SEND_EVERY_S) return;
    const moved = !this.sent || Math.hypot(cam[0] - this.sent[0], cam[1] - this.sent[1], cam[2] - this.sent[2]) > MOVED_M
      || Math.hypot(cam[3] - this.sent[3], cam[4] - this.sent[4]) > MOVED_M;
    if (!moved && performance.now() - this.sentAt < HEARTBEAT_S * 1000) return;
    const out = cam.map(Math.round) as Cam;
    this.ws.send(JSON.stringify(out));
    this.sent = out;
    this.sentAt = performance.now();
    this.sinceSend = 0;
    this.expire();
  }

  private open() {
    clearTimeout(this.retryTimer);
    if (this.ws) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/sky`);
    this.ws = ws;
    ws.onopen = () => { this.retryMs = RETRY_MIN_MS; this.sent = undefined; };
    ws.onmessage = (e) => this.receive(e.data);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      this.clear();
      if (!this.want) return;
      this.retryTimer = setTimeout(() => this.open(), this.retryMs);
      this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
    };
  }

  private shut() {
    clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = undefined;
    ws?.close(1000);
    this.clear();
  }

  private receive(data: unknown) {
    if (typeof data !== 'string') return;
    let m: { you?: string; all?: unknown[][]; cam?: unknown[]; gone?: string };
    try { m = JSON.parse(data); } catch { return; }
    const now = performance.now();
    if (m.you) this.me = m.you;
    if (m.all) for (const a of m.all) this.put(a, now);
    if (m.cam) this.put(m.cam, now);
    if (m.gone) this.others.delete(m.gone);
    stats.others = this.others.size;
  }

  private put(a: unknown[], now: number) {
    const [id, ...cam] = a;
    if (typeof id !== 'string' || id === this.me || cam.length !== 5 || !cam.every(Number.isFinite)) return;
    this.others.set(id, { cam: cam as Cam, at: now });
  }

  private expire() {
    const now = performance.now();
    for (const [id, o] of this.others) if (now - o.at > FORGET_MS) this.others.delete(id);
    stats.others = this.others.size;
  }

  private clear() {
    this.others.clear();
    stats.others = 0;
  }
}
