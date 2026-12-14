import type { Disruption } from './live/disruptions';
import { parseView, type Pick, type Season, type Seat } from './url';

export type Mode = 'bus' | 'tram' | 'train';
export { SEASONS, SEATS, type Pick, type Season, type Seat } from './url';
/** The tabs of the info dialog. */
export type InfoTab = 'about' | 'controls' | 'sources';
export const INFO_TABS: InfoTab[] = ['about', 'controls', 'sources'];

/** The Domkerk's buildings, which get cards of their own: the tower and the church (BAG ids), the nave that
 *  collapsed in 1674 and the cloister (info rows of their own, pipeline/config.py NAVE_ID and CLOISTER_ID). */
export const DOMKERK = { tower: '0344100000039864', church: '0344100000069167', nave: 'schip', cloister: 'kloostergang' };

export interface BuildingSel {
  kind: 'building';
  tile: string; // "4_5"
  mid: number;  // feature id in the tile (1-based row of its info file)
  id: string;
  year: number | null;
  height: number;
  roof: string | null;
}
export interface VehicleSel {
  kind: 'vehicle';
  vid: string;
}
export interface TreeSel {
  kind: 'tree';
  tile: string;
  mid: number;
  nr: number | null; // municipal tree number; null for trees found only in the height data
  year: number | null;
  height: number;
  species: string | null; // Dutch name
  sci: string | null;     // scientific name, with cultivar
  buurt: string | null;   // neighbourhood and district, from the register
  wijk: string | null;
}
/** A stop or station (all its platforms and bays), showing its departure board. */
export interface StopSel {
  kind: 'stop';
  key: string; // StopGroup.key
}
/** The list of NS disruptions touching the scene (live/disruptions.ts). */
export interface DisruptionsSel {
  kind: 'disruptions';
}
/** The vehicles of one line (a route's short name), the line the map is filtered to (ui.line). */
export interface LineSel {
  kind: 'line';
  name: string;
}
export type Selection = BuildingSel | VehicleSel | TreeSel | StopSel | DisruptionsSel | LineSel;

/** NS disruptions (faults, works, calamities) touching the scene or a station next to it, newest poll. */
export const disruptionState = $state({
  list: [] as Disruption[],
  onMap: [] as string[], // ids of those with affected track in the scene (drawn, and "show" flies there)
});

/**
 * Eco levels: 0 off; 1 Eco (30 fps, 1x resolution, no shadows, slower polling); 2 Eco 2 for really slow
 * devices (on top: no anti-aliasing, pixel size 2, detailed tiles only close by, nearer fog with nothing
 * drawn beyond it, no fireworks, no headlight beams). Remembered in the browser (it is about the device,
 * so it is not in shared links). ?eco=0|1|2 forces a level for this visit (a kiosk on a weak display, a
 * demo at full quality): not remembered, not written back to the address, and it counts as a choice, so
 * the level is never changed by itself.
 * Without a choice, the level eco mode switched itself to (autoEco) is remembered as a hint for ECO_HINT_DAYS:
 * the next visit opens at it (Eco 2 then also without anti-aliasing, which is fixed at load) instead of
 * spending its first seconds at settings the device can't manage. When the hint expires, a visit measures
 * again from full quality, so a device that turns out fast enough goes back up.
 */
export type EcoLevel = 0 | 1 | 2;
/**
 * The browser's data saver is on (Chrome on Android, "Lite mode"; navigator.connection.saveData): without a choice the
 * visit opens at Eco 2, which loads detailed tiles only close by (a smaller first load) and polls less often.
 * Not remembered: the next visit asks the browser again.
 */
const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
const ECO_KEY = 'eco';
const HINT_KEY = 'ecoAuto';
const ECO_HINT_DAYS = 7;
interface EcoHint { level: EcoLevel; fps: number; at: number }
const asLevel = (v: string | null): EcoLevel | null => (v === '0' || v === '1' || v === '2' ? (Number(v) as EcoLevel) : null);
const ecoParam = asLevel(new URLSearchParams(location.search).get('eco'));
const ecoStored = (() => {
  try { return asLevel(localStorage.getItem(ECO_KEY)); } catch { return null; }
})();
let ecoPressed = ecoParam !== null || ecoStored !== null;
const dataSaver = !ecoPressed && saveData;
const ecoHint = ecoPressed || dataSaver ? null : (() => {
  try {
    const h = JSON.parse(localStorage.getItem(HINT_KEY) ?? 'null') as EcoHint | null;
    const fresh = h && (h.level === 1 || h.level === 2) && Date.now() - h.at < ECO_HINT_DAYS * 86_400_000;
    return fresh ? h : null;
  } catch { return null; }
})();
function saveHint(h: EcoHint | null) {
  try {
    if (h) localStorage.setItem(HINT_KEY, JSON.stringify(h)); else localStorage.removeItem(HINT_KEY);
  } catch { /* storage blocked */ }
}
export function setEco(level: EcoLevel) {
  ecoPressed = true;
  ui.eco = level;
  try { localStorage.setItem(ECO_KEY, String(level)); } catch { /* storage blocked */ }
  saveHint(null); // a choice replaces the hint
}
/** Has an eco level ever been chosen in this browser (or by the address)? Then it is never changed by itself. */
export function ecoChosen() {
  return ecoPressed;
}
/** Eco (or Eco 2) switched on by itself (a slow device, see Scene.svelte); remembered as a hint. */
export function autoEco(level: EcoLevel, fps: number) {
  ui.eco = level;
  stats.autoEco = { level, fps, at: Date.now() };
  saveHint({ level, fps, at: Date.now() });
}
/** Measured at full quality and fast enough: no hint (an expired one goes). */
export function noAutoEco() {
  saveHint(null);
}

