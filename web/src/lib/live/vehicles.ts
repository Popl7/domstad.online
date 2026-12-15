import {
  BoxGeometry, BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, GreaterDepth, Group,
  Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial,
  Quaternion, Sphere, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { passesFilter, stats, ui, type Mode, type Seat } from '../state.svelte';
import { tr } from '../i18n.svelte';
import { amsClock } from './clock';
import {
  MAX_CARS, TRAM_CONSIST, TRAM_MODEL, TRAM_SPLIT, busConsist, busText, busType, consistLength, consistOf, unitStarts,
} from './fleet';
import { LIVERIES, PARTS, liveryColors, liveryIndex, liveryOf, liveryStyle, type Livery } from './livery';
import {
  HeightGrid, fromDay, fromStatic, modeOf, Polyline, type Network, type RouteInfo, type Stop, type StopGroup, type Trip,
} from './transit';
import { VehicleLights } from './vehicleLights';
import { dataPath, tileIndex } from '../area';

const POLL_MS = 5_000;         // the relay rewrites vehicles.json every 5 s (the Worker cron every 30 s)
const ECO_POLL_MS = 15_000;    // in eco mode: about one fix per vehicle per poll (KV6 sends one ~every 15 s)
const REFRESH_S = 15;          // s: usual gap between two fixes of one vehicle (KV6: ~15 s)
// vehicles.json is rewritten every 5 s by the relay, every 30 s by the Worker cron: a file whose `t` has not changed
// for this long means both are down (the file itself stays served, so the fetch succeeds)
const STALE_S = 120;
const VANISH_MS = 75_000;      // drop a live vehicle that has been missing from the feed this long
const RECKON_AHEAD = 40;       // s: a train without timetable keeps going at its speed this long past its fix
const RECKON_EASE = 8;         // s: dead-reckoning corrections are spread over this long
const SNAP_MAX = 90;          // m: a fix farther than this from every candidate line moves freely
const TRIP_SNAP = 120;        // m: a fix farther than this from its trip's line doesn't update the delay
const TRIP_SNAP_RAIL = 200;   // m: same for trains (many parallel tracks around Utrecht Centraal)
const DELAY_EASE = 0.5;       // s of delay correction per second (keeps vehicles moving forward)
const DELAY_SNAP = 150;       // s: larger corrections jump instead of easing
// A timetable-driven train is never drawn farther than it can have come since its last fix: standing
// (below STAND_KMH) it stays there, moving it gets its speed plus room to accelerate. Older fixes don't hold it.
const HOLD_AGE = 60;          // s: a fix older than this no longer holds the train back
const STAND_KMH = 3;          // km/h: a fix this slow means standing
const STAND_SLACK = 5;        // m a standing train may still be drawn past its fix
const HOLD_ACCEL = 0.7;       // m/s²: room for a moving train to speed up after its fix
const HOLD_SLACK = 30;        // m extra for a moving train (GPS and snapping to the track)
const BOARD_TRUST = 30;       // s: a train seen standing this long after NS's expected departure is held anyway
const LATE = 180;             // s: a live vehicle this late counts as late in the chips
const CULL_MARGIN = 60;       // m around a vehicle that still counts as in view: its beam, a long shadow
/** riding along: eye height above the road (m), and how far ahead the view direction is taken from */
const EYE: Record<Mode, number> = { bus: 1.9, tram: 2.0, train: 2.5 };
const LOOK_AHEAD = 12, LOOK_BEHIND = 2;
const CAR_GAP = 0.8;          // m between two cars
/** m extra where one unit or tram ends and the next begins (their cabs face each other) */
const COUPLER_GAP: Record<Mode, number> = { bus: 0, tram: 0.5, train: 0.4 };
const TRAM_BREAKS = [TRAM_SPLIT], NO_BREAKS: number[] = [];
/** m a cab end leans back over the car's height: a tram's sloped nose and tail */
const CAB_RAKE: Record<Mode, number> = { bus: 0, tram: 0.9, train: 1.6 };
const SECTION_GAP = 0.3;      // m between the sections of an articulated bus or tram (the bellows)
const gapOf = (mode: Mode) => (mode === 'train' ? CAR_GAP : SECTION_GAP);
// Two train numbers on one physical train, matched on position (when they share no unit): both moving
// at least COUPLE_SPEED km/h, speeds within 5 km/h, headings within 15°, on the same track (lateral
// offset at most 3 m), for two polls in a row. Once matched they stay one train while within reach.
const COUPLE_SPEED = 20;
// Where vehicles.json / day-*.json live: the R2 data domain in production, the Worker as fallback.
const DATA_BASES = [import.meta.env.VITE_DATA_BASE, '/api'].filter(Boolean) as string[];

const OPERATORS: Record<string, string> = {
  CXX: 'U-OV (Transdev)', UOV: 'U-OV', QBUZZ: 'Qbuzz', KEOLIS: 'Keolis (Syntus)', ARR: 'Arriva', EBS: 'EBS', GVB: 'GVB',
  'BRAVO:ARR': 'Arriva', NS: 'NS', NSI: 'NS International',
};
const operatorName = (code?: string) => (code ? OPERATORS[code] ?? code : '–');

interface ApiVehicle {
  id: string; src: 'ov' | 'kv6' | 'ns'; la: number; lo: number; ts: number;
  tr?: string; r?: string; d?: number; l?: string; tt?: string; sp?: number; b?: number;
  p?: number; // punctuality in s (kv6)
  u?: string[]; // NS unit (train set) numbers in consist order (relay only)
}

export interface LiveVehicle {
  id: string;
  mode: Mode;
  /** live = realtime positions; scheduled = timetable only (no realtime for this trip) */
  live: boolean;
  // timetable-driven
  trip?: Trip;
  delay: number;
  delayTarget: number;
  // free movement (no timetable): glide along a snapped line or straight towards the fix
  line?: Polyline;
  dir: 1 | -1;
  /** distance along the line it is drawn on (the trip's line when it has a trip) */
  s: number;
  sTarget: number; rate: number;
  fixS: number;                 // s of the last fix on `line`
  corr: number; corrT: number;  // dead reckoning: extra m/s for corrT more seconds
  fx: number; fz: number; vx: number; vz: number;
  // pose
  x: number; y: number; z: number; h: number;
  visible: boolean;
  /** in the scene, but hidden by the mode or line filter (not drawn, not clickable) */
  filtered: boolean;
  seen: number;
  fixTs: number;
  // display
  route?: RouteInfo;
  headsign?: string;
  label?: string;
  trainType?: string;
  speed?: number;
  operator?: string;
  livery: Livery;
  /** bus model and length, from the fleet number */
  model?: string;
  // NS trains
  /** this train number's own units (relay), front first */
  units?: string[];
  /** the units of the whole train drawn, with any coupled train numbers' units */
  stock?: string[];
  /** car (or bus section) pitches in m, front first; undefined: SPEC */
  consist?: number[];
  /** indices of the cars that start a new unit (or tram); undefined: a tram's usual set, else none */
  breaks?: number[];
  /** other train numbers running in this train */
  coupled?: string[];
  /** id of the vehicle this train number is drawn with (it is coupled to it) */
  partOf?: string;
  /** the last raw fix */
  fix?: { la: number; lo: number; ts: number; sp?: number; b?: number };
  /** a timetable-driven train's last fix on its trip's line: distance along it, time (unix s), speed (km/h) */
  hold?: { s: number; ts: number; sp: number };
}

/** A stop still ahead of a vehicle (or the one it stands at), with the time it is expected there. */
export interface NextStop {
  stop: Stop;
  /** expected arrival (departure when standing there), seconds after midnight: timetable + delay */
  time: number;
  /** standing at it now */
  here: boolean;
}

/** A departure from a stop or station: timetable time, and the delay when a live vehicle runs the trip. */
export interface Departure {
  trip: Trip;
  stop: Stop;
  /** expected departure, seconds after midnight of the service day */
  time: number;
  /** s from now until `time` */
  in: number;
  /** s; null without realtime for this trip */
  delay: number | null;
  cancelled: boolean;
  /** platform (track for trains) the train leaves from now: NS's, when it differs from the timetable's */
  platform?: string;
  platformChanged?: boolean;
  /** NS has cut the train short: where it ends now */
  endsAt?: string;
  /** a replacement bus runs instead of the train */
  bus?: boolean;
  /** the vehicle running it, when it is in view */
  vid?: string;
}

/** One departure from NS's departure boards (relay: DVS), at a station of the scene. */
interface ApiDeparture {
  n: string;   // train number
  s: string;   // station code
  p: number;   // planned departure, epoch s
  a: number;   // actual (expected) departure, epoch s
  pp?: string; // planned platform
  ap?: string; // actual platform
  de?: string; // end destination when it differs from the planned one
  bus?: boolean;
}

/** DVS station codes of the stations in the scene, by the name of their rail stops */
const STATION_CODE: Record<string, string> = {
  'Utrecht Centraal': 'UT', 'Utrecht Overvecht': 'UTO', 'Utrecht Zuilen': 'UTZL',
  'Utrecht Vaartsche Rijn': 'UTVR', 'Utrecht Lunetten': 'UTLN',
};
/** s: a DVS planned departure farther than this from the timetable's is another run of that number */
const DVS_MATCH = 120;

export const SPEC: Record<Mode, { cars: number; len: number; w: number; h: number }> = {
  bus: { cars: 1, len: 12, w: 2.55, h: 3.1 },
  tram: { cars: 2, len: 15.5, w: 2.65, h: 3.5 },
  train: { cars: 4, len: 26, w: 2.9, h: 4.1 },
};
/** m from the middle of a vehicle's first car to its nose (ahead) and to its tail (behind) */
export function vehicleSpan(v: LiveVehicle): { ahead: number; behind: number } {
  const gap = gapOf(v.mode);
  const pitches = pitchesOf(v);
  const ahead = (pitches[0] - gap) / 2;
  return { ahead, behind: pitches.reduce((a, b) => a + b, 0) - gap - ahead };
}
/** without a known consist: every tram as the usual coupled set, other modes as in SPEC */
const DEFAULT_PITCHES = Object.fromEntries((['bus', 'tram', 'train'] as Mode[]).map((m) =>
  [m, m === 'tram' ? TRAM_CONSIST : Array<number>(SPEC[m].cars).fill(SPEC[m].len + gapOf(m))])) as Record<Mode, number[]>;
/** car (or section) pitches of a vehicle, front first */
const pitchesOf = (v: LiveVehicle) => v.consist ?? DEFAULT_PITCHES[v.mode];
const MAX_INSTANCES = { bus: 3000, tram: 600, train: 3000 }; // cars (or sections): room for a 20 x 20 km map

/** One car, built from the parts a livery colours (livery.ts PARTS); +z is the nose. */
function carGeometry(mode: Mode, len: number, w: number, h: number): BufferGeometry {
  const floor = 0.45, skirtTop = floor + (h - floor) * 0.18, glassLo = h * 0.47, glassHi = h * 0.77;
  const box = (bw: number, y0: number, y1: number, bl: number, z = 0) =>
    new BoxGeometry(bw, y1 - y0, bl).translate(0, (y0 + y1) / 2, z);
  const part = (g: BoxGeometry, p: (typeof PARTS)[number]) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('part', new Float32BufferAttribute(new Float32Array(n).fill(PARTS.indexOf(p)), 1));
    return g;
  };
  // the window row: a livery-coloured band with the dark glass in it, over the whole car length so
  // it reads as one row along a train; and dark panes on the nose and tail
  // a tram's cab end, as on the Urbos: a tall windscreen in a yellow frame over a charcoal panel
  const tram = mode === 'tram';
  const bandPad = 0.15, paneInset = tram ? 0.25 : 0.2;
  const endLo = tram ? glassLo - 0.1 : floor;
  const screenLo = tram ? glassLo - 0.05 : glassLo, screenHi = tram ? h - 0.2 : glassHi;
  const g = mergeGeometries([
    part(box(w, floor, skirtTop, len), 'skirt'),
    part(box(w, skirtTop, glassHi, len), 'body'),
    part(box(w + 0.03, glassLo - bandPad, glassHi + bandPad, len), 'band'),
    part(box(w + 0.06, glassLo, glassHi, len), 'glass'),
    part(box(w, glassHi, h, len), 'upper'),
    part(box(w * 0.7, h, h + 0.3, len * 0.6), 'roof'),
    part(box(w + 0.02, endLo, glassHi, 0.08, len / 2), 'ends'),
    part(box(w + 0.02, endLo, glassHi, 0.08, -len / 2), 'ends'),
    part(box(w - 2 * paneInset, screenLo, screenHi, 0.1, len / 2 + 0.01), 'screen'),
    part(box(w - 2 * paneInset, screenLo, screenHi, 0.1, -len / 2 - 0.01), 'screen'),
  ])!;
  // the vertices of the two end faces (not the roof, which stops short): they lean back on a cab end
  const pos = g.getAttribute('position');
  const end = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) end[i] = Math.abs(pos.getZ(i)) > len * 0.4 ? 1 / (h - floor) : 0;
  g.setAttribute('end', new Float32BufferAttribute(end, 1));
  return g;
}

