"""The parts of the Dom tower model, found from its geometry (scene metres, y up).

    set_back(tris)  -> the faces at the back of a window niche, the sides of a niche and the inside of the
                       open lantern (build_dom.py lights those at night, build_tiles.py colours them brown)
    parts(tris)     -> a part per triangle: "roof", "rail", "niche" or "stone"
    tip(x, y, z)    -> the ball and cross on the spire

Imports nothing from build_tiles.py, so both of them can use it.
"""
import numpy as np

DEPTH = 3.0      # m: rays that hit the tower again this close are blocked
LANTERN_Y = 78.0  # m: above this the open lantern: its inside is lit, and a lamp hangs in it
CONE = 85.0      # degrees around the normal that the rays fan out over
RAYS = 24
SET_BACK = 0.35  # share of blocked rays from which a face counts as set back
INSET = 0.4      # m behind the main wall of its side and height: a window niche
MIN_AREA = 0.02  # m²: slivers not worth drawing
GROUP_SHARE = 0.2  # a flat face is a window niche when this share of its area was found set back

# Heights above the foot of the model (m, at the real 112.32 m scale)
RAILS = ((40.2, 47.6),   # the first balcony, at a third of the height: parapet and pinnacles in front of the tall windows
         (70.4, 78.6),   # the second: parapet and pinnacles round the foot of the lantern
         (94.0, 104.2))  # the third: gables and pinnacles under the spire
WINDOW_FACE = 1.0        # m²: in the first balcony's band a niche face this big is a window (it goes on below
                         # the balcony), not a pinnacle: it stays brown
SPIRE_FROM = 98.0        # the spire: an eight-sided cone (faces rising 0.42 per unit) from 99.9 m up to its point,
SPIRE_SLOPE = (0.35, 0.48)  # so its faces are those that slope like that (the gables' tops rise 0.52)

# The ball and cross on the spire (m)
BALL_R = 0.55
CROSS_H = 3.0   # from the top of the ball
CROSS_ARM = 1.6
CROSS_W = 0.18
TIP_H = 2 * BALL_R + CROSS_H - 0.1  # how far the tip rises above the point of the spire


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


def geometry(tris: np.ndarray):
    """Normals, areas, centres and 'radius' of the triangles (n, 3, 3). The model winds outwards
    (positive volume), so its normals point out of the stone."""
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    area = np.linalg.norm(n, axis=1) / 2
    n = n / np.maximum(1e-12, 2 * area)[:, None]
    cen = tris.mean(axis=1)
    reach = np.linalg.norm(tris - cen[:, None, :], axis=2).max(axis=1)
    return n, area, cen, reach


def set_back(tris: np.ndarray, rng=None):
    """Indices of the wall faces that are set back (a window niche, the inside of the lantern), and how many of
    each kind: {"inset", "cone", "lantern"}."""
    rng = rng or np.random.default_rng(1)
    n, area, cen, reach = geometry(tris)
    # where each face's plane lies along its own normal, seen from the tower's axis; which of 16 sides it faces
    rel = (cen - np.array([cen[:, 0].mean(), 0, cen[:, 2].mean()])) * np.array([1, 0, 1])
    off = np.einsum("ij,ij->i", rel, n)
    side = np.round(np.degrees(np.arctan2(n[:, 2], n[:, 0])) / 22.5).astype(int) % 16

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
    return np.array(keep, dtype=int), why


