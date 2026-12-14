import {
  BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, type IUniform, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, MeshLambertMaterial, PlaneGeometry, Vector3,
} from 'three';
import { garlandEnds, garlandY, type Ground } from './festive';
import { dataPath } from '../area';
import { DOM_AXIS } from './domLights';

// bunting across the canals, on the December garlands' lines (lights.json)
const PENNANT_STEP = 1.1;   // m between pennants along the string
const PENNANT_W = 0.9;      // m across the top
const PENNANT_H = 1.1;      // m from the string to the tip
// the flags on the Dom: two poles slanting out of the spire just above the gables round its foot, on opposite
// sides (north-west and south-east), each with the national flag and the orange pennant above it, along the
// pole, flying towards the north-east (the wind is mostly south-west)
const POLE_FOOT = { y: 104.6, r: 4.0 }; // m: where a pole leaves the spire (an eight-sided cone, 6.8 m round at 99.9 m, its point at 112.3 m)
const POLE = 9;             // m long
const POLE_TILT = Math.PI / 4; // from upright, outwards
const FLAG_W = 5, FLAG_H = 3.4;
const WIMPEL_L = 9, WIMPEL_H = 0.8;

// linear colours
const ORANGE = new Color('#ff7a00').convertSRGBToLinear();
const RED = new Color('#ae1c28').convertSRGBToLinear();
const WHITE = new Color('#f4f4f4').convertSRGBToLinear();
const BLUE = new Color('#21468b').convertSRGBToLinear();

/** Lambert with vertex colours that waves: `wave` is GLSL adding to `transformed` (uTime in s), and a glow
 *  of its own colours at night (lit by the floodlights and the street lamps). */
function wavingMaterial(uniforms: Record<string, IUniform>, declarations: string, wave: string) {
  const m = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\n${declarations}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${wave}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * uGlow;');
  };
  m.customProgramCacheKey = () => `waving:${wave}`; // one helper, different waves: not one shader
  return m;
}

/**
 * King's Day (and Koningsnacht, the evening before): orange bunting across the Oudegracht and the
 * Nieuwegracht, and two national flags with the orange pennant on poles slanting out of the Dom's spire.
 * The Dom's own red, white and blue light is in domLights.ts.
 */
export class KingsDay {
  readonly group = new Group();
  private time = { value: 0 };
  private flagGlow = { value: 0 };
  private buntingGlow = { value: 0 };
  private loading?: Promise<void>;
  private active = false;

  constructor(private ground: Ground, private groundReady: () => Promise<void>) {
    this.group.name = 'kings-day';
    this.group.visible = false;
  }

  /** Every half second or so: is it King's Day (the calendar), how dark is it (0..1). */
  setState(active: boolean, night: number) {
    this.active = active;
    this.group.visible = active;
    if (active) this.loading ??= this.build();
    this.flagGlow.value = 0.45 * night;
    this.buntingGlow.value = 0.2 * night;
  }

  update(time: number) {
    if (this.active) this.time.value = time;
  }

  private async build() {
    await this.groundReady();
    this.buildFlags();
    try {
      const r = await fetch(dataPath('lights.json'));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.buildBunting((await r.json()).garlands);
    } catch (e) {
      console.warn('King\'s Day bunting unavailable', e);
    }
  }

