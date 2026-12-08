import { describe, it, expect } from 'vitest';
import lol from './fixtures/adsblol.json';
import { parseOpenSky, parseAdsbLol, boxToPoint, boxArea, inBox, ageReply } from '../src/traffic/normalize';

// Invented rows in the documented OpenSky state-vector format (no real OpenSky data is stored in the repo).
const osky = { time: 1796681430, states: [
  ['abc123', 'TEST123 ', 'Mexico', 1796681425, 1796681425, -97.7, 19.5, 8305.8, false, 224.65, 74.6, 5.2, null, 8854.44, '0012', false, 0, 4],
  ['abc124', 'TEST124 ', 'Mexico', 1796681420, 1796681420, -98.1, 19.2, 3000, false, 150, 270, -2, null, 3100, null, false, 0, 3],
  ['abc125', 'TEST125 ', 'Mexico', 1796681400, 1796681400, -99.0, 19.4, 0, true, 5, 90, 0, null, null, null, false, 0, 2],
] };
describe('OpenSky parser (documented format)', () => {
  const r = parseOpenSky(osky as never, 3996);
  it('parses aircraft with positions and keeps the credit count', () => { expect(r.aircraft.length).toBe(3); expect(r.remaining).toBe(3996); expect(r.source).toBe('opensky'); });
  it('trims callsigns and keeps SI units', () => {
    const a = r.aircraft.find(x => x.callsign === 'TEST123')!;
    expect(a).toBeTruthy(); expect(a.altGeoM).toBeCloseTo(8854.44, 1); expect(a.gsMs).toBeCloseTo(224.65, 2); expect(a.trackDeg).toBeCloseTo(74.6, 1); expect(a.onGround).toBe(false);
  });
  it('age is the time between the position report and the answer', () => { for (const a of r.aircraft) { expect(a.ageS).toBeGreaterThanOrEqual(0); expect(a.ageS).toBeLessThan(600); } });
  it('drops rows without a position', () => {
    const x = parseOpenSky({ time: 100, states: [['abc', 'X', 'M', 99, 99, null, null, 0, false, 0, 0, 0, null, 0, null, false, 0, 0]] });
    expect(x.aircraft.length).toBe(0);
  });
  it('skips surface vehicles and UAVs, maps categories to size classes', () => {
    const row = (cat: number) => ['h' + cat, 'C', 'M', 99, 99, -99, 19, 1000, false, 100, 0, 0, null, 1000, null, false, 0, cat];
    const x = parseOpenSky({ time: 100, states: [row(17), row(14), row(6), row(4), row(3), row(2), row(8), row(0)] });
    expect(x.aircraft.map(a => a.cls)).toEqual(['heavy', 'large', 'small', 'light', 'heli', 'unknown']);
  });
});

describe('adsb.lol parser (real response)', () => {
  const r = parseAdsbLol(lol as never);
  it('converts feet, knots and ft/min to meters and m/s', () => {
    const a = r.aircraft.find(x => x.callsign === 'AMX147')!;
    expect(a.altBaroM).toBeCloseTo(9675 * 0.3048, 1); expect(a.gsMs).toBeCloseTo(206.1 * 0.514444, 2); expect(a.vsMs).toBeCloseTo(-768 * 0.00508, 2);
    expect(a.reg).toBe('N958AM'); expect(a.type).toBe('B738');
  });
  it('handles aircraft without a callsign and the "ground" altitude', () => {
    const x = parseAdsbLol({ now: 1000000, ac: [{ hex: 'a1', lat: 1, lon: 2, alt_baro: 'ground', gs: 5 }, { hex: 'a2', lat: 1, lon: 2, alt_baro: 3000, category: 'C2' }] });
    expect(x.aircraft.length).toBe(1); expect(x.aircraft[0].callsign).toBe(''); expect(x.aircraft[0].onGround).toBe(true); expect(x.aircraft[0].altBaroM).toBe(0);
  });
});

describe('boxes', () => {
  const b = { lamin: 17, lomin: -102, lamax: 22, lomax: -96 };
  it('area, containment, and the covering circle', () => {
    expect(boxArea(b)).toBe(30);
    expect(inBox({ lat: 19, lon: -99 }, b)).toBe(true); expect(inBox({ lat: 25, lon: -99 }, b)).toBe(false);
    const p = boxToPoint(b); expect(p.lat).toBe(19.5); expect(p.lon).toBe(-99); expect(p.nm).toBeGreaterThan(150); expect(p.nm).toBeLessThanOrEqual(250);
  });
  it('caps the radius at 250 NM', () => { expect(boxToPoint({ lamin: 10, lomin: -120, lamax: 35, lomax: -80 }).nm).toBe(250); });
});

