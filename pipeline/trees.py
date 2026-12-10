"""Trees: the municipal register (fetch_trees.py) sized from AHN, plus canopy the register misses.

Per tile, a 0.5 m window (the tile plus MARGIN) of AHN6 gives the canopy height model:
nDSM = DSM - ground, with buildings, decks and water taken out, anything taller than any tree
(cranes, masts) dropped and thin things (lamp posts, overhead wires) opened away.

  register trees  height: the canopy near the point (PICK m); crown: the canopy pixels for which
                  this tree is the nearest register tree, within CROWN_MAX, higher than 40% of
                  its height. AHN flies leaf-off, so crowns blend with a prior from genus and age.
                  Young trees (no canopy measured) use the prior alone.
  extra trees     peaks of the smoothed canopy at least EXTRA_MIN high, away from register
                  crowns: gardens, courtyards, trees of other owners. Species unknown.

Each tree becomes a few low-poly parts: a trunk and a crown whose shape follows the genus
(round, columnar, conifer, weeping).
"""
import re
import zlib
from collections import Counter, defaultdict

import numpy as np
import shapely
import tifffile
from scipy import ndimage

from config import CLS, GROUND_BASE, NX, NY, RAW, TILE, tile_bbox

RES = 0.5          # m per AHN6 pixel
MARGIN = 20.0      # m of neighbouring tiles around each tile, so crowns at the edge see their canopy
CANOPY = 2.5       # m: nDSM above this is canopy
TALLEST = 45.0     # m: nDSM above this is no tree (cranes, masts, buildings 3DBAG lacks); Utrecht's
                   # tallest register trees measure about 41 m
PICK = 2.0         # m: a register tree's height is the canopy's 95th percentile within this radius
CROWN_MAX = 8.0    # m: largest crown radius measured
EXTRA_MIN = 5.0    # m: lowest extra (unregistered) tree; lower canopy is mostly hedges and sheds
EXTRA_AREA = 6.0   # m2: smallest crown of an extra tree
EXTRA_GAP = 3.0    # m: an extra tree keeps this far from any register tree
FOOT_PAD = 1.0     # m: building footprints grow by this before masking (eaves, facade lean)
LOD1_MIN = 6.0     # m: lower trees are left out of the far tiles

CONIFERS = {"Pinus", "Picea", "Taxus", "Thuja", "Abies", "Cedrus", "Chamaecyparis", "Larix", "Pseudotsuga",
            "Metasequoia", "Taxodium", "Sequoiadendron", "Juniperus", "Cupressocyparis", "Tsuga", "Cryptomeria"}
DECIDUOUS_CONIFERS = {"Larix", "Metasequoia", "Taxodium"}  # bare in winter like broadleaves
SMALL = {"Prunus", "Malus", "Crataegus", "Sorbus", "Amelanchier", "Magnolia", "Pyrus", "Cornus", "Cercis",
         "Corylus", "Ilex", "Laburnum", "Rhus", "Syringa", "Mespilus", "Parrotia", "Koelreuteria", "Cotoneaster"}
LARGE = {"Platanus", "Populus", "Quercus", "Fagus", "Fraxinus", "Tilia", "Aesculus", "Ulmus", "Salix",
         "Liriodendron", "Pterocarya", "Juglans", "Castanea", "Sequoiadendron", "Metasequoia", "Taxodium"}
COLUMNAR = re.compile(r"fastigiat|italica|columnar|erect|pyramidal|monumentale", re.I)
WEEPING = re.compile(r"pendula|tristis|chrysocoma|youngii|sepulcralis", re.I)


# ---------------------------------------------------------------- canopy model
def _tile_raster(layer: str, i: int, j: int) -> np.ndarray:
    n = int(TILE / RES)
    fp = RAW / "ahn6" / layer / f"{i}_{j}.tif"
    if not (0 <= i < NX and 0 <= j < NY) or not fp.exists():
        return np.full((n, n), np.nan, np.float32)
    return tifffile.imread(fp).astype(np.float32)


def _window(layer: str, i: int, j: int) -> np.ndarray:
    n, m = int(TILE / RES), int(MARGIN / RES)
    big = np.block([[_tile_raster(layer, i + di, j + dj) for di in (-1, 0, 1)] for dj in (1, 0, -1)])
    return big[n - m:2 * n + m, n - m:2 * n + m]


