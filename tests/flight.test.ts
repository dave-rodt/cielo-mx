import { describe, it, expect } from 'vitest';
import { isa, densityAltitude } from '../src/flight/atmosphere';
import { FlightModel, aero, groundEffect, type ControlInput } from '../src/flight/model';
import { CJ3 } from '../src/flight/aircraft';
import { eulerFromQ, qFromEuler, qNlerp, type Q } from '../src/flight/math';

const G = 9.80665;
describe('atmosphere', () => {
  it('ISA sea level and 11 km', () => {
    expect(isa(0).rho).toBeCloseTo(1.225, 3);
    expect(isa(11000).T).toBeCloseTo(216.65, 1);
    expect(isa(11000).p).toBeCloseTo(22632, -1);
  });
  it('MMMX (2230 m) is about 80% density; density altitude rises when hot', () => {
    expect(isa(2230).sigma).toBeGreaterThan(0.78);
    expect(isa(2230).sigma).toBeLessThan(0.82);
    expect(densityAltitude(isa(2230, 15).rho)).toBeGreaterThan(2230 + 400);
  });
});
describe('quaternion', () => {
  it('euler round trip', () => {
    const e = eulerFromQ(qFromEuler(1.0, 0.2, -0.4));
    expect([e.psi, e.theta, e.phi].map(v => +v.toFixed(6))).toEqual([1, 0.2, -0.4]);
  });
  it('blend goes halfway, also when one quaternion has the opposite sign', () => {
    const a = qFromEuler(0, 0, 0), b = qFromEuler(0.4, 0, 0), nb = b.map(v => -v) as Q;
    expect(eulerFromQ(qNlerp(a, b, 0.5)).psi).toBeCloseTo(0.2, 6);
    expect(eulerFromQ(qNlerp(a, nb, 0.5)).psi).toBeCloseTo(0.2, 6);
    expect(eulerFromQ(qNlerp(a, b, 1)).psi).toBeCloseTo(0.4, 9);
  });
});

function stallIasKt(flapIdx: number, massKg: number) {
  const A = aero(CJ3, { rho: 1.225, a: 340, sigma: 1, V: 50, alpha: 0, beta: 0, flapIdx, gearDown: true, thrustFrac: 0 });
  return Math.sqrt(2 * massKg * G / (1.225 * CJ3.wingAreaM2 * A.clMax)) * 1.94384;
}
describe('performance (estimated model, checked against published numbers)', () => {
  it('landing-config stall speed at max landing weight is plausible (70-85 kt)', () => {
    const v = stallIasKt(2, 12750 * 0.45359237);
    expect(v).toBeGreaterThan(70); expect(v).toBeLessThan(85);
  });
  it('can cruise at FL350 at 0.70 Mach (published max cruise 415 kt)', () => {
    const air = isa(10668), V = 0.70 * air.a;
    const L = 0.5 * air.rho * V * V * CJ3.wingAreaM2;
    const CLreq = CJ3.massKg * G / (0.5 * air.rho * V * V * CJ3.wingAreaM2);
    const a = aero(CJ3, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha: (CLreq - CJ3.cl0) / CJ3.clAlpha, beta: 0, flapIdx: 0, gearDown: false, thrustFrac: 1 });
    expect(L).toBeGreaterThan(0);
    expect(a.T).toBeGreaterThan(a.D);
  });
  it('can still fly level at 45,000 ft (published max operating altitude)', () => {
    const air = isa(13716), V = 0.70 * air.a;
    const CLreq = CJ3.massKg * G / (0.5 * air.rho * V * V * CJ3.wingAreaM2);
    const a = aero(CJ3, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha: (CLreq - CJ3.cl0) / CJ3.clAlpha, beta: 0, flapIdx: 0, gearDown: false, thrustFrac: 1 });
    expect(a.T).toBeGreaterThan(a.D);
  });
});

