"""The Dom tower's lit windows: the set-back faces of the tower model.

    python build_dom.py

The Dom is floodlit at night and the light is brightest deep in its window niches and in the open
lantern. A wall face of the model counts as set back when it lies INSET metres or more behind the main
wall of its side at its height (the back of a niche), or when much of a fan of rays out of it (a cone
around its normal) hits the tower again close by (the sides of a niche, the inside of the lantern).
The inside of the open lantern
(faces turned to the axis) is lit by a lamp hanging in it. Writes web/public/data/dom.json (scene
metres, cm): {"tris": [x, y, z, x, y, z, x, y, z, ...], "lantern": [x, y_bottom, y_top, z]}, each
triangle pushed LIFT out along its normal so it draws over the tile's own copy of the face.
Uses the same fit as build_tiles.py, so it matches the baked tower.
"""
import json
import sys

import numpy as np

import build_tiles as bt
from build_tiles import GROUND_BASE
from config import DOM_BAG_ID, OUT_DATA

DEPTH = 3.0      # m: rays that hit the tower again this close are blocked
LANTERN_Y = 78.0  # m: above this the open lantern: its inside is lit, and a lamp hangs in it
CONE = 85.0      # degrees around the normal that the rays fan out over
RAYS = 24
SET_BACK = 0.35  # share of blocked rays from which a face counts as set back
INSET = 0.4      # m behind the main wall of its side and height: a window niche
LIFT = 0.04      # m out along the normal, to draw over the tile's own copy of the face
MIN_AREA = 0.02  # m²: slivers not worth drawing


def hits(o: np.ndarray, dirs: np.ndarray, tris: np.ndarray, far: float) -> np.ndarray:
    """For each ray o + t d (0 < t < far): does it hit any of tris? (Möller–Trumbore, both sides.)"""
    a = tris[None, :, 0]
    e1, e2 = tris[None, :, 1] - a, tris[None, :, 2] - a
    d = dirs[:, None, :]
    p = np.cross(d, e2)
    det = (e1 * p).sum(-1)
    ok = np.abs(det) > 1e-9
    inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
    s = o - a
    u = (s * p).sum(-1) * inv
    q = np.cross(s, e1)
    v = (d * q).sum(-1) * inv
    t = (e2 * q).sum(-1) * inv
    return (ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-3) & (t < far)).any(axis=1)


def cone(nrm: np.ndarray, rng) -> np.ndarray:
    """RAYS directions spread over a cone of CONE degrees around the unit vector nrm."""
    h = np.array([0.0, 1.0, 0.0]) if abs(nrm[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
    t1 = np.cross(nrm, h); t1 /= np.linalg.norm(t1)
    t2 = np.cross(nrm, t1)
    k = np.arange(RAYS) + rng.random()
    cos_a = 1 - (k / RAYS) * (1 - np.cos(np.radians(CONE)))  # even over the cap's area
    sin_a = np.sqrt(1 - cos_a ** 2)
    ph = k * 2.39996
    return cos_a[:, None] * nrm + sin_a[:, None] * (np.cos(ph)[:, None] * t1 + np.sin(ph)[:, None] * t2)


def main():
    buildings = bt.load_buildings()
    b = next((b for v in buildings.values() for b in v if b["id"] == DOM_BAG_ID), None)
    if b is None:
        sys.exit("the Dom (BAG %s) is not in the 3DBAG data" % DOM_BAG_ID)
    rd = bt.fit_dom(b)
    tris = bt.to_scene(rd.reshape(-1, 3), -GROUND_BASE).reshape(-1, 3, 3)

    # the model winds outwards (positive volume), so its normals point out of the stone
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    area = np.linalg.norm(n, axis=1) / 2
    n = n / np.maximum(1e-12, 2 * area)[:, None]
    cen = tris.mean(axis=1)
    reach = np.linalg.norm(tris - cen[:, None, :], axis=2).max(axis=1)  # triangle "radius"

    # where each face's plane lies along its own normal, seen from the tower's axis; which of 16 sides it faces
    rel = (cen - np.array([cen[:, 0].mean(), 0, cen[:, 2].mean()])) * np.array([1, 0, 1])
    off = np.einsum("ij,ij->i", rel, n)
    side = np.round(np.degrees(np.arctan2(n[:, 2], n[:, 0])) / 22.5).astype(int) % 16

    rng = np.random.default_rng(1)
    walls = np.where((np.abs(n[:, 1]) < 0.5) & (area > MIN_AREA))[0]
    keep, why = [], {"inset": 0, "cone": 0, "lantern": 0}
    radial = rel / np.maximum(1e-9, np.linalg.norm(rel, axis=1))[:, None]
    for k in walls:
        # the inside of the open lantern: faces turned towards the axis
        if cen[k, 1] > LANTERN_Y and np.dot(n[k], radial[k]) < -0.2:
            keep.append(k); why["lantern"] += 1
            continue
        # a niche: well behind the main wall (75th percentile by area) of its side at its height
        if off[k] > 0:
            same = walls[(side[walls] == side[k]) & (np.abs(cen[walls, 1] - cen[k, 1]) < 3) & (off[walls] > 0)]
            if len(same) > 3:
                o, w = off[same], area[same]
                order = np.argsort(o)
                main = o[order][min(len(o) - 1, np.searchsorted(np.cumsum(w[order]) / w.sum(), 0.75))]
                if off[k] < main - INSET:
                    keep.append(k); why["inset"] += 1
                    continue
        # the sides of a niche: hemmed in by the tower
        near = np.linalg.norm(cen - cen[k], axis=1) < DEPTH + reach + reach[k]
        near[k] = False
        if near.any() and hits(cen[k] + n[k] * 0.02, cone(n[k], rng), tris[near], DEPTH).mean() >= SET_BACK:
            keep.append(k); why["cone"] += 1
    sel = tris[keep] + n[keep][:, None, :] * LIFT
    print(f"Dom: {len(tris)} triangles, {len(walls)} walls, {len(keep)} set back {why} "
          f"({area[keep].sum():.0f} of {area[walls].sum():.0f} m²)")

    OUT_DATA.mkdir(parents=True, exist_ok=True)
    path = OUT_DATA / "dom.json"
    # the lamp in the lantern: on the axis, over the height of its arches (the tallest stretch above
    # LANTERN_Y - 5 m with no vertex: only the pillars span it)
    ys = np.unique(np.round(tris[:, :, 1].reshape(-1), 2))
    ys = ys[ys > LANTERN_Y - 5]
    g = int(np.argmax(np.diff(ys)))
    axis = cen[:, [0, 2]].mean(axis=0)
    lantern = [round(float(axis[0]), 2), round(float(ys[g]), 2), round(float(ys[g + 1]), 2), round(float(axis[1]), 2)]
    print(f"lantern: x {lantern[0]}, y {lantern[1]}..{lantern[2]}, z {lantern[3]}")
    path.write_text(json.dumps({"tris": [round(float(x), 2) for x in sel.reshape(-1)], "lantern": lantern},
                               separators=(",", ":")))
    print(f"-> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
