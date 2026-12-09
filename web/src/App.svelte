<script lang="ts">
  import { Canvas } from '@threlte/core';
  import { NoToneMapping, PCFShadowMap } from 'three';
  import Scene from './lib/scene/Scene.svelte';
  import Hud from './lib/ui/Hud.svelte';
  import { ui } from './lib/state.svelte';

  // Pixel look: render at 1/n resolution and let CSS upscale with nearest-neighbour.
  // Eco mode renders at 1x (a quarter of the pixels on a phone) and only when the scene asks
  // (it caps the frame rate, see Scene.svelte).
  const dpr = $derived(ui.pixel > 1 ? 1 / ui.pixel : ui.eco ? 1 : Math.min(window.devicePixelRatio, 2));
</script>

<div class="stage" class:pixel={ui.pixel > 1}>
  <Canvas {dpr} toneMapping={NoToneMapping} shadows={PCFShadowMap} renderMode={ui.eco ? 'manual' : 'always'}>
    <Scene />
  </Canvas>
</div>
<Hud />
