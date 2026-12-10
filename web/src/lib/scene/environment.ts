import {
  Color, DirectionalLight, Fog, HemisphereLight, MathUtils, Mesh, MeshLambertMaterial,
  PlaneGeometry, Scene, Vector3, Group,
} from 'three';
import * as SunCalc from 'suncalc';
import type { Season } from '../state.svelte';

const LAT = 52.0907, LON = 5.1214;
const DAY = new Color('#a9d1ee'), HORIZON = new Color('#f4b483'), NIGHT = new Color('#0b1324');
const OVERCAST = new Color('#c3ccd4');

/** Sun, sky, fog, ambient light and the ground outside the baked tiles. */
export class Environment {
  sun = new DirectionalLight('#ffffff', 2);
  hemi = new HemisphereLight('#bcd6ee', '#6a6350', 1);
  sky = new Color();
  fog: Fog;
  night = 0;
  private frame = new Group();
  private outerMat = new MeshLambertMaterial({ color: '#9fa57a', flatShading: true });
  private dir = new Vector3();

  constructor(scene: Scene, halfExtent = 2500) {
    this.fog = new Fog(this.sky, 3500, 14000);
    scene.fog = this.fog;
    scene.background = this.sky;
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(2048, 2048);
    sh.camera.near = 10;
    sh.camera.far = 6000;
    sh.bias = -0.0006;
    scene.add(this.sun, this.sun.target, this.hemi);

    scene.add(this.frame);
    this.setExtent(halfExtent);
  }

  /** The ground around the baked area: a frame of four quads (so sunk canals stay visible), for a map
   *  `h` metres from the Dom to its edge. */
  setExtent(h: number) {
    for (const m of [...this.frame.children] as Mesh[]) { m.geometry.dispose(); this.frame.remove(m); }
    const R = Math.max(30000, 5 * h);
    const quad = (w: number, d: number, x: number, z: number) => {
      const m = new Mesh(new PlaneGeometry(w, d).rotateX(-Math.PI / 2), this.outerMat);
      m.position.set(x, -0.05, z);
      m.receiveShadow = true;
      this.frame.add(m);
    };
    quad(2 * R, R - h, 0, -(h + (R - h) / 2));
    quad(2 * R, R - h, 0, h + (R - h) / 2);
    quad(R - h, 2 * h, -(h + (R - h) / 2), 0);
    quad(R - h, 2 * h, h + (R - h) / 2, 0);
  }

  update(date: Date, season: Season, target: Vector3, camDist: number) {
    const p = SunCalc.getPosition(date, LAT, LON);
    const alt = MathUtils.radToDeg(p.altitude);
    // suncalc azimuth: from south, positive towards west. Scene: x = east, z = south.
    this.dir.set(-Math.sin(p.azimuth) * Math.cos(p.altitude), Math.sin(p.altitude), Math.cos(p.azimuth) * Math.cos(p.altitude));

    const night = MathUtils.smoothstep(-alt, -2, 8);          // 0 day .. 1 night
    const golden = 1 - MathUtils.smoothstep(Math.abs(alt), 2, 16);
    this.night = night;

    this.sky.copy(season === 'snow' ? OVERCAST : DAY).lerp(HORIZON, golden * 0.65 * (1 - night)).lerp(NIGHT, night);
    this.fog.color.copy(this.sky);

    const sunUp = MathUtils.smoothstep(alt, -1, 12);
    this.sun.intensity = 2.4 * sunUp * (season === 'snow' ? 0.6 : 1);
    this.sun.color.setRGB(1, 0.95 - golden * 0.25, 0.88 - golden * 0.4);
    this.hemi.intensity = MathUtils.lerp(1.35, 0.4, night);
    this.hemi.color.copy(this.sky).lerp(new Color('#ffffff'), 0.35);
    this.hemi.groundColor.setRGB(0.42 - 0.3 * night, 0.39 - 0.27 * night, 0.32 - 0.18 * night);

    // fall back to a moon-ish light from above at night so shapes stay readable
    const d = sunUp > 0.01 ? this.dir : this.dir.set(0.3, 1, 0.5).normalize();
    if (sunUp <= 0.01) { this.sun.intensity = 0.25; this.sun.color.set('#8fa6d6'); }

    // shadow frustum follows the view
    const r = MathUtils.clamp(camDist * 0.9, 150, 1800);
    const cam = this.sun.shadow.camera;
    if (cam.right !== r) {
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
      cam.updateProjectionMatrix();
    }
    this.sun.position.copy(target).addScaledVector(d, 3000);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();

    this.outerMat.color.set(season === 'snow' ? '#e9edf0' : season === 'autumn' ? '#a99a6c' : '#9fa57a');
  }
}