/** Lambert, with each vertex coloured by its part in the instance's livery. */
function liveryMaterial() {
  const m = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const n = LIVERIES.length * PARTS.length;
  m.onBeforeCompile = (s) => {
    s.uniforms.uLivery = { value: liveryColors() };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute float part;
attribute float end; // on the end faces: 1 / the car's height above the floor, else 0
attribute float livery; // livery index
attribute vec2 cab;     // 0, or 1 + the rake in m when this car has a cab at its nose / tail: only those get a windscreen and end colour, and lean back
uniform vec3 uLivery[${n}];`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  float rake = (position.z > 0.0 ? cab.x : cab.y) - 1.0;
  if (rake > 0.0 && end > 0.0) { // the end faces of a cab: lean back towards the top
    transformed.z -= sign(position.z) * rake / length(instanceMatrix[2].xyz) * clamp((position.y - 0.45) * end, 0.0, 1.0);
  }`)
      .replace('#include <color_vertex>', `float p = floor(part + 0.5);
  if ((p == ${PARTS.indexOf('ends')}.0 || p == ${PARTS.indexOf('screen')}.0) && (position.z > 0.0 ? cab.x : cab.y) < 0.5) p = ${PARTS.indexOf('body')}.0;
  vColor = vec4(uLivery[int(livery + 0.5) * ${PARTS.length} + int(p)], 1.0);`);
  };
  m.customProgramCacheKey = () => 'vehicle-livery';
  return m;
}

