/** Static transit data baked by pipeline/build_transit.py + polyline helpers. */

export interface RouteInfo {
  n: string;   // short name, e.g. "22"
  t: number;   // GTFS route_type: 0 tram, 2 rail, 3 bus
  a: string;   // agency id
  c: string | null;
  dirs: Record<string, [number[], string]>; // direction -> [shape variants (most used first), headsign]
}

export interface TransitData {
  shapes: number[][];
  routes: Record<string, RouteInfo>;
  rail: number[];
  geo: { lon0: number; lat0: number; x: number[]; z: number[] };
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

export function makeGeo(g: TransitData['geo']) {
  return (lat: number, lon: number) => {
    const u = lon - g.lon0, v = lat - g.lat0;
    const t = [1, u, v, u * u, u * v, v * v];
    let x = 0, z = 0;
    for (let k = 0; k < 6; k++) { x += g.x[k] * t[k]; z += g.z[k] * t[k]; }
    return { x, z };
  };
}

export async function loadTransit() {
  const data: TransitData = await (await fetch('/data/transit.json')).json();
  const lines = data.shapes.map((s) => new Polyline(s));
  // de-duplicate rail shapes that are identical in extent (many trains share tracks)
  const seen = new Set<string>();
  const rail: Polyline[] = [];
  for (const k of data.rail) {
    const l = lines[k];
    const key = `${Math.round(l.length / 10)}:${l.pts[0].toFixed(0)}:${l.pts[1].toFixed(0)}`;
    if (!seen.has(key)) { seen.add(key); rail.push(l); }
  }
  return { data, lines, rail, toScene: makeGeo(data.geo) };
}
