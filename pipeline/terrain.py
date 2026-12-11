"""Real ground and deck heights from AHN6 (see fetch_ahn.py), on one 1 m raster for the scene.

Heights are in scene metres: NAP minus GROUND_BASE (the ground at the Dom), so the scene's
y = 0 stays at street level in the centre.

  ground  AHN DTM (maaiveld) with its holes filled: under buildings, water and bridges the
          nearest ground height, softened
  deck    AHN DSM on bridges and viaducts (BGT overbruggingsdeel, and everything raised above
          ground level), with a min filter so vehicles, railings and overhead wires drop out
  water   one level per BGT waterdeel, from the lowest banks around it

Also writes web/public/data/heights.bin.gz, a 4 m grid of ground and deck heights for the
client, to drive vehicles over the terrain and onto bridges. Which of the two a train, tram or
bus rides at comes from the BGT level of the surfaces it runs on (see RIDES).
"""
import gzip
import json
import logging
import os
import struct
import warnings

import numpy as np
import shapely
import tifffile
from scipy import ndimage
from shapely import make_valid
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

from config import BBOX, GROUND_BASE, I0, J0, NX, NY, OUT_DATA, OX, OY, RAW, TILE

logging.getLogger("tifffile").setLevel(logging.ERROR)

RES = 1.0           # m per raster pixel (AHN6 0.5 m, averaged 2x2)
GRID = 4.0          # m per cell of the client's height grid
GROUND_STEP = 0.5   # m: the grid's ground heights are rounded to this (vehicles average over a stretch of line anyway:
                    # the error, at most 25 cm, does not show; at 10 cm the file was 11 MB, at 50 cm it is 5)
DECK_FILTER = 5     # px: min filter on the DSM over decks (removes vehicles, railings, wires)
WATER_BELOW = 0.4   # m: water level below the lowest banks around it
SAME_WATER = 0.6    # m: touching water parts closer in level than this share one level
DECK_MAX = 9.0      # m: highest a deck stands above the ground around it
ROOF_ABOVE = 13.0   # m: DSM this far above the ground is a roof (the highest canal bridge: ~12 m)
# the surfaces (classes, as build_tiles.classify names them) each mode rides on, in the order of
# their two bits in the client grid: trams run on track bed and on public-transport lanes. Bare:
# also a raised bridge deck with none of those on it (some bus bridges have no road of their own)
RIDES = (("train", {"rail"}, False), ("tram", {"rail", "busway"}, False), ("bus", {"road", "busway"}, True))
DOMINANT = 3        # in a client cell, a level covering this many times the other's area decides it
BARE_CLEAR = 4      # px: a bare bridge deck counts this far from the mode's own surfaces
DECK_EDGE = 2       # client cells: ground this close to a deck is mixed (BGT levels change before the abutment)
# The rasters are made in chunks, each with a margin around it (the fills and filters look at most that far)
CHUNK = float(os.environ.get("UTRECHT_CHUNK", 2500))    # m: side of the part of the raster one step makes
MARGIN = 500.0      # m: what the step also reads around it


def _mosaic(layer: str, win=None, source: str = "ahn6") -> np.ndarray:
    """One RES raster of the area from the per-tile AHN files (row 0 is the north edge), or of a window
    of it: win = (row0, row1, col0, col1) in pixels of the whole raster. AHN6 comes at 0.5 m (fetch_ahn.py)
    and is averaged down; source="ahn" reads the old AHN4 1 m files, for comparison."""
    n = int(TILE / RES)
    r0, r1, c0, c1 = win or (0, NY * n, 0, NX * n)
    out = np.full((r1 - r0, c1 - c0), np.nan, dtype=np.float32)
    for i in range(I0, I0 + NX):
        for j in range(J0, J0 + NY):
            tr, tc = (J0 + NY - 1 - j) * n, (i - I0) * n  # the tile's top left pixel
            a0, a1, b0, b1 = max(r0, tr), min(r1, tr + n), max(c0, tc), min(c1, tc + n)
            if a0 >= a1 or b0 >= b1:
                continue
            fp = RAW / source / layer / f"{i}_{j}.tif"
            if not fp.exists():
                continue
            a = tifffile.imread(fp).astype(np.float32)
            a[(a > 1e30) | (a < -50) | ~np.isfinite(a)] = np.nan
            k = a.shape[0] // n
            if k > 1:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)  # all-NaN blocks stay NaN
                    # ground: the mean; surface: the lowest, as the DSM serves decks only, and
                    # leaves, vehicles and railings above a deck are what it should lose
                    reduce = np.nanmin if layer == "dsm" else np.nanmean
                    a = reduce(a.reshape(n, k, n, k), axis=(1, 3))
            out[a0 - r0:a1 - r0, b0 - c0:b1 - c0] = a[a0 - tr:a1 - tr, b0 - tc:b1 - tc]
    return out - GROUND_BASE


