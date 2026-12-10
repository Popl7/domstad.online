import { Color, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import type { Stretch } from '../live/disruptions';
import { ribbonGeometry } from './route';

/** Colours of the glowing track: faults and calamities red, planned works orange. Also used in the HUD. */
export const DISRUPTION_COLOR = { fault: '#e0533d', works: '#ff9a1f' };
export const disruptionColor = (type: string) => (type === 'MAINTENANCE' ? DISRUPTION_COLOR.works : DISRUPTION_COLOR.fault);

const LIFT = 1.0; // m above the track, above the route line (0.6)

const vertexShader = /* glsl */ `
  attribute vec3 aSide;
  uniform float uWidth;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + aSide * (0.5 * uWidth), 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPulse;
  void main() {
    gl_FragColor = vec4(uColor, mix(0.45, 0.9, uPulse));
    #ifdef XRAY
      gl_FragColor.a *= 0.3;
    #endif
    #include <colorspace_fragment>
  }
`;

/** The track an NS disruption affects, glowing with a slow pulse; behind buildings faintly, like an x-ray. */
export class DisruptionLayer {
  readonly group = new Group();
  private meshes: Mesh[] = [];
  private uniforms = new Map<string, { uColor: { value: Color }; uPulse: { value: number }; uWidth: { value: number } }>();

  constructor() {
    this.group.name = 'disruptions';
  }

  /** Draw these stretches (replaces what was drawn). */
  set(stretches: Stretch[]) {
    this.clear();
    for (const st of stretches) {
      const geo = ribbonGeometry(st.line, st.s0, st.s1, LIFT);
      const color = disruptionColor(st.type);
      let u = this.uniforms.get(color);
      if (!u) {
        u = { uColor: { value: new Color(color) }, uPulse: { value: 0 }, uWidth: { value: 4 } };
        this.uniforms.set(color, u);
      }
      for (const xray of [true, false]) {
        const mesh = new Mesh(geo, new ShaderMaterial({
          uniforms: u, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: !xray,
          side: DoubleSide, defines: xray ? { XRAY: '' } : {},
          polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
        }));
        mesh.renderOrder = xray ? 2 : 3; // under the route line (3, 4), which is drawn after
        mesh.frustumCulled = false;
        this.meshes.push(mesh);
        this.group.add(mesh);
      }
    }
  }

  /** Each frame: time in seconds for the pulse, the view distance for the width; hidden riding along. */
  update(time: number, viewDist: number, street: boolean) {
    this.group.visible = !street && this.meshes.length > 0;
    if (!this.group.visible) return;
    // wider than the route line (a quarter of this), so both read where they overlap
    const w = Math.max(3, Math.min(40, viewDist * 0.006)) * 0.6;
    const pulse = 0.5 - 0.5 * Math.cos((time * Math.PI * 2) / 2.2);
    for (const u of this.uniforms.values()) { u.uWidth.value = w; u.uPulse.value = pulse; }
  }

  private clear() {
    const geos = new Set(this.meshes.map((m) => m.geometry));
    for (const m of this.meshes) { this.group.remove(m); (m.material as ShaderMaterial).dispose(); }
    for (const g of geos) g.dispose();
    this.meshes = [];
  }
}
