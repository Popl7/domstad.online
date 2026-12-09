import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, PointLight, Points, ShaderMaterial,
  type Vector3,
} from 'three';
import type { Polyline } from '../live/transit';

const COARSE = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const MAX = COARSE ? 4000 : 12000;   // particles alive at once
const PEAK_RATE = 20;               // rockets per second at full intensity, over a wide view
const SITE_STEP = 40;               // m between launch sites along the lines
const LIGHTS = 4;                   // coloured flashes on the city at once
const ROCKET_G = 40;                // m/s²: rockets slow down quickly, so they climb in about 2 s
const SPARK_G = 9.8;

// linear RGB
const COLORS = [
  [1.0, 0.1, 0.06], [0.15, 1.0, 0.2], [0.2, 0.35, 1.0], [1.0, 0.55, 0.12], [0.75, 0.2, 1.0],
  [1.0, 1.0, 1.0], [0.15, 0.85, 1.0], [1.0, 0.3, 0.6],
].map(([r, g, b]) => new Color(r, g, b));
const GOLD = new Color(1.0, 0.5, 0.1);
const EMBER = new Color(1.0, 0.45, 0.12);
const WHITE = new Color(1, 1, 1);

const enum Kind { Spark, Ember, Flash, Willow, Crackle }

const vertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uScale;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    vColor = aColor;
    gl_PointSize = clamp(aSize * uScale / -mv.z, 1.5, 96.0);
  }
`;
const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r = dot(c, c);
    if (r > 1.0) discard;
    float core = smoothstep(0.15, 0.0, r);
    float glow = exp(-r * 4.0) * (1.0 - r) * 0.6;
    gl_FragColor = vec4(vColor * (core * 1.4 + glow), 1.0);
    #include <colorspace_fragment>
  }
`;

interface Rocket { x: number; y: number; z: number; vx: number; vy: number; vz: number; trail: number }

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

/**
 * New Year's Eve fireworks: rockets from the streets (along the bus, tram and rail lines, so never from
 * water or roofs) with ember trails, bursting into peony, willow, ring and crackle shells, each with a
 * flash that lights up the buildings around it. How many depends on the calendar (fireworks() in
 * calendar.ts); they go up around wherever the camera looks.
 */
export class Fireworks {
  readonly group = new Group();
  private geo = new BufferGeometry();
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  private size = new Float32Array(MAX);
  // simulation, per particle
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private base = new Float32Array(MAX * 3);
  private size0 = new Float32Array(MAX);
  private drag = new Float32Array(MAX);
  private grav = new Float32Array(MAX);
  private kind = new Uint8Array(MAX);
  private emit = new Float32Array(MAX); // willow: time to its next trailing ember
  private n = 0;

  private rockets: Rocket[] = [];
  private sites: number[] = [];     // x, y, z, ...
  private near: number[] = [];      // indices into sites within reach of the view
  private lights: PointLight[] = [];
  private lightsOn = false;
  private uniforms = { uScale: { value: 800 } };
  private intensity = 0;
  private rate = 0; // rockets per second now
  private due = 0;
  private c = new Color();

  constructor() {
    this.group.name = 'fireworks';
    this.group.visible = false;
    const attr = (a: Float32Array, k: number) => new BufferAttribute(a, k).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('aColor', attr(this.col, 3));
    this.geo.setAttribute('aSize', attr(this.size, 1));
    this.geo.setDrawRange(0, 0);
    const pts = new Points(this.geo, new ShaderMaterial({
      uniforms: this.uniforms, vertexShader, fragmentShader,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }));
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    this.group.add(pts);
    for (let k = 0; k < LIGHTS; k++) {
      const l = new PointLight('#ffffff', 0, 450, 2);
      this.lights.push(l);
    }
  }

  /** Launch sites along these lines (a new day's network). */
  setLines(lines: Polyline[]) {
    const p = { x: 0, z: 0, h: 0, y: 0 };
    this.sites = [];
    for (const l of lines) {
      for (let s = SITE_STEP / 2; s < l.length; s += SITE_STEP) {
        l.at(s, p);
        this.sites.push(p.x, p.y ?? 0, p.z);
      }
    }
  }

