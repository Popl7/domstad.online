"""Download current BGT ground polygons from the PDOK OGC API, per 500 m tile.

Output: data/raw/bgt/{collection}/{i}_{j}.json  (list of GeoJSON features, RD New)
"""
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import requests

from config import BGT_COLLECTIONS, NX, NY, PDOK_BGT, RAW, tile_bbox

OUT = RAW / "bgt"
RD = "http://www.opengis.net/def/crs/EPSG/0/28992"
TODAY = date.today().isoformat() + "T00:00:00Z"
session = requests.Session()


def fetch(job):
    coll, i, j = job
    dest = OUT / coll / f"{i}_{j}.json"
    if dest.exists():
        return 0
    x0, y0, x1, y1 = tile_bbox(i, j)
    url = f"{PDOK_BGT}/collections/{coll}/items"
    params = {
        "f": "json",
        "limit": 1000,
        "bbox": f"{x0},{y0},{x1},{y1}",
        "bbox-crs": RD,
        "crs": RD,
        "datetime": TODAY,
    }
    feats = []
    while url:
        for attempt in range(4):
            try:
                r = session.get(url, params=params, timeout=60)
                r.raise_for_status()
                break
            except requests.RequestException:
                if attempt == 3:
                    raise
        d = r.json()
        for f in d["features"]:
            p = f["properties"]
            if p.get("eind_registratie") is None and f.get("geometry"):
                feats.append({"geometry": f["geometry"], "properties": slim(p)})
        url = next((l["href"] for l in d.get("links", []) if l["rel"] == "next"), None)
        params = None  # the next link already carries the query
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(feats))
    return len(feats)


KEEP = ("functie", "fysiek_voorkomen", "plus_fysiek_voorkomen", "type", "relatieve_hoogteligging", "lokaal_id")


def slim(p):
    return {k: p.get(k) for k in KEEP if p.get(k) is not None}


def main():
    jobs = [(c, i, j) for c in BGT_COLLECTIONS for i in range(NX) for j in range(NY)]
    total = 0
    with ThreadPoolExecutor(8) as ex:
        for n, job in zip(ex.map(fetch, jobs), jobs):
            total += n
            if n:
                print(f"{job[0]:24s} {job[1]}_{job[2]}: {n}")
    print(f"done, {total} new features")


if __name__ == "__main__":
    main()
