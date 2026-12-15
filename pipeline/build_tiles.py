"""Bake 3DBAG buildings + BGT ground into per-tile GLBs at two LODs.

Ground surfaces follow the AHN terrain (terrain.py): flat ones stay single pieces, the rest is
cut along a grid. Each surface samples the terrain just inside its outline, so a step between
two surfaces (a wharf below a street) stays crisp and gets a wall.

Output (before compression, see compress.mjs):
  data/build/tiles/{i}_{j}_lod0.glb   LoD2.2 buildings + detailed ground
  data/build/tiles/{i}_{j}_lod1.glb   LoD1.2 blocks + simplified ground
  web/public/tiles/{i}_{j}.json       building info, indexed by building id - 1
  web/public/tiles/index.json         tile grid metadata
  web/public/data/heights.bin.gz      ground and deck heights for the client (terrain.py)

Roof colours come from the aerial photo per tile (fetch_ortho.py), one colour per building.
The Dom tower's 3DBAG block is swapped for a detailed model (pipeline/assets/domtoren.stl), baked as
a mesh of its own: data/build/tiles/dom.glb (left out of the tiles and far blocks). The Domkerk is our own
model (church.py): domkerk.glb, its nave that collapsed in 1674 schip.glb and its cloister kloostergang.glb
(index.json "landmarks"; the nave and the cloister have info rows of their own, after the tile's trees).
Trees (trees.py) come after a tile's buildings, with ids following theirs. Parked cars (cars.py) are in the detailed
tiles only, without an id (nothing to click).

  build_tiles.py [--only 4_5,5_5]   rebuild only these tiles (index.json is left alone)
"""
import argparse
import gzip
import json
import zlib
from collections import defaultdict
from dataclasses import replace
from pathlib import Path

import imagecodecs
import mapbox_earcut as earcut
import numpy as np
import shapely
from shapely import make_valid, segmentize
from shapely.geometry import LineString, MultiPolygon, Polygon, box, shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from config import (BBOX, BUILD, CELL_ORIGIN, BLOCK, CLS, DOM_BAG_ID, DOM_BLOCKS, DOM_EXTRA_HIDE, DOM_HEIGHT, DOM_MODEL,
                    DOM_ROT_OFFSET, DOMKERK_BAG_ID, CLOISTER_BUILT, CLOISTER_ID, GROUND_BASE, I0, J0, LANDMARKS,
                    NAVE_BUILT, NAVE_ID, NAVE_TREES, NX, NY, OUT_DATA, OUT_TILES, OX, OY, RAW, SPIRES, TILE, TILES, tile_bbox,
                    tile_of)
import cars
import church
import dom_parts
import spires
from glb import MeshBuilder, write_glb_parts
from terrain import Terrain, read_features
from trees import LOD1_MIN, clean_names, plant, tree_parts

TILES_OUT = BUILD / "tiles"
LOD2_MIN = 18.0   # m: lower trees are left out of the far blocks
FAR_BAND = 3.0    # m: far blocks: buildings whose roofs lie in one band this high are merged into one block
FAR_MIN = 35.0    # m2: ... and a footprint smaller than this (a shed) is left out
FAR_SIMPLIFY = 1.2   # m: tolerance of a merged footprint
FAR_HOLE = 80.0   # m2: courtyards smaller than this are filled
CELL = 6.0        # m: ground that isn't flat is cut into cells this size to follow the terrain
FLAT = 0.5        # m: a surface whose height varies less than this stays one flat-ish piece
INSET = 1.0       # m: surfaces sample the terrain this far inside their outline (crisp steps)
STEP = 0.5        # m: a drop at a surface's edge larger than this gets a wall
WALL_SINK = 1.5   # m: building walls reach this far below their ground level
ROOF_INSET = 0.6  # m: sample the photo this far inside the footprint (roof edges, facade lean)
ROOF_KEEP = (30, 85)  # luminance percentiles kept: drops shadows / solar panels and glare / installations
ROOF_OWN = 100.0  # m²: a flat roof surface at least this large gets its own colour, not the building's


# ---------------------------------------------------------------- geometry utils
def to_scene(xyz: np.ndarray, y_shift: float = 0.0) -> np.ndarray:
    """RD (X, Y, Z) -> scene (x, y, z) = (X-OX, Z+shift, -(Y-OY))."""
    out = np.empty_like(xyz, dtype=np.float64)
    out[:, 0] = xyz[:, 0] - OX
    out[:, 1] = xyz[:, 2] + y_shift
    out[:, 2] = -(xyz[:, 1] - OY)
    return out


def newell(ring: np.ndarray) -> np.ndarray:
    nxt = np.roll(ring, -1, axis=0)
    n = np.array([
        np.sum((ring[:, 1] - nxt[:, 1]) * (ring[:, 2] + nxt[:, 2])),
        np.sum((ring[:, 2] - nxt[:, 2]) * (ring[:, 0] + nxt[:, 0])),
        np.sum((ring[:, 0] - nxt[:, 0]) * (ring[:, 1] + nxt[:, 1])),
    ])
    ln = np.linalg.norm(n)
    return n / ln if ln > 0 else n


def triangulate_3d(rings):
    """rings: list of (n,3) arrays (outer first, then holes). Returns (verts, tris)
    with triangles wound consistently with the outer ring's normal."""
    verts = np.concatenate(rings)
    normal = newell(rings[0])
    if not np.any(normal):
        return verts, np.empty((0, 3), dtype=np.uint32)
    drop = int(np.argmax(np.abs(normal)))
    keep = [a for a in range(3) if a != drop]
    v2 = verts[:, keep]
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    tris = earcut.triangulate_float64(v2, ends).reshape(-1, 3)
    if len(tris):
        a, b, c = verts[tris[:, 0]], verts[tris[:, 1]], verts[tris[:, 2]]
        flip = np.einsum("ij,j->i", np.cross(b - a, c - a), normal) < 0
        tris[flip] = tris[flip][:, [0, 2, 1]]
    return verts, tris


