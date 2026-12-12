/**
 * Interface language: Dutch or English. The first of the browser's preferred languages that is Dutch or
 * English decides (none of either: English); the NL/EN toggle overrides that and is remembered.
 * ?lang=nl|en works like the toggle and is then removed from the address, so a shared link never
 * forces a language on whoever opens it. Data (stop names, destinations, operators) stays as it is.
 */
import type { StopMode } from './live/transit';
import type { InfoTab, Seat } from './state.svelte';

export type Lang = 'nl' | 'en';
const KEY = 'lang';
const isLang = (v: unknown): v is Lang => v === 'nl' || v === 'en';

function initial(): Lang {
  const url = new URL(location.href);
  const q = url.searchParams.get('lang');
  if (isLang(q)) {
    remember(q);
    url.searchParams.delete('lang');
    history.replaceState(history.state, '', url);
    return q;
  }
  try {
    const saved = localStorage.getItem(KEY);
    if (isLang(saved)) return saved;
  } catch { /* storage blocked */ }
  for (const l of navigator.languages ?? [navigator.language]) {
    const base = l.toLowerCase().split('-')[0];
    if (isLang(base)) return base;
  }
  return 'en';
}

function remember(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
}

export const i18n = $state({ lang: initial() });
document.documentElement.lang = i18n.lang;

export function setLang(l: Lang) {
  i18n.lang = l;
  document.documentElement.lang = l;
  remember(l);
}

