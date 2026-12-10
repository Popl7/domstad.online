import {
  AdditiveBlending, BufferGeometry, type IUniform, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, Points, ShaderMaterial,
} from 'three';
import { dataPath } from '../area';

export type Ground = (x: number, z: number) => number;

const BULB_LIFT = 1.0;        // m above the street: on the railing at the top of the quay wall
export const GARLAND_LIFT = 4.5; // m above the street at either end
export const GARLAND_SAG = 1.5;  // m lower in the middle
const GARLAND_STEP = 1.2;     // m between bulbs on a garland
const NEUDE = { x: -186, z: -283 }; // middle of the square

// the tree: a trunk and five tiers of cones, 15 m to the top of the star, drawn TREE_SCALE times that
const TREE_SCALE = 3;
const TIERS = [
  { y0: 1.2, h: 6.0, r: 4.8 },
  { y0: 3.8, h: 5.4, r: 3.9 },
  { y0: 6.3, h: 4.8, r: 3.0 },
  { y0: 8.6, h: 4.2, r: 2.2 },
  { y0: 10.6, h: 3.8, r: 1.5 },
];
const TREE_BULBS = 300;
const TREE_TURNS = 9;

const WARM = new Color(1.0, 0.72, 0.38);   // linear: warm white
const GOLD = new Color(1.0, 0.55, 0.12);
const RED = new Color(1.0, 0.08, 0.05);
const ICE = new Color(0.75, 0.82, 1.0);

const vertexShader = /* glsl */ `
  attribute float aPhase;
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uScale;
  uniform float uOn;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    #ifdef CHASE
      // bright waves running up the spiral
      float b = 0.2 + 0.8 * pow(0.5 + 0.5 * sin(aPhase * 40.0 - uTime * 4.0), 3.0);
    #else
      // each bulb twinkles at its own pace
      float b = 0.72 + 0.28 * sin(uTime * (1.6 + aPhase) + aPhase * 6.283);
    #endif
    vColor = aColor * b * uOn;
    gl_PointSize = clamp(aSize * uScale / -mv.z, 2.0, 48.0);
  }
`;
const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r = dot(c, c);
    if (r > 1.0) discard;
    float core = smoothstep(0.1, 0.0, r);
    float glow = exp(-r * 4.5) * (1.0 - r) * 0.7;
    gl_FragColor = vec4(vColor * (core * 1.5 + glow), 1.0);
    #include <colorspace_fragment>
  }
