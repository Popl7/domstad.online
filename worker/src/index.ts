// Domstad.online Worker
//  - serves the static site (Workers Static Assets)
//  - cron (every minute): fetches OVapi GTFS-RT + NS Virtual Train API REFRESHES_PER_MINUTE
//    times (default 2, so every 30 s), filters to the scene and writes vehicles.json to R2.
//    Browsers read it from the R2 custom domain (data.domstad.online), so visitors cost no
//    Worker requests and OVapi sees one client. While relay/relay.py (NDOV realtime, on a VM)
//    keeps the file fresh, the cron leaves it alone and is only the fallback.
//  - /api/vehicles.json and /api/day-YYYYMMDD.json: same data through the Worker (local dev,
//    and fallback when the data domain is unreachable). Refreshes inline if the cron is idle.
//  - /api/sky: WebSocket to the Sky Durable Object (other visitors as pigeons circling the Dom). Only
//    from pages of this site (Origin check), so other sites and scripts cannot fill its 300 seats.
//  - Every /api/* request counts against a per-IP rate limit (API_LIMIT binding).
//  - cron also fetches NS disruptions (faults, works, calamities) about every 2 minutes into
//    disruptions.json, only those touching the scene or a station next to it; /api/disruptions.json
//    serves it (and refreshes inline when stale, for local dev).
import { decodeVehiclePositions } from './pb';
import type { Sky } from './sky';

export { Sky } from './sky';

export interface Env {
  ASSETS: Fetcher;
  DATA: R2Bucket;
  NS_API_KEY?: string;
  BBOX: string; // "minLon,minLat,maxLon,maxLat"
  REFRESHES_PER_MINUTE?: string;
  SKY: DurableObjectNamespace<Sky>;
  API_LIMIT?: RateLimit; // per-IP limit on /api/* (wrangler.jsonc "ratelimits"); absent = no limit
}

const OVAPI = 'https://gtfs.ovapi.nl/nl/vehiclePositions.pb';
const NS = 'https://gateway.apiportal.ns.nl/virtual-train-api/vehicle';
const NS_DISRUPTIONS = 'https://gateway.apiportal.ns.nl/reisinformatie-api/api/v3/disruptions?isActive=true';
const DISRUPTIONS_KEY = 'disruptions.json';
const DISRUPTIONS_EVERY_S = 110; // the cron fetches them at most this often (about every 2 minutes)
const DISRUPTIONS_STALE_S = 300; // /api refreshes inline when the stored copy is older than this
const DISRUPTION_REACH_DEG = 0.06; // ~6 km around the scene: its stations and the ones next to it
const UA = 'domstad-live (hobby 3D transit map; https://domstad.online)';
const MAX_FIX_AGE_S = 300;  // drop vehicles whose last fix is older than this
const LAST_GOOD_S = 600;    // keep a failed source's previous vehicles this long
const STALE_S = 150;        // /api refreshes inline when vehicles.json is older than this
const FETCH_TIMEOUT_MS = 10_000;
const VEHICLES_KEY = 'vehicles.json';

export interface OutVehicle {
  id: string;
  src: 'ov' | 'ns';
  la: number;
  lo: number;
  ts: number;   // unix seconds of the fix
  tr?: string;  // GTFS trip_id (ov)
  r?: string;   // GTFS route_id (ov)
  d?: number;   // direction_id (ov)
  l?: string;   // vehicle label / train number
  tt?: string;  // train type (ns)
  sp?: number;  // speed km/h (ns)
  b?: number;   // bearing degrees (ns)
  u?: string[]; // unit (train set) numbers in consist order (ns, relay only)
}

// lag: s between the newest fix and the fetch (how stale the upstream copy was)
// fails: consecutive failures, for the exponential backoff; at: ms of the last request
// etag/lm: validators of the last response, for conditional requests
interface SourceState {
  ok?: number; backoff?: number; err?: string; lag?: number; fails?: number; at?: number;
  etag?: string; lm?: string;
}

