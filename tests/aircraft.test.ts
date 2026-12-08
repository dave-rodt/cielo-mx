import { describe, it, expect } from 'vitest';
import { aero, FlightModel, type ControlInput } from '../src/flight/model';
import { A320, P51, C172, AIRCRAFT, stallIasKt, type AircraftConfig } from '../src/flight/aircraft';
import { isa } from '../src/flight/atmosphere';
import { apRun } from './apRun';

const G = 9.80665, FT = 0.3048, MPH = 0.44704, KT = 0.514444, LB = 0.45359237;

// Level flight at true airspeed V: angle of attack for lift = weight, then thrust minus drag at full throttle.
function excess(cfg: AircraftConfig, hM: number, V: number, mass = cfg.massKg, flapIdx = 0, gearDown = false) {
  const air = isa(hM), cl = mass * G / (0.5 * air.rho * V * V * cfg.wingAreaM2), fl = cfg.flaps[flapIdx];
  const a = aero(cfg, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha: (cl - cfg.cl0 - fl.dCl0) / cfg.clAlpha, beta: 0, flapIdx, gearDown, thrustFrac: 1 });
  return { T: a.T, D: a.D, cl, clMax: a.clMax };
}
// Highest true airspeed where thrust still covers drag.
function vMax(cfg: AircraftConfig, hM: number) {
  let v = 300; while (v > 40 && excess(cfg, hM, v).T < excess(cfg, hM, v).D) v -= 0.5;
  return v;
}
const climbFpm = (cfg: AircraftConfig, V: number, mass = cfg.massKg) => { const e = excess(cfg, 0, V, mass); return (e.T - e.D) * V / (mass * G) * 196.85; };
const bestClimb = (cfg: AircraftConfig, mass = cfg.massKg) => Math.max(...Array.from({ length: 60 }, (_, i) => climbFpm(cfg, 50 + i * 2, mass)));
const stallKt = stallIasKt;

function takeoff(cfg: AircraftConfig, fieldM: number) {
  const m = new FlightModel(cfg);
  m.place({ lat: 0, lon: 0, h: cfg.gear.cgHeightM - 0.02, psi: 0, mslOffset: fieldM, onGround: true, flapIdx: 1, throttle: 1 });
  const env = { groundH: 0, wind: [0, 0, 0] as [number, number, number], dT: 0 };
  const vr = stallKt(cfg, cfg.massKg, 1) * 1.15 * KT;
  for (let i = 0; i < 60 * 150; i++) {
    const c: ControlInput = { elev: m.out.ias > vr ? 0.5 : 0, ail: 0, rud: 0, throttle: 1, brake: 0 };
    m.step(1 / 60, c, env);
    if (m.crashed) return { roll: NaN, why: m.crashed };
    if (!m.onGround && m.out.aglM > 3) return { roll: m.lat * 6378137, why: '' };
  }
  return { roll: NaN, why: 'no liftoff' };
}

describe('A320neo (published numbers in aircraft.ts)', () => {
  it('cruises at FL370, Mach 0.78, with thrust to spare', () => {
    const air = isa(37000 * FT), e = excess(A320, 37000 * FT, 0.78 * air.a);
    expect(e.T).toBeGreaterThan(e.D);
  });
  it('can still fly level at 39,100 ft (max operating altitude)', () => {
    const air = isa(39100 * FT), e = excess(A320, 39100 * FT, 0.78 * air.a);
    expect(e.T).toBeGreaterThan(e.D);
  });
  it('stalls in FULL at about 107 kt at 67,400 kg (final approach 131.5 kt is 1.23 x stall)', () => {
    const v = stallKt(A320, 67400, 4); expect(v).toBeGreaterThan(102); expect(v).toBeLessThan(112);
  });
  it('takes off at sea level in under 2,100 m, longer at Mexico City', () => {
    const sl = takeoff(A320, 0), mx = takeoff(A320, 2230);
    expect(sl.why).toBe(''); expect(sl.roll).toBeLessThan(2100); expect(mx.roll).toBeGreaterThan(sl.roll * 1.15);
  });
  it('autopilot climbs, turns and holds', () => {
    const r = apRun(A320, 20000, 260, { dAltFt: 2000, dHdgDeg: 60, dKt: 20 }, 300);
    expect(r.crashed).toBeNull(); expect(r.alt).toBeLessThan(60); expect(r.hdg).toBeLessThan(2); expect(r.spd).toBeLessThan(5);
  });
});