export const ui = $state({
  timeMode: 'live' as 'live' | 'manual',
  hour: 12,
  season: 'auto' as Season | 'auto',
  pixel: 1, // render-pixel size in CSS px (1 = off: native resolution, max 2x)
  eco: (ecoParam ?? ecoStored ?? (dataSaver ? 2 : ecoHint?.level) ?? 0) as EcoLevel, // low power, see EcoLevel
  follow: false,
  /** the address the search box flew to; the building pane names it first while that building is selected */
  searchedAddress: null as { label: string; building: string } | null,
  /** riding along in the selected vehicle, from this seat (ride.ts); null: the map view */
  ride: null as Seat | null,
  selection: null as Selection | null,
  /** which modes are drawn (the bus/tram/train chips) */
  show: { bus: true, tram: true, train: true } as Record<Mode, boolean>,
  /** only this line is drawn (a route's short name: "12", "22", "Intercity"); null: all lines */
  line: null as string | null,
  /** the info dialog (InfoDialog.svelte) open on this tab; null: closed */
  info: null as InfoTab | null,
  /** the Domkerk's nave is shown (as it stood until 1674); ?nave=1 */
  nave: false,
});

// shareable view settings: ?hour=21.5&season=snow&pixel=1&cam=x,y,z,tx,tz&v=<vehicle id>&b=..&t=..&s=..
// (cam, v, b, t, s, hour and season are kept up to date by url.ts)
const q = new URLSearchParams(location.search);
const shared = parseView(location.search);
if (shared.hour != null) { ui.timeMode = 'manual'; ui.hour = shared.hour; }
if (shared.season) ui.season = shared.season;
if (q.has('pixel')) ui.pixel = Number(q.get('pixel'));
// ?modes=bus,tram: only those modes drawn; ?line=12: only that line
if (shared.modes) for (const m of ['bus', 'tram', 'train'] as Mode[]) ui.show[m] = shared.modes.has(m);
if (shared.line) ui.line = shared.line;
if (shared.nave) ui.nave = true;
/** Does a vehicle pass the mode and line filters? `show` and `line` are read from ui once per frame. */
export function passesFilter(mode: Mode, routeName: string | undefined, show: Record<Mode, boolean>, line: string | null) {
  return show[mode] && (!line || routeName?.toLowerCase() === line.toLowerCase());
}
/** ?kiosk: a wall display nobody touches; never goes idle (idle.ts) */
export const kiosk = q.has('kiosk');
/** Camera from a shared link: x, y, z, target x, target z. */
export const initialCam = shared.cam ?? undefined;
/** Vehicle to find and follow once the live data is in (a shared link). */
export const initialVehicle = shared.v;
/** ?seat=driver|left|right with ?v=: ride along in that seat once the vehicle is found. */
export const initialSeat: Seat | null = shared.seat;
/** Building or tree to select once its tile is in (a shared link), see Pick. */
export const initialPick: Pick | null = shared.pick;
/** The link key of a selected building or tree. */
export function pickKey(s: BuildingSel | TreeSel) {
  return `${s.tile}:${s.kind === 'building' ? s.id : s.nr ?? `~${s.mid}`}`;
}
/** Stop or station whose departure board to open once the timetable is in (a shared link): ?s=<stop name>. */
export const initialStop = shared.s;
/** Roofs in their real colour from the PDOK aerial photo; ?roofs=palette for the stylised colours. */
export const photoRoofs = q.get('roofs') !== 'palette';

/** Which way the map looks: compass bearing in whole degrees (0 north, 90 east), for the compass rose. */
export const view = $state({ heading: 0 });

export const stats = $state({
  tilesLoaded: 0, // far versions in, of the tilesTotal the view wants
  tilesTotal: 100,
  tilesLoading: 0, // tiles the view still waits for
  // the loading bar (tiles.ts): files of the view (detailed and far versions) in, of the ones it wants
  filesLoaded: 0,
  filesTotal: 0,
  firstLoad: true, // until the first view is complete: the bar shows MB then
  bytesIn: 0, // tile bytes over the network so far (not from the browser's cache)
  bytesGuess: 0, // bytesIn plus the files still to come at their average size; 0: too early to say
  vehicles: { bus: 0, tram: 0, train: 0 } as Record<Mode, number>,
  scheduled: 0, // vehicles shown from the timetable only (no realtime for that trip)
  late: 0, // live vehicles running 3+ min behind (they get a halo)
  dataAge: 0, // s: age of the vehicles.json snapshot at the last poll
  updated: 0, // ms epoch of last successful poll
  error: '',
  others: 0, // other visitors here now (their pigeons circle the Dom)
  idle: false, // no input for a while (idle.ts): no polling, no pigeons
  // an eco level switched on by itself, and why (a remembered hint: shown again when the page opens)
  autoEco: (ecoHint ? { level: ecoHint.level, fps: ecoHint.fps, at: Date.now() } : null) as EcoHint | null,
  dataSaver: dataSaver ? Date.now() : 0, // when the data saver put Eco 2 on (ms epoch); 0: it didn't
});

export function currentSeason(): Season {
  if (ui.season !== 'auto') return ui.season;
  const m = new Date().getMonth();
  return m < 2 || m === 11 ? 'winter' : m < 5 ? 'spring' : m < 8 ? 'summer' : 'autumn';
}

export function sceneDate(): Date {
  if (ui.timeMode === 'live') return new Date();
  const d = new Date();
  d.setHours(Math.floor(ui.hour), Math.round((ui.hour % 1) * 60), 0, 0);
  return d;
}
