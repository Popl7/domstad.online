/**
 * The address bar follows the view, so a reload or a shared link opens the same scene:
 * ?cam=x,y,z,targetX,targetZ (scene metres), ?v=<vehicle id> (followed vehicle), ?hour=21.5 (fixed time),
 * ?b=<tile>:<BAG id> (selected building), ?t=<tile>:<tree number> or <tile>:~<feature id> (selected tree),
 * ?s=<stop name> (departure board of a stop or station), ?modes=bus,tram (only those modes drawn),
 * ?line=12 (only that line drawn), ?seat=driver|left|right (riding along in the ?v= vehicle; no ?cam= then),
 * ?nave=1 (the Domkerk's nave shown, as it stood until 1674).
 * Other parameters (season, pixel, eco, debug, ...) are left as they are.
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
}

// URLSearchParams.toString() escapes ':' and ',', which makes ids and camera values unreadable
const enc = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ':').replace(/%2C/gi, ',');

export function writeView(view: ViewState) {
  const q = new URLSearchParams(location.search);
  for (const [k, val] of Object.entries(view)) {
    if (val == null) q.delete(k);
    else q.set(k, val);
  }
  const search = [...q].map(([k, val]) => `${enc(k)}=${enc(val)}`).join('&');
  const url = `${location.pathname}${search ? `?${search}` : ''}${location.hash}`;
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