def triangulate_2d(poly: Polygon, y):
    """Polygon in RD -> scene verts, triangles facing up (+y). y is a height, or a function
    from (n, 2) RD coordinates to heights."""
    rings = [np.asarray(poly.exterior.coords)[:-1]] + [np.asarray(r.coords)[:-1] for r in poly.interiors]
    rings = [r for r in rings if len(r) >= 3]
    if not rings:
        return None, None
    v2 = np.concatenate(rings)[:, :2]
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    tris = earcut.triangulate_float64(v2.astype(np.float64), ends).reshape(-1, 3)
    if not len(tris):
        return None, None
    ys = y(v2) if callable(y) else np.full(len(v2), y)
    verts = np.column_stack([v2[:, 0] - OX, ys, -(v2[:, 1] - OY)])
    # up-facing in scene (x, z=-Y): RD-CCW maps to scene-CW seen from +y, so check per tri
    a, b, c = verts[tris[:, 0]], verts[tris[:, 1]], verts[tris[:, 2]]
    flip = np.cross(b - a, c - a)[:, 1] < 0
    tris[flip] = tris[flip][:, [0, 2, 1]]
    return verts, tris


def polygons(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]


def shade_of(key: str) -> int:
    return 96 + zlib.crc32(key.encode()) % 64


# ---------------------------------------------------------------- buildings
def _footprints(b, V):
    return [Polygon(V[np.asarray(surf[0])][:, :2], [V[np.asarray(r)][:, :2] for r in surf[1:]])
            for g in b.get("geometry", []) if g["lod"] == "0" and g["type"] == "MultiSurface"
            for surf in g["boundaries"] if len(surf[0]) >= 3]


def load_buildings(unbuilt=None):
    """Returns {(i,j): [building dict]} with scene-space surfaces per LoD.
    unbuilt: a dict to fill with {(i,j): [footprint]} of the buildings not drawn (under construction,
    without heights, hidden by the Dom): AHN may well show them standing, and their roofs are no canopy."""
    per_tile = defaultdict(list)
    seen = set()
    files = sorted((RAW / "3dbag").glob("*.city.json.gz"))
    print(f"reading {len(files)} 3DBAG tiles")
    for fp in files:
        raw = fp.read_bytes()
        # requests transparently un-gzips when the server sets Content-Encoding
        cj = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        scale = np.array(cj["transform"]["scale"])
        trans = np.array(cj["transform"]["translate"])
        V = np.asarray(cj["vertices"], dtype=np.float64) * scale + trans
        objs = cj["CityObjects"]
        for bid, b in objs.items():
            pid = bid.replace("NL.IMBAG.Pand.", "")
            if b["type"] != "Building" or bid in seen:
                continue
            a = b.get("attributes", {})
            ground = a.get("b3_h_maaiveld")
            if (pid in DOM_EXTRA_HIDE or ground is None or a.get("status") not in (
                    None, "Pand in gebruik", "Pand in gebruik (niet ingemeten)", "Verbouwing pand",
                    "Pand buiten gebruik")):
                if unbuilt is not None and (feet := _footprints(b, V)):
                    c = feet[0].centroid
                    if (t := tile_of(c.x, c.y)) is not None:
                        seen.add(bid)
                        unbuilt.setdefault(t, []).extend(feet)
                continue
            lods = {}
            for cid in b.get("children", []):
                for g in objs[cid].get("geometry", []):
                    lods.setdefault(g["lod"], []).append(g)
            geo22 = lods.get("2.2") or lods.get("1.3") or lods.get("1.2")
            if pid in DOM_BLOCKS:
                geo22 = lods.get("1.2") or geo22
            geo12 = lods.get("1.2") or geo22
            if not geo22:
                continue
            surfaces22 = list(iter_surfaces(geo22, V))
            if not surfaces22:
                continue
            allv = np.concatenate([r[0] for _, r in surfaces22])
            t = tile_of(allv[:, 0].mean(), allv[:, 1].mean())
            if t is None:
                continue
            seen.add(bid)
            rec = {
                "id": pid,
                "ground": ground,
                "year": a.get("oorspronkelijkbouwjaar"),
                "height": DOM_HEIGHT if pid == DOM_BAG_ID else round((a.get(
                    "b3_h_dak_70p" if pid in DOM_BLOCKS else "b3_h_dak_max") or ground) - ground, 1),
                # the far view extrudes a footprint to its typical roof, not its highest point: a long building
                # with one tall part would stand far too high all along (the 70th percentile of the roof heights)
                "far_height": round((a.get("b3_h_dak_70p") or a.get("b3_h_dak_max") or ground) - ground, 1),
                "roof": a.get("b3_dak_type"),
                "lod0": surfaces22,
                "lod1": list(iter_surfaces(geo12, V)),
                "foot": _footprints(b, V),
            }
            if pid in SPIRES:
                fit_spire(rec)
            per_tile[t].append(rec)
    return per_tile


def fit_spire(b):
    """The tower or spire 3DBAG misses on this building (config.SPIRES), fitted to the AHN (spires.py); the
    building's height becomes the tower's."""
    opts = SPIRES[b["id"]]
    top = max(r[:, 2].max() for _, rings in b["lod0"] for r in rings)
    s = spires.fit(spires.footprint(b["foot"]), top, opts.get("sides", 4), opts.get("peak"), width=opts.get("width"))
    if s is None:
        print(f"warning: no tower fits {b['id']} ({opts.get('name', '')}): left as 3DBAG has it")
        return
    b["spire"] = s
    b["height"] = round(max(b["height"], s.peak - b["ground"]), 1)


def add_spire(mb: MeshBuilder, b, shade: int, fid: int, rgb, coarse: bool):
    """The fitted tower of a building (fit_spire): shaft walls in the wall class, the spire in the roof class.
    coarse: on the LoD1.2 block or the far view's, which stand at the typical roof height (lower than the
    LoD2.2 tower): the shaft reaches down to it."""
    s = b["spire"]
    if coarse:
        s = replace(s, base=min(s.base, b["ground"] + b["far_height"] - 1.0))
    for kind, ring in spires.faces(s):
        verts, tris = triangulate_3d([ring])
        if len(tris):
            mb.add(to_scene(verts, -GROUND_BASE), tris, CLS[kind], shade, fid, rgb if kind == "roof" else None)


def iter_surfaces(geoms, V):
    """Yield (semantic type, [ring arrays in RD]) for each non-ground surface."""
    for g in geoms:
        if g["type"] == "Solid":
            shells = g["boundaries"]
            sem_vals = g.get("semantics", {}).get("values", [[None] * len(s) for s in shells])
        elif g["type"] == "MultiSurface":
            shells = [g["boundaries"]]
            sem_vals = [g.get("semantics", {}).get("values", [None] * len(g["boundaries"]))]
        else:
            continue
        sems = g.get("semantics", {}).get("surfaces", [])
        for shell, vals in zip(shells, sem_vals):
            for surf, sv in zip(shell, vals):
                kind = sems[sv]["type"] if sv is not None and sv < len(sems) else "WallSurface"
                if kind == "GroundSurface":
                    continue
                yield kind, [V[np.asarray(r)] for r in surf if len(r) >= 3]


