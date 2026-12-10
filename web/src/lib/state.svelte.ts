export type Season = 'spring' | 'summer' | 'autumn' | 'winter' | 'snow';
export type Mode = 'bus' | 'tram' | 'train';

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
}
/** A stop or station (all its platforms and bays), showing its departure board. */
export interface StopSel {
  kind: 'stop';
  key: string; // StopGroup.key
}
export type Selection = BuildingSel | VehicleSel | TreeSel | StopSel;

/** Eco mode is remembered in the browser (it is about the device, so it is not in shared links).
 *  ?eco=1|0 forces it for this visit (a kiosk on a weak display, a demo at full quality): not remembered,
 *  not written back to the address, and it counts as a choice, so eco mode is never switched on by itself. */
const ECO_KEY = 'eco';
const ecoParam = new URLSearchParams(location.search).get('eco');
const ecoForced = ecoParam === '1' || ecoParam === '0';
function loadEco() {
  if (ecoForced) return ecoParam === '1';
  try { return localStorage.getItem(ECO_KEY) === '1'; } catch { return false; }
}
let ecoPressed = ecoForced || (() => {
  try { return localStorage.getItem(ECO_KEY) !== null; } catch { return false; }
})();
export function setEco(on: boolean) {
  ecoPressed = true;
  ui.eco = on;
  try { localStorage.setItem(ECO_KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
}
/** Has the Eco button ever been pressed in this browser? Then eco mode is never switched on by itself. */
export function ecoChosen() {
  return ecoPressed;
}
/** Eco mode switched on by itself (a slow device, see Scene.svelte); not remembered, measured every visit. */
export function autoEco(fps: number) {
  ui.eco = true;
  stats.autoEco = { fps, at: Date.now() };
}

export const ui = $state({
  timeMode: 'live' as 'live' | 'manual',
  hour: 12,
  season: 'auto' as Season | 'auto',
  pixel: 1, // render-pixel size in CSS px (1 = off: native resolution, max 2x)
  eco: loadEco(), // low power: 30 fps, 1x resolution, no shadows, slower polling
  follow: false,
  selection: null as Selection | null,
  /** which modes are drawn (the bus/tram/train chips) */
  show: { bus: true, tram: true, train: true } as Record<Mode, boolean>,
  /** only this line is drawn (a route's short name: "12", "22", "Intercity"); null: all lines */
  line: null as string | null,
});

// shareable view settings: ?hour=21.5&season=snow&pixel=1&cam=x,y,z,tx,tz&v=<vehicle id>&b=..&t=..&s=..
// (cam, v, b, t, s and hour are kept up to date by url.ts)
const q = new URLSearchParams(location.search);
if (q.has('hour')) { ui.timeMode = 'manual'; ui.hour = Number(q.get('hour')); }
if (q.has('season')) ui.season = q.get('season') as Season;
if (q.has('pixel')) ui.pixel = Number(q.get('pixel'));
// ?modes=bus,tram: only those modes drawn; ?line=12: only that line
if (q.has('modes')) {
  const on = new Set(q.get('modes')!.split(','));
  for (const m of ['bus', 'tram', 'train'] as Mode[]) ui.show[m] = on.has(m);
}
if (q.get('line')) ui.line = q.get('line');
/** Does a vehicle pass the mode and line filters? `show` and `line` are read from ui once per frame. */
export function passesFilter(mode: Mode, routeName: string | undefined, show: Record<Mode, boolean>, line: string | null) {
  return show[mode] && (!line || routeName?.toLowerCase() === line.toLowerCase());
}
/** ?kiosk: a wall display nobody touches; never goes idle (idle.ts) */
export const kiosk = q.has('kiosk');
export const initialCam = q.get('cam')?.split(',').map(Number);
/** Vehicle to find and follow once the live data is in (a shared link). */
export const initialVehicle = q.get('v');
/** Building or tree to select once its tile is in (a shared link): ?b=4_5:<BAG id>, ?t=4_5:<tree number>,
 *  or ?t=4_5:~<feature id> for a tree that is only in the height data (no number; valid for this bake). */
export interface Pick { kind: 'building' | 'tree'; tile: string; key: string }
export const initialPick: Pick | null = (() => {
  for (const [k, kind] of [['b', 'building'], ['t', 'tree']] as const) {
    const m = q.get(k)?.match(/^(\d+_\d+):(~?\d+)$/);
    if (m) return { kind, tile: m[1], key: m[2] };
  }
  return null;
})();
/** The link key of a selected building or tree. */
export function pickKey(s: BuildingSel | TreeSel) {
  return `${s.tile}:${s.kind === 'building' ? s.id : s.nr ?? `~${s.mid}`}`;
}
/** Stop or station whose departure board to open once the timetable is in (a shared link): ?s=<stop name>. */
export const initialStop = q.get('s');
/** Roofs in their real colour from the PDOK aerial photo; ?roofs=palette for the stylised colours. */
export const photoRoofs = q.get('roofs') !== 'palette';

export const stats = $state({
  tilesLoaded: 0,
  tilesLoading: 0,
  vehicles: { bus: 0, tram: 0, train: 0 } as Record<Mode, number>,
  scheduled: 0, // vehicles shown from the timetable only (no realtime for that trip)
  late: 0, // live vehicles running 3+ min behind (they get a halo)
  dataAge: 0, // s: age of the vehicles.json snapshot at the last poll
  updated: 0, // ms epoch of last successful poll
  error: '',
  others: 0, // other visitors here now (their pigeons circle the Dom)
  idle: false, // no input for a while (idle.ts): no polling, no pigeons
  autoEco: null as { fps: number; at: number } | null, // eco mode switched on by itself, and why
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
