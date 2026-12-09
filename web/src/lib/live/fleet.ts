/** NS train sets by unit number (MaterieelDeelNummer in the NS GPS feed): type, cars and length over
 *  buffers. Sources, checked Dec 2026: nl.wikipedia (Sprinter Lighttrain, Sprinter Nieuwe Generatie,
 *  Intercity Nieuwe Generatie, VIRM, Intercitymaterieel, DDZ, Nederlands spoorwegmaterieel),
 *  railwiki.nl / treinenweb.nl (Flirt). DDZ numbers are not contiguous, so the whole 75xx/76xx blocks count. */
export interface UnitType {
  type: string;
  cars: number;
  /** m over buffers */
  len: number;
}

const NS_UNITS: [from: number, to: number, unit: UnitType][] = [
  [2010, 2015, { type: 'Flirt-2', cars: 2, len: 45.7 }],   // R-net Gouda – Alphen
  [2201, 2233, { type: 'Flirt-3', cars: 3, len: 63.2 }],
  [2501, 2525, { type: 'Flirt-4', cars: 4, len: 80.7 }],
  [2301, 2368, { type: 'SNG-3', cars: 3, len: 59.56 }],
  [3001, 3050, { type: 'SNG-3', cars: 3, len: 59.56 }],
  [2701, 2788, { type: 'SNG-4', cars: 4, len: 75.76 }],
  [2401, 2469, { type: 'SLT-4', cars: 4, len: 69.36 }],
  [2601, 2662, { type: 'SLT-6', cars: 6, len: 100.54 }],
  [3101, 3149, { type: 'ICNG-5', cars: 5, len: 110 }],
  [3201, 3227, { type: 'ICNG-8', cars: 8, len: 164.9 }],
  [3301, 3321, { type: 'ICNG-8', cars: 8, len: 164.9 }],  // Benelux
  [3351, 3362, { type: 'ICNG-8', cars: 8, len: 164.9 }],  // Germany
  [4001, 4097, { type: 'ICM-3', cars: 3, len: 80.6 }],
  [4201, 4250, { type: 'ICM-4', cars: 4, len: 107.1 }],
  [7500, 7599, { type: 'DDZ-4', cars: 4, len: 101.08 }],
  [7600, 7699, { type: 'DDZ-6', cars: 6, len: 153.88 }],
  [8601, 8799, { type: 'VIRM-6', cars: 6, len: 161.9 }],
  [9401, 9599, { type: 'VIRM-4', cars: 4, len: 108.4 }],
];

/** a unit we can't place: drawn like before (4 cars of 26 m) */
const UNKNOWN: UnitType = { type: '?', cars: 4, len: 4 * 26.8 };
/** most cars one vehicle is drawn with (three 8-car ICNGs) */
export const MAX_CARS = 24;

export function nsUnit(nr: string): UnitType | undefined {
  const n = Number(nr);
  for (const [from, to, u] of NS_UNITS) if (n >= from && n <= to) return u;
}

/** Car pitch (m from the front of one car to the front of the next) for each car of a consist, front first. */
export function consistOf(units: string[]): number[] {
  const out: number[] = [];
  for (const nr of units) {
    const u = nsUnit(nr) ?? UNKNOWN;
    for (let c = 0; c < u.cars && out.length < MAX_CARS; c++) out.push(u.len / u.cars);
  }
  return out;
}

/** m over buffers */
export const consistLength = (units: string[]) => units.reduce((m, nr) => m + (nsUnit(nr) ?? UNKNOWN).len, 0);

/** "SLT-4 + SLT-6 · 170 m"; unknown units by number. */
export function stockText(units: string[]): string {
  const types = units.map((nr) => nsUnit(nr)?.type ?? nr);
  return `${types.join(' + ')} · ${Math.round(consistLength(units))} m`;
}