// Headless takeoff. Returns ground roll in meters until liftoff, or NaN.
function takeoffRoll(fieldElevM: number, dT: number, massKg = 6291, windN = 0): number {
  const cfg = { ...CJ3, massKg };
  const m = new FlightModel(cfg);
  m.place({ lat: 0, lon: 0, h: cfg.gear.cgHeightM - 0.02, psi: 0, mslOffset: fieldElevM, onGround: true, flapIdx: 1, throttle: 1 });
  m.throttle = 1;
  const env = { groundH: 0, wind: [windN, 0, 0] as [number, number, number], dT };
  const vr = stallIasKt(1, massKg) * 1.15 / 1.94384; // rotate at 1.15 Vs (estimated)
  let x = 0;
  for (let i = 0; i < 60 * 120; i++) {
    const ias = m.out.ias;
    const c: ControlInput = { elev: ias > vr ? 0.6 : 0, ail: 0, rud: 0, throttle: 1, brake: 0 };
    m.step(1 / 60, c, env);
    if (m.crashed) return NaN;
    x = m.lat * 6378137; // meters north is the runway axis (psi = 0)
    if (!m.onGround && m.out.aglM > 1) return x;
  }
  return NaN;
}
describe('ground effect', () => {
  it('matches the FAA figures (47.6% less induced drag at 1/10 span, 23.5% at 1/4, about none at one span)', () => {
    expect(groundEffect(1.0, 10)).toBeCloseTo(0.524, 1);
    expect(groundEffect(2.5, 10)).toBeCloseTo(0.765, 1);
    expect(groundEffect(10, 10)).toBeGreaterThan(0.98);
    expect(groundEffect(-5, 10)).toBeGreaterThan(0); // below the ground (bad terrain data) stays sane
  });
  it('lowers drag near the runway, so a flare floats a little longer', () => {
    const base = { rho: 1.225, a: 340, sigma: 1, V: 60, alpha: 0.12, beta: 0, flapIdx: 2, gearDown: true, thrustFrac: 0 };
    expect(aero(CJ3, { ...base, ge: groundEffect(1.4, CJ3.wingspanM) }).D).toBeLessThan(aero(CJ3, base).D * 0.85);
  });
});

describe('takeoff', () => {
  const sl = takeoffRoll(0, 0), mmmx = takeoffRoll(2230, 0), mmmxHot = takeoffRoll(2230, 15);
  it('sea level roll at max weight is shorter than the published 3,180 ft (969 m) field length', () => {
    expect(sl).toBeGreaterThan(350); expect(sl).toBeLessThan(969);
  });
  it('MMMX roll is noticeably longer than sea level', () => { expect(mmmx).toBeGreaterThan(sl * 1.25); });
  it('a 10 m/s headwind shortens the roll and a tailwind lengthens it', () => {
    const calm = takeoffRoll(0, 0), head = takeoffRoll(0, 0, 6291, -10), tail = takeoffRoll(0, 0, 6291, 10);
    expect(head).toBeLessThan(calm * 0.8); expect(tail).toBeGreaterThan(calm * 1.2);
  });
  it('a hot day at MMMX is longer still', () => { expect(mmmxHot).toBeGreaterThan(mmmx * 1.05); });
});

