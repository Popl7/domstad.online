"""Street lamps: the lamp posts of the BGT (collection paal, plus_type lichtmast) and the lamp masts of
Rijkswaterstaat along the motorways and canals.

    python build_lamps.py

Fetches the BGT collection paal per tile into data/raw/lamps/paal (as fetch_bgt.py does, tiles already there
are kept; not under data/raw/bgt, where terrain.py would take them for ground features) and the Rijkswaterstaat
lighting points of the area (Geografische Areaalregistratie, layer licht_punt, CC0) into
data/raw/lamps/rws.json (kept once there; delete it to fetch again), and writes web/public/data/lamps.json,
in whole decimetres of scene space:
  lamps: [x, z, y, ...]      a lamp post; y is the foot of the post
  tall:  [x, z, y, a, ...]   a tall mast next to a through road (a regional road or a motorway), its arm reaching
                             out over the road in direction a (degrees, scene: 0 is +z, 90 is +x)
  rws:   [x, z, y, a, h, k, ...]  a Rijkswaterstaat lamp mast, h high (the light point, dm), with k = 1 one arm
                             towards a, 2 two arms (towards a and opposite), 0 the lamp on top
The foot is the AHN ground at the post, or on a bridge or viaduct (a BGT bridge deck at the post's own level)
the AHN surface of the deck. Of the Rijkswaterstaat points only the lamp masts (type Lichtmast) are taken: the
other types are fittings on viaducts and in tunnels, floodlights, or old photogrammetric points (1999-2007). A
BGT lamp post within RWS_SAME of a Rijkswaterstaat mast is taken to be that mast and left out.

The municipality of Utrecht registers its lamp posts in detail; most of the neighbouring ones register few or
none, so outside the city's own streets there are gaps (Zeist, Houten, IJsselstein, Stichtse Vecht).
"""
import json
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
import shapely
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import Point, shape
from shapely.ops import nearest_points

from config import AX, AY, BBOX, I0, J0, NY, OUT_DATA, OX, OY, PDOK_BGT, RAW, TILE, TILES, tile_bbox
from terrain import RES, _mosaic

PAAL = RAW / "lamps" / "paal"
RWS = RAW / "lamps" / "rws.json"
RWS_WFS = "https://geo.rijkswaterstaat.nl/services/ogc/gdr/geografische_areaalregistratie/ows"
BGT = RAW / "bgt"
RD = "http://www.opengis.net/def/crs/EPSG/0/28992"
THROUGH = {"rijbaan regionale weg", "rijbaan autoweg", "rijbaan autosnelweg"}
TALL_NEAR = 6.0  # m from a through road's carriageway: a tall mast
RWS_ROAD = 30.0  # m: a Rijkswaterstaat mast's arm reaches towards the nearest carriageway this close
RWS_SAME = 4.0   # m: a BGT lamp post this close to a Rijkswaterstaat mast is that mast
RWS_H = 12.0     # m: the height of a Rijkswaterstaat mast that has none (the most common one)
RWS_KIND = {"Lichtmast-Enkele uitlegger": 1, "Lichtmast-Dubbele uitlegger": 2, "Lichtmast-Paaltop": 0,
            "Lichtmast-Ruitmast": 0}
RWS_LEVEL = {"MaaiveldMin1": -1, "Maaiveld": 0, "MaaiveldPlus1": 1, "MaaiveldPlus2": 2}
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


def fetch_rws():
    """The Rijkswaterstaat lamp masts of the area: [{x, y, level, h, kind}] in RD."""
    if not RWS.exists():
        params = {"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": "licht_punt",
                  "OUTPUTFORMAT": "application/json", "SRSNAME": "EPSG:28992", "COUNT": 100000,
                  "BBOX": ",".join(str(v) for v in BBOX) + ",urn:ogc:def:crs:EPSG::28992"}
        r = session.get(RWS_WFS, params=params, timeout=300)
        r.raise_for_status()
        d = r.json()
        if d.get("numberMatched") not in (None, len(d["features"])):
            raise RuntimeError(f"Rijkswaterstaat: {len(d['features'])} of {d['numberMatched']} points returned")
        masts = []
        for f in d["features"]:
            p, g = f["properties"], f.get("geometry")
            if p.get("type") != "Lichtmast" or not g or g["type"] != "Point":
                continue
            h = p.get("lichtpunthoogte")
            masts.append({"x": g["coordinates"][0], "y": g["coordinates"][1],
                          "level": RWS_LEVEL.get(p.get("niveau"), 0),
                          "h": h if isinstance(h, (int, float)) and 3 <= h <= 40 else None,
                          "kind": RWS_KIND.get(p.get("type_2"), 1)})
        RWS.parent.mkdir(parents=True, exist_ok=True)
        RWS.write_text(json.dumps(masts))
        print(f"fetched {len(masts)} Rijkswaterstaat lamp masts")
    return json.loads(RWS.read_text())


