# Development

Part of [Domstad.online](../README.md).


Requirements: Python 3.10+, Node 22.12+, about 5 GB of disk space (3 GB raw data, 2 GB built tiles) and, for the terrain stage of the tile build, about 10 GB of free memory.

## 1. Build the data

The tiles and transit data are not in the repo (`data/`, `web/public/tiles/` and `web/public/data/`
are git-ignored), so build them once. That takes about 45 minutes plus roughly 9 GB of downloads (the first fetch runs a good while longer: about 11,000 BGT and 3,200 AHN requests), and about 14 GB of memory for the tile build.

```sh
python3 -m venv .venv && .venv/bin/pip install pyproj shapely numpy scipy mapbox_earcut requests flatgeobuf tifffile imagecodecs
npm install                            # gltf-transform, for compression
cd pipeline
../.venv/bin/python fetch_3dbag.py
../.venv/bin/python fetch_bgt.py
../.venv/bin/python fetch_ahn.py       # elevation: AHN6 (2026) at 0.5 m, gaps from AHN5, 3.8 GB
../.venv/bin/python fetch_trees.py     # the municipal tree register, 20 MB
../.venv/bin/python fetch_ortho.py     # aerial photo for roof colours, 0.9 GB
../.venv/bin/python find_spires.py     # optional: review of the towers 3DBAG misses (data/build/spires/review.html);
                                       #    the chosen ones go into SPIRES in config.py, before build_tiles.py
../.venv/bin/python build_tiles.py --jobs 6   # 6 tiles at a time; about 40 minutes (the terrain comes first, in 2.5 km chunks: 13 minutes)
../.venv/bin/python build_lights.py    # -> web/public/data/lights.json: December lights on the Oudegracht and Nieuwegracht
../.venv/bin/python build_lamps.py     # -> web/public/data/lamps.json: street lamps (BGT lamp posts, 1,600 requests, and
                                       #    Rijkswaterstaat's lamp masts; 3 minutes)
../.venv/bin/python build_dom.py       # -> web/public/data/dom.json: the Dom tower's window niches and lantern, lit at night
node compress.mjs                      # -> web/public/tiles
# only the Dom tower mesh again: build_tiles.py --dom-only, then node compress.mjs dom.glb
#   (it also bakes the Domkerk and its nave, church.py: node compress.mjs domkerk.glb schip.glb)
# one tile again: build_tiles.py --only 19_20, then node compress.mjs 19_20_lod0.glb 19_20_lod1.glb b3_4.glb (b3_4 is the far block of 5 × 5 tiles it is in)
# only the far-view blocks again: build_tiles.py --far-only --jobs 4, then node compress.mjs $(ls ../data/build/tiles | grep '^b.*glb')
../.venv/bin/python build_transit.py   # -> web/public/data/transit.json, and the box into worker/wrangler.jsonc (BBOX)
../.venv/bin/python build_day.py       # -> data/out/ + web/public/data/day-YYYYMMDD.json, today + tomorrow
```

After a bake, `tools/backup_baked.sh` copies `web/public/tiles/` and `web/public/data/` to `data/baked/`
(`--restore` copies them back). With `data/` a link to a folder in iCloud, that and the raw downloads are the
off-machine copy; restoring is quicker than the 45-minute rebuild.

`build_day.py` reuses the GTFS zip that `build_transit.py` downloaded. Pass `--download` for a fresh
one, or dates (`build_day.py 20261224`) to bake specific days.

The scene area, origin and tile size are set in `pipeline/config.py`: the area is `HALF` metres out from the Dom on each
side (20 × 20 km by default; `UTRECHT_HALF=5000` builds 10 × 10 km into folders with a `-10km` suffix). Tiles are
numbered from a corner 10 km south-west of the Dom, so a tile keeps its name when the area changes
(the Dom is in `19_20`). If you change the area, `build_transit.py` writes the new lon/lat box into `BBOX` in
`worker/wrangler.jsonc`, the one place it is kept (the relay reads it from there): deploy the Worker, and pull and
restart the relay.

## 2. Run locally

```sh
cd web && npm install && npm run build      # the Worker serves web/dist
cd ../worker && npm install && npm run dev  # http://localhost:8787 (site + /api, local R2)
```

For hot reload, keep the Worker running and also run `npm run dev` in `web/` (Vite proxies `/api` to
port 8787).

