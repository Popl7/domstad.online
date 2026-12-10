import {
  CanvasTexture, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PerspectiveCamera,
  PlaneGeometry, Quaternion, SRGBColorSpace, Vector3,
} from 'three';
import type { StopGroup } from '../live/transit';

const SHOW_WITHIN = 1800; // m camera distance: farther out the signs are hidden (clutter)
const ASPECT = 1.6;       // sprite height / width: sign on top of a pole

type SignKind = 'stop' | 'tram' | 'station';
const KINDS: SignKind[] = ['stop', 'tram', 'station'];
/** stations: trains call; tram stops: only trams call; stops: the rest */
const kindOf = (g: StopGroup): SignKind => (g.rail ? 'station' : g.modes.length === 1 && g.modes[0] === 'tram' ? 'tram' : 'stop');

/** A stop sign on a pole (pole at the bottom centre), with a pictogram: a bus, tram or train front. */
function signTexture(kind: SignKind) {
  const W = 64, H = W * ASPECT, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3b434f';
  g.fillRect(W / 2 - 2.5, W * 0.85, 5, H - W * 0.85); // pole
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    g.beginPath(); g.roundRect(x, y, w, h, r);
  };
  round(4, 4, W - 8, W - 8, 10);
  g.fillStyle = kind === 'station' ? '#1d3f8a' : '#26303b';
  g.fill();
  g.lineWidth = 3; g.strokeStyle = '#ffffff'; g.stroke();
  g.fillStyle = '#ffffff';
  if (kind === 'station') {
    round(19, 13, 26, 30, 7); g.fill();                     // train front
    g.fillStyle = g.strokeStyle = '#1d3f8a';
    round(23, 18, 18, 10, 2); g.fill();                     // windscreen
    g.beginPath(); g.arc(25, 36, 2.4, 0, 7); g.arc(39, 36, 2.4, 0, 7); g.fill(); // lamps
    g.strokeStyle = '#ffffff'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(22, 52); g.lineTo(17, 47); g.moveTo(42, 52); g.lineTo(47, 47); g.stroke(); // rails
  } else if (kind === 'tram') {
    g.strokeStyle = '#ffffff'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(24, 10); g.lineTo(32, 16); g.lineTo(40, 10); g.stroke(); // pantograph
    round(19, 16, 26, 30, 5); g.fill();                     // tram front
    g.fillStyle = '#26303b';
    round(23, 20, 18, 12, 2); g.fill();                     // windscreen
    g.beginPath(); g.arc(25, 40, 2.4, 0, 7); g.arc(39, 40, 2.4, 0, 7); g.fill(); // lamps
    g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(22, 52); g.lineTo(42, 52); g.stroke(); // rail
  } else {
    round(18, 12, 28, 34, 6); g.fill();                     // bus front
    g.fillStyle = '#26303b';
    round(22, 16, 20, 13, 2); g.fill();                     // windscreen
    g.beginPath(); g.arc(24, 39, 2.4, 0, 7); g.arc(40, 39, 2.4, 0, 7); g.fill(); // lamps
    g.fillStyle = '#ffffff';
    g.fillRect(20, 46, 6, 6); g.fillRect(38, 46, 6, 6);    // wheels
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Signs for every stop and station in the scene, facing the camera; a click on one opens its
 *  departure board. Shown only when zoomed in. */
export class StopLayer {
  readonly group = new Group();
  private meshes: Record<SignKind, InstancedMesh>;
  private groups: StopGroup[] = [];
  private ys: number[] = [];
  private m4 = new Matrix4();
  private v = new Vector3();
  private sc = new Vector3();
  private sel = new Color('#ffe066');
  private white = new Color('#ffffff');
  private size = 0;
  visible = false;

  constructor() {
    this.group.name = 'stops';
    const geo = new PlaneGeometry(1, ASPECT).translate(0, ASPECT / 2, 0); // origin at the foot of the pole
    const mesh = (kind: SignKind) => {
      const m = new InstancedMesh(geo, new MeshBasicMaterial({ map: signTexture(kind), transparent: true, alphaTest: 0.1 }), 1);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 3;
      return m;
    };
    this.meshes = { stop: mesh('stop'), tram: mesh('tram'), station: mesh('station') };
    this.group.add(this.meshes.stop, this.meshes.tram, this.meshes.station);
  }

  /** The stops of a (new day's) timetable, standing on the ground. */
  setGroups(groups: StopGroup[], ground: (x: number, z: number) => number) {
    this.groups = groups;
    this.ys = groups.map((g) => ground(g.x, g.z));
    for (const kind of KINDS) {
      const n = groups.filter((g) => kindOf(g) === kind).length;
      const old = this.meshes[kind];
      const m = new InstancedMesh(old.geometry, old.material, Math.max(1, n));
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 3;
      for (let k = 0; k < Math.max(1, n); k++) m.setColorAt(k, this.white);
      this.group.remove(old);
      this.group.add(m);
      this.meshes[kind] = m;
    }
  }

  /** Each frame: face the camera, size with the distance; `selected` is the open board's key; `street`:
   *  seen from street level (riding along), at about the size of a real sign. */
  update(camQuat: Quaternion, viewDist: number, selected?: string, street = false) {
    this.visible = viewDist < SHOW_WITHIN && this.groups.length > 0;
    this.size = street ? 2.4 : Math.max(5, 6 * (viewDist / 300) ** 0.6);
    const n = { stop: 0, tram: 0, station: 0 };
    if (this.visible) {
      this.groups.forEach((g, k) => {
        const kind = kindOf(g);
        const s = this.size * (g.rail ? 1.25 : 1) * (g.key === selected ? 1.3 : 1);
        this.m4.compose(this.v.set(g.x, this.ys[k], g.z), camQuat, this.sc.set(s, s, s));
        const m = this.meshes[kind];
        m.setMatrixAt(n[kind], this.m4);
        m.setColorAt(n[kind], g.key === selected ? this.sel : this.white);
        n[kind]++;
      });
    }
    for (const kind of KINDS) {
      const m = this.meshes[kind];
      m.count = n[kind];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  /** The stop whose sign is under (or within maxPx of) a screen point, with its distance from the camera. */
  pick(px: number, py: number, rect: DOMRect, camera: PerspectiveCamera, maxPx = 12) {
    if (!this.visible) return null;
    let best: { group: StopGroup; dist: number } | null = null, bestPx = maxPx;
    this.groups.forEach((g, k) => {
      const s = this.size * (g.rail ? 1.25 : 1);
      // the middle of the sign: near the top of the sprite
      this.v.set(g.x, this.ys[k], g.z).addScaledVector(camera.up.clone().applyQuaternion(camera.quaternion), s * (ASPECT - 0.5));
      const dist = camera.position.distanceTo(this.v);
      this.v.project(camera);
      if (this.v.z > 1) return;
      const sx = ((this.v.x + 1) / 2) * rect.width, sy = ((1 - this.v.y) / 2) * rect.height;
      // sign half-size on screen, from its world size at that distance
      const half = (s * 0.5 * rect.height) / (2 * dist * Math.tan((camera.fov * Math.PI) / 360));
      const d = Math.max(0, Math.max(Math.abs(px - sx), Math.abs(py - sy)) - half);
      if (d < bestPx) { bestPx = d; best = { group: g, dist }; }
    });
    return best as { group: StopGroup; dist: number } | null;
  }

  /** A group by its key; a plain name that is split by mode (an older link) finds its largest part. */
  byKey(key: string) {
    return this.groups.find((g) => g.key === key)
      ?? this.groups.filter((g) => g.name === key).sort((a, b) => b.stops.length - a.stops.length)[0];
  }
}