  /** Every half second or so: how busy (0..1), and which sites are in reach of the view. */
  setState(intensity: number, target: Vector3, viewDist: number) {
    this.intensity = intensity;
    const on = intensity > 0 || this.n > 0 || this.rockets.length > 0;
    this.group.visible = on;
    // the flash lights cost every lit pixel something: only there while fireworks are going on
    if (on !== this.lightsOn) {
      this.lightsOn = on;
      for (const l of this.lights) on ? this.group.add(l) : this.group.remove(l);
    }
    if (intensity <= 0) return;
    const R = Math.min(2200, Math.max(400, viewDist * 1.6));
    this.near = [];
    for (let k = 0; k < this.sites.length; k += 3) {
      const dx = this.sites[k] - target.x, dz = this.sites[k + 2] - target.z;
      if (dx * dx + dz * dz < R * R) this.near.push(k);
    }
    // a wide view gets the whole city's worth, a close one the share of its area
    this.rate = PEAK_RATE * intensity * Math.max(0.15, Math.min(1, (R / 1500) ** 2));
  }

  update(dt: number, pxPerMetre: number) {
    if (!this.group.visible) return;
    this.uniforms.uScale.value = pxPerMetre;
    dt = Math.min(dt, 0.05);

    if (this.intensity > 0 && this.near.length) {
      this.due += this.rate * dt;
      while (this.due >= 1) {
        this.due -= 1;
        this.launch();
      }
    }

    // rockets climb, trailing embers, and burst near the top
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.vy -= ROCKET_G * dt;
      r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
      r.trail -= dt;
      while (r.trail <= 0) {
        r.trail += 0.03;
        if (this.n < MAX * 0.8) this.spawn(r.x, r.y, r.z, rand(-1.5, 1.5), rand(-3, 0), rand(-1.5, 1.5), rand(0.3, 0.6), EMBER, 1.3, 2, 2, Kind.Ember);
      }
      if (r.vy < 6) {
        this.burst(r.x, r.y, r.z);
        this.rockets.splice(i, 1);
      }
    }

    // sparks: drag, gravity, fade; dead ones swapped out
    const { pos, vel, life, maxLife, base, col, size, size0, drag, grav, kind, emit } = this;
    for (let i = 0; i < this.n; i++) {
      life[i] -= dt;
      if (life[i] <= 0) { this.kill(i); i--; continue; }
      const i3 = i * 3, f = Math.exp(-drag[i] * dt);
      vel[i3] *= f; vel[i3 + 1] = vel[i3 + 1] * f - grav[i] * dt; vel[i3 + 2] *= f;
      pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
      const t = life[i] / maxLife[i]; // 1 at birth .. 0
      let b: number;
      if (kind[i] === Kind.Flash) b = t * t * 3;
      else b = Math.min(1, (1 - t) * 12 + 0.4) * (0.35 + 0.65 * t) * 1.6;
      if (kind[i] === Kind.Crackle && t < 0.55) b *= Math.random() < 0.45 ? 2.2 : 0.1; // glitter
      if (kind[i] === Kind.Willow) {
        b *= 0.8 + 0.4 * Math.random();
        emit[i] -= dt;
        if (emit[i] <= 0 && this.n < MAX * 0.7) { // trails never crowd out new shells
          emit[i] = 0.16;
          this.spawn(pos[i3], pos[i3 + 1], pos[i3 + 2], 0, -1, 0, rand(0.5, 0.9), GOLD, 1.0, 3, 4, Kind.Ember);
        }
      }
      col[i3] = base[i3] * b; col[i3 + 1] = base[i3 + 1] * b; col[i3 + 2] = base[i3 + 2] * b;
      size[i] = size0[i] * (kind[i] === Kind.Flash ? 1 : 0.55 + 0.45 * t);
    }
    this.geo.setDrawRange(0, this.n);
    for (const name of ['position', 'aColor', 'aSize']) {
      const a = this.geo.getAttribute(name) as BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }

