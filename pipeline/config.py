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

# Ground model: the city is flattened to y = 0 (each building is shifted so its
# maaiveld sits on 0); water is sunk so canals get visible quay walls.
WATER_Y = -1.6
RAISED_Y = 6.0  # per BGT relatieve_hoogteligging step (viaducts)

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
