/**
 * Addresses from the BAG (Basisregistratie Adressen en Gebouwen), live from PDOK; both services allow
 * browser calls and need no key.
 * - A building's addresses: the BAG WFS, verblijfsobjecten by pandidentificatie (the BAG id the tile info
 *   rows hold). Cached per building.
 * - The search box: the Locatieserver's suggest, addresses and streets in Utrecht, kept to the scene.
 */
import { SCENE_HALF } from './transit';

const WFS = 'https://service.pdok.nl/lv/bag/wfs/v2_0';
const SUGGEST = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1/suggest';
/** The scene origin, the Dom, in RD New (pipeline/config.py OX, OY): scene x = rdX − OX, z = −(rdY − OY). */
const OX = 136780, OY = 455850;

export interface Address { street: string; nr: number; letter: string; add: string; postcode: string }

/** "29", "29A", "29-2", "29A-2" */
export const houseNumber = (a: Address) => `${a.nr}${a.letter}${a.add ? `-${a.add}` : ''}`;
/** "3512JE" -> "3512 JE" */
const postcode = (p: string) => p.replace(/^(\d{4})\s*([A-Z]{2})$/, '$1 $2');

async function verblijfsobjecten(property: 'pandidentificatie' | 'identificatie', value: string) {
  if (!/^\d{16}$/.test(value)) return []; // BAG ids are 16 digits; nothing else goes into the filter
  const filter = '<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0"><fes:PropertyIsEqualTo>'
    + `<fes:ValueReference>${property}</fes:ValueReference><fes:Literal>${value}</fes:Literal>`
    + '</fes:PropertyIsEqualTo></fes:Filter>';
  const q = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'bag:verblijfsobject',
    outputFormat: 'application/json', count: '1000', filter,
  });
  const r = await fetch(`${WFS}?${q}`);
  if (!r.ok) throw new Error(`BAG WFS ${r.status}`);
  return ((await r.json()).features ?? []).map((f: { properties: Record<string, unknown> }) => f.properties) as
    Record<string, string | number | null>[];
}

const byBuilding = new Map<string, Promise<Address[]>>();
/** The addresses in a building (BAG pand id), sorted by street and number; [] for a shed or garage. */
export function addressesOf(pandId: string): Promise<Address[]> {
  let p = byBuilding.get(pandId);
  if (!p) {
    p = verblijfsobjecten('pandidentificatie', pandId).then((rows) => rows
      .filter((r) => r.openbare_ruimte && r.huisnummer != null)
      .map((r) => ({
        street: String(r.openbare_ruimte), nr: Number(r.huisnummer), letter: String(r.huisletter ?? ''),
        add: String(r.toevoeging ?? ''), postcode: String(r.postcode ?? ''),
      }))
      .sort((a, b) => a.street.localeCompare(b.street, 'nl') || a.nr - b.nr || a.letter.localeCompare(b.letter)
        || a.add.localeCompare(b.add, 'nl', { numeric: true })));
    p.catch(() => byBuilding.delete(pandId)); // try again next time
    byBuilding.set(pandId, p);
  }
  return p;
}

/** The building (BAG pand id) an address (verblijfsobject id) is in. */
export async function buildingOf(vboId: string): Promise<string | null> {
  const [row] = await verblijfsobjecten('identificatie', vboId);
  return row?.pandidentificatie ? String(row.pandidentificatie) : null;
}

/**
 * Lines for the building pane: one address in full ("Domplein 29, 3512 JE"); several as a number range per
 * street ("Oudegracht 120–134"), the busiest streets first, at most `maxStreets` of them.
 */
export function summarize(addrs: Address[], maxStreets = 3): { lines: string[]; moreStreets: number; total: number } {
  if (addrs.length === 1) {
    const a = addrs[0];
    return { lines: [`${a.street} ${houseNumber(a)}${a.postcode ? `, ${postcode(a.postcode)}` : ''}`], moreStreets: 0, total: 1 };
  }
  const streets = new Map<string, Address[]>();
  for (const a of addrs) streets.set(a.street, [...(streets.get(a.street) ?? []), a]);
  const lines = [...streets.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'nl'))
    .map(([street, list]) => {
      const lo = list[0], hi = list[list.length - 1];
      const from = houseNumber(lo), to = houseNumber(hi);
      return from === to ? `${street} ${from}` : lo.nr === hi.nr ? `${street} ${from} – ${to}` : `${street} ${lo.nr}–${hi.nr}`;
    });
  return { lines: lines.slice(0, maxStreets), moreStreets: Math.max(0, lines.length - maxStreets), total: addrs.length };
}

export interface PlaceHit {
  kind: 'address' | 'street';
  label: string;        // "Oudegracht 12, 3511AN Utrecht", "Kanaalstraat, Utrecht"
  x: number; z: number; // scene metres
  vbo?: string;         // an address's verblijfsobject id
}

/** Addresses and streets for the search box, only those inside the scene; [] when the query is too short. */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const q = query.trim();
  if (q.length < 3 || !/\p{L}/u.test(q)) return [];
  const params = new URLSearchParams({ q, rows: '15', fl: 'type weergavenaam centroide_rd adresseerbaarobject_id' });
  params.append('fq', 'type:(adres OR weg)');
  params.append('fq', 'woonplaatsnaam:Utrecht');
  const r = await fetch(`${SUGGEST}?${params}`, { signal });
  if (!r.ok) throw new Error(`Locatieserver ${r.status}`);
  const docs = ((await r.json()).response?.docs ?? []) as Record<string, string>[];
  const hits: PlaceHit[] = [];
  for (const d of docs) {
    const m = /POINT\(([\d.]+) ([\d.]+)\)/.exec(d.centroide_rd ?? '');
    if (!m) continue;
    const x = Number(m[1]) - OX, z = -(Number(m[2]) - OY);
    if (Math.abs(x) > SCENE_HALF || Math.abs(z) > SCENE_HALF) continue; // outside the map
    hits.push({ kind: d.type === 'weg' ? 'street' : 'address', label: d.weergavenaam, x, z, vbo: d.adresseerbaarobject_id });
  }
  return hits.slice(0, 5);
}