// Index into DATA_BASES of the base that last answered; tried first next time.
let goodBase = 0;
/** Fetch a data file from the first base that answers (the R2 data domain, else the Worker). */
export async function fetchFirst(path: string): Promise<Response> {
  let last: unknown;
  const order = [goodBase, ...DATA_BASES.keys()].filter((v, i, a) => a.indexOf(v) === i);
  for (const i of order) {
    // Give up on a base that doesn't answer (headers) within 6 s, e.g. a misconfigured
    // data domain that accepts the connection but never responds; then try the next one.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(`${DATA_BASES[i]}/${path}`, { cache: 'no-cache', signal: ctl.signal });
      clearTimeout(timer);
      if (r.ok) { goodBase = i; return r; }
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; }
  }
  throw last;
}

export class VehicleManager {
  group = new Group();
  vehicles = new Map<string, LiveVehicle>();
  meshes = {} as Record<Mode, InstancedMesh>;
  private instanceOwner: Record<Mode, string[]> = { bus: [], tram: [], train: [] };
  private net?: Network;
  private netDate = '';
  private lastT = 0;   // `t` of the last vehicles.json, and when (performance.now) it was first seen: clock-independent staleness
  private lastTAt = 0;
  private everLive = new Set<string>(); // trip ids that had realtime this session
  private cancelled = new Set<string>(); // trip ids the operator cancelled (KV17, via the relay)
  private dvs = new Map<string, ApiDeparture[]>(); // NS departure boards (via the relay), by "train@station"
  private timer?: ReturnType<typeof setInterval>;
  private pollMs = POLL_MS;
  private started = false;
  private idle = false;
  private schedTimer = 0;
  readonly material = liveryMaterial();
  private liveryAttr = {} as Record<Mode, InstancedBufferAttribute>;
  private cabAttr = {} as Record<Mode, InstancedBufferAttribute>;
  /** The selected vehicle drawn again where something stands in front of it (a roof, a building):
   *  GreaterDepth only passes where the depth buffer already holds something nearer. */
  private xray = {} as Record<Mode, InstancedMesh>;
  private xrayMat = new MeshBasicMaterial({
    transparent: true, opacity: 0.55, depthWrite: false, depthFunc: GreaterDepth,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, // never "behind" itself
  });
  /** m from the camera to what it looks at (set by the scene each frame): signs and shadows are sized by it */
  viewDist = 1000;
  /** what the camera sees, a little wider (set by the scene each frame): vehicles outside it keep moving,
   *  but get no cars, or lights placed. The default (all planes zero) lets everything through. */
  readonly view = new Frustum();
  private bounds = new Sphere();
  /** the vehicle ridden along in (ride.ts): not drawn, you sit inside it */
  riding: string | undefined;
  /** riding along: where your eyes are. Another vehicle's car around them is not drawn either (two
   *  buses reported at the same stop overlap, and you'd sit inside the other one). */
  eye: Vector3 | undefined;
  /** head and tail lights, and the beam ahead at night */
  readonly lights = new VehicleLights();

