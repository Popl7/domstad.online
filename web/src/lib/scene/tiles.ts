import { BufferAttribute, BufferGeometry, Group, Material, Mesh, Sphere, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { stats } from '../state.svelte';
import { tileIndex, tilesPath, type Landmark, type TileIndex } from '../area';

export interface Tile {
  i: number;
  j: number;
  x: number;
  z: number;
  lod0?: Mesh;
  lod1?: Mesh;
  loading0?: boolean;
  loading1?: boolean;
  /** the far-view block this tile is part of */
  block?: Block;
  // buildings: [BAG id, year, height, roof type]; trees: ['t', tree number, planting year, height, Dutch name,
  // scientific name, neighbourhood (index into TileManager.areas)]. Row k describes feature id k + 1.
  info?: Promise<Row[]>;
}

/** The far view (LOD2): a block of tiles as coarse meshes, one per tile, a little under the detailed tiles. A tile's
 *  coarse mesh is hidden where the tile is drawn in detail (it would stick out of it, being merged and flat). */
export interface Block {
  bx: number;
  by: number;
  x: number;
  z: number;
  tiles: Tile[];
  meshes?: Mesh[];
  loading?: boolean;
}

type Row = (string | number | null)[];

// ?lod0=800, ?lod1=2500 and ?block=3000 (metres) try other radii: the "in" distances of the lines below; the "out" ones follow
const q = new URLSearchParams(location.search);
const radius = (name: string, dflt: number) => { const v = Number(q.get(name)); return v >= 200 && v <= 8000 ? v : dflt; };
const LOD0_IN = radius('lod0', 800);  // load detailed tile when camera (ground distance) is closer than this
const LOD0_OUT = LOD0_IN * 1.55; // and drop it again beyond this (a little wide: panning back and forth doesn't reload the same tile)
const LEAN_LOD0_IN = 600;  // the same in Eco 2
const LEAN_LOD0_OUT = 850;
const LOD1_IN = radius('lod1', 2000);  // load a tile's far version when the camera is closer than this (3D distance to the tile)
const LOD1_OUT = LOD1_IN * 4 / 3; // and drop it again beyond this: beyond, the block's coarse mesh shows (the fog is thick there)
const LEAN_LOD1_IN = 1500;
const LEAN_LOD1_OUT = 2000;
// A far-view block (2.5 km, 0.5-1.5 MB) is loaded when its nearest edge is closer than BLOCK_IN + BLOCK_UP x the
// camera's height (looking down from high up, the view reaches further), and dropped again beyond BLOCK_OUT more:
// the fog is already thick out there. Not all 64 at once: that was 52 MB; from the Dom view 15 blocks (15 MB) come in.
const BLOCK_IN = radius('block', 3000);
const BLOCK_UP = 1.5;
const BLOCK_OUT = 2000;
const LEAN_BLOCK_IN = 2400;
const BLOCK_SINK = 0.5;  // m: a block lies this far under the detailed tiles (it is hidden where they are drawn: this only covers the seams)
const MAX_PARALLEL = 4;
const DOM_TILE = '19_20';   // the tile the Dom stands in (tiles keep their names whatever the map's size)

// Bytes of tile files (the detailed and far versions the view waits for) that came over the network, for the
// loading bar's "12 / ~40 MB". From the browser's resource timings: a file from the browser's cache has a
// transferSize of 0, and a revalidated one (304) only its headers, less than its body: neither counts, so a
// returning visit shows no MB at all. Browsers that leave transferSize out (Safari
// before 16.4) show only the bar.
const NEAR_FILE = /\/tiles\/\d+_\d+_lod[01]\.glb$/;
const net = { bytes: 0, files: 0 };
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      if (e.encodedBodySize > 0 && e.transferSize >= e.encodedBodySize && NEAR_FILE.test(new URL(e.name).pathname)) { net.bytes += e.transferSize; net.files++; }
    }
  }).observe({ type: 'resource', buffered: true });
} catch { /* no resource timings: the bar only */ }
/** Files over the network before the total is guessed from their average size (a few first files can be odd). */
const GUESS_AFTER = 6;