  private buildBunting(garlands: number[]) {
    const pos: number[] = [], col: number[] = [], sway: number[] = [], line: number[] = [];
    for (const { a, b } of garlandEnds(garlands, this.ground)) {
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      if (span < 2) continue;
      // the pennants swing across the string
      const px = -(b.z - a.z) / span, pz = (b.x - a.x) / span;
      const at = (t: number) => [a.x + (b.x - a.x) * t, a.y + garlandY(t), a.z + (b.z - a.z) * t];
      const n = Math.max(1, Math.floor(span / PENNANT_STEP));
      for (let i = 0; i < n; i++) {
        const tc = (i + 0.5) / n, dt = PENNANT_W / 2 / span;
        const l = at(tc - dt), r = at(tc + dt), tip = at(tc);
        tip[1] -= PENNANT_H;
        pos.push(...l, ...r, ...tip);
        const c = ORANGE;
        const phase = Math.random() * 6.283;
        for (let v = 0; v < 3; v++) {
          col.push(c.r, c.g, c.b);
          sway.push(px, pz, v === 2 ? 1 : 0, phase);
        }
      }
      // the string itself
      const m = Math.max(2, Math.round(span / 2));
      for (let i = 0; i < m; i++) line.push(...at(i / m), ...at((i + 1) / m));
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSway', new Float32BufferAttribute(sway, 4));
    geo.computeBoundingSphere();
    const mat = wavingMaterial({ uTime: this.time, uGlow: this.buntingGlow }, 'attribute vec4 aSway;',
      'transformed.xz += aSway.xy * aSway.z * 0.22 * sin(uTime * 2.6 + aSway.w);');
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false; // the tips move
    const lg = new BufferGeometry();
    lg.setAttribute('position', new Float32BufferAttribute(line, 3));
    this.group.add(mesh, new LineSegments(lg, new LineBasicMaterial({ color: '#2a2a2a' })));
  }

  private buildFlags() {
    // the cloth waves more towards the fly end: local x from the pole outwards
    const mat = wavingMaterial({ uTime: this.time, uGlow: this.flagGlow }, '',
      'transformed.z += sin(transformed.x * 0.9 - uTime * 3.5) * 0.12 * transformed.x;');
    const poleMat = new MeshLambertMaterial({ color: '#d9d9d9', flatShading: true });
    const foot = this.ground(DOM_AXIS[0], DOM_AXIS[1]) + POLE_FOOT.y;
    const fly = new Vector3(1, 0, -1).normalize(); // to the north-east (scene +x east, -z north)
    for (const side of [-1, 1]) {
      // outwards: north-west or south-east, square to the wind; the pole leans that way
      const out = new Vector3(side, 0, side).normalize();
      const along = out.clone().multiplyScalar(Math.sin(POLE_TILT)).setY(Math.cos(POLE_TILT));
      const tip = new Vector3(DOM_AXIS[0], foot, DOM_AXIS[1]).addScaledVector(out, POLE_FOOT.r).addScaledVector(along, POLE);
      // local frame at the tip of the pole: x the fly direction, y up along the pole, z across the cloth
      const flag = new Group();
      flag.name = 'dom-flag';
      flag.position.copy(tip);
      flag.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(fly, along, fly.clone().cross(along)));
      flag.add(new Mesh(new CylinderGeometry(0.1, 0.16, POLE, 6).translate(0, -POLE / 2, 0), poleMat));

      // red, white and blue, the hoist along the pole: one row of quads per stripe, so each stripe is one colour
      const top = -WIMPEL_H - 0.5;
      const cloth = new PlaneGeometry(FLAG_W, FLAG_H, 12, 3).toNonIndexed().translate(FLAG_W / 2, top - FLAG_H / 2, 0);
      const p = cloth.getAttribute('position');
      const col: number[] = [];
      for (let t = 0; t < p.count; t += 3) {
        const yc = top - (p.getY(t) + p.getY(t + 1) + p.getY(t + 2)) / 3;
        const c = yc < FLAG_H / 3 ? RED : yc < (FLAG_H * 2) / 3 ? WHITE : BLUE;
        for (let v = 0; v < 3; v++) col.push(c.r, c.g, c.b);
      }
      cloth.setAttribute('color', new Float32BufferAttribute(col, 3));
      flag.add(new Mesh(cloth, mat));

      // the orange pennant above it: long, tapering, drooping a little towards its tip
      const S = 16, wp: number[] = [], wc: number[] = [];
      const edge = (u: number) => {
        const half = (WIMPEL_H / 2) * (1 - u), mid = -0.15 - WIMPEL_H / 2 - 0.8 * u * u;
        return [[WIMPEL_L * u, mid + half, 0], [WIMPEL_L * u, mid - half, 0]];
      };
      for (let i = 0; i < S; i++) {
        const [a, b] = edge(i / S), [c, d] = edge((i + 1) / S);
        wp.push(...a, ...b, ...c, ...b, ...d, ...c);
        for (let v = 0; v < 6; v++) wc.push(ORANGE.r, ORANGE.g, ORANGE.b);
      }
      const wimpel = new BufferGeometry();
      wimpel.setAttribute('position', new Float32BufferAttribute(wp, 3));
      wimpel.setAttribute('color', new Float32BufferAttribute(wc, 3));
      flag.add(new Mesh(wimpel, mat));

      for (const m of flag.children) { m.castShadow = true; m.frustumCulled = false; }
      this.group.add(flag);
    }
  }
}