# ---------------------------------------------------------------- roof colour
def load_ortho(i, j):
    """The tile's aerial photo as (rgb uint8 HxWx3, bbox), or None when it was not fetched."""
    fp = RAW / "ortho" / f"{i}_{j}.jpg"
    if not fp.exists():
        return None
    return imagecodecs.jpeg_decode(fp.read_bytes())[..., :3], tile_bbox(i, j)


def roof_colour(foot, ortho):
    """Typical colour of the roof inside these footprint polygons in the photo (sRGB), or None."""
    if ortho is None or not foot:
        return None
    img, (x0, y0, x1, y1) = ortho
    h, w = img.shape[:2]
    res = (x1 - x0) / w
    px = []
    for p in foot:
        p = make_valid(p).buffer(-ROOF_INSET)
        if p.is_empty:
            continue
        bx0, by0, bx1, by1 = p.bounds
        c0, c1 = max(0, int((bx0 - x0) / res)), min(w, int((bx1 - x0) / res) + 1)
        r0, r1 = max(0, int((y1 - by1) / res)), min(h, int((y1 - by0) / res) + 1)
        if c0 >= c1 or r0 >= r1:
            continue
        gx, gy = np.meshgrid(x0 + (np.arange(c0, c1) + 0.5) * res, y1 - (np.arange(r0, r1) + 0.5) * res)
        px.append(img[r0:r1, c0:c1][shapely.contains_xy(p, gx, gy)])
    px = np.concatenate(px) if px else np.empty((0, 3))
    if len(px) < 8:
        return None
    lum = px @ np.array([0.299, 0.587, 0.114])
    lo, hi = np.percentile(lum, ROOF_KEEP)
    keep = px[(lum >= lo) & (lum <= hi)]
    return tuple(int(v) for v in np.median(keep if len(keep) else px, axis=0))


def add_building(mb: MeshBuilder, b, lod: str, fid: int, ortho=None):
    shade = shade_of(b["id"])
    if b["id"] in LANDMARKS:  # the Dom tower and the Domkerk are meshes of their own, drawn at every distance
        return
    for kind, rings in b[lod]:
        if not rings:
            continue
        verts, tris = triangulate_3d(rings)
        if len(tris) == 0:
            continue
        if kind == "RoofSurface":
            flat = abs(newell(rings[0])[2]) > 0.985  # < ~10 degrees pitch
            cls = CLS["roof_flat"] if flat else CLS["roof"]
        else:
            cls = CLS["wall"]
        roof = None
        if cls != CLS["wall"]:
            roof = b.get("roof_rgb")
            # large flat roofs (complexes with parts of different make) get their own colour; pitched
            # ones keep the building's, as one slope often lies in shadow in the spring photo
            if lod == "lod0" and cls == CLS["roof_flat"]:
                foot = Polygon(rings[0][:, :2], [r[:, :2] for r in rings[1:]])
                if foot.area >= ROOF_OWN:
                    roof = roof_colour([foot], ortho) or roof
        v = to_scene(verts, -GROUND_BASE)
        if cls == CLS["wall"]:
            # reach a little into the ground, so sloping terrain shows no gap under the walls
            v[verts[:, 2] <= b["ground"] + 0.05, 1] -= WALL_SINK
        mb.add(v, tris, cls, shade, fid, roof)
    if "spire" in b:
        add_spire(mb, b, shade, fid, b.get("roof_rgb"), coarse=lod != "lod0")


def add_far_buildings(mb: MeshBuilder, bl, terrain: Terrain):
    """The buildings of a tile for the far view: footprints whose roofs lie in the same band of FAR_BAND metres
    are merged (a terraced row becomes one block: no walls between the houses), simplified, and extruded to
    the band's mean roof height: one flat roof in the mean colour of the photo, and single-sided walls."""
    groups = defaultdict(list)
    for b in bl:
        if b["id"] in LANDMARKS:  # the Dom tower and the Domkerk are meshes of their own, drawn at every distance
            continue
        poly = unary_union([make_valid(f) for f in b["foot"]])
        if poly.area < FAR_MIN:
            continue
        top = b["ground"] + b["far_height"]
        groups[round(top / FAR_BAND)].append((poly, top, b.get("roof_rgb")))
    for items in groups.values():
        area = np.array([p.area for p, _, _ in items])
        top = float(np.average([t for _, t, _ in items], weights=area))
        coloured = [(a, c) for a, (_, _, c) in zip(area, items) if c is not None]
        rgb = (tuple(int(round(np.average([c[k] for _, c in coloured], weights=[a for a, _ in coloured])))
                     for k in range(3)) if coloured else None)
        merged = unary_union([p for p, _, _ in items]).buffer(0.15, quad_segs=1).buffer(-0.15, quad_segs=1)
        for p in polygons(merged.simplify(FAR_SIMPLIFY, preserve_topology=True)):
            p = Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area >= FAR_HOLE])
            if p.is_empty or p.area < FAR_MIN:
                continue
            add_prism(mb, terrain, orient(p, 1.0), top, rgb)
    # the towers 3DBAG misses stand out most from afar
    for b in bl:
        if "spire" in b and b["id"] not in LANDMARKS:
            add_spire(mb, b, shade_of(b["id"]), 0, b.get("roof_rgb"), coarse=True)


