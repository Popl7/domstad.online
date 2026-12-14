"""The Domkerk and its lost nave (het schip), modelled from simple convex solids.

    python church.py [folder]   # triangle counts; with a folder, church.npz and nave.npz (axis frame) for a preview

Our own rough model: the dimensions were measured from the Netherlands3D Utrecht model and photos, and
checked against the 3DBAG footprint (pand DOMKERK_BAG_ID). No geometry was copied. The church stands in a frame
along its axis: u runs east along the axis from the Dom origin (OX, OY), v runs north across it, and z is m NAP.
The nave collapsed in the storm of 1 August 1674. It ran from the transept to the tower, with the choir's
cross-section: a high central vessel and lower aisles, whose bays each had a gable of their own (after the
reconstruction drawings), with buttresses and flying buttresses. The cloister (kloostergang) around the Pandhof
garden south of the choir is a third model: 3DBAG has the buildings around it, but not its galleries.

Every part is a convex solid (scipy's ConvexHull: closed, faces wound outward, which the single-sided city
material needs); windows are flat pointed-arch panels just in front of their wall. Faces turned upward
(nz > 0.3) take the roof class, the rest the wall class; flat bottoms are left out.
"""
import numpy as np
from scipy.spatial import ConvexHull
from shapely.geometry import Polygon, box
from shapely.affinity import rotate, translate

from config import OX, OY

AXIS = 18.25        # degrees north of east: the church's axis (the tower stands on it too)
CL = 6.0            # m: the axis, as v
SINK = 1.5          # m: walls reach this far below the ground (as WALL_SINK)

# the high central vessel (choir and nave) and the transept
VESSEL_V = (-0.5, 12.5)
EAVE, RIDGE = 39.0, 47.0
TRANSEPT_U = (58.5, 71.5)
TRANSEPT_V = (-19.5, 30.5)
# the aisles: a lean-to (choir) from AISLE_EAVE at the outer wall to AISLE_TOP at the vessel
AISLE_V = (-8.0, 20.0)
AISLE_EAVE, AISLE_TOP = 22.8, 26.0
# the choir: straight bays from the transept to the apse, whose centre is APSE_U on the axis
CHOIR_BAYS = (71.5, 77.9, 84.3, 90.7)
APSE_U = 95.0
APSE_R, APSE_SIDES = 6.5, 5          # the high apse: 5 sides of a decagon
AMB_R, AMB_SIDES = 14.0, 10          # the ambulatory around it: 10 sides of an icosagon
# buttresses: piers reaching PIER_OUT beyond the aisle wall, a pinnacle on top, a flying buttress to the vessel
PIER_W, PIER_OUT, PIER_TOP, PINNACLE = 1.3, 3.0, 31.5, 4.0
FLYER_LOW, FLYER_HIGH = 30.0, 36.5
# the cloister around the Pandhof garden, south of the choir: the outside of its west, south and east galleries
# (after Netherlands3D; on the north side the garden meets the church), their width, eaves at the garden and outside
CLOISTER_U = (62.0, 96.5)
CLOISTER_V = (-48.0, -15.0)
CLOISTER_W = 6.0
CLOISTER_EAVE = (12.5, 16.0)
CLOISTER_BAY = 4.6
CLOISTER_ARCH = (0.5, 3.4)     # m above the ground: the open arches' sill and springing (their apex ~6 m)
CLOISTER_GATE = -40.0          # v: the middle of the entrance from the Domplein, in the west wall near the Academiegebouw
GARDEN_N = -19.6               # v: the garden's north side, the church itself (no gallery along it; after 3DBAG)
# annexes (after 3DBAG): north of the choir out to the transept's end (v, east and west of u 78.3); the chapel
# west of the south transept under three steep roofs; the glass Domcafé south of the choir (its rounded front)
NORTH_END = (30.0, 29.4)
SW_CHAPEL_U, SW_CHAPEL_V = (45.7, TRANSEPT_U[0]), (-18.4, -7.0)
SW_CHAPEL_EAVE, SW_CHAPEL_RIDGE = 21.0, 25.8
CAFE_U, CAFE_FRONT, CAFE_R, CAFE_H = (81.3, 88.4), -17.5, 3.05, 3.6
# the nave: from just east of the tower to the transept, NAVE_BAYS bays
NAVE_U = (9.2, TRANSEPT_U[0])
NAVE_BAYS = 6
NAVE_GABLE = 50.0                    # degrees: the pitch of the aisle bays' own roofs


