import { describe, it, expect } from 'vitest';
import { bearingDeg, destination, distanceKm } from '../src/globe/geo';
import { AIRPORTS, REQUIRED, SUGGESTED, countryName } from '../src/data/airports';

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
  it('covers the world with usable runways, and every suggested airport exists, Mazatlán first', () => {
    expect(new Set(AIRPORTS.map(a => a.country)).size).toBeGreaterThan(150);
    for (const c of Object.keys(SUGGESTED)) expect(AIRPORTS.some(a => a.icao === c), c).toBe(true);
    expect(Object.keys(SUGGESTED)[0]).toBe('MMMZ'); expect(countryName('MX')).toBe('Mexico');
    const bad: string[] = [];
    for (const a of AIRPORTS) for (const r of a.runways) {
      // The two thresholds must be about one runway length apart, near the airport: wrong coordinates would start a flight in a field.
      const [p, q] = r.ends, d = distanceKm(p.lat, p.lon, q.lat, q.lon) * 1000;
      if (Math.abs(d - r.lengthM) > Math.max(400, r.lengthM * 0.25) || distanceKm(a.lat, a.lon, p.lat, p.lon) > 12 || !Number.isFinite(a.elevM)) bad.push(`${a.icao} ${p.id} ${Math.round(d)}/${r.lengthM}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('bodyFrame', () => {
  it('matches the rotation qRotate gives, at any attitude', async () => {
    const { bodyFrame } = await import('../src/globe/aircraftView');
    const { qFromEuler, qRotate } = await import('../src/flight/math');
    const lat = 0.34, lon = -1.73, q = qFromEuler(2.1, 0.3, -0.7);
    const f = bodyFrame(lat, lon, 2300, q);
    const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
    const ecef = (n: number, e: number, d: number) => [-so * e - sl * co * n - cl * co * d, co * e - sl * so * n - cl * so * d, cl * n - sl * d];
    const axes = [f.ex, f.ey, f.ez];
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((b, i) => {
      const ref = ecef(...(qRotate(q, b as [number, number, number])));
      expect(axes[i].x).toBeCloseTo(ref[0], 12); expect(axes[i].y).toBeCloseTo(ref[1], 12); expect(axes[i].z).toBeCloseTo(ref[2], 12);
    });
    expect(f.matrix[12]).toBeCloseTo(f.pos.x, 6); // translation column
    expect(f.matrix[1]).toBeCloseTo(f.ex.y, 12);  // column-major: element 1 is the x axis' y
  });
});

import { sunsetSolarHour } from '../src/globe/geo';
describe('sunsetSolarHour', () => {
  it('is 18:00 on the equator and near 18:00 at the equinox', () => {
    expect(sunsetSolarHour(0, new Date('2026-06-21T12:00Z'))).toBeCloseTo(18, 5);
    expect(sunsetSolarHour(19.4, new Date('2026-03-20T12:00Z'))).toBeCloseTo(18, 0);
  });
  it('is earlier in December and later in June at Mexico City', () => {
    const dec = sunsetSolarHour(19.4, new Date('2026-12-21T12:00Z')), jun = sunsetSolarHour(19.4, new Date('2026-06-21T12:00Z'));
    expect(dec).toBeGreaterThan(17.3); expect(dec).toBeLessThan(17.6); // about 17:26 solar
    expect(jun).toBeGreaterThan(18.4); expect(jun).toBeLessThan(18.7);
  });
});