The cron doesn't run by itself locally. Instead, `/api/vehicles.json` refreshes inline when the stored
copy is older than 150 s. To trigger the cron by hand, start the Worker with
`npx wrangler dev --test-scheduled` and run:

```sh
curl -X POST "http://localhost:8787/cdn-cgi/local/explorer/api/local/scheduled?worker=domstad-live" \
  -H 'content-type: application/json' -d '{"cron":"* * * * *"}'
```

Trains need a free key from [apiportal.ns.nl](https://apiportal.ns.nl) (subscribe to the Virtual Train API /
Ns-App product). Put `NS_API_KEY=...` in `worker/.dev.vars`. Without
it, buses still work.

To test with the relay instead (fresher positions, no NS key needed), run it in local mode and point
Vite at it. It serves `vehicles.json` and today's `day-*.json` from `web/public/data/` (built with
`build_day.py`, which adds the `rt` map the relay needs):

```sh
.venv/bin/pip install pyzmq                 # once
.venv/bin/python relay/relay.py --local     # http://localhost:8788/vehicles.json
cd web && VITE_DATA_BASE=http://localhost:8788 npm run dev
```

Stop the local relay before a production relay connects: NDOV allows one connection per stream.

## URL parameters

The address bar follows the view (`cam`, `v`, `seat`, `b`, `t`, `s`, `modes`, `line`, `nave`, and `hour` when
*live* is off), so a reload or the *Deel* button gives a link to the same scene.

| Parameter | Effect |
| --- | --- |
| `?hour=21.5` | fixed time of day instead of the real time |
| `?season=spring\|summer\|autumn\|winter\|snow` | fixed season |
| `?event=december\|nye\|kingsday\|none` | show a calendar event whatever the date: December lights, New Year's Eve (use with `?hour=`) or King's Day; `none`: no events |
| `?lang=nl\|en` | interface language (otherwise the browser's preference; the NL/EN toggle is remembered) |
| `?pixel=1` … `6` | pixel size (`1` = off, the default) |
| `?eco=0\|1\|2` | force an eco level for this visit (not remembered; no automatic eco mode): `1` Eco (30 fps, 1× resolution, no shadows, slower polling), `2` Eco 2 for really slow devices (also no anti-aliasing, pixel size 2, detailed tiles only close by, nearer fog, no fireworks, no headlight beams) |
| `?kiosk` | wall display: never goes idle |
| `?roofs=palette` | stylised roof colours instead of the aerial photo's |
| `?cam=x,y,z,targetX,targetZ` | starting camera position, in scene metres with the Dom as origin |
| `?v=<vehicle id>` | find and follow that vehicle once the live data is in |
| `?seat=driver\|left\|right` | with `?v=`: ride along in that vehicle's front car, from the driver's seat or a window seat |
| `?s=<stop name>` | open the departure board of a stop or station, e.g. `?s=Utrecht Centraal` |
| `?b=<tile>:<BAG id>` | select that building (links with the old 5 × 5 km tile names, like `4_3`, still open the same building) |
| `?t=<tile>:<tree number>` | select that tree (`<tile>:~<feature id>` for a tree only in the height data) |
| `?modes=bus,tram` | draw only those modes (`bus`, `tram`, `train`) |
| `?line=12` | draw only that line |
| `?nave=1` | show the Domkerk's nave as it stood until 1674 |
| `?lod0=800`, `?lod1=2000`, `?block=3000` | try other distances (metres, 200–8000) within which the detailed tiles, their simpler versions and the far-view blocks load |
| `?debug=1\|albedo\|noshadow\|disruption` | debug views; exposes `window.__u` (`disruption` adds a test railway fault) |

## Checks

GitHub runs these on every push to `develop` and on pull requests (`.github/workflows/ci.yml`); run them before a deploy:

```sh
cd web && npm run check && npm test && npm run build       # types, tests, production build
cd ../worker && npm run check && npm test                  # types, tests (GTFS-realtime decoding)
cd .. && pip install -r relay/requirements-dev.txt && python -m pytest relay/tests   # the relay's parsers
```

The tests cover what would break silently: the protobuf decoders of the Worker and the relay, the relay's KV6,
KV17, NS and departure-board parsing (fixtures in `relay/tests/fixtures/`, most trimmed from real NDOV messages), and the
share links (`web/src/lib/url.ts`).