def features(coll, i, j, near=0):
    out = []
    for di in range(-near, near + 1):
        for dj in range(-near, near + 1):
            f = BGT / coll / f"{i + di}_{j + dj}.json"
            if f.exists():
                out += json.loads(f.read_text())
    return out


def tile(job):
    """The lamps of tile (i, j): [(id, x, y, foot, arm angle or None, Rijkswaterstaat mast or None)] in RD.
    masts: the Rijkswaterstaat masts that stand on this tile."""
    i, j, masts = job
    f = PAAL / f"{i}_{j}.json"
    posts = [(p["properties"]["lokaal_id"], *p["geometry"]["coordinates"][:2],
              int(p["properties"].get("relatieve_hoogteligging") or 0), None)
             for p in (json.loads(f.read_text()) if f.exists() else [])
             if p["properties"].get("plus_type") == "lichtmast" and p["geometry"]["type"] == "Point"]
    posts += [(f"rws{k}", m["x"], m["y"], m["level"], m) for k, m in masts]
    if not posts:
        return []
    ways = [(shape(ft["geometry"]), ft["properties"].get("functie") or "") for ft in features("wegdeel", i, j, near=1)]
    roads = [g for g, fn in ways if fn in THROUGH]
    road_tree = STRtree(roads) if roads else None
    lanes = [g for g, fn in ways if fn.startswith("rijbaan")] if masts else []
    lane_tree = STRtree(lanes) if lanes else None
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

    def towards(pt, x, y, tree, geoms, reach):
        """Scene direction (degrees) from (x, y) to the nearest of geoms within reach, or None."""
        if tree is None:
            return None
        near = tree.query(pt, predicate="dwithin", distance=reach)
        if not len(near):
            return None
        q = nearest_points(pt, min((geoms[k] for k in near), key=pt.distance))[1]
        dx, dy = q.x - x, q.y - y
        return math.degrees(math.atan2(dx, -dy)) if math.hypot(dx, dy) > 0.3 else 0.0  # scene: z = -y

    out = []
    for pid, x, y, level, mast in posts:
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
        if mast is None:
            arm = towards(pt, x, y, road_tree, roads, TALL_NEAR)
        else:
            arm = towards(pt, x, y, lane_tree, lanes, RWS_ROAD) or 0.0
        out.append((pid, x, y, foot, arm, mast))
    return out


def main():
    with ThreadPoolExecutor(8) as ex:
        n = sum(ex.map(fetch, TILES))
    if n:
        print(f"fetched {n} lamp posts")
    rws = fetch_rws()
    # each Rijkswaterstaat mast goes with the tile it stands on; the BGT posts that are one of them drop out
    by_tile = {}
    for k, m in enumerate(rws):
        if BBOX[0] <= m["x"] < BBOX[2] and BBOX[1] <= m["y"] < BBOX[3]:
            by_tile.setdefault((int((m["x"] - AX) // TILE), int((m["y"] - AY) // TILE)), []).append((k, m))
    rws_tree = cKDTree([(m["x"], m["y"]) for m in rws]) if rws else None
    lamps, tall, high, seen, same = [], [], [], set(), 0
    with ThreadPoolExecutor(6) as ex:
        for k, rows in enumerate(ex.map(tile, [(i, j, by_tile.get((i, j), [])) for i, j in TILES])):
            for lid, x, y, foot, arm, mast in rows:
                if lid in seen:  # a post on a tile edge is in both tiles' downloads
                    continue
                seen.add(lid)
                d = [round((x - OX) * 10), round(-(y - OY) * 10), round(foot * 10)]
                if mast is not None:
                    high += d + [round(arm) % 360, round((mast["h"] or RWS_H) * 10), mast["kind"]]
                elif rws_tree is not None and rws_tree.query((x, y))[0] < RWS_SAME:
                    same += 1
                elif arm is None:
                    lamps += d
                else:
                    tall += d + [round(arm) % 360]
            if k % 200 == 199:
                print(f"{k + 1}/{len(TILES)} tiles", flush=True)
    print(f"{len(lamps) // 3} lamp posts, {len(tall) // 4} tall masts, {len(high) // 6} Rijkswaterstaat masts "
          f"({same} BGT posts left out as one of them)")
    OUT_DATA.mkdir(parents=True, exist_ok=True)
    path = OUT_DATA / "lamps.json"
    path.write_text(json.dumps({"lamps": lamps, "tall": tall, "rws": high}, separators=(",", ":")))
    print(f"-> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