class Canopy:
    """The canopy height model of one tile plus margin, in RD with row 0 at the north edge."""

    def __init__(self, i, j, terrain, footprints):
        x0, y0, x1, y1 = tile_bbox(i, j)
        self.bbox = (x0, y0, x1, y1)
        self.wx0, self.wy1 = x0 - MARGIN, y1 + MARGIN
        dsm, dtm = _window("dsm", i, j), _window("dtm", i, j)
        self.shape = dsm.shape
        rr, cc = np.indices(self.shape)
        self.px, self.py = self.wx0 + (cc + 0.5) * RES, self.wy1 - (rr + 0.5) * RES
        # where the DTM has no ground point, the terrain's filled ground (scene metres -> NAP)
        g = terrain.ground_at(np.column_stack([self.px.ravel(), self.py.ravel()])).reshape(self.shape)
        ground = np.where(np.isfinite(dtm), dtm, g + GROUND_BASE)
        h = np.nan_to_num(dsm - ground, nan=0.0)  # water and gaps: no canopy
        h[self._mask(footprints, terrain) | (h > TALLEST)] = 0.0
        h = ndimage.grey_opening(np.clip(h, 0, None), size=(3, 3))  # drops anything under ~1 m across
        self.h = h.astype(np.float32)

    def _mask(self, footprints, terrain) -> np.ndarray:
        m = np.zeros(self.shape, dtype=bool)
        box = shapely.box(self.wx0, self.wy1 - self.shape[0] * RES, self.wx0 + self.shape[1] * RES, self.wy1)
        for f in footprints:
            if not f.intersects(box):
                continue
            g = f.buffer(FOOT_PAD, quad_segs=2)
            r0, c0, r1, c1 = self._span(g.bounds)
            if r0 >= r1 or c0 >= c1:
                continue
            m[r0:r1, c0:c1] |= shapely.contains_xy(g, self.px[r0:r1, c0:c1], self.py[r0:r1, c0:c1])
        # bridges and viaducts: the DSM there is the deck, and what drives over it
        deck = terrain.mask0 | terrain.mask1
        xy = np.column_stack([self.px.ravel(), self.py.ravel()])
        m |= terrain._pixel(deck, xy).reshape(self.shape)
        return m

    def _span(self, bounds):
        minx, miny, maxx, maxy = bounds
        c0 = max(int((minx - self.wx0) / RES), 0)
        c1 = min(int((maxx - self.wx0) / RES) + 1, self.shape[1])
        r0 = max(int((self.wy1 - maxy) / RES), 0)
        r1 = min(int((self.wy1 - miny) / RES) + 1, self.shape[0])
        return r0, c0, r1, c1

    def rc(self, x, y):
        return (np.floor((self.wy1 - np.asarray(y)) / RES).astype(int),
                np.floor((np.asarray(x) - self.wx0) / RES).astype(int))

    def inside(self, x, y):
        r, c = self.rc(x, y)
        return (r >= 0) & (r < self.shape[0]) & (c >= 0) & (c < self.shape[1])


# ---------------------------------------------------------------- species
NOT_A_NAME = {"Alleen Wetenschappelijke naam bekend"}


def _species(sci: str) -> str:
    """The scientific name without its cultivar: "Acer campestre 'Elsrijk'" -> "Acer campestre"."""
    return re.split(r"\s*\(?'", sci)[0].strip()


def clean_names(register: list[dict]) -> None:
    """Tidy the register's names in place, for the tree panel.

    Dutch names lose the cultivar (" CV.", "'Rancho'"): the scientific name keeps it. A missing Dutch
    name (9,000 trees) becomes the one most often given to the same cultivar, else the same species.
    Remarks typed into the species field ("stobbe moet nog weg ...", "Onbekend") are dropped.
    """
    for r in register:
        sp = _species(r["sci"] or "")
        if not sp or not sp[0].isupper() or len(sp.split()) > 4 or sp.startswith("Onbekend"):
            r["sci"] = None
        nl = r["nl"] if r["nl"] not in NOT_A_NAME else None
        r["nl"] = (re.sub(r"\s*CV\.?$|\s*'[^']*'", "", nl).strip() or None) if nl else None
    by_sci, by_species = defaultdict(Counter), defaultdict(Counter)
    for r in register:
        if r["nl"] and r["sci"]:
            by_sci[r["sci"]][r["nl"]] += 1
            by_species[_species(r["sci"])][r["nl"]] += 1
    for r in register:
        if not r["nl"] and r["sci"]:
            names = by_sci.get(r["sci"]) or by_species.get(_species(r["sci"]))
            r["nl"] = names.most_common(1)[0][0] if names else None


def shape_of(genus: str | None, sci: str | None) -> str:
    cultivar = " ".join(re.findall(r"'([^']+)'", sci or ""))
    sci = sci or ""
    if WEEPING.search(cultivar) or "sepulcralis" in sci:
        return "weeping"
    if COLUMNAR.search(cultivar) or (genus == "Populus" and "Italica" in sci):
        return "columnar"
    if genus in CONIFERS:
        return "conifer"
    return "round"


