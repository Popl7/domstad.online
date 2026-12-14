"""Spires and towers 3DBAG misses (#63): find them in the AHN6 surface, and fit a low-poly tower to them.

3DBAG makes a Gothic tower a box with a low pyramid, and drops narrow spires and crossing towers. The AHN6
surface model (DSM, 0.5 m, highest point per cell) still has them: a peak inside a building's footprint, well
above its 3DBAG model, with nothing as high just outside the footprint (that would be a tree or a crane).

    python spires.py <BAG id> [...]    prints the fit of these buildings

find_spires.py lists the candidates for review; the chosen ones go into config.SPIRES and build_tiles.py
puts the fitted tower on top of their 3DBAG building.
"""
import math
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import shapely
import tifffile
from scipy import ndimage
from shapely import make_valid
from shapely.geometry import MultiPoint, Polygon
from shapely.ops import unary_union

from config import AX, AY, MAX_HALF, RAW, TILE

PX = 0.5                 # m: AHN6 pixel
NT = int(2 * MAX_HALF / TILE)  # tiles per side of the largest area: the AHN files' numbering
DSM = RAW / "ahn6" / "dsm"
ABOVE = 2.0              # m above the 3DBAG model: the pixels that are the missing part
MIN_EXCESS = 6.0         # m: a peak at least this far above the model
AREA = (2.0, 150.0)      # m2: the missing part's size (more is a building changed since 3DBAG)
SPILL_R = 3.0            # m around the missing part, outside the footprint: ...
MAX_SPILL = 0.1          # ... at most this share as high (more: a tree's crown or a crane over the edge)
MARGIN = 6.0             # m read around a footprint
SHAFT_FALL = 0.6         # the shaft ends where the cross-section falls under this share of its base
MIN_SHAFT = 2.5          # m: narrowest shaft side
OCTAGON = 1 - 1 / math.sqrt(2)  # a regular octagon in a square cuts its corners off at this share of a side


@lru_cache(maxsize=32)
def _tile(i, j):
    fp = DSM / f"{i}_{j}.tif"
    if not fp.exists():
        return None
    a = tifffile.imread(fp).astype(np.float32)
    a[(a > 1e30) | (a < -50) | ~np.isfinite(a)] = np.nan
    return a