/** Upstream answered with an error status; carries its Retry-After (seconds) when it sent one. */
class HttpError extends Error {
  constructor(status: number, readonly retryAfter?: number) { super(`HTTP ${status}`); }
}
const httpError = (r: Response) => {
  const ra = r.headers.get('retry-after');
  const secs = ra == null ? NaN : /^\d+$/.test(ra) ? Number(ra) : (Date.parse(ra) - Date.now()) / 1000;
  return new HttpError(r.status, Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : undefined);
};
const BACKOFF_MIN_S = 60;
const BACKOFF_MAX_S = 300;
// OVapi has no key and no documented limit, but answers 429 to every other request even at one a
// minute (measured 2026-12-09), so ask at most once every 2 minutes, timed from the previous
// request (cron fires a few seconds late at random). Refreshes in between keep its last data.
const MIN_GAP_MS: Record<'ov' | 'ns', number> = { ov: 120_000, ns: 0 };
const MAX_GAP_WAIT_MS = 10_000; // wait at most this long for the gap; otherwise skip this refresh
export interface VehiclesFile {
  t: number;
  by?: string;     // 'relay' when relay/relay.py (NDOV, on a VM) wrote it; absent when this Worker did
  v: OutVehicle[];
  x?: string[];    // cancelled trip ids (relay only)
  d?: unknown[];   // NS departure boards of the scene's stations (DVS: live times, platforms; relay only)
  errors: string[];
  src: Record<string, SourceState>;
}
// While the relay keeps vehicles.json this fresh, the cron leaves it alone (and stops calling
// OVapi and NS). If the relay stops, the cron takes over within a minute.
const RELAY_FRESH_S = 60;

/** A request from a page of this site: Origin has the host of the request itself (the site, its workers.dev
 *  address, or localhost on any port for development). Browsers always send Origin on a WebSocket. */
function fromThisSite(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    const o = new URL(origin);
    return o.host === new URL(req.url).host || o.hostname === 'localhost' || o.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith('/api/') && env.API_LIMIT) {
      const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
      if (!(await env.API_LIMIT.limit({ key: ip })).success) {
        return new Response('too many requests', { status: 429, headers: { 'retry-after': '30', 'access-control-allow-origin': '*' } });
      }
    }
    // A Workers Preview (staging, tools/deploy.sh) has no R2 bucket and no NS key (wrangler.jsonc "previews"), so it
    // never writes the live data or calls OVapi or NS; its page reads the live data from data.domstad.online instead.
    if (!env.DATA && pathname.startsWith('/api/') && pathname !== '/api/sky') {
      return new Response('no live data on a preview', { status: 503, headers: { 'access-control-allow-origin': '*' } });
    }
    if (pathname === '/api/vehicles.json' || pathname === '/api/vehicles') return serveVehicles(env, ctx);
    if (pathname === '/api/sky') {
      if (!fromThisSite(req)) return new Response('forbidden', { status: 403 });
      return env.SKY.get(env.SKY.idFromName('dom')).fetch(req);
    }
    if (pathname === '/api/disruptions.json') return serveDisruptions(env);
    const day = pathname.match(/^\/api\/(day-\d{8}\.json)$/);
    if (day) return serveDay(req, env, day[1]);
    if (pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },

  async scheduled(ev: ScheduledController, env: Env) {
    // Cron runs once a minute at most, so refresh several times spread over the minute. Waiting
    // costs no CPU time; a scheduled handler may run for up to 15 minutes.
    const runs = Math.max(1, Math.min(6, Number(env.REFRESHES_PER_MINUTE ?? 2) || 1));
    const disruptions = refreshDisruptions(env).catch((e) => console.error('disruptions failed', e));
    for (let k = 0; k < runs; k++) {
      const wait = ev.scheduledTime + (k * 60_000) / runs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await refresh(env).catch((e) => console.error('refresh failed', e));
    }
    await disruptions;
  },
};

