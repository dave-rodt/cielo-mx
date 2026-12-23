import { describe, it, expect } from 'vitest';
import { AIRPORTS } from '../src/data/airports';
import { A320, C172, type AircraftConfig } from '../src/flight/aircraft';
import { Autopilot } from '../src/flight/autopilot';
import { deviation, findIls, type Ils } from '../src/flight/ils';
import { FlightModel, type ControlInput } from '../src/flight/model';
import { isa } from '../src/flight/atmosphere';
import { destination } from '../src/globe/geo';
import { rateLanding } from '../src/flight/landing';

const D = Math.PI / 180, KT = 0.514444;
const ilsOf = (icao: string, id: string): Ils => {
  const a = AIRPORTS.find(x => x.icao === icao)!;
  for (const r of a.runways) for (const [k, e] of r.ends.entries()) if (e.id === id) {
    const o = r.ends[1 - k];
    const c = (Math.atan2((o.lon - e.lon) * Math.cos(e.lat * D), o.lat - e.lat) / D + 360) % 360, [la, lo] = destination(e.lat, e.lon, c + 180, 9000);
    return findIls(la, lo, c, [a])!;
  }
  throw new Error('no runway');
};
// Fly an approach from distM out, offM right of the centerline, at the given height; returns the touchdown and the end state.
function fly(cfg: AircraftConfig, i: Ils, o: { distM: number; offM: number; upM: number; wind: [number, number, number]; offHdg?: number }) {
  const m = new FlightModel(cfg), ap = new Autopilot();
  let [lat, lon] = destination(i.lat, i.lon, i.courseDeg + 180, o.distM); [lat, lon] = destination(lat, lon, i.courseDeg + 90, o.offM);
  const h = i.elevM + o.upM;
  m.place({ lat: lat * D, lon: lon * D, h, psi: (i.courseDeg + (o.offHdg ?? 0)) * D, mslOffset: 0, onGround: false, tasMps: cfg.vappKt * KT / Math.sqrt(isa(h).sigma), gammaRad: 0, gearDown: true, flapIdx: cfg.flaps.length - 1 });
  const env = { groundH: i.elevM, wind: o.wind, dT: 0 }, c: ControlInput = { elev: 0, ail: 0, rud: 0, throttle: m.throttle, brake: 0 };
  m.step(1 / 60, c, env); ap.approach(m, i);
  let td: ReturnType<typeof rateLanding> | null = null, note = '', bounced = 0;
  for (let k = 0; k < 60 * 400 && ap.on && !m.crashed; k++) {
    const a = ap.update(m, 1 / 60), was = m.onGround, sink = m.vel[2];
    Object.assign(c, { elev: a.elev ?? 0, ail: a.ail ?? 0, rud: a.rud ?? 0, brake: a.brake ?? 0, throttle: a.throttle ?? c.throttle });
    if (ap.note) { note = ap.note; ap.note = ''; }
    m.step(1 / 60, c, env);
    if (!was && m.onGround) { if (td) bounced++; else td = rateLanding({ lat: m.lat / D, lon: m.lon / D, trackDeg: (Math.atan2(m.vel[1], m.vel[0]) / D + 360) % 360, sinkMps: sink, bankDeg: 0 }, AIRPORTS); }
  }
  return { m, td, note, bounced, dev: deviation(i, m.lat / D, m.lon / D, m.h) };
}

describe('ILS-style guidance', () => {
  it('reads zero on the path and has the right signs off it', () => {
    const i = ilsOf('MMMX', '05R'), [la, lo] = destination(i.lat, i.lon, i.courseDeg + 180, 8000), h = i.elevM + 15 + 8000 * Math.tan(3 * D);
    const on = deviation(i, la, lo, h);
    expect(Math.abs(on.crossM)).toBeLessThan(15); expect(Math.abs(on.gs)).toBeLessThan(0.02); expect(on.distM).toBeCloseTo(8000, -2);
    const [ra, ro] = destination(la, lo, i.courseDeg + 90, 200);
    expect(deviation(i, ra, ro, h + 50).crossM).toBeGreaterThan(180); expect(deviation(i, ra, ro, h + 50).gs).toBeGreaterThan(0.2);
  });
  it('picks the parallel runway the aircraft is lined up with, and none when flying away', () => {
    const i = ilsOf('MMMX', '05L'); expect(i.id).toBe('05L'); expect(ilsOf('MMMX', '05R').id).toBe('05R');
    const [la, lo] = destination(i.lat, i.lon, i.courseDeg + 180, 9000);
    expect(findIls(la, lo, i.courseDeg + 180, AIRPORTS.filter(a => a.icao === 'MMMX'))).toBeNull();
  });
});

describe('A320 autoland', () => {
  const cases: [string, string, Parameters<typeof fly>[2]][] = [
    ['MMMZ', '09', { distM: 9260, offM: 0, upM: 500, wind: [0, 0, 0] }],
    ['MMMX', '05R', { distM: 15000, offM: 1200, upM: 700, wind: [0, 0, 0], offHdg: -20 }],                 // high airport, offset intercept from below
    ['MMMX', '05R', { distM: 12000, offM: -300, upM: 640, wind: [5, -5, 0] }],                            // 14 kt crosswind
    ['MMGL', '11L', { distM: 12000, offM: 0, upM: 600, wind: [-4, -6, 0] }],
  ];
  for (const [icao, id, o] of cases) it(`${icao} ${id}, ${o.offM} m off, wind ${o.wind}`, () => {
    const i = ilsOf(icao, id);
    const r = fly(A320, i, o);
    expect(r.m.crashed).toBeNull(); expect(r.m.tailStrike).toBe(false);
    expect(r.td!.fpm).toBeLessThan(400); expect(r.td!.runway!.pastThresholdM).toBeGreaterThan(100); expect(r.td!.runway!.pastThresholdM).toBeLessThan(1000);
    expect(Math.abs(r.td!.runway!.offCenterM)).toBeLessThan(10); expect(Math.abs(r.dev.crossM)).toBeLessThan(10);
    expect(-r.dev.distM).toBeLessThan(i.lengthM); expect(r.note).toMatch(/complete/);
  });
  it('the C172 hands over at 200 ft on the centerline', () => {
    const i = ilsOf('MMMZ', '09'), r = fly(C172, i, { distM: 9260, offM: 100, upM: 500, wind: [0, 0, 0] });
    expect(r.note).toMatch(/Minimums/); expect(r.m.out.aglM).toBeLessThan(65); expect(Math.abs(r.dev.crossM)).toBeLessThan(15); expect(Math.abs(r.dev.hErrM)).toBeLessThan(8);
  });
});
