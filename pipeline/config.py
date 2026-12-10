"""Shared settings for the Utrecht low-poly build pipeline.

Coordinates: RD New (EPSG:28992) metres. The scene origin is the Domtoren.
Scene axes (three.js, y-up):  x = rdX - OX,  y = height,  z = -(rdY - OY)
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
BUILD = ROOT / "data" / "build"
OUT_TILES = ROOT / "web" / "public" / "tiles"
OUT_DATA = ROOT / "web" / "public" / "data"

# Scene origin: Domtoren (RD New)
OX, OY = 136780.0, 455850.0

# Covered area: 5 x 5 km centred on the Dom (centre + ring)
HALF = 2500.0
BBOX = (OX - HALF, OY - HALF, OX + HALF, OY + HALF)  # xmin, ymin, xmax, ymax

TILE = 500.0
NX = int((BBOX[2] - BBOX[0]) // TILE)
NY = int((BBOX[3] - BBOX[1]) // TILE)

# Ground model: real heights from AHN (terrain.py), as metres NAP minus GROUND_BASE, the ground
# at the Dom, so y = 0 is street level in the centre. Buildings keep their 3DBAG heights.
GROUND_BASE = 5.8

# Surface classes, encoded in the _ATTR vertex attribute; the client's shader
# maps class -> colour from a palette uniform (so season/time can recolour).
CLS = {
    "earth": 0,
    "road": 1,
    "paving": 2,
    "green": 3,
    "water": 4,
    "quay": 5,
    "rail": 6,
    "bridge": 7,
    "roof": 8,
    "wall": 9,
    "cycle": 10,
    "unpaved": 11,
    "busway": 12,
    "yard": 13,
    "roof_flat": 14,
    "wall2": 15,  # alternate wall colour, chosen per building in the shader
    "stone": 16,  # the Dom tower model (no lit windows)
    "crown": 17,  # broadleaf tree crowns: bare in winter
    "conifer": 18,  # evergreen crowns
    "trunk": 19,
}

# The Dom tower: its 3DBAG block is replaced by a detailed model (pipeline/assets/domtoren.stl,
# z-up, arbitrary units), scaled to the real height and fitted onto the 3DBAG footprint.
DOM_BAG_ID = "0344100000039864"
DOM_MODEL = ROOT / "pipeline" / "assets" / "domtoren.stl"
DOM_HEIGHT = 112.32    # m above street level (3DBAG's lidar misses the lantern tip: 104.3)
DOM_ROT_OFFSET = 0.0   # degrees, on top of the fit; the model's passage (its y axis) runs east-west
# Neighbours that took the tower's height from the lidar: a 12 m2 sliver on its corner is dropped
# (the model covers it); two houses whose LoD2.2 roofs spike to 48-78 m keep their LoD1.2 block,
# which stands at the 70th-percentile roof height
DOM_EXTRA_HIDE = ["0344100000051237"]
DOM_BLOCKS = ["0344100000005581", "0344100000039778"]

# Infi's office: the top floor of the taller south end of the long office strip along the tracks
# (Arthur van Schendelstraat 500-850, one BAG pand). It is cut out of the building as a piece of its
# own (selectable, outlined in orange in the client): everything of the building inside `area` (RD,
# the south end's footprint grown 0.5 m, so the step walls up from the 15.0 m roofs next to it are in)
# and above `floor` (m NAP; the top floor runs 15.3-18.6, the rooftop structure up to 24.9).
INFI = {
    "bag": "0344100000035083",
    "key": "infi",
    "area": [(136659.7, 454695.9), (136624.3, 454733.7), (136638.7, 454747.3), (136674.1, 454709.5)],
    "floor": 15.3,
}

PDOK_BGT = "https://api.pdok.nl/lv/bgt/ogc/v1"
BGT_COLLECTIONS = [
    "wegdeel",
    "ondersteunendwegdeel",
    "waterdeel",
    "ondersteunendwaterdeel",
    "begroeidterreindeel",
    "onbegroeidterreindeel",
    "overbruggingsdeel",
]
DAG_INDEX = "https://data.3dbag.nl/v20250903/tile_index.fgb"
# Aerial photo for roof colours (fetch_ortho.py): PDOK 8 cm spring flight, resampled per tile
ORTHO_LAYER = "2025_orthoHR"
ORTHO_PX = 2000  # pixels per 500 m tile side: 25 cm, plenty for one colour per roof
GTFS_STATIC = "https://gtfs.ovapi.nl/nl/gtfs-nl.zip"


def tile_of(x_rd: float, y_rd: float):
    i = int((x_rd - BBOX[0]) // TILE)
    j = int((y_rd - BBOX[1]) // TILE)
    if 0 <= i < NX and 0 <= j < NY:
        return i, j
    return None


def tile_bbox(i: int, j: int):
    x0 = BBOX[0] + i * TILE
    y0 = BBOX[1] + j * TILE
    return (x0, y0, x0 + TILE, y0 + TILE)
