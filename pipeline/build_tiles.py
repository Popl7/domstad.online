"""Bake 3DBAG buildings + BGT ground into per-tile GLBs at two LODs.

Output (before compression, see compress.mjs):
  data/build/tiles/{i}_{j}_lod0.glb   LoD2.2 buildings + detailed ground
  data/build/tiles/{i}_{j}_lod1.glb   LoD1.2 blocks + simplified ground
  web/public/tiles/{i}_{j}.json       building info, indexed by building id - 1
  web/public/tiles/index.json         tile grid metadata
"""
import gzip
import json
import zlib
from collections import defaultdict
from pathlib import Path

import mapbox_earcut as earcut
import numpy as np
from shapely import make_valid
from shapely.geometry import LineString, MultiPolygon, Polygon, box, shape
from shapely.ops import unary_union

from config import (BBOX, BUILD, CLS, NX, NY, OUT_TILES, OX, OY, RAISED_Y, RAW, TILE,
                    WATER_Y, tile_bbox, tile_of)
from glb import MeshBuilder

TILES_OUT = BUILD / "tiles"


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


def triangulate_2d(poly: Polygon, y: float):
    """Flat polygon in RD -> scene verts at height y, triangles facing up (+y)."""
    rings = [np.asarray(poly.exterior.coords)[:-1]] + [np.asarray(r.coords)[:-1] for r in poly.interiors]
    rings = [r for r in rings if len(r) >= 3]
    if not rings:
        return None, None
    v2 = np.concatenate(rings)[:, :2]
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    tris = earcut.triangulate_float64(v2.astype(np.float64), ends).reshape(-1, 3)
    if not len(tris):
        return None, None
    verts = np.column_stack([v2[:, 0] - OX, np.full(len(v2), y), -(v2[:, 1] - OY)])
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
def load_buildings():
    """Returns {(i,j): [building dict]} with scene-space surfaces per LoD."""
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
            if b["type"] != "Building" or bid in seen:
                continue
            a = b.get("attributes", {})
            if a.get("status") not in (None, "Pand in gebruik", "Pand in gebruik (niet ingemeten)",
                                       "Verbouwing pand", "Pand buiten gebruik"):
                continue
            ground = a.get("b3_h_maaiveld")
            if ground is None:
                continue
            lods = {}
            for cid in b.get("children", []):
                for g in objs[cid].get("geometry", []):
                    lods.setdefault(g["lod"], []).append(g)
            geo22 = lods.get("2.2") or lods.get("1.3") or lods.get("1.2")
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
            per_tile[t].append({
                "id": bid.replace("NL.IMBAG.Pand.", ""),
                "ground": ground,
                "year": a.get("oorspronkelijkbouwjaar"),
                "height": round((a.get("b3_h_dak_max") or ground) - ground, 1),
                "roof": a.get("b3_dak_type"),
                "lod0": surfaces22,
                "lod1": list(iter_surfaces(geo12, V)),
            })
    return per_tile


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


def add_building(mb: MeshBuilder, b, lod: str, fid: int):
    shade = shade_of(b["id"])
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
        mb.add(to_scene(verts, -b["ground"]), tris, cls, shade, fid)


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


def load_ground(i, j):
    """Returns list of (class, y, shapely polygon clipped to tile) and the water union."""
    tb = box(*tile_bbox(i, j))
    items, water = [], []
    for coll_dir in (RAW / "bgt").iterdir():
        fp = coll_dir / f"{i}_{j}.json"
        if not fp.exists():
            continue
        for f in json.loads(fp.read_text()):
            p = f["properties"]
            h = int(p.get("relatieve_hoogteligging") or 0)
            cls = classify(coll_dir.name, p)
            if h < 0 and cls != "water":
                continue  # tunnels / underpasses
            try:
                g = make_valid(shape(f["geometry"]))
            except Exception:
                continue
            g = g.intersection(tb)
            if g.is_empty:
                continue
            if cls == "water":
                water.append(g)
                continue
            y = RAISED_Y * h if h > 0 else 0.0
            if cls == "bridge":
                y = y - 0.12 if h > 0 else 0.0
            items.append((cls, y, h, g))
    water_u = unary_union(water) if water else Polygon()
    return items, water_u, tb


