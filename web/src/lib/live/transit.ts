/** Static transit data baked by pipeline/build_transit.py + polyline helpers. */
import { SCENE_HALF } from '../area';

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
  /** [route, direction, shape, headsign, [s, arr, dep, ...], stop index per (s, arr, dep)] */
  trips: Record<string, [string, number, number, number, number[], number[]?]>;
  /** [name, x, z, platform?] (bundles from before stops were baked lack it) */
  stops?: [string, number, number, string?][];
  /** train number -> trip ids (bundles from before trains were baked lack it) */
  trains?: Record<string, string[]>;
  rail: number[];
}

/** Where each mode's two bits sit in the grid's ride levels (pipeline/terrain.py RIDES). */
const RIDE_BIT: Record<StopMode, number> = { train: 0, tram: 2, bus: 4 };

/** Ground and deck heights on a coarse grid, and per cell the level each mode rides at there
 *  (pipeline/terrain.py, heights.bin.gz). A file from before the levels (version 0): ground only. */
export class HeightGrid {
  private constructor(
    readonly nx: number, readonly nz: number, readonly cell: number,
    readonly x0: number, readonly z0: number,
    /** ground heights in decimetres (decoded on lookup: Int16 is half the memory of Float32, 125 MB less at 20 km) */
    private g: Int16Array,
    private d?: Int16Array,
    private rides?: Uint8Array,
  ) {}

  static async load(url: string): Promise<HeightGrid> {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    let buf = await r.arrayBuffer();
    const b = new Uint8Array(buf, 0, 2);
    if (b[0] === 0x1f && b[1] === 0x8b) { // still gzipped (not undone by Content-Encoding)
      buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    const head = new DataView(buf, 0, 24);
    const nx = head.getInt32(0, true), nz = head.getInt32(4, true);
    const cell = head.getFloat32(8, true), x0 = head.getFloat32(12, true), z0 = head.getFloat32(16, true);
    const version = head.getInt32(20, true);
    const n = nx * nz;
    const gd = new Int16Array(buf, 24, n);
    const g = new Int16Array(n);
    for (let row = 0; row < nz; row++) { // ground is stored as differences along each row
      let acc = 0;
      for (let col = 0; col < nx; col++) { const k = row * nx + col; acc += gd[k]; g[k] = acc; }
    }
    if (version < 2) return new HeightGrid(nx, nz, cell, x0, z0, g);
    // copies, so the whole file's buffer can go
    return new HeightGrid(nx, nz, cell, x0, z0, g, new Int16Array(buf, 24 + 2 * n, n).slice(), new Uint8Array(buf, 24 + 4 * n, n).slice());
  }

  /** Ground height (bilinear between cell centres). */
  ground(x: number, z: number) {
    const fx = Math.max(0, Math.min(this.nx - 1.001, (x - this.x0) / this.cell - 0.5));
    const fz = Math.max(0, Math.min(this.nz - 1.001, (z - this.z0) / this.cell - 0.5));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * this.nx + i, g = this.g;
    return ((g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + this.nx] * (1 - u) + g[k + this.nx + 1] * u) * v) / 10;
  }

  private cellAt(x: number, z: number) {
    const i = Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.x0) / this.cell)));
    const j = Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.z0) / this.cell)));
    return j * this.nx + i;
  }

  /** The level this mode's surfaces lie at around (x, z), from the BGT: 0 none, 1 ground, 2 deck
   *  (a bridge or viaduct), 3 mixed (a crossing, or just off a deck: take it from along the line). */
  level(x: number, z: number, mode: StopMode) {
    return this.rides ? (this.rides[this.cellAt(x, z)] >> RIDE_BIT[mode]) & 3 : 1;
  }

  /** Deck height of the cell holding (x, z), where level() says deck. */
  deck(x: number, z: number) {
    return (this.d?.[this.cellAt(x, z)] ?? 0) / 10;
  }
}

const H_STEP = 2;    // m between samples of a line's height profile
const H_SMOOTH = 5;  // samples each side averaged into a line's height (±10 m: smooth, yet close to the ground)
const MIN_DECK = 8;  // m: a deck a line is on for less than this is one it passes under or beside