def _fill_nearest(a: np.ndarray, valid: np.ndarray) -> np.ndarray:
    idx = ndimage.distance_transform_edt(~valid, return_distances=False, return_indices=True)
    return a[tuple(idx)]


def read_features(classify):
    """All current BGT features, deduplicated across tiles: [(class, level, geometry)]."""
    seen = {}
    for coll_dir in sorted((RAW / "bgt").iterdir()):
        for fp in sorted(coll_dir.glob("*.json")):
            for f in json.loads(fp.read_text()):
                p = f["properties"]
                key = (coll_dir.name, p.get("lokaal_id") or len(seen))
                if key in seen:
                    continue
                try:
                    g = make_valid(shape(f["geometry"]))
                except Exception:
                    continue
                if not g.is_empty:
                    seen[key] = (classify(coll_dir.name, p), int(p.get("relatieve_hoogteligging") or 0), g)
    return list(seen.values())


def _polys(g):
    if g.is_empty:
        return []
    if isinstance(g, Polygon):
        return [g]
    return [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon)]


class _Index:
    """Geometries with a spatial index, to take those near a window."""

    def __init__(self, geoms):
        self.geoms = list(geoms)
        self.tree = STRtree(self.geoms)

    def near(self, box):
        return [self.geoms[k] for k in self.tree.query(box)]


