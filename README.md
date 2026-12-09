# Domstad Live

**A low-poly 3D Utrecht with live buses, trams and trains — [domstad.online](https://domstad.online)**

![Utrecht Centraal with a live bus selected](docs/screenshot-bus.png)

Every building in a 5 × 5 km square around the Dom tower, rendered in a pixelated low-poly style,
with public transport moving through it in (near) real time. Inspired by
[helsinki.catjam.fi](https://helsinki.catjam.fi).

- **Live vehicles**: buses and trains at their realtime positions, smoothly interpolated along their
  route. Trips without realtime data (such as the U-OV trams) follow the timetable and are drawn paler.
- **Click anything**: a vehicle shows line, destination, operator and delay, with an option to follow it.
  A building shows its construction year, height and roof type, with a link to the BAG viewer.
- **Time and seasons**: the sun follows the real time of day (or untick *live* and pick an hour),
  windows light up at night, and the palette follows the current season (snow via `?season=snow`).

Controls: drag to pan, right-drag to rotate, scroll to zoom, click for info, *Dom* to reset the view.

<img src="docs/screenshot-day.png" width="49%" alt="Daytime view"> <img src="docs/screenshot-night.png" width="49%" alt="Night view with lit windows">

## How it works

| Part | What it does |
| --- | --- |
| **City** | [3DBAG](https://3dbag.nl) buildings (LoD2.2 near, LoD1.2 far) and [PDOK BGT](https://www.pdok.nl) ground (roads, water, green, cycle paths), baked offline into 100 static 500 m tiles (`.glb`, meshopt-compressed). Heights come from [AHN](https://www.ahn.nl): the ground follows the real terrain (sunken wharves, embankments), bridges and viaducts lie at their measured height, and each canal has its own water level. Roofs take their real colour from the PDOK aerial photo ([Beeldmateriaal Nederland](https://www.beeldmateriaal.nl), 2025, 8 cm), one per building and one per large flat roof (`?roofs=palette` for the stylised colours). |
| **Live positions** | A Cloudflare Worker cron refreshes every 30 s (twice per once-a-minute cron run, `REFRESHES_PER_MINUTE`): the NS Virtual Train API (trains) each time, OVapi GTFS-realtime (buses) at most every 2 minutes (see Known gaps). It filters them to the scene and writes `vehicles.json` to R2. Visitors poll that file every 10 s and never call OVapi or NS directly. `src.ov.lag` in the file is how old the newest bus fix was when it was fetched. |
| **Timetable** | A nightly GitHub Action bakes today's and tomorrow's timetable for the scene (`day-YYYYMMDD.json`) and uploads it to R2. Buses, trams and trains drive along their trip by the timetable, shifted by the delay their realtime position shows, so they move smoothly between fixes. Trains are matched to their trip by train number; a train without a matching trip keeps moving at its reported speed. |
| **Client** | Svelte 5 + [Threlte](https://threlte.xyz) (three.js). Tiles stream in by distance. A palette shader handles season and time of day, [suncalc](https://github.com/mourner/suncalc) places the sun, and the optional pixel look (`?pixel=`) comes from a low device-pixel ratio + `image-rendering: pixelated`. |

```text
pipeline/   Python + Node bake: fetch_3dbag.py, fetch_bgt.py, fetch_ahn.py, fetch_ortho.py, terrain.py, build_tiles.py, compress.mjs,
            build_transit.py, build_day.py (daily timetable); settings in config.py
web/        Svelte/Threlte app (static build -> web/dist)
worker/     Cloudflare Worker: serves web/dist, cron -> R2 vehicles.json, /api/* fallback
.github/    workflows/daily-timetable.yml: build_day.py -> R2, every night
tools/      ndov_probe.py: measures NDOV realtime (KV6, NS GPS) against the live site (needs pyzmq)
docs/       screenshots
```

## Development

Requirements: Python 3.10+, Node 22.12+, and about 1 GB of disk space for the raw data.

### 1. Build the data

The tiles and transit data are not in the repo (`data/`, `web/public/tiles/` and `web/public/data/`
are git-ignored), so build them once. That takes about 10 minutes plus roughly 1 GB of downloads.

```sh
python3 -m venv .venv && .venv/bin/pip install pyproj shapely numpy scipy mapbox_earcut requests flatgeobuf tifffile imagecodecs
npm install                            # gltf-transform, for compression
cd pipeline
../.venv/bin/python fetch_3dbag.py
../.venv/bin/python fetch_bgt.py
../.venv/bin/python fetch_ahn.py       # elevation, 135 MB
../.venv/bin/python fetch_ortho.py     # aerial photo for roof colours, 72 MB
../.venv/bin/python build_tiles.py
node compress.mjs                      # -> web/public/tiles
../.venv/bin/python build_transit.py   # -> web/public/data/transit.json (prints the Worker BBOX)
../.venv/bin/python build_day.py       # -> data/out/ + web/public/data/day-YYYYMMDD.json, today + tomorrow
```

`build_day.py` reuses the GTFS zip that `build_transit.py` downloaded. Pass `--download` for a fresh
one, or dates (`build_day.py 20261224`) to bake specific days.

The scene area, origin and tile size are set in `pipeline/config.py`. If you change the area, copy the
`worker BBOX` line printed by `build_transit.py` into `worker/wrangler.jsonc`.

### 2. Run locally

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

### URL parameters

| Parameter | Effect |
| --- | --- |
| `?hour=21.5` | fixed time of day instead of the real time |
| `?season=spring\|summer\|autumn\|winter\|snow` | fixed season |
| `?pixel=1` … `6` | pixel size (`1` = off, the default) |
| `?cam=x,y,z,targetX,targetZ` | camera position, in scene metres with the Dom as origin |
| `?debug=1\|albedo\|noshadow` | debug views; exposes `window.__u` |

## Deploy

The site runs on Cloudflare's free plan: a Worker for the site and cron, and an R2 bucket served at
`data.domstad.online` for the live data.

### One-time setup

1. **Domain**: add `domstad.online` to Cloudflare (*Add a domain* → Free plan), set the two Cloudflare
   nameservers at the registrar, and wait until the zone shows *Active*.
2. **R2 bucket**: create it before the first deploy, because the cron writes to it.
   ```sh
   cd worker
   npx wrangler r2 bucket create domstad-live-data
   npx wrangler r2 bucket cors set domstad-live-data --file r2-cors.json
   ```
   Then go to Dashboard → R2 → `domstad-live-data` → Settings → Custom Domains and add
   `data.domstad.online`.
3. **First timetable**: upload today's bundle so the site works before the Action has run.
   ```sh
   npx wrangler r2 object put domstad-live-data/day-YYYYMMDD.json \
     --file ../data/out/day-YYYYMMDD.json --content-type application/json --remote
   ```
4. **GitHub Action**: add the repository secrets `CLOUDFLARE_API_TOKEN` (a token with
   *Workers R2 Storage: Edit*) and `CLOUDFLARE_ACCOUNT_ID`. Then run
   *Actions → daily timetable → Run workflow* once to check it. After that it runs every night at 01:20 UTC.
5. **Trains** (optional): `npx wrangler secret put NS_API_KEY`.

### Every release

```sh
cd web && npm run build && cd ../worker && npx wrangler deploy
```

The production build reads the live data from `VITE_DATA_BASE` (`https://data.domstad.online`, set in
`web/.env.production`), straight from R2 with no Worker requests. If that fails, it falls back to the
Worker's `/api/` routes.

Free-plan budget: the cron uses 1,440 Worker runs a day (about 3–8 ms CPU each). Visitor traffic
goes to static assets and R2.

## Known gaps

- The U-OV trams (lines 20, 21 and 22) are not in the OVapi realtime feed, so they run on the
  timetable only.
- Some realtime trips (for example lines 7 and 27, at times) have trip ids that aren't in the static
  GTFS. Those vehicles glide straight between their fixes and can pause until the next fix arrives.
- U-OV buses report their position about every 15 s, so a bus can be off by a few seconds' driving;
  there is no Dutch equivalent of Helsinki's once-a-second feed.
- OVapi has no API key and no documented limit, but answers HTTP 429 to every other request even at
  one a minute. The Worker therefore asks at most every 2 minutes (conditionally), so bus positions
  are 2–3 minutes old. On a 429 it backs off (Retry-After, otherwise 1, 2, 4, 5 minutes) and keeps
  the last good positions for up to 10 minutes. NDOV's KV6 stream has no such limit and is ~10 s
  fresh for Connexxion and Qbuzz (`tools/ndov_probe.py`), but needs an always-on subscriber.

## Data and credits

- Buildings: © [3DBAG](https://3dbag.nl) (CC BY 4.0)
- Ground: BGT © [PDOK](https://www.pdok.nl) / Kadaster (CC0)
- Buses and trams: [OVapi](https://ovapi.nl) / NDOV Loket
- Trains: [NS API](https://apiportal.ns.nl)