def add_prism(mb: MeshBuilder, terrain: Terrain, poly: Polygon, top_nap: float, rgb):
    """A flat roof at top_nap (m NAP) and single-sided walls down to the ground, for a polygon oriented
    counter-clockwise (holes clockwise): the material is then on the left of every ring's direction."""
    y = top_nap - GROUND_BASE
    v, t = triangulate_2d(poly, y)
    if v is not None:
        mb.add(v, t, CLS["roof_flat"], 128, 0, rgb)
    for ring in [poly.exterior, *poly.interiors]:
        c = np.asarray(ring.coords)[:, :2]
        a, b = c[:-1], c[1:]
        n = len(a)
        if not n:
            continue
        bot_a, bot_b = terrain.ground_at(a) - WALL_SINK, terrain.ground_at(b) - WALL_SINK
        bot_a, bot_b = np.minimum(bot_a, y - 1.0), np.minimum(bot_b, y - 1.0)
        verts = np.empty((n * 4, 3))
        verts[0::4] = np.column_stack([a[:, 0] - OX, np.full(n, y), -(a[:, 1] - OY)])
        verts[1::4] = np.column_stack([b[:, 0] - OX, np.full(n, y), -(b[:, 1] - OY)])
        verts[2::4] = np.column_stack([b[:, 0] - OX, bot_b, -(b[:, 1] - OY)])
        verts[3::4] = np.column_stack([a[:, 0] - OX, bot_a, -(a[:, 1] - OY)])
        base = np.arange(n)[:, None] * 4
        # outward (to the right of the direction a -> b): (top a, bottom a, bottom b), (top a, bottom b, top b)
        tris = np.concatenate([base + [0, 3, 2], base + [0, 2, 1]])
        mb.add(verts, tris, CLS["wall"], shade_of(f"{c[0, 0]:.0f},{c[0, 1]:.0f}"))


# ---------------------------------------------------------------- the Dom tower model
def read_stl(path: Path) -> np.ndarray:
    """Binary STL -> (n, 3, 3) triangles."""
    raw = path.read_bytes()
    n = int.from_bytes(raw[80:84], "little")
    dt = np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    return np.frombuffer(raw, dtype=dt, count=n, offset=84)["v"].astype(np.float64)


def fit_dom(b) -> np.ndarray:
    """The Dom model as RD triangles: scaled to DOM_HEIGHT, standing on the building's ground,
    centred on the 3DBAG footprint, with its passage (model y) along the footprint's east-west edge."""
    tris = read_stl(DOM_MODEL)
    v = tris.reshape(-1, 3)
    lo, hi = v.min(0), v.max(0)
    s = DOM_HEIGHT / (hi[2] - lo[2])
    base = v[v[:, 2] <= lo[2] + 1e-6]
    bmin, bmax = base[:, :2].min(0), base[:, :2].max(0)
    centre = (bmin + bmax) / 2

    rect = unary_union(b["foot"]).minimum_rotated_rectangle
    c = np.asarray(rect.exterior.coords)[:4]
    edges = np.roll(c, -1, axis=0) - c
    ang = np.degrees(np.arctan2(edges[:, 1], edges[:, 0]))
    ang = (ang + 45) % 90 - 45                      # edge direction nearest to east, in [-45, 45)
    theta = ang[np.argmin(np.abs(ang))]
    phi = np.radians(theta - 90 + DOM_ROT_OFFSET)   # model +y -> (cos theta, sin theta)
    rot = np.array([[np.cos(phi), -np.sin(phi)], [np.sin(phi), np.cos(phi)]])

    b["dom_axis"] = rot @ np.array([1.0, 0.0])      # where the model's x axis points (the cross's arm)
    out = np.empty_like(v)
    out[:, :2] = ((v[:, :2] - centre) * s) @ rot.T + np.asarray(rect.centroid.coords[0])
    out[:, 2] = b["ground"] + (v[:, 2] - lo[2]) * s
    model = np.sort((bmax - bmin) * s)
    foot = np.sort(np.linalg.norm(edges[:2], axis=1))
    ratio = model / foot
    print(f"Dom model: {len(tris)} triangles, scale {s:.3f}, rotation {theta + DOM_ROT_OFFSET:.1f} deg, "
          f"base {model[0]:.1f} x {model[1]:.1f} m vs footprint {foot[0]:.1f} x {foot[1]:.1f} m"
          + ("  WARNING: >10% off" if np.any(np.abs(ratio - 1) > 0.1) else ""))
    return out.reshape(-1, 3, 3)


def add_dom(mb: MeshBuilder, b, shade: int, fid: int):
    """The tower model, ~5k triangles, as a mesh of its own (dom.glb): the client always draws it, so it never
    switches between the tile's LoDs and the far block, and its silhouette stands from afar. Its parts get a
    class each (dom_parts.parts): walls (stone), window niches (brown), balconies (lighter), spire (dark grey),
    and the ball and cross on its point."""
    if "dom" not in b:
        b["dom"] = fit_dom(b)
    tris = b["dom"]
    scene = to_scene(tris.reshape(-1, 3), -GROUND_BASE).reshape(-1, 3, 3)
    part = dom_parts.parts(scene)
    stats = {}
    for name, cls in (("stone", "stone"), ("niche", "dom_niche"), ("rail", "dom_rail"), ("roof", "dom_roof")):
        sel = part == name
        stats[name] = int(sel.sum())
        if not sel.any():
            continue
        rd = tris[sel].reshape(-1, 3)
        v = to_scene(rd, -GROUND_BASE)
        v[rd[:, 2] <= b["ground"] + 0.05, 1] -= WALL_SINK
        mb.add(v, np.arange(len(v), dtype=np.uint32).reshape(-1, 3), CLS[cls], shade, fid)
    v = tris.reshape(-1, 3)
    point = v[v[:, 2] > v[:, 2].max() - 1e-3]          # the spire's point (a few vertices a hair apart)
    ball, cross = dom_parts.tip(*point[:, :2].mean(axis=0), point[:, 2].max(), b["dom_axis"])
    for (v, f), cls in ((ball, "dom_gold"), (cross, "dom_roof")):
        mb.add(to_scene(v, -GROUND_BASE), f, CLS[cls], shade, fid)
    print("Dom parts:", stats, flush=True)


# ---------------------------------------------------------------- the Domkerk and its nave (church.py)
NAVE_FOOT = church.nave_footprint()
CLOISTER_FOOT = church.cloister_footprint()
NAVE_TREE = {CLS["crown"]: CLS["crown_nave"], CLS["conifer"]: CLS["conifer_nave"], CLS["trunk"]: CLS["trunk_nave"]}


def add_church_parts(mb: MeshBuilder, parts: church.Parts, shade: int, fid: int):
    tris, cls = church.rd_tris(parts)
    for name in sorted(set(cls)):
        rd = tris[cls == name].reshape(-1, 3)
        mb.add(to_scene(rd, -GROUND_BASE), np.arange(len(rd), dtype=np.uint32).reshape(-1, 3), CLS[name], shade, fid)