def to_rd(p: np.ndarray) -> np.ndarray:
    """(n, 3) axis frame (u, v, z) -> RD (x, y, z NAP)."""
    a = np.radians(AXIS)
    out = np.empty_like(p, dtype=np.float64)
    out[:, 0] = OX + p[:, 0] * np.cos(a) - p[:, 1] * np.sin(a)
    out[:, 1] = OY + p[:, 0] * np.sin(a) + p[:, 1] * np.cos(a)
    out[:, 2] = p[:, 2]
    return out


def to_rd_poly(poly: Polygon) -> Polygon:
    return translate(rotate(poly, AXIS, origin=(0, 0)), OX, OY)


class Parts:
    """Triangles (axis frame) with a class name each."""

    def __init__(self):
        self.tris, self.cls = [], []

    def hull(self, pts, wall="stone", roof="dom_roof"):
        pts = np.asarray(pts, dtype=np.float64)
        h = ConvexHull(pts)
        c = pts[h.vertices].mean(0)
        for s in h.simplices:
            t = pts[s]
            n = np.cross(t[1] - t[0], t[2] - t[0])
            if np.dot(n, t.mean(0) - c) < 0:
                t, n = t[[0, 2, 1]], -n
            nz = n[2] / (np.linalg.norm(n) + 1e-12)
            if nz < -0.95:
                continue  # a flat bottom: never seen
            self.tris.append(t)
            self.cls.append(roof if nz > 0.3 else wall)

    def face(self, pts, out, cls):
        """A flat convex polygon (in order), facing `out`."""
        pts = np.asarray(pts, dtype=np.float64)
        for k in range(1, len(pts) - 1):
            t = pts[[0, k, k + 1]]
            if np.dot(np.cross(t[1] - t[0], t[2] - t[0]), out) < 0:
                t = t[[0, 2, 1]]
            self.tris.append(t)
            self.cls.append(cls)

    # ---------------------------------------------------------------- building blocks
    def block(self, u0, u1, v0, v1, z0, z1, **kw):
        self.hull([(u, v, z) for u in (u0, u1) for v in (v0, v1) for z in (z0, z1)], **kw)

    def prism(self, ring, z0, z1, **kw):
        self.hull([(u, v, z) for u, v in ring for z in (z0, z1)], **kw)

    def gable(self, u0, u1, v0, v1, eave, ridge, along="u", **kw):
        """A roof with its ridge along u (or v), from the eaves at `eave` to the ridge."""
        if along == "u":
            m = (v0 + v1) / 2
            top = [(u0, m, ridge), (u1, m, ridge)]
        else:
            m = (u0 + u1) / 2
            top = [(m, v0, ridge), (m, v1, ridge)]
        self.hull([(u, v, eave) for u in (u0, u1) for v in (v0, v1)] + top, **kw)

    def pinnacle(self, u, v, z, w, h):
        self.hull([(u + du, v + dv, z) for du in (-w / 2, w / 2) for dv in (-w / 2, w / 2)] + [(u, v, z + h)])

    def window(self, p0, p1, z0, z1, width, at=0.5):
        """A pointed-arch window on the wall from p0 to p1 (u, v; the outside on the right of p0 -> p1): sill z0,
        springing z1, an equilateral arch above (0.87 width high)."""
        p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
        d = (p1 - p0) / np.linalg.norm(p1 - p0)
        n = np.array([d[1], -d[0]])
        c = p0 + (p1 - p0) * at + n * 0.06
        w = width / 2
        # the left arc, from (-w, z1) up to the apex, centred on the right springing; the right one mirrors it
        arch = [(w + width * np.cos(t), z1 + width * np.sin(t)) for t in np.radians([180, 160, 140, 120])]
        right = [(-x, z) for x, z in arch]          # from (w, z1) up to the apex
        prof = [(-w, z0), (w, z0)] + right + arch[::-1][1:]
        pts = [(c[0] + d[0] * x, c[1] + d[1] * x, z) for x, z in prof]
        self.face(pts, (n[0], n[1], 0.0), "dom_roof")

    def pier(self, base, out, z0, flyer_to=None, width=PIER_W, reach=PIER_OUT, top=PIER_TOP, pinnacle=PINNACLE):
        """A buttress at `base` (u, v on the wall), reaching `reach` along `out`, with a pinnacle; and a flying
        buttress from its top to the point `flyer_to` (u, v) on the high wall."""
        b, o = np.asarray(base, float), np.asarray(out, float) / np.linalg.norm(out)
        s = np.array([-o[1], o[0]]) * width / 2
        far = b + o * reach
        ring = [b - s - o * 0.3, b + s - o * 0.3, far + s, far - s]
        self.prism(ring, z0, top)
        tip = b + o * (reach * 0.55)
        self.pinnacle(tip[0], tip[1], top, width * 0.8, pinnacle)
        if flyer_to is not None:
            f = np.asarray(flyer_to, float)
            w = s * 0.35
            pts = []
            for p, lo in ((b + o * 0.4, FLYER_LOW), (f, FLYER_HIGH)):
                for e in (-w, w):
                    pts += [(*(p + e), lo), (*(p + e), lo + 1.4)]
            self.hull(pts)


