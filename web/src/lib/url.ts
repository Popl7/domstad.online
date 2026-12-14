/**
 * The address bar follows the view, so a reload or a shared link opens the same scene:
 * ?cam=x,y,z,targetX,targetZ (scene metres), ?v=<vehicle id> (followed vehicle), ?hour=21.5 (fixed time),
 * ?b=<tile>:<BAG id> (selected building), ?t=<tile>:<tree number> or <tile>:~<feature id> (selected tree),
 * ?s=<stop name> (departure board of a stop or station), ?modes=bus,tram (only those modes drawn),
 * ?line=12 (only that line drawn), ?seat=driver|left|right (riding along in the ?v= vehicle; no ?cam= then),
 * ?nave=1 (the Domkerk's nave shown, as it stood until 1674), ?season=snow (spring, summer, autumn, winter, snow;
 * absent: the season of today). Other parameters (pixel, eco, debug, ...) are left as they are.
 *
 * encodeSearch and parseView are pure (no window), so they can be tested; writeView applies the result.
 */
export interface ViewState {
  cam: string | null;
  v: string | null;
  hour: string | null;
  b: string | null;
  t: string | null;
  s: string | null;
  modes: string | null;
  line: string | null;
  seat: string | null;
  nave: string | null;
  season: string | null;
}

/** Where you sit when riding along in the front car: the driver's seat, or a window seat on either side. */
export type Seat = 'driver' | 'left' | 'right';
export const SEATS: Seat[] = ['left', 'driver', 'right'];

/** The look of the trees and the ground; winter has bare trees, snow has snow as well. */
export type Season = 'spring' | 'summer' | 'autumn' | 'winter' | 'snow';
export const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter', 'snow'];

/** Building or tree to select from a shared link: ?b=4_5:<BAG id>, ?t=4_5:<tree number>,
 *  or ?t=4_5:~<feature id> for a tree that is only in the height data (no number; valid for this bake). */
export interface Pick { kind: 'building' | 'tree'; tile: string; key: string }

/** What a shared link asks for. Absent or invalid values are null. */
export interface SharedView {
  /** camera x, y, z, target x, target z: only when all five are numbers */
  cam: number[] | null;
  v: string | null;
  hour: number | null;
  pick: Pick | null;
  s: string | null;
  /** the modes to draw (?modes=bus,tram); null: all */
  modes: Set<string> | null;
  line: string | null;
  seat: Seat | null;
  nave: boolean;
  season: Season | null;
}

// URLSearchParams.toString() escapes ':' and ',', which makes ids and camera values unreadable
const enc = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ':').replace(/%2C/gi, ',');

/** The query string (with its '?', or '' when empty) for `search` with the view's parameters set or removed. */
export function encodeSearch(search: string, view: ViewState): string {
  const q = new URLSearchParams(search);
  for (const [k, val] of Object.entries(view)) {
    if (val == null) q.delete(k);
    else q.set(k, val);
  }
  const out = [...q].map(([k, val]) => `${enc(k)}=${enc(val)}`).join('&');
  return out ? `?${out}` : '';
}

export function parseView(search: string): SharedView {
  const q = new URLSearchParams(search);
  const cam = q.get('cam')?.split(',').map(Number);
  let pick: Pick | null = null;
  for (const [k, kind] of [['b', 'building'], ['t', 'tree']] as const) {
    const m = q.get(k)?.match(/^(\d+_\d+):(~?\d+|[a-z]+)$/);
    if (m) { pick = { kind, tile: m[1], key: m[2] }; break; }
  }
  const hour = q.get('hour');
  return {
    cam: cam?.length === 5 && cam.every(Number.isFinite) ? cam : null,
    v: q.get('v'),
    hour: hour != null && hour !== '' && Number.isFinite(Number(hour)) ? Number(hour) : null,
    pick,
    s: q.get('s'),
    modes: q.has('modes') ? new Set(q.get('modes')!.split(',')) : null,
    line: q.get('line') || null,
    seat: SEATS.find((s) => s === q.get('seat')) ?? null,
    nave: q.get('nave') === '1',
    season: SEASONS.find((s) => s === q.get('season')) ?? null,
  };
}

export function writeView(view: ViewState) {
  const url = `${location.pathname}${encodeSearch(location.search, view)}${location.hash}`;
  if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', url);
}

/** Share the current address: the share sheet on touch devices, the clipboard elsewhere. */
export async function shareView(title: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = location.href;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title, url });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared'; // the user closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
