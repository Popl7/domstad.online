/** Where the baked map lives (pipeline/build_tiles.py, build_transit.py, ...). */
export const tilesPath = (file: string) => `/tiles/${file}`;
export const dataPath = (file: string) => `/data/${file}`;

/** What /tiles/index.json says about the map. */
export interface TileIndex {
  tile: number;
  bbox_rd: [number, number, number, number];
  origin_rd: [number, number];
  /** Neighbourhoods of the register trees: [buurt, wijk]; a tree row holds an index into this list. */
  areas?: [string, string][];
  tiles: { i: number; j: number; x: number; z: number; n: number }[];
  /** Far-view blocks (LOD2) of `block` x `block` tiles: bx, by and the middle of the block (scene metres). */
  block?: number;
  blocks?: { bx: number; by: number; x: number; z: number }[];
  /** Meshes of their own (the Dom tower, the Domkerk, its nave and cloister): the file, and the tile whose info file
   *  has its row. */
  landmarks?: Landmark[];
}

/** toggle "nave": the Domkerk's nave, shown only on request. */
export interface Landmark { file: string; tile: string; toggle?: string }

/** m: the scene is a square this far around the Dom on each side (index.json, from pipeline/config.py HALF).
 *  Until the index is in it is the 5 x 5 km default. */
export let SCENE_HALF = 2500;

/** The tile index, fetched once; sets SCENE_HALF. */
export const tileIndex: Promise<TileIndex> = fetch(tilesPath('index.json'))
  .then((r) => r.json() as Promise<TileIndex>)
  .then((idx) => {
    const [x0, , x1] = idx.bbox_rd;
    SCENE_HALF = (x1 - x0) / 2;
    return idx;
  });