def _ring(cu, cv, r, sides):
    """The east half of a regular polygon around (cu, cv): `sides` sides from -90 to +90 degrees."""
    a = np.radians(np.linspace(-90, 90, sides + 1))
    return [(cu + r * np.cos(t), cv + r * np.sin(t)) for t in a]


def domkerk(ground: float) -> Parts:
    """The church as it stands: the transept, the choir with its apse, aisles and ambulatory, and its annexes."""
    P = Parts()
    z0 = ground - SINK
    tu0, tu1 = TRANSEPT_U
    tv0, tv1 = TRANSEPT_V
    vv0, vv1 = VESSEL_V
    av0, av1 = AISLE_V
    mid_u = (tu0 + tu1) / 2

    # transept: walls, a roof along v, windows in both gables and between the aisles
    P.block(tu0, tu1, tv0, tv1, z0, EAVE)
    P.gable(tu0, tu1, tv0, tv1, EAVE, RIDGE, along="v")
    P.window((tu0, tv0), (tu1, tv0), 11.0, 31.0, 6.0)          # south gable
    P.window((tu1, tv1), (tu0, tv1), 11.0, 31.0, 6.0)          # north gable
    P.window((tu0, CL + 3.5), (tu0, CL - 3.5), 26.0, 33.0, 5.0)  # west: where the nave's roof met it
    for vc in ((tv0 + av0) / 2, (av1 + tv1) / 2):
        P.window((tu0, vc + 2), (tu0, vc - 2), 12.0, 31.0, 3.4)   # west
        P.window((tu1, vc - 2), (tu1, vc + 2), 24.0, 33.0, 3.4)   # east, above the aisles
    for u, v in ((tu0, tv0), (tu1, tv0), (tu0, tv1), (tu1, tv1)):   # corner piers
        su, sv = (1 if u == tu1 else -1), (1 if v == tv1 else -1)
        P.block(min(u, u + su * 2.2), max(u, u + su * 2.2), min(v, v + sv * 2.2), max(v, v + sv * 2.2), z0, EAVE + 2)
        P.pinnacle(u + su * 1.1, v + sv * 1.1, EAVE + 2, 1.6, 5.0)

    # choir: the high vessel (its roof from the transept's ridge) and the apse
    P.block(tu1, APSE_U, vv0, vv1, z0, EAVE)
    P.gable(mid_u, APSE_U, vv0, vv1, EAVE, RIDGE, along="u")
    apse = _ring(APSE_U, CL, APSE_R, APSE_SIDES)
    P.prism(apse, z0, EAVE)
    P.hull([(u, v, EAVE) for u, v in apse] + [(APSE_U, CL, RIDGE)])
    bays = list(CHOIR_BAYS) + [APSE_U]
    for a, b in zip(bays[:-1], bays[1:]):
        P.window((a, vv0), (b, vv0), 27.5, 35.0, 3.2)
        P.window((b, vv1), (a, vv1), 27.5, 35.0, 3.2)
    for p0, p1 in zip(apse[:-1], apse[1:]):
        P.window(p0, p1, 27.5, 35.0, 2.4)

    # aisles: lean-to roofs against the vessel, windows between the piers
    for vo, vi in ((av0, vv0), (av1, vv1)):
        P.hull([(u, v, z) for u in (tu1, APSE_U) for v, z in ((vo, z0), (vo, AISLE_EAVE), (vi, z0), (vi, AISLE_TOP))])
        sgn = -1 if vo < vi else 1
        for a, b in zip(bays[:-1], bays[1:]):
            p, q = ((a, vo), (b, vo)) if sgn < 0 else ((b, vo), (a, vo))
            P.window(p, q, 9.0, 18.5, 3.2)
        for u in bays[1:]:
            P.pier((u, vo), (0, sgn), z0, (u, vi - sgn * 0.3))

    # ambulatory: one convex piece per side, from inside the apse to the outer wall
    outer = _ring(APSE_U, CL, AMB_R, AMB_SIDES)
    for p0, p1 in zip(outer[:-1], outer[1:]):
        inner = [(APSE_U + (p[0] - APSE_U) * 6.0 / AMB_R, CL + (p[1] - CL) * 6.0 / AMB_R) for p in (p0, p1)]
        P.hull([(*p, z) for p in (p0, p1) for z in (z0, AISLE_EAVE)] + [(*p, z) for p in inner for z in (z0, AISLE_TOP)])
        P.window(p0, p1, 9.0, 18.5, 2.4)
    for p in outer[1:-1]:
        o = np.array(p) - (APSE_U, CL)
        P.pier(p, o, z0, (APSE_U, CL) + o / AMB_R * (APSE_R * np.cos(np.radians(18)) - 0.3))

    # annexes north of the choir: low chapels out to the transept's end, two stair turrets
    P.block(tu1 + 0.9, 78.3, av1, NORTH_END[0], z0, 13.5)
    P.block(78.3, 85.2, av1, NORTH_END[1], z0, 17.5)
    P.window((tu1 + 0.9, NORTH_END[0]), (78.3, NORTH_END[0]), 6.0, 10.5, 2.6)
    for a, b in ((78.3, 81.7), (81.7, 85.2)):
        P.window((a, NORTH_END[1]), (b, NORTH_END[1]), 7.0, 13.5, 2.2)
    for (cu, cv), r, top in (((73.0, av1 + 1.0), 1.6, 41.5), ((73.2, 24.6), 1.2, 37.0)):
        tur = [(cu + r * np.cos(t), cv + r * np.sin(t)) for t in np.radians(np.arange(0, 360, 45))]
        P.prism(tur, z0, top)
        P.hull([(u, v, top) for u, v in tur] + [(cu, cv, top + 3.0 + r)])

    # west of the south transept, beside where the nave's aisle stood: a chapel under three steep roofs, their
    # gables to the south (a window under each) and to the north
    (cu0, cu1), (cv0, cv1) = SW_CHAPEL_U, SW_CHAPEL_V
    lines = np.linspace(cu0, cu1, 4)
    P.block(cu0, cu1, cv0, cv1, z0, SW_CHAPEL_EAVE)
    for a, b in zip(lines[:-1], lines[1:]):
        P.gable(a, b, cv0, cv1, SW_CHAPEL_EAVE, SW_CHAPEL_RIDGE, along="v")
        P.window((a, cv0), (b, cv0), 8.5, 17.8, 2.6)
        P.window((b, cv1), (a, cv1), 8.5, 17.8, 2.6)
    for u in lines[:-1]:
        P.pier((u, cv0), (0, -1), z0, width=1.0, reach=1.1, top=SW_CHAPEL_EAVE + 0.8, pinnacle=3.0)
    for v in (cv0 + 0.6, (cv0 + cv1) / 2, cv1 - 0.6):
        P.pier((cu0, v), (-1, 0), z0, width=1.0, reach=1.0, top=SW_CHAPEL_EAVE + 0.8, pinnacle=3.0)
    mid = (cv0 + cv1) / 2
    P.window((cu0, cv1 - 1.0), (cu0, mid + 0.7), 9.5, 17.0, 2.4)
    P.window((cu0, mid - 0.7), (cu0, cv0 + 1.0), 9.5, 17.0, 2.4)
    # the corner between it, the transept and the cloister's west gallery
    P.block(cu1 - 0.9, CLOISTER_U[0] + 0.2, GARDEN_N - 2.6, cv0 + 0.5, z0, SW_CHAPEL_EAVE)

    # south of the choir, along the cloister garden: a chapel out to the garden, then a courtyard with the glass
    # Domcafé (one storey, a rounded front under a metal band) and a glass link to the chapter house
    P.block(tu1, 78.3, GARDEN_N, av0, z0, AISLE_EAVE)
    P.window((tu1 + 2.4, GARDEN_N), (78.3 - 0.6, GARDEN_N), 7.5, 18.0, 3.4)
    P.pier((78.3, GARDEN_N), (0, -1), z0, width=1.3, reach=1.8, top=AISLE_EAVE + 0.5, pinnacle=3.5)
    tur = [(72.6 + 1.3 * np.cos(t), -14.8 + 1.3 * np.sin(t)) for t in np.radians(np.arange(0, 360, 45))]
    P.prism(tur, z0, 38.0)
    P.hull([(u, v, 38.0) for u, v in tur] + [(72.6, -14.8, 42.0)])
    (fu0, fu1), fv = CAFE_U, CAFE_FRONT
    fr, fc = CAFE_R, CAFE_U[1] - CAFE_R
    glass, band = ground + CAFE_H, ground + CAFE_H + 0.6
    front = [(fc + fr * np.cos(t), fv + fr * np.sin(t)) for t in np.radians(np.linspace(180, 360, 9))]
    for k, wall in ((1.0, "dom_roof"), (1.04, "stone")):
        z_lo, z_hi = (z0, glass) if wall == "dom_roof" else (glass - 0.1, band)
        P.prism([(fc + (u - fc) * k, fv + (v - fv) * k) for u, v in front], z_lo, z_hi, wall=wall)
        P.block(fu0 - (k - 1) * 3, fu1 + (k - 1) * 3, fv, av0, z_lo, z_hi, wall=wall)
    P.block(fu1, 91.0, -15.7, av0, z0, glass - 0.6, wall="dom_roof")
    P.block(91.0, 97.5, -21.0, av0 + 0.5, z0, 17.5)
    P.gable(91.0, 97.5, -21.0, av0 + 0.5, 17.5, 21.6, along="v")
    P.window((91.0, -21.0), (97.5, -21.0), 6.0, 13.5, 2.6)
    return P


