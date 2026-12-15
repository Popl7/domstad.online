// NS disruptions (faults, planned works, calamities) touching the scene or a station next to it, from
// disruptions.json: written by the Worker cron about every 2 minutes from NS's disruptions API.
// Polled every 2 minutes while the tab is visible and someone is around (as the vehicles are).
import { fetchFirst } from './vehicles';
import { disruptionState, stats } from '../state.svelte';

/** As the Worker writes it (worker/src/index.ts). affected: the stations of each stretch actually
 *  affected, in order; published: every station NS reports it for. */
export interface Disruption {
  id: string;
  type: 'DISRUPTION' | 'MAINTENANCE' | 'CALAMITY' | string;
  title: string;
  level?: string;
  impact?: number;
  situation?: string;
  cause?: string;
  advice?: string;
  until?: string;
  start?: string;
  end?: string;
  affected: string[][];
  published: string[];
}

/** Colours of the kinds: faults and calamities red, planned works orange (the HUD dot and label). */
export const DISRUPTION_COLOR = { fault: '#e0533d', works: '#ff9a1f' };
export const disruptionColor = (type: string) => (type === 'MAINTENANCE' ? DISRUPTION_COLOR.works : DISRUPTION_COLOR.fault);

const POLL_MS = 120_000;

// ?debug=disruption: a made-up fault between Utrecht Centraal and Utrecht Overvecht, to see the list
const FAKE: Disruption | null = new URLSearchParams(location.search).get('debug') === 'disruption' ? {
  id: 'debug', type: 'DISRUPTION', title: 'Utrecht - Amersfoort (test)', level: 'NO_TRAINS', impact: 4,
  situation: 'Door een seinstoring rijden er tussen Utrecht Centraal en Utrecht Overvecht geen treinen.',
  cause: 'seinstoring', until: 'Dit duurt tot ongeveer 14:00 uur.',
  affected: [['Utrecht Centraal', 'Utrecht Overvecht']], published: ['Utrecht Centraal', 'Utrecht Overvecht'],
} : null;

/** Start polling; returns a function that stops it. */
export function watchDisruptions(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = 0;
  const poll = async () => {
    if (document.hidden || stats.idle) return;
    last = Date.now();
    try {
      const f: { d: Disruption[] } = await (await fetchFirst('disruptions.json')).json();
      const list = [...(FAKE ? [FAKE] : []), ...(f.d ?? [])];
      // order: faults and calamities first, then the bigger impact
      list.sort((a, b) => Number(a.type === 'MAINTENANCE') - Number(b.type === 'MAINTENANCE') || (b.impact ?? 0) - (a.impact ?? 0));
      if (JSON.stringify(list) !== JSON.stringify(disruptionState.list)) disruptionState.list = list;
    } catch {
      // keep the last list; the next poll tries again
      if (FAKE && !disruptionState.list.length) disruptionState.list = [FAKE];
    }
  };
  // back in view or active again after a while: catch up at once
  const onBack = () => { if (!document.hidden && !stats.idle && Date.now() - last > POLL_MS) poll(); };
  document.addEventListener('visibilitychange', onBack);
  const idleTimer = setInterval(onBack, 10_000);
  poll();
  timer = setInterval(poll, POLL_MS);
  return () => {
    clearInterval(timer);
    clearInterval(idleTimer);
    document.removeEventListener('visibilitychange', onBack);
  };
}
