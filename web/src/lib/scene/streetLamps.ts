import {
  AdditiveBlending, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Float32BufferAttribute,
  Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, Points, Quaternion, RingGeometry, ShaderMaterial, UniformsLib, UniformsUtils,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { dataPath } from '../area';

export type Ground = (x: number, z: number) => number;

const POST_H = 5.0;   // m: a street lamp, its lantern on top
const MAST_H = 10.0;  // m: a mast along a through road
const ARM = 1.8;      // m: its arm reaches out over the road
const SINK = 0.6;     // m: posts reach this far below their foot, so a slope or a rounded height doesn't lift them
const POOL = 7;       // m: radius of the light on the street around a lamp
const POOL_MAST = 11;
const POST_R = 650;   // m from the camera: posts drawn this close (further they are less than a pixel wide)
const POOL_R = 450;   // m: pools of light this close
const CELL = 100;     // m: grid of the index for finding the lamps near the camera
const MAX_NEAR = 12000;

const LED = new Color(1.0, 0.8, 0.52);     // linear: warm white, as most of Utrecht's lamps are now
const SODIUM = new Color(1.0, 0.5, 0.14);  // the orange of the old sodium lamps, a few left
const GLASS_DAY = new Color('#8a9197');     // the lantern's glass by day
const GLASS_NIGHT = new Color(1.0, 0.86, 0.62);

const headVertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uScale;
  uniform float uOn;
  varying vec3 vColor;
  varying float vCore;
  #include <fog_pars_vertex>
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec4 mv = mvPosition;
    // pull the sprite towards the camera, so the lantern's own cap doesn't cut the glow
    mv.xyz *= max(0.0, 1.0 - 0.7 / length(mv.xyz));
    gl_Position = projectionMatrix * mv;
    #include <fog_vertex>
    float px = aSize * uScale / -mv.z;
    gl_PointSize = clamp(px, 1.5, 64.0);
    // far out a lamp is a speck: dimmer, so a whole district is a glow rather than a sheet of white
    vColor = aColor * uOn * mix(0.55, 1.0, smoothstep(2.0, 10.0, px));
    vCore = clamp(px / 24.0, 0.0, 1.0);
  }
`;
const headFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vCore;
  #include <fog_pars_fragment>
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    // close by: a small bright lantern in a wide soft halo; far out the halo is all there is
    float core = smoothstep(mix(0.5, 0.06, vCore), 0.0, r2);
    float halo = exp(-r2 * 5.0) * (1.0 - r2) * 0.55;
    gl_FragColor = vec4(vColor * (core * 1.3 + halo), 1.0);
    // the fog hides the far ground in the sky: the lamps there fade out with it (dimmed, as the light adds up)
    #ifdef USE_FOG
      gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    #include <colorspace_fragment>
  }
`;
const poolVertex = /* glsl */ `
  varying vec3 vColor;
  varying vec2 vLocal;
  void main() {
    vLocal = position.xz;
    vColor = instanceColor;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const poolFragment = /* glsl */ `
  uniform float uOn;
  varying vec3 vColor;
  varying vec2 vLocal;
  void main() {
    float r = length(vLocal);
    if (r > 1.0) discard;
    float i = pow(1.0 - r, 1.8);
    gl_FragColor = vec4(vColor * i * uOn * 0.22, 1.0);
    #include <colorspace_fragment>
  }