describe('flight', () => {
  const env = { groundH: 0, wind: [0, 0, 0] as [number, number, number], dT: 0 };
  it('holds a 3 degree glide hands-off on final', () => {
    const m = new FlightModel(CJ3);
    m.place({ lat: 0, lon: 0, h: 450, psi: 0, mslOffset: 0, onGround: false, tasMps: 68, gammaRad: -0.052, gearDown: true, flapIdx: 2 });
    for (let i = 0; i < 60 * 40; i++) m.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: m.throttle, brake: 0 }, env);
    expect(m.out.vsMps * 196.85).toBeLessThan(-550); expect(m.out.vsMps * 196.85).toBeGreaterThan(-800); // about -700 fpm
  });
  it('holds altitude in a 30 degree bank (bank assist)', () => {
    const m = new FlightModel(CJ3);
    m.place({ lat: 0, lon: 0, h: 3000, psi: 0, mslOffset: 0, onGround: false, tasMps: 150, gearDown: false, throttle: 0.6 });
    for (let i = 0; i < 60 * 3; i++) m.step(1 / 60, { elev: 0, ail: 0.4, rud: 0, throttle: 0.6, brake: 0 }, env);
    const h0 = m.h;
    for (let i = 0; i < 60 * 20; i++) m.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: 0.6, brake: 0 }, { ...env, groundH: -9000 });
    expect(Math.abs(m.h - h0)).toBeLessThan(250);
  });
  it('a flared landing touches down without crashing and stops on the runway', () => {
    const m = new FlightModel(CJ3);
    m.place({ lat: 0, lon: 0, h: 450, psi: 0, mslOffset: 0, onGround: false, tasMps: 68, gammaRad: -0.052, gearDown: true, flapIdx: 2 });
    let touched = false;
    for (let i = 0; i < 60 * 240 && !m.crashed; i++) {
      const agl = i === 0 ? 450 : m.out.aglM, flare = agl < 25, down = m.onGround, vsT = -Math.max(0.5, agl * 0.28);
      m.step(1 / 60, { elev: flare && !down ? clampN(0.2 + 0.45 * (vsT - m.out.vsMps), -0.2, 0.8) : 0, ail: 0, rud: 0, throttle: flare ? 0 : m.throttle, brake: down ? 1 : 0 }, env);
      if (down) touched = true;
      if (touched && m.out.groundSpeed < 0.5) break;
    }
    expect(m.crashed).toBeNull(); expect(touched).toBe(true); expect(m.out.groundSpeed).toBeLessThan(1);
  });
  it('gear-up landing is a crash; hard sink is a crash', () => {
    const a = new FlightModel(CJ3); a.place({ lat: 0, lon: 0, h: 10, psi: 0, mslOffset: 0, onGround: false, tasMps: 70, gammaRad: -0.03, gearDown: false });
    for (let i = 0; i < 600 && !a.crashed; i++) a.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: 0.2, brake: 0 }, env);
    expect(a.crashed).toBeTruthy();
    const b = new FlightModel(CJ3); b.place({ lat: 0, lon: 0, h: 60, psi: 0, mslOffset: 0, onGround: false, tasMps: 60, gammaRad: -0.25, gearDown: true });
    for (let i = 0; i < 600 && !b.crashed; i++) b.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: 0.1, brake: 0 }, env);
    expect(b.crashed).toBeTruthy();
  });
});
function clampN(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }

import { Gusts, mulberry32 } from '../src/weather/turbulence';
describe('turbulence in flight', () => {
  const run = (sigma: number) => {
    const m = new FlightModel(CJ3), g = new Gusts(mulberry32(7), 1.5);
    m.place({ lat: 0, lon: 0, h: 6000, psi: 0, mslOffset: 0, onGround: false, tasMps: 180, gearDown: false, throttle: 0.7 });
    let maxDev = 0;
    for (let i = 0; i < 60 * 60; i++) {
      m.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: 0.7, brake: 0 }, { groundH: -9000, wind: g.step(1 / 60, sigma), dT: 0 });
      if (i > 600) maxDev = Math.max(maxDev, Math.abs(m.out.nz - 1));
    }
    return { maxDev, crashed: m.crashed };
  };
  it('gusts shake the aircraft; calm air does not; the jet stays controllable', () => {
    const calm = run(0), moderate = run(3), severe = run(7);
    expect(calm.maxDev).toBeLessThan(0.05);
    expect(moderate.maxDev).toBeGreaterThan(0.12);
    expect(severe.maxDev).toBeGreaterThan(moderate.maxDev);
    expect(severe.maxDev).toBeLessThan(3.5); // protected by the load-factor limit
    expect(severe.crashed).toBeNull();
  });
});
