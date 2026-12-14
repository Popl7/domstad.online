import { describe, expect, it } from 'vitest';
import { consistLength, consistOf, MAX_CARS, nsUnit, stockText, unitStarts } from './fleet';

describe('NS consists', () => {
  // train 7427 in the NS feed of 2026-12-09: three SNG-3 units
  const sng = ['2339', '2324', '3040'];

  it('knows the units', () => {
    expect(nsUnit('2339')?.type).toBe('SNG-3');
    expect(nsUnit('9501')?.type).toBe('VIRM-4');
    expect(nsUnit('1234')).toBeUndefined();
  });

  it('lays out cars and unit boundaries', () => {
    expect(consistOf(sng)).toHaveLength(9);
    expect(consistOf(sng)[0]).toBeCloseTo(59.56 / 3, 6);
    expect(unitStarts(sng)).toEqual([3, 6]);
    expect(stockText(sng)).toBe('SNG-3 + SNG-3 + SNG-3 · 179 m');
  });

  it('draws an unknown unit as four cars and names it by number', () => {
    expect(consistOf(['1234'])).toHaveLength(4);
    expect(stockText(['1234', '2401'])).toBe('1234 + SLT-4 · 177 m');
  });

  it('caps the number of cars drawn, not the length', () => {
    const icng = ['3201', '3202', '3203', '3204']; // four 8-car ICNGs: 32 cars
    expect(consistOf(icng)).toHaveLength(MAX_CARS);
    expect(unitStarts(icng)).toEqual([8, 16]);
    expect(consistLength(icng)).toBeCloseTo(4 * 164.9, 6);
  });
});
