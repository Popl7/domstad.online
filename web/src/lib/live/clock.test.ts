import { describe, expect, it } from 'vitest';
import { amsClock } from './clock';

const at = (iso: string) => amsClock(Date.parse(iso));

describe('amsClock', () => {
  it('is UTC+1 in winter and UTC+2 in summer', () => {
    expect(at('2026-12-09T08:15:00Z')).toEqual({ ymd: '20261209', sec: 9 * 3600 + 15 * 60 });
    expect(at('2026-07-01T08:15:00Z')).toEqual({ ymd: '20260701', sec: 10 * 3600 + 15 * 60 });
  });

  it('switches date at local midnight, not UTC midnight', () => {
    expect(at('2026-12-09T22:59:59Z')).toEqual({ ymd: '20261209', sec: 86399 });
    expect(at('2026-12-09T23:00:00Z')).toEqual({ ymd: '20261210', sec: 0 });
  });

  it('follows both daylight saving switches', () => {
    // last Sunday of March 2026: 02:00 CET becomes 03:00 CEST
    expect(at('2026-03-29T00:59:00Z').sec).toBe(1 * 3600 + 59 * 60);
    expect(at('2026-03-29T01:00:00Z').sec).toBe(3 * 3600);
    // last Sunday of October 2026: 03:00 CEST becomes 02:00 CET
    expect(at('2026-10-25T00:59:00Z').sec).toBe(2 * 3600 + 59 * 60);
    expect(at('2026-10-25T01:00:00Z').sec).toBe(2 * 3600);
  });

  it('keeps the milliseconds', () => {
    expect(at('2026-12-09T08:15:00.250Z').sec).toBeCloseTo(9 * 3600 + 15 * 60 + 0.25, 6);
  });
});
