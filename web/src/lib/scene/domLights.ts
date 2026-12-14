import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, Points, ShaderMaterial,
} from 'three';
import { dataPath } from '../area';

/** Light colours (linear) and strengths: every night pale warm light, in December brighter, orange, twinkling;
 *  on King's Day red, white and blue, one colour per stage, as the real tower is lit then. Each look has a colour
 *  for each band of BANDS: from the foot to the first balcony, the upper square stage with that balcony, the
 *  lantern from the balcony round its foot; the floodlight has a fourth, for the church (past CHURCH_FROM), which
 *  stays dark on King's Day: only the tower is lit, and a fifth for the spire with its ball and cross (above
 *  SPIRE_FROM), dark but on King's Day, when it is red with the lantern. */
const one = (c: Color, n = 3) => Array.from({ length: n }, () => c.clone());
const DARK = new Color(0, 0, 0);
const LOOK = {
  normal: { glow: one(new Color(1.0, 0.8, 0.52)), strength: 1.0, flood: [...one(new Color(0.5, 0.38, 0.25), 4), DARK], twinkle: 0 },
  december: { glow: one(new Color(1.0, 0.34, 0.05)), strength: 1.35, flood: [...one(new Color(0.85, 0.38, 0.12), 4), DARK], twinkle: 1 },
  kingsday: {
    glow: [new Color(0.06, 0.12, 1.0), new Color(0.8, 0.84, 1.0), new Color(1.0, 0.05, 0.03)], strength: 1.5,
    flood: [new Color(0.03, 0.07, 1.0), new Color(0.5, 0.52, 0.6), new Color(1.2, 0.1, 0.05), DARK, new Color(1.2, 0.1, 0.05)],
    twinkle: 0,
  },
};
/** m above the foot (scene y): where the second and the third band start (dom_parts.RAILS: the first balcony,
 *  the balcony round the foot of the lantern) */
export const BANDS = [40.2, 70.4];
/** m from the tower's axis (DOM_AXIS, scene x and z) beyond which a floodlit face is the church's: the tower is
 *  some 20 m square */
export const CHURCH_FROM = 15;
/** m (scene y): above this a spire-coloured face is the Dom's spire, not one of the church's roofs (dom_parts.SPIRE_FROM) */
export const SPIRE_FROM = 90;
export const DOM_AXIS = [-2.53, -4.98]; // dom.json lantern
export type DomLook = keyof typeof LOOK;

const glowVertex = /* glsl */ `
  attribute float aPhase;
  varying float vPhase;
  varying float vY;
  void main() {
    vPhase = aPhase;
    vY = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const glowFragment = /* glsl */ `
  uniform vec3 uColor[3];
  uniform float uOn;
  uniform float uTime;
  uniform float uTwinkle;
  varying float vPhase;
  varying float vY;
  void main() {
    // each niche flickers on its own: slow swell plus now and then a quick sparkle
    float slow = 0.5 + 0.5 * sin(uTime * (0.9 + vPhase * 1.4) + vPhase * 37.0);
    float spark = pow(max(0.0, sin(uTime * (2.5 + vPhase * 3.0) + vPhase * 91.0)), 24.0);
    float tw = mix(1.0, 0.55 + 0.45 * slow + 0.8 * spark, uTwinkle);
    float lift = 1.1 - vY / 260.0; // floodlit from below
    vec3 c = vY < ${BANDS[0].toFixed(1)} ? uColor[0] : vY < ${BANDS[1].toFixed(1)} ? uColor[1] : uColor[2];
    gl_FragColor = vec4(c * tw * lift, uOn);
    #include <colorspace_fragment>
  }
`;

const lampVertex = /* glsl */ `
  attribute float aSize;
  uniform float uScale;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * uScale / -mv.z, 2.0, 512.0);
  }
`;
const lampFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOn;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r = dot(c, c);
    if (r > 1.0) discard;
    gl_FragColor = vec4(uColor * exp(-r * 3.5) * (1.0 - r) * uOn, 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * The Dom tower lit at night: its window niches and the inside of its open lantern glow
 * (pipeline/build_dom.py finds those faces in the tower model), a lamp hangs in the lantern, and the
 * stone is floodlit (city shader, uDomFlood). Pale warm light; in December brighter, orange, twinkling;
 * on King's Day blue, white and red from the foot up.
 */
export class DomLights {
  readonly group = new Group();
  private glow = { uColor: { value: [new Color(), new Color(), new Color()] }, uOn: { value: 0 }, uTime: { value: 0 }, uTwinkle: { value: 0 } };
  private lamp = { uColor: { value: new Color() }, uOn: { value: 0 }, uScale: { value: 800 } };
  private loading?: Promise<void>;
  private on = false;

  constructor(private flood: Color[]) {
    this.group.name = 'dom-lights';
    this.group.visible = false;
  }

  /** Every half second or so: how dark it is (0..1) and which look (the calendar). */
  setState(night: number, which: DomLook) {
    const look = LOOK[which];
    this.on = night > 0.01;
    this.group.visible = this.on;
    if (this.on) this.loading ??= this.load();
    look.glow.forEach((c, i) => this.glow.uColor.value[i].copy(c).multiplyScalar(look.strength));
    this.glow.uOn.value = night;
    this.glow.uTwinkle.value = look.twinkle;
    this.lamp.uColor.value.copy(look.glow[2]).multiplyScalar(look.strength * 0.9); // it hangs in the lantern
    this.lamp.uOn.value = night;
    look.flood.forEach((c, i) => this.flood[i].copy(c));
  }

  update(time: number, pxPerMetre: number) {
    if (!this.on) return;
    this.glow.uTime.value = time;
    this.lamp.uScale.value = pxPerMetre;
  }

  private async load() {
    try {
      const r = await fetch(dataPath('dom.json'));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.build(await r.json());
    } catch (e) {
      console.warn('Dom lights unavailable', e);
    }
  }

  private build(d: { tris: number[]; lantern?: [number, number, number, number] }) {
    const n = d.tris.length / 9;
    const phase = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) phase.fill(Math.random(), k * 3, k * 3 + 3);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(d.tris, 3));
    geo.setAttribute('aPhase', new Float32BufferAttribute(phase, 1));
    geo.computeBoundingSphere();
    const mesh = new Mesh(geo, new ShaderMaterial({
      uniforms: this.glow, vertexShader: glowVertex, fragmentShader: glowFragment,
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    }));
    mesh.renderOrder = 1;
    this.group.add(mesh);

    if (d.lantern) {
      // the lamp: a column of soft glows along the axis, seen only through the arches
      const [x, y0, y1, z] = d.lantern;
      const pos: number[] = [], size: number[] = [];
      for (let k = 0; k < 4; k++) {
        pos.push(x, y0 + ((k + 0.5) / 4) * (y1 - y0), z);
        size.push(16);
      }
      const lg = new BufferGeometry();
      lg.setAttribute('position', new Float32BufferAttribute(pos, 3));
      lg.setAttribute('aSize', new Float32BufferAttribute(size, 1));
      lg.computeBoundingSphere();
      const lamp = new Points(lg, new ShaderMaterial({
        uniforms: this.lamp, vertexShader: lampVertex, fragmentShader: lampFragment,
        transparent: true, depthWrite: false, blending: AdditiveBlending,
      }));
      lamp.renderOrder = 2;
      this.group.add(lamp);
    }
  }
}