def add_ground(mb: MeshBuilder, items, water_u, tb, simplify: float):
    min_area = 0.0 if simplify == 0 else 12.0
    covered = []
    for cls, y, h, g in items:
        if simplify:
            g = g.simplify(simplify, preserve_topology=True)
        for p in polygons(g):
            if p.area < min_area:
                continue
            if h == 0:
                covered.append(p)
            v, t = triangulate_2d(p, y)
            if v is not None:
                mb.add(v, t, CLS[cls])
            if cls == "bridge" and h == 0 and not simplify:
                # small deck thickness edge so bridges read over sunk water
                add_walls(mb, p, y, y - 0.9, CLS["bridge"], skip_box=tb)
    # water: sunk surface + quay walls along its boundary
    for p in polygons(water_u.simplify(simplify) if simplify else water_u):
        v, t = triangulate_2d(p, WATER_Y)
        if v is not None:
            mb.add(v, t, CLS["water"])
        add_walls(mb, p, 0.0, WATER_Y, CLS["quay"], skip_box=tb)
    # earth: anything in the tile not covered by BGT
    rest = tb.difference(unary_union(covered + [water_u]))
    for p in polygons(rest):
        if p.area < 4:
            continue
        v, t = triangulate_2d(p, -0.02)
        if v is not None:
            mb.add(v, t, CLS["earth"])


def add_walls(mb, poly: Polygon, y_top, y_bot, cls, skip_box=None):
    """Vertical double-sided walls along polygon rings (skips edges on the tile border)."""
    bx = skip_box.bounds if skip_box is not None else None
    quads = []
    for ring in [poly.exterior, *poly.interiors]:
        c = np.asarray(ring.coords)
        for (x0, y0), (x1, y1) in zip(c[:-1, :2], c[1:, :2]):
            if bx and on_border(x0, y0, x1, y1, bx):
                continue
            quads.append((x0, y0, x1, y1))
    if not quads:
        return
    q = np.asarray(quads)
    n = len(q)
    verts = np.empty((n * 4, 3))
    verts[0::4] = np.column_stack([q[:, 0] - OX, np.full(n, y_top), -(q[:, 1] - OY)])
    verts[1::4] = np.column_stack([q[:, 2] - OX, np.full(n, y_top), -(q[:, 3] - OY)])
    verts[2::4] = np.column_stack([q[:, 2] - OX, np.full(n, y_bot), -(q[:, 3] - OY)])
    verts[3::4] = np.column_stack([q[:, 0] - OX, np.full(n, y_bot), -(q[:, 1] - OY)])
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
def main():
    TILES_OUT.mkdir(parents=True, exist_ok=True)
    OUT_TILES.mkdir(parents=True, exist_ok=True)
    buildings = load_buildings()
    print(f"{sum(len(v) for v in buildings.values())} buildings in {len(buildings)} tiles")
    index = []
    for i in range(NX):
        for j in range(NY):
            items, water_u, tb = load_ground(i, j)
            bl = buildings.get((i, j), [])
            for lod, simp in (("lod0", 0.0), ("lod1", 0.8)):
                mb = MeshBuilder()
                add_ground(mb, items, water_u, tb, simp)
                for k, b in enumerate(bl):
                    add_building(mb, b, lod, k + 1)
                if not mb.empty:
                    mb.write(TILES_OUT / f"{i}_{j}_{lod}.glb")
            info = [[b["id"], b["year"], b["height"], b["roof"]] for b in bl]
            (OUT_TILES / f"{i}_{j}.json").write_text(json.dumps(info, separators=(",", ":")))
            x0, y0, x1, y1 = tile_bbox(i, j)
            index.append({"i": i, "j": j, "x": (x0 + x1) / 2 - OX, "z": -((y0 + y1) / 2 - OY), "n": len(bl)})
            print(f"tile {i}_{j}: {len(bl)} buildings, {len(items)} ground polys")
    (OUT_TILES / "index.json").write_text(json.dumps({
        "tile": TILE, "nx": NX, "ny": NY, "origin_rd": [OX, OY],
        "bbox_rd": BBOX, "classes": CLS, "tiles": index,
    }, indent=1))


if __name__ == "__main__":
    main()
