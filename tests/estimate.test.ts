import { describe, expect, it } from 'vitest';
import { buildProfile, takeoffUtc, tzFor } from '../src/alongside/estimate';

const MZT = { icao: 'MMMZ', lat: 23.1614, lon: -106.266, elevM: 11.6 }, GDL = { icao: 'MMGL', lat: 20.5218, lon: -103.311, elevM: 1528.9 };

describe('estimated flight path', () => {
  const p = buildProfile(MZT, GDL);
  it('flies MZT to GDL in a plausible time and level', () => {
    expect(p.durationS / 60).toBeGreaterThan(30); expect(p.durationS / 60).toBeLessThan(60);
    expect(p.cruiseFt).toBeGreaterThanOrEqual(25000);
  });
  it('starts at the departure, climbs, and ends on the ground at the arrival', () => {
    const a = p.at(0), b = p.at(300), c = p.at(p.durationS + 60);
    expect(Math.abs(a.lat - MZT.lat)).toBeLessThan(0.01); expect(b.altM).toBeGreaterThan(a.altM + 2000);
    expect(c.onGround).toBe(true); expect(Math.abs(c.lat - GDL.lat)).toBeLessThan(0.01); expect(Math.abs(c.altM - GDL.elevM)).toBeLessThan(5);
    expect(Math.abs(p.at(600).trackDeg - 134)).toBeLessThan(5);
  });
  it('never goes below the field it is leaving or reaching', () => {
    for (let t = 0; t <= p.durationS; t += 30) expect(p.at(t).altM).toBeGreaterThan(MZT.elevM - 1);
  });
});

describe('takeoff time', () => {
  const now = Date.parse('2026-12-20T18:00:00Z');
  it('reads the time in the departure airport zone', () => {
    expect(new Date(takeoffUtc('14:05', tzFor('MMMZ'), now)!).toISOString()).toBe('2026-12-20T21:05:00.000Z'); // Mazatlán UTC-7
    expect(new Date(takeoffUtc('14:05', tzFor('MMMX'), now)!).toISOString()).toBe('2026-12-20T20:05:00.000Z'); // Mexico City UTC-6
    expect(new Date(takeoffUtc('9:30', tzFor('MMUN'), now)!).toISOString()).toBe('2026-12-20T14:30:00.000Z');  // Cancún UTC-5
  });
  it('rejects a bad time', () => { expect(takeoffUtc('25:00', 'America/Mazatlan', now)).toBeNull(); expect(takeoffUtc('2pm', null, now)).toBeNull(); });
});
