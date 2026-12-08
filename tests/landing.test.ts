import { describe, it, expect } from 'vitest';
import { rateLanding } from '../src/flight/landing';
import { AIRPORTS } from '../src/data/airports';
import { bearingDeg, destination } from '../src/globe/geo';

const mmmx = AIRPORTS.find(a => a.icao === 'MMMX')!;
const rw = mmmx.runways[0], end = rw.ends[0], hdg = bearingDeg(end.lat, end.lon, rw.ends[1].lat, rw.ends[1].lon);
const at = (pastM: number, rightM: number) => {
  const [a, b] = destination(end.lat, end.lon, hdg, pastM + end.displacedM);
  return destination(a, b, (hdg + 90) % 360, rightM);
};

describe('landing rating', () => {
  it('finds the runway end, distance past the threshold and centerline offset', () => {
    const [lat, lon] = at(400, 3);
    const r = rateLanding({ lat, lon, trackDeg: hdg, sinkMps: 0.5, bankDeg: 0 }, AIRPORTS);
    expect(r.runway?.airport).toBe('MMMX'); expect(r.runway?.id).toBe(end.id);
    expect(r.runway!.pastThresholdM).toBeCloseTo(400, -1); expect(r.runway!.offCenterM).toBeCloseTo(3, 0);
    expect(r.grade).toBe('Butter'); expect(r.score).toBeGreaterThan(85);
  });
  it('grades a hard landing far down the runway lower', () => {
    const [lat, lon] = at(1500, 0);
    const r = rateLanding({ lat, lon, trackDeg: hdg, sinkMps: 2.8, bankDeg: 0 }, AIRPORTS);
    expect(r.grade).toBe('Hard'); expect(r.score).toBeLessThan(60);
  });
  it('a landing in a field has no runway and scores at most 40', () => {
    const r = rateLanding({ lat: 20.5, lon: -100.5, trackDeg: 0, sinkMps: 0.5, bankDeg: 0 }, AIRPORTS);
    expect(r.runway).toBeNull(); expect(r.score).toBeLessThanOrEqual(40);
  });
});
