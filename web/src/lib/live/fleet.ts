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

/** Indices of the cars where a new unit starts (not the first): a unit has a cab at each end, so
 *  coupled units show a cab nose facing a cab tail there. Same cap as consistOf. */
export function unitStarts(units: string[]): number[] {
  const out: number[] = [];
  let cars = 0;
  for (const nr of units) {
    if (cars > 0 && cars < MAX_CARS) out.push(cars);
    cars += (nsUnit(nr) ?? UNKNOWN).cars;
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

/** Buses by operator (the KV6 data owner code) and fleet number: model and length (m). Sources, checked
 *  Dec 2026: nl.wikipedia U-OV (fleets of Transdev Utrecht Binnen and Keolis Utrecht Buiten since
 *  14 Dec 2025), nl.wikipedia Qbuzz (DMG), maker data sheets / Wikipedia per model. `~`: length of the
 *  model class, not confirmed for this model. */
export interface BusType {
  model: string;
  len: number;
}
type Series = [from: number, to: number, bus: BusType];
const bus = (model: string, len: number): BusType => ({ model, len });
const MINIBUS = 8; // ~

const BUSES: Record<string, Series[]> = {
  // Transdev, Utrecht Binnen (U-OV city buses)
  CXX: [
    [2263, 2277, bus('VDL Citea LF-122 Electric', 12.2)],
    [2278, 2302, bus('Yutong U12 LE', 12)], // ~
    [2400, 2413, bus('Solaris Urbino 15 LE Electric', 14.89)],
    [4307, 4309, bus('Iveco E-Way 10.7', 10.7)],
    [4525, 4542, bus('Mercedes-Benz Citaro NGT Hybrid', 12.1)],
    [4601, 4610, bus('Ebusco 2.1', 12)],
    [4611, 4611, bus('Ebusco 2.0', 12)],
    [4650, 4669, bus('Ebusco 2.2', 12)],
    [4801, 4835, bus('Heuliez GX 437 ELEC', 17.98)],
    [7354, 7367, bus('Tribus Civitas', MINIBUS)],
    [7700, 7710, bus('Solaris Urbino 9 LE Electric', 9)], // ~
    [9561, 9606, bus('Volvo 7900 Electric Articulated', 18)], // 17.85 or 18.56: which version is unknown
    [9607, 9652, bus('Yutong U18 LF', 18)], // ~
    [9653, 9698, bus('Solaris Urbino 18 Electric', 18)],
    [9840, 9864, bus('Solaris Urbino 24 Electric', 24)],
    [49417, 49419, bus('VDL MidCity', MINIBUS)],
  ],
  // Keolis, Utrecht Buiten (U-OV regional buses)
  KEOLIS: [
    [138, 158, bus('VDL MidCity', MINIBUS)],
    [159, 160, bus('Tribus Civitas Economy', MINIBUS)],
    [1001, 1099, bus('Setra S 415 LE Business', 12.2)],
    [1201, 1204, bus('Mercedes-Benz Citaro G', 18.1)],
    [1601, 1699, bus('Setra S 415 LE Business', 12.2)],
    [1700, 1729, bus('Setra S 418 LE Business', 14.64)],
    [1801, 1899, bus('Rošero First', 8)],
    [4701, 4715, bus('Setra S 418 LE Business', 14.64)],
    [6124, 6133, bus("MAN Lion's City L LE", 14.7)],
    [8101, 8104, bus('Yutong U12 LF', 12)], // ~
    [8201, 8234, bus('Yutong U12 LF', 12)], // ~
    [8301, 8330, bus('Yutong U15 LE', 15)], // ~
    [8403, 8412, bus("MAN Lion's City G", 18)],
    [8501, 8513, bus('Yutong U15 LE', 15)], // ~
    [8601, 8602, bus('Yutong U18 LF', 18)], // ~
    [8701, 8703, bus('Yutong U18 LF', 18)], // ~
  ],
  // Qbuzz, Drechtsteden-Molenlanden-Gorinchem (lines 387 and 388 to Utrecht)
  QBUZZ: [
    [6201, 6222, bus('Scania-Higer A30', 12)], // ~
    [6301, 6328, bus('Iveco Crossway LE 13', 13)],
    [6401, 6416, bus('Iveco Crossway LE 13', 13)],
    [6501, 6522, bus('Iveco Crossway LE 13', 13)],
  ],
};

export function busType(op: string, nr?: string): BusType | undefined {
  const n = Number(nr);
  if (!nr || !Number.isFinite(n)) return undefined;
  for (const [from, to, b] of BUSES[op] ?? []) if (n >= from && n <= to) return b;
}

/** Section pitches of a bus, front first: rigid up to 15 m, articulated (2 sections) up to 19 m, else
 *  double-articulated (3). The front section is the longest, as on the real buses. */
export function busConsist(len: number): number[] {
  if (len <= 15.5) return [len];
  if (len <= 19) return [len * 0.58, len * 0.42];
  return [len * 0.4, len * 0.3, len * 0.3];
}

/** "Solaris Urbino 18 Electric · 18 m" */
export const busText = (b: BusType) => `${b.model} · ${+b.len.toFixed(1)} m`;

/** Utrecht trams (lines 20, 21, 22) have no realtime, so every tram is drawn as the usual set: a
 *  5-section CAF Urbos 100 (6001–6027, 32.97 m) coupled to a 7-section one (6051–6077, 41.19 m), 75 m
 *  with the coupler (nl.wikipedia Utrechtse Urbos; Uithoflijn final report, Dec 2020). Sections are drawn
 *  equally long; the 1 m coupler is added to the last section of the first tram. */
export const TRAM_CONSIST: number[] = [
  ...Array<number>(4).fill(32.97 / 5), 32.97 / 5 + 1,
  ...Array<number>(7).fill(41.19 / 7),
];
/** sections of the first tram of the set: the second tram's cab starts at this section */
export const TRAM_SPLIT = 5;
export const TRAM_MODEL = 'CAF Urbos 100 (5 + 7) · 75 m';
