import { BufferGeometry, Group, Material, Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { stats } from '../state.svelte';

interface TileIndex {
  tile: number;
  /** Neighbourhoods of the register trees: [buurt, wijk]; a tree row holds an index into this list. */
  areas?: [string, string][];
  tiles: { i: number; j: number; x: number; z: number; n: number }[];
}

export interface Tile {
  i: number;
  j: number;
  x: number;
  z: number;
  lod0?: Mesh;
  lod1?: Mesh;
  loading0?: boolean;
  loading1?: boolean;
  // buildings: [BAG id, year, height, roof type]; trees: ['t', tree number, planting year, height, Dutch name,
  // scientific name, neighbourhood (index into TileManager.areas)]. Row k describes feature id k + 1.
  info?: Promise<Row[]>;
}

type Row = (string | number | null)[];

const LOD0_IN = 1100;  // load detailed tile when camera (ground distance) is closer than this
const LOD0_OUT = 1500; // and drop it again beyond this
const LEAN_LOD0_IN = 600;  // the same in Eco 2
const LEAN_LOD0_OUT = 850;
const MAX_PARALLEL = 4;

export class TileManager {
  group = new Group();
  private tiles: Tile[] = [];
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private queue: { tile: Tile; lod: 0 | 1; d: number }[] = [];
  private active = 0;
  private tileSize = 500;
  /** Eco 2: detailed tiles only close by. */
  lean = false;
  /** Tiles whose nearest point is farther than this (m, on the ground) are not drawn; Eco 2 puts the fog's
   *  far end here, so the edge doesn't show (the background is the fog colour). */
  far = Infinity;
  /** Neighbourhoods [buurt, wijk] of the register trees (index.json). */
  areas: [string, string][] = [];

  constructor(private material: Material) {
    this.group.name = 'city';
  }

  async init() {
    const idx: TileIndex = await (await fetch('/tiles/index.json')).json();
    this.tileSize = idx.tile;
    this.areas = idx.areas ?? [];
    this.tiles = idx.tiles.map((t) => ({ i: t.i, j: t.j, x: t.x, z: t.z }));
  }

  /** Call a few times per second with the camera position. */
  update(cam: Vector3) {
    const want: typeof this.queue = [];
    const lodIn = this.lean ? LEAN_LOD0_IN : LOD0_IN, lodOut = this.lean ? LEAN_LOD0_OUT : LOD0_OUT;
    for (const t of this.tiles) {
      const flat = Math.hypot(cam.x - t.x, cam.z - t.z);
      const d = Math.max(0, flat - this.tileSize * 0.5) + Math.max(0, cam.y - 300) * 0.5;
      if (!t.lod1 && !t.loading1) want.push({ tile: t, lod: 1, d: d + 200 });
      if (d < lodIn && !t.lod0 && !t.loading0) want.push({ tile: t, lod: 0, d });
      if (d > lodOut && t.lod0) this.drop(t);
      const near = d < lodIn * 1.15;
      const fogged = flat - this.tileSize * Math.SQRT1_2 > this.far; // even its nearest corner
      if (t.lod0) t.lod0.visible = near;
      if (t.lod1) t.lod1.visible = !(t.lod0 && near) && !fogged;
    }
    this.queue = want.sort((a, b) => a.d - b.d);
    this.pump();
    stats.tilesLoaded = this.tiles.filter((t) => t.lod1).length;
    stats.tilesLoading = this.active + this.queue.length;
  }

  private pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const { tile, lod } = this.queue.shift()!;
      const key = lod === 0 ? 'loading0' : 'loading1';
      if (tile[key]) continue;
      tile[key] = true;
      this.active++;
      this.load(tile, lod)
        .catch((e) => console.warn('tile', tile.i, tile.j, lod, e))
        .finally(() => {
          tile[key] = false;
          this.active--;
          this.pump();
        });
    }
  }

  private async load(t: Tile, lod: 0 | 1) {
    const gltf = await this.loader.loadAsync(`/tiles/${t.i}_${t.j}_lod${lod}.glb`).catch(() => null);
    if (!gltf) return;
    let mesh: Mesh | undefined;
    gltf.scene.traverse((o) => { if ((o as Mesh).isMesh && !mesh) mesh = o as Mesh; });
    if (!mesh) return;
    mesh.updateWorldMatrix(true, false);
    mesh.removeFromParent();
    mesh.matrix.copy(mesh.matrixWorld);
    mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.matrixAutoUpdate = false;
    mesh.material = this.material;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { tile: t, lod };
    mesh.visible = lod === 1 && !t.lod0;
    if (lod === 0) t.lod0 = mesh; else t.lod1 = mesh;
    this.group.add(mesh);
  }

  private drop(t: Tile) {
    const m = t.lod0!;
    this.group.remove(m);
    (m.geometry as BufferGeometry).dispose();
    t.lod0 = undefined;
  }

  /** Meshes currently drawn, for raycasting. */
  visibleMeshes(): Mesh[] {
    return this.group.children.filter((o) => o.visible) as Mesh[];
  }

  private loadInfo(t: Tile): Promise<Row[]> {
    return (t.info ??= fetch(`/tiles/${t.i}_${t.j}.json`).then((r) => r.json()));
  }

  info(t: Tile, id: number) {
    return this.loadInfo(t).then((arr) => arr[id - 1]);
  }

  /** The tiles around a point (scene metres), nearest first: its own tile, then its neighbours. */
  around(x: number, z: number, n = 9) {
    return [...this.tiles].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, n);
  }

  /** A tile by name ("4_5"). */
  tile(name: string) {
    return this.tiles.find((t) => `${t.i}_${t.j}` === name);
  }

  /** The tile's mesh that is drawn now (the detailed one when both are loaded and it is near). */
  shownMesh(t: Tile) {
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
