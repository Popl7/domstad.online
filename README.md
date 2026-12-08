# utrecht-poly

Low-poly 3D Utrecht with live buses and trains, in the spirit of helsinki.catjam.fi.

- **City**: 3DBAG buildings (LoD2.2 near, LoD1.2 far) + PDOK BGT ground (roads, water, green, cycle paths),
  baked into 100 static 500 m tiles (`.glb`, meshopt) covering 5 × 5 km around the Dom.
- **Live**: OVapi GTFS-realtime (bus/tram) + NS Virtual Train API (trains), proxied by a Cloudflare
  Worker that filters to the scene and edge-caches for 10 s.
- **Client**: Svelte 5 + Threlte (three.js). Tile streaming by distance, palette shader (season/time),
  sun from suncalc, lit windows at night, pixel look via low DPR + `image-rendering: pixelated`.

```
pipeline/   Python + Node bake: fetch_3dbag.py, fetch_bgt.py, build_tiles.py, compress.mjs, build_transit.py
web/        Svelte/Threlte app (static build -> web/dist)
worker/     Cloudflare Worker: serves web/dist + /api/vehicles
```

## Build the data (once, ~5 min + downloads ≈ 900 MB raw)

```sh
python3 -m venv .venv && .venv/bin/pip install pyproj shapely numpy mapbox_earcut requests flatgeobuf
npm install                       # gltf-transform for compression
cd pipeline
../.venv/bin/python fetch_3dbag.py
../.venv/bin/python fetch_bgt.py
../.venv/bin/python build_tiles.py
node compress.mjs                 # -> web/public/tiles
../.venv/bin/python build_transit.py   # -> web/public/data/transit.json (prints the Worker BBOX)
```

Scene area, origin and tile size live in `pipeline/config.py`. If you change the area, copy the
`worker BBOX` line printed by `build_transit.py` into `worker/wrangler.jsonc`.

## Run locally

```sh
cd web && npm install && npm run build      # wrangler serves web/dist
cd ../worker && npm install && npm run dev  # http://localhost:8787 (site + /api)
# or, for hot reload: keep the worker running and `npm run dev` in web/ (proxies /api to :8787)
```

Trains need a free key from https://apiportal.ns.nl (subscribe to the Virtual Train API / Ns-App product):
put `NS_API_KEY=...` in `worker/.dev.vars`; in production `npx wrangler secret put NS_API_KEY`.

## Deploy

```sh
cd web && npm run build && cd ../worker && npx wrangler deploy
```

## URL parameters

`?hour=21.5` (fixed time) · `?season=spring|summer|autumn|winter|snow` · `?pixel=1` (off) – `6` ·
`?cam=x,y,z,targetX,targetZ` (scene metres, origin = Dom) · `?debug=1|albedo|noshadow` (exposes `window.__u`).

## Notes / known gaps

- U-OV trams (lines 20/21/22) are not published in the OVapi realtime feed; they're in the static data,
  so a schedule-based fallback is the next step.
- OVapi rate-limits aggressive polling (HTTP 429). The Worker edge-caches and serves the last good
  positions when upstream fails.
- Data: © 3DBAG (CC BY 4.0) · BGT © PDOK/Kadaster (CC0) · OVapi / NDOV · NS.