class Terrain:
    def __init__(self, features, footprints=()):
        """features: (class, relatieve_hoogteligging, shapely geometry), deduplicated.
        footprints: building footprints (RD polygons); the DSM there is a roof, not a deck."""
        self.x0, self.y1 = BBOX[0], BBOX[3]
        self.dtm = _mosaic("dtm")  # raw, with holes: for the water levels, and the chunks' ground
        self.shape = self.dtm.shape
        valid = np.isfinite(self.dtm)
        print(f"terrain: DTM {valid.mean():.0%} ground pixels")
        self.fallback = float(np.median(self.dtm[::50, ::50][valid[::50, ::50]]))  # a chunk without any ground
        del valid
        self.ground = np.empty(self.shape, np.float32)
        self.deck = np.empty(self.shape, np.float32)
        self.mask0 = np.zeros(self.shape, bool)
        self.mask1 = np.zeros(self.shape, bool)
        self.on_bridge0 = np.zeros(self.shape, bool)
        f, nz, nx = self._grid_shape()
        self.rides = np.zeros((nz, nx), np.uint8)

        decks0 = [geom for cls, h, geom in features if cls == "bridge" and h == 0]
        decks1 = [geom for cls, h, geom in features if h >= 1 and cls != "water"]
        deck_tree = STRtree(decks0 + decks1)
        # under a roof (Utrecht Centraal) the DSM is the roof: take those pixels from the rest of the deck
        roofs = [f for f in footprints if len(deck_tree.query(f, predicate="intersects"))]
        print(f"terrain: {len(roofs)} roofs over decks")
        src = dict(
            decks0=_Index(decks0), decks1=_Index(decks1), roofs=_Index(roofs),
            bridges_up=_Index([g for cls, h, g in features if cls == "bridge" and h >= 1]),
            own=[(_Index([g for cls, h, g in features if cls in kinds and h <= 0]),
                  _Index([g for cls, h, g in features if cls in kinds and h >= 1])) for _, kinds, _ in RIDES])
        self.stats = dict(deck_px=0, measured=0, capped=0)
        step, margin = int(CHUNK / RES), int(MARGIN / RES)
        assert step % int(GRID / RES) == 0 and margin % int(GRID / RES) == 0
        nr, nc = self.shape
        todo = [(r, c) for r in range(0, nr, step) for c in range(0, nc, step)]
        for k, (r0, c0) in enumerate(todo):
            core = (r0, min(r0 + step, nr), c0, min(c0 + step, nc))
            win = (max(r0 - margin, 0), min(r0 + step + margin, nr), max(c0 - margin, 0), min(c0 + step + margin, nc))
            self._chunk(win, core, src)
            print(f"terrain: chunk {k + 1}/{len(todo)}", flush=True)
        st = self.stats
        print(f"terrain: {st['deck_px'] / 1e6:.2f} km2 of decks, {st['measured'] / max(1, st['deck_px']):.0%} measured, "
              f"{st['capped'] / max(1, st['deck_px']):.1%} of deck area capped")
        for k, (mode, _, _) in enumerate(RIDES):
            lv = (self.rides >> (2 * k)) & 3
            print(f"terrain: {mode}: {(lv == 1).sum()} ground, {(lv == 2).sum()} deck, {(lv == 3).sum()} mixed cells")

        water = [(geom, k) for k, (cls, h, geom) in enumerate(features) if cls == "water" and h <= 0]
        self._water_levels([g for g, _ in water])

    def _chunk(self, win, core, src):
        """Make the ground, decks, masks and ride levels of one chunk: the part of the raster in `core`,
        from the window `win` around it (both (row0, row1, col0, col1) in pixels)."""
        wr0, wr1, wc0, wc1 = win
        frame = (self.x0 + wc0 * RES, self.y1 - wr0 * RES, wr1 - wr0, wc1 - wc0)
        box = shapely.box(frame[0], frame[1] - frame[2] * RES, frame[0] + frame[3] * RES, frame[1])
        dtm = self.dtm[wr0:wr1, wc0:wc1]
        valid = np.isfinite(dtm)
        g = _fill_nearest(dtm, valid) if valid.any() else np.full(dtm.shape, self.fallback, np.float32)
        # soften the plateaus that nearest-filling leaves in the holes
        ground = np.where(valid, g, ndimage.uniform_filter(g, 7)).astype(np.float32)

        decks0, decks1 = src["decks0"].near(box), src["decks1"].near(box)
        mask0, mask1 = self._rasterize(decks0, frame), self._rasterize(decks1, frame)
        on_bridge0 = ndimage.binary_dilation(mask0)  # a pixel of slack along the outline
        mask = mask0 | mask1
        deck = ground.copy()  # where there is no deck anywhere near
        ok_b = np.zeros(mask.shape, bool)
        capped = np.zeros(mask.shape, bool)
        if mask.any():
            dsm = _mosaic("dsm", win)
            valid = mask & np.isfinite(dsm) & ~self._rasterize(src["roofs"].near(box), frame)
            # ... and where it stands higher above the ground than any bridge here, it is a roof too
            valid &= (dsm - ground) < ROOF_ABOVE
            # the outline pixels often see the ground below the deck: use the deck's core where it has one
            core_mask = ndimage.binary_erosion(mask, iterations=2)
            a = ndimage.minimum_filter(np.where(valid & core_mask, dsm, np.inf), DECK_FILTER)
            b = ndimage.minimum_filter(np.where(valid, dsm, np.inf), DECK_FILTER)
            ok_a, ok_b = valid & core_mask & np.isfinite(a), valid & np.isfinite(b)
            if ok_b.any():
                fill_b = _fill_nearest(b, ok_b)
                if ok_a.any():
                    dist_a, idx_a = ndimage.distance_transform_edt(~ok_a, return_indices=True)
                    fill_a = a[tuple(idx_a)]
                    del idx_a
                    # fill outward too, so points on (or just off) a deck's outline sample the deck
                    deck = np.where(dist_a <= 3, fill_a, fill_b)
                    del dist_a, fill_a
                else:
                    deck = fill_b
                del fill_b
            del dsm, a, b
            deck, capped = self._cap_decks(deck.astype(np.float32), mask, dtm)
        deck = np.where(np.isfinite(deck), deck, ground)

        r0, r1, c0, c1 = core
        sl = (slice(r0 - wr0, r1 - wr0), slice(c0 - wc0, c1 - wc0))
        out = (slice(r0, r1), slice(c0, c1))
        self.ground[out], self.deck[out] = ground[sl], deck[sl]
        self.mask0[out], self.mask1[out], self.on_bridge0[out] = mask0[sl], mask1[sl], on_bridge0[sl]
        self.stats["deck_px"] += int(mask[sl].sum())
        self.stats["measured"] += int(ok_b[sl].sum())
        self.stats["capped"] += int(capped[sl].sum())
        f = int(GRID / RES)
        rides = self._ride_levels(src, box, frame, mask0)
        self.rides[r0 // f:r1 // f, c0 // f:c1 // f] = rides[(r0 - wr0) // f:(r1 - wr0) // f, (c0 - wc0) // f:(c1 - wc0) // f]

    def _grid_shape(self):
        f = int(GRID / RES)
        nr, nc = self.ground.shape
        return f, nr // f, nc // f

    @staticmethod
    def _blocks(a):
        """A raster as [client row][pixel row][client col][pixel col]."""
        f = int(GRID / RES)
        nz, nx = a.shape[0] // f, a.shape[1] // f
        return a[:nz * f, :nx * f].reshape(nz, f, nx, f)

    def _ride_levels(self, src, box, frame, mask0):
        """Per client cell of a window, two bits per mode (RIDES): the level its own surfaces lie at there.
        0 none of them, 1 ground, 2 deck (raised: BGT level 1 or more, or on a bridge at street
        level), 3 both, about evenly (a crossing), or ground within DECK_EDGE of a deck (the BGT
        often puts the level change a few metres before the abutment, over the low ground below):
        the client takes the height from the line just before and after."""
        f = int(GRID / RES)
        out = np.zeros((frame[2] // f, frame[3] // f), np.uint8)
        for k, (mode, kinds, bare) in enumerate(RIDES):
            own_ground, own_up = src["own"][k]
            ground = self._rasterize(own_ground.near(box), frame)
            up = self._rasterize(own_up.near(box), frame)
            if bare:  # clear of its own surfaces: not the viaduct over a road, seen from just beside that road
                near = ndimage.binary_dilation(up | ground, iterations=BARE_CLEAR)
                up |= self._rasterize(src["bridges_up"].near(box), frame) & ~near
            up |= ground & mask0
            ground &= ~mask0
            u = self._blocks(up).mean(axis=(1, 3))
            g = self._blocks(ground).mean(axis=(1, 3))
            lv = np.where(u > DOMINANT * g, 2, np.where(g > DOMINANT * u, 1, np.where(u + g > 0, 3, 0)))
            lv[(lv == 1) & ndimage.binary_dilation(lv == 2, iterations=DECK_EDGE)] = 3
            out |= (lv << (2 * k)).astype(np.uint8)
        return out

    def _cap_decks(self, deck, mask, dtm):
        """No deck stands more than DECK_MAX above the ground around it. Where the DSM is a roof
        over the deck (a station hall that isn't a 3DBAG building) this keeps it sane. Returns the
        deck and the pixels of decks that were capped."""
        labels, n = ndimage.label(ndimage.binary_dilation(mask, iterations=2))
        capped = np.zeros(mask.shape, bool)
        for k, sl in enumerate(ndimage.find_objects(labels), start=1):
            if sl is None:
                continue
            sl = tuple(slice(max(s.start - 4, 0), s.stop + 4) for s in sl)
            comp = labels[sl] == k
            ring = ndimage.binary_dilation(comp, iterations=3) & ~comp & np.isfinite(dtm[sl])
            if ring.sum() < 8:
                continue
            top = np.percentile(dtm[sl][ring], 90) + DECK_MAX
            sub = deck[sl]
            over = comp & (sub > top)
            capped[sl] |= over & mask[sl]
            sub[over] = top
        return deck, capped

    # ------------------------------------------------------------ rasters
    def _cells(self, geom, frame=None):
        """(rows, cols) of the pixels whose centre lies inside a geometry. frame: (x0, y1, rows, cols) of a
        window of the raster (default: the whole of it)."""
        x0, y1, nr, nc = frame or (self.x0, self.y1, *self.shape)
        if geom.is_empty:  # e.g. water ringed only by other water
            return np.empty(0, int), np.empty(0, int)
        minx, miny, maxx, maxy = geom.bounds
        c0, c1 = max(int((minx - x0) / RES), 0), min(int((maxx - x0) / RES) + 1, nc)
        r0, r1 = max(int((y1 - maxy) / RES), 0), min(int((y1 - miny) / RES) + 1, nr)
        if c0 >= c1 or r0 >= r1:
            return np.empty(0, int), np.empty(0, int)
        cc, rr = np.meshgrid(np.arange(c0, c1), np.arange(r0, r1))
        inside = shapely.contains_xy(geom, x0 + (cc + 0.5) * RES, y1 - (rr + 0.5) * RES)
        return rr[inside], cc[inside]

    def _rasterize(self, geoms, frame=None) -> np.ndarray:
        x0, y1, nr, nc = frame or (self.x0, self.y1, *self.shape)
        m = np.zeros((nr, nc), dtype=bool)
        for geom in geoms:
            m[self._cells(geom, frame)] = True
        return m

    def _rc(self, xy: np.ndarray):
        """Fractional (row, col) of RD points, in pixel-centre coordinates."""
        return (self.y1 - xy[:, 1]) / RES - 0.5, (xy[:, 0] - self.x0) / RES - 0.5

    def _bilinear(self, a: np.ndarray, xy: np.ndarray) -> np.ndarray:
        r, c = self._rc(np.asarray(xy, dtype=np.float64).reshape(-1, 2))
        r = np.clip(r, 0, a.shape[0] - 1.001)
        c = np.clip(c, 0, a.shape[1] - 1.001)
        r0, c0 = np.floor(r).astype(int), np.floor(c).astype(int)
        fr, fc = r - r0, c - c0
        return ((a[r0, c0] * (1 - fc) + a[r0, c0 + 1] * fc) * (1 - fr)
                + (a[r0 + 1, c0] * (1 - fc) + a[r0 + 1, c0 + 1] * fc) * fr)

    def _pixel(self, a: np.ndarray, xy: np.ndarray) -> np.ndarray:
        r, c = self._rc(np.asarray(xy, dtype=np.float64).reshape(-1, 2))
        r = np.clip(np.round(r).astype(int), 0, a.shape[0] - 1)
        c = np.clip(np.round(c).astype(int), 0, a.shape[1] - 1)
        return a[r, c]

    # ------------------------------------------------------------ heights for the mesh
    def ground_at(self, xy):
        return self._bilinear(self.ground, xy)

    def deck_at(self, xy):
        return self._bilinear(self.deck, xy)

    def surface_at(self, xy):
        """Ground-level surfaces: on a bridge at street level, the bridge deck."""
        xy = np.asarray(xy, dtype=np.float64).reshape(-1, 2)
        on = self._pixel(self.on_bridge0, xy)
        return np.where(on, self.deck_at(xy), self.ground_at(xy))

    def height_fn(self, cls: str, h: int):
        if h >= 1 or cls == "bridge":
            return self.deck_at
        return self.surface_at

    # ------------------------------------------------------------ water
    def _water_levels(self, geoms):
        geoms = [g for g in geoms if not g.is_empty]
        tree = STRtree(geoms)
        levels = []
        for g in geoms:
            # the banks: a strip around the part, minus the water there (only the parts that reach the strip count)
            around = g.buffer(2.5, quad_segs=2)
            ring = around.difference(unary_union([geoms[n] for n in tree.query(around)]))
            vals = self.dtm[self._cells(ring)]
            vals = vals[np.isfinite(vals)]
            levels.append(np.percentile(vals, 10) - WATER_BELOW if len(vals) >= 8 else np.nan)
        levels = np.asarray(levels)
        # water without banks of its own (open water, under bridges) takes its neighbours' level
        for _ in range(20):
            todo = np.flatnonzero(np.isnan(levels))
            if not len(todo):
                break
            for k in todo:
                nb = [n for n in tree.query(geoms[k].buffer(0.5), predicate="intersects") if np.isfinite(levels[n])]
                if nb:
                    levels[k] = float(np.median(levels[nb]))
        fallback = float(np.nanmedian(levels)) if np.isfinite(levels).any() else -5.0
        levels[np.isnan(levels)] = fallback
        # touching parts at about the same level are one body of water: give them one level, so
        # no seams show between them (a lock keeps its step)
        parent = list(range(len(geoms)))

        def root(k):
            while parent[k] != k:
                parent[k] = parent[parent[k]]
                k = parent[k]
            return k

        for k, g in enumerate(geoms):
            for n in tree.query(g.buffer(0.5), predicate="intersects"):
                if n != k and abs(levels[n] - levels[k]) < SAME_WATER:
                    parent[root(n)] = root(k)
        groups = {}
        for k in range(len(geoms)):
            groups.setdefault(root(k), []).append(k)
        for members in groups.values():
            weights = np.asarray([geoms[k].area for k in members])
            order = np.argsort(levels[members])
            cum = np.cumsum(weights[order])
            levels[members] = levels[members][order][np.searchsorted(cum, cum[-1] / 2)]  # area-weighted median
        self.water_geoms, self.water_levels, self.water_tree = geoms, levels, tree
        print(f"terrain: {len(geoms)} water parts in {len(groups)} bodies, "
              f"levels {np.percentile(levels, 5):.1f} .. {np.percentile(levels, 95):.1f} m")

    def level_at(self, xy):
        """Water level of the nearest water part."""
        xy = np.asarray(xy, dtype=np.float64).reshape(-1, 2)
        k = self.water_tree.nearest(shapely.points(xy))
        return self.water_levels[k]

    # ------------------------------------------------------------ client grid
    def write_grid(self, path=OUT_DATA / "heights.bin.gz"):
        """Ground (to GROUND_STEP) and deck heights every GRID metres (cell centres), in decimetres, and the
        level each mode rides at (_ride_levels).

        Layout (little endian): int32 nx, int32 nz, float32 cell, float32 x0, float32 z0,
        int32 version (2), then int16 ground[nz][nx] as differences along each row (the first
        value of a row is absolute), then int16 deck[nz][nx] (-32768: no mode rides a deck
        there), then uint8 rides[nz][nx] (two bits per mode, in RIDES order).
        Row k runs along scene x at z = z0 + (k + 0.5) * cell (north to south).
        """
        f, nz, nx = self._grid_shape()
        g = np.empty((nz, nx), np.int32)
        d = np.empty((nz, nx), np.int32)
        band = 100  # client rows at a time: the temporaries of the whole raster would be several GB
        for k0 in range(0, nz, band):
            k1 = min(k0 + band, nz)
            rows = slice(k0 * f, k1 * f)
            ground = self._blocks(self.ground[rows]).mean(axis=(1, 3))
            decks = self._blocks(self.deck[rows])
            deckmask = self._blocks(self.mask0[rows] | self.mask1[rows])
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", RuntimeWarning)  # cells without deck pixels: all NaN
                # the deck's own pixels; a cell on the edge of a deck: the deck filled outward
                deck = np.nanmedian(np.where(deckmask, decks, np.nan), axis=(1, 3))
            deck = np.where(np.isfinite(deck), deck, decks.mean(axis=(1, 3)))
            on_deck = np.zeros((k1 - k0, nx), bool)
            for m in range(len(RIDES)):
                on_deck |= (self.rides[k0:k1] >> (2 * m)) & 3 == 2
            g[k0:k1] = np.round(ground / GROUND_STEP) * round(GROUND_STEP * 10)
            d[k0:k1] = np.where(on_deck, np.round(deck * 10), -32768)
        on_deck = d != -32768
        # store each row as differences to its left neighbour: compresses much better
        g16 = np.diff(g, axis=1, prepend=0).astype("<i2")
        d16 = d.astype("<i2")
        x0, z0 = BBOX[0] - OX, -(BBOX[3] - OY)
        head = struct.pack("<iifffi", nx, nz, GRID, x0, z0, 2)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(gzip.compress(head + g16.tobytes() + d16.tobytes() + self.rides.tobytes(), 9))
        print(f"wrote {path} ({path.stat().st_size / 1e3:.0f} kB, {on_deck.sum()} deck cells)")