def planar_groups(tris: np.ndarray) -> np.ndarray:
    """A group number per triangle: triangles that share an edge and lie in one plane belong together (a face
    of the tower that the model cut into long thin triangles, such as the back of a window niche)."""
    n, _, _, _ = geometry(tris)
    d = np.einsum("ij,ij->i", n, tris[:, 0])
    key = np.column_stack([np.round(n, 2), np.round(d / 0.05)])
    v = {}
    corner = [[v.setdefault(tuple(np.round(p, 3)), len(v)) for p in t] for t in tris]
    parent = list(range(len(tris)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    by_edge = {}
    for k, c in enumerate(corner):
        for e in ((c[0], c[1]), (c[1], c[2]), (c[2], c[0])):
            by_edge.setdefault((min(e), max(e)), []).append(k)
    for ks in by_edge.values():
        for k in ks[1:]:
            if np.all(key[k] == key[ks[0]]):
                parent[find(k)] = find(ks[0])
    return np.array([find(i) for i in range(len(tris))])


def parts(tris: np.ndarray, niche=None) -> np.ndarray:
    """A part per triangle (scene metres, y up): "roof" (the spire), "rail" (the three balconies), "niche" (set
    back: the windows below the lower balcony) or "stone" (the rest, the outside walls).
    `niche`: the result of set_back, if known."""
    n, area, _, _ = geometry(tris)
    h = tris[:, :, 1] - tris[:, :, 1].min()
    mid = h.mean(axis=1)
    out = np.full(len(tris), "stone", dtype=object)
    if niche is None:
        niche, _ = set_back(tris)
    flag = np.zeros(len(tris))
    flag[niche] = 1
    # a niche is whole faces: a group is brown when a good part of its area was found set back
    group = planar_groups(tris)
    inset = np.bincount(group, weights=flag * area, minlength=len(tris))
    total = np.bincount(group, weights=area, minlength=len(tris))
    out[(inset[group] >= GROUP_SHARE * total[group]) & (inset[group] > 0) & (mid < RAILS[1][0])] = "niche"
    window = (out == "niche") & (total[group] >= WINDOW_FACE)
    for k, (a, b) in enumerate(RAILS):  # a railing is no window, whatever the rays say about the gaps between its pinnacles
        out[(mid >= a) & (mid < b) & ~(window & (k == 0))] = "rail"
    out[(n[:, 1] > SPIRE_SLOPE[0]) & (n[:, 1] < SPIRE_SLOPE[1]) & (mid >= SPIRE_FROM)] = "roof"
    return out


# ---------------------------------------------------------------- the ball and cross
def _box(c, size):
    """An axis-aligned box centred on c, (8 vertices, 12 triangles winding outwards)."""
    sx, sy, sz = (np.asarray(size) / 2)
    v = np.array([[x, y, z] for z in (-sz, sz) for y in (-sy, sy) for x in (-sx, sx)]) + c
    f = np.array([[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4],
                  [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]])
    return v, f


def _ball(c, r):
    """An icosphere, once subdivided (42 vertices, 80 triangles), winding outwards."""
    t = (1 + 5 ** 0.5) / 2
    v = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t),
         (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6),
         (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10),
         (8, 6, 7), (9, 8, 1)]
    v = [np.array(p, dtype=float) / np.linalg.norm(p) for p in v]
    cache, nf = {}, []

    def mid(a, b):
        key = (min(a, b), max(a, b))
        if key not in cache:
            v.append((v[a] + v[b]) / np.linalg.norm(v[a] + v[b]))
            cache[key] = len(v) - 1
        return cache[key]
    for a, b, d in f:
        ab, bd, da = mid(a, b), mid(b, d), mid(d, a)
        nf += [(a, ab, da), (b, bd, ab), (d, da, bd), (ab, bd, da)]
    return np.array(v) * r + c, np.array(nf)


def tip(x: float, y: float, z: float, axis=(1.0, 0.0)):
    """The ball and the cross on the spire's point (x, y, z), z up, as ((vertices, triangles) of the gold ball,
    those of the dark cross); the cross's arm runs along `axis` (x, y). Triangles wind outwards."""
    ax = np.array([*axis, 0.0]) / np.hypot(*axis)
    ball = _ball(np.array([x, y, z + BALL_R - 0.1]), BALL_R)
    top = z + 2 * BALL_R - 0.1                      # the top of the ball
    post = _box(np.array([x, y, top + CROSS_H / 2 - 0.05]), (CROSS_W, CROSS_W, CROSS_H + 0.1))
    arm = _box(np.array([x, y, top + CROSS_H * 0.68]), (CROSS_ARM, CROSS_W, CROSS_W))
    # the arm is built along x: turn it (about the post) to lie along `axis`
    th = np.arctan2(ax[1], ax[0])
    rot = np.array([[np.cos(th), -np.sin(th), 0], [np.sin(th), np.cos(th), 0], [0, 0, 1]])
    c = np.array([x, y, 0.0])
    arm = ((arm[0] - c) @ rot.T + c, arm[1])
    post = ((post[0] - c) @ rot.T + c, post[1])
    # the post and arm as one set of triangles
    v = np.concatenate([post[0], arm[0]])
    f = np.concatenate([post[1], arm[1] + len(post[0])])
    return ball, (v, f)
