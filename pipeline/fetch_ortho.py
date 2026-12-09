"""Download the PDOK aerial photo (Beeldmateriaal Nederland, CC-BY 4.0) per 500 m tile.

Used by build_tiles.py to give each building its real roof colour.
Output: data/raw/ortho/{i}_{j}.jpg  (RD New, north up, covering tile_bbox(i, j))
"""
from concurrent.futures import ThreadPoolExecutor

import requests

from config import NX, NY, ORTHO_LAYER, ORTHO_PX, RAW, tile_bbox

OUT = RAW / "ortho"
WMS = "https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0"
session = requests.Session()


def fetch(job):
    i, j = job
    dest = OUT / f"{i}_{j}.jpg"
    if dest.exists():
        return 0
    x0, y0, x1, y1 = tile_bbox(i, j)
    params = {
        "service": "WMS", "version": "1.3.0", "request": "GetMap", "styles": "",
        "layers": ORTHO_LAYER, "crs": "EPSG:28992", "bbox": f"{x0},{y0},{x1},{y1}",
        "width": ORTHO_PX, "height": ORTHO_PX, "format": "image/jpeg",
    }
    for attempt in range(4):
        try:
            r = session.get(WMS, params=params, timeout=120)
            r.raise_for_status()
            if not r.headers.get("content-type", "").startswith("image/"):
                raise requests.RequestException(r.text[:200])
            break
        except requests.RequestException:
            if attempt == 3:
                raise
    dest.write_bytes(r.content)
    return len(r.content)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    jobs = [(i, j) for i in range(NX) for j in range(NY)]
    with ThreadPoolExecutor(4) as ex:
        total = sum(ex.map(fetch, jobs))
    print(f"{len(jobs)} tiles, {total / 1048576:.0f} MB downloaded -> {OUT}")


if __name__ == "__main__":
    main()