export class TileManager {
  group = new Group();
  private tiles: Tile[] = [];
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private blocks: Block[] = [];
  private queue: ({ tile: Tile; lod: 0 | 1; d: number } | { block: Block; lod: 2; d: number })[] = [];
  private active = 0;
  /** Parsed meshes waiting to go into the scene, one or two a frame (flush): the GPU upload of a tile's buffers
   *  happens when it is first drawn, and four tiles arriving together would stall that frame. */
  private ready: (() => void)[] = [];
  private activeNear = 0; // of those, the tiles (not the far blocks)
  private tileSize = 500;
  private blockSize = 2500;
  /** An index with far-view blocks: far versions are loaded by distance. Without (a map from before them),
   *  every tile's far version is loaded and kept. */
  private streamed = false;
  /** Eco 2: detailed tiles only close by. */
  lean = false;
  /** Tiles whose nearest point is farther than this (m, on the ground) are not drawn; Eco 2 puts the fog's
   *  far end here, so the edge doesn't show (the background is the fog colour). */
  far = Infinity;
  /** Neighbourhoods [buurt, wijk] of the register trees (index.json). */
  areas: [string, string][] = [];
  /** The Dom tower, the Domkerk and the Domkerk's nave (index.json "landmarks"): meshes of their own, kept at
   *  every distance, so they don't change when the tile switches between its detailed and far versions or the far
   *  block takes over. Each one's feature id is its row in its tile's info file, so a click on it selects it like
   *  any building. The nave (toggle "nave") collapsed in 1674: it is shown only on request (setNave). The Domkerk's
   *  cloister is one too. */
  private landmarks: { mesh: Mesh; id: number; toggle?: string; reach: Sphere }[] = [];
  private naveOn = false;

  /** depth: the shadow pass's material for the detailed tiles (it leaves out the trees under the nave) */
  constructor(private material: Material, private depth?: Material) {
    this.group.name = 'city';
  }

  async init(): Promise<TileIndex> {
    const idx = await tileIndex;
    this.tileSize = idx.tile;
    this.areas = idx.areas ?? [];
    this.tiles = idx.tiles.map((t) => ({ i: t.i, j: t.j, x: t.x, z: t.z }));
    this.streamed = !!idx.blocks?.length;
    if (idx.blocks && idx.block) {
      this.blockSize = idx.block * idx.tile;
      this.blocks = idx.blocks.map((b) => ({ ...b, tiles: [] }));
      const byKey = new Map(this.blocks.map((b) => [`${b.bx}_${b.by}`, b]));
      for (const t of this.tiles) {
        const b = byKey.get(`${Math.floor(t.i / idx.block)}_${Math.floor(t.j / idx.block)}`);
        if (b) { b.tiles.push(t); t.block = b; }
      }
    }
    // (an index from before the landmarks: only the tower is a mesh of its own)
    for (const l of idx.landmarks ?? [{ file: 'dom.glb', tile: DOM_TILE }]) {
      this.loadLandmark(l).catch((e) => console.warn(l.file, e));
    }
    return idx;
  }

  private async loadLandmark(l: Landmark) {
    const tile = this.tile(l.tile);
    const mesh = tile && (await this.mesh(tilesPath(l.file)));
    if (!tile || !mesh) return; // (a map from before dom.glb has the tower in its tiles)
    const attr = mesh.geometry.getAttribute('_attr') as BufferAttribute;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { tile, lod: 0 };
    mesh.geometry.computeBoundingSphere();
    const reach = mesh.geometry.boundingSphere!.clone().applyMatrix4(mesh.matrix);
    await this.defer(() => {
      mesh.visible = !l.toggle || this.naveOn;
      this.landmarks.push({ mesh, id: attr.getZ(0) + attr.getW(0) * 256, toggle: l.toggle, reach });
      this.group.add(mesh);
    });
  }