def add_domkerk(mb: MeshBuilder, b, fid: int):
    """The Domkerk (our model, domkerk.glb): a mesh of its own, like the tower, picked as its 3DBAG building."""
    foot = unary_union([make_valid(f) for f in b["foot"]])
    model = church.church_footprint()
    print(f"Domkerk: footprint {model.intersection(foot).area / foot.area:.0%} of 3DBAG's covered, "
          f"{model.difference(foot).area:.0f} m2 outside it", flush=True)
    add_church_parts(mb, church.domkerk(b["ground"]), shade_of(b["id"]), fid)


def add_nave(mb: MeshBuilder, ground: float, fid: int):
    """The nave as it stood until 1674 (schip.glb), with the info row extra_rows()[0]."""
    add_church_parts(mb, church.nave(ground), shade_of(NAVE_ID), fid)


def add_cloister(mb: MeshBuilder, ground: float, fid: int):
    """The cloister around the Pandhof (kloostergang.glb), with the info row extra_rows()[1]."""
    add_church_parts(mb, church.cloister(ground), shade_of(CLOISTER_ID), fid)


def extra_rows(ground: float):
    """The info rows of the nave and the cloister (no BAG ids), after the trees of the church's tile."""
    return [[NAVE_ID, NAVE_BUILT, round(church.RIDGE - ground, 1), None],
            [CLOISTER_ID, CLOISTER_BUILT, round(church.CLOISTER_EAVE[1] - ground, 1), None]]


def under_nave(t) -> bool:
    """Is this tree (RD x, y, crown radius r) in the nave or close to it (NAVE_TREES)?"""
    return NAVE_FOOT.distance(shapely.Point(t["x"], t["y"])) < t["r"] + NAVE_TREES


def landmarks(buildings):
    """index.json's "landmarks": the meshes of their own, with the tile whose info file has their row."""
    tile = {b["id"]: f"{i}_{j}" for (i, j), bl in buildings.items() for b in bl if b["id"] in LANDMARKS}
    out = []
    if DOM_BAG_ID in tile:
        out.append({"file": "dom.glb", "tile": tile[DOM_BAG_ID]})
    if DOMKERK_BAG_ID in tile:
        out += [{"file": "domkerk.glb", "tile": tile[DOMKERK_BAG_ID]},
                {"file": "schip.glb", "tile": tile[DOMKERK_BAG_ID], "toggle": "nave"},
                {"file": "kloostergang.glb", "tile": tile[DOMKERK_BAG_ID]}]
    return out


def bake_extras(ground: float, fid: int):
    """schip.glb with feature id fid, kloostergang.glb with fid + 1."""
    for add, name, f in ((add_nave, "schip.glb", fid), (add_cloister, "kloostergang.glb", fid + 1)):
        mb = MeshBuilder()
        add(mb, ground, f)
        mb.write(TILES_OUT / name)


def bake_church(buildings):
    """--dom-only: domkerk.glb, schip.glb and kloostergang.glb, the rows of the nave and the cloister in their tile's
    info file, "landmarks" in index.json.
    (Trees under the nave get their classes when their tiles are built.)"""
    for (i, j), bl in buildings.items():
        for k, b in enumerate(bl):
            if b["id"] != DOMKERK_BAG_ID:
                continue
            mb = MeshBuilder()
            add_domkerk(mb, b, k + 1)
            mb.write(TILES_OUT / "domkerk.glb")
            info_path = OUT_TILES / f"{i}_{j}.json"
            info = json.loads(info_path.read_text())
            info = [r for r in info if r[0] not in (NAVE_ID, CLOISTER_ID)] + extra_rows(b["ground"])
            info_path.write_text(json.dumps(info, separators=(",", ":")))
            bake_extras(b["ground"], len(info) - 1)
            print(f"-> domkerk.glb, schip.glb, kloostergang.glb; rows {len(info) - 1}, {len(info)} of {info_path}")
    index_path = OUT_TILES / "index.json"
    if index_path.exists():
        index = json.loads(index_path.read_text())
        index["landmarks"] = landmarks(buildings)
        index_path.write_text(json.dumps(index, separators=(",", ":")))


# ---------------------------------------------------------------- ground
def classify(coll, p):
    f = (p.get("functie") or "").lower()
    fv = (p.get("fysiek_voorkomen") or p.get("type") or "").lower()
    if coll in ("waterdeel",):
        return "water"
    if coll == "ondersteunendwaterdeel":
        return "green"
    if coll == "overbruggingsdeel":
        return "bridge"
    if coll == "begroeidterreindeel":
        return "green"
    if coll == "onbegroeidterreindeel":
        if fv == "erf":
            return "yard"
        if fv in ("onverhard", "zand", "half verhard"):
            return "unpaved"
        return "paving"
    if coll == "ondersteunendwegdeel":
        return "green" if "groen" in fv or f == "berm" else "paving"
    # wegdeel
    if "spoorbaan" in f:
        return "rail"
    if "ov-baan" in f:
        return "busway"
    if "fietspad" in f:
        return "cycle"
    if f.startswith("rijbaan") or f in ("overweg", "verbindingsweg"):
        return "road"
    return "paving"


def load_ground(i, j, terrain: Terrain):
    """Returns (class, level, shapely polygon clipped to tile) for the land surfaces, the water
    parts in the tile as (polygon, level) and the tile box."""
    tb = box(*tile_bbox(i, j))
    items = []
    for coll_dir in (RAW / "bgt").iterdir():
        fp = coll_dir / f"{i}_{j}.json"
        if not fp.exists() or coll_dir.name == "waterdeel":
            continue
        for f in json.loads(fp.read_text()):
            p = f["properties"]
            h = int(p.get("relatieve_hoogteligging") or 0)
            cls = classify(coll_dir.name, p)
            if h < 0:
                continue  # tunnels / underpasses
            try:
                g = make_valid(shape(f["geometry"]))
            except Exception:
                continue
            g = g.intersection(tb)
            if not g.is_empty:
                items.append((cls, h, g))
    water = []
    for k in terrain.water_tree.query(tb, predicate="intersects"):
        g = terrain.water_geoms[k].intersection(tb)
        if not g.is_empty:
            water.append((g, float(terrain.water_levels[k])))
    return items, water, tb


