// Idle: no mouse, touch, wheel or key input for IDLE_MS. Then the live data stops (no polling, no pigeons)
// until the next input, which catches up at once. ?kiosk (a wall display nobody touches) never goes idle,
// nor does riding along in a vehicle.
import { kiosk, stats, ui } from './state.svelte';

const IDLE_MS = 5 * 60_000;
const CHECK_MS = 10_000;
const EVENTS = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'] as const;

/** Start watching for input; returns a function that stops it. */
export function watchIdle(): () => void {
  if (kiosk) return () => {};
  let last = Date.now();
  const onInput = () => {
    last = Date.now();
    if (stats.idle) stats.idle = false;
  };
  for (const e of EVENTS) window.addEventListener(e, onInput, { passive: true, capture: true });
  const timer = setInterval(() => {
    if (ui.ride) last = Date.now(); // riding along is watching, not idling
    if (!stats.idle && Date.now() - last >= IDLE_MS) stats.idle = true;
  }, CHECK_MS);
  return () => {
    for (const e of EVENTS) window.removeEventListener(e, onInput, { capture: true });
    clearInterval(timer);
    stats.idle = false;
  };
}
