import {
  BufferAttribute, BufferGeometry, EdgesGeometry, Mesh, MeshBasicMaterial, Vector2, Vector3, type Object3D,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Tile, TileManager } from './tiles';

/**
 * Infi's office: the top floor of the south end of the office strip along the tracks, a piece of its
 * own in the tiles (pipeline/config.py INFI). It stands out by day and by night: a dimmed orange over its
 * faces and its contours as thin orange lines (both unlit); selected, it turns bright orange (the highlight).
 */
export const INFI = { tile: '19_18', key: 'infi', colour: '#f47b20' }; // (4_3 on the old 5 x 5 km grid)

const NUDGE = 0.1; // m: the lines sit this far outside the faces (and half of it up), so they don't cut in
const CREASE = 30; // degrees: edges between faces at a sharper angle than this are drawn, and open ones
const v = new Vector3();

export class BrandOutline {
  /** The piece's feature id in its tile; 0 until the tile info is in. */
  mid = 0;
  private tile?: Tile;
  private looked = false;
  private src?: Mesh;
  private lines?: LineSegments2;
  private tint?: Mesh;
  private readonly material = new LineMaterial({ color: INFI.colour, linewidth: 2, fog: true });
  private readonly tintMat = new MeshBasicMaterial({
    color: INFI.colour, transparent: true, opacity: 0.35, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

  constructor(private parent: Object3D, private tiles: TileManager) {}

  /** The piece's feature id from the tile info, once a mesh of its tile is in. */
  private async lookUp() {
    this.looked = true;
    const tile = this.tiles.tile(INFI.tile);
    const found = tile && (await this.tiles.find(tile, 'building', INFI.key));
    if (!tile || !found) return; // tiles baked before the piece was cut out
    this.tile = tile;
    this.mid = found.mid;
  }

  /** Whether a selected feature is the piece. */
  is(tile: Tile | undefined, mid: number) {
    return !!this.tile && tile === this.tile && mid === this.mid;
  }

  /** Every frame: follow the tile's shown mesh (near or far); `size` is the canvas in CSS px. */
  update(size: Vector2, selected: boolean) {
    if (!this.looked) {
      const t = this.tiles.tile(INFI.tile);
      if (t && this.tiles.shownMesh(t)) this.lookUp();
    }
    if (!this.tile) return;
    const m = this.tiles.shownMesh(this.tile);
    if (m && m !== this.src) this.build(m);
    if (!this.lines) return;
    this.material.resolution.copy(size);
    this.lines.visible = this.tint!.visible = !selected && !!m?.visible;
  }

  private build(src: Mesh) {
    this.src = src;
    const g = src.geometry as BufferGeometry;
    const attr = g.getAttribute('_attr') as BufferAttribute;
    const pos = g.getAttribute('position') as BufferAttribute;
    const idx = g.getIndex()!;
    // in scene metres: tile positions are quantized, the mesh's matrix scales them back
    const tri: number[] = [], own: number[] = [];
    for (let k = 0; k < idx.count; k += 3) {
      const a = idx.getX(k);
      if (attr.getZ(a) + attr.getW(a) * 256 !== this.mid) continue;
      own.push(a, idx.getX(k + 1), idx.getX(k + 2));
      for (let c = 0; c < 3; c++) {
        v.fromBufferAttribute(pos, idx.getX(k + c)).applyMatrix4(src.matrix);
        tri.push(v.x, v.y, v.z);
      }
    }
    if (this.lines) {
      this.parent.remove(this.lines, this.tint!);
      this.lines.geometry.dispose();
      this.tint!.geometry.dispose();
      this.lines = this.tint = undefined;
    }
    if (!tri.length) return;
    // the dimmed orange: the piece's own triangles of the tile mesh, like the selection highlight
    const tg = new BufferGeometry();
    tg.setAttribute('position', pos);
    tg.setIndex(own);
    this.tint = new Mesh(tg, this.tintMat);
    this.tint.name = 'infi-tint';
    this.tint.matrixAutoUpdate = false;
    this.tint.matrix.copy(src.matrix);
    this.tint.renderOrder = 1;
    this.parent.add(this.tint);
    const piece = new BufferGeometry();
    piece.setAttribute('position', new BufferAttribute(new Float32Array(tri), 3));
    const edges = new EdgesGeometry(piece, CREASE);
    piece.dispose();
    const p = edges.getAttribute('position').array as Float32Array;
    // out from the piece's middle (horizontally), and a little up
    let cx = 0, cz = 0;
    for (let k = 0; k < p.length; k += 3) { cx += p[k]; cz += p[k + 2]; }
    cx /= p.length / 3;
    cz /= p.length / 3;
    for (let k = 0; k < p.length; k += 3) {
      const dx = p[k] - cx, dz = p[k + 2] - cz, d = Math.hypot(dx, dz) || 1;
      p[k] += (dx / d) * NUDGE;
      p[k + 1] += NUDGE / 2;
      p[k + 2] += (dz / d) * NUDGE;
    }
    const geo = new LineSegmentsGeometry().setPositions(p);
    edges.dispose();
    this.lines = new LineSegments2(geo, this.material);
    this.lines.name = 'infi-outline';
    this.parent.add(this.lines);
  }
}