  /** Show or hide the Domkerk's nave. */
  setNave(on: boolean) {
    this.naveOn = on;
    for (const l of this.landmarks) if (l.toggle) l.mesh.visible = on;
  }

  /** Call a few times per second with the camera position. */
  update(cam: Vector3) {
    const want: typeof this.queue = [];
    const lean = this.lean;
    const lodIn = lean ? LEAN_LOD0_IN : LOD0_IN, lodOut = lean ? LEAN_LOD0_OUT : LOD0_OUT;
    const in1 = lean ? LEAN_LOD1_IN : LOD1_IN, out1 = lean ? LEAN_LOD1_OUT : LOD1_OUT;
    let wanted1 = 0, loaded1 = 0, wanted0 = 0, loaded0 = 0;
    for (const t of this.tiles) {
      const flat = Math.hypot(cam.x - t.x, cam.z - t.z);
      const d = Math.max(0, flat - this.tileSize * 0.5) + Math.max(0, cam.y - 300) * 0.5;
      // distance to the tile for its far version: straight, from the camera to the tile's near side
      const d1 = Math.hypot(Math.max(0, flat - this.tileSize * 0.5), cam.y);
      const wants1 = !this.streamed || d1 < in1;
      if (wants1) { wanted1++; if (t.lod1) loaded1++; }
      if (wants1 && !t.lod1 && !t.loading1) want.push({ tile: t, lod: 1, d: d + 200 });
      if (this.streamed && d1 > out1 && t.lod1) this.drop(t, 1);
      if (d < lodIn) { wanted0++; if (t.lod0) loaded0++; }
      if (d < lodIn && !t.lod0 && !t.loading0) want.push({ tile: t, lod: 0, d });
      if (d > lodOut && t.lod0) this.drop(t, 0);
      const near = d < lodIn * 1.15;
      const fogged = flat - this.tileSize * Math.SQRT1_2 > this.far; // even its nearest corner
      if (t.lod0) t.lod0.visible = near;
      if (t.lod1) t.lod1.visible = !(t.lod0 && near) && !fogged;
    }
    for (const l of this.landmarks) {
      const c = l.reach.center;
      l.mesh.visible = (!l.toggle || this.naveOn) && Math.hypot(cam.x - c.x, cam.z - c.z) - l.reach.radius <= this.far;
    }
    for (const b of this.blocks) {
      const half = this.blockSize / 2;
      const flat = Math.hypot(Math.max(0, Math.abs(cam.x - b.x) - half), Math.max(0, Math.abs(cam.z - b.z) - half));
      const reach = (lean ? LEAN_BLOCK_IN : BLOCK_IN) + BLOCK_UP * cam.y;
      if (!b.meshes && !b.loading && flat < reach) want.push({ block: b, lod: 2, d: flat + 2500 });
      if (b.meshes && flat > reach + BLOCK_OUT) this.dropBlock(b);
      for (const m of b.meshes ?? []) {
        // not drawn where its tile shows itself (in detail or its simpler version), or beyond Eco 2's fog
        const t = m.userData.tile as Tile | undefined;
        const covered = !!t && !!(t.lod0?.visible || t.lod1?.visible);
        const fogged = !!t && Math.hypot(cam.x - t.x, cam.z - t.z) - this.tileSize * Math.SQRT1_2 > this.far;
        m.visible = !covered && !fogged;
      }
    }
    this.queue = want.sort((a, b) => a.d - b.d);
    this.pump();
    stats.tilesLoaded = loaded1;
    stats.tilesTotal = wanted1;
    // what the view needs now (the far blocks come in behind it, and are not waited for)
    stats.tilesLoading = this.activeNear + this.queue.filter((q) => q.lod < 2).length;
    // the loading bar: detailed and far versions together
    stats.filesLoaded = loaded0 + loaded1;
    stats.filesTotal = wanted0 + wanted1;
    // MB only on the first load: later, panning, the session's bytes would not match the bar for the new view
    if (stats.firstLoad && stats.filesLoaded > 0 && stats.tilesLoading === 0) stats.firstLoad = false;
    stats.bytesIn = net.bytes;
    // the rest at the average size so far (the ones still to come are about as far out as these, on average)
    const left = Math.max(0, stats.filesTotal - stats.filesLoaded);
    stats.bytesGuess = net.files >= GUESS_AFTER ? net.bytes + (left * net.bytes) / net.files : 0;
  }

