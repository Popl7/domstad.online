"""Parked cars in the BGT parking spaces (wegdeel functie 'parkeervlak'): placement and meshes.

Placement is invented (the BGT only says where parking is): stalls are laid along the parking area's long axis,
parallel in a narrow strip, side by side in a wider one, in rows with aisles in a car park; a share is left empty.
Everything is seeded by the BGT lokaal_id, so a rebuild puts the same cars in the same places. A stall with a tree or
a lamp post in it (lamps.json, from build_lamps.py) stays empty.
"""
import json
import zlib

import numpy as np
import shapely
from shapely import affinity
from shapely.prepared import prep
from shapely.geometry import LineString, Polygon, box, shape

OCCUPANCY = 0.8      # share of stalls with a car
PARALLEL_MAX = 4.6   # m: a strip narrower than this parks lengthwise (from 1 m less: either way)
ROWS_MAX = 7.0       # m: up to this, one row side by side; wider is a car park with aisles
PARALLEL_STEP = 6.0  # m per car parked lengthwise (with room to get in and out)
STALL_W = 2.5        # m per car side by side
STALL_L = 5.0        # m: depth of a side-by-side stall
AISLE = 6.0          # m between two double rows in a car park
SLACK = 0.15         # m: a car may stick out of its parking area this much

# (name, weight, length, width, height, body height, cabin start/end as a share of the length from the back)
TYPES = [
    ("small",   0.18, 3.70, 1.66, 1.48, 0.78, 0.18, 0.78),
    ("compact", 0.32, 4.20, 1.78, 1.47, 0.80, 0.20, 0.72),
    ("sedan",   0.14, 4.75, 1.82, 1.45, 0.80, 0.24, 0.70),
    ("estate",  0.14, 4.70, 1.82, 1.50, 0.82, 0.08, 0.70),
    ("suv",     0.16, 4.55, 1.86, 1.68, 0.95, 0.10, 0.72),
    ("van",     0.06, 5.10, 2.00, 1.98, 1.00, 0.04, 0.80),
]
# Dutch car colours, roughly as registered (RDW): grey, black, white and blue lead
COLOURS = [
    ((0x8a, 0x8d, 0x91), 0.24),   # grey
    ((0x1c, 0x1d, 0x20), 0.20),   # black
    ((0xe8, 0xe8, 0xe4), 0.17),   # white
    ((0x2a, 0x45, 0x7a), 0.12),   # blue
    ((0xb8, 0xbb, 0xbe), 0.10),   # silver
    ((0x9e, 0x1f, 0x22), 0.07),   # red
    ((0x5a, 0x45, 0x35), 0.03),   # brown
    ((0x2f, 0x4f, 0x37), 0.03),   # green
    ((0xc9, 0xa2, 0x3a), 0.02),   # yellow / orange
    ((0x6e, 0x2a, 0x45), 0.02),   # bordeaux
]
_TW = np.array([t[1] for t in TYPES]) / sum(t[1] for t in TYPES)
_CW = np.array([c[1] for c in COLOURS]) / sum(c[1] for c in COLOURS)


