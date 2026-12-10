import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, Points, ShaderMaterial,
} from 'three';
import { dataPath } from '../area';

/** Light colours (linear) and strengths: every night pale warm light, in December brighter, orange, twinkling;
 *  on King's Day a deep, steady orange. */
const LOOK = {
  normal: { glow: new Color(1.0, 0.8, 0.52), strength: 1.0, flood: new Color(0.5, 0.38, 0.25), twinkle: 0 },
  december: { glow: new Color(1.0, 0.34, 0.05), strength: 1.35, flood: new Color(0.85, 0.38, 0.12), twinkle: 1 },
  kingsday: { glow: new Color(1.0, 0.25, 0.0), strength: 1.5, flood: new Color(1.0, 0.3, 0.02), twinkle: 0 },
};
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
  uniform vec3 uColor;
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
    gl_FragColor = vec4(uColor * tw * lift, uOn);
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
 * on King's Day deep orange.
 */
export class DomLights {
  readonly group = new Group();
  private glow = { uColor: { value: new Color() }, uOn: { value: 0 }, uTime: { value: 0 }, uTwinkle: { value: 0 } };
  private lamp = { uColor: { value: new Color() }, uOn: { value: 0 }, uScale: { value: 800 } };
  private loading?: Promise<void>;
  private on = false;

  constructor(private flood: Color) {
    this.group.name = 'dom-lights';
    this.group.visible = false;
  }

  /** Every half second or so: how dark it is (0..1) and which look (the calendar). */
  setState(night: number, which: DomLook) {
    const look = LOOK[which];
    this.on = night > 0.01;
    this.group.visible = this.on;
    if (this.on) this.loading ??= this.load();
    this.glow.uColor.value.copy(look.glow).multiplyScalar(look.strength);
    this.glow.uOn.value = night;
    this.glow.uTwinkle.value = look.twinkle;
    this.lamp.uColor.value.copy(look.glow).multiplyScalar(look.strength * 0.9);
    this.lamp.uOn.value = night;
    this.flood.copy(look.flood);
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
