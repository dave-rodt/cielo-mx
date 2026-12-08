import { describe, it, expect } from 'vitest';
import { C172 } from '../src/flight/aircraft';
import { apRun } from './apRun';

describe('autopilot (C172)', () => {
  it('holds altitude, heading and speed when engaged in level flight', () => {
    const r = apRun(C172, 5000, 100, { dAltFt: 0, dHdgDeg: 0, dKt: 0 }, 60);
    expect(r.alt).toBeLessThan(30); expect(r.hdg).toBeLessThan(1); expect(r.spd).toBeLessThan(3);
  });
  it('climbs 1,000 ft, turns 90 degrees and speeds up 10 kt, then holds them', () => {
    const r = apRun(C172, 5000, 90, { dAltFt: 1000, dHdgDeg: 90, dKt: 10 }, 300);
    expect(r.crashed).toBeNull();
    expect(r.alt).toBeLessThan(50); expect(r.hdg).toBeLessThan(2); expect(r.spd).toBeLessThan(5);
    expect(r.maxBank).toBeLessThan(27);
  });
  it('descends 2,000 ft and turns left 120 degrees', () => {
    const r = apRun(C172, 8000, 100, { dAltFt: -2000, dHdgDeg: -120, dKt: -10 }, 300);
    expect(r.alt).toBeLessThan(50); expect(r.hdg).toBeLessThan(2); expect(r.spd).toBeLessThan(5);
  });
});