def prior_height(genus: str | None, year: int | None, now: int = 2026) -> float:
    hmax = 9.0 if genus in SMALL else 25.0 if genus in LARGE else 17.0
    age = max(now - year, 1) if year else 30
    return float(hmax * (1 - np.exp(-(age + 3) / 22)))


def prior_radius(shape: str, h: float) -> float:
    return h * {"round": 0.3, "columnar": 0.12, "conifer": 0.22, "weeping": 0.4}[shape]


# ---------------------------------------------------------------- placing trees
def plant(i, j, terrain, footprints, register):
    """Trees of tile (i, j): [{"x", "y", "h", "r", "shape", "rec"}], rec = register record or None.
    register: the register records whose point lies in the tile's window."""
    cp = Canopy(i, j, terrain, footprints)
    x0, y0, x1, y1 = cp.bbox
    reg = [t for t in register if cp.inside(t["x"], t["y"])]
    canopy = cp.h > CANOPY

    # every canopy pixel's nearest register tree
    seeds = np.zeros(cp.shape, dtype=np.int32)
    if reg:
        r, c = cp.rc([t["x"] for t in reg], [t["y"] for t in reg])
        seeds[r, c] = np.arange(1, len(reg) + 1)
        dist, idx = ndimage.distance_transform_edt(seeds == 0, return_indices=True)
        owner = seeds[idx[0], idx[1]]
        dist *= RES
    else:
        owner, dist = seeds, np.full(cp.shape, np.inf)
    pick = int(round(PICK / RES))
    yy, xx = np.mgrid[-pick:pick + 1, -pick:pick + 1]
    disk = (xx ** 2 + yy ** 2) <= pick ** 2

    out, claimed = [], np.zeros(cp.shape, dtype=bool)
    in_tile = []
    for k, t in enumerate(reg, start=1):
        if not (x0 <= t["x"] < x1 and y0 <= t["y"] < y1):
            continue
        in_tile.append(k)
    # measure every window tree (neighbours claim their crowns too), keep those in this tile
    meas = {}
    labels_bbox = ndimage.find_objects(np.where(canopy & (dist <= CROWN_MAX), owner, 0))
    for k, t in enumerate(reg, start=1):
        r, c = cp.rc(t["x"], t["y"])
        r0, r1, c0, c1 = max(r - pick, 0), r + pick + 1, max(c - pick, 0), c + pick + 1
        win = cp.h[r0:r1, c0:c1]
        d = disk[r0 - (r - pick):r0 - (r - pick) + win.shape[0], c0 - (c - pick):c0 - (c - pick) + win.shape[1]]
        h = float(np.percentile(win[d], 95)) if d.any() else 0.0
        area = 0.0
        if h >= CANOPY and k - 1 < len(labels_bbox) and labels_bbox[k - 1] is not None:
            sl = labels_bbox[k - 1]
            mine = (owner[sl] == k) & canopy[sl] & (dist[sl] <= CROWN_MAX) & (cp.h[sl] > 0.4 * h)
            claimed[sl] |= mine
            area = mine.sum() * RES * RES
        meas[k] = (h, area)
    for k in in_tile:
        t = reg[k - 1]
        shp = shape_of(t["genus"], t["sci"])
        h, area = meas[k]
        if h < 2.0:  # young, or planted after the flight
            h = prior_height(t["genus"], t["year"])
            r = prior_radius(shp, h)
        else:
            r_meas = np.sqrt(area / np.pi) if area > 2 else 0.0
            r_prior = prior_radius(shp, h)
            r = 0.5 * (r_meas + r_prior) if r_meas else r_prior
        r = float(np.clip(r, 0.6, max(0.6 * h, 1.0)))
        out.append({"x": t["x"], "y": t["y"], "h": round(h, 1), "r": round(r, 2), "shape": shp, "rec": t})

    # canopy the register leaves unexplained
    free = canopy & ~claimed & (dist > EXTRA_GAP)
    sm = ndimage.gaussian_filter(cp.h, 2.0)
    peak = (sm == ndimage.maximum_filter(sm, size=11)) & free & (sm >= EXTRA_MIN)
    pr, pc = np.nonzero(peak)
    if len(pr):
        eseeds = np.zeros(cp.shape, dtype=np.int32)
        eseeds[pr, pc] = np.arange(1, len(pr) + 1)
        edist, eidx = ndimage.distance_transform_edt(eseeds == 0, return_indices=True)
        eown = eseeds[eidx[0], eidx[1]]
        region = free & (edist * RES <= CROWN_MAX)
        hpk = sm[pr, pc]
        lab = np.where(region & (cp.h > 0.4 * hpk[np.maximum(eown - 1, 0)]), eown, 0)
        areas = ndimage.sum_labels(np.ones(cp.shape), lab, index=np.arange(1, len(pr) + 1)) * RES * RES
        for n, (r, c) in enumerate(zip(pr, pc)):
            x, y = float(cp.px[r, c]), float(cp.py[r, c])
            if not (x0 <= x < x1 and y0 <= y < y1) or areas[n] < EXTRA_AREA:
                continue
            h = float(cp.h[r, c])
            rad = float(np.clip(0.5 * (np.sqrt(areas[n] / np.pi) + 0.3 * h), 1.0, 0.6 * h))
            out.append({"x": round(x, 2), "y": round(y, 2), "h": round(h, 1), "r": round(rad, 2),
                        "shape": "round", "rec": None})
    return out


