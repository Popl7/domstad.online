"""Download AHN elevation per 500 m tile at 0.5 m: AHN6 (2026 flight), gaps filled from AHN5.

  dtm: ground level (maaiveld), no data under buildings, water and bridges
  dsm: surface including bridges, buildings, trees and vehicles (highest point per cell)

Source: the AHN dataroom's Ellipsis Drive WCS (https://www.ahn.nl/dataroom). Only its WCS 1.0.0
GetCoverage works for this; 1.1.1 answers with all-NaN rasters. Responses are 2-band float32
GeoTIFFs (height, validity mask), at times wrapped in multipart/mixed.

Output: data/raw/ahn6/{dtm,dsm}/{i}_{j}.tif  (1000x1000 float32, metres NAP, NaN = no data,
row 0 at the tile's north edge)
"""
import io
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
import tifffile

from config import NX, NY, RAW, TILE, tile_bbox

OUT = RAW / "ahn6"
RES = 0.5
WCS = "https://api.ellipsis-drive.com/v3/ogc/wcs/"
SERVICES = {  # (AHN6, AHN5) Ellipsis map ids, from the dataroom
    "dsm": ("22f5740b-1276-42e0-9d2d-dd2a9745e928", "a4a8a27b-e36e-4dd5-a75b-f7b6c18d33ec"),
    "dtm": ("231a4c66-9de9-4f41-91af-e4e991df9160", "51e11c02-1065-463d-a0b0-263d80293b16"),
}
session = requests.Session()
_coverage = {}


def coverage_id(service: str) -> str:
    if service not in _coverage:
        r = session.get(WCS + service, params={"request": "getCapabilities", "version": "1.0.0"}, timeout=60)
        r.raise_for_status()
        _coverage[service] = re.search(r"<name>([0-9a-f-]{36})</name>", r.text).group(1)
    return _coverage[service]


def get(service: str, i: int, j: int) -> np.ndarray:
    x0, y0, x1, y1 = tile_bbox(i, j)
    n = int(TILE / RES)
    params = {
        "service": "WCS", "version": "1.0.0", "request": "GetCoverage", "coverage": coverage_id(service),
        "crs": "EPSG:28992", "bbox": f"{x0},{y0},{x1},{y1}", "width": n, "height": n, "format": "geotiff",
    }
    for attempt in range(5):
        try:
            r = session.get(WCS + service, params=params, timeout=180)
            r.raise_for_status()
            k = r.content.find(b"II*\x00")
            if k < 0:
                raise requests.RequestException(f"no TIFF in response: {r.content[:200]!r}")
            a = tifffile.TiffFile(io.BytesIO(r.content[k:])).asarray()
            break
        except (requests.RequestException, ValueError):
            if attempt == 4:
                raise
    a = (a[..., 0] if a.ndim == 3 else a).astype(np.float32)
    a[~np.isfinite(a) | (a < -50) | (a > 1000)] = np.nan
    if a.shape != (n, n):
        raise ValueError(f"unexpected shape {a.shape}")
    return a


def fetch(job):
    layer, i, j = job
    dest = OUT / layer / f"{i}_{j}.tif"
    if dest.exists():
        return layer, i, j, None
    ahn6, ahn5 = SERVICES[layer]
    a = get(ahn6, i, j)
    gap = np.isnan(a)
    filled = 0.0
    if gap.mean() > 0.002:  # AHN5 fills where AHN6 has no data (the DTM: under buildings and water in both)
        b = get(ahn5, i, j)
        use = gap & ~np.isnan(b)
        filled = use.mean()
        a[use] = b[use]
    dest.parent.mkdir(parents=True, exist_ok=True)
    tifffile.imwrite(dest, a, compression="zlib", predictor=True)
    return layer, i, j, (gap.mean(), filled)


def main():
    jobs = [(layer, i, j) for layer in ("dtm", "dsm") for i in range(NX) for j in range(NY)]
    with ThreadPoolExecutor(3) as ex:
        for layer, i, j, stats in ex.map(fetch, jobs):
            if stats:
                print(f"{layer} {i}_{j}: AHN6 empty {stats[0]:.1%}, filled from AHN5 {stats[1]:.1%}")
    print("done")


if __name__ == "__main__":
    main()
