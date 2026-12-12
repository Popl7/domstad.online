import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh, Matrix4,
  Points, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import type { Mode } from '../state.svelte';

const MAX_VEHICLES = 6000;
/** headlights warm white, tail lights red (linear) */
const FRONT = new Color(1.0, 0.88, 0.62);
const REAR = new Color(1.0, 0.05, 0.02);
/** per mode: lamp height above the road (front, rear), inset from the side, halo size (m), beam length (m) */
const LAMPS: Record<Mode, { front: number; rear: number; inset: number; halo: number; beam: number }> = {
  bus: { front: 0.85, rear: 1.05, inset: 0.4, halo: 2.2, beam: 22 },
  tram: { front: 1.05, rear: 1.15, inset: 0.45, halo: 2.4, beam: 26 },
  train: { front: 1.25, rear: 1.25, inset: 0.5, halo: 2.8, beam: 35 },
};
/** timetable-only vehicles light up less (their body is drawn like any other since 0.40.0) */
const SCHED_DIM = 0.6;

const lampVertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute vec3 aDir;
  uniform float uScale;
  uniform float uOn;
  varying vec3 vColor;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    // brightest seen head-on, dimmer from the side; from behind the vehicle's body hides it
    float facing = smoothstep(-0.3, 0.75, dot(aDir, normalize(cameraPosition - wp.xyz)));
    vec4 mv = viewMatrix * wp;
    // pull the sprite a little towards the camera so the vehicle's own front doesn't cut the halo
    mv.xyz *= max(0.0, 1.0 - 0.8 / length(mv.xyz));
    gl_Position = projectionMatrix * mv;
    float px = aSize * uScale / -mv.z * (0.45 + 0.55 * uOn); // the halo widens as it gets dark
    gl_PointSize = clamp(px, mix(1.5, 3.0, uOn), 128.0);
    // by day only close by: far out the lamps would be specks of noise
    vColor = aColor * (0.35 + 0.65 * facing) * mix(smoothstep(2.0, 8.0, px), 1.0, uOn);
  }
`;
const lampFragment = /* glsl */ `
  uniform float uOn;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float core = smoothstep(0.05, 0.015, r2);           // the lamp itself, nearly white hot
    float halo = exp(-r2 * 5.0) * (1.0 - r2);           // the soft glow around it
    vec3 col = mix(vColor, vec3(length(vColor)), 0.15) * core * 1.4 + vColor * halo * (0.3 + 0.7 * uOn);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const CONE = 0.7;
/** Beam geometry, 1 m long (scaled to the beam length): +z ahead, from the nose at z = 0. */
const W0 = 0.06, W1 = 0.22; // half-width at the nose and at the far end, in beam lengths
const beamVertex = /* glsl */ `
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const beamFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOn;
  varying vec3 vLocal;
  void main() {
    float t = clamp(vLocal.z, 0.0, 1.0);
    float lat = vLocal.x / mix(${W0}, ${W1}, t);
    float across = max(0.0, 1.0 - lat * lat);
    // the light pool on the road, plus the fainter cone in the air above it (vLocal.y > 0)
    // (the cone reaches the road at ${CONE} of the beam: it fades out by then)
    float k = vLocal.y > 0.001 ? 0.3 * (1.0 - t / ${CONE}) : 1.0;
    float i = pow(1.0 - t, 2.0) * smoothstep(0.0, 0.06, t) * across * k;
    gl_FragColor = vec4(uColor * i * uOn * 0.3, 1.0);
    #include <colorspace_fragment>
  }
`;

