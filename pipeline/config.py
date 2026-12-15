"""Shared settings for the Utrecht low-poly build pipeline.

Coordinates: RD New (EPSG:28992) metres. The scene origin is the Domtoren.
Scene axes (three.js, y-up):  x = rdX - OX,  y = height,  z = -(rdY - OY)
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"

# Scene origin: Domtoren (RD New)
OX, OY = 136780.0, 455850.0

# Covered area: a square centred on the Dom, 2 * HALF on a side: 20 x 20 km by default (the most there is:
# MAX_HALF). Another size (UTRECHT_HALF=5000 for 10 x 10 km, 2500 for 5 x 5 km) builds into folders of its
# own (data/build-10km, web/public/tiles-10km, web/public/data-10km, data/out-10km), next to the default
# ones; move them into web/public to show them (the client reads /tiles and /data). The raw downloads are
# shared: they are named by tile.
DEFAULT_HALF = 10000.0
HALF = float(os.environ.get("UTRECHT_HALF", DEFAULT_HALF))
BBOX = (OX - HALF, OY - HALF, OX + HALF, OY + HALF)  # xmin, ymin, xmax, ymax
SUFFIX = "" if HALF == DEFAULT_HALF else f"-{round(2 * HALF / 1000)}km"
BUILD = ROOT / "data" / f"build{SUFFIX}"
OUT_TILES = ROOT / "web" / "public" / f"tiles{SUFFIX}"
OUT_DATA = ROOT / "web" / "public" / f"data{SUFFIX}"

TILE = 500.0
BLOCK = 5  # tiles per side of a far-view block (LOD2): 2.5 km; 20 x 20 km is 8 x 8 blocks
# Tiles are numbered from a fixed corner, 10 km south-west of the Dom (the largest area planned: 20 x 20 km),
# so a tile keeps its name whatever HALF is. Its edges lie on the Dom's 500 m grid.
MAX_HALF = 10000.0
AX, AY = OX - MAX_HALF, OY - MAX_HALF
I0, J0 = int((BBOX[0] - AX) // TILE), int((BBOX[1] - AY) // TILE)
NX = int((BBOX[2] - BBOX[0]) // TILE)
NY = int((BBOX[3] - BBOX[1]) // TILE)
TILES = [(i, j) for i in range(I0, I0 + NX) for j in range(J0, J0 + NY)]
# the ground of a tile is cut into cells on this grid (a corner of the 5 x 5 km area; build_tiles.subdivide)
CELL_ORIGIN = (OX - 2500.0, OY - 2500.0)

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
    "dom_niche": 20,  # the Dom tower's window niches: brown
    "dom_rail": 21,   # its two balconies: lighter than the walls
    "dom_roof": 22,   # its spire: dark grey (and the cross)
    "dom_gold": 23,   # the ball on the spire
    # trees where the Domkerk's nave stood (church.py): drawn as crown / conifer / trunk (cls - 7), hidden
    # while the nave is shown
    "crown_nave": 24,
    "conifer_nave": 25,
    "trunk_nave": 26,
    "car": 27,        # parked cars (cars.py): body and roof, in the car's own colour (_roof)
    "car_glass": 28,  # their windows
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
# The Domkerk: its 3DBAG block is replaced by our own model (church.py, domkerk.glb), and the nave that
# collapsed in 1674 is a mesh of its own (schip.glb), shown on request; its info row is NAVE_ID. The cloister
# (kloostergang.glb, not in 3DBAG) is one too, with its own info row
DOMKERK_BAG_ID = "0344100000069167"
NAVE_ID = "schip"
NAVE_BUILT = 1480
NAVE_TREES = 5.0   # m: trees this close to the nave (crown edge to its outline) are hidden while it is shown
CLOISTER_ID = "kloostergang"
CLOISTER_BUILT = 1390
# buildings drawn as meshes of their own, not in the tiles or the far blocks
LANDMARKS = {DOM_BAG_ID, DOMKERK_BAG_ID}
# Towers and spires 3DBAG misses (spires.py), chosen from find_spires.py's review (data/build/spires/review.html):
# BAG id -> {"name": for the reader, "sides": 4 (a pyramid, the default) or 8 (an octagonal spire),
# "peak": m NAP, where the AHN misses the top, "width": m, a slender mast to the peak instead of a fitted tower}.
# build_tiles.py puts the tower fitted to the AHN on the building.
SPIRES: dict[str, dict] = {
    "0353100000007975": {"name": "Gerbrandytoren, IJsselstein", "width": 3.0},  # the steel mast on its concrete tower
    "0331100000251904": {"name": "Nicolaaskerk, Benschop"},
    "0331100000251263": {"name": "Sint-Victor, Benschop"},
    "0310100000665469": {"name": "Oosterlichtkerk, Bilthoven"},
    "0311100000002557": {"name": "Kasteel Nijenrode, its tower, Breukelen"},
    "0311100000005695": {"name": "Pieterskerk, Breukelen"},
    "0311100000006940": {"name": "Sint-Johanneskerk, Breukelen"},
    "0311100000006979": {"name": "church, Straatweg, Breukelen"},
    "0312100000005221": {"name": "church, Stationsweg, Bunnik"},
    "0344100000061373": {"name": "Onze Lieve Vrouw ten Hemelopneming, De Meern"},
    "0344100000019378": {"name": "chapel of Kasteel de Haar, Haarzuilens"},
    "0321100000006826": {"name": "Onze Lieve Vrouw ten Hemelopneming, Houten"},
    "0321100000006718": {"name": "Pleinkerk, Houten"},
    "0353100000018336": {"name": "Sint-Nicolaasbasiliek, IJsselstein"},
    "0333100000016928": {"name": "Maria-Hemelvaartkerk, Maarssen"},
    "0333100000018737": {"name": "Sint-Pancratius, Maarssen"},
    "0310100000660351": {"name": "church, Dorpsweg, Maartensdijk"},
    "0356100000079618": {"name": "Hervormde Kerk, Nieuwegein"},
    "0356100000083786": {"name": "Sint-Barbarakerk, Nieuwegein"},
    "0356100000070858": {"name": "Sint-Nicolaaskerk, Nieuwegein"},
    "0312100000004703": {"name": "Sint-Nicolaaskerk, Odijk"},
    "0333100000017589": {"name": "church, Tienhoven"},
    "0344100000054180": {"name": "Catharijnekerk, Utrecht"},
    "0344100000060298": {"name": "Geertekerk, Utrecht"},
    "0344100000012229": {"name": "Gertrudiskathedraal, Utrecht"},
    "0344100000027479": {"name": "Jacobikerk, Utrecht"},
    "0344100000003044": {"name": "Sint-Martinuskerk, Utrecht"},
    "0344100000055150": {"name": "Wilhelminakerk, Utrecht"},
    "0344100000008973": {"name": "Willibrordkerk, Utrecht"},
    "0344100000021649": {"name": "former Monicakerk, Utrecht"},
    "0344100000005128": {"name": "former church, Adelaarstraat, Utrecht"},
    "0344100000022459": {"name": "Sint-Willibrordkerk, Vleuten"},
    "0310100000670299": {"name": "Hervormde Kerk, Westbroek"},
    "0355100000739989": {"name": "Oude Kerk, its tower, Zeist"},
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


def in_area(i: int, j: int) -> bool:
    return I0 <= i < I0 + NX and J0 <= j < J0 + NY


def tile_of(x_rd: float, y_rd: float):
    i = int((x_rd - AX) // TILE)
    j = int((y_rd - AY) // TILE)
    return (i, j) if in_area(i, j) else None


def tile_bbox(i: int, j: int):
    x0 = AX + i * TILE
    y0 = AY + j * TILE
    return (x0, y0, x0 + TILE, y0 + TILE)
