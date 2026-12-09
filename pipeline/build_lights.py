"""December lights along the Oudegracht and the Nieuwegracht.

    python build_lights.py

Reads the canals' water surfaces from the BGT (data/raw/bgt/waterdeel, fetched by fetch_bgt.py) and writes
web/public/data/lights.json (scene metres, 0.1 m):
  bulbs:     [x, z, nx, nz, ...]   a bulb every BULB_STEP m along both quays; (nx, nz) points away from the
                                   water, so the client can put it on the quay at street level
  garlands:  [x1, z1, x2, z2, ...] strings of lights across the canal, from quay to quay
Heights are left to the client (its height grid knows the street level next to the water).
"""
import json
import math

from shapely.geometry import LineString, Point, shape
from shapely.geometry.polygon import orient

from config import OUT_DATA, OX, OY, ROOT

BGT = ROOT / "data" / "raw" / "bgt" / "waterdeel"
BULB_STEP = 4.0       # m between bulbs along a quay
GARLAND_STEP = 25.0   # m between garlands along a quay
GARLAND_MIN, GARLAND_MAX = 3.0, 32.0  # m: a crossing outside this range is not across the canal
ZIGZAG = 5.0          # m: garlands lean alternately up and down the canal

# BGT waterdeel lokaal_id of each canal's pieces, north to south (split at bridges)
CANALS = {
    "Oudegracht": [
        "W0636.1d352484871249f6b72cb89f734f612d", "W0636.ebc0eaa8fe8041d880950d3bba6a27d6",
        "W0636.040dd82731ac432bb3605329bb0f39a7", "W0636.8abc85ba262c4934907b5024bf00a233",
        "G0344.86f189b1ed7a4594b18eda6102aacc72", "W0636.98a5183b2f714d1ea7c884edf03b7b90",
        "G0344.5737f26f3c80420fa54d4bf273d5ee21", "W0636.ea4c43a302654c11ae43427cdddfbfe0",
        "W0636.95cd1961aaea4d81bb38e70396f57e61",
    ],
    "Nieuwegracht": [  # with the Kromme Nieuwegracht at Pausdam
        "W0636.ff298e063c6d432abcc13c5a2361aadc", "W0636.a4e9b9a61b4641ae8220e4fccae3c1b2",
        "W0636.c052e9ec27744eb1bfd24c48528a2803", "W0636.a9faac7749274f258f020b415dc5bba7",
        "W0636.0b98ef774abe4f21882a714822abc07f", "W0636.84610941267946a89304275c5f23657c",
        "W0636.a99983270e0d4c5baefaffd8f173418f", "W0636.c259b90f098e49089c0439c5245be7ef",
        "W0636.73e842f5c5b740058ec0386015347808",
    ],
}


def load():
    want = {lid for ids in CANALS.values() for lid in ids}
    found = {}
    for f in sorted(BGT.glob("*.json")):
        for ft in json.loads(f.read_text()):
            lid = ft["properties"].get("lokaal_id")
            if lid in want and lid not in found:
                found[lid] = shape(ft["geometry"])
    missing = want - found.keys()
    if missing:
        print(f"warning: {len(missing)} canal pieces not in the BGT data (a newer BGT?): {sorted(missing)}")
    return found


def scene(x, y):
    return round(x - OX, 1), round(-(y - OY), 1)


def main():
    pieces = load()
    bulbs, garlands, mids = [], [], []
    for name, ids in CANALS.items():
        nb, ng = len(bulbs), len(garlands)
        for lid in ids:
            g = pieces.get(lid)
            if g is None:
                continue
            for poly in [g] if g.geom_type == "Polygon" else list(g.geoms):
                ring = LineString(orient(poly, 1.0).exterior.coords)  # counter-clockwise: water on the left
                L = ring.length
                k = 0
                for i in range(int(L // BULB_STEP)):
                    d = i * BULB_STEP
                    a, b = ring.interpolate(d), ring.interpolate(min(L, d + 0.5))
                    tx, ty = b.x - a.x, b.y - a.y
                    n = math.hypot(tx, ty) or 1.0
                    nx, ny = ty / n, -tx / n  # right of the direction of travel: away from the water
                    sx, sz = scene(a.x, a.y)
                    bulbs += [sx, sz, round(nx, 2), round(-ny, 2)]
                    if d < k * GARLAND_STEP:
                        continue
                    k += 1
                    # across the water: the first crossing of the ring straight over from here
                    lean = ZIGZAG if k % 2 else -ZIGZAG
                    far = Point(a.x - nx * GARLAND_MAX + tx / n * lean, a.y - ny * GARLAND_MAX + ty / n * lean)
                    hit = LineString([(a.x - nx * 0.5, a.y - ny * 0.5), (far.x, far.y)]).intersection(ring)
                    pts = [p for p in getattr(hit, "geoms", [hit]) if not p.is_empty and p.geom_type == "Point"]
                    if not pts:
                        continue
                    q = min(pts, key=lambda p: p.distance(a))
                    span = q.distance(a)
                    mid = ((a.x + q.x) / 2, (a.y + q.y) / 2)
                    # the quay across makes the same garland from its side: keep one
                    if not GARLAND_MIN <= span <= GARLAND_MAX or any(math.dist(mid, m) < GARLAND_STEP * 0.6 for m in mids):
                        continue
                    mids.append(mid)
                    garlands += [*scene(a.x, a.y), *scene(q.x, q.y)]
        print(f"{name}: {(len(bulbs) - nb) // 4} bulbs, {(len(garlands) - ng) // 4} garlands")
    OUT_DATA.mkdir(parents=True, exist_ok=True)
    path = OUT_DATA / "lights.json"
    path.write_text(json.dumps({"bulbs": bulbs, "garlands": garlands}, separators=(",", ":")))
    print(f"-> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