def _stalls(poly: Polygon):
    """Candidate stalls in one parking area: [(cx, cy, angle of the car's length)] in RD."""
    if poly.area < 8:
        return []
    mrr = poly.minimum_rotated_rectangle
    c = np.asarray(mrr.exterior.coords)[:4]
    e = np.diff(np.vstack([c, c[:1]]), axis=0)
    k = int(np.argmax(np.hypot(e[:, 0], e[:, 1])))
    ang = float(np.arctan2(e[k, 1], e[k, 0]))
    w_est = width(poly)
    origin = (poly.centroid.x, poly.centroid.y)
    local = affinity.rotate(poly, -ang, origin=origin, use_radians=True)
    fit = prep(poly.buffer(SLACK))
    if w_est < ROWS_MAX:
        # a strip, perhaps curved: one row of cars along its centre line, lengthwise in a narrow one, side by side
        # in a wider one (whichever fits more where the width is in between)
        line = _centre_line(local)
        if line is None:
            return []
        pts = np.asarray(affinity.rotate(line, ang, origin=origin, use_radians=True).coords)
        s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pts, axis=0).T))])
        best = []
        for along in ([True] if w_est < PARALLEL_MAX - 1 else [False] if w_est >= PARALLEL_MAX else [True, False]):
            step, (fl, fw) = (PARALLEL_STEP, (PARALLEL_STEP - 0.8, 1.8)) if along else (STALL_W, (1.8, STALL_L - 0.4))
            n = int(s[-1] // step)
            # the row centred, or against either end (an end cut off at an angle leaves no room at that end)
            for first in {(s[-1] - n * step) / 2 + step / 2, step / 2 + 0.1, s[-1] - n * step + step / 2 - 0.1}:
                out = _along(pts, s, first + step * np.arange(n), along, fl, fw, fit)
                if len(out) > len(best):
                    best = out
        return best
    # a car park: double rows of stalls side by side, an aisle between them
    x0, y0, x1, y1 = local.bounds
    lfit = prep(local.buffer(SLACK))
    rows, y = [], y0 + STALL_L / 2
    while y < y1:
        rows += [y, y + STALL_L]
        y += 2 * STALL_L + AISLE
    out = []
    for ry in rows:
        n = int((x1 - x0) // STALL_W)
        start = x0 + ((x1 - x0) - n * STALL_W) / 2 + STALL_W / 2
        for cx in start + STALL_W * np.arange(n):
            if lfit.contains(box(cx - 0.9, ry - (STALL_L - 0.4) / 2, cx + 0.9, ry + (STALL_L - 0.4) / 2)):
                out.append((cx, ry))
    if not out:
        return []
    pts = np.array(out) - origin
    ca, sa = np.cos(ang), np.sin(ang)
    rd = pts @ np.array([[ca, sa], [-sa, ca]]) + origin
    return [(float(x), float(y), ang + np.pi / 2) for x, y in rd]


def width(poly: Polygon) -> float:
    """Width of the rectangle with this area and perimeter: about the width of a strip, even a curved one."""
    h = poly.length / 2
    return float((h - np.sqrt(max(h * h - 4 * poly.area, 0.0))) / 2)


def _along(pts, s, ds, along, fl, fw, fit):
    """Cars at distances ds along the line pts (cumulative lengths s) whose footprint fits."""
    out = []
    for d in ds:
        x, y = np.interp(d, s, pts[:, 0]), np.interp(d, s, pts[:, 1])
        a0, a1 = max(d - 1.5, 0), min(d + 1.5, s[-1])
        tx = np.interp(a1, s, pts[:, 0]) - np.interp(a0, s, pts[:, 0])
        ty = np.interp(a1, s, pts[:, 1]) - np.interp(a0, s, pts[:, 1])
        t = float(np.arctan2(ty, tx))
        car = t if along else t + np.pi / 2
        fp = affinity.rotate(box(x - fl / 2, y - fw / 2, x + fl / 2, y + fw / 2), t, origin=(x, y), use_radians=True)
        if fit.contains(fp):
            out.append((float(x), float(y), car))
    return out


def _centre_line(local: Polygon, step: float = 0.5):
    """The centre line of a long strip whose length runs along x: the middle of each cross-section."""
    x0, y0, x1, y1 = local.bounds
    xs = np.arange(x0 + step / 2, x1, step)
    if len(xs) < 2:
        return None
    cuts = shapely.intersection(local, shapely.linestrings([[[x, y0 - 1], [x, y1 + 1]] for x in xs]))
    mid = []
    for x, cut in zip(xs, cuts):
        parts = [g for g in getattr(cut, "geoms", [cut]) if g.geom_type == "LineString" and not g.is_empty]
        if parts:
            ys = np.asarray(max(parts, key=lambda g: g.length).coords)[:, 1]
            mid.append((x, (ys.min() + ys.max()) / 2))
    if len(mid) < 2:
        return None
    # the cross-sections stop half a step short of either end
    m = np.array(mid)
    m[0, 0] -= step / 2
    m[-1, 0] += step / 2
    return LineString(m).simplify(0.2)


TREE_CLEAR = 0.6     # m: a tree's trunk stays this far outside a car
POST_CLEAR = 0.3     # m: ... and a lamp post


def _blocked(x, y, ang, L, W, pts, clear):
    """Is one of pts (n x 2, RD) within `clear` of the footprint of a car L x W at x, y turned by ang?"""
    if not len(pts):
        return False
    d = pts - (x, y)
    near = np.abs(d).max(axis=1) < L / 2 + clear
    if not near.any():
        return False
    d = d[near]
    ca, sa = np.cos(ang), np.sin(ang)
    u, v = d[:, 0] * ca + d[:, 1] * sa, -d[:, 0] * sa + d[:, 1] * ca
    return bool(((np.abs(u) < L / 2 + clear) & (np.abs(v) < W / 2 + clear)).any())


def park(features, bbox, trees=(), posts=()):
    """Cars in the parking areas of one tile. features: BGT wegdeel GeoJSON features; bbox: the tile (RD);
    trees, posts: (x, y) in RD of the trees and lamp posts nearby: a stall with one in the way stays empty.
    A car belongs to the tile its centre is in. Returns [dict(x, y, ang, type, rgb, shade)]."""
    x0, y0, x1, y1 = bbox
    tree_xy = np.asarray(trees, dtype=float).reshape(-1, 2)
    post_xy = np.asarray(posts, dtype=float).reshape(-1, 2)
    cars = []
    for ft in features:
        p = ft["properties"]
        if p.get("functie") != "parkeervlak" or int(p.get("relatieve_hoogteligging") or 0) != 0:
            continue
        g = shape(ft["geometry"])
        rng = np.random.default_rng(zlib.crc32((p.get("lokaal_id") or g.wkt[:64]).encode()))
        for poly in getattr(g, "geoms", [g]):
            for x, y, a in _stalls(poly):
                keep = rng.random() < OCCUPANCY
                t = rng.choice(len(TYPES), p=_TW)
                col = rng.choice(len(COLOURS), p=_CW)
                flip = np.pi if rng.random() < 0.5 else 0.0
                jx, jy, ja = rng.normal(0, 0.08, 2).tolist() + [rng.normal(0, 0.03)]
                shade = int(rng.integers(96, 160))
                if not keep or not (x0 <= x < x1 and y0 <= y < y1):
                    continue
                x, y, a = x + jx, y + jy, a + flip + ja
                L, W = TYPES[t][2], TYPES[t][3]
                if _blocked(x, y, a, L, W, tree_xy, TREE_CLEAR) or _blocked(x, y, a, L, W, post_xy, POST_CLEAR):
                    continue
                cars.append({"x": x, "y": y, "ang": a, "type": int(t), "rgb": COLOURS[col][0], "shade": shade})
    return cars


def car_parts(car, sx, sz, ground):
    """[(part, verts (scene x, y, z), tris)] for one car: 'body' and 'roof' in its colour, 'glass' dark.
    sx, sz: scene x and z of its centre; ground: its height."""
    _, _, L, W, H, hb, c0, c1 = TYPES[car["type"]]
    # local frame: u along the car (front +), v across, y up; built at the origin, then turned and moved
    z = 0.22  # ground clearance
    u0, u1, v0 = -L / 2, L / 2, W / 2
    body = np.array([[u0, z, -v0], [u1, z, -v0], [u1, z, v0], [u0, z, v0],
                     [u0, hb, -v0], [u1, hb, -v0], [u1, hb, v0], [u0, hb, v0]])
    bt = np.array([[4, 5, 6], [4, 6, 7],                  # top
                   [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
                   [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]])
    a0, a1 = u0 + c0 * L, u0 + c1 * L               # cabin at the belt line
    ins, rake = 0.10, 0.18 * (H - hb)               # narrower and shorter at the roof
    t0, t1, vw = a0 + rake * 0.6, a1 - rake * 1.6, v0 - ins
    cab = np.array([[a0, hb, -v0 + 0.04], [a1, hb, -v0 + 0.04], [a1, hb, v0 - 0.04], [a0, hb, v0 - 0.04],
                    [t0, H, -vw], [t1, H, -vw], [t1, H, vw], [t0, H, vw]])
    ct = np.array([[0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]])
    roof = cab[4:].copy()
    rt = np.array([[0, 1, 2], [0, 2, 3]])
    # RD angle (counter-clockwise from east) to scene: x east, z south, so a turn by ang about +y is -ang
    a = car["ang"]
    ca, sa = np.cos(a), np.sin(a)

    def place(v):
        x = v[:, 0] * ca - v[:, 2] * sa
        y_rd = v[:, 0] * sa + v[:, 2] * ca
        return np.column_stack([sx + x, ground + v[:, 1], sz - y_rd])

    centre = place(np.array([[0.0, hb * 0.6, 0.0]]))[0]
    return [(name, place(v), _outward(place(v), f, centre))
            for name, v, f in (("body", body, bt), ("glass", cab, ct), ("roof", roof, rt))]


def _outward(v, f, c):
    """Wind every face away from the car's centre c (backface culling needs the winding)."""
    tri = v[f]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    flip = np.einsum("ij,ij->i", n, tri.mean(1) - c) < 0
    f = f.copy()
    f[flip] = f[flip][:, [0, 2, 1]]
    return f
