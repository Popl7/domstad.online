<script lang="ts">
  // Riding along (ride.ts): the inside of the vehicle around the view, so it reads as sitting in it.
  // Driver: windscreen pillars, the roof edge and the dashboard; window seat: the window frame with a
  // post and the sill. Dark interior with a thin stripe in the vehicle's livery colour. Drawn in a
  // 100 x 100 box stretched over the screen; it takes no clicks (dragging looks around).
  import { ui } from '../state.svelte';
  import { world } from '../world';
  import { liveryStyle } from '../live/livery';

  const vehicle = $derived(ui.ride && ui.selection?.kind === 'vehicle' ? world.vehicles?.find(ui.selection.vid) : undefined);
  const accent = $derived(vehicle ? liveryStyle(vehicle.livery).chip : '#ffcc00');
  const INSIDE = '#171b22';
</script>

{#if ui.ride}
  <svg class="ride-frame" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {#if ui.ride === 'driver'}
      <!-- roof edge, pillars, dashboard -->
      <path fill={INSIDE} d="M0 0 H100 V5 Q50 7.5 0 5 Z" />
      <path fill={INSIDE} d="M0 0 H6 L2.5 100 H0 Z" />
      <path fill={INSIDE} d="M100 0 H94 L97.5 100 H100 Z" />
      <path fill={INSIDE} d="M0 84 Q50 78 100 84 V100 H0 Z" />
      <path fill="none" stroke={accent} stroke-width="0.5" vector-effect="non-scaling-stroke"
        d="M0 84 Q50 78 100 84" />
      <!-- the mirror -->
      <rect x="44" y="5.5" width="12" height="3.2" rx="1" fill="#252b35" />
    {:else}
      <!-- window frame (even-odd: the window is the hole), a post, the sill -->
      <path fill={INSIDE} fill-rule="evenodd"
        d="M0 0 H100 V100 H0 Z M7 13 Q7 10 10 10 H90 Q93 10 93 13 V74 Q93 77 90 77 H10 Q7 77 7 74 Z" />
      <rect x={ui.ride === 'left' ? 62 : 36} y="10" width="2.4" height="67" fill={INSIDE} />
      <path fill="none" stroke={accent} stroke-width="0.5" vector-effect="non-scaling-stroke" d="M0 83 H100" />
    {/if}
  </svg>
{/if}

<style>
  .ride-frame {
    position: fixed;
    inset: 0; /* the visible screen, also while a phone's address bar comes and goes (100vh did not) */
    width: 100%;
    height: 100%;
    pointer-events: none;
    opacity: 0.94;
    animation: in 0.8s ease-out;
  }
  @keyframes in { from { opacity: 0; } }
</style>
