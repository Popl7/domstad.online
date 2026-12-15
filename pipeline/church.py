"""The Domkerk and its lost nave (het schip), modelled from simple convex solids.

    python church.py [folder]   # triangle counts; with a folder, church.npz and nave.npz (axis frame) for a preview

Our own rough model: the dimensions were measured from the Netherlands3D Utrecht model and photos, and
checked against the 3DBAG footprint (pand DOMKERK_BAG_ID). No geometry was copied. The church stands in a frame
along its axis: u runs east along the axis from the Dom origin (OX, OY), v runs north across it, and z is m NAP.
The nave collapsed in the storm of 1 August 1674. It ran from the transept to a portal against the tower, with the
choir's high central vessel; its plan follows old floor plans (S. Muller Fz, De Dom, in Het Utrechts Archief, and
three others) and the nave's outline in the Domplein paving (BGT): seven bays, on each side an aisle and, beside the
three eastern bays, a second aisle and chapels (on the south two bays of them still stand, west of the transept).
The nave was never finished: a second aisle on the north along the western bays was begun but never built up (the
plans draw it dashed or in outline, one notes that the light parts were never finished): the aisle's wall stayed
blind, with the piers of the arcade that was to open it, and the outer wall stood only a few metres high.
Buttresses and flying buttresses. The cloister (kloostergang) around the Pandhof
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
# annexes (after 3DBAG): north of the choir out to the transept's end (v, east and west of u 78.3); the glass
# Domcafé south of the choir (its rounded front)
NORTH_END = (30.0, 29.4)
CAFE_U, CAFE_FRONT, CAFE_R, CAFE_H = (78.3, 88.4), -17.5, 3.05, 3.6
# west of the south transept, still standing: the first two bays of the nave's south chapel row (HUA plan s, t), under
# a tracery parapet, each bay under a low hipped roof (after photos); its third bay fell with the nave
SW_CHAPEL_U, SW_CHAPEL_V = (45.7, TRANSEPT_U[0]), (-18.4, -7.0)
SW_CHAPEL_EAVE = AISLE_EAVE
PARAPET, HIP = 1.2, 3.0
# the nave (after the old floor plans and the Domplein paving): from its west front, about 4 m from the tower's east
# face (TOWER_EAST) and joined to it by a portal, to the transept in NAVE_BAYS bays. South: one aisle out to NAVE_SOUTH,
# beside the eastern bays (from CHAPEL_ROW_U) a second aisle and chapels out to SW_CHAPEL_V[0], with the inner pier
# line SOUTH_PIERS. North, the same: the outer edges of the aisle (full length), and beside the eastern bays the
# second aisle and the chapels (their inner pier line and outer wall; along the western bays the outer wall was
# begun, in two heights (NORTH_START), and the paving runs on there)
NAVE_U = (13.0, TRANSEPT_U[0])
NAVE_BAYS = 7
TOWER_EAST = 9.2
NAVE_SOUTH = -7.0
SOUTH_PIERS = -13.1
NAVE_NORTH = (18.75, 24.5, 29.5)
CHAPEL_ROW_U = NAVE_U[0] + (NAVE_U[1] - NAVE_U[0]) / NAVE_BAYS * (NAVE_BAYS - 3)
NAVE_GABLE = 50.0                    # degrees: the pitch of the south aisle bays' own roofs
# m NAP: the north chapels' outer wall along the western bays, begun and never finished: up to about the built
# chapels' window sills along the three bays next to them, only a low course along the westernmost bay and the west end
NORTH_START = (10.0, 7.2)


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

    def parapet(self, ring, z, h=PARAPET, t=0.3):
        """A parapet along a closed outline (u, v): a thin band on the outside of each edge from z to z + h, a
        small pinnacle on each corner."""
        ring = [np.asarray(q, float) for q in ring]
        c = np.mean(ring, axis=0)
        for a, b in zip(ring, ring[1:] + ring[:1]):
            d = (b - a) / np.linalg.norm(b - a)
            n = np.array([d[1], -d[0]])
            if np.dot(n, (a + b) / 2 - c) < 0:
                n = -n
            self.hull([(*(q + n * o), zz) for q in (a, b) for o in (0.05, -t) for zz in (z - 0.3, z + h)], roof="stone")
        for q in ring:
            self.pinnacle(q[0], q[1], z + h, 0.7, 1.6)

    def chapels(self, lines, v0, v1, z0, eave):
        """A row of chapels from u lines[0] to lines[-1]: a block behind a parapet, each bay under a hipped roof of its
        own, its ridge along v (after an aerial photo of the two that still stand)."""
        u0, u1 = lines[0], lines[-1]
        self.block(u0, u1, v0, v1, z0, eave)
        for a, b in zip(lines[:-1], lines[1:]):
            half = (b - a) / 2 - 0.4
            m = (a + b) / 2
            self.hull([(u, v, eave) for u in (a + 0.4, b - 0.4) for v in (v0 + 0.4, v1 - 0.4)]
                      + [(m, v, eave + HIP) for v in (v0 + 0.4 + half, v1 - 0.4 - half)])
        self.parapet([(u0, v0), (u1, v0), (u1, v1), (u0, v1)], eave)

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
    P.block(tu1, 78.3, av1, NORTH_END[0], z0, 13.5)
    P.block(78.3, 85.2, av1, NORTH_END[1], z0, 17.5)
    P.window((tu1 + 0.9, NORTH_END[0]), (78.3, NORTH_END[0]), 6.0, 10.5, 2.6)
    for a, b in ((78.3, 81.7), (81.7, 85.2)):
        P.window((a, NORTH_END[1]), (b, NORTH_END[1]), 7.0, 13.5, 2.2)
    for (cu, cv), r, top in (((73.0, av1 + 1.0), 1.6, 41.5), ((73.2, 24.6), 1.2, 37.0)):
        tur = [(cu + r * np.cos(t), cv + r * np.sin(t)) for t in np.radians(np.arange(0, 360, 45))]
        P.prism(tur, z0, top)
        P.hull([(u, v, top) for u, v in tur] + [(cu, cv, top + 3.0 + r)])

    # west of the south transept: the two bays of the nave's south chapel row that still stand, behind a parapet; two tall windows to the south (after a photo), slender buttresses between them
    (cu0, cu1), (cv0, cv1) = SW_CHAPEL_U, SW_CHAPEL_V
    e = SW_CHAPEL_EAVE
    P.chapels((cu0, 52.1, cu1), cv0, cv1, z0, e)
    piers = (46.0, 52.3, 57.3)
    for u in piers:
        P.pier((u, cv0), (0, -1), z0, width=0.9, reach=0.7, top=e + PARAPET + 0.2, pinnacle=2.0)
    for a, b in zip(piers[:-1], piers[1:]):
        P.window((a + 0.45, cv0), (b - 0.45, cv0), 10.5, 18.1, 3.9)
        P.window((b - 0.45, cv1), (a + 0.45, cv1), 10.5, 18.1, 3.9)
    mid = (cv0 + cv1) / 2
    P.window((cu0, cv1 - 0.5), (cu0, mid + 0.4), 10.5, 18.6, 3.4)
    P.window((cu0, mid - 0.4), (cu0, cv0 + 0.5), 10.5, 18.6, 3.4)
    for v in (cv0 + 0.5, cv1 - 0.5):
        P.pier((cu0, v), (-1, 0), z0, width=0.9, reach=0.7, top=e + PARAPET + 0.2, pinnacle=2.0)
    # a brick ruin between it and the cloister's west wall, its top sloping down to the cloister
    ru0, ru1 = cu1 - 0.9, CLOISTER_U[0] + 0.2
    P.hull([(u, v, z) for v in (GARDEN_N - 2.6, cv0 + 0.5)
            for u, z in ((ru0, z0), (ru0, e + PARAPET), (ru1, z0), (ru1, CLOISTER_EAVE[1]))], roof="stone")
    # stubs of the nave's walls on the transept's west face: the north chapels' walls, the arcades
    for v, w in ((NAVE_NORTH[1], 2.1), (NAVE_NORTH[2] - 0.35, 2.3)):
        P.hull([(u, vv, z) for vv in (v - w / 2, v + w / 2)
                for u, z in ((tu0 + 0.3, z0), (tu0 + 0.3, e + PARAPET), (tu0 - 2.8, z0), (tu0 - 2.8, e - 4.0))],
               roof="stone")
    for v in (NAVE_NORTH[0], vv1, vv0):
        P.block(tu0 - 1.0, tu0 + 0.3, v - 0.6, v + 0.6, z0, AISLE_EAVE - 2.0)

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
    """The nave as it stood until 1674: the high vessel with its roof up to the transept's ridge and a west gable
    between two stair turrets, a low portal to the tower. On each side an aisle whose western bays each have a gable
    of their own, and beside the eastern bays a second aisle and chapels behind a parapet (on the south the third bay
    of the row that still stands, on the north with the north portal). Along the north's western bays the start of
    the second aisle: a blind wall with half-columns, a low outer wall. Buttresses with pinnacles, flying
    buttresses."""
    P = Parts()
    z0 = ground - SINK
    u0, u1 = NAVE_U
    vv0, vv1 = VESSEL_V
    n_in, n_mid, n_out = NAVE_NORTH
    e = SW_CHAPEL_EAVE
    lines = list(np.linspace(u0, u1, NAVE_BAYS + 1))
    nw = NAVE_BAYS - 3                                     # the western bays: one aisle on the south
    bay = lines[1] - lines[0]
    rise = bay / 2 * np.tan(np.radians(NAVE_GABLE))
    clerestory = AISLE_EAVE + rise + 0.8

    # the vessel: west gable with a great window, clerestory, two stair turrets; the portal to the tower
    P.block(u0, u1, vv0, vv1, z0, EAVE)
    P.gable(u0, (TRANSEPT_U[0] + TRANSEPT_U[1]) / 2, vv0, vv1, EAVE, RIDGE, along="u")
    P.window((u0, vv1 - 1.5), (u0, vv0 + 1.5), 24.0, 37.0, 6.0)
    for a, b in zip(lines[:-1], lines[1:]):
        P.window((a, vv0), (b, vv0), clerestory, 35.0, 3.8)
        P.window((b, vv1), (a, vv1), clerestory, 35.0, 3.8)
    for v in (vv0, vv1):
        tur = [(u0 + 0.4 + 1.8 * np.cos(t), v + 1.8 * np.sin(t)) for t in np.radians(np.arange(0, 360, 45))]
        P.prism(tur, z0, EAVE + 3.0)
        P.hull([(u, vv, EAVE + 3.0) for u, vv in tur] + [(u0 + 0.4, v, EAVE + 9.0)])
    P.block(TOWER_EAST, u0, vv0 + 1.5, vv1 - 1.5, z0, AISLE_EAVE)
    P.parapet([(TOWER_EAST, vv0 + 1.5), (u0, vv0 + 1.5), (u0, vv1 - 1.5), (TOWER_EAST, vv1 - 1.5)], AISLE_EAVE)
    P.window((TOWER_EAST, vv0 + 1.5), (u0, vv0 + 1.5), ground, ground + 4.5, 2.6)
    P.window((u0, vv1 - 1.5), (TOWER_EAST, vv1 - 1.5), ground, ground + 4.5, 2.6)

    # south: the aisle, its western bays each under a gable of its own, buttresses and flying buttresses
    P.block(u0, u1, NAVE_SOUTH, vv0, z0, AISLE_EAVE)
    for a, b in zip(lines[:nw], lines[1:nw + 1]):
        P.gable(a, b, NAVE_SOUTH, vv0, AISLE_EAVE, AISLE_EAVE + rise, along="v")
        P.window((a, NAVE_SOUTH), (b, NAVE_SOUTH), 9.0, 20.5, 3.8)
    for u in lines[1:nw]:
        P.pier((u, NAVE_SOUTH), (0, -1), z0, (u, vv0 + 0.3))
    P.window((u0, vv0 - 0.8), (u0, NAVE_SOUTH + 0.8), 9.0, 18.0, 3.4)
    P.block(u0, u0 + 2.2, NAVE_SOUTH - 2.2, NAVE_SOUTH, z0, AISLE_EAVE + 4)
    P.pinnacle(u0 + 1.1, NAVE_SOUTH - 1.1, AISLE_EAVE + 4, 1.6, 4.5)
    # beside the eastern bays a lean-to, then the second aisle and chapels: the bay that fell (the two east of it still
    # stand, in the church), tall buttresses on its inner pier line with flying buttresses
    P.hull([(u, v, z) for u in (lines[nw], u1) for v, z in ((NAVE_SOUTH, z0), (NAVE_SOUTH, AISLE_EAVE),
                                                              (vv0, z0), (vv0, AISLE_TOP))])
    cu0, (cv0, cv1) = SW_CHAPEL_U[0], SW_CHAPEL_V
    P.chapels((lines[nw], cu0), cv0, cv1, z0, e)
    for u in (lines[nw] + 0.5, cu0):
        P.pier((u, cv0), (0, -1), z0, width=0.9, reach=0.7, top=e + PARAPET + 0.2, pinnacle=2.0)
    P.window((lines[nw] + 0.95, cv0), (cu0 - 0.45, cv0), 10.5, 18.1, 3.9)
    mid = (cv0 + cv1) / 2
    P.window((lines[nw], cv1 - 0.5), (lines[nw], mid + 0.4), 10.5, 18.6, 3.4)
    P.window((lines[nw], mid - 0.4), (lines[nw], cv0 + 0.5), 10.5, 18.6, 3.4)
    for u in lines[nw:-1]:
        P.pier((u, SOUTH_PIERS), (0, -1), z0, (u, vv0 + 0.3), reach=1.5)

    # north: the aisle, its western bays each under a gable of its own. The second aisle and chapels planned along
    # them were begun, not finished: the aisle's outer wall is blind, the piers of the arcade that was to open it
    # standing out as half-columns, and the chapels' outer wall stands only in two heights (NORTH_START), with stubs
    # of its buttresses, closed to the west (after a 3D reconstruction of the nave and the Domplein paving)
    P.block(u0, u1, vv1, n_in, z0, AISLE_EAVE)
    for a, b in zip(lines[:nw], lines[1:nw + 1]):
        P.gable(a, b, vv1, n_in, AISLE_EAVE, AISLE_EAVE + rise, along="v")
    for u in lines[1:nw]:
        col = [(u + 0.5 * np.cos(t), n_in + 0.25 + 0.5 * np.sin(t)) for t in np.radians(np.arange(0, 360, 45))]
        P.prism(col, z0, AISLE_EAVE - 2.5)
        P.block(u - 0.65, u + 0.65, n_in, n_in + 0.9, AISLE_EAVE - 2.5, AISLE_EAVE - 2.0, roof="stone")
    P.window((u0, n_in - 0.8), (u0, vv1 + 0.8), 9.0, 18.0, 3.4)
    P.block(u0, u0 + 2.2, n_in, n_in + 2.2, z0, AISLE_EAVE + 4)
    P.pinnacle(u0 + 1.1, n_in + 1.1, AISLE_EAVE + 4, 1.6, 4.5)
    t = 1.0                                                # the unfinished walls' thickness
    hi, lo = NORTH_START
    P.block(lines[1], lines[nw], n_out - t, n_out, z0, hi, roof="stone")
    P.block(u0, lines[1], n_out - t, n_out, z0, lo, roof="stone")
    P.block(u0, u0 + t, n_in, n_out, z0, lo, roof="stone")
    for u in lines[1:nw]:
        P.block(u - 0.45, u + 0.45, n_out, n_out + 0.7, z0, hi + 0.5, roof="stone")
    P.block(u0, u0 + 1.6, n_out - t, n_out + 0.7, z0, lo + 0.3, roof="stone")
    # beside the eastern bays a lean-to, then the second aisle and chapels behind a parapet (HUA plan p, q, r), a
    # window to each bay and the north portal in the middle one (q); tall buttresses on the chapels' inner wall with
    # flying buttresses, slender ones on the outer wall
    east = lines[nw:]
    P.hull([(u, v, z) for u in (east[0], u1) for v, z in ((n_in, z0), (n_in, e), (vv1, z0), (vv1, AISLE_TOP))])
    P.chapels(east, n_in, n_out, z0, e)
    for a, b in zip(east[:-1], east[1:]):
        P.window((b - 0.45, n_out), (a + 0.45, n_out), 10.5, 18.1, 3.9)
    P.window((east[2], n_out), (east[1], n_out), ground, ground + 4.5, 2.6)
    for u in east[1:-1]:
        P.pier((u, n_out), (0, 1), z0, width=0.9, reach=0.7, top=e + PARAPET + 0.2, pinnacle=2.0)
    for u in east[:-1]:
        P.pier((u, n_mid), (0, 1), z0, (u, vv1 - 0.3), reach=1.5)
    P.window((east[0], n_out - 0.5), (east[0], n_mid + 0.4), 10.5, 18.6, 3.4)
    P.window((east[0], n_mid - 0.4), (east[0], n_in + 0.5), 10.5, 18.6, 3.4)
    P.block(east[0], east[0] + 2.2, n_out, n_out + 2.2, z0, e + 4)
    P.pinnacle(east[0] + 1.1, n_out + 1.1, e + 4, 1.6, 4.5)
    return P


def nave_footprint() -> Polygon:
    """The nave's outline with its piers (RD): trees in it are hidden while it is shown."""
    from shapely.ops import unary_union
    u1 = NAVE_U[1]
    return to_rd_poly(unary_union([box(TOWER_EAST, NAVE_SOUTH - PIER_OUT, u1, NAVE_NORTH[2] + 2.2),
                                   box(CHAPEL_ROW_U, SW_CHAPEL_V[0] - 0.7, SW_CHAPEL_U[0], NAVE_SOUTH)]))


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
             box(tu1, AISLE_V[1], 78.3, NORTH_END[0]),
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