def cloister(ground: float) -> Parts:
    """The cloister (kloostergang) around the Pandhof garden: three galleries with lean-to roofs, low towards the
    garden; on the north side the garden meets the church. On the garden side (after a photo of the Pandhof): tall open pointed arches, each under a pointed gable
    (wimperg), a parapet along the eaves, and buttresses whose pinnacles rise above it."""
    P = Parts()
    z0 = ground - SINK
    (u0, u1), (v0, v1) = CLOISTER_U, CLOISTER_V          # the outside of the galleries
    w = CLOISTER_W
    gu0, gu1, gv0, gv1 = u0 + w, u1 - w, v0 + w, v1 - w   # the garden
    lo, hi = CLOISTER_EAVE
    # each gallery as (outer edge, inner edge) pairs of points; the corners go with the west and east ones
    galleries = [
        ((u0, v0), (u0, v1), (gu0, v0 + 0), (gu0, v1)),       # west: from the south side to the transept
        ((u1, v1), (u1, v0), (gu1, v1), (gu1, v0)),           # east: from the chapter house to the south side
        ((gu0, v0), (gu1, v0), (gu0, gv0), (gu1, gv0)),       # south
    ]
    for o0, o1, i0, i1 in galleries:
        P.hull([(*p, z) for p in (o0, o1) for z in (z0, hi)] + [(*p, z) for p in (i0, i1) for z in (z0, lo)])
    # the garden side: windows between buttresses
    sides = [((gu0, GARDEN_N), (gu0, gv0)), ((gu0, gv0), (gu1, gv0)), ((gu1, gv0), (gu1, gv1))]
    for a, b in sides:
        a, b = np.array(a), np.array(b)
        n = max(2, round(np.linalg.norm(b - a) / CLOISTER_BAY))
        d = (b - a) / n
        out = np.array([-d[1], d[0]]) / np.linalg.norm(d)        # into the garden: left of a -> b
        bay = np.linalg.norm(d)
        width = bay * 0.66
        spring = ground + CLOISTER_ARCH[1]
        apex = spring + width * 0.87
        u = d / bay
        for k in range(n):
            p, q = a + d * k, a + d * (k + 1)
            P.window(q, p, ground + CLOISTER_ARCH[0], spring, width)
            m = (p + q) / 2                       # the gable over the arch: a thin triangle in front of the wall
            tri = [m - u * width * 0.62, m + u * width * 0.62]
            P.hull([(*(e + out * t), z) for e in tri for t in (0.0, 0.3) for z in (apex - 0.9,)]
                   + [(*(m + out * t), apex + 1.6) for t in (0.0, 0.3)])
        # the parapet along the eaves (garden side)
        P.hull([(*(e + out * t), z) for e in (a, b) for t in (-0.1, 0.3) for z in (lo - 0.8, lo + 0.5)])
        for k in range(0, n + 1):
            P.pier(a + d * k, out, z0, width=0.8, reach=0.9, top=lo + 0.5, pinnacle=2.6)
    # the entrance from the Domplein (after a photo): a porch in the brick west wall, a pointed-arch door under a
    # pointed gable, a pinnacled buttress on either side
    g, f, half = CLOISTER_GATE, u0 - 1.0, 2.6
    P.block(f, u0 + 0.2, g - half, g + half, z0, ground + 7.2)
    P.hull([(u, v, ground + 6.8) for u in (f, u0) for v in (g - half + 0.2, g + half - 0.2)]
           + [(u, g, ground + 10.6) for u in (f, u0)])
    P.window((f, g + 1.5), (f, g - 1.5), ground, ground + 3.4, 2.6)
    for v in (g - half, g + half):
        P.pier((f, v), (-1, 0), z0, width=0.8, reach=0.6, top=ground + 8.6, pinnacle=2.6)
    return P


