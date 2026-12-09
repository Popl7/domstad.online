export type Season = 'spring' | 'summer' | 'autumn' | 'winter' | 'snow';
export type Mode = 'bus' | 'tram' | 'train';

export interface BuildingSel {
  kind: 'building';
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
  nr: number | null; // municipal tree number; null for trees found only in the height data
  year: number | null;
  height: number;
  species: string | null; // Dutch name
  sci: string | null;     // scientific name, with cultivar
}
export type Selection = BuildingSel | VehicleSel | TreeSel;

export const ui = $state({
  timeMode: 'live' as 'live' | 'manual',
  hour: 12,
  season: 'auto' as Season | 'auto',
  pixel: 1, // render-pixel size in CSS px (1 = off: native resolution, max 2x)
  follow: false,
  selection: null as Selection | null,
});

// shareable view settings: ?hour=21.5&season=snow&pixel=1&cam=x,y,z,tx,tz&v=<vehicle id>
// (cam, v and hour are kept up to date by url.ts)
const q = new URLSearchParams(location.search);
if (q.has('hour')) { ui.timeMode = 'manual'; ui.hour = Number(q.get('hour')); }
if (q.has('season')) ui.season = q.get('season') as Season;
if (q.has('pixel')) ui.pixel = Number(q.get('pixel'));
export const initialCam = q.get('cam')?.split(',').map(Number);
/** Vehicle to find and follow once the live data is in (a shared link). */
export const initialVehicle = q.get('v');
/** Roofs in their real colour from the PDOK aerial photo; ?roofs=palette for the stylised colours. */
export const photoRoofs = q.get('roofs') !== 'palette';

export const stats = $state({
  tilesLoaded: 0,
  tilesLoading: 0,
  vehicles: { bus: 0, tram: 0, train: 0 } as Record<Mode, number>,
  scheduled: 0, // vehicles shown from the timetable only (no realtime for that trip)
  dataAge: 0, // s: age of the vehicles.json snapshot at the last poll
  updated: 0, // ms epoch of last successful poll
  error: '',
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
