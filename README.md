# Domstad.online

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
- **Railway disruptions**: NS faults, engineering works and calamities around Utrecht. A line in the
  panel opens the list with what is going on, why and until when.
- **Click anything**: a vehicle shows line, destination, operator and delay, with an option to follow it.
  Its route is drawn as a dashed line in the line's colour, with a disc at every stop (the part already
  driven fades to grey) and its next stops with expected times.
  A building shows its addresses (looked up live in the BAG), construction year, height and roof type,
  with a link to the BAG viewer.
- **Departure boards**: every stop and station has a sign; click it for its next departures with live
  delays, platforms and a countdown (on the train boards: NS's own delays, platforms and cut routes).
- **Ride along**: pick a seat (left, driver, right) in a vehicle's front car and ride with it.
- **The Dom**: a detailed model of the tower in its real colours, floodlit at night, and the Domkerk with
  its cloister; a button in their cards brings back the nave that collapsed in 1674.
- **Other visitors**: everyone else looking at the city right now circles the Dom as a pigeon.
- **Search**: a line, a stop or station, or an address or street on the map (PDOK Locatieserver); an
  address flies there and selects its building.
- **Time and seasons**: the sun follows the real time of day (or untick *live* and pick an hour),
  windows and the 94,000 street lamps and masts light up at night, and the palette follows the current season.
- **Calendar events**: lights along the canals and a Christmas tree on Neude in December, fireworks on New
  Year's Eve, and bunting, flags and a red, white and blue Dom on King's Day.

Controls: drag to pan, right-drag to rotate, scroll to zoom, click for info, *Dom* to reset the view.
The ⓘ button in the corner explains the site, the controls (also under the `?` key) and the data sources.
Keyboard: WASD or arrows to move, Q/E to turn, R/F to tilt, +/− to zoom (Shift for faster), Esc to close
the panel, Home for the Dom view, N for north up (or tap the compass rose under the panel, which shows
which way is north). *Eco* (remembered in the browser) saves battery on phones: 30 fps,
1x resolution, no shadows, new positions every 15 s.
The site can be installed as an app (Chrome and Edge: the install icon in the address bar; Android: *Add
to Home screen*): it then opens in its own window without browser bars.

A few URL parameters: `?eco=0|1|2` forces an eco level for that visit (`0` off, `2` for really slow devices),
`?kiosk` keeps a wall display from going idle, `?pixel=2` … `6` gives the pixelated look, and `?lang=nl|en`
picks the language. The full list is in [docs/development.md](docs/development.md#url-parameters).

<img src="docs/screenshot-day.png" width="49%" alt="Daytime view"> <img src="docs/screenshot-night.png" width="49%" alt="Night view with lit windows, the floodlit Dom and the December lights">

## How it works

| Part | What it does |
| --- | --- |
| **City** | [3DBAG](https://3dbag.nl) buildings and [PDOK BGT](https://www.pdok.nl) ground (roads, water, green), baked offline into 1,600 tiles of 500 m (`.glb`, meshopt-compressed) and 64 coarser far-view blocks; the browser loads the detailed tiles near the camera. [AHN6](https://www.ahn.nl/dataroom) heights shape the terrain, bridges and canal levels, and roofs take their colour from the PDOK aerial photo ([Beeldmateriaal Nederland](https://www.beeldmateriaal.nl)). About 844,000 trees stand at their real place and size, from the municipal tree register and the AHN6 canopy, and change with the season. |
| **Live positions** | The **relay** (`relay/relay.py`, on a small VM) subscribes to NDOV's realtime streams (KV6 bus positions, KV17 cancellations, NS train positions and departure boards), adds OVapi for the buses KV6 misses, and writes one `vehicles.json` to R2 every 5 s. If the relay stops, a Cloudflare Worker cron writes that file from the NS API and OVapi instead. Visitors only poll the cached file, never the sources; NS disruptions arrive the same way in `disruptions.json`. |
| **Timetable** | A nightly GitHub Action bakes today's and tomorrow's timetable (`day-YYYYMMDD.json`) into R2. Vehicles drive along their trip by the timetable, shifted by their live delay, so they move smoothly between position updates. |
| **Client** | Svelte 5 + [Threlte](https://threlte.xyz) (three.js). Tiles stream in by distance, a palette shader handles season and time of day, and [suncalc](https://github.com/mourner/suncalc) places the sun. |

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
docs/       development.md, deploy.md, screenshots
```

## Development and deploy

- [docs/development.md](docs/development.md): build the data (about 45 minutes), run the site and the relay locally,
  URL parameters, checks.
- [docs/deploy.md](docs/deploy.md): the Cloudflare setup, releases and the relay on a VM.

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
- Heights: [AHN](https://www.ahn.nl) (Rijkswaterstaat / Het Waterschapshuis, CC0), AHN6 and AHN5 via the [AHN dataroom](https://www.ahn.nl/dataroom)
- Trees: [Gemeente Utrecht bomenkaart](https://data.overheid.nl/dataset/utrecht-utrecht-geo-bomenkaart-2026) (CC BY 4.0)
- Dom tower model: [Domtoren / Dom Tower (Utrecht, The Netherlands)](https://www.thingiverse.com/thing:1868604) by [Infi](https://www.thingiverse.com/infi/about) (CC BY-NC-SA), see `pipeline/assets/README.md`
- Domkerk and its nave (as it stood until 1674): our own model (`pipeline/church.py`), measured from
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
