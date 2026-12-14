/**
 * The visitor asked for less motion (the system setting "reduce motion", prefers-reduced-motion: reduce): the camera
 * never glides by itself: flights, the turn to north, catching up with a followed vehicle and getting into one jump,
 * and the map stops when a drag does (no sliding on). No fireworks (their flashes light up the whole city), and the
 * New Year greeting doesn't shimmer (app.css). Read live, so changing the setting applies without a reload.
 */
const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = () => query?.matches ?? false;
