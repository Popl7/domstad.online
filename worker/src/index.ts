// Cloudflare Worker: serves the static site (Workers Static Assets) and /api/vehicles.
// /api/vehicles merges OVapi GTFS-RT (bus + tram) and the NS Virtual Train API (trains),
// filtered to the scene bbox and edge-cached for a few seconds so upstream load is
// independent of the number of visitors.
import { decodeVehiclePositions } from './pb';

export interface Env {
  ASSETS: Fetcher;
  NS_API_KEY?: string;
  BBOX: string; // "minLon,minLat,maxLon,maxLat"
}

const OVAPI = 'https://gtfs.ovapi.nl/nl/vehiclePositions.pb';
const NS = 'https://gateway.apiportal.ns.nl/virtual-train-api/vehicle';
const CACHE_SECONDS = 30; // OVapi rate-limits per IP; its data is ~30-60 s old anyway
const MAX_AGE_S = 300; // drop vehicles whose last fix is older than this
const LAST_GOOD_S = 600; // keep each source's last good result this long for upstream outages
const BACKOFF_S = 60;    // after an upstream error (e.g. HTTP 429), don't call it again for this long
const UA = 'utrecht-poly (hobby 3D transit map)';

export interface OutVehicle {
  id: string;
  src: 'ov' | 'ns';
  la: number;
  lo: number;
  ts: number;         // unix seconds of the fix
  r?: string;         // GTFS route_id (ov)
  d?: number;         // direction_id (ov)
  l?: string;         // vehicle label / train number
  tt?: string;        // train type (ns), e.g. SPR / IC
  sp?: number;        // speed km/h (ns)
  b?: number;         // bearing degrees (ns)
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/vehicles') return vehicles(req, env, ctx);
    if (url.pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },
};

async function vehicles(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cache = caches.default;
  const key = new Request(new URL('/api/vehicles', req.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;

  const bbox = env.BBOX.split(',').map(Number) as [number, number, number, number];
  const inBox = (lo: number, la: number) => lo >= bbox[0] && lo <= bbox[2] && la >= bbox[1] && la <= bbox[3];
  const now = Math.floor(Date.now() / 1000);

  const origin = new URL(req.url).origin;
  const results = await Promise.all([
    withLastGood('ovapi', () => fetchOvapi(inBox, now), origin, ctx),
    withLastGood('ns', () => fetchNs(env, inBox, now), origin, ctx),
  ]);
  const out = results.flatMap((r) => r.v);
  const errors = results.flatMap((r) => (r.err ? [r.err] : []));

  const res = new Response(JSON.stringify({ t: now, v: out, errors }), {
    headers: {
      'content-type': 'application/json',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
    },
  });
  if (out.length) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

/** Run an upstream fetch; on failure (e.g. HTTP 429 rate limiting) fall back to its last good result. */
async function withLastGood(
  name: string, fn: () => Promise<OutVehicle[]>, origin: string, ctx: ExecutionContext,
): Promise<{ v: OutVehicle[]; err?: string }> {
  const key = new Request(`${origin}/api/_last/${name}`);
  const backoff = new Request(`${origin}/api/_backoff/${name}`);
  try {
    if (await caches.default.match(backoff)) throw new Error('backing off after upstream error');
    const v = await fn();
    ctx.waitUntil(caches.default.put(key, new Response(JSON.stringify(v), {
      headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${LAST_GOOD_S}` },
    })));
    return { v };
  } catch (e) {
    if (!(e as Error).message.startsWith('backing off')) {
      ctx.waitUntil(caches.default.put(backoff, new Response('1', {
        headers: { 'cache-control': `public, max-age=${BACKOFF_S}` },
      })));
    }
    const hit = await caches.default.match(key);
    const v: OutVehicle[] = hit ? await hit.json() : [];
    return { v, err: `${name}: ${(e as Error).message}${hit ? ' (showing last known positions)' : ''}` };
  }
}

async function fetchOvapi(inBox: (lo: number, la: number) => boolean, now: number): Promise<OutVehicle[]> {
  const r = await fetch(OVAPI, { headers: { 'user-agent': UA }, cf: { cacheTtl: 5 } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const { vehicles } = decodeVehiclePositions(new Uint8Array(await r.arrayBuffer()));
  return vehicles
    .filter((v) => inBox(v.lon, v.lat) && (!v.ts || now - v.ts < MAX_AGE_S))
    .map((v) => ({
      id: v.id, src: 'ov' as const,
      la: round(v.lat, 6), lo: round(v.lon, 6), ts: v.ts ?? now,
      r: v.routeId, d: v.dir, l: v.label,
    }));
}

async function fetchNs(env: Env, inBox: (lo: number, la: number) => boolean, now: number): Promise<OutVehicle[]> {
  if (!env.NS_API_KEY) return [];
  const r = await fetch(NS, { headers: { 'Ocp-Apim-Subscription-Key': env.NS_API_KEY, 'user-agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const body: any = await r.json();
  // Response shape: { payload: { treinen: [{ treinNummer, ritId, lat, lng, snelheid, richting, type, ... }] } }
  const list: any[] = body?.payload?.treinen ?? body?.treinen ?? [];
  const out: OutVehicle[] = [];
  for (const t of list) {
    const la = Number(t.lat ?? t.latitude), lo = Number(t.lng ?? t.lon ?? t.longitude);
    if (!Number.isFinite(la) || !Number.isFinite(lo) || !inBox(lo, la)) continue;
    const nr = String(t.treinNummer ?? t.ritId ?? '');
    out.push({
      id: `ns:${nr}`, src: 'ns', la: round(la, 6), lo: round(lo, 6), ts: now,
      l: nr, tt: t.type, sp: num(t.snelheid), b: num(t.richting),
    });
  }
  return out;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const num = (x: unknown) => (Number.isFinite(Number(x)) ? Math.round(Number(x)) : undefined);
