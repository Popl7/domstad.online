"""Extract transit routes + shapes that touch the scene from the national GTFS.

Output web/public/data/transit.json:
  shapes: [[x0, z0, x1, z1, ...], ...]        scene coords, 0.1 m
  routes: {route_id: {n, t, a, c, dirs: {"0": [[shape_idx, ...], headsign], "1": [...]}}}
  rail:   [shape_idx, ...]                      train shapes (for snapping NS trains)
"""
import csv
import io
import json
import zipfile
from collections import Counter, defaultdict

import numpy as np
import requests
from pyproj import Transformer

from config import BBOX, GTFS_STATIC, OUT_DATA, OX, OY, RAW

ZIP = RAW / "gtfs" / "gtfs-nl.zip"
MARGIN = 400.0  # keep shape points this far outside the bbox so vehicles enter smoothly
to_rd = Transformer.from_crs(4326, 28992, always_xy=True)


def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


def main():
    if not ZIP.exists():
        ZIP.parent.mkdir(parents=True, exist_ok=True)
        with requests.get(GTFS_STATIC, stream=True, timeout=600) as r:
            r.raise_for_status()
            with open(ZIP, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
    z = zipfile.ZipFile(ZIP)

    # coarse lat/lon box for a cheap pre-filter of shape points
    xmin, ymin, xmax, ymax = BBOX
    from_rd = Transformer.from_crs(28992, 4326, always_xy=True)
    lons, lats = from_rd.transform([xmin - MARGIN, xmax + MARGIN], [ymin - MARGIN, ymax + MARGIN])
    lon0, lon1, lat0, lat1 = min(lons), max(lons), min(lats), max(lats)

    print("scanning shapes.txt ...")
    pts = defaultdict(list)
    touching = set()
    for r in rows(z, "shapes.txt"):
        sid = r["shape_id"]
        lat, lon = float(r["shape_pt_lat"]), float(r["shape_pt_lon"])
        pts[sid].append((int(r["shape_pt_sequence"]), lon, lat))
        if lat0 <= lat <= lat1 and lon0 <= lon <= lon1:
            touching.add(sid)
    pts = {k: v for k, v in pts.items() if k in touching}
    print(f"{len(pts)} shapes touch the scene")

    routes = {r["route_id"]: r for r in rows(z, "routes.txt")}

    print("scanning trips.txt ...")
    use = Counter()
    headsign = {}
    for t in rows(z, "trips.txt"):
        sid = t["shape_id"]
        if sid not in pts:
            continue
        key = (t["route_id"], t["direction_id"] or "0")
        use[(key, sid)] += 1
        headsign.setdefault((key, sid), t["trip_headsign"])

    # every shape variant per route direction, most used first; trains keep only the
    # most used one (NS positions are snapped to any rail shape anyway)
    variants = defaultdict(list)
    for ((rid, d), sid), n in use.most_common():
        variants[(rid, d)].append(sid)
    for key in variants:
        if routes[key[0]]["route_type"] == "2":
            variants[key] = variants[key][:1]

    # clip + convert, de-duplicating shapes that are identical inside the scene
    shape_idx, shapes, by_content = {}, [], {}
    for sid in sorted({s for v in variants.values() for s in v}):
        flat = clip_shape(pts[sid], xmin, ymin, xmax, ymax)
        if flat is None:
            continue
        key = tuple(flat)
        if key not in by_content:
            by_content[key] = len(shapes)
            shapes.append(flat)
        shape_idx[sid] = by_content[key]

    out_routes = {}
    for (rid, d), sids in variants.items():
        idxs = list(dict.fromkeys(shape_idx[s] for s in sids if s in shape_idx))
        if not idxs:
            continue
        r = routes[rid]
        e = out_routes.setdefault(rid, {
            "n": r["route_short_name"], "t": int(r["route_type"]), "a": r["agency_id"],
            "c": r["route_color"] or None, "dirs": {},
        })
        main = next(s for s in sids if s in shape_idx)
        e["dirs"][d] = [idxs, headsign[((rid, d), main)]]

    rail = sorted({i for r in out_routes.values() if r["t"] == 2 for d in r["dirs"].values() for i in d[0]})

    OUT_DATA.mkdir(parents=True, exist_ok=True)
    out = OUT_DATA / "transit.json"
    out.write_text(json.dumps({"shapes": shapes, "routes": out_routes, "rail": rail, "geo": geo_fit()},
                              separators=(",", ":")))
    types = Counter(r["t"] for r in out_routes.values())
    print(f"{len(out_routes)} routes {dict(types)}, {len(shapes)} shapes, "
          f"{len(rail)} rail shapes -> {out.stat().st_size // 1024} KB")


def clip_shape(p, xmin, ymin, xmax, ymax, span=False):
    """Longest contiguous run of the shape inside the scene box (+ margin), as flat scene x,z.
    span=True: from the first to the last point inside instead, keeping excursions outside
    the box (loop lines that leave the scene and come back)."""
    p = sorted(p)
    x, y = to_rd.transform([q[1] for q in p], [q[2] for q in p])
    x, y = np.asarray(x), np.asarray(y)
    inside = (x > xmin - MARGIN) & (x < xmax + MARGIN) & (y > ymin - MARGIN) & (y < ymax + MARGIN)
    if inside.sum() < 2:
        return None
    runs, start = [], None
    for k, v in enumerate(inside):
        if v and start is None:
            start = k
        if not v and start is not None:
            runs.append((start, k))
            start = None
    if start is not None:
        runs.append((start, len(inside)))
    a, b = (runs[0][0], runs[-1][1]) if span else max(runs, key=lambda r: r[1] - r[0])
    a, b = max(a - 1, 0), min(b + 1, len(x))
    return np.column_stack([x[a:b] - OX, -(y[a:b] - OY)]).round(1).reshape(-1).tolist()


def geo_fit():
    """Quadratic fit lat/lon -> scene x,z around the origin, so the browser needs no proj4.
    x = c . [1, u, v, u*u, u*v, v*v] with u = lon - lon0, v = lat - lat0 (degrees)."""
    from_rd = Transformer.from_crs(28992, 4326, always_xy=True)
    lon0, lat0 = from_rd.transform(OX, OY)
    xmin, ymin, xmax, ymax = BBOX
    gx, gy = np.meshgrid(np.linspace(xmin - 1500, xmax + 1500, 40), np.linspace(ymin - 1500, ymax + 1500, 40))
    gx, gy = gx.ravel(), gy.ravel()
    lon, lat = from_rd.transform(gx, gy)
    u, v = np.asarray(lon) - lon0, np.asarray(lat) - lat0
    A = np.column_stack([np.ones_like(u), u, v, u * u, u * v, v * v])
    cx, *_ = np.linalg.lstsq(A, gx - OX, rcond=None)
    cz, *_ = np.linalg.lstsq(A, -(gy - OY), rcond=None)
    err = max(np.abs(A @ cx - (gx - OX)).max(), np.abs(A @ cz + (gy - OY)).max())
    print(f"geo fit max error {err:.3f} m")
    # lon/lat box of the scene + MARGIN (the Worker's BBOX var must match this)
    bx, by = np.meshgrid([xmin - MARGIN, xmax + MARGIN], [ymin - MARGIN, ymax + MARGIN])
    blon, blat = from_rd.transform(bx.ravel(), by.ravel())
    bbox = [round(min(blon), 4), round(min(blat), 4), round(max(blon), 4), round(max(blat), 4)]
    print(f"worker BBOX = {','.join(map(str, bbox))}")
    return {"lon0": lon0, "lat0": lat0, "x": cx.tolist(), "z": cz.tolist(), "bbox": bbox}


if __name__ == "__main__":
    main()