export interface Stop {
  name: string;
  x: number;
  z: number;
  /** platform (track for trains), when the timetable gives one */
  platform?: string;
}

export type StopMode = 'bus' | 'tram' | 'train';

/** The stops (platforms, bus bays) of one stop or station, by name: "Utrecht, CS Centrumzijde (A1)"
 *  and "(A4)" are one group. A name whose stops lie apart in parts served by different modes (the tram
 *  platforms of Station Vaartsche Rijn, 130 m from its bus bays) is a group per part, keyed
 *  "<name> (tram)", "<name> (bus)": each gets its own sign where it is. Only stops inside the scene. */
export interface StopGroup {
  key: string;   // the shared name (with the modes when the name is split), also the ?s= link key
  name: string;
  x: number; z: number; // middle of its stops
  stops: Stop[];
  /** the modes calling here, in bus, tram, train order */
  modes: StopMode[];
  /** trains stop here */
  rail: boolean;
}

/** m: stops of one name closer than this (to any stop of a part) are one part */
const PART_GAP = 80;

export class Polyline {
  readonly pts: Float64Array;   // x0, z0, x1, z1, ...
  readonly cum: Float64Array;   // cumulative length at each point
  readonly length: number;
  /** Height every H_STEP metres along the line (unset: y = 0). */
  private ys?: Float32Array;
  /** Which mode runs it, for the level it rides at (unset: on the ground). */
  mode?: StopMode;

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

  /** Point, heading (radians, atan2(dx, dz)) and height at distance s. */
  at(s: number, out: { x: number; z: number; h: number; y?: number }) {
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
    const ys = this.ys;
    if (ys) {
      const f = s / H_STEP, k = Math.min(Math.floor(f), ys.length - 2);
      out.y = ys[k] + (f - k) * (ys[k + 1] - ys[k]);
    } else {
      out.y = 0;
    }
    return out;
  }