const json = (body: string, maxAge: number) =>
  new Response(body, {
    headers: {
      'content-type': 'application/json',
      'cache-control': `public, max-age=${maxAge}`,
      'access-control-allow-origin': '*',
    },
  });

async function serveVehicles(env: Env, ctx: ExecutionContext): Promise<Response> {
  const obj = await env.DATA.get(VEHICLES_KEY);
  const now = Math.floor(Date.now() / 1000);
  if (obj) {
    const text = await obj.text();
    const t = Number(text.match(/^\{"t":(\d+)/)?.[1] ?? 0);
    if (now - t < STALE_S) return json(text, 5);
    // stale: cron not running (e.g. local dev) -> refresh now, but answer with what we have if that fails
    const fresh = await refresh(env).catch(() => null);
    return json(fresh ? JSON.stringify(fresh) : text, 5);
  }
  const fresh = await refresh(env);
  return json(JSON.stringify(fresh), 5);
}

async function serveDay(req: Request, env: Env, key: string): Promise<Response> {
  const obj = await env.DATA.get(key);
  if (obj) return json(await obj.text(), 3600);
  // local dev / not uploaded yet: fall back to the copy bundled with the site
  const asset = await env.ASSETS.fetch(new Request(new URL(`/data/${key}`, req.url)));
  if (asset.ok) return json(await asset.text(), 600);
  return new Response('no timetable for that day', { status: 404, headers: { 'access-control-allow-origin': '*' } });
}

/** Fetch every source once, keep last-good data for failing ones, write vehicles.json to R2. */
export async function refresh(env: Env): Promise<VehiclesFile> {
  const now = Math.floor(Date.now() / 1000);
  const prevObj = await env.DATA.get(VEHICLES_KEY);
  const prev: VehiclesFile | null = prevObj ? await prevObj.json() : null;
  if (prev?.by === 'relay' && now - prev.t < RELAY_FRESH_S) return prev;
  const bbox = env.BBOX.split(',').map(Number);
  const keep = (la: number, lo: number) => lo >= bbox[0] && lo <= bbox[2] && la >= bbox[1] && la <= bbox[3];

  // null = upstream says not modified since the last request
  const sources: Record<'ov' | 'ns', (st: SourceState) => Promise<OutVehicle[] | null>> = {
    ov: (st) => fetchOvapi(keep, now, st),
    ns: () => fetchNs(env, keep, now),
  };
  const out: VehiclesFile = { t: now, v: [], errors: [], src: {} };
  await Promise.all((Object.keys(sources) as ('ov' | 'ns')[]).map(async (name) => {
    const st: SourceState = { ...(prev?.src[name] ?? {}) };
    const reuse = () => {
      if (prev && st.ok && now - st.ok < LAST_GOOD_S) {
        out.v.push(...prev.v.filter((v) => v.src === name && now - v.ts < MAX_FIX_AGE_S + LAST_GOOD_S));
        return ' (showing last known positions)';
      }
      return '';
    };
    const gapWait = (st.at ?? 0) + MIN_GAP_MS[name] - Date.now();
    if (st.backoff && st.backoff > now) {
      out.errors.push(`${name}: ${st.err ?? 'upstream error'}, retrying soon${reuse()}`);
    } else if (gapWait > MAX_GAP_WAIT_MS) {
      reuse(); // too soon after the previous request (e.g. an inline /api refresh): keep its data
    } else {
      if (gapWait > 0) await new Promise((r) => setTimeout(r, gapWait));
      st.at = Date.now();
      try {
        const got = await sources[name](st);
        if (got) out.v.push(...got);
        else reuse(); // 304: the previous positions are still current
        st.ok = now; st.backoff = undefined; st.err = undefined; st.fails = undefined;
        // NS positions carry no fix time (ts = fetch time), so only OVapi has a meaningful lag
        if (got) st.lag = name === 'ov' && got.length ? now - Math.max(...got.map((v) => v.ts)) : undefined;
      } catch (e) {
        st.err = (e as Error).message;
        st.fails = (st.fails ?? 0) + 1;
        // Honour Retry-After; otherwise back off 60, 120, 240, 300, 300... s
        const exp = Math.min(BACKOFF_MAX_S, BACKOFF_MIN_S * 2 ** (st.fails - 1));
        const ra = e instanceof HttpError ? e.retryAfter : undefined;
        st.backoff = now + (ra ? Math.min(Math.max(ra, BACKOFF_MIN_S / 2), 3600) : exp);
        out.errors.push(`${name}: ${st.err}${reuse()}`);
      }
    }
    out.src[name] = st;
  }));

  await env.DATA.put(VEHICLES_KEY, JSON.stringify(out), {
    httpMetadata: { contentType: 'application/json', cacheControl: 'public, max-age=5' },
  });
  return out;
}

async function fetchOvapi(
  keep: (la: number, lo: number) => boolean, now: number, st: SourceState,
): Promise<OutVehicle[] | null> {
  // Ask for the uncompressed file: its gzip copy (what a Worker gets by default) lags up to ~30 s
  // behind. Conditional, as OVapi's usage rules ask.
  const headers: Record<string, string> = { 'user-agent': UA, 'accept-encoding': 'identity' };
  if (st.etag) headers['if-none-match'] = st.etag;
  if (st.lm) headers['if-modified-since'] = st.lm;
  const r = await fetch(OVAPI, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (r.status === 304) return null;
  if (!r.ok) throw httpError(r);
  st.etag = r.headers.get('etag') ?? undefined;
  st.lm = r.headers.get('last-modified') ?? undefined;
  const { vehicles } = decodeVehiclePositions(new Uint8Array(await r.arrayBuffer()), keep);
  return vehicles
    .filter((v) => !v.ts || now - v.ts < MAX_FIX_AGE_S)
    .map((v) => ({
      id: v.id, src: 'ov' as const,
      la: round(v.lat, 6), lo: round(v.lon, 6), ts: v.ts ?? now,
      tr: v.tripId, r: v.routeId, d: v.dir, l: v.label,
    }));
}

async function fetchNs(env: Env, keep: (la: number, lo: number) => boolean, now: number): Promise<OutVehicle[]> {
  if (!env.NS_API_KEY) throw new Error('no NS_API_KEY set');
  const r = await fetch(NS, {
    headers: { 'Ocp-Apim-Subscription-Key': env.NS_API_KEY, 'user-agent': UA },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw httpError(r);
  const body: any = await r.json();
  // Response shape: { payload: { treinen: [{ treinNummer, ritId, lat, lng, snelheid, richting, type, ... }] } }
  const list: any[] = body?.payload?.treinen ?? body?.treinen ?? [];
  const out: OutVehicle[] = [];
  for (const t of list) {
    const la = Number(t.lat ?? t.latitude), lo = Number(t.lng ?? t.lon ?? t.longitude);
    if (!Number.isFinite(la) || !Number.isFinite(lo) || !keep(la, lo)) continue;
    const nr = String(t.treinNummer ?? t.ritId ?? '');
    out.push({
      id: `ns:${nr}`, src: 'ns', la: round(la, 6), lo: round(lo, 6), ts: now,
      l: nr, tt: t.type, sp: num(t.snelheid), b: num(t.richting),
    });
  }
  return out;
}

// ---------------------------------------------------------------- NS disruptions
/** A disruption as the site needs it. affected: the stations of each stretch actually affected, in
 *  order (NS: publicationSections[].consequence.section); published: every station it is reported for. */
export interface Disruption {
  id: string;
  type: 'DISRUPTION' | 'MAINTENANCE' | 'CALAMITY' | string;
  title: string;
  level?: string;     // e.g. LESS_TRAINS, NO_TRAINS
  impact?: number;    // 1..5
  situation?: string; // "Door werkzaamheden: tussen Bodegraven en Alphen a/d Rijn rijden er minder treinen."
  cause?: string;
  advice?: string;
  until?: string;     // NS's own words ("Dit duurt tot ongeveer 12:15 uur."), else the end time
  start?: string;
  end?: string;
  affected: string[][];
  published: string[];
}
export interface DisruptionsFile { t: number; d: Disruption[]; error?: string }

async function fetchDisruptions(env: Env): Promise<Disruption[]> {
  if (!env.NS_API_KEY) return [];
  const r = await fetch(NS_DISRUPTIONS, {
    headers: { 'Ocp-Apim-Subscription-Key': env.NS_API_KEY, 'user-agent': UA },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!r.ok) throw httpError(r);
  const list: any[] = await r.json();
  const [w, s, e, n] = env.BBOX.split(',').map(Number);
  const near = (st: any) => {
    const la = Number(st?.coordinate?.lat), lo = Number(st?.coordinate?.lng);
    return lo >= w - DISRUPTION_REACH_DEG && lo <= e + DISRUPTION_REACH_DEG
      && la >= s - DISRUPTION_REACH_DEG && la <= n + DISRUPTION_REACH_DEG;
  };
  const out: Disruption[] = [];
  for (const x of Array.isArray(list) ? list : []) {
    const secs: any[] = x.publicationSections ?? [];
    const published = secs.flatMap((p) => p?.section?.stations ?? []);
    const affectedSt = secs.map((p) => p?.consequence?.section?.stations ?? []).filter((a) => a.length);
    if (![...published, ...affectedSt.flat()].some(near)) continue;
    const span = (x.timespans ?? [])[0] ?? {};
    const level = secs.map((p) => p?.consequence?.level).find(Boolean);
    out.push({
      id: String(x.id), type: x.type, title: String(x.title ?? '').replace(/\.$/, ''),
      level, impact: x.impact?.value,
      situation: span.situation?.label, cause: span.cause?.label,
      advice: (span.advices ?? []).filter(Boolean).join(' ') || undefined,
      until: x.expectedDuration?.description, start: x.start, end: x.end,
      affected: affectedSt.map((a: any[]) => a.map((st) => String(st.name))),
      published: [...new Set(published.map((st) => String(st.name)))],
    });
  }
  return out;
}

/** Fetch the disruptions and store them, unless the stored copy is recent; keeps it on an error. */
async function refreshDisruptions(env: Env, minAge = DISRUPTIONS_EVERY_S): Promise<DisruptionsFile> {
  const now = Math.floor(Date.now() / 1000);
  const prevObj = await env.DATA.get(DISRUPTIONS_KEY);
  const prev: DisruptionsFile | null = prevObj ? await prevObj.json() : null;
  if (prev && now - prev.t < minAge) return prev;
  let file: DisruptionsFile;
  try {
    file = { t: now, d: await fetchDisruptions(env) };
  } catch (e) {
    // keep showing what we had; t moves on so the next try waits its turn
    file = { t: now, d: prev?.d ?? [], error: (e as Error).message };
  }
  await env.DATA.put(DISRUPTIONS_KEY, JSON.stringify(file), {
    httpMetadata: { contentType: 'application/json', cacheControl: 'public, max-age=60' },
  });
  return file;
}

async function serveDisruptions(env: Env): Promise<Response> {
  const file = await refreshDisruptions(env, DISRUPTIONS_STALE_S).catch(() => null);
  return json(JSON.stringify(file ?? { t: Math.floor(Date.now() / 1000), d: [] }), 60);
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const num = (x: unknown) => (Number.isFinite(Number(x)) ? Math.round(Number(x)) : undefined);