  private pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const q = this.queue.shift()!;
      // the flag that says this one is on its way
      const busy = (v: boolean) => {
        if (q.lod === 2) q.block.loading = v;
        else if (q.lod === 0) q.tile.loading0 = v;
        else q.tile.loading1 = v;
      };
      if (q.lod === 2 ? q.block.loading : q.lod === 0 ? q.tile.loading0 : q.tile.loading1) continue;
      busy(true);
      this.active++;
      if (q.lod < 2) this.activeNear++;
      (q.lod === 2 ? this.loadBlock(q.block) : this.load(q.tile, q.lod))
        .catch((e) => console.warn('tile', q.lod === 2 ? `b${q.block.bx}_${q.block.by}` : `${q.tile.i}_${q.tile.j}`, q.lod, e))
        .finally(() => {
          busy(false);
          this.active--;
          if (q.lod < 2) this.activeNear--;
          this.pump();
        });
    }
  }

  /** A baked GLB as meshes in world space, with the city material (a tile has one; a far block one per tile). */
  private async meshes(url: string): Promise<Mesh[]> {
    const gltf = await this.loader.loadAsync(url).catch(() => null);
    if (!gltf) return [];
    const found: Mesh[] = [];
    gltf.scene.traverse((o) => { if ((o as Mesh).isMesh) found.push(o as Mesh); });
    for (const mesh of found) {
      mesh.updateWorldMatrix(true, false);
      mesh.removeFromParent();
      mesh.matrix.copy(mesh.matrixWorld);
      mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.matrixAutoUpdate = false;
      mesh.material = this.material;
    }
    return found;
  }

  /** A baked GLB as one mesh. */
  private async mesh(url: string): Promise<Mesh | undefined> {
    return (await this.meshes(url))[0];
  }

  private async load(t: Tile, lod: 0 | 1) {
    const mesh = await this.mesh(tilesPath(`${t.i}_${t.j}_lod${lod}.glb`));
    if (!mesh) return;
    // only the detailed tiles cast shadows: the sun's frustum is 1.8 km at most, and what lies beyond the
    // detailed tiles is far enough that its shadow hardly shows
    mesh.castShadow = lod === 0;
    if (lod === 0 && this.depth) mesh.customDepthMaterial = this.depth;
    mesh.receiveShadow = true;
    mesh.userData = { tile: t, lod };
    mesh.visible = lod === 1 && !t.lod0;
    await this.defer(() => {
      if (lod === 0) t.lod0 = mesh; else t.lod1 = mesh;
      this.group.add(mesh);
    });
  }

  /** Run `add` at a later frame (flush); resolves when it has run, so the tile stays "loading" until then. */
  private defer(add: () => void) {
    return new Promise<void>((resolve) => this.ready.push(() => { add(); resolve(); }));
  }

  /** Every frame: put the next waiting mesh into the scene (two when many are waiting). */
  flush() {
    for (let n = this.ready.length > 6 ? 2 : 1; n > 0 && this.ready.length; n--) this.ready.shift()!();
  }

  private async loadBlock(b: Block) {
    const meshes = await this.meshes(tilesPath(`b${b.bx}_${b.by}.glb`));
    if (!meshes.length) return;
    for (const mesh of meshes) {
      mesh.matrix.elements[13] -= BLOCK_SINK;
      // a block is never raycast: once it is on the GPU, its CPU-side arrays (about 10 MB a block) can go.
      // The bounding sphere comes from the positions, so it is made before they are let go.
      const g = mesh.geometry as BufferGeometry;
      g.computeBoundingSphere();
      for (const a of [...Object.values(g.attributes), g.index]) {
        // (the decoded attributes are interleaved: the buffer under them is what is uploaded)
        const buf = (a && 'isInterleavedBufferAttribute' in a ? a.data : a) as BufferAttribute | null;
        buf?.onUpload(() => { (buf as unknown as { array: unknown }).array = null; });
      }
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData = { block: b, lod: 2, tile: this.tile(mesh.name) }; // (a mesh is named like its tile: "19_18")
    }
    await this.defer(() => {
      b.meshes = meshes;
      for (const m of meshes) this.group.add(m);
    });
  }

  private dropBlock(b: Block) {
    for (const m of b.meshes!) {
      this.group.remove(m);
      (m.geometry as BufferGeometry).dispose();
    }
    b.meshes = undefined;
  }

  private drop(t: Tile, lod: 0 | 1) {
    const m = lod === 0 ? t.lod0! : t.lod1!;
    this.group.remove(m);
    (m.geometry as BufferGeometry).dispose();
    if (lod === 0) t.lod0 = undefined; else t.lod1 = undefined;
  }

  /** Meshes currently drawn, for raycasting: the tiles (what a click can select), and with `far` also the
   *  coarse far-view blocks (no ids in them: for heights only). */
  visibleMeshes(far = false): Mesh[] {
    return this.group.children.filter((o) => o.visible && (far || o.userData.lod !== 2)) as Mesh[];
  }

  private loadInfo(t: Tile): Promise<Row[]> {
    return (t.info ??= fetch(tilesPath(`${t.i}_${t.j}.json`)).then((r) => r.json()));
  }

  info(t: Tile, id: number) {
    return this.loadInfo(t).then((arr) => arr[id - 1]);
  }

  /** The tiles around a point (scene metres), nearest first: its own tile, then its neighbours. */
  around(x: number, z: number, n = 9) {
    return [...this.tiles].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, n);
  }

  /** A tile by name ("24_25"). */
  tile(name: string) {
    return this.tiles.find((t) => `${t.i}_${t.j}` === name);
  }

  /** The building or tree a link names: its tile and row. A link made on the first 5 x 5 km grid (names "4_5",
   *  numbered from its south-west corner, 0 to 9) is for the tile 15 further on in each direction: the grid is
   *  now numbered from a corner 10 km out. Those names are real tiles on the 20 x 20 km map too (far out in the
   *  south-west), so the name as given is tried first, and the old grid's tile when the thing isn't there. */
  async locate(name: string, kind: 'building' | 'tree', key: string) {
    const old = /^([0-9])_([0-9])$/.exec(name);
    for (const n of old ? [name, `${+old[1] + 15}_${+old[2] + 15}`] : [name]) {
      const tile = this.tile(n);
      const found = tile && (await this.find(tile, kind, key));
      if (tile && found) return { tile, ...found };
    }
    return null;
  }

  /** The mesh that is drawn now for a tile (the detailed one when both are loaded and it is near), or for a
   *  building in it when `id` is given: the Dom tower, the Domkerk and its nave are not in the tile's meshes. */
  shownMesh(t: Tile, id?: number) {
    const own = id !== undefined && this.landmarks.find((l) => l.id === id && l.mesh.userData.tile === t);
    if (own) return own.mesh;
    return t.lod0?.visible ? t.lod0 : t.lod1 ?? t.lod0;
  }

  /** A building by BAG id or a tree by tree number in a tile; "~123" is feature id 123. */
  async find(t: Tile, kind: 'building' | 'tree', key: string): Promise<{ mid: number; row: Row } | null> {
    const arr = await this.loadInfo(t).catch(() => [] as Row[]);
    const k = key.startsWith('~') ? Number(key.slice(1)) - 1
      : arr.findIndex((r) => (kind === 'building' ? r[0] !== 't' && (r[0] === key || r[4] === key) // a BAG id, or a piece's key
        : r[0] === 't' && String(r[1]) === key));
    const row = arr[k];
    return row && (row[0] === 't') === (kind === 'tree') ? { mid: k + 1, row } : null;
  }
}
