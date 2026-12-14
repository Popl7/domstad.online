"""The towers and spires 3DBAG misses, for review (#63).

    python find_spires.py [--jobs 6]

Looks at every 3DBAG building in the area for a peak in the AHN6 surface that its model misses (spires.py) and
writes data/build/spires/review.html: a card per candidate with the AHN around it (the footprint in white, the
missing part outlined, the fitted tower in red), its height profile, and a link to the building on the local
site. Tick the real towers there; the page writes the config.SPIRES entries to paste into config.py. Also prints
the tiles holding the buildings in config.SPIRES, for build_tiles.py --only.
"""
import argparse
import base64
import html
import json
import struct
import zlib

import numpy as np
from pyproj import Transformer

import build_tiles
import spires
from config import BUILD, LANDMARKS, SPIRES

OUT = BUILD / "spires"
CTX = {}
WGS = Transformer.from_crs("EPSG:28992", "EPSG:4326", always_xy=True)
SITE = "http://localhost:5173/"


def png(rgb: np.ndarray) -> bytes:
    """An RGB uint8 image (h, w, 3) as a PNG."""
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[r].tobytes() for r in range(h))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


# heights from low to high: dark blue, teal, yellow, white
RAMP = np.array([[20, 30, 70], [30, 120, 140], [240, 210, 60], [255, 255, 255]], float)


def heatmap(d: np.ndarray, lo: float, hi: float) -> np.ndarray:
    t = np.nan_to_num(np.clip((d - lo) / max(hi - lo, 1e-6), 0, 1)) * (len(RAMP) - 1)  # (no data: black, below)
    k = np.minimum(t.astype(int), len(RAMP) - 2)
    f = (t - k)[..., None]
    rgb = RAMP[k] * (1 - f) + RAMP[k + 1] * f
    rgb[~np.isfinite(d)] = 0
    return rgb.astype(np.uint8)


def card(t, b, p: spires.Peak, s: spires.Spire | None, top: float):
    """The review card of one candidate (an HTML string)."""
    win, d = p.win, p.win.d
    g = b["ground"]
    lo = float(np.nanpercentile(d, 5)) if np.isfinite(d).any() else g
    img = base64.b64encode(png(heatmap(d, lo, p.peak))).decode()
    h, w = d.shape
    x0, y0 = win.gx[0, 0], win.gy[0, 0]

    def pts(xy):
        return " ".join(f"{(x - x0) / spires.PX + 0.5:.1f},{(y0 - y) / spires.PX + 0.5:.1f}" for x, y in xy)
    outline = "".join(f'<polygon points="{pts(np.asarray(q.exterior.coords))}" class="foot"/>'
                      for q in build_tiles.polygons(spires.footprint(b["foot"])))
    rows, cols = np.nonzero(p.region)
    region = "".join(f'<rect x="{c}" y="{r}" width="1" height="1" class="miss"/>' for r, c in zip(rows, cols))
    fitted = ""
    if s is not None:
        fitted = f'<polygon points="{pts(s.shaft)}" class="fit"/>'
        ax, ay = s.apex
        fitted += f'<circle cx="{(ax - x0) / spires.PX + 0.5:.1f}" cy="{(y0 - ay) / spires.PX + 0.5:.1f}" r="0.8" class="apex"/>'
    plan = (f'<svg viewBox="0 0 {w} {h}" class="plan"><image href="data:image/png;base64,{img}" width="{w}" '
            f'height="{h}"/>{region}{outline}{fitted}</svg>')

    # the profile: cross-section area against height above the ground, and the fit
    prof = ""
    if s is not None and len(s.levels):
        H, W = 160, 120
        y_lo, y_hi = min(s.base, top) - g - 2, s.peak - g + 2
        a_hi = max(float(s.areas.max()), 1.0)

        def yy(z):
            return H - (z - y_lo) / (y_hi - y_lo) * H
        line = " ".join(f"{a / a_hi * W:.1f},{yy(z - g):.1f}" for z, a in zip(s.levels, s.areas))
        marks = "".join(f'<line x1="0" x2="{W}" y1="{yy(z - g):.1f}" y2="{yy(z - g):.1f}" class="{c}"/>'
                        f'<text x="{W + 3}" y="{yy(z - g) + 3:.1f}">{z - g:.0f} {lbl}</text>'
                        for z, c, lbl in ((top, "model", "3DBAG"), (s.top, "fit", "shaft"), (s.peak, "fit", "peak")))
        prof = (f'<svg viewBox="-2 -4 {W + 70} {H + 8}" class="prof"><polyline points="{line}" class="area"/>'
                f'{marks}</svg>')
    c = spires.footprint(b["foot"]).centroid
    lon, lat = WGS.transform(c.x, c.y)
    opts = SPIRES.get(b["id"], {})
    sides = opts.get("sides", 4)
    name = html.escape(opts.get("name", ""))
    fit_txt = (f"shaft to {s.top - g:.1f} m, point {s.peak - g:.1f} m" if s else "no fit")
    return f"""
<div class="card" data-id="{b['id']}">
  <div class="pics">{plan}{prof}</div>
  <div class="info">
    <label><input type="checkbox" class="pick" {'checked' if b['id'] in SPIRES else ''}> <b>{b['id']}</b></label>
    <div>built {b.get('year') or '?'} · 3DBAG {top - g:.1f} m · AHN {p.peak - g:.1f} m (+{p.excess:.1f}) ·
      {p.area:.0f} m² · spill {p.spill:.2f}</div>
    <div>fit: {fit_txt}</div>
    <div><input class="name" placeholder="name" value="{name}">
      <select class="sides"><option {'selected' if sides == 4 else ''}>4</option><option {'selected' if sides == 8 else ''}>8</option></select> sides</div>
    <div><a href="{SITE}?b={t[0]}_{t[1]}:{b['id']}" target="_blank">on the site</a> ·
      <a href="https://www.openstreetmap.org/?mlat={lat:.6f}&mlon={lon:.6f}#map=19/{lat:.6f}/{lon:.6f}" target="_blank">OSM</a> ·
      <a href="https://www.google.com/maps/@{lat:.6f},{lon:.6f},120a,35y,0h,60t/data=!3m1!1e3" target="_blank">3D</a></div>
  </div>
</div>"""


