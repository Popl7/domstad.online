/** Static transit data baked by pipeline/build_transit.py + polyline helpers. */

export interface RouteInfo {
  n: string;   // short name, e.g. "22"
  t: number;   // GTFS route_type: 0 tram, 2 rail, 3 bus
  a: string;   // agency id
}

type Geo = { lon0: number; lat0: number; x: number[]; z: number[] };

/** Static fallback (pipeline/build_transit.py): routes with shape variants, no timetable. */
interface StaticTransit {
  shapes: number[][];
  routes: Record<string, RouteInfo & { dirs: Record<string, [number[], string]> }>;
  rail: number[];
  geo: Geo;
}

/** One service day (pipeline/build_day.py). */
interface DayBundle {
  date: string;
  geo: Geo;
  shapes: number[][];
  routes: Record<string, RouteInfo>;
  heads: string[];
  trips: Record<string, [string, number, number, number, number[]]>;
  rail: number[];
}

export class Polyline {
  readonly pts: Float64Array;   // x0, z0, x1, z1, ...
  readonly cum: Float64Array;   // cumulative length at each point
  readonly length: number;

  constructor(flat: number[]) {
    this.pts = Float64Array.from(flat);
    const n = flat.length / 2;
    this.cum = new Float64Array(n);
    for (let k = 1; k < n; k++) {
      this.cum[k] = this.cum[k - 1] + Math.hypot(flat[2 * k] - flat[2 * k - 2], flat[2 * k + 1] - flat[2 * k - 1]);
    }
    this.length = this.cum[n - 1] ?? 0;
  }

  /** Closest point: distance along the line and perpendicular distance. */
  project(x: number, z: number): { s: number; d: number } {
    const p = this.pts;
    let best = Infinity, bestS = 0;
    for (let k = 0; k < p.length / 2 - 1; k++) {
      const ax = p[2 * k], az = p[2 * k + 1], bx = p[2 * k + 2], bz = p[2 * k + 3];
      const dx = bx - ax, dz = bz - az;
      const L2 = dx * dx + dz * dz;
      let u = L2 > 0 ? ((x - ax) * dx + (z - az) * dz) / L2 : 0;
      u = Math.max(0, Math.min(1, u));
      const px = ax + u * dx, pz = az + u * dz;
      const d = (x - px) ** 2 + (z - pz) ** 2;
      if (d < best) {
        best = d;
        bestS = this.cum[k] + u * (this.cum[k + 1] - this.cum[k]);
      }
    }
    return { s: bestS, d: Math.sqrt(best) };
  }

  /** Point and heading (radians, atan2(dx, dz)) at distance s. */
  at(s: number, out: { x: number; z: number; h: number }) {
    const c = this.cum, p = this.pts;
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] <= s) lo = mid; else hi = mid;
    }
    const seg = c[hi] - c[lo];
    const u = seg > 0 ? (s - c[lo]) / seg : 0;
    const ax = p[2 * lo], az = p[2 * lo + 1], bx = p[2 * hi], bz = p[2 * hi + 1];
    out.x = ax + u * (bx - ax);
    out.z = az + u * (bz - az);
    out.h = Math.atan2(bx - ax, bz - az);
    return out;
  }
}

export function makeGeo(g: Geo) {
  return (lat: number, lon: number) => {
    const u = lon - g.lon0, v = lat - g.lat0;
    const t = [1, u, v, u * u, u * v, v * v];
    let x = 0, z = 0;
    for (let k = 0; k < 6; k++) { x += g.x[k] * t[k]; z += g.z[k] * t[k]; }
    return { x, z };
  };
}

/** A scheduled trip: stops at distance s along its line with arrival/departure seconds. */
export class Trip {
  readonly s: Float64Array;
  readonly arr: Float64Array;
  readonly dep: Float64Array;
  readonly start: number;
  readonly end: number;
  readonly id: string;
  readonly routeId: string;
  readonly route: RouteInfo;
  readonly dir: number;
  readonly line: Polyline;
  readonly headsign: string;