import { predict, heightOf, alphaForAge, easeAngle, MAX_EXTRAPOLATE_S, ANCHOR_EXTRAPOLATE_S } from '../src/traffic/motion';
import type { Aircraft } from '../src/traffic/normalize';
const base: Aircraft = { hex: 'a', callsign: 'T', reg: null, type: null, lat: 19.4, lon: -99.1, altBaroM: 3000, altGeoM: 3100, gsMs: 200, trackDeg: 90, vsMs: 5, onGround: false, cls: 'large', ageS: 0, source: 'adsb.lol' };
describe('motion', () => {
  it('moves along the track at ground speed', () => {
    const p = predict(base, 10);
    expect(p.lat).toBeCloseTo(19.4, 3);
    expect((p.lon - base.lon) * 111320 * Math.cos(19.4 * Math.PI / 180)).toBeCloseTo(2000, -1); // 200 m/s * 10 s east
  });
  it('stops extrapolating after the limit', () => { expect(predict(base, 500).lon).toBeCloseTo(predict(base, MAX_EXTRAPOLATE_S).lon, 8); });
  it('keeps the followed flight moving past the normal limit, up to its own', () => {
    expect(predict(base, 300, ANCHOR_EXTRAPOLATE_S).lon).toBeGreaterThan(predict(base, MAX_EXTRAPOLATE_S).lon + 0.4); // 240 s more at 200 m/s = 48 km = 0.46° here
    expect(predict(base, 9000, ANCHOR_EXTRAPOLATE_S).lon).toBeCloseTo(predict(base, ANCHOR_EXTRAPOLATE_S, ANCHOR_EXTRAPOLATE_S).lon, 8);
  });
  it('does not move aircraft on the ground or without a track', () => {
    expect(predict({ ...base, onGround: true }, 30).lon).toBe(base.lon);
    expect(predict({ ...base, trackDeg: null }, 30).lon).toBe(base.lon);
  });
  it('height: geometric altitude first, pressure altitude with the offset second, terrain on the ground, plus climb', () => {
    expect(heightOf(base, 0, 20, null)).toBe(3100);
    expect(heightOf({ ...base, altGeoM: null }, 0, 20, null)).toBe(2980);
    expect(heightOf({ ...base, onGround: true }, 0, 20, 2230)).toBe(2230);
    expect(heightOf(base, 10, 0, null)).toBe(3150);
  });
  it('fades after 60 s of data age and never goes fully invisible before the drop', () => {
    expect(alphaForAge(30)).toBe(1); expect(alphaForAge(75)).toBeLessThan(1); expect(alphaForAge(89)).toBeGreaterThanOrEqual(0.25);
  });
  it('angles ease the short way round', () => { expect(easeAngle(350, 10, 0.5)).toBeCloseTo(0, 5); expect(easeAngle(10, 350, 0.5)).toBeCloseTo(0, 5); });
});

describe('reply age (cached answers)', () => {
  const r = parseAdsbLol(lol as never), t0 = r.serverTime * 1000;
  it('adds the time since the source built the reply to every age', () => {
    const a = ageReply(r, t0 + 30_000);
    expect(a.clockOk).toBe(true);
    a.aircraft.forEach((x, i) => expect(x.ageS).toBeCloseTo(r.aircraft[i].ageS + 30, 6));
  });
  it('keeps the exact server time (no rounding to the second: 1 s is 224 m at cruise)', () => { expect(parseAdsbLol({ now: 1_000_000_500, ac: [] }).serverTime).toBe(1_000_000.5); });
  it('treats a device clock far off as wrong and leaves ages alone', () => {
    for (const off of [-60_000, 3_600_000]) { const a = ageReply(r, t0 + off); expect(a.clockOk).toBe(false); expect(a.aircraft[0].ageS).toBe(r.aircraft[0].ageS); }
    expect(ageReply(r, t0 - 2000).aircraft[0].ageS).toBe(r.aircraft[0].ageS); // a clock slightly behind: no negative age
  });
});
