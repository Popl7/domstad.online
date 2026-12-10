"""Download the municipal tree register (Gemeente Utrecht, bomenkaart 2026, CC BY 4.0).

Layer 0 holds park and street trees, layer 1 trees in woodland plantings. Points carry species,
planting year and neighbourhood (buurt) and district (wijk), but no height or crown size: those come from
AHN (trees.py). The owner field is left out: every tree in the register is municipal.

Output: data/raw/trees/bomen.json  [{"x", "y", "layer", "nr", "sci", "nl", "genus", "year", "buurt", "wijk"}]
"""
import json

import requests

from config import BBOX, RAW

FS = "https://services-eu1.arcgis.com/SMnoOtmU2UWf0vRp/arcgis/rest/services/bomenkaart_2026/FeatureServer"
FIELDS = "Boomnummer,Wetenschap,Nederlands,Legenda,plantjaar,Buurtnaam,Wijknaam"
PAGE = 2000  # the service's maxRecordCount
OUT = RAW / "trees" / "bomen.json"


def layer(n: int) -> list[dict]:
    out, offset = [], 0
    session = requests.Session()
    while True:
        r = session.get(f"{FS}/{n}/query", params={
            "where": "1=1", "geometry": ",".join(str(v) for v in BBOX), "geometryType": "esriGeometryEnvelope",
            "inSR": 28992, "outSR": 28992, "outFields": FIELDS, "orderByFields": "OBJECTID",
            "resultOffset": offset, "resultRecordCount": PAGE, "f": "json",
        }, timeout=120)
        r.raise_for_status()
        d = r.json()
        if "error" in d:
            raise RuntimeError(d["error"])
        for f in d["features"]:
            a, g = f["attributes"], f.get("geometry")
            if not g:
                continue
            out.append({
                "x": round(g["x"], 2), "y": round(g["y"], 2), "layer": n, "nr": a["Boomnummer"],
                "sci": a["Wetenschap"], "nl": a["Nederlands"], "genus": a["Legenda"], "year": a["plantjaar"],
                "buurt": (a["Buurtnaam"] or "").strip() or None, "wijk": (a["Wijknaam"] or "").strip() or None,
            })
        if not d.get("exceededTransferLimit") and len(d["features"]) < PAGE:
            return out
        offset += len(d["features"])


def main():
    trees = layer(0) + layer(1)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(trees, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(trees)} trees -> {OUT}")


if __name__ == "__main__":
    main()