  /** Height profile: on the deck where the BGT puts this mode's surface on a bridge or viaduct,
   *  else on the ground; crossings (a road under a viaduct of its own kind) and the ends of decks
   *  take their height from the line before and after. Averaged over a stretch so vehicles glide
   *  instead of bumping over the coarse grid. */
  setHeights(grid: HeightGrid) {
    this.ys = undefined;
    const n = Math.max(2, Math.ceil(this.length / H_STEP) + 1);
    const p = { x: 0, z: 0, h: 0 };
    const y = new Float64Array(n); // NaN: from the line before and after
    const ground = new Float64Array(n), onDeck = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      this.at(k * H_STEP, p);
      ground[k] = grid.ground(p.x, p.z);
      const lv = this.mode ? grid.level(p.x, p.z, this.mode) : 1;
      onDeck[k] = lv === 2 ? 1 : 0;
      y[k] = lv === 2 ? grid.deck(p.x, p.z) : lv === 3 ? NaN : ground[k];
    }
    for (let k = 0; k < n;) { // a deck too short to be on: passing under or beside a viaduct
      if (!onDeck[k]) { k++; continue; }
      let e = k;
      while (e < n && onDeck[e]) e++;
      if ((e - k) * H_STEP < MIN_DECK) y.fill(NaN, k, e);
      k = e;
    }
    for (let k = 0; k < n;) { // straight between the heights before and after
      if (!Number.isNaN(y[k])) { k++; continue; }
      let e = k;
      while (e < n && Number.isNaN(y[e])) e++;
      const a = k > 0 ? y[k - 1] : NaN, b = e < n ? y[e] : NaN;
      for (let i = k; i < e; i++) {
        y[i] = Number.isNaN(a) ? (Number.isNaN(b) ? ground[i] : b)
          : Number.isNaN(b) ? a : a + ((b - a) * (i - k + 1)) / (e - k + 1);
      }
      k = e;
    }
    const sum = new Float64Array(n + 1); // prefix sums of the heights
    for (let k = 0; k < n; k++) sum[k + 1] = sum[k] + y[k];
    const ys = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const lo = Math.max(0, k - H_SMOOTH), hi = Math.min(n, k + H_SMOOTH + 1);
      ys[k] = (sum[hi] - sum[lo]) / (hi - lo);
    }
    this.ys = ys;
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
  /** train number (trips of route type rail) */
  number?: string;
  /** the stop at each (s, arr, dep), when the bundle has stops */
  stops?: Stop[];
  /** m: a vehicle this close to a stop counts as standing at it (trains stop anywhere along a platform) */
  readonly stopZone: number;

  constructor(id: string, routeId: string, route: RouteInfo, dir: number, line: Polyline, headsign: string, flat: number[]) {
    this.id = id; this.routeId = routeId; this.route = route; this.dir = dir; this.line = line; this.headsign = headsign;
    this.stopZone = route.t === 2 ? 250 : 10;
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

  /** Timetable times at which the trip is at distance x (inverse of sAt): [arrival, departure]
   *  when x is at a stop (first stop: until departure, last stop: from arrival), else one time.
   *  Trains never leave before their departure time, so for them a stop covers [-inf, departure]. */
  timesAt(x: number): [number, number] {
    const { s, arr, dep } = this;
    const n = s.length;
    if (x <= s[0]) return [-Infinity, dep[0]];
    if (x >= s[n - 1]) return [arr[n - 1], Infinity];
    const k = this.stopIndexAt(x);
    if (k >= 0) return [k === 0 || this.route.t === 2 ? -Infinity : arr[k], k === n - 1 ? Infinity : dep[k]];
    const [lo, hi] = this.around(x);
    const u = (x - s[lo]) / Math.max(1e-6, s[hi] - s[lo]);
    const t = dep[lo] + invEase(u) * (arr[hi] - dep[lo]);
    return [t, t];
  }

  /** The stop a vehicle at distance x stands at (within stopZone, the nearer of the two around it), or -1.
   *  Only stops inside the scene count (stops outside it have s < 0 or s > length). */
  stopIndexAt(x: number): number {
    const s = this.s;
    const [lo, hi] = this.around(x);
    const at = (k: number) => s[k] >= 0 && s[k] <= this.line.length && Math.abs(x - s[k]) < this.stopZone;
    for (const k of x - s[lo] <= s[hi] - x ? [lo, hi] : [hi, lo]) if (at(k)) return k;
    return -1;
  }

  /** The stops just before and after distance x: [last with s <= x, the next] (clamped to the ends). */
  private around(x: number): [number, number] {
    const s = this.s;
    let lo = 0, hi = s.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= x) lo = m; else hi = m; }
    return [lo, hi];
  }

  /** Delay (s) of a vehicle seen at distance x at timetable time `when`. At a stop it is on time
   *  while the timetable has it standing there, otherwise late/early by the gap to that window. */
  delayAt(x: number, when: number): number {
    const [a, b] = this.timesAt(x);
    return when - Math.max(a, Math.min(b, when));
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
  /** train number -> its trips today (a number can run twice: last night past midnight, and tonight) */
  trains: Map<string, Trip[]>;
  /** stops and stations inside the scene (empty without stops in the bundle) */
  stopGroups: StopGroup[];
  /** every (trip, index into its stops) that calls at a stop */
  visits: Map<Stop, [Trip, number][]>;
  toScene: (lat: number, lon: number) => { x: number; z: number };
}

/** The mode of a route, by its GTFS type. */
export const modeOf = (r?: RouteInfo): StopMode => (r?.t === 0 ? 'tram' : r?.t === 2 ? 'train' : 'bus');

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

/** "Utrecht, CS Centrumzijde (A1)" -> "Utrecht, CS Centrumzijde" */
export const stopGroupKey = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '');

