import { describe, expect, it } from 'vitest';
import { decodeVehiclePositions } from '../src/pb';

// A tiny protobuf writer, enough to build GTFS-realtime feeds by hand.
type Field = [field: number, value: number | string | Uint8Array | Field[], wire?: 0 | 1 | 2 | 5];

function varint(n: number): number[] {
  const out: number[] = [];
  while (n >= 0x80) { out.push((n % 0x80) | 0x80); n = Math.floor(n / 0x80); }
  out.push(n);
  return out;
}

function msg(fields: Field[]): Uint8Array {
  const out: number[] = [];
  for (const [f, v, w] of fields) {
    if (typeof v === 'number' && w === 5) { // float32
      const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true);
      out.push(...varint((f << 3) | 5), ...b);
    } else if (typeof v === 'number' && w === 1) { // double
      const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true);
      out.push(...varint((f << 3) | 1), ...b);
    } else if (typeof v === 'number') {
      out.push(...varint(f << 3), ...varint(v));
    } else {
      const b = typeof v === 'string' ? new TextEncoder().encode(v) : v instanceof Uint8Array ? v : msg(v);
      out.push(...varint((f << 3) | 2), ...varint(b.length), ...b);
    }
  }
  return new Uint8Array(out);
}

const T = 1_765_270_516; // 2025-12-09T08:55:16Z: above 2^28, so varint takes its multiply branch

function entity(id: string, lat: number, lon: number, extra: Field[] = []): Field {
  return [2, [
    [1, id],
    [4, [
      [1, [[1, `trip-${id}`], [5, `route-${id}`], [6, 1]]],
      [2, [[1, lat, 5], [2, lon, 5], [3, 270, 5], [5, 12.5, 5]]],
      [3, 7],
      [5, T - 30],
      [8, [[1, 'internal'], [2, `label-${id}`]]],
      ...extra,
    ]],
  ]];
}

const feed = (...entities: Field[]) => msg([[1, [[1, '2.0'], [3, T]]], ...entities]);

describe('decodeVehiclePositions', () => {
  it('reads the header time and every field we use', () => {
    const { ts, vehicles } = decodeVehiclePositions(feed(entity('a', 52.09, 5.12)));
    expect(ts).toBe(T);
    expect(vehicles).toHaveLength(1);
    const v = vehicles[0];
    expect(v).toMatchObject({
      id: 'a', tripId: 'trip-a', routeId: 'route-a', dir: 1, bearing: 270, speed: 12.5,
      stopSeq: 7, ts: T - 30, label: 'label-a',
    });
    expect(v.lat).toBeCloseTo(52.09, 5);
    expect(v.lon).toBeCloseTo(5.12, 5);
  });

  it('decodes large varints exactly', () => {
    for (const n of [0, 1, 127, 128, 2 ** 28 - 1, 2 ** 28, 2 ** 31, 2 ** 32 + 5, 2 ** 40]) {
      expect(decodeVehiclePositions(msg([[1, [[3, n]]]])).ts).toBe(n);
    }
  });

  it('applies keep before decoding, and drops entities without a position', () => {
    const seen: [number, number][] = [];
    const keep = (lat: number, lon: number) => { seen.push([lat, lon]); return lon < 6; };
    const noPos: Field = [2, [[1, 'nopos'], [4, [[1, [[1, 'trip']]]]]]];
    const { vehicles } = decodeVehiclePositions(feed(entity('in', 52, 5), entity('out', 52, 7), noPos), keep);
    expect(vehicles.map((v) => v.id)).toEqual(['in']);
    expect(seen).toHaveLength(2); // the entity without a position never reaches keep
  });

  it('skips unknown fields of every wire type', () => {
    const unknown: Field[] = [[99, 42], [98, 1.5, 1], [97, 'x'], [96, 2.5, 5]];
    const buf = msg([
      [1, [[3, T], ...unknown]],
      ...unknown,
      entity('a', 52, 5, unknown),
    ]);
    const { ts, vehicles } = decodeVehiclePositions(buf);
    expect(ts).toBe(T);
    expect(vehicles.map((v) => v.id)).toEqual(['a']);
    expect(vehicles[0].label).toBe('label-a');
  });

  it('leaves optional fields out when they are missing', () => {
    const bare: Field = [2, [[1, 'b'], [4, [[2, [[1, 52, 5], [2, 5, 5]]]]]]];
    const [v] = decodeVehiclePositions(feed(bare)).vehicles;
    expect(v.id).toBe('b');
    for (const k of ['tripId', 'routeId', 'dir', 'bearing', 'speed', 'ts', 'stopSeq', 'label'] as const) {
      expect(v[k]).toBeUndefined();
    }
  });

  it('throws on a group wire type (never used by GTFS-realtime)', () => {
    expect(() => decodeVehiclePositions(new Uint8Array([(9 << 3) | 3]))).toThrow(/wire type 3/);
  });

  it('returns nothing for an empty feed', () => {
    expect(decodeVehiclePositions(new Uint8Array())).toEqual({ ts: 0, vehicles: [] });
  });
});
