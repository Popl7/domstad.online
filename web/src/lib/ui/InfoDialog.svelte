<script lang="ts">
  // The info dialog behind the ⓘ button in the corner (and the ? and I keys): what the site is, privacy and
  // contact (About), how to move around (Controls) and the open data it is made of (Sources). A native modal
  // <dialog>: it keeps the focus inside, Esc closes it, and a tap on the dimmed backdrop does too. Full screen
  // on phones (app.css). ui.info holds the open tab, so the HUD and the keys can open it on any tab.
  import { version } from '../../../package.json';
  import { INFO_TABS, photoRoofs, ui } from '../state.svelte';
  import { tr } from '../i18n.svelte';

  const T = $derived(tr());
  const REPO = 'https://github.com/Popl7/domstad.online';
  // on a touch screen the gestures come first, with a mouse the mouse and keys
  const touchFirst = matchMedia('(pointer: coarse)').matches;

  let dialog: HTMLDialogElement;
  $effect(() => {
    if (ui.info && !dialog.open) dialog.showModal();
    else if (!ui.info && dialog.open) dialog.close();
  });

  // a click on the dialog element itself is a click on the backdrop: the content fills the dialog box
  const onClick = (e: MouseEvent) => { if (e.target === dialog) ui.info = null; };

  function onTabKey(e: KeyboardEvent) {
    if (!ui.info || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const i = INFO_TABS.indexOf(ui.info);
    ui.info = INFO_TABS[(i + (e.key === 'ArrowRight' ? 1 : INFO_TABS.length - 1)) % INFO_TABS.length];
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`#info-tab-${ui.info}`)?.focus();
    e.preventDefault();
  }

  // what, then who (linked) and the licence where it asks for credit or says so; the same as README.md
  const src = (name: string, href: string, licence = '') => ({ name, href, licence });
  const sources = $derived([
    { what: T.src.buildings, by: [src('3DBAG', 'https://3dbag.nl', 'CC BY 4.0')] },
    { what: T.src.heights, by: [src('AHN', 'https://www.ahn.nl')] },
    { what: T.src.trees, by: [src('Gemeente Utrecht', 'https://data.overheid.nl/dataset/utrecht-utrecht-geo-bomenkaart-2026', 'CC BY 4.0')] },
    { what: T.src.ground, by: [src('BGT, PDOK / Kadaster', 'https://www.pdok.nl', 'CC0'), src('Rijkswaterstaat', 'https://data.overheid.nl/dataset/83397-geografische-areaalregistratie-licht-punten', 'CC0')] },
    { what: T.src.addresses, by: [src('BAG, Kadaster', 'https://www.kadaster.nl/zakelijk/registraties/basisregistraties/bag', 'CC0'), src('PDOK', 'https://www.pdok.nl')] },
    ...(photoRoofs ? [{ what: T.src.roofs, by: [src('Beeldmateriaal Nederland', 'https://www.beeldmateriaal.nl', 'CC BY 4.0')] }] : []),
    { what: T.src.live, by: [src('NDOV Loket', 'https://ndovloket.nl', 'CC0'), src('OVapi', 'https://ovapi.nl')] },
    { what: T.src.timetable, by: [src('OVapi', 'https://gtfs.ovapi.nl')] },
    { what: T.src.trains, by: [src('NS', 'https://apiportal.ns.nl')] },
    { what: T.src.dom, by: [src('Infi', 'https://www.thingiverse.com/thing:1868604', 'CC BY-NC-SA')] },
    { what: T.src.church, by: [src(T.src.churchBy, 'https://netherlands3d.eu'), src(T.src.churchPlan, 'https://hetutrechtsarchief.nl')] },
  ]);
</script>

{#snippet pairs(list: [string, string][])}
  <dl>
    {#each list as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
  </dl>
{/snippet}

<dialog bind:this={dialog} class="info-dialog" aria-labelledby="info-title" onclose={() => (ui.info = null)} onclick={onClick}>
  <div class="info-box">
    <header>
      <h2 id="info-title">Domstad.online</h2>
      <button class="close" onclick={() => (ui.info = null)} aria-label={T.close}>×</button>
    </header>
    <div class="tabs" role="tablist" tabindex="-1" onkeydown={onTabKey}>
      {#each INFO_TABS as tab (tab)}
        <button role="tab" id="info-tab-{tab}" aria-selected={ui.info === tab} aria-controls="info-panel"
          tabindex={ui.info === tab ? 0 : -1} class:on={ui.info === tab} onclick={() => (ui.info = tab)}>{T.infoTabs[tab]}</button>
      {/each}
    </div>
    <div class="info-panel" id="info-panel" role="tabpanel" aria-labelledby="info-tab-{ui.info}">
      {#if ui.info === 'about'}
        <p>{T.aboutIntro}</p>
        <p>{T.aboutLive}</p>
        <h3>{T.privacyTitle}</h3>
        <ul>{#each T.privacy as line (line)}<li>{line}</li>{/each}</ul>
        <p>{T.feedback} <a href="{REPO}/issues" target="_blank" rel="noopener">{T.feedbackLink}</a>.</p>
        <p class="muted">
          {T.version(version)} · <a href="{REPO}/blob/develop/CHANGELOG.md" target="_blank" rel="noopener">{T.changes}</a>
        </p>
      {:else if ui.info === 'controls'}
        {#snippet touch()}<h3>{T.touch}</h3>{@render pairs(T.touchHelp)}{/snippet}
        {#snippet desk()}<h3>{T.mouse}</h3>{@render pairs(T.mouseHelp)}<h3>{T.keyboard}</h3>{@render pairs(T.keyHelp)}{/snippet}
        {#if touchFirst}{@render touch()}{@render desk()}{:else}{@render desk()}{@render touch()}{/if}
        <h3>{T.rideControls}</h3>
        <p>{T.rideHelpIntro}</p>
        {@render pairs(T.rideHelp)}
      {:else}
        <p>{T.sourcesIntro}</p>
        <dl class="sources">
          {#each sources as s (s.what)}
            <dt>{s.what}</dt>
            <dd>
              {#each s.by as b, i (b.name)}{#if i}{', '}{/if}<a href={b.href} target="_blank" rel="noopener">{b.name}</a>{#if b.licence}{' '}({b.licence}){/if}{/each}
            </dd>
          {/each}
          <dt>{T.sourceCode}</dt>
          <dd><a href={REPO} target="_blank" rel="noopener">GitHub</a></dd>
        </dl>
      {/if}
    </div>
  </div>
</dialog>
