# Changelog

Every finished ticket, newest first. Versions: a minor step per feature, a patch step per fix.
Times are Europe/Amsterdam. Entries up to 0.30.1 were written afterwards from the git history and list
their commits.

## 0.64.0 · 2026-12-16 12:52

**First ice on the canals in winter.** In the winter season (without snow) the water is no longer blue but a still,
slate grey that mirrors the sky, more so the flatter you look across it. Sheets of thin grey ice with straight, broken
edges float on it: some stretches are open, some half covered.

## 0.63.0 · 2026-12-16 12:48

**Frozen canals in the snow.** With the snow season on, the canals and other water are no longer blue but frozen:
pale frosted ice, lighter and darker in places, with patches of clear dark ice, thin white cracks, and snow lying on
it in drifts.

## 0.62.4 · 2026-12-15 16:17

**Trains leave Utrecht's stations on time again.** Since 0.62.3 a train waited at the platform until a position showed
it moving, and positions arrive 15–25 s late, so every train pulled out late on the map and then trailed behind. At the
five Utrecht stations NS's departure board now decides: a train leaves at the time the board expects, and one NS reports
as late waits until then. A train still seen standing well after that time keeps waiting. Elsewhere it works as before.

## 0.62.3 · 2026-12-15 15:35

**A train that stands still stays put.** Trains followed the timetable between position updates, so one still at the
platform after its departure time drove off on the map and jumped back later. Now a train whose last position says it
is standing waits there, and a moving one is never drawn farther than it can have come since then. The wait counts as
delay right away, in its panel and its next stops.

## 0.62.2 · 2026-12-15 13:37

