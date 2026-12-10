import {
  BufferGeometry, Color, CylinderGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh,
  Matrix4, MeshBasicMaterial, Quaternion, ShaderMaterial, Mesh, Vector3,
} from 'three';
import type { Polyline } from '../live/transit';

const STEP = 3;       // m between ribbon samples
const LIFT = 0.6;     // m above the line, so the ribbon lies on top of the road
const MAX_STOPS = 200;
const DASH = 5;       // dash period in ribbon widths, so the pattern looks the same at every zoom
const DASH_ON = 0.6;  // part of the period that is drawn
const PASSED = 0.82;  // grey of the part already driven (linear), for the ribbon and its stops

const vertexShader = /* glsl */ `
  attribute vec3 aSide;
  attribute float aS;
  uniform float uWidth;
  varying float vS;
  varying float vDash;
  void main() {
    vS = aS;
    vDash = aS / (uWidth * ${DASH.toFixed(1)});
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aSide * (0.5 * uWidth), 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uS;
  uniform float uDir;
  varying float vS;
  varying float vDash;
  void main() {
    if (fract(vDash) > ${DASH_ON.toFixed(2)}) discard;
    float ahead = step(0.0, (vS - uS) * uDir);
    gl_FragColor = vec4(mix(vec3(${PASSED.toFixed(2)}), uColor, ahead), mix(0.35, 0.9, ahead));
    #ifdef XRAY
      gl_FragColor.a *= 0.3;
    #endif
    #include <colorspace_fragment>
  }
`;

/** A flat ribbon along a line from s0 to s1, lifted onto the road or track. Attributes: aSide (the unit
 *  sideways vector, for a width set in the vertex shader) and aS (distance along the line). */
export function ribbonGeometry(line: Polyline, s0: number, s1: number, lift = LIFT): BufferGeometry {
  const n = Math.max(2, Math.ceil((s1 - s0) / STEP) + 1);
  const pos = new Float32Array(n * 6), side = new Float32Array(n * 6), along = new Float32Array(n * 2);
  const idx: number[] = [];
  const p = { x: 0, z: 0, h: 0, y: 0 };
  for (let k = 0; k < n; k++) {
    const s = Math.min(s1, s0 + k * STEP);
    line.at(s, p);
    const y = (p.y ?? 0) + lift, cx = Math.cos(p.h), cz = -Math.sin(p.h);
    pos.set([p.x, y, p.z, p.x, y, p.z], k * 6);
    side.set([cx, 0, cz, -cx, 0, -cz], k * 6);
    along[2 * k] = along[2 * k + 1] = s;
    if (k > 0) { const a = 2 * k - 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('aSide', new Float32BufferAttribute(side, 3));
  geo.setAttribute('aS', new Float32BufferAttribute(along, 1));
  geo.setIndex(idx);
  return geo;
}

/** The route of the selected vehicle: a dashed ribbon along its line (the part already driven faded)
 *  with a disc in the same colours at every stop. Hidden parts (behind buildings) show faintly, like an x-ray. */
export class RouteOverlay {
  readonly group = new Group();
  private line?: Polyline;
  private stops: number[] = [];
  private uniforms = {
    uColor: { value: new Color() }, uS: { value: 0 }, uDir: { value: 1 }, uWidth: { value: 4 },
  };
  private ribbon?: Mesh;
  private xray?: Mesh;
  private discs: InstancedMesh;
  private passed = new Color().setRGB(PASSED, PASSED, PASSED);
  private m4 = new Matrix4();
  private q = new Quaternion();
  private v = new Vector3();
  private sc = new Vector3();
  private p = { x: 0, z: 0, h: 0, y: 0 };

  constructor() {
    this.group.name = 'route';
    const disc = new CylinderGeometry(1, 1, 1, 20);
    this.discs = new InstancedMesh(disc, new MeshBasicMaterial({ transparent: true, depthWrite: false }), MAX_STOPS);
    this.discs.instanceMatrix.setUsage(DynamicDrawUsage);
    this.discs.count = 0;
    this.discs.frustumCulled = false;
    this.discs.renderOrder = 5;
    for (let k = 0; k < MAX_STOPS; k++) this.discs.setColorAt(k, this.passed);
    this.group.add(this.discs);
  }

  /** Show this line with stops at these distances along it (or nothing). */
  show(line: Polyline | undefined, stops: number[], color: string) {
    this.uniforms.uColor.value.set(color);
    if (line === this.line && stops.join() === this.stops.join()) return;
    this.clear();
    this.line = line;
    this.stops = stops.slice(0, MAX_STOPS);
    if (!line) return;

    const geo = ribbonGeometry(line, 0, line.length);
    const mat = (xray: boolean) => new ShaderMaterial({
      uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
      depthTest: !xray, side: DoubleSide, defines: xray ? { XRAY: '' } : {},
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.xray = new Mesh(geo, mat(true));
    this.ribbon = new Mesh(geo, mat(false));
    this.xray.renderOrder = 3;
    this.ribbon.renderOrder = 4;
    this.xray.frustumCulled = this.ribbon.frustumCulled = false;
    this.group.add(this.xray, this.ribbon);
  }

  /** Each frame: where the vehicle is (s along the line, dir +1/-1) and how far the camera is; `street`:
   *  seen from inside the vehicle (riding along), where a thin guide line is enough. */
  update(s: number, dir: number, camDist: number, street = false) {
    if (!this.line) return;
    // ribbon about a quarter of a road wide; discs sized from the road width so they stay easy to spot
    const w = street ? 1.2 : Math.max(3, Math.min(40, camDist * 0.006));
    this.uniforms.uWidth.value = w * 0.25;
    this.uniforms.uS.value = s;
    this.uniforms.uDir.value = dir;
    let next = true;
    for (let k = 0; k < this.stops.length; k++) {
      const ss = this.stops[k];
      const ahead = (ss - s) * dir >= -2;
      const r = w * (ahead && next ? 1.7 : 1.25); // well wider than the ribbon; the next stop larger still
      if (ahead) next = false;
      const p = this.line.at(ss, this.p);
      // seen from the street a thick disc reads as a block on the road: flat then
      this.m4.compose(this.v.set(p.x, (p.y ?? 0) + LIFT + (street ? 0.02 : 0.2), p.z), this.q, this.sc.set(r, street ? 0.04 : 0.4, r));
      this.discs.setMatrixAt(k, this.m4);
      this.discs.setColorAt(k, ahead ? this.uniforms.uColor.value : this.passed);
    }
    this.discs.count = this.stops.length;
    this.discs.instanceMatrix.needsUpdate = true;
    if (this.discs.instanceColor) this.discs.instanceColor.needsUpdate = true;
  }

  clear() {
    for (const m of [this.ribbon, this.xray]) {
      if (!m) continue;
      this.group.remove(m);
      (m.material as ShaderMaterial).dispose();
    }
    this.ribbon?.geometry.dispose();
    this.ribbon = this.xray = undefined;
    this.line = undefined;
    this.stops = [];
    this.discs.count = 0;
  }
}
