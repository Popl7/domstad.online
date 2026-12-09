<script lang="ts">
  import { onMount } from 'svelte';
  import { photoRoofs, stats, ui } from '../state.svelte';
  import { world } from '../world';
  import { shareView } from '../url';
  import { liveryStyle } from '../live/livery';

  let now = $state(Date.now());
  onMount(() => {
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });

  const total = $derived(stats.vehicles.bus + stats.vehicles.tram + stats.vehicles.train);
  const ago = $derived(stats.updated ? Math.round((now - stats.updated) / 1000) : null);
  const clock = $derived.by(() => {
    if (ui.timeMode === 'live') return new Date(now).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
    const h = Math.floor(ui.hour), m = Math.round((ui.hour % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  });

  // vehicle details are read from the (non-reactive) manager on every tick
  const vehicle = $derived.by(() => {
    now;
    const s = ui.selection;
    return s?.kind === 'vehicle' ? world.vehicles?.find(s.vid) : undefined;
  });

  const NEXT_SHOWN = 5;
  const nextStops = $derived(vehicle && world.vehicles ? world.vehicles.nextStops(vehicle) : []);

  /** "Utrecht, Neude" -> "Neude" (other towns keep their name); platform as the timetable gives it. */
  function stopName(name: string) { return name.replace(/^Utrecht, /, ''); }
  function platformText(mode: string, name: string, p?: string) {
    if (!p || name.includes(`(${p})`)) return '';
    return mode === 'train' ? `spoor ${p}` : `perron ${p}`;
  }
  function hhmm(sec: number) {
    const m = Math.round(sec / 60) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  // share the current view (the address bar already holds camera, vehicle and time)
  let shared = $state<'' | 'view' | 'vehicle' | 'pick'>('');
  let sharedMsg = $state('');
  async function share(what: 'view' | 'vehicle' | 'pick') {
    world.syncUrl?.();
    const v = what === 'vehicle' ? vehicle : undefined;
    const s = what === 'pick' ? ui.selection : null;
    const title = v
      ? `${MODE_NL[v.mode]} ${v.route?.n ?? v.trainType ?? ''}${v.headsign ? ` naar ${v.headsign}` : ''} · Domstad Live`
      : s?.kind === 'building' ? `Pand${s.year ? ` uit ${s.year}` : ''} · Domstad Live`
      : s?.kind === 'tree' ? `${s.species ?? 'Boom'} · Domstad Live`
      : 'Domstad Live · low-poly Utrecht';
    const r = await shareView(title);
    if (r === 'shared') return;
    sharedMsg = r === 'copied' ? 'link gekopieerd' : 'kopiëren mislukt';
    shared = what;
    setTimeout(() => (shared = ''), 2000);
  }

  function delayText(d: number) {
    const m = Math.round(d / 60);
    return m === 0 ? 'op tijd' : m > 0 ? `+${m} min` : `${m} min (vroeg)`;
  }

  function ageText(year: number) {
    const a = new Date(now).getFullYear() - year;
    return a <= 0 ? 'dit jaar' : a === 1 ? '1 jaar geleden' : `${a} jaar geleden`;
  }
  // the species without its cultivar ("Acer campestre 'Elsrijk'" -> "Acer campestre"); Wikipedia's
  // search jumps straight to the article (or the Dutch-named one it redirects to)
  const wikiUrl = (sci: string) =>
    `https://nl.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(sci.split(/\s*\(?'/)[0])}`;

  const MODE_NL = { bus: 'Bus', tram: 'Tram', train: 'Trein' };
  const ROOF = { slanted: 'schuin', multiple_horizontal: 'plat, meerdere niveaus', single_horizontal: 'plat', horizontal: 'plat' } as Record<string, string>;
</script>

{#snippet shareIcon()}
  <!-- arrow out of an open box -->
  <svg viewBox="0 0 14 16" aria-hidden="true"><path d="M7 10.5V1.5M3.8 4.5 7 1.3l3.2 3.2M4.5 7H2v7.5h10V7H9.5" /></svg>
{/snippet}

{#snippet sharePick()}
  <div class="row end">
    <button class="share" onclick={() => share('pick')}>{@render shareIcon()}{shared === 'pick' ? sharedMsg : 'Deel link'}</button>
  </div>
{/snippet}

<header class="panel title">
  <h1>Domstad <span class="live" class:off={!!stats.error}>● live</span></h1>
  <div class="row">
    <span class="chip bus">{stats.vehicles.bus} bus</span>
    <span class="chip tram">{stats.vehicles.tram} tram</span>
    <span class="chip train">{stats.vehicles.train} trein</span>
  </div>
  <div class="muted">
    {#if stats.error}{stats.error}{:else if ago != null}{total} voertuigen · data {stats.dataAge + ago}s oud{:else}verbinden…{/if}
  </div>
  {#if stats.scheduled > 0}
    <div class="muted"><span class="sched-dot"></span>{stats.scheduled} volgens dienstregeling (geen live positie)</div>
  {/if}
  {#if stats.tilesLoading > 0}
    <div class="muted">stad laden… {stats.tilesLoaded}/100</div>
  {/if}
</header>

<section class="panel controls">
  <div class="row top">
    <div class="clock">{clock}</div>
    <label class="row">
      <input type="checkbox" checked={ui.timeMode === 'live'}
        onchange={(e) => (ui.timeMode = e.currentTarget.checked ? 'live' : 'manual')} />
      live
    </label>
  </div>
  {#if ui.timeMode === 'manual'}
    <input type="range" min="0" max="23.75" step="0.25" bind:value={ui.hour} />
  {/if}
  <div class="row buttons">
  <button class="dom" onclick={() => world.resetView?.()}>
    <!-- Dom tower outline: two square stages, octagonal lantern, spire, door -->
    <svg viewBox="-0.5 0 11 24.5" aria-hidden="true">
      <path d="M1 23V13H2V8H3.4V3.6L5 1l1.6 2.6V8H8V13H9V23Z M4 23v-4.5a1 1 0 0 1 2 0V23" />
    </svg>
    Dom
  </button>
  <button class="share" onclick={() => share('view')} title="link naar deze weergave">{@render shareIcon()}Deel</button>
  </div>
  {#if shared === 'view'}<div class="muted">{sharedMsg}</div>{/if}
</section>

{#if ui.selection}
  <section class="panel inspect">
    <button class="close" onclick={() => (ui.selection = null)} aria-label="sluiten">×</button>
    {#if ui.selection.kind === 'building'}
      <h2>Pand</h2>
      <dl>
        <dt>Bouwjaar</dt><dd>{ui.selection.year ?? '–'}</dd>
        <dt>Hoogte</dt><dd>{ui.selection.height} m</dd>
        <dt>Dak</dt><dd>{ROOF[ui.selection.roof ?? ''] ?? ui.selection.roof ?? '–'}</dd>
        <dt>BAG-id</dt>
        <dd><a href={`https://bagviewer.kadaster.nl/lvbag/bag-viewer/?objectId=${ui.selection.id}`} target="_blank" rel="noopener">{ui.selection.id}</a></dd>
      </dl>
      {@render sharePick()}
    {:else if ui.selection.kind === 'tree'}
      {@const t = ui.selection}
      <h2>{t.species ?? 'Boom'}</h2>
      {#if t.sci}
        <div class="sci"><a href={wikiUrl(t.sci)} target="_blank" rel="noopener">{t.sci}</a></div>
      {/if}
      <dl>
        {#if t.year}<dt>Geplant</dt><dd>{t.year} <span class="age">· {ageText(t.year)}</span></dd>{/if}
        <dt>Hoogte</dt><dd>{t.height} m</dd>
        {#if t.nr != null}<dt>Boomnummer</dt><dd>{t.nr}</dd>{/if}
      </dl>
      {#if t.nr == null}
        <p class="muted">Niet in de bomenkaart van de gemeente: gevonden in de hoogtedata (AHN), soort onbekend.</p>
      {/if}
      {@render sharePick()}
    {:else if vehicle}
      <h2>
        <span class="chip" style:background={liveryStyle(vehicle.livery).chip} style:color={liveryStyle(vehicle.livery).chipText}>{MODE_NL[vehicle.mode]} {vehicle.route?.n ?? vehicle.trainType ?? ''}</span>
      </h2>
      <dl>
        {#if vehicle.headsign}<dt>Richting</dt><dd>{vehicle.headsign}</dd>{/if}
        {#if vehicle.mode === 'train'}
          <dt>Treinnr.</dt><dd>{vehicle.label}</dd>
          {#if vehicle.speed != null}<dt>Snelheid</dt><dd>{vehicle.speed} km/u</dd>{/if}
        {:else}
          {#if vehicle.live}<dt>Voertuig</dt><dd>{vehicle.label ?? '–'}</dd>{/if}
        {/if}
        <dt>Vervoerder</dt><dd>{vehicle.operator}</dd>
        {#if !vehicle.live}
          <dt>Positie</dt><dd>volgens dienstregeling<br /><span class="muted">geen live data voor deze rit</span></dd>
        {:else}
          {#if vehicle.trip}<dt>Vertraging</dt><dd>{delayText(vehicle.delay)}</dd>{/if}
          <dt>Laatste fix</dt><dd>{Math.max(0, Math.round(now / 1000 - vehicle.fixTs))}s oud</dd>
        {/if}
      </dl>
      {#if nextStops.length}
        <h3>Volgende haltes</h3>
        <ol class="stops">
          {#each nextStops.slice(0, NEXT_SHOWN) as ns}
            <li class:here={ns.here}>
              <span class="time">{hhmm(ns.time)}</span>
              <span class="name">{stopName(ns.stop.name)}{#if ns.here}<span class="muted">&nbsp;· hier</span>{/if}</span>
              {#if platformText(vehicle.mode, ns.stop.name, ns.stop.platform)}<span class="muted">{platformText(vehicle.mode, ns.stop.name, ns.stop.platform)}</span>{/if}
            </li>
          {/each}
        </ol>
        {#if nextStops.length > NEXT_SHOWN}<div class="muted">en nog {nextStops.length - NEXT_SHOWN} haltes</div>{/if}
      {/if}
      <div class="row between">
        <label class="row"><input type="checkbox" bind:checked={ui.follow} /> volgen</label>
        <button class="share" onclick={() => share('vehicle')}>{@render shareIcon()}{shared === 'vehicle' ? sharedMsg : 'Deel link'}</button>
      </div>
    {:else}
      <p class="muted">Voertuig niet meer in beeld.</p>
    {/if}
  </section>
{/if}

<footer class="attribution">
  Gebouwen © <a href="https://3dbag.nl" target="_blank" rel="noopener">3DBAG</a> (CC BY 4.0) ·
  BGT © <a href="https://www.pdok.nl" target="_blank" rel="noopener">PDOK/Kadaster</a> ·
  {#if photoRoofs}Daken: luchtfoto © <a href="https://www.beeldmateriaal.nl" target="_blank" rel="noopener">Beeldmateriaal Nederland</a> (CC BY 4.0) ·{/if}
  OV <a href="https://ovapi.nl" target="_blank" rel="noopener">OVapi</a>/NDOV ·
  Treinen © NS ·
  slepen: schuiven · rechts-slepen: draaien · scrollen: zoomen · klik: info
</footer>