def subdivide(poly: Polygon, fn, cell: float):
    """Cut a polygon along a global grid where the terrain under it isn't flat, so the mesh can
    follow it. Edges are split every `cell` metres either way, to line up with neighbours."""
    poly = segmentize(poly, cell)
    minx, miny, maxx, maxy = poly.bounds
    gx = np.arange(np.floor((minx - CELL_ORIGIN[0]) / cell), np.ceil((maxx - CELL_ORIGIN[0]) / cell) + 1) * cell + CELL_ORIGIN[0]
    gy = np.arange(np.floor((miny - CELL_ORIGIN[1]) / cell), np.ceil((maxy - CELL_ORIGIN[1]) / cell) + 1) * cell + CELL_ORIGIN[1]
    xx, yy = np.meshgrid(gx, gy)
    probe = np.concatenate([np.asarray(poly.exterior.coords)[:, :2], np.column_stack([xx.ravel(), yy.ravel()])])
    probe = probe[shapely.contains_xy(poly.buffer(0.01), probe[:, 0], probe[:, 1])]
    z = fn(probe)
    if len(z) < 2 or np.ptp(z) < FLAT:
        return [poly]
    cells = shapely.box(xx[:-1, :-1].ravel(), yy[:-1, :-1].ravel(), xx[1:, 1:].ravel(), yy[1:, 1:].ravel())
    cells = cells[shapely.intersects(cells, poly)]
    out = []
    for g in shapely.intersection(cells, poly):
        out.extend(q for q in polygons(g) if q.area > 0.01)
    return out


def nudge(xy: np.ndarray, target) -> np.ndarray:
    """Each point moved to the nearest point of `target` (points inside it stay put)."""
    if target is None or target.is_empty:
        return xy
    lines = shapely.shortest_line(shapely.points(xy), target)
    return shapely.get_coordinates(lines)[1::2]


def add_ground(mb: MeshBuilder, items, water, tb, terrain: Terrain, simplify: float):
    lod0 = not simplify
    coarse = simplify >= 2  # LOD2, the far view: bigger cells, small surfaces dropped
    cell = CELL if lod0 else CELL * (8 if coarse else 3)
    min_area = 0.0 if lod0 else (150.0 if coarse else 12.0)
    covered = []
    raised = []
    for cls, h, g in items:
        if simplify:
            g = g.simplify(simplify, preserve_topology=True)
        fn = terrain.height_fn(cls, h)
        for p in polygons(g):
            if p.area < min_area:
                continue
            if h == 0:
                covered.append(p)
            else:
                raised.append(p)
            own = fn
            if lod0 and h == 0 and cls != "bridge":
                # sample heights a metre inside the polygon: at a step in the ground (a wharf below a
                # street) each side keeps its own level, and a wall fills the step (add_steps)
                inner = p.buffer(-INSET, quad_segs=2)
                own = (lambda xy, inner=inner, fn=fn: fn(nudge(xy, inner))) if not inner.is_empty else fn
            for piece in subdivide(p, own, cell):
                v, t = triangulate_2d(piece, own)
                if v is not None:
                    mb.add(v, t, CLS[cls])
            if not lod0:
                continue
            if cls == "bridge" and h == 0:
                # deck thickness edge so bridges read over the water
                add_walls(mb, p, fn, lambda xy, fn=fn: fn(xy) - 0.9, CLS["bridge"], skip_box=tb)
            elif h == 0:
                add_steps(mb, p, own, terrain, tb)
    if lod0 and raised:
        # deck edges of viaducts
        for p in polygons(unary_union(raised)):
            add_walls(mb, p, terrain.deck_at, lambda xy: terrain.deck_at(xy) - 1.0, CLS["bridge"], skip_box=tb)
    # water at its level, with quay walls up to the banks
    water_polys = []
    for g, level in water:
        for p in polygons(g.simplify(simplify) if simplify else g):
            v, t = triangulate_2d(p, level)
            if v is not None:
                mb.add(v, t, CLS["water"])
            water_polys.append(p)
    water_u = unary_union(water_polys) if water_polys else Polygon()
    if lod0:
        for p in polygons(water_u):
            bank = p.buffer(INSET, quad_segs=2).boundary
            add_walls(mb, p, lambda xy, bank=bank: terrain.surface_at(nudge(xy, bank)),
                      lambda xy: terrain.level_at(xy) - 0.3, CLS["quay"], skip_box=tb)
    # earth: anything in the tile not covered by BGT
    rest = tb.difference(unary_union(covered + [water_u]))
    for p in polygons(rest):
        if p.area < 4:
            continue
        for piece in subdivide(p, terrain.ground_at, cell):
            v, t = triangulate_2d(piece, terrain.ground_at)
            if v is not None:
                mb.add(v, t, CLS["earth"])


def add_steps(mb, poly: Polygon, own, terrain: Terrain, tb):
    """Walls down from a surface's edge where the ground just outside it is clearly lower."""
    bx = tb.bounds
    out = poly.buffer(INSET, quad_segs=2).boundary  # just outside the outline (holes included)
    for ring in [poly.exterior, *poly.interiors]:
        c = np.asarray(segmentize(ring, CELL).coords)[:, :2]
        if len(c) < 2:
            continue
        top = own(c)
        below = terrain.surface_at(nudge(c, out))
        step = (top - below) > STEP
        keep = [k for k in range(len(c) - 1)
                if (step[k] or step[k + 1]) and not on_border(*c[k], *c[k + 1], bx)]
        if not keep:
            continue
        k = np.asarray(keep)
        a, b = c[k], c[k + 1]
        ta, tb_ = top[k], top[k + 1]
        ba, bb = np.minimum(below[k], ta) - 0.2, np.minimum(below[k + 1], tb_) - 0.2
        add_quads(mb, a, b, ta, tb_, bb, ba, CLS["quay"])


def add_walls(mb, poly: Polygon, y_top, y_bot, cls, skip_box=None):
    """Vertical double-sided walls along polygon rings (skips edges on the tile border).
    y_top / y_bot are heights, or functions from (n, 2) RD coordinates to heights."""
    bx = skip_box.bounds if skip_box is not None else None
    varying = callable(y_top) or callable(y_bot)
    quads = []
    for ring in [poly.exterior, *poly.interiors]:
        c = np.asarray(segmentize(ring, CELL).coords if varying else ring.coords)
        for (x0, y0), (x1, y1) in zip(c[:-1, :2], c[1:, :2]):
            if bx and on_border(x0, y0, x1, y1, bx):
                continue
            quads.append((x0, y0, x1, y1))
    if not quads:
        return
    q = np.asarray(quads)
    a, b = q[:, :2], q[:, 2:]

    def ys(f, xy):
        return f(xy) if callable(f) else np.full(len(xy), f)

    add_quads(mb, a, b, ys(y_top, a), ys(y_top, b), ys(y_bot, b), ys(y_bot, a), cls)


