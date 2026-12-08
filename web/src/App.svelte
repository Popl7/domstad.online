<script lang="ts">
  import { Canvas } from '@threlte/core';
  import { NoToneMapping, PCFShadowMap } from 'three';
  import Scene from './lib/scene/Scene.svelte';
  import Hud from './lib/ui/Hud.svelte';
  import { ui } from './lib/state.svelte';

  // Pixel look: render at 1/n resolution and let CSS upscale with nearest-neighbour.
  const dpr = $derived(ui.pixel <= 1 ? Math.min(window.devicePixelRatio, 2) : 1 / ui.pixel);
</script>

<div class="stage" class:pixel={ui.pixel > 1}>
  <Canvas {dpr} toneMapping={NoToneMapping} shadows={PCFShadowMap} renderMode="always">
    <Scene />
  </Canvas>
</div>
<Hud />
