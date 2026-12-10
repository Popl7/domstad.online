// The search box: lines (a route's short name: "12", "22", "Intercity") and stops or stations by name.
import type { Mode } from './state.svelte';
import type { VehicleManager } from './live/vehicles';
import type { StopMode } from './live/transit';

export interface LineHit { kind: 'line'; name: string; mode: Mode; running: number }
export interface StopHit { kind: 'stop'; key: string; name: string; rail: boolean; modes: StopMode[] }
export type Hit = LineHit | StopHit;

const MAX_LINES = 5;
const MAX_STOPS = 6;

/** Lower case, accents off, "lijn 12" / "line 12" / "bus 12" as "12". */
export function normalize(s: string) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
    .replace(/^(lijn|line|bus|tram|trein|train)\s+(?=\S)/, '');
}

const modeOf = (t: number): Mode => (t === 0 ? 'tram' : t === 2 ? 'train' : 'bus');

export function search(query: string, vm: VehicleManager | undefined): Hit[] {
  const q = normalize(query);
  const net = vm?.network;
  if (!q || !net) return [];

  // lines: the name itself first, then names starting with it ("1" -> 1, 10, 11, ...)
  const lines = new Map<string, LineHit & { rank: number }>();
  for (const r of Object.values(net.routes)) {
    const n = normalize(r.n);
    const rank = n === q ? 0 : n.startsWith(q) ? 1 : -1;
    if (rank < 0 || lines.has(r.n)) continue;
    lines.set(r.n, { kind: 'line', name: r.n, mode: modeOf(r.t), running: 0, rank });
  }
  for (const v of vm.vehicles.values()) {
    const hit = v.visible && !v.partOf && v.route ? lines.get(v.route.n) : undefined;
    if (hit) hit.running++;
  }
  const lineHits = [...lines.values()]
    .sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name, 'nl'))
    .slice(0, MAX_LINES)
    .map(({ rank: _, ...h }) => h);

  // stops and stations: a word starting with the query first ("centr": Utrecht Centraal), stations
  // before stops, then names merely containing it
  const wordStart = (n: string) => n.startsWith(q) || n.includes(` ${q}`);
  const stopHits = net.stopGroups
    .map((g) => ({ g, n: normalize(g.name.replace(/^Utrecht, /, '')) }))
    .filter(({ n }) => n.includes(q))
    .sort((a, b) => Number(!wordStart(a.n)) - Number(!wordStart(b.n)) || Number(b.g.rail) - Number(a.g.rail)
      || a.n.localeCompare(b.n, 'nl'))
    .slice(0, MAX_STOPS)
    .map(({ g }): StopHit => ({ kind: 'stop', key: g.key, name: g.name, rail: g.rail, modes: g.modes }));

  return [...lineHits, ...stopHits];
}
