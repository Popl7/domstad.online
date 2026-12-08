import {
  BoxGeometry, BufferGeometry, Color, DynamicDrawUsage, Float32BufferAttribute, Group,
  InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { stats, type Mode } from '../state.svelte';
import { loadTransit, Polyline, type RouteInfo } from './transit';

const POLL_MS = 15_000;
const OPERATORS: Record<string, string> = {
  CXX: 'U-OV (Transdev)', QBUZZ: 'Qbuzz', KEOLIS: 'Keolis (Syntus)', ARR: 'Arriva', EBS: 'EBS', GVB: 'GVB',
};
const operatorName = (code?: string) => (code ? OPERATORS[code] ?? code : '–');
const SNAP_MAX = 90; // metres: farther from every candidate route shape than this -> free movement

interface ApiVehicle {
  id: string; src: 'ov' | 'ns'; la: number; lo: number; ts: number;
  r?: string; d?: number; l?: string; tt?: string; sp?: number; b?: number;
}

export interface LiveVehicle {
  id: string;
  mode: Mode;
  line?: Polyline;
  dir: 1 | -1;           // +1: travels towards increasing s
  s: number;             // current distance along line
  sTarget: number;
  rate: number;          // m/s along line
  x: number; z: number; h: number;
  fx: number; fz: number; // free-mode target
  vx: number; vz: number; // free-mode velocity
  seen: number;
  // display
  route?: RouteInfo;
  headsign?: string;
  label?: string;
  trainType?: string;
  speed?: number;
  operator?: string;
  fixTs: number;
}

const SPEC: Record<Mode, { cars: number; len: number; w: number; h: number; color: string }> = {
  bus: { cars: 1, len: 12, w: 2.55, h: 3.1, color: '#f0b429' },
  tram: { cars: 2, len: 15.5, w: 2.65, h: 3.5, color: '#e0503d' },
  train: { cars: 4, len: 26, w: 2.9, h: 4.1, color: '#2f6fd6' },
};
const MAX_INSTANCES = { bus: 300, tram: 80, train: 240 };

function carGeometry(len: number, w: number, h: number): BufferGeometry {
  const body = new BoxGeometry(w, h - 0.45, len).translate(0, (h - 0.45) / 2 + 0.45, 0);
  const band = new BoxGeometry(w + 0.06, h * 0.3, len - 1.2).translate(0, h * 0.62, 0);
  const roof = new BoxGeometry(w * 0.7, 0.3, len * 0.6).translate(0, h + 0.15, 0);
  const paint = (g: BoxGeometry, c: string) => {
    const col = new Color(c);
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) col.toArray(arr, k * 3);
    g.setAttribute('color', new Float32BufferAttribute(arr, 3));
    return g;
  };
  return mergeGeometries([paint(body, '#ffffff'), paint(band, '#26303b'), paint(roof, '#d0d4d8')])!;
}

