import { describe, it, expect } from 'vitest';
import { bearingDeg, destination } from '../src/globe/geo';
import { AIRPORTS, REQUIRED } from '../src/data/airports';

describe('geo', () => {
  it('bearing north/east', () => {
    expect(bearingDeg(0, 0, 1, 0)).toBeCloseTo(0, 3);
    expect(bearingDeg(0, 0, 0, 1)).toBeCloseTo(90, 3);
  });
  it('destination round trip', () => {
    const [la, lo] = destination(19.4, -99.07, 59.4, 3000);
    expect(bearingDeg(19.4, -99.07, la, lo)).toBeCloseTo(59.4, 1);
  });
});

describe('airport data', () => {
  it('has all required airports with runways', () => {
    for (const c of REQUIRED) {
      const a = AIRPORTS.find(x => x.icao === c);
      expect(a, c).toBeTruthy();
      expect(a!.runways.length).toBeGreaterThan(0);
    }
  });
  it('MMMX and MMTO are above 2,200 m', () => {
    for (const c of ['MMMX', 'MMTO']) expect(AIRPORTS.find(x => x.icao === c)!.elevM).toBeGreaterThan(2200);
  });
});