  constructor(id: string, routeId: string, route: RouteInfo, dir: number, line: Polyline, headsign: string, flat: number[]) {
    this.id = id; this.routeId = routeId; this.route = route; this.dir = dir; this.line = line; this.headsign = headsign;
    const n = flat.length / 3;
    this.s = new Float64Array(n); this.arr = new Float64Array(n); this.dep = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.s[i] = flat[3 * i]; this.arr[i] = flat[3 * i + 1]; this.dep[i] = flat[3 * i + 2]; }
    spreadMinuteTimes(this.s, this.arr, this.dep);
    this.start = this.dep[0];
    this.end = this.arr[n - 1];
  }

  /** Distance along the line at timetable time t (seconds after midnight). */
  sAt(t: number): number {
    const { s, arr, dep } = this;
    const n = s.length;
    if (t <= dep[0]) return s[0];
    if (t >= arr[n - 1]) return s[n - 1];
    let lo = 0, hi = n - 1; // find last stop with dep <= t
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (dep[m] <= t) lo = m; else hi = m; }
    if (t <= arr[hi] && t >= dep[lo]) {
      const span = arr[hi] - dep[lo];
      const f = span > 0 ? ease((t - dep[lo]) / span) : 1;
      return s[lo] + f * (s[hi] - s[lo]);
    }
    return s[hi]; // dwelling at stop hi (arr[hi] < t < dep[hi])
  }

  /** Timetable time at which the trip passes distance x (inverse of sAt). */
  timeAt(x: number): number {
    const { s, arr, dep } = this;
    const n = s.length;
    if (x <= s[0]) return dep[0];
    if (x >= s[n - 1]) return arr[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= x) lo = m; else hi = m; }
    if (x - s[lo] < 8) return arr[lo]; // at a stop
    const u = (x - s[lo]) / Math.max(1e-6, s[hi] - s[lo]);
    return dep[lo] + invEase(u) * (arr[hi] - dep[lo]);
  }
}

// gentle stop-and-go: blend of linear and smoothstep (never fully zero speed mid-run)
const ease = (f: number) => { const sm = f * f * (3 - 2 * f); return 0.35 * f + 0.65 * sm; };
function invEase(u: number) {
  let lo = 0, hi = 1;
  for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (ease(m) < u) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** GTFS times have minute resolution, so consecutive stops often share a time. Spread those
 *  stops between the surrounding stops whose times differ, proportional to distance. */
function spreadMinuteTimes(s: Float64Array, arr: Float64Array, dep: Float64Array) {
  const n = s.length;
  let k = 0; // last timing point
  for (let i = 1; i < n; i++) {
    if (arr[i] > dep[k] || i === n - 1) {
      for (let j = k + 1; j < i; j++) {
        const f = (s[j] - s[k]) / Math.max(1e-6, s[i] - s[k]);
        arr[j] = dep[j] = dep[k] + f * (arr[i] - dep[k]);
      }
      k = i;
    }
  }
}

export interface Network {
  date?: string;
  routes: Record<string, RouteInfo>;
  lines: Polyline[];
  /** candidate lines per route and direction, for snapping vehicles without a known trip */
  routeLines: Map<string, Map<number, Polyline[]>>;
  heads: Map<string, string>; // "route:dir" -> typical headsign
  rail: Polyline[];
  trips: Map<string, Trip>;
  tripsByStart: Trip[];
  toScene: (lat: number, lon: number) => { x: number; z: number };
}

function dedupeRail(lines: Polyline[], idx: number[]) {
  const seen = new Set<string>();
  const rail: Polyline[] = [];
  for (const k of idx) {
    const l = lines[k];
    const key = `${Math.round(l.length / 10)}:${l.pts[0].toFixed(0)}:${l.pts[1].toFixed(0)}`;
    if (!seen.has(key)) { seen.add(key); rail.push(l); }
  }
  return rail;
}

function addLine(m: Map<string, Map<number, Polyline[]>>, rid: string, dir: number, l: Polyline) {
  let byDir = m.get(rid);
  if (!byDir) m.set(rid, (byDir = new Map()));
  const list = byDir.get(dir) ?? [];
  if (!list.includes(l)) list.push(l);
  byDir.set(dir, list);
}

export function fromDay(d: DayBundle): Network {
  const lines = d.shapes.map((s) => new Polyline(s));
  const trips = new Map<string, Trip>();
  const routeLines = new Map<string, Map<number, Polyline[]>>();
  const heads = new Map<string, string>();
  for (const [id, [rid, dir, si, hi, flat]] of Object.entries(d.trips)) {
    const route = d.routes[rid];
    if (!route || flat.length < 6) continue;
    const trip = new Trip(id, rid, route, dir, lines[si], d.heads[hi], flat);
    trips.set(id, trip);
    addLine(routeLines, rid, dir, lines[si]);
    if (!heads.has(`${rid}:${dir}`)) heads.set(`${rid}:${dir}`, d.heads[hi]);
  }
  return {
    date: d.date, routes: d.routes, lines, routeLines, heads, rail: dedupeRail(lines, d.rail), trips,
    tripsByStart: [...trips.values()].sort((a, b) => a.start - b.start), toScene: makeGeo(d.geo),
  };
}

export function fromStatic(t: StaticTransit): Network {
  const lines = t.shapes.map((s) => new Polyline(s));
  const routeLines = new Map<string, Map<number, Polyline[]>>();
  const heads = new Map<string, string>();
  for (const [rid, r] of Object.entries(t.routes)) {
    for (const [d, [idxs, head]] of Object.entries(r.dirs)) {
      for (const k of idxs) addLine(routeLines, rid, Number(d), lines[k]);
      heads.set(`${rid}:${d}`, head);
    }
  }
  return {
    routes: t.routes, lines, routeLines, heads, rail: dedupeRail(lines, t.rail),
    trips: new Map(), tripsByStart: [], toScene: makeGeo(t.geo),
  };
}
