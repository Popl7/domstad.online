<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { currentSeason, disruptionState, sceneDate, setEco, stats, ui, view } from '../state.svelte';
  import { disruptionColor } from '../scene/disruptionLayer';
  import { countdown, happyNewYear, kingsDay } from '../calendar';
  import { world } from '../world';
  import { shareView } from '../url';
  import { liveryOf, liveryStyle } from '../live/livery';
  import { stockText } from '../live/fleet';
  import type { RouteInfo } from '../live/transit';
  import type { LiveVehicle, NextStop } from '../live/vehicles';
  import { i18n, setLang, tr } from '../i18n.svelte';
  import { search, type Hit } from '../search';
  import { DOMKERK, SEASONS, SEATS, type Mode, type Season } from '../state.svelte';
  import { addressesOf, searchPlaces, summarize, type Address, type PlaceHit } from '../live/bag';
  import InfoDialog from './InfoDialog.svelte';

  const T = $derived(tr());
  let now = $state(Date.now());
  onMount(() => {
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });

  /** bytes as whole MB (one decimal under 10) */
  const mb = (b: number) => (b < 10e6 ? (b / 1e6).toFixed(1) : String(Math.round(b / 1e6)));

  const total = $derived(stats.vehicles.bus + stats.vehicles.tram + stats.vehicles.train);

  // Phones (app.css, the "compact" query) fold the title panel's extra status lines away behind a toggle,
  // show the inspect panel as a sheet below the title panel (its height is measured for that), and shrink
  // the vehicle panel to a bar while riding along, with a toggle for the rest.
  let statusOpen = $state(false);
  let rideOpen = $state(false);
  $effect(() => { if (!ui.ride) rideOpen = false; });
  let titleHeight = $state(0);

  // the mode chips toggle a mode; the search box finds a line (then only that line is drawn) or a stop
  const MODES: Mode[] = ['bus', 'tram', 'train'];
  let query = $state('');
  let hitIndex = $state(0);
  // addresses and streets come from PDOK, a moment after typing stops; each keystroke drops the request before
  let places = $state<PlaceHit[]>([]);
  let placesBusy = $state(false);
  $effect(() => {
    const q = query;
    places = [];
    placesBusy = false;
    if (q.trim().length < 3) return;
    const ctl = new AbortController();
    placesBusy = true;
    const t = setTimeout(() => {
      searchPlaces(q, ctl.signal)
        .then((p) => { places = p; })
        .catch(() => {}) // PDOK unreachable: lines and stops still search
        .finally(() => { if (!ctl.signal.aborted) placesBusy = false; });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  });
  const hits = $derived<(Hit | PlaceHit)[]>([...search(query, world.vehicles), ...places]);
  $effect(() => { query; hitIndex = 0; });
  const hitKey = (h: Hit | PlaceHit) => h.kind + (h.kind === 'line' ? h.name : h.kind === 'stop' ? h.key : h.label);
  /** "Oudegracht 12, 3511AN Utrecht" -> ["Oudegracht 12", "3511 AN"]; "Kanaalstraat, Utrecht" -> ["Kanaalstraat", ""] */
  function placeParts(label: string): [string, string] {
    const [name, rest = ''] = label.split(', ');
    return [name, rest.replace(/\s*Utrecht$/, '').replace(/^(\d{4})([A-Z]{2})$/, '$1 $2')];
  }
  function lineMode(name: string): Mode {
    const r = Object.values(world.vehicles?.network?.routes ?? {}).find((x) => x.n === name);
    return r?.t === 0 ? 'tram' : r?.t === 2 ? 'train' : 'bus';
  }
  function choose(h: Hit | PlaceHit) {
    if (h.kind === 'line') {
      ui.line = h.name;
      ui.show[h.mode] = true;
      openLine(h.name, searchInput);
    } else if (h.kind === 'stop') {
      panelFocus(searchInput);
      world.focusStop?.(h.key);
    } else {
      panelFocus(searchInput); // (the building's panel opens once its tile is in, if the address has one)
      world.focusPlace?.(h);
    }
    query = '';
  }
  let searchInput = $state<HTMLInputElement>();

  /** The line's panel: its vehicles (from the search, or the line's name above the search box). */
  function openLine(name: string, from: HTMLElement | undefined) {
    panelFocus(from ?? null);
    ui.selection = { kind: 'line', name };
  }
  // the line panel belongs to the filter: it goes when the filter goes or changes
  $effect(() => {
    const s = ui.selection;
    if (s?.kind === 'line' && s.name !== ui.line) ui.selection = null;
  });

  // Keyboard and screen readers (#55): a panel opened from the panels (a search hit, a departure, the disruptions
  // line) gets the focus on its heading, so it is read out and Tab goes on inside it; closing it (Esc, ×) puts
  // the focus back where it came from. A click on the map moves no focus. Not back into the search box after a
  // tap (a phone would bring up its keyboard), only when the keyboard was used last.
  let inspect = $state<HTMLElement>();
  let focusUntil = 0; // ms epoch: the next panel to open before then takes the focus
  let focusBack: HTMLElement | null = null;
  let keyedLast = false;
  onMount(() => {
    const key = () => (keyedLast = true), point = () => (keyedLast = false);
    addEventListener('keydown', key, true);
    addEventListener('pointerdown', point, true);
    return () => { removeEventListener('keydown', key, true); removeEventListener('pointerdown', point, true); };
  });
  /** The next panel to open (within a few seconds: an address's building can take a moment) takes the focus;
   *  `from` gets it back when the panel closes (undefined: keep the one from before, e.g. stop board -> vehicle). */
  function panelFocus(from?: HTMLElement | null) {
    focusUntil = Date.now() + 8000;
    if (from !== undefined) focusBack = from;
  }
  const selectionKey = $derived.by(() => {
    const s = ui.selection;
    if (!s) return '';
    return s.kind + ':' + ('vid' in s ? s.vid : 'key' in s ? s.key : 'name' in s ? s.name : 'mid' in s ? `${s.tile}:${s.mid}` : '');
  });
  $effect(() => {
    if (!selectionKey) {
      // closed: back to where the panel was opened from, if the focus was in the panel (now gone: on the body)
      const back = focusBack;
      focusBack = null;
      focusUntil = 0;
      const typed = back instanceof HTMLInputElement;
      if (back?.isConnected && document.activeElement === document.body && (!typed || keyedLast)) back.focus();
      return;
    }
    if (Date.now() > focusUntil) return;
    focusUntil = 0;
    tick().then(() => {
      const h = inspect?.querySelector('h2');
      if (h) { h.tabIndex = -1; h.focus(); }
    });
  });

  // the search hits as a combobox: the arrows move the active hit (aria-activedescendant), Enter takes it, and a
  // polite live line says how many there are, a moment after typing stops (not at every keystroke)
  const hitsOpen = $derived(!!query.trim() && hits.length > 0);
  let hitsSaid = $state('');
  $effect(() => {
    const text = !query.trim() ? '' : hits.length ? T.hitCount(hits.length) : placesBusy ? '' : T.noHits;
    const t = setTimeout(() => (hitsSaid = text), 700);
    return () => clearTimeout(t);
  });
  function onSearchKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = hits.length;
      if (n) hitIndex = (hitIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    } else if (e.key === 'Enter') {
      e.preventDefault(); // the focus may move on to a button (choose): this Enter must not press it too
      const h = hits[hitIndex];
      if (h) { choose(h); (e.currentTarget as HTMLInputElement).blur(); }
    } else if (e.key === 'Escape') {
      query = '';
      (e.currentTarget as HTMLInputElement).blur();
    }
  }
  // the selected building's addresses (BAG, looked up on selection); nothing while loading or when PDOK fails
  let addresses = $state<{ id: string; list: Address[] } | null>(null);
  $effect(() => {
    const s = ui.selection;
    if (s?.kind !== 'building' || !/^\d+$/.test(s.id)) return; // (the nave and the cloister have no BAG id)
    const id = s.id;
    addressesOf(id).then((list) => { addresses = { id, list }; }).catch(() => {});
  });
  const addressLines = $derived.by(() => {
    const s = ui.selection;
    if (s?.kind !== 'building' || addresses?.id !== s.id) return null;
    const sum = summarize(addresses.list);
    // reached by an address search: that address first (in full, so it can repeat a range below)
    const searched = ui.searchedAddress?.building === s.id && sum.total > 1 ? placeParts(ui.searchedAddress.label).filter(Boolean).join(', ') : null;
    return { ...sum, searched };
  });
  const ago = $derived(stats.updated ? Math.round((now - stats.updated) / 1000) : null);
  const clock = $derived.by(() => {
    if (ui.timeMode === 'live') return new Date(now).toLocaleTimeString(T.locale, { hour: '2-digit', minute: '2-digit' });
    const h = Math.floor(ui.hour), m = Math.round((ui.hour % 1) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  });

  // New Year: the last minute counted down, then wishes for half an hour; King's Day (and the night before)
  const kd = $derived.by(() => { now; return kingsDay(sceneDate()); });
  const nye = $derived.by(() => {
    now;
    const d = sceneDate();
    const c = countdown(d);
    return c !== null ? T.countdown(c) : happyNewYear(d) ? T.happyNewYear
      : kd === 'day' ? T.kingsDay : kd === 'night' ? T.kingsNight : '';
  });

  // vehicle details are read from the (non-reactive) manager on every tick
  const vehicle = $derived.by(() => {
    now;
    const s = ui.selection;
    return s?.kind === 'vehicle' ? world.vehicles?.find(s.vid) : undefined;
  });

  // departure board of the selected stop or station (re-read every tick, like the vehicle)
  const stopGroup = $derived(ui.selection?.kind === 'stop' ? world.stop?.(ui.selection.key) : undefined);
  const departures = $derived.by(() => {
    now;
    return stopGroup && world.vehicles ? world.vehicles.departures(stopGroup) : [];
  });
  const routeMode = (r: RouteInfo) => (r.t === 0 ? 'tram' : r.t === 2 ? 'train' : 'bus');
  const lineStyle = (r: RouteInfo) => liveryStyle(liveryOf(routeMode(r), r));

  // The line panel (#55: a way to a vehicle without the map): the line's vehicles on the map, by direction, each with
  // the stop it comes to next (or is at), when, and how late. In the order they are on the route: the one that reaches
  // the end of the line first at the top (vehicles without a trip last). Re-read every tick, like the vehicle.
  const lineRoute = $derived(ui.selection?.kind === 'line'
    ? routeNamed(ui.selection.name) : undefined);
  const lineGroups = $derived.by(() => {
    now;
    const s = ui.selection, vm = world.vehicles;
    if (s?.kind !== 'line' || !vm) return [];
    const groups = new Map<string, { v: LiveVehicle; next?: NextStop; end: number }[]>();
    for (const v of vm.vehicles.values()) {
      if (!v.visible || v.partOf || v.route?.n !== s.name) continue;
      const head = v.headsign ?? '';
      if (!groups.has(head)) groups.set(head, []);
      const stops = vm.nextStops(v);
      groups.get(head)!.push({ v, next: stops[0], end: stops.at(-1)?.time ?? Infinity });
    }
    return [...groups].map(([head, rows]) => ({ head, rows: rows.sort((a, b) => a.end - b.end) }))
      .sort((a, b) => a.head.localeCompare(b.head, 'nl'));
  });
  const lineCount = $derived(lineGroups.reduce((n, g) => n + g.rows.length, 0));
  function routeNamed(name: string) {
    return Object.values(world.vehicles?.network?.routes ?? {}).find((r) => r.n === name);
  }

  const NEXT_SHOWN = 5;
  const nextStops = $derived(vehicle && world.vehicles ? world.vehicles.nextStops(vehicle) : []);

  /** "Utrecht, Neude" -> "Neude" (other towns keep their name); platform as the timetable gives it. */
  function stopName(name: string) { return name.replace(/^Utrecht, /, ''); }
  function platformText(mode: string, name: string, p?: string) {
    if (!p || name.includes(`(${p})`)) return '';
    return T.platform(mode === 'train', p);
  }
  function hhmm(sec: number) {
    const m = Math.round(sec / 60) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  // the page title names what is selected (tab, history, shares); index.html holds the default for search engines
  const BRAND = 'Domstad.online';
  function titleOf(v: typeof vehicle, s: typeof ui.selection) {
    return v
      ? `${T.vehicleTitle(`${T.modes[v.mode]} ${v.route?.n ?? v.trainType ?? ''}`, v.headsign)} · ${BRAND}`
      : s?.kind === 'building' ? `${domkerkCard(s.id)?.title ?? T.buildingTitle(s.year)} · ${BRAND}`
      : s?.kind === 'tree' ? `${treeName(s) ?? T.tree} · ${BRAND}`
      : s?.kind === 'stop' ? `${stopName(stopGroup?.name ?? s.key)} · ${BRAND}`
      : s?.kind === 'disruptions' ? `${T.disruptionsTitle} · ${BRAND}`
      : s?.kind === 'line' ? `${T.lineName(lineMode(s.name), s.name)} · ${BRAND}`
      : T.pageTitle;
  }
  const pageTitle = $derived(titleOf(vehicle, ui.selection?.kind === 'vehicle' ? null : ui.selection));
  $effect(() => { document.title = pageTitle; });

  // share the current view (the address bar already holds camera, vehicle and time)
  let shared = $state<'' | 'view' | 'vehicle' | 'pick'>('');
  let sharedMsg = $state('');
  async function share(what: 'view' | 'vehicle' | 'pick') {
    world.syncUrl?.();
    const v = what === 'vehicle' ? vehicle : undefined;
    const s = what === 'pick' ? ui.selection : null;
    const r = await shareView(titleOf(v, s));
    if (r === 'shared') return;
    sharedMsg = r === 'copied' ? T.copied : T.copyFailed;
    shared = what;
    setTimeout(() => (shared = ''), 2000);
  }

  const delayText = (d: number) => T.delayText(Math.round(d / 60));
  const ageText = (year: number) => T.age(new Date(now).getFullYear() - year);
  /** In English the scientific name leads (the register only has Dutch and scientific names). */
  /** The Dom tower, the Domkerk and its nave get a card of their own: a name and a few lines about them. */
  function domkerkCard(id: string) {
    const D = T.domkerk;
    return id === DOMKERK.tower ? { title: D.tower, text: D.towerText, nave: true }
      : id === DOMKERK.church ? { title: D.church, text: D.churchText, nave: true }
      : id === DOMKERK.nave ? { title: D.nave, text: D.naveText, nave: true }
      : id === DOMKERK.cloister ? { title: D.cloister, text: D.cloisterText, nave: false }
      : null;
  }
  const treeName = (t: { species: string | null; sci?: string | null }) =>
    (i18n.lang === 'en' ? t.sci ?? t.species : t.species ?? t.sci) ?? null;
  // the species without its cultivar ("Acer campestre 'Elsrijk'" -> "Acer campestre"); Wikipedia's
  // search jumps straight to the article (or the Dutch-named one it redirects to)
  const wikiUrl = (sci: string) =>
    `https://${T.wikipedia}/wiki/Special:Search?search=${encodeURIComponent(sci.split(/\s*\(?'/)[0])}`;

</script>

{#snippet shareIcon()}
  <!-- arrow out of an open box -->
  <svg viewBox="0 0 14 16" aria-hidden="true"><path d="M7 10.5V1.5M3.8 4.5 7 1.3l3.2 3.2M4.5 7H2v7.5h10V7H9.5" /></svg>
{/snippet}

{#snippet seasonIcon(s: Season)}
  <svg viewBox="0 0 14 14" aria-hidden="true">
    {#if s === 'spring'}
      <!-- a sprout: stem and two leaves -->
      <path d="M7 13V7M7 9.5C4.5 9.5 2.5 8 2.5 5c3 0 4.5 1.8 4.5 4.5ZM7 7c0-2.8 1.8-4.5 4.5-4.5 0 3-2 4.5-4.5 4.5Z" />
    {:else if s === 'summer'}
      <!-- the sun -->
      <circle cx="7" cy="7" r="2.6" />
      <path d="M7 1v1.6M7 11.4V13M1 7h1.6M11.4 7H13M2.8 2.8l1.1 1.1M10.1 10.1l1.1 1.1M2.8 11.2l1.1-1.1M10.1 3.9l1.1-1.1" />
    {:else if s === 'autumn'}
      <!-- a falling leaf with its veins -->
      <path d="M2.5 11.5C2.5 6 5.5 2.5 11.5 2.5c0 6-3.5 9-9 9Zm0 0 2-2m0 0 5-5M6.5 7.5V5.2M6.5 7.5h2.3" />
    {:else if s === 'winter'}
      <!-- a bare tree -->
      <path d="M7 13V3M7 9.5 3.5 6M7 7.5 10.5 4M3.5 6V3.5M3.5 6H1.8M10.5 4V1.8M10.5 4h1.7" />
    {:else}
      <!-- a snowflake -->
      <path d="M7 1.2v11.6M2 4.1l10 5.8M2 9.9l10-5.8M5.6 2.4 7 3.6l1.4-1.2M5.6 11.6 7 10.4l1.4 1.2" />
    {/if}
  </svg>
{/snippet}

{#snippet sharePick()}
  <div class="row end">
    <button class="share" onclick={() => share('pick')}>{@render shareIcon()}{shared === 'pick' ? sharedMsg : T.shareLink}</button>
  </div>
{/snippet}

<header class="panel title" class:riding={!!ui.ride} bind:offsetHeight={titleHeight}>
  <h1 class:oranje={kd !== null}>Domstad <span class="live" class:off={!!stats.error} class:paused={stats.idle && !stats.error}>● live</span></h1>
  {#if nye}<div class="nye" class:oranje={kd !== null}>{nye}</div>{/if}
  <div class="row">
    {#each MODES as m (m)}
      <button class="chip {m}" class:off={!ui.show[m]} aria-pressed={ui.show[m]} title={T.toggleMode}
        onclick={() => (ui.show[m] = !ui.show[m])}>{T[m](stats.vehicles[m])}</button>
    {/each}
  </div>
  {#if ui.line}
    {@const line = ui.line}
    <div class="row line-filter">
      <button class="line-name" title={T.lineListTitle} aria-pressed={ui.selection?.kind === 'line'}
        onclick={(e) => (ui.selection?.kind === 'line' ? (ui.selection = null) : openLine(line, e.currentTarget))}>
        {T.lineName(lineMode(line), line)}
      </button>
      <button class="line-clear" title={T.showAllLines} aria-label={T.showAllLines}
        onclick={() => { ui.line = null; if (keyedLast) searchInput?.focus(); }}><span aria-hidden="true">×</span></button>
    </div>
  {/if}
  <div class="search">
    <input type="search" placeholder={T.search} aria-label={T.search} bind:value={query} onkeydown={onSearchKey}
      bind:this={searchInput} role="combobox" aria-autocomplete="list" aria-expanded={hitsOpen}
      aria-controls={hitsOpen ? 'search-hits' : undefined} aria-activedescendant={hitsOpen ? `hit-${hitIndex}` : undefined} />
    <div class="sr-only" aria-live="polite">{hitsSaid}</div>
    {#if query.trim()}
      <ul class="hits" id="search-hits" role="listbox" aria-label={T.search}>
        {#each hits as h, k (hitKey(h))}
          <li role="presentation">
            <button id="hit-{k}" role="option" aria-selected={k === hitIndex} tabindex="-1" class:active={k === hitIndex}
              onclick={() => choose(h)}>
              {#if h.kind === 'line'}
                <span class="chip {h.mode}">{T.lineName(h.mode, h.name)}</span>
                <span class="sub">{T.running(h.running)}</span>
              {:else if h.kind === 'stop'}
                <span class="stop-name">{stopName(h.name)}</span>
                <span class="sub">{T.stopKind(h.modes)}</span>
              {:else}
                {@const [name, sub] = placeParts(h.label)}
                <span class="stop-name">{name}</span>
                <span class="sub">{h.kind === 'street' ? T.street : T.address}{sub ? ` · ${sub}` : ''}</span>
              {/if}
            </button>
          </li>
        {:else}
          <li class="sub none" role="presentation">{placesBusy ? '…' : T.noHits}</li>
        {/each}
      </ul>
    {/if}
  </div>
  <div class="row between status">
    <div class="muted">
      {#if stats.error}{stats.error}{:else if stats.idle}{T.paused(total)}{:else if ago != null}{T.status(total, stats.dataAge + ago)}{:else}{T.connecting}{/if}
    </div>
    {#if stats.scheduled > 0 || stats.late > 0 || stats.others > 0}
      <button class="fold" aria-expanded={statusOpen} aria-label={statusOpen ? T.lessStatus : T.moreStatus}
        title={statusOpen ? T.lessStatus : T.moreStatus} onclick={() => (statusOpen = !statusOpen)}>{statusOpen ? '▴' : '▾'}</button>
    {/if}
  </div>
  <div class="status-more" class:open={statusOpen}>
    {#if stats.scheduled > 0}
      <div class="muted"><span class="sched-dot"></span>{T.scheduled(stats.scheduled)}</div>
    {/if}
    {#if stats.late > 0}
      <div class="muted"><span class="late-dot"></span>{T.late(stats.late)}</div>
    {/if}
    {#if stats.others > 0}
      <div class="muted">
        <button class="plain" title={T.othersTitle} onclick={() => world.resetView?.()}><span class="pigeon-dot"></span>{T.others(stats.others)}</button>
      </div>
    {/if}
  </div>
  {#if disruptionState.list.length}
    {@const faults = disruptionState.list.filter((d) => d.type !== 'MAINTENANCE').length}
    <div class="muted">
      <button class="plain" onclick={(e) => { panelFocus(e.currentTarget); ui.selection = { kind: 'disruptions' }; }}>
        <span class="disruption-dot" style:--c={disruptionColor(faults ? 'DISRUPTION' : 'MAINTENANCE')}></span>{T.disruptions(faults, disruptionState.list.length - faults)}
      </button>
    </div>
  {/if}
  {#if stats.tilesLoading > 0}
    {@const done = stats.filesTotal ? Math.min(1, stats.filesLoaded / stats.filesTotal) : 0}
    <div class="loading" role="progressbar" aria-label={T.loadingCity} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(done * 100)}>
      <div class="muted">
        {T.loadingCity}
        {#if stats.firstLoad && stats.bytesIn > 0}{mb(stats.bytesIn)}{#if stats.bytesGuess} / ~{mb(stats.bytesGuess)}{/if} MB{:else}{Math.round(done * 100)}%{/if}
      </div>
      <div class="bar"><div style:width="{done * 100}%"></div></div>
    </div>
  {/if}
</header>

<section class="panel controls" class:riding={!!ui.ride} class:behind={!!ui.selection}>
  <div class="row top">
    <div class="clock">{clock}</div>
    <label class="row">
      <input type="checkbox" checked={ui.timeMode === 'live'}
        onchange={(e) => {
          ui.timeMode = e.currentTarget.checked ? 'live' : 'manual';
          if (ui.timeMode === 'live') ui.season = 'auto'; // live: today's season again
        }} />
      live
    </label>
  </div>
  {#if ui.timeMode === 'manual'}
    <input type="range" min="0" max="23.75" step="0.25" bind:value={ui.hour} />
    <!-- the season of the trees and the ground (?season=); today's is lit until another is picked -->
    <div class="row seasons" role="group" aria-label={T.season}>
      {#each SEASONS as s (s)}
        {@const on = currentSeason() === s}
        <button class="{s}" class:on aria-pressed={on} title={T.seasons[s]} aria-label={T.seasons[s]}
          onclick={() => (ui.season = s)}>{@render seasonIcon(s)}</button>
      {/each}
    </div>
  {/if}
  <div class="row buttons">
  <button class="dom" onclick={() => world.resetView?.()}>
    <!-- Dom tower outline: two square stages, octagonal lantern, spire, door -->
    <svg viewBox="-0.5 0 11 24.5" aria-hidden="true">
      <path d="M1 23V13H2V8H3.4V3.6L5 1l1.6 2.6V8H8V13H9V23Z M4 23v-4.5a1 1 0 0 1 2 0V23" />
    </svg>
    Dom
  </button>
  <button class="share" onclick={() => share('view')} title={T.shareViewTitle}>{@render shareIcon()}{T.share}</button>
  </div>
  <div class="row settings">
    <button class="eco" class:on={ui.eco > 0} aria-pressed={ui.eco > 0} title={T.ecoTitle}
      onclick={() => setEco(ui.eco === 2 ? 0 : ui.eco === 1 ? 2 : 1)}>
      <!-- leaf -->
      <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 12.5C2.5 6 6 2.5 12 2c.5 6-3 9.5-9.5 10.5Zm0 0L8 7" /></svg>
      {ui.eco === 2 ? 'Eco 2' : 'Eco'}
    </button>
    <div class="row lang" role="group" aria-label={T.language}>
      <button class:on={i18n.lang === 'nl'} aria-pressed={i18n.lang === 'nl'} onclick={() => setLang('nl')}>NL</button>
      <button class:on={i18n.lang === 'en'} aria-pressed={i18n.lang === 'en'} onclick={() => setLang('en')}>EN</button>
    </div>
  </div>
  {#if shared === 'view'}<div class="muted">{sharedMsg}</div>{/if}
  {#if stats.dataSaver && ui.eco && now - stats.dataSaver < 15_000}
    <div class="auto-eco">{T.dataSaver}</div>
  {/if}
  {#if stats.autoEco && ui.eco && now - stats.autoEco.at < 15_000}
    <div class="auto-eco">{T.autoEco(stats.autoEco.level === 2 ? 'Eco 2' : 'Eco', stats.autoEco.fps)}</div>
  {/if}
  {#if !ui.ride}
    <!-- compass rose: the N needle points north on screen; a tap turns the view to north up -->
    <button class="compass" title={T.northTitle} aria-label={T.northTitle} onclick={() => world.north?.()}>
      <svg viewBox="-12 -12 24 24" aria-hidden="true" style="transform: rotate({-view.heading}deg)">
        <path class="n" d="M0-10 3.2 0h-6.4Z" /><path class="s" d="M0 10 3.2 0h-6.4Z" />
        <text y="-4.6" text-anchor="middle">N</text>
      </svg>
    </button>
  {/if}
</section>

{#if ui.selection}
  <section class="panel inspect" class:wide={ui.selection.kind === 'stop' || ui.selection.kind === 'line'} class:riding={!!ui.ride} class:open={rideOpen}
    style:--title-h="{titleHeight}px" bind:this={inspect}>
    <button class="close" onclick={() => (ui.selection = null)} aria-label={T.close}>×</button>
    {#if ui.selection.kind === 'building'}
      {@const dk = domkerkCard(ui.selection.id)}
      {@const nave = ui.selection.id === DOMKERK.nave}
      {@const cloister = ui.selection.id === DOMKERK.cloister}
      <h2>{dk?.title ?? T.building}</h2>
      {#if dk}<p class="about">{dk.text}</p>{/if}
      {#if addressLines?.total}
        <div class="addresses">
          {#if addressLines.searched}<div class="searched">{addressLines.searched}</div>{/if}
          {#each addressLines.lines as line (line)}<div>{line}</div>{/each}
          {#if addressLines.total > 1}
            <div class="muted">{T.addresses(addressLines.total)}{#if addressLines.moreStreets}{' · '}{T.moreStreets(addressLines.moreStreets)}{/if}</div>
          {/if}
        </div>
      {/if}
      {#if nave}
        <dl>
          <dt>{T.built}</dt><dd>{T.domkerk.naveBuilt}</dd>
          <dt>{T.domkerk.naveFell}</dt><dd>{T.domkerk.naveFellDate}</dd>
          <dt>{T.height}</dt><dd>± {Math.round(ui.selection.height)} m</dd>
        </dl>
      {:else if cloister}
        <dl>
          <dt>{T.built}</dt><dd>{T.domkerk.cloisterBuilt}</dd>
          <dt>{T.height}</dt><dd>± {Math.round(ui.selection.height)} m</dd>
        </dl>
      {:else}
        <dl>
          <dt>{T.built}</dt><dd>{ui.selection.year ?? '–'}</dd>
          <dt>{T.height}</dt><dd>{ui.selection.height} m</dd>
          <dt>{T.roof}</dt><dd>{T.roofs[ui.selection.roof ?? ''] ?? ui.selection.roof ?? '–'}</dd>
          <dt>{T.bagId}</dt>
          <dd><a href={`https://bagviewer.kadaster.nl/lvbag/bag-viewer/?objectId=${ui.selection.id}`} target="_blank" rel="noopener">{ui.selection.id}</a></dd>
        </dl>
      {/if}
      {#if dk?.nave}
        <button class="nave" class:on={ui.nave} aria-pressed={ui.nave} onclick={() => (ui.nave = !ui.nave)}>
          {ui.nave ? T.domkerk.hideNave : T.domkerk.showNave}
        </button>
      {/if}
      {@render sharePick()}
    {:else if ui.selection.kind === 'tree'}
      {@const t = ui.selection}
      <h2>{treeName(t) ?? T.tree}</h2>
      {#if t.sci && i18n.lang === 'en'}
        <div class="sci">{#if t.species}{T.dutchName}: {t.species}{' · '}{/if}<a href={wikiUrl(t.sci)} target="_blank" rel="noopener">Wikipedia</a></div>
      {:else if t.sci}
        <div class="sci"><a href={wikiUrl(t.sci)} target="_blank" rel="noopener">{t.sci}</a></div>
      {/if}
      <dl>
        {#if t.year}<dt>{T.planted}</dt><dd>{t.year} <span class="age">· {ageText(t.year)}</span></dd>{/if}
        <dt>{T.height}</dt><dd>{t.height} m</dd>
        {#if t.buurt}<dt>{T.buurt}</dt><dd>{t.buurt}</dd>{/if}
        {#if t.wijk}<dt>{T.wijk}</dt><dd>{t.wijk}</dd>{/if}
        {#if t.nr != null}<dt>{T.treeNr}</dt><dd>{t.nr}</dd>{/if}
      </dl>
      {#if t.nr == null}
        <p class="muted">{T.notInRegister}</p>
      {:else}
        <!-- the municipality's "mail a tree" address: every register tree has one, from its number -->
        <p class="mail-tree"><a href={`mailto:maileenboom+${t.nr}@utrecht.nl`}>{T.mailTree}</a></p>
      {/if}
      {@render sharePick()}
    {:else if ui.selection.kind === 'stop'}
      {#if stopGroup}
        <h2>{stopName(stopGroup.name)} <span class="kind">{T.stopKind(stopGroup.modes)}</span></h2>
        <h3>{T.departures}</h3>
        {#if departures.length}
          <ol class="deps">
            {#each departures as d (d.trip.id)}
              {@const ls = lineStyle(d.trip.route)}
              <li>
                <button class:cancelled={d.cancelled} class:rt={d.delay != null} disabled={!d.vid}
                  onclick={() => { if (!d.vid) return; panelFocus(); world.focusVehicle?.(d.vid); }}>
                  <span class="time">{hhmm(d.time)}</span>
                  <span class="chip" style:background={ls.chip} style:color={ls.chipText}>{d.trip.route.n}</span>
                  <span class="name">{d.endsAt ? T.endsAt(d.endsAt) : d.trip.headsign}</span>
                  <span class="extra">
                    {#if d.cancelled}<span class="cancel">{T.cancelled}</span>
                    {:else}
                      {#if d.bus}<span class="late">{T.busInstead}</span>{/if}
                      {#if d.delay != null && d.delay >= 60}<span class="late">+{Math.round(d.delay / 60)}</span>{/if}
                      {@const pf = d.platform ?? d.stop.platform}
                      {#if pf}<span class:late={d.platformChanged}>{T.platform(d.trip.route.t === 2, pf)}</span>{/if}
                    {/if}
                  </span>
                  <span class="eta">{d.cancelled ? '' : T.inMin(Math.max(0, Math.round(d.in / 60)))}</span>
                </button>
              </li>
            {/each}
          </ol>
          <div class="muted">{T.departureHint}</div>
        {:else}
          <p class="muted">{T.noDepartures}</p>
        {/if}
        {@render sharePick()}
      {/if}
    {:else if ui.selection.kind === 'line'}
      {@const ls = lineRoute ? lineStyle(lineRoute) : null}
      <h2>
        <span class="chip" style:background={ls?.chip} style:color={ls?.chipText}>{T.lineName(lineMode(ui.selection.name), ui.selection.name)}</span>
        <span class="kind">{T.running(lineCount)}</span>
      </h2>
      {#each lineGroups as g (g.head)}
        <h3>{g.head ? `${T.direction} ${g.head}` : T.noDirection}</h3>
        <ol class="deps line-vehicles">
          {#each g.rows as r (r.v.id)}
            {@const stop = r.next ? (r.next.here ? T.atStop(stopName(r.next.stop.name)) : stopName(r.next.stop.name)) : T.noNextStop}
            {@const status = !r.v.live ? T.byTimetable : r.v.trip ? delayText(r.v.delay) : ''}
            <li>
              <button class:rt={r.v.live} aria-label={T.lineRow(stop, r.next ? hhmm(r.next.time) : '', status)}
                onclick={() => { panelFocus(); world.focusVehicle?.(r.v.id); }}>
                <span class="time">{r.next ? hhmm(r.next.time) : ''}</span>
                <span class="name">{stop}</span>
                <span class="extra">
                  {#if !r.v.live}<span class="sched-dot" title={T.byTimetable}></span>
                  {:else if r.v.trip && r.v.delay >= 60}<span class="late">+{Math.round(r.v.delay / 60)}</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ol>
      {:else}
        <p class="muted">{T.running(0)}</p>
      {/each}
    {:else if ui.selection.kind === 'disruptions'}
      <h2>{T.disruptionsTitle}</h2>
      {#each disruptionState.list as d (d.id)}
        <div class="disruption">
          <div class="d-head">
            <span class="d-kind" style:--c={disruptionColor(d.type)}>{T.disruptionKind(d.type)}</span>
            <strong>{d.title}</strong>
          </div>
          {#if d.situation}<p>{d.situation}</p>{/if}
          {#if d.cause}<div class="muted">{T.cause}: {d.cause}</div>{/if}
          {#if d.until}<div class="muted">{d.until}</div>{:else if d.end}<div class="muted">{T.untilDate(d.end)}</div>{/if}
          {#if d.advice}<p class="muted">{d.advice}</p>{/if}
          {#if disruptionState.onMap.includes(d.id)}
            <button class="d-show" onclick={() => world.focusDisruption?.(d.id)}>{T.showOnMap}</button>
          {/if}
        </div>
      {:else}
        <p class="muted">{T.noDisruptions}</p>
      {/each}
      <p class="muted d-source">{T.disruptionsSource}</p>
    {:else if vehicle}
      <h2>
        <span class="chip" style:background={liveryStyle(vehicle.livery).chip} style:color={liveryStyle(vehicle.livery).chipText}>{T.modes[vehicle.mode]} {vehicle.route?.n ?? vehicle.trainType ?? ''}</span>
        <!-- the ride bar on phones: where it goes and how late, the rest folded away -->
        <span class="ride-sum">{vehicle.headsign ?? ''}{#if vehicle.live && vehicle.trip}{' · '}{delayText(vehicle.delay)}{/if}</span>
      </h2>
      {#if ui.ride}
        <button class="fold ride-fold" aria-expanded={rideOpen} aria-label={rideOpen ? T.rideLess : T.rideMore}
          title={rideOpen ? T.rideLess : T.rideMore} onclick={() => (rideOpen = !rideOpen)}>{rideOpen ? '▾' : '▴'}</button>
      {/if}
      <div class="ride-full">
        <dl>
          {#if vehicle.headsign}<dt>{T.direction}</dt><dd>{vehicle.headsign}</dd>{/if}
          {#if vehicle.mode === 'train'}
            <dt>{T.trainNr}</dt><dd>{[vehicle.label, ...(vehicle.coupled ?? [])].join(' + ')}</dd>
            {#if vehicle.stock}<dt>{T.stock}</dt><dd>{stockText(vehicle.stock)}</dd>{/if}
            {#if vehicle.speed != null}<dt>{T.speed}</dt><dd>{vehicle.speed} {T.kmh}</dd>{/if}
          {:else}
            {#if vehicle.live}<dt>{T.vehicle}</dt><dd>{vehicle.label ?? '–'}</dd>{/if}
            {#if vehicle.model}<dt>{T.model}</dt><dd>{vehicle.model}</dd>{/if}
          {/if}
          <dt>{T.operator}</dt><dd>{vehicle.operator}</dd>
          {#if !vehicle.live}
            <dt>{T.position}</dt><dd>{T.byTimetable}<br /><span class="muted">{T.noLiveTrip}</span></dd>
          {:else}
            {#if vehicle.trip}<dt>{T.delay}</dt><dd>{delayText(vehicle.delay)}</dd>{/if}
            <dt>{T.lastFix}</dt><dd>{T.secondsOld(Math.max(0, Math.round(now / 1000 - vehicle.fixTs)))}</dd>
          {/if}
        </dl>
        {#if nextStops.length}
          <h3>{T.nextStops}</h3>
          <ol class="stops">
            {#each nextStops.slice(0, NEXT_SHOWN) as ns}
              <li class:here={ns.here}>
                <span class="time">{hhmm(ns.time)}</span>
                <span class="name">{stopName(ns.stop.name)}{#if ns.here}<span class="muted">&nbsp;· {T.here}</span>{/if}</span>
                {#if platformText(vehicle.mode, ns.stop.name, ns.stop.platform)}<span class="muted">{platformText(vehicle.mode, ns.stop.name, ns.stop.platform)}</span>{/if}
              </li>
            {/each}
          </ol>
          {#if nextStops.length > NEXT_SHOWN}<div class="muted">{T.moreStops(nextStops.length - NEXT_SHOWN)}</div>{/if}
        {/if}
      </div>
      <div class="row between ride">
        {#if ui.ride}
          <button class="get-off" onclick={() => (ui.ride = null)}>{T.getOff}</button>
        {:else}
          <span class="muted">{T.rideAlong}</span>
        {/if}
        <div class="row seats" role="group" aria-label={T.rideAlong}>
          {#each SEATS as s (s)}
            <button class:on={ui.ride === s} aria-pressed={ui.ride === s} title={T.seatTitle[s]}
              onclick={() => (ui.ride = ui.ride === s ? null : s)}>{T.seat[s]}</button>
          {/each}
        </div>
      </div>
      {#if ui.ride}<div class="muted ride-hint"><span class="mouse">{T.rideHint}</span><span class="touch">{T.rideHintTouch}</span></div>{/if}
      <div class="row between ride-actions">
        {#if ui.ride}<span></span>{:else}<label class="row"><input type="checkbox" bind:checked={ui.follow} /> {T.follow}</label>{/if}
        <button class="share" onclick={() => share('vehicle')}>{@render shareIcon()}{shared === 'vehicle' ? sharedMsg : T.shareLink}</button>
      </div>
    {:else}
      <p class="muted">{T.gone}</p>
    {/if}
  </section>
{/if}

<!-- about, controls and sources (the credits for the data live there) -->
<button class="icon-btn info-btn" class:behind={!!ui.selection} aria-label={T.info} title={T.info} onclick={() => (ui.info = 'about')}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="6.5" r="1.6" /><path d="M10 10.5h2.6V18M9.6 18h5.4" /></svg>
</button>
<InfoDialog />
