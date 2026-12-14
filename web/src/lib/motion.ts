/**
 * The visitor asked for less motion (the system setting "reduce motion", prefers-reduced-motion: reduce): camera
 * flights and the turn to north jump instead of gliding, no fireworks (their flashes light up the whole city), and
 * the New Year greeting doesn't shimmer (app.css). Read live, so changing the setting applies without a reload.
 */
const query = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = () => query?.matches ?? false;
