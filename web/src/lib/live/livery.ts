import { Color } from 'three';
import type { Mode } from '../state.svelte';
import type { RouteInfo } from './transit';
import { nsUnit } from './fleet';

/**
 * Real-world liveries, per operator / brand. Since December 2025 nearly everything in Utrecht
 * is yellow: U-OV (Transdev in the city, Keolis in the region) runs yellow/grey buses and
 * yellow/charcoal trams, NS Intercity trains are yellow with a blue band round the windows, and
 * NS Sprinters are white with blue and yellow ends.
 *
 * Each vehicle is drawn from parts (see carGeometry); a livery gives each part its colour.
 */
export const PARTS = ['skirt', 'body', 'band', 'glass', 'upper', 'roof', 'ends', 'screen'] as const;
type Part = (typeof PARTS)[number];

/** 'screen' (the windscreen of a cab end) is always the glass colour, so a livery doesn't list it */
interface LiveryDef extends Record<Exclude<Part, 'screen'>, string> {
  /** HUD chip background and text, and the colour of the selected vehicle's route line */
  chip: string; chipText: string; route: string;
}

const GLASS = '#232a33';
const yellowGrey = (yellow: string, grey: string, roof: string) =>
  ({ skirt: grey, body: yellow, band: yellow, glass: GLASS, upper: yellow, roof, ends: yellow });

const DEFS = {
  // U-OV: the province's yellow (GTFS brand colour fcd900) with grey: buses and trams alike
  uov: { ...yellowGrey('#fcd900', '#55595e', '#a3a7ab'), chip: '#fcd900', chipText: '#2b2e33', route: '#fcd900' },
  // Utram (Urbos): yellow frame round charcoal sides
  utram: { skirt: '#fcd900', body: '#2e3237', band: '#fcd900', glass: GLASS, upper: '#fcd900', roof: '#a3a7ab', ends: '#fcd900',
    chip: '#fcd900', chipText: '#2b2e33', route: '#fcd900' },
  // NS Intercity: yellow with a blue skirt and a blue band round the windows (NS yellow / NS blue)
  nsIntercity: { ...yellowGrey('#ffc917', '#003082', '#8d9196'), band: '#003082',
    chip: '#ffc917', chipText: '#003082', route: '#ffc917' },
  // NS Sprinter: white with blue, and yellow noses
  nsSprinter: { skirt: '#003082', body: '#f1f3f5', band: '#0063d3', glass: GLASS, upper: '#f1f3f5', roof: '#8d9196', ends: '#ffc917',
    chip: '#ffc917', chipText: '#003082', route: '#ffc917' },
  // DB ICE: light grey with the red stripe low on the sides
  ice: { skirt: '#ec0016', body: '#eceeef', band: '#eceeef', glass: GLASS, upper: '#eceeef', roof: '#c9cccf', ends: '#eceeef',
    chip: '#eceeef', chipText: '#ec0016', route: '#ec0016' },
  // ÖBB Nightjet: midnight blue all over
  nightjet: { skirt: '#1d2b4f', body: '#1d2b4f', band: '#1d2b4f', glass: '#10151d', upper: '#1d2b4f', roof: '#6b7078', ends: '#1d2b4f',
    chip: '#1d2b4f', chipText: '#ffffff', route: '#5b7fd6' },
  // Qbuzz (DMG concession): grey sides, only front and rear in the brand colour
  qbuzzBlue: { skirt: '#4b4e52', body: '#71757a', band: '#71757a', glass: GLASS, upper: '#71757a', roof: '#b5b8bb', ends: '#00a7e1',
    chip: '#00a7e1', chipText: '#ffffff', route: '#00a7e1' },   // snelBuzz
  qbuzzGreen: { skirt: '#4b4e52', body: '#71757a', band: '#71757a', glass: GLASS, upper: '#71757a', roof: '#b5b8bb', ends: '#50af46',
    chip: '#50af46', chipText: '#ffffff', route: '#50af46' },   // stads- en streekBuzz
  // Transdev's own lines: light grey with a red roof
  transdev: { skirt: '#8b8f93', body: '#d9dcde', band: '#d9dcde', glass: GLASS, upper: '#e30613', roof: '#e30613', ends: '#d9dcde',
    chip: '#e30613', chipText: '#ffffff', route: '#e30613' },
  // operators whose livery we don't know: a plain white vehicle
  generic: { skirt: '#7d8186', body: '#e9ebec', band: '#e9ebec', glass: GLASS, upper: '#e9ebec', roof: '#b9bcbf', ends: '#e9ebec',
    chip: '#d0d4d8', chipText: '#111111', route: '#ffffff' },
} satisfies Record<string, LiveryDef>;

export type Livery = keyof typeof DEFS;
export const LIVERIES = Object.keys(DEFS) as Livery[];
export const liveryIndex = (l: Livery) => LIVERIES.indexOf(l);
export const liveryStyle = (l: Livery) => DEFS[l];

/** All part colours, livery after livery, for the vehicle shader (linear, like vertex colours). */
export const liveryColors = (): Color[] => LIVERIES.flatMap((l) => PARTS.map((p) => new Color(DEFS[l][p === 'screen' ? 'glass' : p])));

const UOV = new Set(['UOV', 'CXX', 'KEOLIS']);
const QBUZZ_GREEN = new Set(['90']);

/** Sprinter by the GTFS route name ("Sprinter" / "Intercity"), else by the type of the first unit. */
function isSprinter(route?: RouteInfo, units?: string[]): boolean {
  if (route?.n === 'Sprinter') return true;
  if (route?.n === 'Intercity') return false;
  const type = units?.length ? nsUnit(units[0])?.type : undefined;
  return !!type && /^(SNG|SLT|Flirt)/.test(type);
}

/**
 * The livery for a vehicle: by the route's agency when known, else by the operator code of a
 * realtime vehicle id (KV6 "kv6:CXX:..."), and for trains by train type / service name.
 */
export function liveryOf(mode: Mode, route?: RouteInfo, operatorCode?: string, trainType?: string, units?: string[]): Livery {
  const agency = route?.a ?? operatorCode;
  if (mode === 'train') {
    const name = `${route?.n ?? ''} ${trainType ?? ''}`;
    if (/\bICE\b/i.test(name)) return 'ice';
    if (/nightjet|\bNJ\b/i.test(name)) return 'nightjet';
    // NS also runs the NSI Eurocity Direct (ICNG in NS colours); live trains come from the NS API
    if (!agency || agency === 'NS' || agency === 'NSI') return isSprinter(route, units) ? 'nsSprinter' : 'nsIntercity';
    return 'generic';
  }
  if (mode === 'tram') return 'utram';
  if (agency && UOV.has(agency)) return 'uov';
  if (agency === 'QBUZZ') return route && QBUZZ_GREEN.has(route.n) ? 'qbuzzGreen' : 'qbuzzBlue';
  if (agency === 'TRANSDEV') return 'transdev';
  return 'generic';
}