export class VehicleManager {
  group = new Group();
  vehicles = new Map<string, LiveVehicle>();
  meshes = {} as Record<Mode, InstancedMesh>;
  /** instanceId -> vehicle id, per mode (rebuilt every frame) */
  private instanceOwner: Record<Mode, string[]> = { bus: [], tram: [], train: [] };
  private transit!: Awaited<ReturnType<typeof loadTransit>>;
  private timer?: ReturnType<typeof setInterval>;
  private lastPoll = 0;
  readonly material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });

  constructor() {
    this.group.name = 'vehicles';
    for (const mode of ['bus', 'tram', 'train'] as Mode[]) {
      const sp = SPEC[mode];
      const m = new InstancedMesh(carGeometry(sp.len, sp.w, sp.h), this.material, MAX_INSTANCES[mode]);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.count = 0;
      m.castShadow = true;
      m.frustumCulled = false;
      m.userData.mode = mode;
      const c = new Color(sp.color);
      for (let k = 0; k < MAX_INSTANCES[mode]; k++) m.setColorAt(k, c);
      this.meshes[mode] = m;
      this.group.add(m);
    }
  }

  async start() {
    this.transit = await loadTransit();
    await this.poll();
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  stop() { clearInterval(this.timer); }

  private async poll() {
    try {
      const res = await fetch('/api/vehicles', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body: { t: number; v: ApiVehicle[]; errors?: string[] } = await res.json();
      const now = performance.now();
      const interval = this.lastPoll ? Math.min(40, Math.max(5, (now - this.lastPoll) / 1000)) : POLL_MS / 1000;
      this.lastPoll = now;
      for (const a of body.v) this.ingest(a, now, interval);
      for (const [id, v] of this.vehicles) if (now - v.seen > 3 * POLL_MS) this.vehicles.delete(id);
      stats.updated = Date.now();
      stats.error = body.errors?.length ? body.errors.join('; ') : '';
    } catch (e) {
      stats.error = `live data unavailable (${(e as Error).message})`;
    }
  }

  private ingest(a: ApiVehicle, now: number, interval: number) {
    const { routes } = this.transit.data;
    const route = a.r ? routes[a.r] : undefined;
    const mode: Mode = a.src === 'ns' ? 'train' : route?.t === 0 ? 'tram' : route?.t === 2 ? 'train' : 'bus';
    const p = this.transit.toScene(a.la, a.lo);

    let v = this.vehicles.get(a.id);
    const isNew = !v;
    if (!v) {
      v = {
        id: a.id, mode, dir: 1, s: 0, sTarget: 0, rate: 0, x: p.x, z: p.z, h: 0,
        fx: p.x, fz: p.z, vx: 0, vz: 0, seen: now, fixTs: a.ts,
      };
      this.vehicles.set(a.id, v);
    }
    v.seen = now;
    if (!isNew && a.src === 'ov') {
      if (a.ts <= v.fixTs) return; // same fix as last poll: keep the current animation going
      interval = Math.min(90, Math.max(8, a.ts - v.fixTs)); // glide over the real time between fixes
    }
    v.fixTs = a.ts;
    v.route = route;
    v.label = a.l;
    v.trainType = a.tt;
    v.speed = a.sp;
    v.operator = a.src === 'ns' ? 'NS' : operatorName(a.id.split(':')[1]);
    const dirInfo = route?.dirs[String(a.d ?? 0)] ?? (route ? Object.values(route.dirs)[0] : undefined);
    v.headsign = dirInfo?.[1];

    // Candidate lines: this direction's shape variants first, then the other direction's
    // (penalised), and for trains every rail shape. Keep the current line while it fits.
    const { lines, rail } = this.transit;
    const cands: [Polyline, number][] = [];
    if (route) {
      for (const k of dirInfo?.[0] ?? []) cands.push([lines[k], 0]);
      for (const info of Object.values(route.dirs)) if (info !== dirInfo) for (const k of info[0]) cands.push([lines[k], 20]);
    }
    if (mode === 'train') for (const l of rail) cands.push([l, 10]);
    let line: Polyline | undefined;
    let proj: { s: number; d: number } | undefined;
    let reversed = false; // snapped to the opposite direction's shape
    if (v.line && cands.some(([l]) => l === v.line)) {
      const q = v.line.project(p.x, p.z);
      if (q.d < 25) { line = v.line; proj = q; }
    }
    if (!line) {
      let bestScore = Infinity;
      for (const [l, penalty] of cands) {
        const q = l.project(p.x, p.z);
        if (q.d + penalty < bestScore) { bestScore = q.d + penalty; line = l; proj = q; reversed = penalty === 20; }
      }
    }
    if (!line || !proj || proj.d > SNAP_MAX) {
      // free movement: glide towards the fix over one poll interval
      v.line = undefined;
      if (isNew) { v.x = p.x; v.z = p.z; }
      v.fx = p.x; v.fz = p.z;
      v.vx = (p.x - v.x) / interval; v.vz = (p.z - v.z) / interval;
      return;
    }

    if (line !== v.line || isNew) {
      v.line = line;
      v.s = v.sTarget = proj.s;
      v.rate = 0;
      v.dir = reversed ? -1 : 1;
      if (mode === 'train' && a.b != null) {
        // orient along the shape using the reported compass bearing
        // scene heading h = atan2(dx, dz) with x = east, z = south -> compass = atan2(sin h, -cos h)
        const pt = line.at(proj.s, { x: 0, z: 0, h: 0 });
        const shapeBearing = (Math.atan2(Math.sin(pt.h), -Math.cos(pt.h)) * 180) / Math.PI;
        const diff = Math.abs(((((a.b - shapeBearing) % 360) + 540) % 360) - 180);
        v.dir = diff > 90 ? -1 : 1;
      }
      return;
    }
    const delta = proj.s - v.s;
    if (Math.abs(delta) > 2000) {
      v.s = v.sTarget = proj.s; v.rate = 0;
    } else {
      if (Math.abs(delta) > 5) v.dir = delta > 0 ? 1 : -1;
      v.sTarget = proj.s;
      v.rate = delta / interval;
    }
  }

  private tmp = { x: 0, z: 0, h: 0 };
  private m4 = new Matrix4();
  private q = new Quaternion();
  private up = new Vector3(0, 1, 0);
  private pos = new Vector3();
  private one = new Vector3(1, 1, 1);

  /** Advance animation and write instance matrices. */
  update(dt: number) {
    const counts: Record<Mode, number> = { bus: 0, tram: 0, train: 0 };
    const owners: Record<Mode, string[]> = { bus: [], tram: [], train: [] };
    for (const v of this.vehicles.values()) {
      if (v.line) {
        if (v.rate !== 0) {
          const next = v.s + v.rate * dt;
          v.s = v.rate > 0 ? Math.min(next, v.sTarget) : Math.max(next, v.sTarget);
        }
      } else {
        const dx = v.fx - v.x, dz = v.fz - v.z;
        if (dx * dx + dz * dz > 0.01) {
          v.x += Math.sign(dx) * Math.min(Math.abs(dx), Math.abs(v.vx * dt));
          v.z += Math.sign(dz) * Math.min(Math.abs(dz), Math.abs(v.vz * dt));
          v.h = Math.atan2(dx, dz);
        }
      }
      const sp = SPEC[v.mode];
      const mesh = this.meshes[v.mode];
      for (let c = 0; c < sp.cars; c++) {
        if (counts[v.mode] >= MAX_INSTANCES[v.mode]) break;
        let x: number, z: number, h: number;
        if (v.line) {
          // car centre: lead car centre is half a car behind the front
          const sc = v.s - v.dir * (c * (sp.len + 0.8) + sp.len / 2);
          const p = v.line.at(sc, this.tmp);
          x = p.x; z = p.z; h = p.h;
          if (c === 0) { v.x = x; v.z = z; v.h = h; }
        } else {
          x = v.x - Math.sin(v.h) * c * (sp.len + 0.8);
          z = v.z - Math.cos(v.h) * c * (sp.len + 0.8);
          h = v.h;
        }
        this.q.setFromAxisAngle(this.up, h);
        this.m4.compose(this.pos.set(x, 0.05, z), this.q, this.one);
        mesh.setMatrixAt(counts[v.mode], this.m4);
        owners[v.mode].push(v.id);
        counts[v.mode]++;
      }
    }
    for (const mode of ['bus', 'tram', 'train'] as Mode[]) {
      const m = this.meshes[mode];
      m.count = counts[mode];
      m.instanceMatrix.needsUpdate = true;
    }
    this.instanceOwner = owners;
    stats.vehicles = {
      bus: [...this.vehicles.values()].filter((v) => v.mode === 'bus').length,
      tram: [...this.vehicles.values()].filter((v) => v.mode === 'tram').length,
      train: [...this.vehicles.values()].filter((v) => v.mode === 'train').length,
    };
  }

  ownerOf(mode: Mode, instanceId: number) {
    return this.instanceOwner[mode][instanceId];
  }

  setNight(night: number) {
    this.material.emissive.setRGB(0.25 * night, 0.22 * night, 0.15 * night);
  }
}
