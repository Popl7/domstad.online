"""Street lamps: the lamp posts of the BGT (collection paal, plus_type lichtmast).

    python build_lamps.py

Fetches the BGT collection paal per tile into data/raw/lamps/paal (as fetch_bgt.py does, tiles already there
are kept; not under data/raw/bgt, where terrain.py would take them for ground features) and writes
web/public/data/lamps.json, in whole decimetres of scene space:
  lamps: [x, z, y, ...]      a lamp post; y is the foot of the post
  tall:  [x, z, y, a, ...]   a tall mast next to a through road (a regional road or a motorway), its arm reaching
                             out over the road in direction a (degrees, scene: 0 is +z, 90 is +x)
The foot is the AHN ground at the post, or on a bridge or viaduct (a BGT bridge deck at the post's own level)
the AHN surface of the deck.

The municipality of Utrecht registers its lamp posts in detail; most of the neighbouring ones register few or
none, so outside the city's own streets there are gaps.
"""
import json
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
import shapely
from shapely import STRtree
from shapely.geometry import Point, shape
from shapely.ops import nearest_points

from config import BBOX, I0, J0, NY, OUT_DATA, OX, OY, PDOK_BGT, RAW, TILE, TILES, tile_bbox
from terrain import RES, _mosaic

PAAL = RAW / "lamps" / "paal"
BGT = RAW / "bgt"
RD = "http://www.opengis.net/def/crs/EPSG/0/28992"
THROUGH = {"rijbaan regionale weg", "rijbaan autoweg", "rijbaan autosnelweg"}
TALL_NEAR = 6.0  # m from a through road's carriageway: a tall mast
FOOT_R = 1       # px: the ground is the highest DTM pixel this close (a post on the edge of a quay stands on top)
DECK_R = 2       # px: a deck is the lowest DSM pixel on the deck this close (railings, vehicles, the lamp itself drop out)
MARGIN = 4       # px read around a tile
session = requests.Session()


def fetch(job):
    i, j = job
    dest = PAAL / f"{i}_{j}.json"
    if dest.exists():
        return 0
    x0, y0, x1, y1 = tile_bbox(i, j)
    url = f"{PDOK_BGT}/collections/paal/items"
    params = {"f": "json", "limit": 1000, "bbox": f"{x0},{y0},{x1},{y1}", "bbox-crs": RD, "crs": RD}
    feats = []
    while url:
        for attempt in range(4):
            try:
                r = session.get(url, params=params, timeout=60)
                r.raise_for_status()
                break
            except requests.RequestException:
                if attempt == 3:
                    raise
        d = r.json()
        for f in d["features"]:
            p = f["properties"]
            if p.get("eind_registratie") is None and p.get("plus_type") == "lichtmast" and f.get("geometry"):
                feats.append({"geometry": f["geometry"], "properties": {
                    k: p.get(k) for k in ("lokaal_id", "plus_type", "relatieve_hoogteligging")}})
        url = next((l["href"] for l in d.get("links", []) if l["rel"] == "next"), None)
        params = None  # the next link already carries the query
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(feats))
    return len(feats)


def features(coll, i, j, near=0):
    out = []
    for di in range(-near, near + 1):
        for dj in range(-near, near + 1):
            f = BGT / coll / f"{i + di}_{j + dj}.json"
            if f.exists():
                out += json.loads(f.read_text())
    return out