`;

function points(pos: number[], phase: number[], size: number[], color: number[], uniforms: Record<string, IUniform>, chase = false) {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPhase', new Float32BufferAttribute(phase, 1));
  geo.setAttribute('aSize', new Float32BufferAttribute(size, 1));
  geo.setAttribute('aColor', new Float32BufferAttribute(color, 3));
  geo.computeBoundingSphere();
  const p = new Points(geo, new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, defines: chase ? { CHASE: '' } : {},
    transparent: true, depthWrite: false, blending: AdditiveBlending,
  }));
  p.renderOrder = 2;
  return p;
}

/** Where a quay meets the street: walking from the water's edge (x, z) away from it along (nx, nz),
 *  the first point that is at street level (the highest ground within 15 m). */
function streetEdge(x: number, z: number, nx: number, nz: number, ground: Ground) {
  const hs: number[] = [];
  for (let t = 0; t <= 15; t += 1) hs.push(ground(x + nx * t, z + nz * t));
  const top = Math.max(...hs);
  const t = Math.max(1, hs.findIndex((h) => h >= top - 0.4));
  return { x: x + nx * t, z: z + nz * t, y: top };
}

/** The garlands across the canals (lights.json: x1, z1, x2, z2 per garland at the water's edge): each
 *  end where its quay meets the street, both at the higher quay's level (a few have a low wharf on one
 *  side). Hang a garland from them with GARLAND_LIFT and GARLAND_SAG. */
export function garlandEnds(garlands: number[], ground: Ground) {
  const out: { a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }[] = [];
  for (let k = 0; k < garlands.length; k += 4) {
    const [x1, z1, x2, z2] = garlands.slice(k, k + 4);
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz) || 1;
    // each end hangs where its quay meets the street, away from the other end
    const a = streetEdge(x1, z1, -dx / len, -dz / len, ground);
    const b = streetEdge(x2, z2, dx / len, dz / len, ground);
    a.y = b.y = Math.max(a.y, b.y);
    out.push({ a, b });
  }
  return out;
}

/** Height of a garland at t (0..1) along it, above its ends' street level. */
export const garlandY = (t: number) => GARLAND_LIFT - GARLAND_SAG * 4 * t * (1 - t);

/**
 * December: twinkling lights along the Oudegracht and the Nieuwegracht (bulbs on both quays, garlands
 * across, pipeline/build_lights.py), only after dark; and a 45 m Christmas tree in the middle of Neude
 * with lights chasing up it, standing all day.
 */
export class Festive {
  readonly group = new Group();
  private canal = { uTime: { value: 0 }, uScale: { value: 800 }, uOn: { value: 0 } };
  private treeLights = { uTime: this.canal.uTime, uScale: this.canal.uScale, uOn: { value: 0 } };
  private canalPoints?: Points;
  private tree?: Group;
  private loading?: Promise<void>;
  private active = false;

  constructor(private ground: Ground, private groundReady: () => Promise<void>) {
    this.group.name = 'festive';
    this.group.visible = false;
  }

  /** Every half second or so: are the lights up (the calendar), how dark is it (0..1). */
  setState(active: boolean, night: number) {
    this.active = active;
    this.group.visible = active;
    if (active) this.loading ??= this.build();
    this.canal.uOn.value = night;
    this.treeLights.uOn.value = 0.35 + 0.65 * night;
  }

  /** Each frame: animation time, and the size in pixels of a metre at 1 m from the camera. */
  update(time: number, pxPerMetre: number) {
    if (!this.active) return;
    this.canal.uTime.value = time;
    this.canal.uScale.value = pxPerMetre;
  }

  private async build() {
    await this.groundReady();
    this.buildTree();
    try {
      const r = await fetch(dataPath('lights.json'));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.buildCanals(await r.json());
    } catch (e) {
      console.warn('December lights unavailable', e);
    }
  }

  private buildCanals(d: { bulbs: number[]; garlands: number[] }) {
    const pos: number[] = [], phase: number[] = [], size: number[] = [], color: number[] = [];
    const add = (x: number, y: number, z: number, s: number, c: Color) => {
      pos.push(x, y, z);
      phase.push(Math.random());
      size.push(s);
      color.push(c.r, c.g, c.b);
    };
    const { bulbs, garlands } = d;
    for (let k = 0; k < bulbs.length; k += 4) {
      const e = streetEdge(bulbs[k], bulbs[k + 1], bulbs[k + 2], bulbs[k + 3], this.ground);
      add(e.x, e.y + BULB_LIFT, e.z, 1.8, WARM);
    }
    const tint = new Color();
    for (const { a, b } of garlandEnds(garlands, this.ground)) {
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      const n = Math.max(2, Math.round(span / GARLAND_STEP));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const y = a.y + garlandY(t);
        // mostly warm white, now and then a cool one, like real strings
        tint.copy(i % 7 === 3 ? ICE : WARM);
        add(a.x + (b.x - a.x) * t, y, a.z + (b.z - a.z) * t, 1.4, tint);
      }
    }
    this.canalPoints = points(pos, phase, size, color, this.canal);
    this.group.add(this.canalPoints);
  }

  /** The radius of the tree's outer surface at height y (0 above the top). */
  private static treeRadius(y: number) {
    let r = 0;
    for (const t of TIERS) if (y >= t.y0 && y <= t.y0 + t.h) r = Math.max(r, t.r * (1 - (y - t.y0) / t.h));
    return r;
  }

  private buildTree() {
    const tree = new Group();
    tree.name = 'christmas-tree';
    const y0 = this.ground(NEUDE.x, NEUDE.z);
    tree.position.set(NEUDE.x, y0, NEUDE.z);
    tree.scale.setScalar(TREE_SCALE);

    const trunk = new Mesh(new CylinderGeometry(0.3, 0.4, 1.6, 8).translate(0, 0.8, 0),
      new MeshLambertMaterial({ color: '#4a3324', flatShading: true }));
    tree.add(trunk);
    const green = new MeshLambertMaterial({ color: '#1d5131', flatShading: true });
    for (const t of TIERS) {
      const cone = new Mesh(new ConeGeometry(t.r, t.h, 9).translate(0, t.y0 + t.h / 2, 0), green);
      cone.rotation.y = t.y0; // tiers not lined up
      cone.castShadow = true;
      tree.add(cone);
    }
    const top = TIERS[TIERS.length - 1];
    const star = new Mesh(new OctahedronGeometry(0.55), new MeshBasicMaterial({ color: '#ffd45c' }));
    star.position.y = top.y0 + top.h + 0.3;
    star.scale.set(1, 1.3, 0.45);
    tree.add(star);

    // a spiral of bulbs from the bottom tier up to the star, in turn warm white, gold and red
    const pos: number[] = [], phase: number[] = [], size: number[] = [], color: number[] = [];
    const lo = TIERS[0].y0 + 0.4, hi = top.y0 + top.h - 0.4;
    const cols = [WARM, GOLD, RED, WARM, GOLD];
    for (let i = 0; i < TREE_BULBS; i++) {
      const u = i / (TREE_BULBS - 1);
      const y = lo + (hi - lo) * u;
      const a = u * TREE_TURNS * Math.PI * 2;
      const r = Festive.treeRadius(y) + 0.12;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      phase.push(u);
      size.push(0.9 * TREE_SCALE); // point sizes are in metres and ignore the group's scale
      const c = cols[i % cols.length];
      color.push(c.r, c.g, c.b);
    }
    // the star glows too
    pos.push(0, star.position.y, 0);
    phase.push(1.2);
    size.push(4 * TREE_SCALE);
    color.push(GOLD.r, GOLD.g, GOLD.b);
    tree.add(points(pos, phase, size, color, this.treeLights, true));

    this.tree = tree;
    this.group.add(tree);
  }
}