def add_quads(mb, a, b, top_a, top_b, bot_b, bot_a, cls):
    """Double-sided vertical quads from RD points a to b with the given heights."""
    n = len(a)
    verts = np.empty((n * 4, 3))
    verts[0::4] = np.column_stack([a[:, 0] - OX, top_a, -(a[:, 1] - OY)])
    verts[1::4] = np.column_stack([b[:, 0] - OX, top_b, -(b[:, 1] - OY)])
    verts[2::4] = np.column_stack([b[:, 0] - OX, bot_b, -(b[:, 1] - OY)])
    verts[3::4] = np.column_stack([a[:, 0] - OX, bot_a, -(a[:, 1] - OY)])
    base = np.arange(n)[:, None] * 4
    tris = np.concatenate([
        base + [0, 1, 2], base + [0, 2, 3],   # one side
        base + [0, 2, 1], base + [0, 3, 2],   # other side
    ])
    mb.add(verts, tris, cls)


def on_border(x0, y0, x1, y1, b, eps=0.01):
    xmin, ymin, xmax, ymax = b
    return ((abs(x0 - xmin) < eps and abs(x1 - xmin) < eps) or (abs(x0 - xmax) < eps and abs(x1 - xmax) < eps)
            or (abs(y0 - ymin) < eps and abs(y1 - ymin) < eps) or (abs(y0 - ymax) < eps and abs(y1 - ymax) < eps))


# ---------------------------------------------------------------- main
CTX = {}  # what a worker needs, set before the pool forks (read-only from then on)


def lamp_posts():
    """Every lamp post and mast in lamps.json (build_lamps.py) as RD x, y, to keep parked cars off them."""
    fp = OUT_DATA / "lamps.json"
    if not fp.exists():
        print("no lamps.json yet (build_lamps.py): parked cars may stand on lamp posts")
        return np.zeros((0, 2))
    d = json.loads(fp.read_text())
    xz = np.concatenate([np.asarray(d.get(k, []), dtype=float).reshape(-1, n)[:, :2]
                         for k, n in (("lamps", 3), ("tall", 4), ("rws", 6))]) / 10  # whole dm of scene space
    return np.column_stack([xz[:, 0] + OX, OY - xz[:, 1]])


def park_cars(i, j, trees, terrain):
    """The parked cars of a tile (cars.py), standing on the ground."""
    fp = RAW / "bgt" / "wegdeel" / f"{i}_{j}.json"
    if not fp.exists():
        return []
    x0, y0, x1, y1 = tile_bbox(i, j)
    posts = CTX["posts"]
    posts = posts[(posts[:, 0] > x0 - 10) & (posts[:, 0] < x1 + 10) & (posts[:, 1] > y0 - 10) & (posts[:, 1] < y1 + 10)]
    parked = cars.park(json.loads(fp.read_text()), (x0, y0, x1, y1), [(t["x"], t["y"]) for t in trees], posts)
    if parked:
        xy = np.array([[c["x"], c["y"]] for c in parked])
        for c, g in zip(parked, terrain.ground_at(xy)):
            c["sx"], c["sz"], c["ground"] = c["x"] - OX, -(c["y"] - OY), float(g)
    return parked


def build_tile(ij):
    """Bake one tile: its two GLBs and its info file. Returns (index entry, log line)."""
    i, j = ij
    buildings, unbuilt, register, terrain, area_of = (CTX[k] for k in ("buildings", "unbuilt", "register", "terrain", "area_of"))
    items, water, tb = load_ground(i, j, terrain)
    bl = buildings.get((i, j), [])
    ortho = load_ortho(i, j)
    for b in bl:
        b["roof_rgb"] = roof_colour(b["foot"], ortho)
    near = [(i + di, j + dj) for di in (-1, 0, 1) for dj in (-1, 0, 1)]
    feet = [f for t in near for b in buildings.get(t, []) for f in b["foot"]]
    trees = plant(i, j, terrain, feet + [f for t in near for f in unbuilt.get(t, [])] + [CLOISTER_FOOT],
                  [r for t in near for r in register.get(t, [])])
    if trees:
        xy = np.array([[t["x"], t["y"]] for t in trees])
        for t, g in zip(trees, terrain.ground_at(xy)):
            t["sx"], t["sz"], t["ground"] = t["x"] - OX, -(t["y"] - OY), float(g)
            t["nave"] = under_nave(t)
    assert len(bl) + len(trees) + 2 < 65536, "ids are 16 bit"
    parked = park_cars(i, j, trees, terrain)
    far_only = CTX.get("far_only", False)  # --far-only: only the far-view parts of the blocks (b*.glb) change
    for lod, simp in (("lod0", 0.0), ("lod1", 0.8), ("lod2", 4.0)):
        if far_only and lod != "lod2":
            continue
        mb = MeshBuilder()
        add_ground(mb, items, water, tb, terrain, simp)
        far = lod == "lod2"  # LOD2: merged blocks of buildings and the tall trees, without ids (it is not picked)
        if far:
            add_far_buildings(mb, bl, terrain)
        else:
            for k, b in enumerate(bl):
                add_building(mb, b, lod, k + 1, ortho)
        for k, t in enumerate(trees):
            if lod != "lod0" and t["h"] < (LOD2_MIN if far else LOD1_MIN):
                continue
            for cls, v, f in tree_parts(t, t["ground"], "lod0" if lod == "lod0" else "lod1"):
                if t["nave"]:
                    cls = NAVE_TREE.get(cls, cls)
                mb.add(v, f, cls, shade_of(f"{t['x']},{t['y']}"), 0 if far else len(bl) + k + 1)
        if lod == "lod0":
            for c in parked:
                for part, v, f in cars.car_parts(c, c["sx"], c["sz"], c["ground"]):
                    glass = part == "glass"
                    mb.add(v, f, CLS["car_glass" if glass else "car"], c["shade"], 0, None if glass else c["rgb"])
        if far:  # merged into a block of tiles afterwards (build_blocks)
            if not mb.empty:
                np.savez(BUILD / "lod2" / f"{i}_{j}.npz", *mb.arrays())
        elif not mb.empty:
            mb.write(TILES_OUT / f"{i}_{j}_{lod}.glb")
    for k, b in enumerate(bl):  # the Dom tower: one mesh for every distance, with the feature id of its info row
        if b["id"] == DOM_BAG_ID and not far_only:
            mb = MeshBuilder()
            add_dom(mb, b, shade_of(b["id"]), k + 1)
            mb.write(TILES_OUT / "dom.glb")
    extra = []
    for k, b in enumerate(bl):  # the Domkerk, and its nave and cloister: their rows after the trees
        if b["id"] == DOMKERK_BAG_ID and not far_only:
            mb = MeshBuilder()
            add_domkerk(mb, b, k + 1)
            mb.write(TILES_OUT / "domkerk.glb")
            extra = extra_rows(b["ground"])
            bake_extras(b["ground"], len(bl) + len(trees) + 1)
    x0, y0, x1, y1 = tile_bbox(i, j)
    entry = {"i": i, "j": j, "x": (x0 + x1) / 2 - OX, "z": -((y0 + y1) / 2 - OY), "n": len(bl)}
    if far_only:
        return entry, f"tile {i}_{j}: far view only"
    info = [[b["id"], b["year"], b["height"], b["roof"]] for b in bl]
    info += [["t", (r := t["rec"] or {}).get("nr"), r.get("year"), t["h"], r.get("nl"), r.get("sci"),
              area_of.get((r.get("buurt"), r.get("wijk")))]
             for t in trees]
    info += extra
    (OUT_TILES / f"{i}_{j}.json").write_text(json.dumps(info, separators=(",", ":")))
    n_reg = sum(t["rec"] is not None for t in trees)
    return entry, f"tile {i}_{j}: {len(bl)} buildings, {n_reg} + {len(trees) - n_reg} trees, {len(items)} ground polys, {len(parked)} cars"


