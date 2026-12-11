<script lang="ts">
  import { Canvas } from '@threlte/core';
  import { NoToneMapping, PCFShadowMap, WebGLRenderer } from 'three';
  import Scene from './lib/scene/Scene.svelte';
  import Hud from './lib/ui/Hud.svelte';
  import RideFrame from './lib/ui/RideFrame.svelte';
  import { ui } from './lib/state.svelte';

  // Pixel look: render at 1/n resolution and let CSS upscale with nearest-neighbour.
  // Eco mode renders at 1x (a quarter of the pixels on a phone) and only when the scene asks
  // (it caps the frame rate, see Scene.svelte); Eco 2 at pixel size 2.
  const pixel = $derived(Math.max(ui.pixel, ui.eco >= 2 ? 2 : 1));
  const dpr = $derived(pixel > 1 ? 1 / pixel : ui.eco ? 1 : Math.min(window.devicePixelRatio, 1.5));
  // Anti-aliasing is fixed when the renderer is made: off when the page opens in Eco 2 (a level switched
  // to during a visit gets it from the next one; the level is remembered).
  const antialias = ui.eco < 2;
  const createRenderer = (canvas: HTMLCanvasElement) =>
    new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias, alpha: true });
</script>

<div class="stage" class:pixel={pixel > 1}>
  <Canvas {dpr} {createRenderer} toneMapping={NoToneMapping} shadows={PCFShadowMap} renderMode={ui.eco ? 'manual' : 'always'}>
    <Scene />
  </Canvas>
</div>
<RideFrame />
<Hud />