# ---------------------------------------------------------------- geometry
def _icosahedron():
    p = (1 + 5 ** 0.5) / 2
    v = np.array([[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p],
                  [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]], float)
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    f = np.array([[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4],
                  [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8],
                  [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]])
    return v[:, [0, 2, 1]] * [1, 1, 1], f  # y up


def _octahedron():
    v = np.array([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], float)
    f = np.array([[2, 4, 0], [2, 1, 4], [2, 5, 1], [2, 0, 5], [3, 0, 4], [3, 4, 1], [3, 1, 5], [3, 5, 0]])
    return v, f


def _cone(n=6):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    v = np.vstack([np.column_stack([np.cos(a), np.zeros(n), np.sin(a)]), [[0, 1, 0], [0, 0, 0]]])
    f = [[k, n, (k + 1) % n] for k in range(n)] + [[k, (k + 1) % n, n + 1] for k in range(n)]
    return v, np.array(f)


def _prism(n=6):
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    ring = np.column_stack([np.cos(a), np.zeros(n), np.sin(a)])
    v = np.vstack([ring, ring + [0, 1, 0]])
    f = []
    for k in range(n):
        k2 = (k + 1) % n
        f += [[k, k + n, k2], [k2, k + n, k2 + n]]
    return v, np.array(f)


ICO, OCTA, CONE, PRISM = _icosahedron(), _octahedron(), _cone(), _prism()


def _orient(v, f):
    """Wind every face outward from the mesh's own centre (flat shading needs no normals,
    but backface culling needs the winding)."""
    c = v.mean(0)
    tri = v[f]
    n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    flip = np.einsum("ij,ij->i", n, tri.mean(1) - c) < 0
    f = f.copy()
    f[flip] = f[flip][:, [0, 2, 1]]
    return f


def tree_parts(t, ground: float, lod: str):
    """[(class, verts (scene x, y, z), tris)] for one tree; t["sx"], t["sz"] are scene x, z."""
    seed = zlib.crc32(f"{t['x']:.2f},{t['y']:.2f}".encode())
    rng = np.random.default_rng(seed)
    h, r, shp = t["h"], t["r"], t["shape"]
    yaw = rng.uniform(0, 2 * np.pi)
    cy, sy = np.cos(yaw), np.sin(yaw)
    rot = np.array([[cy, 0, -sy], [0, 1, 0], [sy, 0, cy]])
    base = np.array([t["sx"], ground, t["sz"]])
    conifer = shp == "conifer" and (t["rec"] or {}).get("genus") not in DECIDUOUS_CONIFERS
    crown_cls = CLS["conifer"] if conifer else CLS["crown"]
    parts = []
    if shp == "conifer":
        ch = h * 0.85
        bottom = h - ch
        sc = np.array([r, ch, r])
        v, f = (OCTA if lod == "lod1" else CONE)
        if lod == "lod1":
            v = v * [1, 0.5, 1] + [0, 0.5, 0]
        v = v * sc + [0, bottom, 0]
    else:
        clear = float(np.clip(0.3 * h, 2.0, 5.0))  # street trees are pruned up for traffic
        ch = {"round": h - clear, "columnar": 0.85 * h, "weeping": h - 1.0}[shp]
        ch = max(ch, 1.0)
        bottom = h - ch
        v, f = (OCTA if lod == "lod1" else ICO)
        jit = rng.uniform(0.88, 1.12, size=(len(v), 1)) if lod == "lod0" else 1.0
        v = v * jit * [r, ch / 2, r] + [0, bottom + ch / 2, 0]
    v = v * [rng.uniform(0.92, 1.08), 1, rng.uniform(0.92, 1.08)]
    parts.append((crown_cls, v @ rot.T + base, _orient(v, f)))
    if lod == "lod0":
        tr = float(np.clip(0.035 * h, 0.12, 0.45))
        top = bottom + 0.35 * ch
        pv, pf = PRISM
        v = pv * [tr, top + 0.6, tr] + [0, -0.6, 0]
        parts.append((CLS["trunk"], v @ rot.T + base, _orient(v, pf)))
    return parts