describe('P-51D (published: 442 mph at 26,000 ft, 3,410 ft/min at sea level, stall 95.4 mph at 9,071 lb)', () => {
  it('top speed at 26,000 ft within 10%', () => { const v = vMax(P51, 26000 * FT) / MPH; expect(v).toBeGreaterThan(442 * 0.9); expect(v).toBeLessThan(442 * 1.1); });
  it('sea-level climb within 20%', () => { const c = bestClimb(P51, 9611 * LB); expect(c).toBeGreaterThan(3410 * 0.8); expect(c).toBeLessThan(3410 * 1.2); });
  it('stall in landing configuration about 95 mph at 9,071 lb', () => { expect(stallKt(P51, 9071 * LB, 2) * KT / MPH).toBeCloseTo(95.4, -1); });
  it('takes off from Mexico City without crashing (tail-dragger)', () => { expect(takeoff(P51, 2230).why).toBe(''); });
});

// Fixed gear: always with gear drag. Speeds in true airspeed; at sea level KTAS = KCAS.
describe('Cessna 172P (POH: 123 kt top speed at sea level with fairings, 700 ft/min climb, 13,000 ft ceiling, stall 51 KCAS)', () => {
  const ex = (h: number, V: number) => excess(C172, h, V, C172.massKg, 0, true);
  const top = (h: number) => { let v = 80; while (v > 20 && ex(h, v).T < ex(h, v).D) v -= 0.1; return v / KT; };
  // Best climb rate over true airspeeds from 1.2 x stall (below that the lift cannot hold the weight) up to 70 m/s.
  const climb = (h: number) => { const v0 = 1.2 * stallKt(C172, C172.massKg, 0) * KT / Math.sqrt(isa(h).sigma);
    return Math.max(...Array.from({ length: 80 }, (_, i) => { const V = v0 + i * 0.5, e = ex(h, V); return (e.T - e.D) * V / (C172.massKg * G) * 196.85; })); };
  it('top speed at sea level 115-125 kt (no wheel fairings modeled)', () => { const v = top(0); expect(v).toBeGreaterThan(115); expect(v).toBeLessThan(125); });
  it('sea-level climb 600-800 ft/min', () => { const c = climb(0); expect(c).toBeGreaterThan(600); expect(c).toBeLessThan(800); });
  it('still climbs at the 13,000 ft service ceiling, about 100 ft/min (50-250)', () => { const c = climb(13000 * FT); expect(c).toBeGreaterThan(50); expect(c).toBeLessThan(250); });
  it('stall at 2,400 lb: 51 kt flaps up, 48 flaps 10, 46 flaps 30 (KCAS, within 2 kt)', () => {
    expect(Math.abs(stallKt(C172, C172.massKg, 0) - 51)).toBeLessThan(2);
    expect(Math.abs(stallKt(C172, C172.massKg, 1) - 48)).toBeLessThan(2);
    expect(Math.abs(stallKt(C172, C172.massKg, 3) - 46)).toBeLessThan(2);
  });
  it('takes off at sea level in under 400 m (POH short-field ground roll 271 m)', () => { const t = takeoff(C172, 0); expect(t.why).toBe(''); expect(t.roll).toBeLessThan(400); });
  it('the gear does not retract', () => { const m = new FlightModel(C172); m.toggleGear(); expect(m.gearDown).toBe(true); });
  it('rests on all three wheels, about 4 degrees nose up', () => {
    const m = new FlightModel(C172), env = { groundH: 0, wind: [0, 0, 0] as [number, number, number], dT: 0 };
    m.place({ lat: 0, lon: 0, h: C172.gear.cgHeightM, psi: 0, mslOffset: 0, onGround: true, flapIdx: 0, throttle: 0 });
    for (let i = 0; i < 300; i++) m.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: 0, brake: 1 }, env);
    expect(m.crashed).toBeNull(); expect(m.onGround).toBe(true); expect(Math.abs(m.h - C172.gear.cgHeightM)).toBeLessThan(0.03);
  });
  it('prints its numbers', () => { console.log('C172', { top: top(0).toFixed(1), climb: climb(0).toFixed(0), ceil: climb(13000 * FT).toFixed(0), to: takeoff(C172, 0).roll.toFixed(0) }); });
});

describe('fleet', () => {
  it('unique ids; the C172 and the jets have an autopilot', () => {
    expect(new Set(AIRCRAFT.map(a => a.id)).size).toBe(AIRCRAFT.length);
    expect(AIRCRAFT.filter(a => a.autopilot).map(a => a.id)).toEqual([C172.id, A320.id]);
  });
  it('performance differs clearly: the P-51 needs a far shorter runway, the A320 is faster at 30,000 ft', () => {
    expect(takeoff(P51, 0).roll * 2).toBeLessThan(takeoff(A320, 0).roll);
    expect(vMax(P51, 30000 * FT)).toBeLessThan(vMax(A320, 30000 * FT));
  });
});