const nl = {
  locale: 'nl-NL',
  bus: (n: number) => `${n} bus`,
  tram: (n: number) => `${n} tram`,
  train: (n: number) => `${n} trein`,
  status: (n: number, age: number) => `${n} voertuigen · data ${age}s oud`,
  connecting: 'verbinden…',
  search: 'Zoek lijn, halte of adres',
  address: 'Adres',
  street: 'Straat',
  addresses: (n: number) => `${n} ${n === 1 ? 'adres' : 'adressen'}`,
  moreStreets: (n: number) => `+${n} ${n === 1 ? 'straat' : 'straten'}`,
  infiTagline: 'Software op maat',
  topFloor: 'bovenste verdieping',
  lineName: (mode: 'bus' | 'tram' | 'train', n: string) => (mode === 'train' ? n : `${mode === 'tram' ? 'Tram' : 'Bus'} ${n}`),
  running: (n: number) => (n ? `${n} onderweg` : 'nu niet onderweg'),
  noHits: 'niets gevonden',
  onlyLine: 'alleen deze lijn · klik om alles te tonen',
  toggleMode: 'tonen of verbergen',
  paused: (n: number) => `${n} voertuigen · gepauzeerd, beweeg om bij te werken`,
  autoEco: (name: string, fps: number) => `${name} staat aan: dit apparaat haalde ${fps} beelden per seconde`,
  scheduled: (n: number) => `${n} volgens dienstregeling (geen live positie)`,
  late: (n: number) => `${n} met 3+ min vertraging`,
  disruptions: (faults: number, works: number) =>
    [faults ? `${faults} ${faults === 1 ? 'storing' : 'storingen'}` : '', works ? `${works}× werkzaamheden` : '']
      .filter(Boolean).join(' · ') + ' op het spoor',
  disruptionsTitle: 'Storingen op het spoor',
  disruptionKind: (type: string): string => (type === 'MAINTENANCE' ? 'Werkzaamheden' : type === 'CALAMITY' ? 'Calamiteit' : 'Storing'),
  cause: 'Oorzaak',
  untilDate: (iso: string) => `tot ${new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
  showOnMap: 'Bekijk op de kaart',
  noDisruptions: 'Geen storingen of werkzaamheden rond Utrecht.',
  disruptionsSource: 'Bron: NS, elke 2 minuten bijgewerkt.',
  others: (n: number) => `${n} andere ${n === 1 ? 'bezoeker' : 'bezoekers'} hier: de duiven rond de Dom`,
  othersTitle: 'naar de Dom, waar de duiven vliegen',
  loadingCity: 'stad laden…',
  moreStatus: 'meer tonen',
  lessStatus: 'minder tonen',
  share: 'Deel',
  shareViewTitle: 'link naar deze weergave',
  northTitle: 'Noorden boven (N)',
  shareLink: 'Deel link',
  copied: 'link gekopieerd',
  copyFailed: 'kopiëren mislukt',
  close: 'sluiten',
  language: 'taal',
  building: 'Pand',
  built: 'Bouwjaar',
  height: 'Hoogte',
  roof: 'Dak',
  bagId: 'BAG-id',
  roofs: { slanted: 'schuin', multiple_horizontal: 'plat, meerdere niveaus', single_horizontal: 'plat', horizontal: 'plat' } as Record<string, string>,
  tree: 'Boom',
  planted: 'Geplant',
  treeNr: 'Boomnummer',
  buurt: 'Buurt',
  wijk: 'Wijk',
  mailTree: 'Mail deze boom',
  notInRegister: 'Niet in de bomenkaart van de gemeente: gevonden in de hoogtedata (AHN), soort onbekend.',
  age: (a: number) => (a <= 0 ? 'dit jaar' : a === 1 ? '1 jaar geleden' : `${a} jaar geleden`),
  modes: { bus: 'Bus', tram: 'Tram', train: 'Trein' },
  direction: 'Richting',
  trainNr: 'Treinnr.',
  stock: 'Materieel',
  model: 'Type',
  speed: 'Snelheid',
  kmh: 'km/u',
  vehicle: 'Voertuig',
  operator: 'Vervoerder',
  position: 'Positie',
  byTimetable: 'volgens dienstregeling',
  noLiveTrip: 'geen live data voor deze rit',
  delay: 'Vertraging',
  delayText: (m: number) => (m === 0 ? 'op tijd' : m > 0 ? `+${m} min` : `${m} min (vroeg)`),
  lastFix: 'Laatste fix',
  secondsOld: (s: number) => `${s}s oud`,
  nextStops: 'Volgende haltes',
  here: 'hier',
  moreStops: (n: number) => `en nog ${n} haltes`,
  platform: (train: boolean, p: string) => (train ? `spoor ${p}` : `perron ${p}`),
  follow: 'volgen',
  rideAlong: 'Meerijden',
  seat: { left: 'Links', driver: 'Bestuurder', right: 'Rechts' } as Record<Seat, string>,
  seatTitle: { left: 'aan het raam links', driver: 'op de stoel van de bestuurder', right: 'aan het raam rechts' } as Record<Seat, string>,
  rideHint: 'slepen of Q/E/R/F: rondkijken · Esc: uitstappen',
  rideHintTouch: 'slepen: rondkijken',
  getOff: 'Uitstappen',
  rideMore: 'meer over deze rit',
  rideLess: 'minder tonen',
  stopKind: (modes: StopMode[]): string =>
    modes.includes('train') ? 'Station' : modes.length === 1 && modes[0] === 'tram' ? 'Tramhalte'
      : modes.includes('tram') ? 'Bus- en tramhalte' : 'Halte',
  departures: 'Vertrek',
  inMin: (m: number) => (m < 1 ? 'nu' : `${m} min`),
  noDepartures: 'Geen vertrekken in het komende uur.',
  cancelled: 'rijdt niet',
  endsAt: (to: string) => `Eindigt in ${to}`,
  busInstead: 'bus i.p.v. trein',
  departureHint: 'klik een rit om de bus of trein te volgen',
  gone: 'Voertuig niet meer in beeld.',
  vehicleTitle: (what: string, head?: string) => `${what}${head ? ` naar ${head}` : ''}`,
  buildingTitle: (year: number | null) => `Pand${year ? ` uit ${year}` : ''}`,
  // the info dialog (InfoDialog.svelte) behind the ⓘ button in the corner
  info: 'Over deze kaart, bediening en bronnen',
  infoTabs: { about: 'Over', controls: 'Bediening', sources: 'Bronnen' } as Record<InfoTab, string>,
  aboutIntro: 'Utrecht in low-poly 3D met alle bussen, trams en treinen op hun live positie. Tik of klik op een voertuig, halte, gebouw of boom voor meer, of rijd mee op de stoel van de bestuurder.',
  aboutLive: 'De posities worden elke paar seconden bijgewerkt. Ritten zonder live data rijden volgens de dienstregeling; het paneel van zo\'n voertuig zegt dat erbij. Posities zijn bij benadering en niet bedoeld om je reis mee te plannen.',
  privacyTitle: 'Privacy',
  privacy: [
    'Geen cookies, geen advertenties en geen trackers.',
    'Je keuze voor taal en Eco blijft alleen in deze browser bewaard.',
    'Zolang Eco uit staat, deelt de pagina waar je camera kijkt, zonder naam, met andere bezoekers: zij zien jou als een duif rond de Dom, en jij hen.',
  ],
  feedback: 'Een fout gezien of een idee?',
  feedbackLink: 'Meld het op GitHub',
  version: (v: string) => `versie ${v}`,
  changes: 'wat is er nieuw',
  touch: 'Aanraken',
  mouse: 'Muis',
  keyboard: 'Toetsen',
  rideControls: 'Meerijden',
  touchHelp: [
    ['1 vinger slepen', 'schuiven'], ['2 vingers knijpen', 'zoomen'], ['2 vingers slepen', 'draaien en kantelen'],
    ['tikken', 'info over een voertuig, halte, gebouw of boom'],
  ] as [string, string][],
  mouseHelp: [['slepen', 'schuiven'], ['rechts-slepen', 'draaien en kantelen'], ['scrollen', 'zoomen'], ['klikken', 'info']] as [string, string][],
  keyHelp: [
    ['W A S D of pijltjes', 'bewegen'], ['Q / E', 'draaien'], ['R / F', 'kantelen'], ['+ / −', 'zoomen'], ['Shift', 'sneller'],
    ['N', 'noorden boven'], ['Home', 'terug naar de Dom'], ['Esc', 'sluiten'], ['?', 'deze uitleg'],
  ] as [string, string][],
  rideHelp: [['slepen, of Q / E / R / F', 'rondkijken'], ['Uitstappen, of Esc', 'terug naar de kaart']] as [string, string][],
  rideHelpIntro: 'Kies bij een bus, tram of trein Links, Bestuurder of Rechts om mee te rijden.',
  sourcesIntro: 'Gemaakt met open data. Met dank aan:',
  src: {
    buildings: 'Gebouwen', heights: 'Hoogtes', trees: 'Bomen', ground: 'Wegen, water en groen', addresses: 'Adressen en zoeken',
    roofs: 'Dakkleuren', live: 'Live posities', timetable: 'Dienstregeling', trains: 'Treinen en storingen', dom: 'Model van de Domtoren',
  },
  sourceCode: 'Broncode',
  ecoTitle: 'Eco, zuinig: 30 beelden per seconde, lagere resolutie, geen schaduwen, elke 15 s nieuwe posities · nog eens: Eco 2, voor trage apparaten: grove pixels, minder detail, geen vuurwerk, geen lichtbundels · nog eens: uit',
  noTimetable: 'geen dienstregeling voor vandaag – alleen live posities',
  noWebglTitle: 'De 3D-kaart kan hier niet getoond worden',
  noWebgl: 'Domstad.online tekent Utrecht in 3D met WebGL en dat is in deze browser niet beschikbaar. Probeer een andere of nieuwere browser, of zet hardwareversnelling aan in de instellingen van je browser.',
  mapLabel: 'Driedimensionale kaart van Utrecht met alle bussen, trams en treinen op hun live positie. Zoek een lijn, halte of adres in het zoekveld; de panelen geven de details.',
  graphicsLost: 'De browser heeft de 3D-weergave onderbroken. De pagina laadt opnieuw zodra die terug is; duurt dat lang, herlaad dan zelf.',
  unreachable: (why: string) => `live data niet bereikbaar (${why})`,
  stale: (s: number) => `live data is niet actueel (${Math.round(s / 60)} min oud)`,
  wikipedia: 'nl.wikipedia.org',
  dutchName: '',
  happyNewYear: 'Gelukkig nieuwjaar!',
  kingsDay: 'Fijne Koningsdag!',
  kingsNight: 'Koningsnacht!',
  pageTitle: 'Domstad.online · Utrecht in 3D met live bussen, trams en treinen',
  countdown: (s: number) => `nog ${s} s…`,
};

const en: typeof nl = {
  locale: 'en-GB',
  bus: (n) => `${n} ${n === 1 ? 'bus' : 'buses'}`,
  tram: (n) => `${n} ${n === 1 ? 'tram' : 'trams'}`,
  train: (n) => `${n} ${n === 1 ? 'train' : 'trains'}`,
  status: (n, age) => `${n} vehicles · data ${age}s old`,
  connecting: 'connecting…',
  search: 'Find a line, stop or address',
  address: 'Address',
  street: 'Street',
  addresses: (n) => `${n} ${n === 1 ? 'address' : 'addresses'}`,
  moreStreets: (n) => `+${n} ${n === 1 ? 'street' : 'streets'}`,
  infiTagline: 'Custom software',
  topFloor: 'top floor',
  lineName: (mode, n) => (mode === 'train' ? n : `${mode === 'tram' ? 'Tram' : 'Bus'} ${n}`),
  running: (n) => (n ? `${n} running` : 'not running now'),
  noHits: 'nothing found',
  onlyLine: 'only this line · click to show all',
  toggleMode: 'show or hide',
  paused: (n) => `${n} vehicles · paused, move to update`,
  autoEco: (name, fps) => `${name} is on: this device managed ${fps} frames per second`,
  scheduled: (n) => `${n} from the timetable (no live position)`,
  late: (n) => `${n} running 3+ min late`,
  disruptions: (faults, works) =>
    [faults ? `${faults} ${faults === 1 ? 'disruption' : 'disruptions'}` : '', works ? `${works}× engineering works` : '']
      .filter(Boolean).join(' · ') + ' on the railway',
  disruptionsTitle: 'Railway disruptions',
  disruptionKind: (type) => (type === 'MAINTENANCE' ? 'Engineering works' : type === 'CALAMITY' ? 'Major disruption' : 'Disruption'),
  cause: 'Cause',
  untilDate: (iso: string) => `until ${new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
  showOnMap: 'Show on the map',
  noDisruptions: 'No disruptions or engineering works around Utrecht.',
  disruptionsSource: 'Source: NS, updated every 2 minutes.',
  others: (n) => `${n} other ${n === 1 ? 'visitor' : 'visitors'} here: the pigeons round the Dom`,
  othersTitle: 'to the Dom, where the pigeons fly',
  loadingCity: 'loading city…',
  moreStatus: 'show more',
  lessStatus: 'show less',
  share: 'Share',
  shareViewTitle: 'link to this view',
  northTitle: 'North up (N)',
  shareLink: 'Share link',
  copied: 'link copied',
  copyFailed: 'copy failed',
  close: 'close',
  language: 'language',
  building: 'Building',
  built: 'Built',
  height: 'Height',
  roof: 'Roof',
  bagId: 'BAG id',
  roofs: { slanted: 'pitched', multiple_horizontal: 'flat, several levels', single_horizontal: 'flat', horizontal: 'flat' },
  tree: 'Tree',
  planted: 'Planted',
  treeNr: 'Tree number',
  buurt: 'Neighbourhood',
  wijk: 'District',
  mailTree: 'Mail this tree',
  notInRegister: 'Not in the municipal tree register: found in the elevation data (AHN), species unknown.',
  age: (a) => (a <= 0 ? 'this year' : a === 1 ? '1 year ago' : `${a} years ago`),
  modes: { bus: 'Bus', tram: 'Tram', train: 'Train' },
  direction: 'To',
  trainNr: 'Train no.',
  stock: 'Train sets',
  model: 'Model',
  speed: 'Speed',
  kmh: 'km/h',
  vehicle: 'Vehicle',
  operator: 'Operator',
  position: 'Position',
  byTimetable: 'from the timetable',
  noLiveTrip: 'no live data for this trip',
  delay: 'Delay',
  delayText: (m) => (m === 0 ? 'on time' : m > 0 ? `+${m} min` : `${m} min (early)`),
  lastFix: 'Last fix',
  secondsOld: (s) => `${s}s old`,
  nextStops: 'Next stops',
  here: 'here',
  moreStops: (n) => `and ${n} more ${n === 1 ? 'stop' : 'stops'}`,
  platform: (train, p) => (train ? `platform ${p}` : `stop ${p}`),
  follow: 'follow',
  rideAlong: 'Ride along',
  seat: { left: 'Left', driver: 'Driver', right: 'Right' },
  seatTitle: { left: 'by the window on the left', driver: "in the driver's seat", right: 'by the window on the right' },
  rideHint: 'drag or Q/E/R/F: look around · Esc: get off',
  rideHintTouch: 'drag: look around',
  getOff: 'Get off',
  rideMore: 'more about this trip',
  rideLess: 'show less',
  stopKind: (modes) =>
    modes.includes('train') ? 'Station' : modes.length === 1 && modes[0] === 'tram' ? 'Tram stop'
      : modes.includes('tram') ? 'Bus and tram stop' : 'Stop',
  departures: 'Departures',
  inMin: (m) => (m < 1 ? 'now' : `${m} min`),
  noDepartures: 'No departures in the next hour.',
  cancelled: 'cancelled',
  endsAt: (to) => `Ends at ${to}`,
  busInstead: 'bus instead of train',
  departureHint: 'click a departure to follow its bus or train',
  gone: 'Vehicle no longer in view.',
  vehicleTitle: (what, head) => `${what}${head ? ` to ${head}` : ''}`,
  buildingTitle: (year) => `Building${year ? ` from ${year}` : ''}`,
  info: 'About this map, controls and sources',
  infoTabs: { about: 'About', controls: 'Controls', sources: 'Sources' },
  aboutIntro: 'Utrecht in low-poly 3D with every bus, tram and train at its live position. Tap or click a vehicle, stop, building or tree for more, or ride along in the driver\'s seat.',
  aboutLive: 'Positions are updated every few seconds. Trips without live data follow the timetable; their panel says so. Positions are approximate and not meant for planning a journey.',
  privacyTitle: 'Privacy',
  privacy: [
    'No cookies, no ads and no trackers.',
    'Your choice of language and Eco is kept in this browser only.',
    'While Eco is off, the page shares where your camera looks, without a name, with other visitors: they see you as a pigeon round the Dom, and you see them.',
  ],
  feedback: 'Spotted a mistake or have an idea?',
  feedbackLink: 'Report it on GitHub',
  version: (v) => `version ${v}`,
  changes: 'what\'s new',
  touch: 'Touch',
  mouse: 'Mouse',
  keyboard: 'Keys',
  rideControls: 'Riding along',
  touchHelp: [
    ['drag 1 finger', 'pan'], ['pinch 2 fingers', 'zoom'], ['drag 2 fingers', 'rotate and tilt'],
    ['tap', 'info on a vehicle, stop, building or tree'],
  ],
  mouseHelp: [['drag', 'pan'], ['right-drag', 'rotate and tilt'], ['scroll', 'zoom'], ['click', 'info']],
  keyHelp: [
    ['W A S D or arrows', 'move'], ['Q / E', 'turn'], ['R / F', 'tilt'], ['+ / −', 'zoom'], ['Shift', 'faster'],
    ['N', 'north up'], ['Home', 'back to the Dom'], ['Esc', 'close'], ['?', 'this help'],
  ],
  rideHelp: [['drag, or Q / E / R / F', 'look around'], ['Get off, or Esc', 'back to the map']],
  rideHelpIntro: 'Pick Left, Driver or Right on a bus, tram or train to ride along.',
  sourcesIntro: 'Made with open data. With thanks to:',
  src: {
    buildings: 'Buildings', heights: 'Heights', trees: 'Trees', ground: 'Roads, water and green', addresses: 'Addresses and search',
    roofs: 'Roof colours', live: 'Live positions', timetable: 'Timetable', trains: 'Trains and disruptions', dom: 'Dom tower model',
  },
  sourceCode: 'Source code',
  ecoTitle: 'Eco, low power: 30 frames per second, lower resolution, no shadows, new positions every 15 s · again: Eco 2, for slow devices: coarse pixels, less detail, no fireworks, no light beams · again: off',
  noTimetable: 'no timetable for today – live positions only',
  noWebglTitle: 'The 3D map cannot be shown here',
  noWebgl: 'Domstad.online draws Utrecht in 3D with WebGL, which is not available in this browser. Try another or a newer browser, or turn on hardware acceleration in your browser settings.',
  mapLabel: '3D map of Utrecht with every bus, tram and train at its live position. Use the search box to find a line, stop or address; the panels give the details.',
  graphicsLost: 'The browser interrupted the 3D view. The page reloads as soon as it is back; if that takes long, reload it yourself.',
  unreachable: (why) => `live data unreachable (${why})`,
  stale: (s) => `live data is out of date (${Math.round(s / 60)} min old)`,
  wikipedia: 'en.wikipedia.org',
  dutchName: 'Dutch',
  happyNewYear: 'Happy New Year!',
  kingsDay: 'Happy King\'s Day!',
  kingsNight: 'Koningsnacht: King\'s Night!',
  pageTitle: 'Domstad.online · Utrecht in 3D with live buses, trams and trains',
  countdown: (s) => `${s} s to go…`,
};

export type Strings = typeof nl;
/** The strings of the current language (reactive where `i18n.lang` is read reactively). */
export const tr = (): Strings => (i18n.lang === 'en' ? en : nl);