function groupStops(trips: Map<string, Trip>) {
  const visits = new Map<Stop, [Trip, number][]>();
  for (const t of trips.values()) {
    t.stops?.forEach((st, i) => {
      const list = visits.get(st);
      if (list) list.push([t, i]); else visits.set(st, [[t, i]]);
    });
  }
  const byName = new Map<string, Stop[]>();
  const modesAt = new Map<Stop, Set<StopMode>>();
  for (const [st, list] of visits) {
    if (Math.abs(st.x) > SCENE_HALF || Math.abs(st.z) > SCENE_HALF) continue;
    const name = stopGroupKey(st.name);
    const same = byName.get(name);
    if (same) same.push(st); else byName.set(name, [st]);
    modesAt.set(st, new Set(list.map(([t]): StopMode => (t.route.t === 0 ? 'tram' : t.route.t === 2 ? 'train' : 'bus'))));
  }
  const ORDER: StopMode[] = ['bus', 'tram', 'train'];
  const modesOf = (stops: Stop[]) => ORDER.filter((m) => stops.some((st) => modesAt.get(st)!.has(m)));
  const groups: StopGroup[] = [];
  for (const [name, stops] of byName) {
    // parts: stops within PART_GAP of each other; parts with the same modes stay together (the bus stops
    // on both sides of a road are one board)
    let parts: Stop[][] = [];
    for (const st of stops) {
      const near = parts.filter((p) => p.some((o) => Math.hypot(o.x - st.x, o.z - st.z) <= PART_GAP));
      parts = [...parts.filter((p) => !near.includes(p)), [st, ...near.flat()]];
    }
    const byModes = new Map<string, Stop[]>();
    for (const p of parts) {
      const k = modesOf(p).join(', ');
      byModes.set(k, [...(byModes.get(k) ?? []), ...p]);
    }
    for (const [k, part] of byModes) {
      const modes = modesOf(part);
      groups.push({
        key: byModes.size > 1 ? `${name} (${k})` : name, name, stops: part, modes, rail: modes.includes('train'),
        x: part.reduce((a, st) => a + st.x, 0) / part.length,
        z: part.reduce((a, st) => a + st.z, 0) / part.length,
      });
    }
  }
  return { stopGroups: groups, visits };
}

export function fromDay(d: DayBundle): Network {
  const lines = d.shapes.map((s) => new Polyline(s));
  const trips = new Map<string, Trip>();
  const routeLines = new Map<string, Map<number, Polyline[]>>();
  const heads = new Map<string, string>();
  const stops: Stop[] = (d.stops ?? []).map(([name, x, z, platform]) => ({ name, x, z, platform }));
  for (const [id, [rid, dir, si, hi, flat, sidx]] of Object.entries(d.trips)) {
    const route = d.routes[rid];
    if (!route || flat.length < 6) continue;
    const trip = new Trip(id, rid, route, dir, lines[si], d.heads[hi], flat);
    if (sidx?.length === trip.s.length && stops.length) trip.stops = sidx.map((k) => stops[k]);
    trips.set(id, trip);
    lines[si].mode ??= modeOf(route);
    addLine(routeLines, rid, dir, lines[si]);
    if (!heads.has(`${rid}:${dir}`)) heads.set(`${rid}:${dir}`, d.heads[hi]);
  }
  for (const k of d.rail) if (lines[k]) lines[k].mode = 'train';
  const trains = new Map<string, Trip[]>();
  for (const [nr, ids] of Object.entries(d.trains ?? {})) {
    const list = ids.map((id) => trips.get(id)).filter((t): t is Trip => !!t);
    for (const t of list) t.number = nr;
    if (list.length) trains.set(nr, list);
  }
  const { stopGroups, visits } = groupStops(trips);
  return {
    date: d.date, routes: d.routes, lines, routeLines, heads, rail: dedupeRail(lines, d.rail), trips,
    tripsByStart: [...trips.values()].sort((a, b) => a.start - b.start), trains, toScene: makeGeo(d.geo),
    stopGroups, visits,
  };
}

export function fromStatic(t: StaticTransit): Network {
  const lines = t.shapes.map((s) => new Polyline(s));
  const routeLines = new Map<string, Map<number, Polyline[]>>();
  const heads = new Map<string, string>();
  for (const [rid, r] of Object.entries(t.routes)) {
    for (const [d, [idxs, head]] of Object.entries(r.dirs)) {
      for (const k of idxs) { lines[k].mode ??= modeOf(r); addLine(routeLines, rid, Number(d), lines[k]); }
      heads.set(`${rid}:${d}`, head);
    }
  }
  for (const k of t.rail) if (lines[k]) lines[k].mode = 'train';
  return {
    routes: t.routes, lines, routeLines, heads, rail: dedupeRail(lines, t.rail),
    trips: new Map(), tripsByStart: [], trains: new Map(), toScene: makeGeo(t.geo),
    stopGroups: [], visits: new Map(),
  };
}