def build_blocks(wanted):
    """The far view: the LOD2 meshes of each BLOCK x BLOCK tiles merged into one GLB (b{bx}_{by}.glb).
    Returns the index entries of every block of the area (not only those just rebuilt)."""
    entries = []
    for bx in sorted({i // BLOCK for i, _ in TILES}):
        for by in sorted({j // BLOCK for _, j in TILES}):
            if (bx, by) in wanted:
                # one mesh per tile, named like the tile: the client hides the ones it draws in detail
                parts = [(f"{i}_{j}", *(np.load(f)[k] for k in ("arr_0", "arr_1", "arr_2", "arr_3")))
                         for i in range(bx * BLOCK, (bx + 1) * BLOCK) for j in range(by * BLOCK, (by + 1) * BLOCK)
                         if (f := BUILD / "lod2" / f"{i}_{j}.npz").exists()]
                if parts:
                    write_glb_parts(TILES_OUT / f"b{bx}_{by}.glb", parts)
            x0, y0, x1, y1 = tile_bbox(bx * BLOCK, by * BLOCK)
            entries.append({"bx": bx, "by": by, "x": x0 + BLOCK * TILE / 2 - OX, "z": -(y0 + BLOCK * TILE / 2 - OY)})
    print(f"{len(entries)} far-view blocks", flush=True)
    return entries


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="comma-separated tiles to rebuild, e.g. 24_25,25_25")
    ap.add_argument("--jobs", type=int, default=1, help="tiles baked in parallel (processes)")
    ap.add_argument("--dom-only", action="store_true",
                    help="bake only the Dom tower mesh (data/build/tiles/dom.glb), nothing else")
    ap.add_argument("--far-only", action="store_true",
                    help="bake only the far-view meshes (lod2) and the blocks: the detailed tiles stay as they are")
    args = ap.parse_args()
    only = set(args.only.split(",")) if args.only else None
    TILES_OUT.mkdir(parents=True, exist_ok=True)
    if args.dom_only:
        buildings = load_buildings()
        bake_church(buildings)
        for bl in buildings.values():
            for k, b in enumerate(bl):  # (k + 1: its row in its tile's info file, the id the client picks it by)
                if b["id"] == DOM_BAG_ID:
                    mb = MeshBuilder()
                    add_dom(mb, b, shade_of(b["id"]), k + 1)
                    mb.write(TILES_OUT / "dom.glb")
                    print(f"-> {TILES_OUT / 'dom.glb'}")
                    return
        raise SystemExit("the Dom is not in the 3DBAG data")
    (BUILD / "lod2").mkdir(parents=True, exist_ok=True)
    OUT_TILES.mkdir(parents=True, exist_ok=True)
    unbuilt = {}
    buildings = load_buildings(unbuilt)
    print(f"{sum(len(v) for v in buildings.values())} buildings in {len(buildings)} tiles, "
          f"{sum(len(v) for v in unbuilt.values())} footprints not drawn", flush=True)
    terrain = Terrain(read_features(classify), [f for v in buildings.values() for b in v for f in b["foot"]])
    terrain.write_grid(OUT_DATA / "heights.bin.gz")
    register = defaultdict(list)
    records = json.loads((RAW / "trees" / "bomen.json").read_text())
    clean_names(records)
    # neighbourhoods (with their district) once in index.json; each tree row points into the list
    areas = sorted({(t["buurt"], t["wijk"]) for t in records if t.get("buurt")})
    area_of = {a: k for k, a in enumerate(areas)}
    for t in records:
        if (k := tile_of(t["x"], t["y"])) is not None:
            register[k].append(t)
    CTX.update(buildings=buildings, unbuilt=unbuilt, register=register, terrain=terrain, area_of=area_of,
               far_only=args.far_only, posts=lamp_posts())
    todo = [t for t in TILES if not only or f"{t[0]}_{t[1]}" in only]
    index = []
    if args.jobs > 1:
        import multiprocessing as mp
        with mp.get_context("fork").Pool(args.jobs) as pool:
            for n, (entry, line) in enumerate(pool.imap_unordered(build_tile, todo), 1):
                index.append(entry)
                print(f"[{n}/{len(todo)}] {line}", flush=True)
    else:
        for n, t in enumerate(todo, 1):
            entry, line = build_tile(t)
            index.append(entry)
            print(f"[{n}/{len(todo)}] {line}", flush=True)
    blocks = build_blocks({(i // BLOCK, j // BLOCK) for i, j in todo})
    if only:
        return
    index.sort(key=lambda e: (e["i"], e["j"]))
    (OUT_TILES / "index.json").write_text(json.dumps({
        "tile": TILE, "nx": NX, "ny": NY, "i0": I0, "j0": J0, "origin_rd": [OX, OY],
        "bbox_rd": BBOX, "classes": CLS, "areas": areas, "tiles": index, "block": BLOCK, "blocks": blocks,
        "landmarks": landmarks(buildings),
    }, indent=1))


if __name__ == "__main__":
    main()