def nave(ground: float) -> Parts:
    """The nave as it stood until 1674: the high vessel with its roof up to the transept's ridge, aisles whose
    bays each have a gable of their own, buttresses with pinnacles, flying buttresses."""
    P = Parts()
    z0 = ground - SINK
    u0, u1 = NAVE_U
    vv0, vv1 = VESSEL_V
    av0, av1 = AISLE_V
    P.block(u0, u1, vv0, vv1, z0, EAVE)
    P.gable(u0, (TRANSEPT_U[0] + TRANSEPT_U[1]) / 2, vv0, vv1, EAVE, RIDGE, along="u")
    bay = (u1 - u0) / NAVE_BAYS
    lines = [u0 + k * bay for k in range(NAVE_BAYS + 1)]
    rise = bay / 2 * np.tan(np.radians(NAVE_GABLE))
    for vo, vi in ((av0, vv0), (av1, vv1)):
        sgn = -1 if vo < vi else 1
        P.block(u0, u1, min(vo, vi), max(vo, vi), z0, AISLE_EAVE)
        for a, b in zip(lines[:-1], lines[1:]):
            P.gable(a, b, min(vo, vi), max(vo, vi), AISLE_EAVE, AISLE_EAVE + rise, along="v")
            p, q = ((a, vo), (b, vo)) if sgn < 0 else ((b, vo), (a, vo))
            P.window(p, q, 9.0, 20.5, 3.8)                                   # aisle, up into its gable
            p, q = ((a, vi), (b, vi)) if sgn < 0 else ((b, vi), (a, vi))
            P.window(p, q, AISLE_EAVE + rise + 0.8, 35.0, 3.8)               # clerestory
        for u in lines[1:-1]:
            P.pier((u, vo), (0, sgn), z0, (u, vi - sgn * 0.3))
        # the west corners, beside the tower
        P.block(u0, u0 + 2.2, min(vo, vo + sgn * 2.2), max(vo, vo + sgn * 2.2), z0, AISLE_EAVE + 4)
        P.pinnacle(u0 + 1.1, vo + sgn * 1.1, AISLE_EAVE + 4, 1.6, 4.5)
    return P