def tile(job):
    """The lamps of tile (i, j): [(id, x, y, foot, arm angle or None)] in RD."""
    i, j = job
    f = PAAL / f"{i}_{j}.json"
    posts = [p for p in json.loads(f.read_text())
             if p["properties"].get("plus_type") == "lichtmast" and p["geometry"]["type"] == "Point"] if f.exists() else []
    if not posts:
        return []
    roads = [shape(ft["geometry"]) for ft in features("wegdeel", i, j, near=1)
             if ft["properties"].get("functie") in THROUGH]
    road_tree = STRtree(roads) if roads else None
    decks = [(shape(ft["geometry"]).buffer(0.5), int(ft["properties"].get("relatieve_hoogteligging") or 0))
             for ft in features("overbruggingsdeel", i, j)]
    deck_tree = STRtree([g for g, _ in decks]) if decks else None

    # the tile's AHN, with a margin (pixel rows from the north edge of the area)
    n = int(TILE / RES)
    nr, nc = NY * n, int((BBOX[2] - BBOX[0]) / RES)
    tr, tc = (J0 + NY - 1 - j) * n, (i - I0) * n
    r0, c0 = max(0, tr - MARGIN), max(0, tc - MARGIN)
    win = (r0, min(nr, tr + n + MARGIN), c0, min(nc, tc + n + MARGIN))
    dtm = _mosaic("dtm", win)
    dsm = _mosaic("dsm", win) if decks else None

    def pixels(a, x, y, r):
        row, col = int((BBOX[3] - y) / RES) - r0, int((x - BBOX[0]) / RES) - c0
        rs, cs = slice(max(0, row - r), row + r + 1), slice(max(0, col - r), col + r + 1)
        return a[rs, cs], rs, cs

    out = []
    for p in posts:
        x, y = p["geometry"]["coordinates"][:2]
        level = int(p["properties"].get("relatieve_hoogteligging") or 0)
        pt = Point(x, y)
        foot = None
        if deck_tree is not None:
            on = [decks[k][0] for k in deck_tree.query(pt, predicate="intersects") if decks[k][1] == level]
            if on:
                a, rs, cs = pixels(dsm, x, y, DECK_R)
                # the pixels' centres, and which of them lie on the deck (the decks are grown by 0.5 m)
                px = BBOX[0] + (c0 + np.arange(cs.start, cs.start + a.shape[1]) + 0.5) * RES
                py = BBOX[3] - (r0 + np.arange(rs.start, rs.start + a.shape[0]) + 0.5) * RES
                gx, gy = np.meshgrid(px, py)
                inside = np.zeros(a.shape, bool)
                for g in on:
                    inside |= shapely.contains_xy(g, gx, gy)
                vals = a[inside & np.isfinite(a)]
                if len(vals):
                    foot = float(vals.min())
        if foot is None:
            for r in (FOOT_R, 4, 12):  # widen where the DTM has a hole (under a tree, next to a building)
                vals = pixels(dtm, x, y, r)[0]
                vals = vals[np.isfinite(vals)]
                if len(vals):
                    foot = float(vals.max())
                    break
        if foot is None:
            continue
        arm = None
        if road_tree is not None:
            near = road_tree.query(pt, predicate="dwithin", distance=TALL_NEAR)
            if len(near):
                g = min((roads[k] for k in near), key=pt.distance)
                q = nearest_points(pt, g)[1]
                dx, dy = q.x - x, q.y - y
                arm = math.degrees(math.atan2(dx, -dy)) if math.hypot(dx, dy) > 0.3 else 0.0  # scene: z = -y
        out.append((p["properties"]["lokaal_id"], x, y, foot, arm))
    return out


def main():
    with ThreadPoolExecutor(8) as ex:
        n = sum(ex.map(fetch, TILES))
    if n:
        print(f"fetched {n} lamp posts")
    lamps, tall, seen = [], [], set()
    with ThreadPoolExecutor(6) as ex:
        for k, rows in enumerate(ex.map(tile, TILES)):
            for lid, x, y, foot, arm in rows:
                if lid in seen:  # a post on a tile edge is in both tiles' downloads
                    continue
                seen.add(lid)
                d = [round((x - OX) * 10), round(-(y - OY) * 10), round(foot * 10)]
                if arm is None:
                    lamps += d
                else:
                    tall += d + [round(arm) % 360]
            if k % 200 == 199:
                print(f"{k + 1}/{len(TILES)} tiles", flush=True)
    print(f"{len(lamps) // 3} lamp posts, {len(tall) // 4} tall masts")
    OUT_DATA.mkdir(parents=True, exist_ok=True)
    path = OUT_DATA / "lamps.json"
    path.write_text(json.dumps({"lamps": lamps, "tall": tall}, separators=(",", ":")))
    print(f"-> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
