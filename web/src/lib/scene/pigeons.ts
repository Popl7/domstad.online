// Other visitors as pigeons circling the Dom (#32). Each visitor's camera sets its pigeon's circle:
//  - height: how far they are zoomed out (close in: low, just over the Domkerk; far out: up at the lantern)
//  - radius: how far from the Dom they are looking (at the Dom: tight; across the city: wide)
//  - side:   the pigeon slows down on the side of the tower the visitor is looking at, so it hangs
//            about in their direction and hurries round the back.
// Changes are eased in, so a pigeon glides to its new circle instead of jumping.
import {
  BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute,
  InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import type { Cam } from '../live/sky';

const DOM = { x: -2.5, z: -5 };   // scene metres: the middle of the tower (data/dom.json)
const MAX = 300;
const LAP_S = 50;                 // one lap at the average speed
const EASE = 0.35;                // per second: how fast a pigeon moves to its new circle
const LINGER = 0.6;               // 0: even speed all round; towards 1: it hangs on the visitor's side
const WINGSPAN = 0.66;            // m, a real pigeon
const SPAN_PX = 24;               // CSS px: a pigeon is drawn at least this wide on screen, however far

/** The circle a visitor's camera asks for. */
function orbitOf(cam: Cam) {
  const [x, y, z, tx, tz] = cam;
  const view = Math.hypot(x - tx, y, z - tz);                 // how far out they are zoomed
  const far = Math.hypot(tx - DOM.x, tz - DOM.z);             // how far from the Dom they look
  // the side they look at; looking at the Dom itself: the side they look from
  const side = far > 60 ? Math.atan2(tx - DOM.x, tz - DOM.z) : Math.atan2(x - DOM.x, z - DOM.z);
  return {
    r: Math.min(150, Math.max(30, 30 + far * 0.08)),
    alt: Math.min(125, Math.max(52, 35 + view * 0.06)), // 52+: clear of the Domkerk next to the tower
    side,
  };
}

interface Bird { theta: number; r: number; alt: number; side: number; dir: 1 | -1; seed: number; seen: boolean }

/** A pigeon, about 0.35 m long with a 0.66 m wingspan; +z is the beak. `wing` marks the wing vertices. */
function pigeonGeometry() {
  const pos: number[] = [], col: number[] = [], wing: number[] = [];
  // a pale pigeon with dark wing tips: stands out against roofs, trees and water, and the tips against the sky
  const grey = new Color('#c9ced8'), light = new Color('#eef0f4'), dark = new Color('#2f3440'), neck = new Color('#4f8a68');
  const tri = (a: number[], b: number[], c: number[], color: Color, w = 0) => {
    pos.push(...a, ...b, ...c);
    for (let k = 0; k < 3; k++) { col.push(color.r, color.g, color.b); wing.push(w); }
  };
  // body: a stretched diamond
  const nose = [0, 0.02, 0.13], tail = [0, 0.01, -0.12], top = [0, 0.07, 0], bot = [0, -0.04, 0];
  const l = [-0.055, 0.01, 0], r = [0.055, 0.01, 0];
  for (const [a, b, c] of [[nose, top, l], [nose, r, top], [nose, l, bot], [nose, bot, r],
    [tail, l, top], [tail, top, r], [tail, bot, l], [tail, r, bot]]) tri(a, b, c, grey);
  // head with its green-sheened neck
  const h0 = [0, 0.05, 0.11], hb = [0, 0.06, 0.2], hl = [-0.03, 0.06, 0.14], hr = [0.03, 0.06, 0.14], hu = [0, 0.1, 0.15];
  tri(h0, hl, hu, neck); tri(h0, hu, hr, neck); tri(hb, hu, hl, grey); tri(hb, hr, hu, grey);
  // tail fan
  tri([0, 0.02, -0.1], [-0.05, 0.015, -0.21], [0.05, 0.015, -0.21], dark);
  // wings: flat, from the shoulder (x = ±0.05) out to the dark tips
  for (const s of [-1, 1]) {
    const root0 = [s * 0.05, 0.04, 0.06], root1 = [s * 0.05, 0.04, -0.06];
    const mid0 = [s * 0.2, 0.04, 0.04], mid1 = [s * 0.2, 0.04, -0.07];
    const tip = [s * 0.33, 0.04, -0.06];
    tri(root0, mid0, root1, light, s); tri(root1, mid0, mid1, light, s); tri(mid0, tip, mid1, dark, s);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setAttribute('wing', new Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

/** Lambert; the wings flap (bursts of beats, then gliding), each pigeon on its own rhythm. */
function pigeonMaterial(time: { value: number }) {
  const m = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide, emissive: '#000000' });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute float wing;
attribute float aPhase;
uniform float uTime;`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);
if (wing != 0.0) {
  float beat = sin(uTime * 11.0 + aPhase * 6.283);
  float flapping = smoothstep(-0.3, 0.3, sin(uTime * 0.55 + aPhase * 17.0));
  float a = mix(0.12, 0.75 * beat, flapping);
  float d = abs(position.x) - 0.05;
  transformed.x = wing * (0.05 + d * cos(a));
  transformed.y += d * sin(a);
}`);
  };
  m.customProgramCacheKey = () => 'pigeon';
  return m;
}