  constructor() {
    this.group.name = 'vehicles';
    for (const mode of ['bus', 'tram', 'train'] as Mode[]) {
      const sp = SPEC[mode];
      const m = new InstancedMesh(carGeometry(mode, sp.len, sp.w, sp.h), this.material, MAX_INSTANCES[mode]);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      m.userData.mode = mode;
      const attr = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES[mode]), 1);
      attr.setUsage(DynamicDrawUsage);
      m.geometry.setAttribute('livery', attr);
      this.liveryAttr[mode] = attr;
      const cab = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES[mode] * 2), 2);
      cab.setUsage(DynamicDrawUsage);
      m.geometry.setAttribute('cab', cab);
      this.cabAttr[mode] = cab;
      this.meshes[mode] = m;
      this.group.add(m);
      const x = new InstancedMesh(m.geometry, this.xrayMat, { bus: 3, tram: TRAM_CONSIST.length, train: MAX_CARS }[mode]);
      x.instanceMatrix.setUsage(DynamicDrawUsage);
      x.count = 0;
      x.frustumCulled = false;
      x.renderOrder = 6;
      this.xray[mode] = x;
      this.group.add(x);
    }
    this.group.add(this.lights.group);
  }

  async start() {
    await this.loadNetwork();
    await this.poll();
    this.started = true;
    document.addEventListener('visibilitychange', this.onVisibility);
    this.onVisibility();
  }

  stop() {
    this.started = false;
    document.removeEventListener('visibilitychange', this.onVisibility);
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Eco mode polls less often. */
  setEco(on: boolean) {
    const ms = on ? ECO_POLL_MS : POLL_MS;
    if (ms === this.pollMs) return;
    this.pollMs = ms;
    if (!this.timer) return; // not started, or the tab is hidden: onVisibility picks it up
    clearInterval(this.timer);
    this.timer = undefined;
    this.onVisibility();
  }

  /** Nobody has touched the page for a while (idle.ts): stop polling until they do. */
  setIdle(on: boolean) {
    if (on === this.idle) return;
    this.idle = on;
    if (this.started) this.onVisibility();
  }

  /** Poll only while the tab is visible and not idle; catch up at once when it is back. */
  private onVisibility = () => {
    if (document.hidden || this.idle) {
      clearInterval(this.timer);
      this.timer = undefined;
    } else if (!this.timer) {
      if (stats.updated && Date.now() - stats.updated > this.pollMs) this.poll();
      this.timer = setInterval(() => this.poll(), this.pollMs);
    }
  };

  /** A vehicle by id; a timetable-only id (`sched:<trip>`) also finds the live vehicle that took over its trip. */
  find(id: string): LiveVehicle | undefined {
    const v = this.vehicles.get(id);
    if (v?.partOf) return this.vehicles.get(v.partOf) ?? v;
    if (v || !id.startsWith('sched:')) return v;
    const trip = id.slice(6);
    for (const w of this.vehicles.values()) if (w.trip?.id === trip) return w;
  }

  get timetable() { return !!this.net?.trips.size; }

  /** The stops a vehicle has yet to reach (the stop it stands at first), from its trip. */
  nextStops(v: LiveVehicle): NextStop[] {
    const trip = v.trip;
    if (!trip?.stops) return [];
    const t = this.serviceSec() - v.delay;
    const n = trip.s.length, out: NextStop[] = [];
    for (let i = 0; i < n; i++) {
      if (trip.dep[i] < t && i < n - 1) continue; // left it
      const here = i === 0 ? t < trip.dep[0] : trip.arr[i] <= t;
      out.push({ stop: trip.stops[i], time: (here && i < n - 1 ? trip.dep[i] : trip.arr[i]) + v.delay, here });
    }
    return out;
  }

  /** The line a vehicle drives along and, with a trip, its stops on that line (distance s along it). */
  routeOf(v: LiveVehicle): { line: Polyline; stops: number[] } | undefined {
    if (v.trip) {
      const line = v.trip.line;
      return { line, stops: v.trip.stops ? [...v.trip.s].filter((s) => s >= 0 && s <= line.length) : [] };
    }
    return v.line ? { line: v.line, stops: [] } : undefined;
  }

  private heights?: Promise<HeightGrid | undefined>;
  private grid?: HeightGrid;

  /** Ground heights (pipeline/terrain.py); without them vehicles drive at y = 0. */
  private loadHeights() {
    this.heights ??= HeightGrid.load(dataPath('heights.bin.gz')).catch(() => undefined);
    return this.heights;
  }

  /** Today's timetable bundle; falls back to the static route file (no timetable). */
  private async loadNetwork() {
    const { ymd } = amsClock();
    await tileIndex.catch(() => undefined); // the map's extent (SCENE_HALF) is needed to place the stops
    try {
      this.net = fromDay(await (await fetchFirst(`day-${ymd}.json`)).json());
      this.netDate = ymd;
    } catch {
      if (!this.net) this.net = fromStatic(await (await fetch(dataPath('transit.json'))).json());
      this.netDate = ymd; // don't retry every poll; next try is after midnight
      stats.error = tr().noTimetable;
    }
    this.grid = await this.loadHeights();
    if (this.grid) for (const l of this.net.lines) l.setHeights(this.grid);
    // vehicles tied to the old day's trips are rebuilt from the new bundle
    for (const [id, v] of this.vehicles) if (v.trip) this.vehicles.delete(id);
    this.onNetwork?.();
  }

  /** Called whenever a (new day's) timetable is in. */
  onNetwork?: () => void;
  get network() { return this.net; }
  /** Ground height (0 until the height grid is in). */
  ground(x: number, z: number) { return this.grid?.ground(x, z) ?? 0; }
  /** Resolves once ground() knows the heights (or they failed to load: then it stays 0). */
  async groundReady() { this.grid ??= await this.loadHeights(); }

  /** The next departures from a stop or station within `window` seconds, soonest first. A trip's last
   *  stop is an arrival, not a departure. Live trips count with their delay. */
  departures(group: StopGroup, window = 3600, max = 12): Departure[] {
    const net = this.net;
    if (!net) return [];
    const sec = this.serviceSec();
    const running = new Map<string, LiveVehicle>();
    for (const v of this.vehicles.values()) {
      if (v.trip && (v.live || !running.has(v.trip.id))) running.set(v.trip.id, v);
    }
    const out: Departure[] = [], seen = new Set<string>();
    for (const stop of group.stops) {
      for (const [trip, i] of net.visits.get(stop) ?? []) {
        if (i === trip.s.length - 1) continue;
        const v = running.get(trip.id);
        const board = this.board(trip, stop, trip.dep[i]);
        // NS's own delay when its departure board has the train; else ours from its GPS position
        const delay = board ? board.a - board.p : v?.live ? Math.round(v.delay) : null;
        const time = trip.dep[i] + (delay ?? 0);
        if (time < sec - 30 || time > sec + window) continue;
        const key = `${trip.id}`;
        if (seen.has(key)) continue; // a loop line calling twice: the first call only
        seen.add(key);
        out.push({
          trip, stop, time, in: time - sec, delay, cancelled: this.cancelled.has(trip.id), vid: v?.visible ? v.id : undefined,
          platform: board?.ap ?? undefined, platformChanged: !!board?.ap && !!board.pp && board.ap !== board.pp,
          endsAt: board?.de, bus: board?.bus,
        });
      }
    }
    return out.sort((a, b) => a.time - b.time).slice(0, max);
  }

  /** NS's departure board entry for a train's call at a station of the scene: same train number and the
   *  planned departure `dep` (s after midnight of the service day) it has in the timetable. */
  private board(trip: Trip, stop: Stop, dep: number): ApiDeparture | undefined {
    const code = STATION_CODE[stop.name];
    if (!code || trip.route.t !== 2) return undefined;
    return this.dvs.get(`${trip.number}@${code}`)?.find((d) => Math.abs(this.serviceSecAt(d.p * 1000) - dep) <= DVS_MATCH);
  }

  private async poll() {
    try {
      if (amsClock().ymd !== this.netDate) await this.loadNetwork();
      const body: { t: number; v: ApiVehicle[]; x?: string[]; d?: ApiDeparture[]; errors?: string[] } =
        await (await fetchFirst('vehicles.json')).json();
      this.cancelled = new Set(body.x ?? []);
      this.dvs = new Map();
      for (const d of body.d ?? []) {
        const key = `${d.n}@${d.s}`;
        this.dvs.set(key, [...(this.dvs.get(key) ?? []), d]);
      }
      const now = performance.now();
      stats.updated = Date.now();
      stats.dataAge = Math.max(0, Math.round(Date.now() / 1000 - body.t));
      if (body.t !== this.lastT) { this.lastT = body.t; this.lastTAt = now; }
      // old data: the same file for STALE_S seconds, or (a first look) one that is minutes old by this clock
      const frozen = Math.round((now - this.lastTAt) / 1000);
      const stale = frozen > STALE_S || stats.dataAge > 5 * STALE_S;
      // An old file's vehicles are not believed: they would stand at their last fix (or wait at a terminus)
      // for as long as the file stays old. The timetable takes over until fresh data comes in.
      if (stale) this.retireLive();
      else for (const a of body.v) this.ingest(a, now);
      for (const [id, v] of this.vehicles) if (v.live && now - v.seen > VANISH_MS) this.vehicles.delete(id);
      this.couple();
      stats.error = body.errors?.length ? body.errors.join('; ') : stale ? tr().stale(Math.max(frozen, stats.dataAge)) : '';
    } catch (e) {
      stats.error = tr().unreachable((e as Error).message);
    }
  }

  private ingest(a: ApiVehicle, now: number) {
    const net = this.net!;
    const route = a.r ? net.routes[a.r] : undefined;
    const mode: Mode = a.src === 'ns' ? 'train' : modeOf(route);
    const p = net.toScene(a.la, a.lo);
    // Buses carry their GTFS trip; NS trains are matched to theirs by train number.
    const trip = a.tr ? net.trips.get(a.tr) : a.src === 'ns' && a.l ? this.trainTrip(a.l) : undefined;

    let v = this.vehicles.get(a.id);
    const isNew = !v;
    if (!v) {
      v = {
        id: a.id, mode, live: true, delay: 0, delayTarget: 0, dir: 1, s: 0, sTarget: 0, rate: 0,
        fixS: 0, corr: 0, corrT: 0, fx: p.x, fz: p.z, vx: 0, vz: 0, x: p.x, y: 0, z: p.z, h: 0, visible: true, filtered: false, seen: now, fixTs: 0,
        livery: 'generic',
      };
      this.vehicles.set(a.id, v);
    }
    const sameFix = !isNew && a.ts <= v.fixTs;
    const prevFix = v.fixTs;
    v.seen = now;
    v.fixTs = a.ts;
    v.route = route ?? trip?.route;
    v.label = a.l;
    v.trainType = a.tt;
    v.speed = a.sp;
    if (a.src === 'ns') {
      v.units = a.u;
      v.fix = { la: a.la, lo: a.lo, ts: a.ts, sp: a.sp, b: a.b };
    }
    const opCode = a.src === 'ns' ? 'NS' : a.id.split(':')[1];
    if (mode === 'bus') {
      const b = busType(opCode, a.l);
      v.consist = b && busConsist(b.len);
      v.model = b && busText(b);
    } else if (mode === 'tram') v.model = TRAM_MODEL;
    v.operator = operatorName(opCode);
    v.livery = liveryOf(v.mode, v.route, opCode, a.tt, v.units);
    if (sameFix) return;

    if (trip) {
      // Timetable-driven: the fix only tells us how late the vehicle is.
      this.everLive.add(trip.id);
      const sched = this.vehicles.get(`sched:${trip.id}`);
      if (sched) {
        this.vehicles.delete(sched.id);
        // keep following when realtime takes over the trip
        if (ui.selection?.kind === 'vehicle' && ui.selection.vid === sched.id) ui.selection = { kind: 'vehicle', vid: v.id };
      }
      const newTrip = v.trip !== trip;
      v.trip = trip;
      v.line = undefined;
      v.headsign = trip.headsign;
      const proj = trip.line.project(p.x, p.z);
      if (proj.d < (v.mode === 'train' ? TRIP_SNAP_RAIL : TRIP_SNAP)) {
        const fixSec = this.serviceSec() - (Date.now() / 1000 - a.ts);
        v.delayTarget = Math.max(-600, Math.min(3600, trip.delayAt(proj.s, fixSec)));
        if (isNew || newTrip) v.delay = sched ? sched.delay : v.delayTarget;
        v.hold = v.mode === 'train' && a.sp !== undefined ? { s: proj.s, ts: a.ts, sp: a.sp } : undefined;
      } else v.hold = undefined;
      return;
    }

    // No timetable for this vehicle (unmatched trains, unknown trip ids): glide between fixes.
    v.trip = undefined;
    v.headsign = a.r ? net.heads.get(`${a.r}:${a.d ?? 0}`) : undefined;
    const interval = isNew || !prevFix ? REFRESH_S : Math.min(90, Math.max(8, a.ts - prevFix));
    this.glide(v, a, p, isNew, interval);
  }

  /** pairs of train ids ("a|b") that matched on position in consecutive new fixes: how often, and the
   *  newest fix time then (a repeated fix doesn't count again) */
  private pairSeen = new Map<string, { n: number; ts: number }>();

  /** Group NS train numbers that are one physical train: they share a unit, or they move together
   *  (see COUPLE_SPEED). One number per group is drawn with all units; the others ride along (partOf). */
  private couple() {
    let trains = [...this.vehicles.values()].filter((v) => v.live && v.fix);
    // A train that turns round at its terminus reports under its next number, while NS keeps sending the
    // number it arrived under for a minute or two with a frozen fix: same units, older fix. That number is
    // the train's previous run, not a second train coupled to it: hidden, and not listed as coupled.
    const nextRun = new Map<LiveVehicle, LiveVehicle>();
    for (const v of trains) {
      if (!v.units?.length) continue;
      const w = trains.find((w) => w.fix!.ts > v.fix!.ts && v.units!.every((u) => w.units?.includes(u)));
      if (w) nextRun.set(v, w);
    }
    trains = trains.filter((v) => !nextRun.has(v));
    const root = new Map<string, string>(trains.map((v) => [v.id, v.id]));
    const find = (id: string): string => {
      const r = root.get(id)!;
      return r === id ? id : find(r);
    };
    const join = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) root.set(rb, ra); };

    const byUnit = new Map<string, string>();
    for (const v of trains) {
      for (const u of v.units ?? []) {
        const w = byUnit.get(u);
        if (w) join(w, v.id); else byUnit.set(u, v.id);
      }
    }
    const seen = new Map<string, { n: number; ts: number }>();
    for (let i = 0; i < trains.length; i++) {
      for (let j = i + 1; j < trains.length; j++) {
        const a = trains[i], b = trains[j], key = `${a.id}|${b.id}`;
        const before = this.pairSeen.get(key) ?? { n: 0, ts: 0 };
        if (!this.together(a, b, before.n >= 2)) continue;
        const ts = Math.max(a.fix!.ts, b.fix!.ts);
        const now = ts > before.ts ? { n: before.n + 1, ts } : before;
        seen.set(key, now);
        if (now.n >= 2) join(a.id, b.id);
      }
    }
    this.pairSeen = seen;

    const groups = new Map<string, LiveVehicle[]>();
    for (const v of trains) {
      const r = find(v.id);
      groups.set(r, [...(groups.get(r) ?? []), v]);
    }
    const sec = this.serviceSec();
    for (const g of groups.values()) {
      // the number whose timetable run is under way leads, then the one with most units
      const running = (v: LiveVehicle) => (v.trip && sec - v.delay >= v.trip.start && sec - v.delay <= v.trip.end ? 1 : 0);
      g.sort((a, b) => running(b) - running(a) || (b.units?.length ?? 0) - (a.units?.length ?? 0)
        || Number(a.label) - Number(b.label));
      const lead = g[0];
      // units front first: the lead's own, then the others' in order along the track
      const ref = lead.fix!, rad = ((ref.b ?? 0) * Math.PI) / 180, kx = 111320 * Math.cos((ref.la * Math.PI) / 180);
      const along = (v: LiveVehicle) => (v.fix!.lo - ref.lo) * kx * Math.sin(rad) + (v.fix!.la - ref.la) * 111320 * Math.cos(rad);
      const rest = g.slice(1).sort((a, b) => along(b) - along(a));
      const stock = [...new Set([lead, ...rest].flatMap((v) => v.units ?? []))];
      lead.partOf = undefined;
      lead.coupled = rest.length ? rest.map((v) => v.label ?? '') : undefined;
      lead.stock = stock.length ? stock : undefined;
      // without units (Worker fallback) a coupled train is drawn twice as long
      const unitList = stock.length ? stock : rest.length ? g.map(() => '') : undefined;
      lead.consist = unitList && consistOf(unitList);
      lead.breaks = unitList && unitStarts(unitList);
      for (const v of rest) {
        v.partOf = lead.id;
        v.coupled = v.stock = v.consist = v.breaks = undefined;
        if (ui.selection?.kind === 'vehicle' && ui.selection.vid === v.id) ui.selection = { kind: 'vehicle', vid: lead.id };
      }
    }
    for (const [v, w] of nextRun) {
      let next = w;
      while (nextRun.has(next)) next = nextRun.get(next)!;
      const lead = next.partOf ?? next.id;
      v.partOf = lead;
      v.coupled = v.stock = v.consist = v.breaks = undefined;
      if (ui.selection?.kind === 'vehicle' && ui.selection.vid === v.id) ui.selection = { kind: 'vehicle', vid: lead };
    }
  }

  /** Do two train numbers' fixes look like one train? `held`: they were one train before (looser). */
  private together(a: LiveVehicle, b: LiveVehicle, held: boolean) {
    const A = a.fix!, B = b.fix!;
    if (Math.abs(A.ts - B.ts) > 30) return false;
    const kx = 111320 * Math.cos((A.la * Math.PI) / 180);
    const dx = (B.lo - A.lo) * kx, dy = (B.la - A.la) * 111320;
    const len = (v: LiveVehicle) => (v.units?.length ? consistLength(v.units) : 107);
    const reach = len(a) + len(b) + (held ? 50 : 0);
    if (dx * dx + dy * dy > reach * reach) return false;
    const spA = A.sp ?? 0, spB = B.sp ?? 0;
    if (held && spA < 5 && spB < 5) return true; // standing together at a platform
    if (spA < COUPLE_SPEED || spB < COUPLE_SPEED || Math.abs(spA - spB) > 5 || A.b == null || B.b == null) return false;
    if (Math.abs(((A.b - B.b + 540) % 360) - 180) > 15) return false;
    const rad = (A.b * Math.PI) / 180;
    return Math.abs(dx * Math.cos(rad) - dy * Math.sin(rad)) <= (held ? 6 : 3);
  }

  /** Today's trip for a train number: the run under way now, or the nearest in time (within an hour). */
  private trainTrip(nr: string): Trip | undefined {
    const list = this.net?.trains.get(nr);
    if (!list) return undefined;
    const sec = this.serviceSec();
    let best: Trip | undefined, bestGap = 3600;
    for (const t of list) {
      const gap = sec < t.start ? t.start - sec : sec > t.end ? sec - t.end : 0;
      if (gap < bestGap) { best = t; bestGap = gap; }
    }
    return best;
  }

  private glide(v: LiveVehicle, a: ApiVehicle, p: { x: number; z: number }, isNew: boolean, interval: number) {
    const net = this.net!;
    const cands: [Polyline, number][] = [];
    const byDir = a.r ? net.routeLines.get(a.r) : undefined;
    if (byDir) for (const [d, ls] of byDir) for (const l of ls) cands.push([l, d === (a.d ?? 0) ? 0 : 20]);
    if (v.mode === 'train') for (const l of net.rail) cands.push([l, 10]);
    let line: Polyline | undefined, proj: { s: number; d: number } | undefined, reversed = false;
    if (v.line && cands.some(([l]) => l === v.line)) {
      const q = v.line.project(p.x, p.z);
      if (q.d < 25) { line = v.line; proj = q; }
    }
    if (!line) {
      let best = Infinity;
      for (const [l, pen] of cands) {
        const q = l.project(p.x, p.z);
        if (q.d + pen < best) { best = q.d + pen; line = l; proj = q; reversed = pen === 20; }
      }
    }
    if (!line || !proj || proj.d > SNAP_MAX) {
      v.line = undefined;
      v.corrT = 0;
      if (isNew) { v.x = p.x; v.z = p.z; }
      v.fx = p.x; v.fz = p.z;
      v.vx = (p.x - v.x) / interval; v.vz = (p.z - v.z) / interval;
      return;
    }
    // A train's reported speed keeps it moving between fixes (dead reckoning) instead of
    // stopping at its last known position until the next fix.
    const speed = v.mode === 'train' && (a.sp ?? 0) >= 5 ? a.sp! / 3.6 : 0;
    const age = Math.min(120, Math.max(0, Date.now() / 1000 - a.ts));
    if (line !== v.line || isNew) {
      v.line = line;
      v.s = v.sTarget = v.fixS = proj.s;
      v.rate = 0;
      v.corrT = 0;
      v.dir = reversed ? -1 : 1;
      if (v.mode === 'train' && a.b != null) {
        const pt = line.at(proj.s, { x: 0, z: 0, h: 0 });
        const shapeBearing = (Math.atan2(Math.sin(pt.h), -Math.cos(pt.h)) * 180) / Math.PI;
        const diff = Math.abs(((((a.b - shapeBearing) % 360) + 540) % 360) - 180);
        v.dir = diff > 90 ? -1 : 1;
      }
      if (speed) this.reckon(v, proj.s, speed, age, true);
      return;
    }
    const moved = proj.s - v.fixS;
    v.fixS = proj.s;
    if (Math.abs(moved) > 2000) { v.s = v.sTarget = proj.s; v.rate = 0; v.corrT = 0; return; }
    if (Math.abs(moved) > 5) v.dir = moved > 0 ? 1 : -1;
    if (speed) { this.reckon(v, proj.s, speed, age, false); return; }
    v.corrT = 0;
    v.sTarget = proj.s;
    v.rate = (proj.s - v.s) / interval;
  }

  /** Dead reckoning: where a vehicle seen at s0 `age` seconds ago at `speed` m/s is now. Small
   *  errors are eased out over RECKON_EASE s; it then keeps going for RECKON_AHEAD s. */
  private reckon(v: LiveVehicle, s0: number, speed: number, age: number, snap: boolean) {
    const expected = s0 + v.dir * speed * age;
    const err = expected - v.s;
    if (snap || Math.abs(err) > 400) { v.s = expected; v.corrT = 0; }
    else { v.corr = err / RECKON_EASE; v.corrT = RECKON_EASE; }
    v.rate = v.dir * speed;
    v.sTarget = expected + v.dir * speed * RECKON_AHEAD;
  }

  /** The latest timetable time a held train may be drawn at: when the trip is at the farthest point it can
   *  have reached since its fix (at a stop: its departure there). Undefined once the fix is too old, or
   *  when NS's departure board says the train standing at a station has left by now. */
  private holdTime(trip: Trip, hold: { s: number; ts: number; sp: number }): number | undefined {
    const now = Date.now() / 1000, age = Math.max(0, now - hold.ts);
    if (age > HOLD_AGE) return undefined;
    if (hold.sp < STAND_KMH) {
      // Positions arrive 15–25 s late, so the last one before a train leaves still says standing. At a
      // station with a departure board, NS's expected departure decides when it goes, unless the train
      // was seen standing well after that (the board is behind).
      const leaves = this.expectedDeparture(trip, hold.s);
      if (leaves !== undefined && hold.ts < leaves + BOARD_TRUST) return now >= leaves ? undefined : trip.timesAt(hold.s)[1];
      return trip.timesAt(hold.s + STAND_SLACK)[1];
    }
    const reach = (hold.sp / 3.6) * age + 0.5 * HOLD_ACCEL * age * age + HOLD_SLACK;
    return trip.timesAt(hold.s + reach)[1];
  }

  /** NS's expected departure (epoch s) of a train from the station at distance x of its trip, when x is at
   *  one with a departure board and the board has the train. */
  private expectedDeparture(trip: Trip, x: number): number | undefined {
    const k = trip.stopIndexAt(x);
    const stop = k >= 0 ? trip.stops?.[k] : undefined;
    return stop ? this.board(trip, stop, trip.dep[k])?.a : undefined;
  }

  /** Seconds after midnight of the loaded service day (continues past 24h until the next day loads). */
  private serviceSec() { return this.serviceSecAt(Date.now()); }

  private serviceSecAt(epochMs: number) {
    const c = amsClock(epochMs);
    return c.sec + (this.net?.date && c.ymd > this.net.date ? 86400 : 0);
  }

  /** Live data is old: every live vehicle on a trip becomes that trip's timetable vehicle, keeping its last
   *  delay (so it drives on without a jump, and stays selected); live vehicles without a trip go. */
  private retireLive() {
    const sec = this.serviceSec();
    for (const [id, v] of this.vehicles) {
      if (!v.live) continue;
      this.vehicles.delete(id);
      const t = v.trip;
      if (!t) continue;
      this.everLive.delete(t.id);
      if (t.end < sec - v.delay || this.cancelled.has(t.id) || this.vehicles.has(`sched:${t.id}`)) continue;
      const sched = this.schedVehicle(t, v.delay);
      this.vehicles.set(sched.id, sched);
      if (ui.selection?.kind === 'vehicle' && ui.selection.vid === id) ui.selection = { kind: 'vehicle', vid: sched.id };
    }
  }

  private schedVehicle(t: Trip, delay = 0): LiveVehicle {
    const mode = modeOf(t.route);
    return {
      id: `sched:${t.id}`, mode, live: false, trip: t, delay, delayTarget: delay, dir: 1,
      s: 0, sTarget: 0, rate: 0, fixS: 0, corr: 0, corrT: 0, fx: 0, fz: 0, vx: 0, vz: 0, x: 0, y: 0, z: 0, h: 0, visible: true, filtered: false,
      seen: performance.now(), fixTs: 0, route: t.route, headsign: t.headsign,
      operator: operatorName(t.route.a), label: t.number, livery: liveryOf(mode, t.route),
      model: mode === 'tram' ? TRAM_MODEL : undefined,
    };
  }

  /** Spawn/retire timetable-only vehicles for trips running now without realtime. */
  private syncScheduled(sec: number) {
    const net = this.net;
    if (!net?.trips.size) return;
    const running = new Set<string>();
    for (const t of net.tripsByStart) {
      if (t.start > sec) break;
      if (t.end < sec || this.everLive.has(t.id) || this.cancelled.has(t.id)) continue;
      running.add(t.id);
      const id = `sched:${t.id}`;
      if (!this.vehicles.has(id)) this.vehicles.set(id, this.schedVehicle(t));
    }
    // a late one (taken over from stale live data, see retireLive) runs until its own delayed end
    for (const [id, v] of this.vehicles) {
      if (v.live || running.has(v.trip!.id)) continue;
      if (v.delay > 0 && sec - v.delay <= v.trip!.end && !this.everLive.has(v.trip!.id) && !this.cancelled.has(v.trip!.id)) continue;
      this.vehicles.delete(id);
    }
  }

  private tmp = { x: 0, z: 0, h: 0, y: 0 };
  private m4 = new Matrix4();
  private q = new Quaternion();
  private up = new Vector3(0, 1, 0);
  private pos = new Vector3();
  private carScale = new Vector3();
  private nose = { x: 0, y: 0, z: 0, h: 0, len: 0 };
  private tail = { x: 0, y: 0, z: 0, h: 0, len: 0 };

  private seatA = { x: 0, z: 0, h: 0, y: 0 };
  private seatB = { x: 0, z: 0, h: 0, y: 0 };

  /**
   * Where your eyes are when riding along in v's front car, and where you look (yaw: atan2(dx, dz), like a
   * heading). Driver: just behind the nose (a bus driver sits left of the middle); left or right: a window
   * seat 40 % back in the front car, looking out sideways. The forward direction is taken over a stretch of
   * the line ahead, so it turns smoothly instead of jumping at every corner of the line.
   */
  seatPose(v: LiveVehicle, seat: Seat, out: { x: number; y: number; z: number; yaw: number }) {
    const sp = SPEC[v.mode];
    const carLen = pitchesOf(v)[0] - gapOf(v.mode);
    const back = seat === 'driver' ? Math.min(1.2, carLen / 2) : carLen * 0.4;
    const line = v.trip?.line ?? v.line;
    let fx: number, fz: number;
    if (line) {
      const p = line.at(v.s - v.dir * back, this.seatA);
      out.x = p.x; out.z = p.z; out.y = p.y ?? 0;
      const a = line.at(v.s + v.dir * LOOK_AHEAD, this.seatA), ax = a.x, az = a.z;
      const b = line.at(v.s - v.dir * LOOK_BEHIND, this.seatB);
      fx = ax - b.x; fz = az - b.z;
      if (fx * fx + fz * fz < 1e-4) { const h = b.h + (v.dir === -1 ? Math.PI : 0); fx = Math.sin(h); fz = Math.cos(h); } // the end of the line
    } else {
      // free-moving: (x, z) is the middle of the first car, the nose carLen / 2 ahead of it
      fx = Math.sin(v.h); fz = Math.cos(v.h);
      out.x = v.x + fx * (carLen / 2 - back); out.z = v.z + fz * (carLen / 2 - back); out.y = v.y;
    }
    const yaw = Math.atan2(fx, fz);
    // x is east and z south, so the right of a heading h is (-cos h, sin h), and turning left raises h
    const side = seat === 'driver' ? (v.mode === 'bus' ? -0.5 : 0) : (seat === 'left' ? -1 : 1) * (sp.w / 2 - 0.45);
    out.x -= Math.cos(yaw) * side;
    out.z += Math.sin(yaw) * side;
    out.y += EYE[v.mode];
    out.yaw = yaw + (seat === 'left' ? Math.PI / 2 : seat === 'right' ? -Math.PI / 2 : 0);
    return out;
  }

  /** Advance every vehicle by dt seconds and write instance matrices. */
  update(dt: number) {
    if (!this.net) return;
    const sec = this.serviceSec();
    this.schedTimer -= dt;
    if (this.schedTimer <= 0) { this.schedTimer = 2; this.syncScheduled(sec); }

    const counts: Record<Mode, number> = { bus: 0, tram: 0, train: 0 };
    const owners: Record<Mode, string[]> = { bus: [], tram: [], train: [] };
    const shown = { bus: 0, tram: 0, train: 0, sched: 0 };
    const sel = ui.selection?.kind === 'vehicle' ? ui.selection.vid : undefined;
    let late = 0, xrayCars = 0, xrayMode: Mode | undefined;
    this.lights.begin();
    const show = { ...ui.show }, onlyLine = ui.line; // the filters, read once (ui is a reactive proxy)
    for (const v of this.vehicles.values()) {
      if (v.partOf) { v.visible = false; continue; } // drawn as part of the train it is coupled to
      let s = 0, line: Polyline | undefined;
      if (v.trip) {
        const diff = v.delayTarget - v.delay;
        v.delay = Math.abs(diff) > DELAY_SNAP ? v.delayTarget : v.delay + Math.max(-DELAY_EASE * dt, Math.min(DELAY_EASE * dt, diff));
        let t = sec - v.delay;
        if (v.hold) {
          const tMax = this.holdTime(v.trip, v.hold);
          if (tMax === undefined) v.hold = undefined;
          else if (t > tMax) {
            // ahead of where its fix allows (standing at a platform past its departure, say): wait there,
            // and count the wait as delay at once, so it is not eased in while the train creeps on
            v.delay = sec - tMax;
            v.delayTarget = Math.max(v.delayTarget, v.delay);
            t = tMax;
          }
        }
        // Timetable-only vehicles exist only while their trip runs; live ones wait at a
        // terminus. Off the line (s < 0 or > length: the trip's stops just outside the
        // scene) the vehicle hasn't entered the scene yet or has left it.
        s = v.s = v.trip.sAt(t);
        v.visible = (v.live || (t >= v.trip.start && t <= v.trip.end)) && s >= 0 && s <= v.trip.line.length;
        line = v.trip.line;
        v.dir = 1;
      } else if (v.line) {
        if (v.corrT > 0) { const k = Math.min(dt, v.corrT); v.s += v.corr * k; v.corrT -= k; }
        if (v.rate !== 0) {
          const next = v.s + v.rate * dt;
          v.s = v.rate > 0 ? Math.min(next, v.sTarget) : Math.max(next, v.sTarget);
        }
        s = v.s;
        line = v.line;
        v.visible = true;
      } else {
        const dx = v.fx - v.x, dz = v.fz - v.z;
        if (dx * dx + dz * dz > 0.01) {
          v.x += Math.sign(dx) * Math.min(Math.abs(dx), Math.abs(v.vx * dt));
          v.z += Math.sign(dz) * Math.min(Math.abs(dz), Math.abs(v.vz * dt));
          v.h = Math.atan2(dx, dz);
        }
        v.visible = true;
      }
      if (!v.visible) continue;
      shown[v.mode]++;
      if (!v.live) shown.sched++;
      // the chips count every vehicle; the filters only decide what is drawn (the selected one always is)
      v.filtered = v.id !== sel && !passesFilter(v.mode, v.route?.n, show, onlyLine);
      if (v.filtered) continue;

      const isLate = v.live && v.trip && line && v.delay >= LATE;
      if (isLate) late++;
      if (v.id === this.riding) continue;
      const pitches = pitchesOf(v);
      const gap = gapOf(v.mode);
      // out of view (and not selected): only the first car's pose is kept up to date (hovering, the
      // info card and following read it); the cars and lights are what cost
      if (v.id !== sel) {
        if (line) {
          const p = line.at(s - v.dir * (pitches[0] - gap) / 2, this.tmp);
          v.x = p.x; v.y = p.y ?? 0; v.z = p.z; v.h = p.h;
        }
        let length = -gap;
        for (const pitch of pitches) length += pitch;
        this.bounds.center.set(v.x, v.y, v.z);
        this.bounds.radius = length + CULL_MARGIN;
        if (!this.view.intersectsSphere(this.bounds)) continue;
      }

      const sp = SPEC[v.mode];
      const mesh = this.meshes[v.mode];
      const lv = this.liveryAttr[v.mode], cb = this.cabAttr[v.mode];
      const brk = v.breaks ?? (v.mode === 'tram' ? TRAM_BREAKS : NO_BREAKS);
      const li = liveryIndex(v.livery);
      let front = 0, mid0 = 0; // m from the nose to this car's front; to the first car's middle
      // pose of the first and last car drawn, for the lights: middle, heading towards the nose, length
      const nose = this.nose, tail = this.tail;
      for (let c = 0; c < pitches.length; c++) {
        if (counts[v.mode] >= MAX_INSTANCES[v.mode]) break;
        // a new unit starts a new cab: the car before it is a little shorter, which opens the gap
        const breakAfter = brk.includes(c + 1);
        const coupler = breakAfter ? COUPLER_GAP[v.mode] : 0;
        const carLen = pitches[c] - gap - coupler, mid = front + carLen / 2;
        front += pitches[c];
        let x: number, z: number, h: number, y = 0;
        if (line) {
          const p = line.at(s - v.dir * mid, this.tmp);
          x = p.x; z = p.z; h = p.h; y = p.y ?? 0;
          if (c === 0) { v.x = x; v.y = y; v.z = z; v.h = h; }
        } else {
          if (c === 0) mid0 = mid;
          x = v.x - Math.sin(v.h) * (mid - mid0);
          z = v.z - Math.cos(v.h) * (mid - mid0);
          h = v.h;
          y = this.grid?.ground(x, z) ?? 0;
          if (c === 0) v.y = y;
        }
        // h runs along the line; a vehicle driving it backwards (dir -1) has its nose the other way
        const hf = line && v.dir === -1 ? h + Math.PI : h;
        if (c === 0) { nose.x = x; nose.y = y; nose.z = z; nose.h = hf; nose.len = carLen; }
        tail.x = x; tail.y = y; tail.z = z; tail.h = hf; tail.len = carLen;
        this.q.setFromAxisAngle(this.up, h); // level: no pitching up and down slopes
        // the car mesh is sp.len long: stretch it to this car's length
        if (this.eye && (x - this.eye.x) ** 2 + (z - this.eye.z) ** 2 < (carLen / 2 + 1) ** 2) continue;
        this.m4.compose(this.pos.set(x, y + 0.05, z), this.q, this.carScale.set(1, 1, carLen / sp.len));
        mesh.setMatrixAt(counts[v.mode], this.m4);
        lv.setX(counts[v.mode], li);
        // cabs: the nose of the vehicle's first car and the tail of its last, and where units couple
        const cabOn = 1 + CAB_RAKE[v.mode];
        cb.setXY(counts[v.mode], c === 0 || brk.includes(c) ? cabOn : 0,
          c === pitches.length - 1 || breakAfter ? cabOn : 0);
        owners[v.mode].push(v.id);
        counts[v.mode]++;
        if (v.id === sel) { this.xray[v.mode].setMatrixAt(xrayCars++, this.m4); xrayMode = v.mode; }
      }
      if (v.id === sel) this.xrayMat.color.set(liveryStyle(v.livery).route);
      if (nose.len > 0) {
        this.lights.add(v.mode, sp.w, v.live, nose.x, nose.y + 0.05, nose.z, nose.h, nose.len,
          tail.x, tail.y + 0.05, tail.z, tail.h, tail.len);
      }
      nose.len = 0;

    }
    this.lights.end();
    for (const mode of ['bus', 'tram', 'train'] as Mode[]) {
      const x = this.xray[mode];
      x.count = mode === xrayMode ? xrayCars : 0;
      x.instanceMatrix.needsUpdate = true;
    }
    if (late !== stats.late) stats.late = late;
    for (const mode of ['bus', 'tram', 'train'] as Mode[]) {
      const m = this.meshes[mode];
      m.count = counts[mode];
      m.instanceMatrix.needsUpdate = true;
      this.liveryAttr[mode].needsUpdate = true;
      this.cabAttr[mode].needsUpdate = true;
    }
    this.instanceOwner = owners;
    if (shown.bus !== stats.vehicles.bus || shown.tram !== stats.vehicles.tram || shown.train !== stats.vehicles.train) {
      stats.vehicles = { bus: shown.bus, tram: shown.tram, train: shown.train };
    }
    if (shown.sched !== stats.scheduled) stats.scheduled = shown.sched;
  }

  ownerOf(mode: Mode, instanceId: number) {
    return this.instanceOwner[mode][instanceId];
  }

  setNight(night: number) {
    this.material.emissive.setRGB(0.25 * night, 0.22 * night, 0.15 * night);
    this.lights.setNight(night);
  }
}
