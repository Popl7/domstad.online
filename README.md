# Domstad Live

**A low-poly 3D Utrecht with live buses, trams and trains — [domstad.online](https://domstad.online)**

I saw [helsinki.catjam.fi](https://helsinki.catjam.fi), a live low-poly 3D Helsinki, and wondered whether I could make
that for Utrecht. With Claude Code I built a proof of concept (3DBAG buildings and live buses and trains); it worked and
looked good, and I could not find a similar live map for a Dutch city, so I kept going. Almost all of the code was written
with Claude, with me steering, testing and deciding.

![A live bus selected near Vredenburg, with its route and next stops](docs/screenshot-bus.png)

Every building in a 20 × 20 km square around the Dom tower (10 km out on each side: Utrecht, Zeist, Nieuwegein, De Bilt, Maarssen, Houten and the land between), rendered in a pixelated low-poly style,
with public transport moving through it in (near) real time.

- **Live vehicles**: buses and trains at their realtime positions, smoothly interpolated along their
  route. Trips without realtime data (such as the U-OV trams) follow the timetable; their panel and the status line
  say so.
- **Railway disruptions**: NS faults, engineering works and calamities around Utrecht. The affected
  track glows on the map (red for a fault, orange for works), and a line in the panel opens the list
  with what is going on, why and until when (`?debug=disruption` adds a test fault).
- **Click anything**: a vehicle shows line, destination, operator and delay, with an option to follow it.
  Its route is drawn as a dashed line in the line's colour, with a disc at every stop (the part already
  driven fades to grey) and its next stops with expected times.
  A building shows its addresses (looked up live in the BAG), construction year, height and roof type,
  with a link to the BAG viewer.
- **Departure boards**: every stop and station has a sign; click it for its next departures with live
  delays, platforms and a countdown (on the train boards: NS's own delays, platforms and cut routes).
- **Ride along**: pick a seat (left, driver, right) in a vehicle's front car and ride with it.
- **The Dom**: a detailed model of the tower in its real colours, floodlit at night, and the Domkerk with
  its cloister; a button in their cards brings back the nave that collapsed in 1674 (`?nave=1`).
- **Other visitors**: everyone else looking at the city right now circles the Dom as a pigeon.
- **Search**: a line, a stop or station, or an address or street on the map (PDOK Locatieserver); an
  address flies there and selects its building.
- **Time and seasons**: the sun follows the real time of day (or untick *live* and pick an hour),
  windows and the 94,000 street lamps and masts light up at night, and the palette follows the current season (snow via `?season=snow`).
- **Calendar events**: lights along the canals and a Christmas tree on Neude in December, fireworks on New
  Year's Eve, and bunting, flags and a red, white and blue Dom on King's Day (`?event=` to try them).

Controls: drag to pan, right-drag to rotate, scroll to zoom, click for info, *Dom* to reset the view.
The ⓘ button in the corner explains the site, the controls (also under the `?` key) and the data sources.
Keyboard: WASD or arrows to move, Q/E to turn, R/F to tilt, +/− to zoom (Shift for faster), Esc to close
the panel, Home for the Dom view, N for north up (or tap the compass rose under the panel, which shows
which way is north). *Eco* (remembered in the browser) saves battery on phones: 30 fps,
1x resolution, no shadows, new positions every 15 s.
The site can be installed as an app (Chrome and Edge: the install icon in the address bar; Android: *Add
to Home screen*): it then opens in its own window without browser bars. For a wall display, add `?kiosk`.

<img src="docs/screenshot-day.png" width="49%" alt="Daytime view"> <img src="docs/screenshot-night.png" width="49%" alt="Night view with lit windows, the floodlit Dom and the December lights">

## How it works

| Part | What it does |
| --- | --- |
| **City** | [3DBAG](https://3dbag.nl) buildings (LoD2.2 near, LoD1.2 further out, and merged blocks of buildings in the far view) and [PDOK BGT](https://www.pdok.nl) ground (roads, water, green, cycle paths), baked offline into 1,600 static 500 m tiles (`.glb`, meshopt-compressed) and 64 coarser far-view blocks of 2.5 km: the browser loads the detailed tiles close to the camera and drops them again further out, and shows the blocks beyond. Heights come from [AHN6](https://www.ahn.nl/dataroom) (the 2026 flight): the ground follows the real terrain (sunken wharves, embankments), bridges and viaducts lie at their measured height (and trains, trams and buses ride on them, by the BGT level of their own track or road), and each canal has its own water level. Roofs take their real colour from the PDOK aerial photo ([Beeldmateriaal Nederland](https://www.beeldmateriaal.nl), 2025, 8 cm), one per building and one per large flat roof (`?roofs=palette` for the stylised colours). About 844,000 trees stand at their real place and size: inside Gemeente Utrecht the municipal tree register (163,000 trees) gives position, species, neighbourhood and the city's "mail a tree" address (click one), AHN6's canopy gives height and crown, and canopy the register misses (gardens, other owners) becomes trees too. Roofs are no canopy, also those of buildings still under construction in the BAG, and nothing over 45 m counts as a tree (cranes, masts). Crowns follow the season: thinner in spring and autumn (each tree its own autumn colour) and bare and see-through in winter; conifers stay green. |
| **Live positions** | The **relay** (`relay/relay.py`, an always-on process on a small VM) subscribes to NDOV's realtime streams (KV6 bus positions, KV17 cancellations, NS GPS train positions, and NS's departure boards for the scene's stations: live delay, platform, cut routes), adds OVapi GTFS-realtime every 2 minutes for operators KV6 misses (Keolis), keeps what is in the scene and writes `vehicles.json` to R2 every 5 s (`"by":"relay"`). Fallback: a Cloudflare Worker cron (every 30 s) leaves that file alone while it is under 60 s old; otherwise it writes it itself from the NS Virtual Train API and OVapi (at most every 2 minutes, see Known gaps). Visitors poll `vehicles.json` every 5 s and never call NDOV, OVapi or NS directly. The cron also fetches NS's disruptions (Reisinformatie API, same key) about every 2 minutes into `disruptions.json`, only those touching a station in or next to the scene; visitors poll it every 2 minutes. |
| **Timetable** | A nightly GitHub Action bakes today's and tomorrow's timetable for the scene (`day-YYYYMMDD.json`) and uploads it to R2. Buses, trams and trains drive along their trip by the timetable, shifted by the delay their realtime position shows, so they move smoothly between fixes. Trains are matched to their trip by train number; a train without a matching trip keeps moving at its reported speed. |
| **Client** | Svelte 5 + [Threlte](https://threlte.xyz) (three.js). Tiles stream in by distance. A palette shader handles season and time of day, [suncalc](https://github.com/mourner/suncalc) places the sun, and the optional pixel look (`?pixel=`) comes from a low device-pixel ratio + `image-rendering: pixelated`. |

```text
pipeline/   Python + Node bake: fetch_3dbag.py, fetch_bgt.py, fetch_ahn.py, fetch_ortho.py, terrain.py, build_tiles.py, compress.mjs,
            fetch_trees.py, trees.py, build_transit.py, build_day.py (daily timetable), build_lights.py (December canal lights),
            build_lamps.py (street lamps), build_dom.py (the Dom's lit windows),
            dom_parts.py (the Dom's walls, windows, railings, spire and tip), church.py (the Domkerk, its cloister and nave),
            spires.py and find_spires.py (towers and spires 3DBAG misses, fitted to AHN6); settings in config.py
web/        Svelte/Threlte app (static build -> web/dist)
worker/     Cloudflare Worker: serves web/dist, cron -> R2 vehicles.json, /api/* fallback
.github/    workflows/daily-timetable.yml: build_day.py -> R2, every night; monitor.yml: check_live.py every 15 minutes
relay/      relay.py: NDOV + OVapi -> R2 vehicles.json every 5 s (runs on a VM; systemd unit included)
tools/      check_live.py: fails when the site, vehicles.json or today's timetable is down or stale (GitHub emails the failure)
            ndov_probe.py: measures NDOV realtime (KV6, NS GPS) against the live site (needs pyzmq)
            deploy.sh: a release: checks, staging (a Workers Preview), then live, tagged `live`
docs/       screenshots
```

## Development

Requirements: Python 3.10+, Node 22.12+, about 5 GB of disk space (3 GB raw data, 2 GB built tiles) and, for the terrain stage of the tile build, about 10 GB of free memory.

### 1. Build the data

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

To test with the relay instead (fresher positions, no NS key needed), run it in local mode and point
Vite at it. It serves `vehicles.json` and today's `day-*.json` from `web/public/data/` (built with
`build_day.py`, which adds the `rt` map the relay needs):

```sh
.venv/bin/pip install pyzmq                 # once
.venv/bin/python relay/relay.py --local     # http://localhost:8788/vehicles.json
cd web && VITE_DATA_BASE=http://localhost:8788 npm run dev
```

Stop the local relay before a production relay connects: NDOV allows one connection per stream.

### URL parameters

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

### Checks

GitHub runs these on every push to `develop` and on pull requests (`.github/workflows/ci.yml`); run them before a deploy:

```sh
cd web && npm run check && npm test && npm run build       # types, tests, production build
cd ../worker && npm run check && npm test                  # types, tests (GTFS-realtime decoding)
cd .. && pip install -r relay/requirements-dev.txt && python -m pytest relay/tests   # the relay's parsers
```

The tests cover what would break silently: the protobuf decoders of the Worker and the relay, the relay's KV6,
KV17, NS and departure-board parsing (fixtures in `relay/tests/fixtures/`, most trimmed from real NDOV messages), and the
share links (`web/src/lib/url.ts`).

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
tools/deploy.sh            # checks, builds once, uploads to staging, asks, then puts the same build live
tools/deploy.sh --check    # only the checks: on develop, committed, pushed, tiles present, ci green on GitHub
tools/deploy.sh --staging  # only staging, nothing goes live
```

It runs from the machine with the tiles (they are not in git). Before anything goes out it checks that `develop` is
committed and pushed and that its `ci` run on GitHub is green (`gh`; `--no-ci` skips that). Staging is a
[Workers Preview](https://developers.cloudflare.com/workers/previews/) named `staging`, at
`https://staging-domstad-live.<your subdomain>.workers.dev` (the `previews` block in `worker/wrangler.jsonc`): its own
pigeons, no cron, no R2 and no NS key, so it never writes the live data or fetches anything upstream; the page reads
the live data from `data.domstad.online`, so it shows the real buses. The first time, Wrangler may ask
to switch on the account's workers.dev subdomain. Staging gets its address (`preview_urls` in `wrangler.jsonc`) only once
a release with that setting is live, so the first release after it was added goes out once with `--skip-staging`. Each upload also carries the live release's `/assets/` files, so a visitor who still gets the old `index.html` while
the release spreads doesn't get a blank page. After a release the commit is tagged `live` (pushed), and the script
says when the relay needs a pull and restart. Back one version: `cd worker && npx wrangler rollback`.

By hand, without staging: `cd web && npm run build && cd ../worker && npx wrangler deploy`.

The production build reads the live data from `VITE_DATA_BASE` (`https://data.domstad.online`, set in
`web/.env.production`), straight from R2 with no Worker requests. If that fails, it falls back to the
Worker's `/api/` routes.

`web/public/_headers` sets the headers of the static files: hashed `/assets/*` cached for a year, tiles and data for an hour
(then stale-while-revalidate), and the tiles as `application/x-protobuf` (Cloudflare only compresses types on its list;
`model/gltf-binary` is not on it). Rules that match the same path add up instead of overriding each other.

Free-plan budget: the cron uses 1,440 Worker runs a day (about 3–8 ms CPU each). Visitor traffic
goes to static assets and R2. The relay writes `vehicles.json` every 5 s: about 520k R2 Class A
operations a month (the free tier has 1M).

### Relay (on a VM)

The relay needs outbound TCP 7658, 7664 (NDOV) and 443, about 50 MB of RAM and Python 3.10+. Nothing
connects to it. Day bundles must contain the `rt` map (the nightly Action builds them with it).

1. **R2 token**: Dashboard → R2 → *Manage API tokens* → *Create API token* → *Object Read & Write*,
   limited to `domstad-live-data`. Note the Access Key ID, the Secret Access Key and the account ID.
2. **Install** (as a user with sudo; the service runs as the `domstad` user):
   ```sh
   sudo useradd --system --home /opt/domstad --shell /usr/sbin/nologin domstad
   sudo git clone https://github.com/Popl7/domstad.online.git /opt/domstad
   sudo python3 -m venv /opt/domstad/.venv
   sudo /opt/domstad/.venv/bin/pip install -r /opt/domstad/relay/requirements.txt
   sudo install -m 600 /opt/domstad/relay/relay.env.example /etc/domstad-relay.env
   sudoedit /etc/domstad-relay.env             # fill in the R2_* values
   sudo cp /opt/domstad/relay/domstad-relay.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now domstad-relay
   journalctl -u domstad-relay -f              # a status line every 30 s
   ```
3. **Check**: `curl -s https://data.domstad.online/vehicles.json | head -c 200` shows `"by":"relay"`
   and a `t` a few seconds old.

Update: `cd /opt/domstad && sudo git pull && sudo systemctl restart domstad-relay`.
Rollback: `sudo systemctl stop domstad-relay`; the Worker cron takes over within a minute.

## Known gaps

- The U-OV trams (lines 20, 21 and 22) have no realtime in OVapi or NDOV (its `/IVU/` tram stream
  only sends empty messages), so they run on the timetable only.
- NDOV's free KV6 stream carries only a few Keolis (Syntus) buses; the relay takes those from OVapi,
  so they are up to 2–3 minutes old.
- Some realtime trips (for example lines 7 and 27, at times) have trip ids that aren't in the static
  GTFS. Those vehicles glide straight between their fixes and can pause until the next fix arrives.
- U-OV buses report their position about every 15 s, so a bus can be off by a few seconds' driving;
  there is no Dutch equivalent of Helsinki's once-a-second feed.
- OVapi has no API key and no documented limit, but answers HTTP 429 to every other request even at
  one a minute. The relay and the Worker therefore ask at most every 2 minutes (conditionally). When
  the Worker is the fallback, bus positions are 2–3 minutes old; it backs off on a 429
  (Retry-After, otherwise 1, 2, 4, 5 minutes) and keeps the last good positions for up to 10 minutes.

## Data and credits

- Buildings: © [3DBAG](https://3dbag.nl) (CC BY 4.0)
- Heights: [AHN](https://www.ahn.nl) (Rijkswaterstaat / Het Waterschapshuis, open data), AHN6 and AHN5 via the [AHN dataroom](https://www.ahn.nl/dataroom)
- Trees: [Gemeente Utrecht bomenkaart](https://data.overheid.nl/dataset/utrecht-utrecht-geo-bomenkaart-2026) (CC BY 4.0)
- Dom tower model: [Domtoren / Dom Tower (Utrecht, The Netherlands)](https://www.thingiverse.com/thing:1868604) by [Infi](https://www.thingiverse.com/infi/about) (CC BY-NC-SA), see `pipeline/assets/README.md`
- Domkerk and its nave (as it stood until 1674, `?nave=1`): our own model (`pipeline/church.py`), measured from
  the [Netherlands3D](https://netherlands3d.eu) Utrecht model and photos; the nave's plan after the floor plan in
  S. Muller Fz, *De Dom* ([Het Utrechts Archief](https://hetutrechtsarchief.nl), cat. 214423) and its outline in the
  Domplein paving (BGT)
- Ground and street lamps: BGT © [PDOK](https://www.pdok.nl) / Kadaster (CC0); the lamp masts along the motorways and
  canals: [Rijkswaterstaat, Geografische Areaalregistratie](https://data.overheid.nl/dataset/83397-geografische-areaalregistratie-licht-punten) (CC0)
- Addresses: BAG (Kadaster) via the [PDOK](https://www.pdok.nl) BAG WFS and Locatieserver, looked up live (CC0)
- Buses, trams and trains (realtime): [NDOV Loket](https://ndovloket.nl) best-effort streams (CC0) and [OVapi](https://ovapi.nl)
- Trains: [NS API](https://apiportal.ns.nl)

## License

The code is MIT licensed, see [LICENSE](LICENSE). The Dom tower model (`pipeline/assets/domtoren.stl`) is CC BY-NC-SA, and
the data has the licences listed above.