class Window:
    """The DSM around some bounds (RD), north up, on the AHN pixel grid; heights in m NAP."""

    def __init__(self, bounds, margin=MARGIN):
        x0, y0, x1, y1 = bounds
        n = int(TILE / PX)
        north = AY + NT * TILE
        self.c0, c1 = int((x0 - margin - AX) // PX), int((x1 + margin - AX) // PX) + 1
        self.r0, r1 = int((north - y1 - margin) // PX), int((north - y0 + margin) // PX) + 1
        self.d = np.full((r1 - self.r0, c1 - self.c0), np.nan, np.float32)
        for i in range(self.c0 // n, (c1 - 1) // n + 1):
            for jr in range(self.r0 // n, (r1 - 1) // n + 1):  # tile rows counted from the north
                a = _tile(i, NT - 1 - jr)
                if a is None:
                    continue
                tc, tr = i * n, jr * n
                a0, a1, b0, b1 = max(self.r0, tr), min(r1, tr + n), max(self.c0, tc), min(c1, tc + n)
                if a0 < a1 and b0 < b1:
                    self.d[a0 - self.r0:a1 - self.r0, b0 - self.c0:b1 - self.c0] = a[a0 - tr:a1 - tr, b0 - tc:b1 - tc]
        cols = np.arange(self.c0, c1)
        rows = np.arange(self.r0, r1)
        self.gx, self.gy = np.meshgrid(AX + (cols + 0.5) * PX, north - (rows + 0.5) * PX)

    def mask(self, geom):
        return shapely.contains_xy(geom, self.gx, self.gy) if not geom.is_empty else np.zeros(self.d.shape, bool)


@dataclass
class Peak:
    excess: float     # m: highest point above the model
    peak: float       # m NAP
    area: float       # m2 of the part more than ABOVE above the model
    spill: float      # share of the pixels just outside the footprint as high as that part
    lower: float      # m2 of it at a quarter of the way up ...
    upper: float      # ... and at three quarters
    region: np.ndarray  # its pixels (the window's shape)
    inside: np.ndarray  # the footprint's pixels
    win: Window

    @property
    def candidate(self):
        return (self.excess >= MIN_EXCESS and AREA[0] <= self.area <= AREA[1] and self.spill < MAX_SPILL
                and self.upper <= max(1.0, self.lower))


def footprint(feet):
    return unary_union([make_valid(f) for f in feet])


def peak_region(foot, model_top: float, win: Window | None = None) -> Peak | None:
    """The part of the DSM inside footprint `foot` (RD) more than ABOVE above model_top (m NAP), around its
    highest pixel; None where the DSM has nothing inside the footprint."""
    win = win or Window(foot.bounds)
    d = win.d
    core = foot.buffer(-PX)  # not the facade's own edge pixels
    inside = win.mask(core if not core.is_empty else foot)
    din = np.where(inside, d, np.nan)
    if not np.isfinite(din).any():
        return None
    k = np.unravel_index(np.nanargmax(din), d.shape)
    peak = float(din[k])
    lab, _ = ndimage.label(inside & (d > model_top + ABOVE))
    region = (lab == lab[k]) if lab[k] else np.zeros(d.shape, bool)
    outside = ~win.mask(foot.buffer(PX))
    ring = ndimage.binary_dilation(region, iterations=int(SPILL_R / PX)) & outside
    spill = float(np.mean(d[ring] > model_top + ABOVE)) if ring.any() else 0.0
    rise = peak - model_top
    lower = float((region & (d > model_top + 0.25 * rise)).sum()) * PX * PX
    upper = float((region & (d > model_top + 0.75 * rise)).sum()) * PX * PX
    return Peak(rise, peak, float(region.sum()) * PX * PX, spill, lower, upper, region, inside, win)


@dataclass
class Spire:
    base: float              # m NAP: foot of the shaft (inside the roof below)
    top: float               # m NAP: top of the shaft
    peak: float              # m NAP: the point of the spire (= top: a flat-topped tower)
    shaft: np.ndarray        # (n, 2) RD, counter-clockwise: the shaft's outline (and the spire's foot)
    apex: tuple              # (x, y) RD
    levels: np.ndarray       # m NAP: the profile's heights ...
    areas: np.ndarray        # ... and the cross-section there (m2), for the review


def fit(foot, model_top: float, sides: int = 4, peak: float | None = None, p: Peak | None = None,
        width: float | None = None) -> Spire | None:
    """A shaft and spire for the missing part of a building (footprint `foot`, 3DBAG top model_top, m NAP).
    width: a mast instead, this wide, from the model's top to the peak (the AHN's hits on its lattice and guy
    wires would make the fitted shaft far too wide)."""
    p = p or peak_region(foot, model_top)
    if p is None or not p.region.any():
        return None
    win, d = p.win, p.win.d
    # the roof the tower rises from: around the missing part, inside the footprint
    ring = ndimage.binary_dilation(p.region, iterations=2) & p.inside & ~p.region & np.isfinite(d)
    roof = float(np.percentile(d[ring], 20)) if ring.sum() >= 4 else model_top
    roof = min(roof, model_top)
    # the tower: the part standing clear of that roof (if it leaks into the rest of the building: the missing part)
    lab, _ = ndimage.label(p.inside & (d > roof + 1.5))
    k = np.unravel_index(np.nanargmax(np.where(p.region, d, np.nan)), d.shape)
    tower = lab == lab[k]
    if tower.sum() > 2 * p.region.sum() + 200:
        tower = p.region
    top_px = float(np.nanmax(d[tower]))
    pk = peak if peak is not None else top_px
    levels = np.arange(roof + 1.5, top_px, 0.5)
    areas = np.array([(tower & (d > h)).sum() * PX * PX for h in levels])
    if not len(areas):
        return None
    below = np.flatnonzero(areas < SHAFT_FALL * areas[0])
    h1 = float(levels[below[0]]) if len(below) else top_px
    # the shaft's outline: the rotated rectangle round the tower's pixels (their squares), in the footprint
    pts = np.column_stack([win.gx[tower], win.gy[tower]])
    cells = MultiPoint(np.concatenate([pts + [dx, dy] for dx in (-PX / 2, PX / 2) for dy in (-PX / 2, PX / 2)]))
    rect = cells.minimum_rotated_rectangle
    if not isinstance(rect, Polygon):
        return None
    rect = _widen(rect, MIN_SHAFT)
    rect = shapely.geometry.polygon.orient(rect, 1.0)
    shaft = np.asarray(rect.exterior.coords)[:-1]
    if sides == 8:
        # the corners cut off: a regular octagon in a square
        shaft = np.array([q for a, b in zip(shaft, np.roll(shaft, -1, axis=0))
                          for q in (a + (b - a) * OCTAGON, a + (b - a) * (1 - OCTAGON))])
    hi = tower & (d > top_px - 1.0)  # the point: the middle of the highest pixels
    apex = (float(win.gx[hi].mean()), float(win.gy[hi].mean()))
    if not rect.contains(shapely.Point(apex)):
        apex = (rect.centroid.x, rect.centroid.y)
    if width:
        ax, ay, r = *apex, width / 2
        mast = np.array([[ax - r, ay - r], [ax + r, ay - r], [ax + r, ay + r], [ax - r, ay + r]])
        return Spire(model_top - 1.0, pk, pk, mast, apex, levels, areas)
    if pk - h1 < 1.0:
        h1 = pk
    return Spire(roof - 1.0, h1, pk, shaft, apex, levels, areas)


def _widen(rect: Polygon, least: float) -> Polygon:
    """Scale a rectangle up about its centre so that neither side is shorter than `least`."""
    c = np.asarray(rect.exterior.coords)[:4]
    e1, e2 = np.linalg.norm(c[1] - c[0]), np.linalg.norm(c[2] - c[1])
    s1, s2 = max(1.0, least / max(e1, 1e-6)), max(1.0, least / max(e2, 1e-6))
    if s1 == 1.0 and s2 == 1.0:
        return rect
    m = c.mean(axis=0)
    u, v = (c[1] - c[0]) / max(e1, 1e-6), (c[2] - c[1]) / max(e2, 1e-6)
    out = [m + u * np.dot(q - m, u) * s1 + v * np.dot(q - m, v) * s2 for q in c]
    return Polygon(out)


def faces(s: Spire):
    """The tower's faces, each a ring (m, 3) in RD with heights NAP, counter-clockwise seen from outside:
    ('wall', ring) for the shaft, ('roof', ring) for the spire (or the flat top of a tower without one)."""
    out = []
    ring = s.shaft
    n = len(ring)
    for k in range(n):
        a, b = ring[k], ring[(k + 1) % n]
        out.append(("wall", np.array([[*a, s.base], [*b, s.base], [*b, s.top], [*a, s.top]])))
    if s.peak > s.top:
        ax, ay = s.apex
        for k in range(n):
            a, b = ring[k], ring[(k + 1) % n]
            out.append(("roof", np.array([[*a, s.top], [*b, s.top], [ax, ay, s.peak]])))
    else:
        out.append(("roof", np.column_stack([ring, np.full(n, s.top)])))
    return out


def main():
    import sys

    import build_tiles
    from config import SPIRES

    want = set(sys.argv[1:])
    for bl in build_tiles.load_buildings().values():
        for b in bl:
            if b["id"] not in want:
                continue
            top = max(r[:, 2].max() for _, rings in b["lod0"] for r in rings)
            opts = SPIRES.get(b["id"], {})
            s = fit(footprint(b["foot"]), top, opts.get("sides", 4), opts.get("peak"), width=opts.get("width"))
            if s is None:
                print(f"{b['id']}: no fit")
                continue
            g = b["ground"]
            print(f"{b['id']}: model {top - g:.1f} m, shaft {s.base - g:.1f} .. {s.top - g:.1f} m, "
                  f"peak {s.peak - g:.1f} m, outline {Polygon(s.shaft).area:.1f} m2 ({len(s.shaft)} sides), "
                  f"{len(faces(s))} faces")


if __name__ == "__main__":
    main()
