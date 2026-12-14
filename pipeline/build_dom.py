"""The Dom tower's lit windows: the set-back faces of the tower model.

    python build_dom.py

The Dom is floodlit at night and the light is brightest deep in its window niches and in the open
lantern. A wall face of the model counts as set back when it lies INSET metres or more behind the main
wall of its side at its height (the back of a niche), or when much of a fan of rays out of it (a cone
around its normal) hits the tower again close by (the sides of a niche, the inside of the lantern);
dom_parts.py finds them (build_tiles.py colours the same faces brown). The inside of the open lantern
(faces turned to the axis) is lit by a lamp hanging in it. Writes web/public/data/dom.json (scene
metres, cm): {"tris": [x, y, z, x, y, z, x, y, z, ...], "lantern": [x, y_bottom, y_top, z]}, each
triangle pushed LIFT out along its normal so it draws over the tile's own copy of the face.
Uses the same fit as build_tiles.py, so it matches the baked tower.
"""
import json
import sys

import numpy as np

import build_tiles as bt
import dom_parts as dp
from build_tiles import GROUND_BASE
from config import DOM_BAG_ID, OUT_DATA

LIFT = 0.04      # m out along the normal, to draw over the tile's own copy of the face


def main():
    buildings = bt.load_buildings()
    b = next((b for v in buildings.values() for b in v if b["id"] == DOM_BAG_ID), None)
    if b is None:
        sys.exit("the Dom (BAG %s) is not in the 3DBAG data" % DOM_BAG_ID)
    rd = bt.fit_dom(b)
    tris = bt.to_scene(rd.reshape(-1, 3), -GROUND_BASE).reshape(-1, 3, 3)

    n, area, cen, _ = dp.geometry(tris)
    keep, why = dp.set_back(tris)
    sel = tris[keep] + n[keep][:, None, :] * LIFT
    print(f"Dom: {len(tris)} triangles, {len(keep)} set back {why} ({area[keep].sum():.0f} m²)")

    OUT_DATA.mkdir(parents=True, exist_ok=True)
    path = OUT_DATA / "dom.json"
    # the lamp in the lantern: on the axis, over the height of its arches (the tallest stretch above
    # dp.LANTERN_Y - 5 m with no vertex: only the pillars span it)
    ys = np.unique(np.round(tris[:, :, 1].reshape(-1), 2))
    ys = ys[ys > dp.LANTERN_Y - 5]
    g = int(np.argmax(np.diff(ys)))
    axis = cen[:, [0, 2]].mean(axis=0)
    lantern = [round(float(axis[0]), 2), round(float(ys[g]), 2), round(float(ys[g + 1]), 2), round(float(axis[1]), 2)]
    print(f"lantern: x {lantern[0]}, y {lantern[1]}..{lantern[2]}, z {lantern[3]}")
    path.write_text(json.dumps({"tris": [round(float(x), 2) for x in sel.reshape(-1)], "lantern": lantern},
                               separators=(",", ":")))
    print(f"-> {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
