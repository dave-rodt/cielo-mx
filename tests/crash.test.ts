import { describe, it, expect } from 'vitest';
import { FlightModel } from '../src/flight/model';
import { A320, C172 } from '../src/flight/aircraft';
import { CrashMotion, closingSpeed, crashKind } from '../src/flight/crash';
import { maskAt } from '../src/globe/water';
import { eulerFromQ } from '../src/flight/math';

const landed = (cfg = A320, vel: [number, number, number] = [70, 0, 2]) => {
  const m = new FlightModel(cfg); m.place({ lat: 0.4, lon: -1.85, h: 3, psi: 0, mslOffset: 0, onGround: true }); m.vel = vel; return m;
};
const run = (c: CrashMotion, s: number) => { for (let i = 0; i < s * 60; i++) c.step(1 / 60, 0); };

describe('crash', () => {
  it('picks the kind from the cause and the speed', () => {
    expect(crashKind('Gear up landing', 2, 70, false)).toBe('slide');
    expect(crashKind('Landing too hard', 6, 70, false)).toBe('tumble');
    expect(crashKind('Gear up landing', 30, 80, false)).toBe('explode');
    expect(crashKind('Gear up landing', 2, 70, true)).toBe('splash');
    expect(closingSpeed([70, 0, 0], 0)).toBe(0); expect(closingSpeed([70, 0, 0], 0.5)).toBeGreaterThan(30); // level flight into a hillside
  });
  it('slides to a stop on its belly, level and above the ground', () => {
    const m = landed(), c = new CrashMotion(m, 'slide', 2), lat0 = m.lat; run(c, 9);
    expect(c.moving).toBe(false); expect((m.lat - lat0) * 6371000).toBeGreaterThan(200); expect(m.h).toBeGreaterThan(0.5); expect(m.h).toBeLessThan(4);
    expect(Math.abs(eulerFromQ(m.q).phi)).toBeLessThan(0.2);
  });
  it('bounces after a hard landing, then comes to rest', () => {
    const m = landed(C172, [30, 0, 6]), c = new CrashMotion(m, 'tumble', 6); let top = 0;
    for (let i = 0; i < 480; i++) { c.step(1 / 60, 0); top = Math.max(top, m.h); }
    expect(top).toBeGreaterThan(m.h + 0.2); expect(c.moving).toBe(false);
  });
  it('sinks in water, and stays put once destroyed', () => {
    const w = landed(), s = new CrashMotion(w, 'splash', 3); run(s, 20); expect(w.h).toBeLessThan(-3);
    const x = landed(), e = new CrashMotion(x, 'explode', 30), lat = x.lat; run(e, 3); expect(e.destroyed).toBe(true); expect(x.lat).toBe(lat);
  });
  it('reads the water mask from the north-west corner', () => {
    const m = new Uint8Array(65536); m[0] = 255; expect(maskAt(m, 0, 0)).toBe(255); expect(maskAt(m, 0.99, 0.99)).toBe(0); expect(maskAt([255], 0.5, 0.5)).toBe(255);
  });
});
