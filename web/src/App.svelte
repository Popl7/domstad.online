<script lang="ts">
  import { Canvas } from '@threlte/core';
  import { NoToneMapping, PCFShadowMap, WebGLRenderer } from 'three';
  import Scene from './lib/scene/Scene.svelte';
  import Hud from './lib/ui/Hud.svelte';
  import RideFrame from './lib/ui/RideFrame.svelte';
  import { ui } from './lib/state.svelte';
  import { tr } from './lib/i18n.svelte';

  // Pixel look: render at 1/n resolution and let CSS upscale with nearest-neighbour.
  // Eco mode renders at 1x (a quarter of the pixels on a phone) and only when the scene asks
  // (it caps the frame rate, see Scene.svelte); Eco 2 at pixel size 2.
  const pixel = $derived(Math.max(ui.pixel, ui.eco >= 2 ? 2 : 1));
  const dpr = $derived(pixel > 1 ? 1 / pixel : ui.eco ? 1 : Math.min(window.devicePixelRatio, 1.5));
  // Anti-aliasing is fixed when the renderer is made: off when the page opens in Eco 2 (a level switched
  // to during a visit gets it from the next one; the level is remembered).
  const antialias = ui.eco < 2;

  // No WebGL (an old device, a blocked GPU, some in-app browsers) would leave a blank page: say so instead.
  // The probe context is released at once, browsers allow only a handful of them.
  const hasWebgl = (() => {
    try {
      const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return !!gl;
    } catch {
      return false;
    }
  })();
  let failed = $state(!hasWebgl); // no WebGL, or the renderer could not be made
  const RELOAD_KEY = 'ctxReload';
  let lost = $state(false);       // the browser took the GPU context away (three.js restores it when it can)
  const T = $derived(tr());

  const createRenderer = (canvas: HTMLCanvasElement) => {
    canvas.addEventListener('webglcontextlost', () => (lost = true));
    // three.js gets its own resources back, but the scene stays blank afterwards (tried by losing the context on
    // purpose). The address bar holds the view, so a reload puts the visitor back where they were. At most once
    // a minute, and not at all when sessionStorage is blocked, so a bad GPU cannot make it loop.
    canvas.addEventListener('webglcontextrestored', () => {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
        if (Date.now() - last < 60_000) return; // reloaded just now: keep the note, the visitor decides
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        location.reload();
      } catch { /* no sessionStorage: leave the note up */ }
    });
    try {
      return new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias, alpha: true });
    } catch (e) {
      failed = true;
      throw e;
    }
  };
</script>

{#if failed}
  <div class="fallback" role="alert">
    <h1>Domstad</h1>
    <h2>{T.noWebglTitle}</h2>
    <p>{T.noWebgl}</p>
  </div>
{:else}
  <div class="stage" class:pixel={pixel > 1} role="img" aria-label={T.mapLabel}>
    <Canvas {dpr} {createRenderer} toneMapping={NoToneMapping} shadows={PCFShadowMap} renderMode={ui.eco ? 'manual' : 'always'}>
      <Scene />
    </Canvas>
  </div>
  <RideFrame />
  <Hud />
  {#if lost}<div class="graphics-lost panel" role="status">{T.graphicsLost}</div>{/if}
{/if}
