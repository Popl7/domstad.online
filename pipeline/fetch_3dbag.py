"""Download the 3DBAG CityJSON tiles that intersect the scene bbox."""
from concurrent.futures import ThreadPoolExecutor

import flatgeobuf as fgb
import requests

from config import BBOX, DAG_INDEX, RAW

OUT = RAW / "3dbag"


def fetch(url: str) -> str:
    dest = OUT / url.rsplit("/", 1)[1]
    if dest.exists() and dest.stat().st_size > 0:
        return f"cached {dest.name}"
    r = requests.get(url, timeout=120)
    r.raise_for_status()
    dest.write_bytes(r.content)
    return f"got    {dest.name} ({len(r.content) // 1024} KB)"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    idx = fgb.load_http(DAG_INDEX, bbox=BBOX)
    urls = [f["properties"]["cj_download"] for f in idx["features"]]
    print(f"{len(urls)} 3DBAG tiles intersect the bbox")
    with ThreadPoolExecutor(8) as ex:
        for msg in ex.map(fetch, urls):
            print(msg)


if __name__ == "__main__":
    main()