    for (const l of this.lights) l.intensity *= Math.exp(-dt * 7);
  }

  private launch() {
    const k = this.near[Math.floor(Math.random() * this.near.length)];
    const s = this.sites;
    const h = rand(60, 150); // burst height above the street
    // jitter off the line a little: a street is wider than its bus line
    this.rockets.push({
      x: s[k] + rand(-6, 6), y: s[k + 1] + 1, z: s[k + 2] + rand(-6, 6),
      vx: rand(-4, 4), vy: Math.sqrt(2 * ROCKET_G * h), vz: rand(-4, 4), trail: 0,
    });
  }

  private burst(x: number, y: number, z: number) {
    if (this.n > MAX - 200) return;
    const c1 = pick(COLORS);
    let c2 = pick(COLORS);
    const roll = Math.random();
    const speed = rand(35, 55);
    if (roll < 0.45) {
      // peony, half of them with a slower core in a second colour
      this.sphere(x, y, z, Math.round(rand(90, 130)), speed, c1, Kind.Spark, rand(1.6, 2.2), 1.6, SPARK_G);
      if (Math.random() < 0.5) this.sphere(x, y, z, 40, speed * 0.45, c2, Kind.Spark, rand(1.2, 1.6), 1.6, SPARK_G);
    } else if (roll < 0.65) {
      // willow: gold, long, drooping, trailing embers
      c2 = GOLD;
      this.sphere(x, y, z, 50, speed * 0.75, GOLD, Kind.Willow, rand(3.0, 3.8), 2.2, 5);
    } else if (roll < 0.82) {
      // ring in a tilted plane, sometimes with a centre star
      const ax = rand(-1, 1), az = rand(-1, 1); // plane normal (ax, 1.6, az) roughly up: rings face around
      const nl = Math.hypot(ax, 1.6, az), nx = ax / nl, ny = 1.6 / nl, nz = az / nl;
      // two axes in the plane
      let ux = ny, uy = -nx, uz = 0;
      const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
      const N = 60;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2, ca = Math.cos(a) * speed, sa = Math.sin(a) * speed;
        this.spawn(x, y, z, ux * ca + vx * sa, uy * ca + vy * sa, uz * ca + vz * sa, rand(1.6, 2.0), c1, 3.0, 1.6, SPARK_G, Kind.Spark);
      }
      this.sphere(x, y, z, 25, speed * 0.3, c2, Kind.Spark, 1.4, 1.6, SPARK_G);
    } else {
      // crackle: white glitter that strobes as it falls
      c2 = WHITE;
      this.sphere(x, y, z, 110, speed, WHITE, Kind.Crackle, rand(1.8, 2.4), 1.8, SPARK_G);
    }
    // the flash: a white-hot glare, and light on the buildings in the shell's colour
    this.c.copy(c1).lerp(WHITE, 0.5);
    this.spawn(x, y, z, 0, 0, 0, 0.25, this.c, 22, 0, 0, Kind.Flash);
    let l = this.lights[0];
    for (const m of this.lights) if (m.intensity < l.intensity) l = m;
    l.position.set(x, y, z);
    l.color.copy(c1).lerp(c2, 0.3);
    l.intensity = 6000;
  }

  private sphere(x: number, y: number, z: number, N: number, speed: number, c: Color, kind: Kind, life: number, drag: number, g: number) {
    for (let i = 0; i < N; i++) {
      // evenly spread directions (Fibonacci sphere), a little uneven speed
      const t = (i + 0.5) / N, phi = Math.acos(1 - 2 * t), th = i * 2.39996;
      const v = speed * rand(0.88, 1.06);
      this.spawn(x, y, z, Math.sin(phi) * Math.cos(th) * v, Math.cos(phi) * v, Math.sin(phi) * Math.sin(th) * v,
        life * rand(0.85, 1.1), c, kind === Kind.Willow ? 2.4 : 3.0, drag, g, kind);
    }
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, c: Color,
    size: number, drag: number, g: number, kind: Kind) {
    if (this.n >= MAX) return;
    const i = this.n++, i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.base[i3] = c.r; this.base[i3 + 1] = c.g; this.base[i3 + 2] = c.b;
    this.col[i3] = this.col[i3 + 1] = this.col[i3 + 2] = 0;
    this.life[i] = this.maxLife[i] = life;
    this.size0[i] = this.size[i] = size;
    this.drag[i] = drag;
    this.grav[i] = g;
    this.kind[i] = kind;
    this.emit[i] = Math.random() * 0.16;
  }

  /** Remove particle i by moving the last one into its place. */
  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    const i3 = i * 3, j3 = j * 3;
    for (const a of [this.pos, this.vel, this.base, this.col]) { a[i3] = a[j3]; a[i3 + 1] = a[j3 + 1]; a[i3 + 2] = a[j3 + 2]; }
    for (const a of [this.life, this.maxLife, this.size0, this.size, this.drag, this.grav, this.emit]) a[i] = a[j];
    this.kind[i] = this.kind[j];
  }
}