**No more glowing track for railway disruptions.** The red and orange lines over the track that an NS fault or
engineering works affects are gone from the map, and with them the "Show on the map" button in the list. The line in the
panel and the list of disruptions (what, why, until when, NS's advice) stay.

## 0.62.1 · 2026-12-15 11:50

**The Sources tab says what we make up (#67).** Under the layers, a short "Added by us" section names what does not
come from data: the parked cars (real parking spaces, random cars), the lit windows at night (the windows are not in the
data, only the walls) and the wall colours (brick or plaster, picked per building).

## 0.62.0 · 2026-12-15 11:44

**Parked cars (#66).** About 210,000 parked cars stand in the parking spaces the BGT maps (wegdeel `parkeervlak`):
lengthwise in a narrow strip, following its curve, side by side in a wider one, and in double rows with aisles in a car
park. Four in five spaces are taken. Small cars to vans, mostly grey, black, white and blue, each with dark windows;
they cast shadows, darken at night and get snow on the roof and bonnet. Where they stand within a parking space is made
up (the BGT only says where parking is), the same on every bake, and never on a tree or a lamp post. They are in the
detailed tiles only (`pipeline/cars.py`), about 135 bytes a car after compression: the tiles grow by 29 MB, 3.4%.

## 0.61.0 · 2026-12-15 11:33

**Sources tab explains the open data.** The ⓘ dialog's Sources tab now shows how this Utrecht is built, layer upon
layer: heights, surface, buildings, roof colours, trees and the Dom, each with what it adds, who publishes it and its
licence. Below that are the live data and search, and a short key to what the licences ask: CC0, CC BY and
CC BY-NC-SA, and that OVapi and NS have no open licence. The code's MIT licence is mentioned with the GitHub link.

## 0.60.9 · 2026-12-15 11:24

**The nave's unfinished north wall higher.** The unfinished outer wall along the nave's western bays on the north is
taller. Its lower part, along the westernmost bay and the west end, is about 4.75 m high. Along the three bays next to
the chapels it is twice that, about 9.5 m.

## 0.60.8 · 2026-12-15 11:21

**The nave's unfinished north wall in two heights.** The outer wall begun along the nave's western bays on the north
now stands in two heights, as in the reconstruction. Along the three bays next to the chapels it is up to about their
window sills. Along the westernmost bay and the west end it is only a low course.

## 0.60.7 · 2026-12-15 11:16

**The start of the nave's north aisle.** Along the western bays on the north, the second aisle was begun but never
finished, and that start now stands in the model. The aisle's outer wall is blind, with the piers of the arcade that
was to open it standing out as half-columns. In front of it the outer wall stands only a few metres high, up to about
the window sills of the chapels beside it, with stubs of its buttresses, and closed to the west. The trees stay
outside it, as before.

## 0.60.6 · 2026-12-15 11:07

**The nave's north side as it was built.** The nave of before 1674 had a second aisle and a row of chapels along
the whole north side, read from a planned outline in the old floor plan. Three more plans show that this second
aisle stood only beside the three eastern bays, as on the south. Further west it was planned but never built (the
Domplein paving marks its foundations). Now the north matches the south: a single aisle with a gable on each western
bay, then the chapels with the north portal beside the transept. Trees north-west of the nave stay visible when it
is shown, once their tiles are rebuilt.

## 0.60.5 · 2026-12-14 17:50

**Staging shows the live buses.** The staging Preview (staging-domstad-live) could not read the live data from
`data.domstad.online`: the bucket's CORS rules did not list its address, so the browser blocked it. It is now in
`worker/r2-cors.json`, and applied to the bucket.

## 0.60.4 · 2026-12-14 17:49

**Snow on the Dom, the Domkerk and the Christmas tree.** With the snow season on, the Dom tower, the Domkerk and its
nave stayed bare: they have colours of their own, which snow left alone. Now snow lies on their roofs, ledges,
balconies and the spire. In December the Christmas tree on Neude gets snow on each tier, hanging lowest at the branch
tips. And snowy trees are less see-through than in winter (a quarter left out instead of half).

## 0.60.3 · 2026-12-14 17:36

**No blank page while a release goes live (#58).** For a few seconds after a deploy, a visitor could get the old page
from one Cloudflare server and ask another, already on the new version, for its JavaScript, which was gone: a blank page
until a reload. `tools/deploy.sh` now adds the live release's JavaScript and CSS to each upload, so the old page still
finds them.

## 0.60.2 · 2026-12-14 17:31

**Staging gets an address (#58).** The staging Preview was uploaded but had no URL: `preview_urls` is now on in
`worker/wrangler.jsonc`, which gives it `https://staging-domstad-live.<subdomain>.workers.dev`. The setting takes effect
once a release with it is live, so this one goes out with `tools/deploy.sh --skip-staging`. The script now stops when
staging has no address instead of asking whether to go live, and prints the staging address before the question.

## 0.60.1 · 2026-12-14 17:28

**Staging works (#58).** `wrangler preview` refused to run without a `previews` block in `worker/wrangler.jsonc`. The
block gives staging only the pigeons' Durable Object: no R2 bucket and no NS key, so staging can never write the live
data or call OVapi or NS. Its `/api/` routes answer 503; its page reads the live data from `data.domstad.online`.

## 0.60.0 · 2026-12-14 17:24

**Releases go through staging first (#58).** `tools/deploy.sh` checks that `develop` is committed, pushed and green on
GitHub, builds the site once, puts that build on a staging address (a Cloudflare Workers Preview with its own pigeons
and no cron, showing the real live data), and only after a yes puts the same build live. The released commit is tagged
`live`, and the script says when the relay needs a pull and restart. Nothing changes on the site itself.

## 0.59.1 · 2026-12-14 17:19

**The privacy section mentions PDOK (#54).** The address search, and clicking a building, ask PDOK (Kadaster) for
addresses straight from your browser; the info dialog's privacy section now says so.

## 0.59.0 · 2026-12-14 17:13

**A line's vehicles in a list (#55).** Searching a line (say "28") now also opens a panel with its vehicles, by
direction: for each one the stop it comes to next (or is at), when, and how late; the one nearest the end of the line
at the top. A row opens that vehicle, so a vehicle can be reached without the map, also with the keyboard or a screen
reader ("Moskeeplein om 17:10, +4 min"). The line's chip above the search box is now two buttons: its name opens the
list again, × shows all lines.

## 0.58.0 · 2026-12-14 17:12

**Pick the season (#4).** With live switched off, five buttons under the time slider show the city in spring,
summer, autumn, winter (bare trees) or under snow; until you pick one, today's season is lit. The choice is in the
link (`?season=snow`), so a shared view keeps it, and switching live back on returns to today's season. Before, the
season could only be set by typing `?season=` in the address bar.

## 0.57.2 · 2026-12-14 17:06

**"Reduce motion" now stops every glide (#55).** 0.57.1 left three camera movements gliding with "reduce motion" on:
the map sliding on after a drag, the camera gliding over to a vehicle you pick (and trailing it), and the glide into
the seat when you ride along. Now the map stops when the drag does, the camera stays right on a followed vehicle, and
you are in the seat at once.

## 0.57.1 · 2026-12-14 17:04

**Better with a keyboard and a screen reader, calmer with "reduce motion" (#55).** The search box now tells a screen
reader which hit the arrow keys are on and how many hits there are. A stop, address or departure chosen from the
panels puts the focus on its panel's heading, so it is read out and Tab goes on inside it; Esc or × puts the focus back
in the search box (not after a tap, so a phone doesn't bring up its keyboard). Choosing a line puts the focus on its
"line ×" button; Enter on a line in the search box no longer removes the filter again straight away. With "reduce
motion" switched on in the system settings, the camera jumps instead of flying, north-up turns at once, there are no
fireworks (their flashes light up the whole city) and the New Year greeting doesn't shimmer.

## 0.57.0 · 2026-12-14 17:03

**An off-machine copy of the baked data (#51).** `data/` (the 18 GB of raw downloads and builds) now lives in iCloud
through a link, and `tools/backup_baked.sh` copies the tiles and `web/public/data/` there after a bake (`--restore`
copies them back). It refuses to back up an empty or half-finished bake over a good copy. `.gitignore` now also
ignores `data` when it is a link.

## 0.56.0 · 2026-12-14 15:52

**Spires and towers 3DBAG left out (#63).** 3DBAG turns a church tower into a box and drops a narrow spire, so the
Jacobikerk stopped at 42 m. The towers are now measured in the AHN6 height scan and drawn as a shaft with a pointed
spire on top of their building: 34 in all, among them the Jacobikerk (now 64 m), the Willibrordkerk, the
Catharijnekerk, the Geertekerk, the Martinuskerk and the Wilhelminakerk in Utrecht, the Sint-Nicolaasbasiliek in
IJsselstein (72 m) and the village churches of Breukelen, Maarssen, Benschop, Houten and Nieuwegein, the chapel of
Kasteel de Haar and the tower of Nijenrode, and the Gerbrandytoren's mast up to 365 m. They show from afar too, and
clicking one gives its real height.

## 0.55.1 · 2026-12-14 15:42

**The map's box is kept in one place (#59).** The lon/lat box that decides which vehicles are on the map was written
by hand in both the Worker's settings and the relay, so changing one and forgetting the other would quietly drop
vehicles at the edge in one of them. Now `pipeline/build_transit.py` writes it into `worker/wrangler.jsonc`, and the
relay (and the NDOV probe) read it from there; the relay won't start on a missing or impossible box. Nothing changes
on the site.

## 0.55.0 · 2026-12-14 15:39

**A loading bar while the city comes in (#57).** The tile counter under the status lines is now a bar, and on a first
visit it says how much has come in and about how much is still to come ("stad laden… 12 / ~40 MB"; the total is a
guess from the size of the first files). A returning visit, with the tiles in the browser's cache, shows only the
bar. When the browser saves data (Chrome's data saver, `navigator.connection.saveData`), the site opens at Eco 2 unless
an eco level was chosen: detailed tiles only close by, so less to download, and positions less often. A note says
why for the first 15 seconds.

## 0.54.0 · 2026-12-14 15:23

**Checks before every deploy.** Every push to `develop` now runs on GitHub: type checks and a production build of the
site, type checks and a dry-run bundle of the Worker, and new tests for the parts that would break without anyone
noticing: decoding the GTFS-realtime feed (Worker and relay), the relay's reading of KV6 bus positions, KV17
cancellations, NS train positions and departure boards, and share links. Nothing changes on the site itself, except
that a link with an unreadable `?hour=` now opens at the current time instead of a broken one.

## 0.53.0 · 2026-12-14 15:16

**Lamp masts along the motorways and canals.** The 4,100 lamp masts of Rijkswaterstaat now stand along the A2, A12,
A27 and A28, at the junctions and along the canals: each at its own height (10 to 20 metres), with one arm, two arms
(on the central reservation) or the lamp on top, and after dark a pool of light under every lamp. Before, the map only
had the lamp posts registered in the BGT, which leaves out most of the motorways. In Zeist, Houten, IJsselstein and
Stichtse Vecht there are still few street lamps: those municipalities publish no lamp data.

## 0.52.0 · 2026-12-14 14:44

**Trees follow the seasons.** Leafy trees thin out over the year: full in summer, thinner in spring and autumn, and
bare in winter (December to February), so you see the street, the vehicles under them and the trunks through their
crowns, and they cast lighter shadows. In autumn every tree has its own colour: yellow, orange, red, brown, or now and
then still green. With snow (`?season=snow`) the bare trees have white on top. Conifers stay green all year.

## 0.51.1 · 2026-12-14 14:16

**Old live data no longer leaves vehicles standing.** When the live data stops coming in (the dot and status line turn
red), the buses, trams and trains it last reported now carry on as timetable vehicles with the delay they last had,
instead of standing at their last position or waiting at the end of their line. Vehicles that could not be matched to
the timetable are taken off the map. A vehicle you have selected or are riding in stays selected. When fresh data comes
in, everything is live again.

## 0.51.0 · 2026-12-14 13:58

**Street lamps.** The city's 90,000 lamp posts (from the BGT) now stand in the streets: a slender post with a lantern
close to the camera, and along the regional roads and motorways a tall mast with its arm out over the road. After dark
every lantern glows, warm white with now and then an old orange one, so from above the streets are traced in light,
fading into the fog further out; close by each lamp casts a pool of light on the street, but not over the canal from
the edge of a quay. Lamps on the wharves stand at wharf level and those on bridges on the deck. Most lamps are in the
municipality of Utrecht: its neighbours register few. Eco 2 keeps only the lanterns.

## 0.50.5 · 2026-12-14 13:40

**Domkerk: the nave and its chapels after the old floor plan and the Domplein paving.** The chapels west of the south
transept that still stand now have a tracery parapet, two tall windows to the south and a low hipped roof over each
bay, as in the photos. With the nave shown, the third bay that fell with it completes the row. The nave itself now
follows the floor plan by S. Muller Fz (Het Utrechts Archief) and its outline in the Domplein paving: seven bays, a west
front with two stair turrets and a portal to the tower, a single aisle on the south, and an aisle and a row of chapels
along the whole north side. With the nave hidden, stubs of its walls stand against the transept.

## 0.50.4 · 2026-12-14 12:37

**Domkerk: the floorplan filled in after 3DBAG.** The cloister no longer has a gallery along the church: the Pandhof
garden meets the church itself, as it does. South of the choir the chapel now runs out to the garden, and the courtyard
next to it holds the low glass Domcafé, with its rounded front and a glass link to the chapter house. West of the south
transept the chapel's three roofs are now steep gables with a window under each. North of the choir the annexes reach
the end of the transept and get a second stair turret.

## 0.50.3 · 2026-12-14 12:36

**The README catches up, with new screenshots.** The feature list now also names the departure boards, riding along,
the Dom and Domkerk (with the nave of before 1674), the pigeons, the calendar events and the ⓘ info button; the URL
table gains `?nave=1`, `?lod0=`/`?lod1=`/`?block=` and `?debug=disruption`, and the file overview lists `church.py`,
`fetch_trees.py`, `check_live.py` and the monitor workflow. The three screenshots are new (English interface, the
December lights, the coloured and floodlit Dom). Nothing changes on the site.

## 0.50.2 · 2026-12-14 12:17

**Domkerk: the cloister's entrance on the Domplein.** The cloister's brick west wall next to the Academiegebouw now has
its gothic portal: a pointed-arch door under a steep gable, with a pinnacle on either side.

## 0.50.1 · 2026-12-14 12:25

**King's Day: the Dom's spire is red too.** The red light on the lantern stopped at the foot of the spire, which stayed dark
grey; now on King's Day night the spire, with its ball and cross, is lit red as well. Other nights it stays dark, and the
Domkerk's roofs (which share the spire's colour) are left alone.

## 0.50.0 · 2026-12-14 12:13

**The Domkerk modelled in detail, its cloister, and the nave as it stood until 1674.** The Domkerk was a rough block
from the height data; now it is a model of its own (`pipeline/church.py`, measured from the Netherlands3D model of Utrecht
and photos): the transept, the choir with its apse, aisles and ambulatory, buttresses with pinnacles and flying buttresses,
dark windows and slate roofs. The cloister around the Pandhof, missing until now, stands around its garden with open
pointed arches, gables, a parapet and pinnacles. The nave between the transept and the tower, which collapsed in the storm
of 1 August 1674, can be shown again: a button in the cards of the Dom tower, the Domkerk and the nave, kept in the link
(`?nave=1`); the trees on and near the Domplein make way for it (also for clicks and shadows). The tower, the church, the
nave and the cloister each get a card of their own with a few lines about them.

## 0.49.0 · 2026-12-14 12:11

**King's Day: the Dom lit red, white and blue, two flags on the spire, all-orange bunting.** On King's Day night the tower
is no longer deep orange: as the real tower is lit then, the lower square stage is blue, the upper square stage (from the
first balcony) white and the lantern (from the balcony round its foot) red, the floodlit stone and the glowing windows
alike, and the lamp in the lantern burns red. The Domkerk next to it stays dark that night: only the tower is lit (on
other nights it keeps its floodlight). The flag no longer stands on top of the cross: two poles slant out of the spire just
above the gables round its foot, on the north-west and south-east sides, each with the national flag and the orange
pennant along it, flying north-east. The bunting across the canals is all orange now, no more red, white and blue pennants.

## 0.48.1 · 2026-12-14 11:45

**The Dom's lowest fence is light too.** The tower has three balconies, not two: besides the ones round the foot of the lantern
and under the spire there is one at about a third of the height (40 to 47.6 m), a parapet with pinnacles in front of the tall
windows of the second stage. It was still wall-coloured; now its parapet and pinnacles have the lighter railing colour like
the other two, while the bottoms of the tall windows behind it stay brown. Only the tower's own mesh (`dom.glb`) changes.

## 0.48.0 · 2026-12-14 11:30

**The Dom tower in colour: pale walls, brown windows, dark spire, a ball and cross.** The tower was one weathered grey-brown;
now its outside walls are a lighter sandstone, the recessed windows (the niches in the two stages below the lower balcony) are
brown, the railings, pinnacles and gables of both balconies are lighter still, the spire is dark grey, and a gold ball with a
dark cross stands on its point (about 4 m, so the tower is now 116 m at the tip; the King's Day flag stands on top of the cross).
The open lantern has no brown windows. The parts are found from the model's own geometry (`pipeline/dom_parts.py`, which
`build_dom.py` now shares for the lit windows, so the night glow is unchanged) and baked as four new surface classes
(`dom_niche`, `dom_rail`, `dom_roof`, `dom_gold`); the railings are floodlit at night like the walls. A window niche is
coloured as whole flat faces, because the model cuts each into long thin triangles that would otherwise show as stone-coloured
wedges. Only the tower's own mesh changes: `build_tiles.py --dom-only` bakes it in a minute and a half
(then `node compress.mjs dom.glb`), without touching the tiles.

## 0.47.10 · 2026-12-14 10:54

**The far view no longer sticks out of the detail.** The coarse far-view meshes were always drawn under the detailed tiles,
only 3 m lower, and a long building with one tall part (Infi's, 460 m long, 33 m at its highest) was flattened to its
highest point all along: a grey slab and walls stood about 11 m above its real roof, and selecting it coloured only the
lower part. Now each far-view block keeps one mesh per tile and a tile's coarse mesh is hidden wherever the tile itself is
drawn (detailed or simpler), the far view extrudes a footprint to its 70th-percentile roof height instead of its highest
point, and the far meshes lie 0.5 m under the detail instead of 3 m. The far-view blocks are baked again
(`build_tiles.py --far-only` does that without redoing the detailed tiles); the client code for this was committed in
49fe944 by mistake, under the README message.

## 0.47.9 · 2026-12-14 10:49

**The Dom tower sits lower in the icon.** The tower in the app and browser icon was too close to the top edge: about 3 units
of margin above it and 7 below (of 64). It is moved down 2 units, so the margins above and below are equal. The favicon,
the 192 and 512 px app icons, the iPhone home-screen icon and `favicon.ico` are all redrawn from the same SVG; the
maskable icon (Android) was already centred and is unchanged.

## 0.47.8 · 2026-12-14 10:46

**The README says "similar live map".** The origin story at the top said the author could not find a similar map for a Dutch
city; it now says a similar *live* map, which is what was meant (static maps of Utrecht exist). Nothing changes on the site.

## 0.47.7 · 2026-12-14 10:32

**Infi's building is the plain 3DBAG building again.** The top floor was cut out of it as a piece of its own (orange
outline and tint, its own info panel, `?b=19_18:infi`), which left odd leftovers on the roof and a different shape up close
than from far away. The cut, the orange, the panel and the link key are gone; the building is one building like the rest.
The "DEVS PLZ INFI" window letters stay in the code (`facadeText.ts`) but are switched off for now.

## 0.47.6 · 2026-12-12 21:10

**A short story at the top of the README.** Where the project comes from (helsinki.catjam.fi, a proof of concept for Utrecht,
built together with Claude Code) now opens the README, which also says plainly how much of the code was written with Claude.
Nothing changes on the site.

## 0.47.5 · 2026-12-12 20:40

**The ● live dot turns red when the live data is old.** It used to turn red only when the data could not be fetched or
the feed reported an error. If the relay and the fallback both stopped, the old `vehicles.json` stayed online, the dot
stayed green and only the small "data 540s old" in the status line gave it away. Now the dot turns red and the status line
says "live data is out of date (N min old)" when the file has not changed for two minutes, or is more than ten minutes old
by the visitor's clock (a first look during an outage). The two-minute check does not depend on the visitor's clock.
The vehicles themselves still stay where they were last seen.

## 0.47.4 · 2026-12-12 20:10

**The fold buttons really are 24 px now.** 0.47.3 made them 24 px, but a negative margin let the search box overlap the top
of the ▾ in the title panel, so Lighthouse still counted it as 21 px. The margin is gone; the title panel is about 6 px
taller on phones than before 0.47.3. Nothing else changes.

## 0.47.3 · 2026-12-12 19:55

**The small fold buttons on phones are easier to tap.** The ▾ that folds the title panel's status lines away, and the one on
the ride bar, were 19 x 18 px, below the 24 x 24 px that accessibility guidelines (WCAG 2.2) ask for, and Lighthouse flagged
it. They are now 24 px (the title panel is about 6 px taller on phones). Phones only; nothing changes elsewhere.

## 0.47.2 · 2026-12-12 19:30

**The map has a text alternative, and the panels are easier to read.** The 3D map was a bare canvas to a screen reader. It
now announces itself as an image with a description (in Dutch or English: what it shows, and that the search box and the
panels give the details). The panels are also a little less see-through (88% instead of 78% opaque), and the red "no live
data" and cancelled-departure text is a lighter red, so the small grey and red text keeps a contrast of at least 4.5:1 even
when a pale roof or snow lies under a panel. They look almost the same as before.

## 0.47.1 · 2026-12-12 18:40

**Honest about accuracy, and identifiable to the data providers.** The About text now says that positions are approximate
and not meant for planning a journey (the data is interpolated, and some trips follow the timetable). The Worker and
the relay also put the site's address in their User-Agent, so OVapi can reach the owner as its usage rules ask. Nothing
else changes.

## 0.47.0 · 2026-12-12 18:10

**An alert when the live data stops.** A check runs every 15 minutes on GitHub (`tools/check_live.py`, workflow
`monitor.yml`) and fails, which sends GitHub's usual failed-workflow email, when the site does not answer, when
`vehicles.json` is older than 90 seconds or was written by the Worker cron instead of the relay, or when today's
timetable (`day-YYYYMMDD.json`) is missing. It retries once after 20 seconds, so a single hiccup is not an alert.
Nothing changes for visitors.

## 0.46.3 · 2026-12-12 17:58

**The code now has a licence.** The repository had none, which by default means nobody may reuse it. It is now MIT
licensed (`LICENSE`, and a License section in the README), with the Dom tower model (CC BY-NC-SA) and the data (their
sources' licences) named as exceptions. The README also no longer says timetable vehicles have dimmer lamps; that stopped
in 0.40.0. Nothing changes on the site.

## 0.46.2 · 2026-12-12 17:36

**A Content-Security-Policy, first in report-only mode.** The site now sends a policy that lists what the page may load
and connect to: its own files, the live data, the address search at PDOK and the pigeons' connection, nothing else (no
other scripts, frames or plug-ins). For now it only reports: a browser logs "[Report Only] Refused to ..." in the console
and blocks nothing, so nothing can break. Tried against the production build with the policy enforcing (tiles, live
data, search, address lookup, the info dialog, riding along): no violations. Nothing changes for visitors.

## 0.46.1 · 2026-12-12 17:27

**The About text no longer says timetable vehicles are paler.** The info dialog (and the README) said that trips
without live data are drawn paler; that stopped in 0.40.0. It now says their panel tells you instead.

## 0.46.0 · 2026-12-12 16:57

**Fits on a phone, and an info button.** The credits line at the bottom is gone; an ⓘ button in the corner opens a
window with what the site is and how your data is handled (About), how to move around with touch, mouse and keys
(Controls, also under the `?` key) and all the open data it is made of (Sources). On phones the panels no longer cover
each other: a stop, vehicle or building opens as a sheet under the title panel (a column on the right when the phone
is turned), the title's extra status lines fold away behind a ▾, and riding along shrinks to a bar on the dashboard
with a Get off button, so the view is free. Panels keep clear of a notch and the home bar.

## 0.45.5 · 2026-12-12 16:15

**Search engines get something to read.** The page was empty without JavaScript. It now carries a short intro in plain HTML
(what the site is, where the data comes from, a link to the code), in Dutch and English, which also shows when JavaScript is
off. There is a `sitemap.xml` too, and `robots.txt` points to it. Nothing changes on screen for visitors with JavaScript.

## 0.45.4 · 2026-12-11 12:40

**The pigeons can no longer be crowded out from outside.** The sky (the pigeons circling the Dom) took a connection from any
website or script, so someone could fill its 300 seats and leave everyone else without pigeons. It now only accepts
connections from pages of this site. All `/api/*` requests also have a limit per IP address (240 a minute, a visitor needs
about 12), so a flood cannot use up the Worker's daily quota. Nothing changes for visitors.

## 0.45.3 · 2026-12-11 12:05

**The map comes back after the browser took the graphics away.** When a browser drops the GPU (a tab left in the
background, a busy graphics card) and gives it back, the map stayed blank while the panels kept working (tried by
losing the graphics on purpose). The page now reloads itself once the graphics are back, on the same view, at most once
a minute; until then the note says what is going on.

## 0.45.2 · 2026-12-11 11:55

**Housekeeping: a comment that still described the 10 km map.** The comment next to the map's bounding box in
`worker/wrangler.jsonc` said 10 x 10 km; it now says 20 x 20 km (the value itself was already right). Nothing changes on the site.

## 0.45.1 · 2026-12-11 11:52

**The page can be zoomed again.** The viewport forbade pinch-zoom of the page, which people with poor eyesight need for the
panels and text (the map itself still takes pinch for zooming the view). To keep iPhones from zooming in on the search
box when it gets focus, the box is a little larger on touch screens.

## 0.45.0 · 2026-12-11 11:38

**A message instead of a blank page without WebGL.** On a device or browser without WebGL (an old device, a blocked
graphics card, some in-app browsers) the page stayed empty. It now says that the 3D map cannot be shown here and what
to try (Dutch or English). If the browser takes the graphics away while you look (a tab that has been in the
background for long, a busy GPU), a note asks to reload when the map does not come back by itself. Without JavaScript
the page shows a one-line explanation too.

## 0.44.3 · 2026-12-11 11:24

**Safer defaults for every page and file.** The site now tells browsers not to guess file types
(`X-Content-Type-Options: nosniff`), to send only the site's address as referrer to other sites, and that it uses
no camera, microphone or location. Nothing changes for visitors.

## 0.44.2 · 2026-12-11 11:16

**Files are asked for less often.** Static files were sent with `max-age=0, must-revalidate`, so the browser asked
again for every file on every visit: a request per tile, hundreds when zoomed out. The hashed files in `/assets/` are
now cached for a year, and tiles and data for an hour, after which the old copy is shown straight away while a fresh
one is fetched in the background. A rebuilt map reaches a returning visitor within an hour plus one visit.

## 0.44.1 · 2026-12-11 10:52

**A smaller first visit, part two.** The far-view blocks are now loaded within 3 km (was 5 km, which is where the
fog is already thick): from the Dom view 15 blocks (15 MB) instead of 27 (25 MB). Together with the compression of
0.43.8 a first visit is about 24 MB, down from 52 MB. Further out they come in as you zoom out or move away; `?block=5000`
brings back the old reach. Eco 2 reaches 2.4 km (was 4 km, which would have been wider than the new default).

## 0.44.0 · 2026-12-11 10:48

**`?block=` to try another reach for the far view.** Like `?lod0=` and `?lod1=`: the distance in metres within which
the far-view blocks are loaded (default 5000, which brings in 27 blocks, 25 MB, at the Dom view). `?block=3000`
loads 15 (15 MB) and `?block=2000` 9 (10 MB). The default is unchanged.

## 0.43.8 · 2026-12-11 10:44

**A smaller first visit.** The tiles (about 45 MB of the 52 MB on a first visit) were sent uncompressed, because
Cloudflare only compresses file types on its list and `model/gltf-binary` is not on it. A `_headers` file now
serves `/tiles/*` as a type that is on it, so they travel compressed (brotli/zstd, about a third smaller: a first
visit is about 36 MB). Visitors who already have the tiles cached keep them.

## 0.43.7 · 2026-12-11 10:27

**No more kinks in the route lines.** Some operators draw their line with a small detour to every stop's own
coordinates: a few metres sideways off the road and straight back, which showed as a spike in the route line
and made the bus wiggle there (seen at Zeist, Molenweg on line 350). Those hooks and the repeated points are now
removed when the lines are built; about half of all lines had one or more. Rebuilt `transit.json` and the day files.

## 0.43.7 · 2026-12-11 10:27

**Less to load around you.** Houses with every roof detail now load within 800 m of the camera (was 1.1 km), and
the simpler version of the city within 2 km (was 3 km); further out the coarse far view takes over. From the Dom
view that is about 18 MB less to download at the start (the radii can be tried with `?lod0=` and `?lod1=` in metres).
Eco 2 loads the simpler version within 1.5 km (was 2.2 km).

## 0.43.6 · 2026-12-11 10:20

**A smaller height file.** The ground heights that vehicles, stop signs and the lights are placed with are now
rounded to 50 cm instead of 10 cm, which takes the file from 11 MB to 5 MB. Vehicles average their height over a
stretch of line anyway, so the difference (20 cm at most along the lines) does not show.

## 0.43.5 · 2026-12-11 09:56

**Less to download on the first visit.** The far view of the whole 20 x 20 km map was loaded in full (64 blocks,
52 MB) whether you looked at it or not. Now the blocks come in by distance: from the Dom view 27 of them (25 MB),
more as you zoom out or move away, and the ones far behind you are let go again. A zoomed-out view still loads them all.

## 0.43.4 · 2026-12-11 09:51

**The Dom tower is always the same model, at every distance.** It used to be part of the city's tiles, so zooming
out and in swapped it between the detailed tile, the simpler tile and the far block (which drew it as a plain
112 m box). It is now a mesh of its own (22 KB) that stays in place whatever the tiles do, and you can still click
it to select the building. The box of 0.43.3 was in the wrong tile and changed nothing; this replaces it.

## 0.43.3 · 2026-12-11 09:28

**No more box around the Dom when you zoom out and back in.** The far view of the city drew the Dom as a plain
112 m block of its footprint, and that block stayed on screen next to the detailed tower until every tile around
it had loaded again. The far view now uses the tower model itself.

## 0.43.2 · 2026-12-11 13:00

**The map runs lighter when you move around.** The simpler version of the city now takes over at 3 km instead of
4.5 km (it sits in the haze anyway), so about half as many pieces are drawn at once and the browser uses less
memory. New tiles come in one at a time instead of several in one frame, only the detailed tiles cast shadows, and
on a retina screen the picture is drawn at 1.5 times the pixels instead of 2.

## 0.43.1 · 2026-12-11 11:00

**Old links to a building or tree open it again.** Links made on the first 5 × 5 km map (tile names like `4_3`) pointed
at the wrong, far-away tile now that the map is 20 × 20 km. They look at the tile as named first and at the
old map's tile when the building or tree isn't there.

## 0.43.0 · 2026-12-11 09:30

**The map is four times as big again: 20 × 20 km around the Dom.** Now 10 km out on every side, so Zeist, Nieuwegein,
De Bilt, Maarssen and Houten are on it, with the land between: 1,600 tiles, about 330,000 buildings and 844,000 trees.
Zoomed out you see the whole area; the detailed tiles load as you move over it. The far view got lighter too
(terraced rows become one block, small sheds and low trees are left out), so zooming out over the whole map is
about as heavy as it was over 10 km. Live vehicles cover the whole area once the Worker and the relay have the wider
box, and visitors' pigeons can fly out to 15 km. The first load is about 57 MB.

## 0.42.2 · 2026-12-10 17:45

**Infi's office is just the office.** The squarish rooftop plant above the top floor is no longer orange or
outlined, and has no lit windows at night any more: it is plain grey cladding. The two small lower roofs at the
south end that didn't touch Infi's floor are no longer orange either.

## 0.42.1 · 2026-12-10 16:25

**No more exclamation marks above late vehicles.** The orange "!" that floated above buses, trams and trains
running 3 minutes or more late is gone. The count of late vehicles in the top left stays.

## 0.42.0 · 2026-12-10 16:15

**Departure boards show the platform and a countdown.** Each departure now says how long it is until it leaves
("4 min", or "now" under a minute) and names the platform: "spoor 5" for trains, "perron A1" for buses and
trams. A delayed train keeps its platform instead of losing it behind the delay.

## 0.41.0 · 2026-12-10 15:45

**The map is four times as big: 10 × 10 km around the Dom.** The city and its surroundings, 5 km out on
every side (it was 2.5 km). Buildings, ground, water, trees and the timetable (buses, trams and trains) cover the
whole area, and you can zoom out much further. Close to the camera the city is as detailed as before; further out
it is a coarser version that loads as you move, and the farthest parts are coarser still, so the whole map is
there when you zoom out. Live vehicles now show over the bigger area too, once the Worker and the relay have the
wider box. Shared links to a building or tree from before still open the same one.

## 0.40.3 · 2026-12-10 14:35

**Coupled train units show their cabs.** Where two units of a train are coupled (a VIRM-4 + VIRM-4, an SLT-4 +
SLT-6), the last car of one and the first car of the next now have sloped cab ends with a windscreen and a
slightly wider gap, as the real trains do. The cars inside one unit stay straight.

## 0.40.2 · 2026-12-10 14:32

**Trains with a sloped front and back.** The first and last car of a train now lean back towards the roof, like
the tram's cab ends. The cars in between stay straight.

## 0.40.1 · 2026-12-10 14:30

**Trams with proper cab ends.** Where the two coupled trams meet, and at the nose and tail of the set, a tram
now has a sloped front with a tall dark windscreen in a yellow frame over a charcoal panel, and a wider gap
between the two trams. The joints between sections inside one tram have no windscreen any more. The same goes
for buses and trains: only the first and last car show a windscreen and the end colour.

## 0.40.0 · 2026-12-10 14:20

**New train and tram colours.** Intercity trains are yellow with a blue band round the windows, Sprinters are
white with blue and yellow noses, and the Utram is a yellow frame round charcoal sides. Which one a train is
comes from its service (Intercity or Sprinter), or from its unit type when NS gives no service. The windows are
one dark row along the whole train, and the nose and tail got dark windows too. Vehicles that run on the
timetable alone are no longer drawn paler: you now see it in the vehicle's pane ("Position: from the
timetable") and in the count under the mode buttons.

## 0.39.0 · 2026-12-10 14:10

**NS's own delays, platforms and cut routes on the train boards.** The relay now also listens to NS's
departure boards (NDOV InfoPlus DVS, the same port as the train positions) for Utrecht Centraal, Overvecht,
Zuilen, Vaartsche Rijn and Lunetten. A train on a board shows NS's delay instead of our estimate from its
GPS position, and it does so before the train is in view. A changed platform is shown in orange, a train
NS has cut short reads "Eindigt in …", and a replacement bus reads "bus i.p.v. trein". Whole-train
cancellations are not shown yet: none came through in 20 minutes of listening, so the relay logs any
change code it does not know, with its cause, to learn that one from real data. Without the relay the
boards keep using the timetable and our own delay.

## 0.38.3 · 2026-12-10 11:55

**Trains, trams and buses ride on viaducts and bridges instead of the ground below them.** At Utrecht
Vaartsche Rijn the trains sank 4 to 6 m into the canal and roads under the station's viaduct, and buses
dipped into the water on longer bridges. The height grid now also says, per mode, whether its track or road
is on the ground or raised (from the BGT level of the surface it runs on), and a vehicle takes the deck
height where its own surface is raised. A road under a railway viaduct stays on the ground.

## 0.38.2 · 2026-12-10 11:40

**A train turning round is no longer shown as two coupled trains.** At its terminus a train carries on
under a new number, while NS keeps sending the old number for a minute or two. Both share the same train
sets, so the panel read "4936 + 5735" as if two trains were coupled. The old number is now recognised as
the train's previous run: it is hidden, and a link to it shows the train under its new number.

## 0.38.1 · 2026-12-10 11:32

**Mode chips in three colours.** The bus, tram and train chips were all yellow and hard to tell apart.
The bus stays U-OV yellow, the tram is U-OV grey with yellow text and the train is NS blue with NS
yellow text and a thin yellow edge.

## 0.38.0 · 2026-12-10 11:26

**Railway disruptions.** NS faults, engineering works and calamities around Utrecht come in about every 2
minutes. The affected track glows on the map, red for a fault and orange for works. A line in the panel
("1 storing · 1× werkzaamheden op het spoor") opens the list: what is going on, the cause, until when and
NS's advice, with a button that flies to the track when it lies in the map.

## 0.37.0 · 2026-12-10 11:13

**Infi's floor.** The top floor of the south end of the office strip along the tracks (Arthur van
Schendelstraat 500), where Infi sits, is a piece of its own. It is dimmed orange with orange outlines,
by day and by night, and a click turns it bright orange and opens a pane with Infi's name, "Software op
maat" and a link to infi.nl. `?b=4_3:infi` links to it. The rest of the building is selected as before.

## 0.36.0 · 2026-12-10 11:11

**Neighbourhood and "mail this tree".** A register tree's panel shows its neighbourhood (buurt) and
district (wijk) from the municipal tree map, and a "Mail deze boom" link to the city's mail-a-tree
address for that tree.

## 0.35.0 · 2026-12-10 10:50

**Addresses.** The building pane shows the building's addresses: one in full with its postcode, or a
number range per street with a count ("Oudegracht 120–134 · 8 adressen"). The search box also finds
addresses and streets on the map: the camera flies there in an arc, up, over and down. An address then
has its building selected. Addresses come live from the BAG via PDOK.

## 0.34.0 · 2026-12-10 10:48

**Compass rose.** A small compass rose under the panel (above it on phones) shows which way is north, and
turns along with the view. A tap, or the N key, turns the view smoothly back to north up, looking at the
same spot from the same distance and angle.

## 0.33.0 · 2026-12-10 10:43

**Install as an app.** The site has a web app manifest with icons, so Chrome, Edge and Android offer to
install it. Installed, it opens in its own window without browser bars, with the Dom tower as its icon.

## 0.32.1 · 2026-12-10 10:37

**Dashed route line, stops in its colour.** The selected vehicle's route line is dashed, with the dashes
scaled to the zoom so they look the same near and far. Its stop discs take the line's colour instead of
white, and the faded grey of the line for stops already passed.

## 0.32.0 · 2026-12-10 10:36

**Automatic eco level remembered.** The level eco mode switched itself to is kept for a week as a hint:
the next visit opens at it (Eco 2 then also without anti-aliasing) instead of spending its first seconds
at settings the device can't manage. After a week a visit measures again from full quality, so a device
that turns out fast enough goes back up. Pressing the Eco button still wins.

## 0.31.1 · 2026-12-10 10:34

**No more 60 m trees.** Some trees found only in the elevation data (AHN) stood 60 m tall: they were really
high-rises still marked "under construction" in the building register (around Jaarbeurs) and cranes or
masts. Buildings that are not drawn now still hide their roofs from the tree finder, and anything taller
than 45 m is no longer taken for a tree.

## 0.31.0 · 2026-12-10 10:30

**Ride along.** The vehicle pane has a seat picker (Links · Bestuurder · Rechts): ride along in the front
car from the driver's seat or a window seat, with a window frame around the view. Drag or Q/E/R/F to look
around (the view eases back), Esc or the seat again to get off. Signs, markers and the route line are
sized for street level; a vehicle reported on top of yours is not drawn. `?seat=` shares the ride.

## 0.30.1 · 2026-12-10 10:13

**Tram stops get their own sign and board.** Tram platforms that lie apart from the bus stops of the same
name (Station Vaartsche Rijn, Stadion Galgenwaard, 24 Oktoberplein-Zuid, Winkelc. Kanaleneiland) were
hidden under one shared sign; now each part has its own sign where it is, with its own departure board.
Tram-only stops get a tram pictogram, and boards and search say Tramhalte, Bus- en tramhalte, Halte or
Station. Older `?s=` links open the largest part. fce4d09

## 0.30.0 · 2026-12-10 10:01

**Eco 2 for really slow devices.** On top of Eco: no anti-aliasing, pixel size 2, detailed tiles only
within 600 m, nearer fog with nothing drawn beyond it, no fireworks, no headlight beams. The Eco button
cycles Eco, Eco 2, off; auto-eco takes a second step when Eco still runs under 20 fps; `?eco=0|1|2`.
Vehicles out of view no longer get their cars placed (at every level). fc05108

## 0.29.0 · 2026-12-10 09:30

**`?eco=` parameter.** Forces eco mode on or off for one visit (kiosks, demos) without remembering it. The
README now lists every URL parameter. 91f4629

## 0.28.1 · 2026-12-09 19:59

**Thinner route line.** The selected vehicle's route line is half as wide again; stop discs keep their
size. 8fc27fc

## 0.28.0 · 2026-12-09 19:57

**Search and mode chips.** A search box finds lines (then only that line is drawn) and stops (flies there,
opens the board); the bus, tram and train chips toggle those modes. `?modes=`, `?line=`. 5490293

## 0.27.0 · 2026-12-09 19:52

**King's Day.** Bunting across the canals, the flag with the orange pennant on the Dom, the Dom lit orange
at night, an orange title. a94833b

## 0.26.0 · 2026-12-09 19:45

**Idle pause and automatic eco mode.** After 5 minutes without input the live data and pigeons stop until
the next input (`?kiosk` never idles); eco mode switches on by itself under 25 fps unless the button was
ever pressed. 67c9214

## 0.25.0 · 2026-12-09 19:37

**Vehicle lights.** Head and tail lights on buses, trams and trains, with a beam on the road at night.
a5f7b77

## 0.24.0 · 2026-12-09 19:26

**Other visitors as pigeons.** Everyone else looking at the city right now circles the Dom as a pigeon.
1092909

## 0.23.1 · 2026-12-09 19:17

**Bigger Christmas tree.** The tree on Neude is three times bigger, 45 m. 62b8e4a

## 0.23.0 · 2026-12-09 19:05

**Vehicles at their real length.** Trains from their NS unit numbers (coupled train numbers drawn as one
train), buses from their fleet number, trams as the usual coupled Urbos set of 75 m. 344b966, d14091d,
8b54217

## 0.22.0 · 2026-12-09 18:21

**Keyboard controls and eco mode.** WASD/arrows, Q/E, R/F, +/−, Esc, Home; an Eco button for 30 fps, 1x
resolution, no shadows and slower polling. 6d1e325

## 0.21.0 · 2026-12-09 18:04

**Domstad.online.** New title, description, Twitter tags, JSON-LD and share image. 2020584

## 0.20.0 · 2026-12-09 16:24

**The Dom lit at night.** Floodlit stone, glowing niches and the lantern. abc19c4

## 0.19.0 · 2026-12-09 16:11

**New Year's Eve fireworks** over the city, with smoke haze after midnight. 60e5f9a

## 0.18.0 · 2026-12-09 16:03

**December lights.** Lights along the canals and a Christmas tree on Neude; `?event=`. ee13fd9

## 0.17.0 · 2026-12-09 15:48

**Departure boards.** Every stop and station has a sign; a click opens its departures with live delays,
cancellations and platforms. `?s=`. c567f8a

## 0.16.0 · 2026-12-09 15:41

**Late marker and x-ray.** An orange "!" floats over vehicles 3+ min late; the selected vehicle shows
through roofs and buildings and can be clicked through them. 73193c5

## 0.15.0 · 2026-12-09 15:25

**English interface.** Follows the browser language; NL/EN toggle; `?lang=`. 2953d90

## 0.14.1 · 2026-12-09 15:17

**Vehicles on the ground.** Vehicles follow the smoothed ground, without riding on decks or pitching up
and down. 0121b57

## 0.14.0 · 2026-12-09 15:09

**Real liveries.** Buses, trams and trains in their operator's colours. 3e1b2b3

## 0.13.0 · 2026-12-09 15:02

**Route and next stops.** The selected vehicle shows its route line with stop discs and its next stops
with expected times; picking hits moving vehicles and the whole length of a train. 3d1cb6f, 385c0f2,
39ca83f, 6b02a89

## 0.12.0 · 2026-12-09 14:53

**Shareable selection.** Selected buildings and trees go into the link (`?b=`, `?t=`). 2af4c51

## 0.11.0 · 2026-12-09 14:46

**Trees.** 74,000 trees at their real place and size from the municipal register and AHN6, with species,
planting year and a Wikipedia link; terrain moved to AHN6. 4f4efff, b363146

## 0.10.0 · 2026-12-09 14:32

**Share links.** The address follows the view (`?cam=`, `?v=`, `?hour=`) and a Deel button shares it;
no polling in a hidden tab. 5aaf884

## 0.9.0 · 2026-12-09 13:28

**Detailed Dom tower.** The 3DBAG Dom is replaced with Infi's detailed model. a82042c

## 0.8.0 · 2026-12-09 13:16

**NDOV relay.** Buses and trains move every few seconds instead of every few minutes, from KV6 and the NS
position feed via a relay on a VM. e4f3194

## 0.7.1 · 2026-12-09 12:51

**OVapi rate limits.** No more 429s: requests spaced by time and fetched at most every 2 minutes,
conditionally. 6f96a77, a6ff1bc, ef83a88

## 0.7.0 · 2026-12-09 09:57

**Real roof colours** from the PDOK aerial photo. b6db891

## 0.6.0 · 2026-12-09 09:27

**Window letters** on the Infi office facade, as seen from the train. 3ae43b2

## 0.5.0 · 2026-12-09 08:44

**Real terrain.** Ground, bridges and viaducts at their measured AHN height; each canal at its own water
level. 7a83b1a

## 0.4.0 · 2026-12-09 08:10

**Fresher live positions.** The cron refreshes three times a minute from OVapi's fresher feed and the
client polls every 10 s; trains are matched to their timetable trip by train number and driven by it.
ff1ea13

## 0.3.0 · 2026-12-08 16:29

**SEO, icon and a simpler panel.** Share tags, favicon, the Dom tower icon, a simpler controls panel and
new screenshots. e040532, c4648c6, 14a53ab, caf1f14

## 0.2.0 · 2026-12-08 15:42

**Live data.** Vehicles from a cron Worker and R2, driven by the timetable. 9cddd5b

## 0.1.0 · 2026-12-08 14:45

**First version.** Utrecht in 3D (3DBAG buildings and BGT ground in 100 tiles around the Dom), with live
buses, trams and trains. 449f1b6