export class Pigeons {
  readonly mesh: InstancedMesh;
  private birds = new Map<string, Bird>();
  private time = { value: 0 };
  private phase: InstancedBufferAttribute;
  private m4 = new Matrix4();
  private q = new Quaternion();
  private bank = new Quaternion();
  private pos = new Vector3();
  private scale = new Vector3();
  private up = new Vector3(0, 1, 0);
  private fwd = new Vector3(0, 0, 1);
  private material: MeshLambertMaterial;

  constructor() {
    const g = pigeonGeometry();
    this.phase = new InstancedBufferAttribute(new Float32Array(MAX), 1);
    this.phase.setUsage(DynamicDrawUsage);
    g.setAttribute('aPhase', this.phase);
    this.material = pigeonMaterial(this.time);
    this.mesh = new InstancedMesh(g, this.material, MAX);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.name = 'pigeons';
  }

  /** At night the pigeons catch a little of the city's light, so they don't vanish in the dark. */
  setNight(night: number) {
    this.material.emissive.setRGB(0.42 * night, 0.42 * night, 0.45 * night);
  }

  /** Every frame: follow the visitors in `others`, fly, and write the instances. `eye`: our camera, and
   *  `pxPerMetre`: CSS px a metre covers at 1 m distance; together they keep each pigeon at least
   *  SPAN_PX wide on screen (larger than life from far away, like the late markers). */
  update(dt: number, others: Map<string, { cam: Cam }>, eye: Vector3, pxPerMetre: number) {
    this.time.value += dt;
    for (const b of this.birds.values()) b.seen = false;
    for (const [id, o] of others) {
      const want = orbitOf(o.cam);
      let b = this.birds.get(id);
      if (!b) {
        const seed = hash(id);
        b = { theta: want.side, r: want.r, alt: want.alt, side: want.side, dir: seed > 0.5 ? 1 : -1, seed, seen: true };
        this.birds.set(id, b);
      }
      b.seen = true;
      const k = 1 - Math.exp(-EASE * dt);
      b.r += (want.r - b.r) * k;
      b.alt += (want.alt - b.alt) * k;
      b.side += angleDiff(want.side, b.side) * k;
    }
    for (const [id, b] of this.birds) if (!b.seen) this.birds.delete(id);

    let n = 0;
    for (const b of this.birds.values()) {
      if (n >= MAX) break;
      // slower on the visitor's side of the tower, faster round the back
      const speed = ((2 * Math.PI) / LAP_S) * (1 - LINGER * Math.cos(b.theta - b.side));
      b.theta += b.dir * speed * dt;
      const t = this.time.value;
      this.pos.set(
        DOM.x + b.r * Math.sin(b.theta),
        b.alt + Math.sin(t * 0.4 + b.seed * 40) * 3,
        DOM.z + b.r * Math.cos(b.theta),
      );
      // fly along the circle, banked into the turn
      const heading = b.theta + (b.dir * Math.PI) / 2;
      this.q.setFromAxisAngle(this.up, heading);
      this.bank.setFromAxisAngle(this.fwd, -b.dir * 0.35);
      this.q.multiply(this.bank);
      const size = Math.max(1, (SPAN_PX * this.pos.distanceTo(eye)) / pxPerMetre / WINGSPAN);
      this.m4.compose(this.pos, this.q, this.scale.setScalar(size));
      this.mesh.setMatrixAt(n, this.m4);
      this.phase.setX(n, b.seed);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.phase.needsUpdate = true;
  }
}

/** -π..π */
const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** 0..1 from an id, the same in every browser */
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
