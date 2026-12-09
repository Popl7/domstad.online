"""Download AHN elevation (PDOK WCS) per 500 m tile at 1 m resolution.

  dtm: ground level (maaiveld), no data under buildings, water and bridges
  dsm: surface including bridges, buildings, trees and vehicles

Output: data/raw/ahn/{dtm,dsm}/{i}_{j}.tif  (float32 GeoTIFF, metres NAP)
"""
from concurrent.futures import ThreadPoolExecutor

import requests

from config import NX, NY, RAW, tile_bbox

OUT = RAW / "ahn"
WCS = "https://service.pdok.nl/rws/ahn/wcs/v1_0"
session = requests.Session()


def fetch(job):
    layer, i, j = job
    dest = OUT / layer / f"{i}_{j}.tif"
    if dest.exists():
        return 0
    x0, y0, x1, y1 = tile_bbox(i, j)
    params = [
        ("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"),
        ("coverageId", f"{layer}_05m"), ("format", "image/tiff"),
        ("subset", f"x({x0},{x1})"), ("subset", f"y({y0},{y1})"), ("scaleFactor", "0.5"),
    ]
    for attempt in range(4):
        try:
            r = session.get(WCS, params=params, timeout=120)
            r.raise_for_status()
            if not r.headers.get("content-type", "").startswith("image/tiff"):
                raise requests.RequestException(f"unexpected {r.headers.get('content-type')}")
            break
        except requests.RequestException:
            if attempt == 3:
                raise
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(r.content)
    return len(r.content)


def main():
    jobs = [(layer, i, j) for layer in ("dtm", "dsm") for i in range(NX) for j in range(NY)]
    with ThreadPoolExecutor(6) as ex:
        total = sum(ex.map(fetch, jobs))
    print(f"done, {total / 1e6:.0f} MB new")


if __name__ == "__main__":
    main()