def look(t):
    """The candidates of tile t: [(excess, card html)], and the ids of SPIRES that are no candidate (now)."""
    out, lost = [], []
    for b in CTX["buildings"].get(t, []):
        if b["id"] in LANDMARKS or not b["lod0"]:
            continue
        top = max(r[:, 2].max() for _, rings in b["lod0"] for r in rings)
        foot = spires.footprint(b["foot"])
        if foot.is_empty:
            continue
        p = spires.peak_region(foot, top)
        chosen = b["id"] in SPIRES
        if p is None or not (p.candidate or chosen):
            continue
        if chosen and not p.candidate:
            lost.append(b["id"])
        opts = SPIRES.get(b["id"], {})
        s = spires.fit(foot, top, opts.get("sides", 4), opts.get("peak"), p, opts.get("width"))
        out.append((p.excess, card(t, b, p, s, top)))
    return out, lost


PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Spires 3DBAG misses: review</title>
<style>
body {{ font: 13px system-ui, sans-serif; margin: 16px; background: #f4f4f2; }}
.card {{ display: flex; gap: 12px; background: #fff; margin: 8px 0; padding: 8px; border-radius: 6px; }}
.pics {{ display: flex; gap: 8px; align-items: flex-start; }}
.plan {{ width: 260px; image-rendering: pixelated; background: #000; }}
.prof {{ width: 190px; }}
.foot {{ fill: none; stroke: #fff; stroke-width: 0.6; }}
.miss {{ fill: none; stroke: #ff00ff; stroke-width: 0.15; }}
.fit {{ fill: none; stroke: #e0201c; stroke-width: 0.7; }}
.apex {{ fill: #e0201c; }}
.prof .area {{ fill: none; stroke: #334; stroke-width: 1.2; }}
.prof line.model {{ stroke: #2a7; stroke-dasharray: 3 2; }}
.prof line.fit {{ stroke: #e0201c; }}
.prof text {{ font-size: 9px; }}
.info div {{ margin: 4px 0; }}
textarea {{ width: 100%; height: 160px; font: 12px ui-monospace, monospace; }}
</style></head><body>
<h1>Spires and towers 3DBAG misses ({n} candidates)</h1>
<p>A peak in the AHN6 surface inside a building, at least {min_excess:.0f} m above its 3DBAG model, {a0:.0f}–{a1:.0f} m²,
nothing as high just outside it. White: the footprint; magenta: the missing part; red: the fitted tower and its point.
Tick the real towers (not antennas, cranes or trees), choose 8 sides for an octagonal spire, and paste the block below
over <code>SPIRES</code> in <code>pipeline/config.py</code>.</p>
{lost}
<textarea id="out" readonly></textarea>
{cards}
<script>
const out = document.getElementById('out');
function update() {{
  const lines = [...document.querySelectorAll('.card')].filter((c) => c.querySelector('.pick').checked).map((c) => {{
    const name = c.querySelector('.name').value.replace(/"/g, ''), sides = c.querySelector('.sides').value;
    return `    "${{c.dataset.id}}": {{"name": "${{name}}"${{sides === '8' ? ', "sides": 8' : ''}}}},`;
  }});
  out.value = `SPIRES: dict[str, dict] = {{\\n${{lines.join('\\n')}}\\n}}`;
}}
document.addEventListener('input', update);
update();
</script>
</body></html>
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=6)
    args = ap.parse_args()
    buildings = build_tiles.load_buildings()
    CTX["buildings"] = buildings
    tiles = sorted(buildings)
    found, lost = [], []
    import multiprocessing as mp
    with mp.get_context("fork").Pool(args.jobs) as pool:
        for n, (cards, gone) in enumerate(pool.imap_unordered(look, tiles, chunksize=4), 1):
            found += cards
            lost += gone
            if n % 100 == 0:
                print(f"{n}/{len(tiles)} tiles, {len(found)} candidates", flush=True)
    found.sort(key=lambda c: -c[0])
    note = (f"<p><b>In SPIRES but no candidate now</b> (the data changed?): {', '.join(lost)}</p>" if lost else "")
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "review.html"
    path.write_text(PAGE.format(n=len(found), min_excess=spires.MIN_EXCESS, a0=spires.AREA[0], a1=spires.AREA[1],
                                lost=note, cards="".join(c for _, c in found)))
    print(f"{len(found)} candidates -> {path}")
    where = sorted({f"{t[0]}_{t[1]}" for t, bl in buildings.items() for b in bl if b["id"] in SPIRES})
    if where:
        print(f"tiles with SPIRES: build_tiles.py --only {','.join(where)}  (then --far-only)")
    print(json.dumps({"candidates": len(found), "spires": len(SPIRES)}))


if __name__ == "__main__":
    main()