/** The pool of light on the road (y = 0) and a cone from lamp height (y = 1) down to it, 1 m long. */
function beamGeometry() {
  const pos: number[] = [], idx: number[] = [];
  const SEG = 10;
  const strip = (y0: number, y1: number, len: number) => {
    const base = pos.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG, z = t * len, h = W0 + (W1 - W0) * z, y = y0 + (y1 - y0) * t;
      pos.push(-h, y, z, h, y, z);
    }
    for (let k = 0; k < SEG; k++) {
      const a = base + k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  strip(0, 0, 1);
  strip(1, 0, CONE); // y is in metres of lamp height: the instance scales y by it
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Head and tail lights of buses, trams and trains: a lamp with a halo at each corner of the front
 * (warm white) and the back (red), and at night a beam of light on the road ahead. By day the lamps
 * are small; they and their halos grow as it gets dark.
 */
export class VehicleLights {
  readonly group = new Group();
  private lampUniforms = { uScale: { value: 800 }, uOn: { value: 0 } };
  private beamUniforms = { uColor: { value: FRONT.clone() }, uOn: { value: 0 } };
  private pos = new Float32Array(MAX_VEHICLES * 4 * 3);
  private col = new Float32Array(MAX_VEHICLES * 4 * 3);
  private size = new Float32Array(MAX_VEHICLES * 4);
  private dir = new Float32Array(MAX_VEHICLES * 4 * 3);
  private lampGeo = new BufferGeometry();
  private beams: InstancedMesh;
  private lamps = 0;
  private beamCount = 0;
  private m4 = new Matrix4();
  private q = new Quaternion();
  private up = new Vector3(0, 1, 0);
  private v3 = new Vector3();
  private s3 = new Vector3();

  constructor() {
    this.group.name = 'vehicle-lights';
    for (const [name, arr, n] of [['position', this.pos, 3], ['aColor', this.col, 3], ['aSize', this.size, 1],
      ['aDir', this.dir, 3]] as const) {
      const a = new BufferAttribute(arr, n); // not Float32BufferAttribute: that copies the array
      a.setUsage(DynamicDrawUsage);
      this.lampGeo.setAttribute(name, a);
    }
    this.lampGeo.setDrawRange(0, 0);
    const points = new Points(this.lampGeo, new ShaderMaterial({
      uniforms: this.lampUniforms, vertexShader: lampVertex, fragmentShader: lampFragment,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }));
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.beams = new InstancedMesh(beamGeometry(), new ShaderMaterial({
      uniforms: this.beamUniforms, vertexShader: beamVertex, fragmentShader: beamFragment,
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }), MAX_VEHICLES);
    this.beams.instanceMatrix.setUsage(DynamicDrawUsage);
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 2;
    this.group.add(this.beams, points);
  }

  private beamsOn = true;
  private night = 0;

  /** how dark it is, 0 (day) .. 1 (night) */
  setNight(night: number) {
    this.night = night;
    this.lampUniforms.uOn.value = night;
    this.beamUniforms.uOn.value = night;
    this.beams.visible = this.beamsOn && night > 0.02;
  }

  /** Eco 2: no light beams on the road (large additive shapes: costly per pixel); the lamps stay. */
  setBeams(on: boolean) {
    this.beamsOn = on;
    this.setNight(this.night);
  }

  /** drawing-buffer pixels per metre at 1 m from the camera */
  setScale(pxPerMetre: number) {
    this.lampUniforms.uScale.value = pxPerMetre;
  }

  begin() {
    this.lamps = 0;
    this.beamCount = 0;
  }

  /**
   * One vehicle: its first car's middle (x, y, z), heading h (towards the nose) and length, and the same
   * for its last car. y is the road under the car. `live`: false for timetable-only vehicles.
   */
  add(mode: Mode, w: number, live: boolean,
    fx: number, fy: number, fz: number, fh: number, fLen: number,
    rx: number, ry: number, rz: number, rh: number, rLen: number) {
    if (this.beamCount >= MAX_VEHICLES) return;
    const spec = LAMPS[mode], dim = live ? 1 : SCHED_DIM, side = w / 2 - spec.inset;
    const corner = (x: number, y: number, z: number, h: number, len: number, back: boolean) => {
      const s = back ? -1 : 1, fdx = Math.sin(h) * s, fdz = Math.cos(h) * s;
      const cx = x + fdx * (len / 2 + 0.05), cz = z + fdz * (len / 2 + 0.05);
      const color = back ? REAR : FRONT, height = back ? spec.rear : spec.front;
      for (const lr of [-1, 1]) {
        const i = this.lamps++;
        // right of the heading is (cos h, -sin h)
        this.pos[i * 3] = cx + Math.cos(h) * side * lr;
        this.pos[i * 3 + 1] = y + height;
        this.pos[i * 3 + 2] = cz - Math.sin(h) * side * lr;
        this.col[i * 3] = color.r * dim; this.col[i * 3 + 1] = color.g * dim; this.col[i * 3 + 2] = color.b * dim;
        this.size[i] = back ? spec.halo * 0.75 : spec.halo;
        this.dir[i * 3] = fdx; this.dir[i * 3 + 1] = 0; this.dir[i * 3 + 2] = fdz;
      }
      return { cx, cz };
    };
    const nose = corner(fx, fy, fz, fh, fLen, false);
    corner(rx, ry, rz, rh, rLen, true);

    if (!this.beams.visible) return;
    this.q.setFromAxisAngle(this.up, fh);
    this.m4.compose(this.v3.set(nose.cx, fy + 0.08, nose.cz), this.q,
      this.s3.set(spec.beam, spec.front, spec.beam));
    this.beams.setMatrixAt(this.beamCount++, this.m4);
  }

  end() {
    for (const name of ['position', 'aColor', 'aSize', 'aDir']) {
      const a = this.lampGeo.getAttribute(name);
      a.needsUpdate = true;
    }
    this.lampGeo.setDrawRange(0, this.lamps);
    this.beams.count = this.beamCount;
    this.beams.instanceMatrix.needsUpdate = true;
  }
}