def nave_footprint() -> Polygon:
    """The nave's outline with its piers (RD): trees in it are hidden while it is shown."""
    u0, u1 = NAVE_U
    return to_rd_poly(box(u0, AISLE_V[0] - PIER_OUT, u1, AISLE_V[1] + PIER_OUT))


def cloister_footprint() -> Polygon:
    """The cloister's galleries (RD): no trees grow in them."""
    (u0, u1), (v0, v1) = CLOISTER_U, CLOISTER_V
    w = CLOISTER_W
    return to_rd_poly(box(u0, v0, u1, v1).difference(box(u0 + w, v0 + w, u1 - w, v1 - w)))


def church_footprint() -> Polygon:
    """The church's outline as modelled (RD), for a check against 3DBAG."""
    from shapely.ops import unary_union
    tu0, tu1 = TRANSEPT_U
    parts = [box(tu0, TRANSEPT_V[0], tu1, TRANSEPT_V[1]), box(tu1, AISLE_V[0], APSE_U, AISLE_V[1]),
             Polygon(_ring(APSE_U, CL, AMB_R, AMB_SIDES)),
             box(SW_CHAPEL_U[0], SW_CHAPEL_V[0], tu0, SW_CHAPEL_V[1]),
             box(tu0 - 0.9, GARDEN_N - 2.6, CLOISTER_U[0] + 0.2, SW_CHAPEL_V[0] + 0.5),
             box(91.0, -21.0, 97.5, AISLE_V[0] + 0.5), box(tu1, GARDEN_N, 78.3, AISLE_V[0]),
             box(CAFE_U[0], CAFE_FRONT, 91.0, AISLE_V[0]),
             Polygon([(CAFE_U[1] - CAFE_R + CAFE_R * np.cos(t), CAFE_FRONT + CAFE_R * np.sin(t))
                      for t in np.radians(np.linspace(180, 360, 9))]),
             box(tu1 + 0.9, AISLE_V[1], 78.3, NORTH_END[0]),
             box(78.3, AISLE_V[1], 85.2, NORTH_END[1])]
    return to_rd_poly(unary_union(parts))


def rd_tris(P: Parts):
    """(n, 3, 3) RD triangles and the class name of each."""
    t = np.asarray(P.tris).reshape(-1, 3)
    return to_rd(t).reshape(-1, 3, 3), np.asarray(P.cls)


if __name__ == "__main__":
    import sys
    g = 5.25
    for name, P in (("church", domkerk(g)), ("nave", nave(g)), ("cloister", cloister(g))):
        print(f"{name}: {len(P.tris)} triangles", {c: int((np.asarray(P.cls) == c).sum()) for c in sorted(set(P.cls))})
        if len(sys.argv) > 1:  # a folder: write the triangles (axis frame) for a preview
            np.savez(f"{sys.argv[1]}/{name}.npz", tris=np.asarray(P.tris), cls=np.asarray(P.cls))