`;

/** Metal parts, then the lamp (group 1: lit after dark). */
const parts = (metal: BufferGeometry[], lamp: BufferGeometry[]) => mergeGeometries([
  mergeGeometries(metal.map((g) => g.toNonIndexed())), mergeGeometries(lamp.map((g) => g.toNonIndexed())),
], true);

/** A street lamp's post with its lantern on top; foot at y = 0. */
function postGeometry() {
  return parts([
    new CylinderGeometry(0.06, 0.09, POST_H + SINK, 5).translate(0, (POST_H + SINK) / 2 - SINK, 0),
    new ConeGeometry(0.27, 0.2, 6).translate(0, POST_H + 0.42, 0),
  ], [new CylinderGeometry(0.24, 0.11, 0.32, 6).translate(0, POST_H + 0.16, 0)]);
}

/** A mast with its arm out towards +z and the luminaire at the end. */
function mastGeometry() {
  return parts([
    new CylinderGeometry(0.08, 0.15, MAST_H + SINK, 5).translate(0, (MAST_H + SINK) / 2 - SINK, 0),
    new BoxGeometry(0.08, 0.08, ARM).translate(0, MAST_H - 0.04, ARM / 2),
    new BoxGeometry(0.28, 0.08, 0.7).translate(0, MAST_H - 0.04, ARM - 0.1),
  ], [new BoxGeometry(0.22, 0.05, 0.6).translate(0, MAST_H - 0.1, ARM - 0.1)]);
}

interface Lamps {
  n: number;
  mast: number;          // lamps [0, mast) are posts, [mast, n) masts
  x: Float32Array; y: Float32Array; z: Float32Array; // the foot
  a: Float32Array;       // a mast's arm direction (radians, 0 = +z)
  pool: Float32Array;    // radius of its light on the street (0: none, it stands over a drop)
  old: Uint8Array;       // 1: an old sodium lamp
  cells: Map<number, number[]>;
}

/**
 * Street lamps (BGT lamp posts, pipeline/build_lamps.py): posts close to the camera, all day; after dark
 * a glowing lantern on every one of them, as far as the city goes, and a pool of light on the street around
 * the ones close by. Eco 2: only the lanterns.
 */
export class StreetLamps {
  readonly group = new Group();
  private headUniforms = { uScale: { value: 800 }, uOn: { value: 0 } };
  private poolUniforms = { uOn: { value: 0 } };
  private lamps?: Lamps;
  private heads?: Points;
  private posts?: InstancedMesh;
  private masts?: InstancedMesh;
  private pools?: InstancedMesh;
  private loading?: Promise<void>;
  private lean = false;
  private lantern = new MeshBasicMaterial({ color: GLASS_DAY });
  private night = 0;
  private at = new Vector3(Infinity, 0, 0);

  constructor(private ground: Ground, private groundReady: () => Promise<void>) {
    this.group.name = 'street-lamps';
  }

  /** Every half second or so: how dark it is (0..1). Loads the lamps the first time. */
  setNight(night: number) {
    this.night = night;
    this.loading ??= this.load();
    this.headUniforms.uOn.value = night;
    this.lantern.color.copy(GLASS_DAY).lerp(GLASS_NIGHT, night);
    this.poolUniforms.uOn.value = night;
    if (this.heads) this.heads.visible = night > 0.02;
    if (this.pools) this.pools.visible = !this.lean && night > 0.02;
  }

  /** Eco 2: the lanterns only, no posts and no light on the street. */
  setLean(lean: boolean) {
    this.lean = lean;
    if (this.posts) this.posts.visible = this.masts!.visible = !lean;
    this.setNight(this.night);
  }

  /** Each frame: drawing-buffer pixels per metre at 1 m from the camera. */
  setScale(pxPerMetre: number) {
    this.headUniforms.uScale.value = pxPerMetre;
  }

  /** Now and then: the posts and pools close to the camera. */
  update(camera: Vector3) {
    const L = this.lamps;
    if (!L || this.at.distanceToSquared(camera) < 25 * 25) return;
    this.at.copy(camera);
    const posts = this.posts!, masts = this.masts!, pools = this.pools!;
    let np = 0, nm = 0, nl = 0;
    const lift = camera.y - this.ground(camera.x, camera.z);
    const reach = Math.sqrt(Math.max(0, POST_R * POST_R - lift * lift));
    if (reach > 0) {
      const m = new Matrix4(), q = new Quaternion(), s = new Vector3(1, 1, 1), v = new Vector3(), up = new Vector3(0, 1, 0);
      const poolR2 = POOL_R * POOL_R - lift * lift;
      const c0 = Math.floor((camera.x - reach) / CELL), c1 = Math.floor((camera.x + reach) / CELL);
      const r0 = Math.floor((camera.z - reach) / CELL), r1 = Math.floor((camera.z + reach) / CELL);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const list = L.cells.get(r * 65536 + c);
          if (!list) continue;
          for (const k of list) {
            const dx = L.x[k] - camera.x, dz = L.z[k] - camera.z, d2 = dx * dx + dz * dz;
            if (d2 > reach * reach || np + nm >= MAX_NEAR) continue;
            if (k < L.mast) {
              m.makeTranslation(L.x[k], L.y[k], L.z[k]);
              posts.setMatrixAt(np++, m);
            } else {
              q.setFromAxisAngle(up, L.a[k]);
              m.compose(v.set(L.x[k], L.y[k], L.z[k]), q, s.set(1, 1, 1));
              masts.setMatrixAt(nm++, m);
            }
            const pr = L.pool[k];
            if (pr > 0 && d2 < poolR2) {
              const arm = k < L.mast ? 0 : ARM;
              m.compose(v.set(L.x[k] + Math.sin(L.a[k]) * arm, L.y[k] + 0.06, L.z[k] + Math.cos(L.a[k]) * arm), q.identity(), s.set(pr, 1, pr));
              pools.setColorAt(nl, L.old[k] ? SODIUM : LED);
              pools.setMatrixAt(nl++, m);
            }
          }
        }
      }
    }
    posts.count = np; masts.count = nm; pools.count = nl;
    for (const im of [posts, masts, pools]) im.instanceMatrix.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
  }

  private async load() {
    try {
      const r = await fetch(dataPath('lamps.json'));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { lamps: number[]; tall: number[] };
      await this.groundReady();
      this.build(d);
    } catch (e) {
      console.warn('street lamps unavailable', e);
    }
  }

  private build(d: { lamps: number[]; tall: number[] }) {
    const mast = d.lamps.length / 3, n = mast + d.tall.length / 4;
    const L: Lamps = {
      n, mast, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), a: new Float32Array(n),
      pool: new Float32Array(n), old: new Uint8Array(n), cells: new Map(),
    };
    for (let k = 0; k < n; k++) {
      const t = k >= mast, o = t ? (k - mast) * 4 : k * 3, src = t ? d.tall : d.lamps;
      L.x[k] = src[o] / 10; L.z[k] = src[o + 1] / 10; L.y[k] = src[o + 2] / 10;
      L.a[k] = t ? (src[o + 3] * Math.PI) / 180 : 0;
      const key = Math.floor(L.z[k] / CELL) * 65536 + Math.floor(L.x[k] / CELL);
      let list = L.cells.get(key);
      if (!list) L.cells.set(key, (list = []));
      list.push(k);
      L.pool[k] = this.poolRadius(L, k, t ? POOL_MAST : POOL);
    }
    this.lamps = L;

    // the lanterns: one point each, warm white, now and then an old orange one
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const t = k >= mast;
      pos[k * 3] = L.x[k] + (t ? Math.sin(L.a[k]) * (ARM - 0.1) : 0);
      pos[k * 3 + 1] = L.y[k] + (t ? MAST_H - 0.25 : POST_H + 0.05);
      pos[k * 3 + 2] = L.z[k] + (t ? Math.cos(L.a[k]) * (ARM - 0.1) : 0);
      const h = Math.abs(Math.sin(L.x[k] * 12.9898 + L.z[k] * 78.233) * 43758.5453) % 1;
      L.old[k] = h < 0.08 ? 1 : 0;
      const c = L.old[k] ? SODIUM : LED;
      col.set([c.r, c.g, c.b], k * 3);
      size[k] = t ? 3.2 : 2.6;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new Float32BufferAttribute(col, 3));
    geo.setAttribute('aSize', new Float32BufferAttribute(size, 1));
    geo.computeBoundingSphere();
    this.heads = new Points(geo, new ShaderMaterial({
      uniforms: { ...UniformsUtils.clone(UniformsLib.fog), ...this.headUniforms }, fog: true, vertexShader: headVertex, fragmentShader: headFragment,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
    }));
    this.heads.renderOrder = 2;

    const metal = new MeshLambertMaterial({ color: '#3d4245', flatShading: true });
    this.posts = new InstancedMesh(postGeometry(), [metal, this.lantern], MAX_NEAR);
    this.masts = new InstancedMesh(mastGeometry(), [metal, this.lantern], MAX_NEAR);
    const ring = new RingGeometry(0, 1, 20, 1).rotateX(-Math.PI / 2);
    this.pools = new InstancedMesh(ring, new ShaderMaterial({
      uniforms: this.poolUniforms, vertexShader: poolVertex, fragmentShader: poolFragment,
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }), MAX_NEAR);
    this.pools.setColorAt(0, LED); // makes its instanceColor buffer
    this.pools.instanceColor!.setUsage(DynamicDrawUsage);
    for (const im of [this.posts, this.masts, this.pools]) {
      im.instanceMatrix.setUsage(DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
    }
    this.pools.renderOrder = 1;
    this.group.add(this.posts, this.masts, this.pools, this.heads);
    this.setLean(this.lean);
  }

  /** How far the light reaches on the street around lamp k, up to r: not past a drop (a quay's edge, a
   *  canal), where a flat pool would hang in the air. 0 when there is no room for one. */
  private poolRadius(L: Lamps, k: number, r: number) {
    const foot = L.y[k];
    let reach = r;
    for (let i = 0; i < 8; i++) {
      const dx = Math.sin((i * Math.PI) / 4), dz = Math.cos((i * Math.PI) / 4);
      for (let t = 2; t <= reach; t += 2) {
        if (this.ground(L.x[k] + dx * t, L.z[k] + dz * t) < foot - 1.2) { reach = t - 1; break; }
      }
    }
    return reach >= 3 ? reach : 0;
  }
}
