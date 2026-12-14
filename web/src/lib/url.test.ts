import { describe, expect, it } from 'vitest';
import { encodeSearch, parseView, type ViewState } from './url';

const EMPTY: ViewState = {
  cam: null, v: null, hour: null, b: null, t: null, s: null, modes: null, line: null, seat: null, nave: null,
  season: null,
};
const view = (v: Partial<ViewState>): ViewState => ({ ...EMPTY, ...v });

describe('encodeSearch', () => {
  it('keeps ids and camera values readable', () => {
    expect(encodeSearch('', view({ cam: '-620,560,820,0,-40', v: '2026-12-09:QBUZZ:m387:1031' })))
      .toBe('?cam=-620,560,820,0,-40&v=2026-12-09:QBUZZ:m387:1031');
  });

  it('keeps other parameters and removes the null ones', () => {
    expect(encodeSearch('?pixel=2&eco=2&v=old&debug=1', view({ b: '4_5:0344100000123456' })))
      .toBe('?pixel=2&eco=2&debug=1&b=4_5:0344100000123456');
  });

  it('gives an empty string when nothing is left', () => {
    expect(encodeSearch('?v=x', EMPTY)).toBe('');
  });

  it('escapes what would break the query', () => {
    expect(encodeSearch('', view({ s: 'Utrecht, Neude & Vredenburg #2' })))
      .toBe('?s=Utrecht,%20Neude%20%26%20Vredenburg%20%232');
  });
});

describe('parseView', () => {
  it('reads back everything encodeSearch writes', () => {
    const search = encodeSearch('?pixel=2', view({
      cam: '-620.5,560,820,0,-40', v: 'ns:7427', hour: '21.5', t: '3_7:~1234', s: 'Utrecht, Neude & co',
      modes: 'bus,tram', line: '12', seat: 'driver', nave: '1', season: 'snow',
    }));
    const p = parseView(search);
    expect(p.cam).toEqual([-620.5, 560, 820, 0, -40]);
    expect(p.v).toBe('ns:7427');
    expect(p.hour).toBe(21.5);
    expect(p.pick).toEqual({ kind: 'tree', tile: '3_7', key: '~1234' });
    expect(p.s).toBe('Utrecht, Neude & co');
    expect([...p.modes!]).toEqual(['bus', 'tram']);
    expect(p.line).toBe('12');
    expect(p.seat).toBe('driver');
    expect(p.nave).toBe(true);
    expect(p.season).toBe('snow');
  });

  it('gives nulls for an empty address', () => {
    expect(parseView('')).toEqual({
      cam: null, v: null, hour: null, pick: null, s: null, modes: null, line: null, seat: null, nave: false,
      season: null,
    });
  });

  it('reads building picks, by BAG id or by name', () => {
    expect(parseView('?b=4_5:0344100000123456').pick).toEqual({ kind: 'building', tile: '4_5', key: '0344100000123456' });
    expect(parseView('?b=4_5:domtoren').pick).toEqual({ kind: 'building', tile: '4_5', key: 'domtoren' });
  });

  it('ignores invalid values', () => {
    const p = parseView('?cam=1,2,3&hour=noon&b=45:12&t=4_5:Tree&seat=roof&nave=yes&line=&season=monsoon');
    expect(p.cam).toBeNull();
    expect(p.hour).toBeNull();
    expect(p.pick).toBeNull();
    expect(p.seat).toBeNull();
    expect(p.nave).toBe(false);
    expect(p.line).toBeNull();
    expect(p.season).toBeNull();
    expect(parseView('?cam=1,2,3,4,x').cam).toBeNull();
  });

  it('keeps ?modes= with nothing in it as "draw no mode"', () => {
    expect(parseView('?modes=').modes?.has('bus')).toBe(false);
  });
});
