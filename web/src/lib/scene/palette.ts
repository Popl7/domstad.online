import { Color } from 'three';
import type { Season } from '../state.svelte';

// Order must match pipeline/config.py CLS
export const CLASSES = [
  'earth', 'road', 'paving', 'green', 'water', 'quay', 'rail', 'bridge',
  'roof', 'wall', 'cycle', 'unpaved', 'busway', 'yard', 'roof_flat', 'wall2',
  'stone', 'crown', 'conifer', 'trunk',
  'dom_niche', 'dom_rail', 'dom_roof', 'dom_gold',
  'crown_nave', 'conifer_nave', 'trunk_nave', // drawn as crown, conifer, trunk (the shader maps them)
  'car', 'car_glass',
] as const;
type Cls = (typeof CLASSES)[number];

const BASE: Record<Cls, string> = {
  earth: '#a9a77c',
  road: '#6e7077',
  paving: '#bdb6a8',
  green: '#78a957',
  water: '#4d8bb5',
  quay: '#8b6a55',
  rail: '#7a6c60',
  bridge: '#a29684',
  roof: '#b65f45',       // pitched: terracotta / dark tiles mix via per-building shade
  wall: '#c07a5c',       // Utrecht brick
  cycle: '#b2564c',      // Dutch red asphalt
  unpaved: '#c8b48c',
  busway: '#7b6f6a',
  yard: '#aaa38f',
  roof_flat: '#8c8c8a',
  wall2: '#e2d6c0',      // plaster / light facades
  stone: '#d2c8b0',      // the Dom tower: its outside walls, pale sandstone
  crown: '#5f8f45',      // broadleaf trees
  conifer: '#3f6a45',    // evergreens: the same all year
  trunk: '#6b5544',
  dom_niche: '#6a4a36',  // the Dom tower: recessed windows, brown
  dom_rail: '#ece5d3',   // ... the railings of both balconies, lighter than its walls
  dom_roof: '#44474d',   // ... the spire, dark grey (and the cross)
  dom_gold: '#d6a929',   // ... the ball on its point
  crown_nave: '#5f8f45', conifer_nave: '#3f6a45', trunk_nave: '#6b5544', // (not used: see crown, conifer, trunk)
  car: '#8a8d91',        // parked cars: each its own colour from the tile (_roof); this only without one
  car_glass: '#2b3036',  // ... their windows
};

const SEASON: Record<Season, Partial<Record<Cls, string>>> = {
  spring: { green: '#86c45a', earth: '#a8ad78', crown: '#7fb357' },
  summer: {},
  autumn: { green: '#b7893f', earth: '#a99a6c', crown: '#c08a3a' },
  winter: { green: '#7f8f62', earth: '#9d9a7f', water: '#45565e', crown: '#8a7f6e' }, // bare twigs; slate-grey water with thin ice (cityMaterial)
  snow: {
    green: '#eef2f5', earth: '#e9edf0', unpaved: '#e4e8ec', yard: '#dfe3e6',
    roof: '#e8ecef', roof_flat: '#f1f4f6', paving: '#cfd3d6', rail: '#d6d8da',
    water: '#b6c9d3', // ice (frosted, with clear patches, cracks and snow drifts: cityMaterial)
    crown: '#8a7f6e', conifer: '#dfe5e8', // bare twigs, with snow on top (CROWN_SNOW)
  },
};

/** Share of a broadleaf crown that is drawn: the rest is left out in a dither, so you see the street and the
 *  trunk through it. Full in summer, thinner in spring and autumn, bare twigs in winter; with snow on the twigs
 *  denser again. Conifers stay full. */
export const LEAVES: Record<Season, number> = { spring: 0.75, summer: 1, autumn: 0.75, winter: 0.5, snow: 0.75 };

/** Autumn: each broadleaf tree takes one of these, by its own random shade; yellow and orange most, some red,
 *  brown, and a few still green */
export const AUTUMN_CROWNS = ['#d9b22e', '#c98f2b', '#d07a26', '#b85a26', '#a83f2c', '#8a5b32', '#c9a53a', '#7f8a3c']
  .map((c) => new Color(c));

/** Snow on the upper half of the bare crowns (the faces that look up), and on the Dom, the Domkerk and its nave */
export const CROWN_SNOW = new Color('#e6eaee');

export function palette(season: Season): Color[] {
  const p = { ...BASE, ...SEASON[season] };
  return CLASSES.map((c) => new Color(p[c]));
}
