import { describe, it, expect } from 'vitest';
import { AIRPORTS } from '../src/data/airports';
import { runwayFrame, runwayMarkings, papiUnits, runwayLights, barGreen } from '../src/globe/runway';

const mmmx = AIRPORTS.find(a => a.icao === 'MMMX')!, r = mmmx.runways[0]; // 05L/23R, 45 m wide, both thresholds displaced

describe('runway markings', () => {
  const f = runwayFrame(r), marks = runwayMarkings(r, f.lengthM);
  it('the frame maps both runway ends exactly', () => {
    const [lat, lon] = f.toDeg([f.lengthM, 0]);
    expect(lat).toBeCloseTo(r.ends[1].lat, 7); expect(lon).toBeCloseTo(r.ends[1].lon, 7);
    const [s, c] = f.fromDeg(r.ends[1].lat, r.ends[1].lon);
    expect(s).toBeCloseTo(f.lengthM, 3); expect(c).toBeCloseTo(0, 3);
    expect(Math.abs(f.lengthM - r.lengthM)).toBeLessThan(40); // dataset length vs end coordinates
  });
  it('every mark lies on the runway', () => {
    for (const q of marks) for (const [s, c] of q) { expect(s).toBeGreaterThanOrEqual(-1); expect(s).toBeLessThanOrEqual(f.lengthM + 1); expect(Math.abs(c)).toBeLessThanOrEqual(22.5 + 0.01); }
  });
  it('12 threshold stripes at each displaced threshold of a 45 m runway, none in the displaced area', () => {
    const t0 = r.ends[0].displacedM, t1 = f.lengthM - r.ends[1].displacedM;
    const stripes = (s0: number, s1: number) => marks.filter(q => Math.abs(Math.min(...q.map(p => p[0])) - s0) < 0.01 && Math.abs(Math.max(...q.map(p => p[0])) - s1) < 0.01).length;
    expect(stripes(t0 + 6, t0 + 36)).toBe(12);
    expect(stripes(t1 - 36, t1 - 6)).toBe(12);
    const inDisplaced = marks.filter(q => q.every(([s]) => s < t0 - 1) && q.some(([, c]) => Math.abs(c) < 20)); // ignore side stripes
    expect(inDisplaced.length).toBe(0);
  });
});

describe('PAPI', () => {
  const f = runwayFrame(r), units = papiUnits(r, f.lengthM).filter(u => u.end === 0);
  // Eye on a straight path through the PAPI point at angle g, 5 NM out. White = eye above the unit's setting.
  const look = (g: number) => units.map(u => { const d = 9260, h = d * Math.tan(g * Math.PI / 180); return Math.atan2(h, d) * 180 / Math.PI > u.setting ? 'W' : 'R'; }).join('');
  it('on a 3 degree path: two red inner, two white outer; high: all white; low: all red', () => {
    expect(look(3)).toBe('RRWW'); // inner (nearest the runway) first
    expect(look(3.7)).toBe('WWWW');
    expect(look(2.3)).toBe('RRRR');
  });
  it('sits left of the runway, 300 m past the threshold', () => {
    for (const u of units) { expect(u.c).toBeLessThan(-22.5); expect(u.s).toBeCloseTo(r.ends[0].displacedM + 300, 6); }
  });
});

describe('runway lights', () => {
  const f = runwayFrame(r), ls = runwayLights(r, f.lengthM), edge = ls.filter(l => l.kind === 'edge' && l.c > 0).map(l => l.s);
  it('edge lights run the full length, 1 m outside each edge, at most 60 m apart', () => {
    expect(edge[0]).toBe(0); expect(edge.at(-1)).toBeCloseTo(f.lengthM, 6);
    for (let i = 1; i < edge.length; i++) expect(edge[i] - edge[i - 1]).toBeLessThanOrEqual(60);
    for (const l of ls.filter(l => l.kind === 'edge')) expect(Math.abs(l.c)).toBeCloseTo(23.5, 6);
  });
  it('threshold bars sit across the displaced thresholds', () => {
    const b0 = ls.filter(l => l.kind === 'bar0'), b1 = ls.filter(l => l.kind === 'bar1');
    expect(b0.length).toBeGreaterThan(10); expect(b0.every(l => l.s === r.ends[0].displacedM)).toBe(true);
    expect(b1.every(l => Math.abs(l.s - (f.lengthM - r.ends[1].displacedM)) < 1e-6)).toBe(true);
  });
  it('a bar is green from its approach side and red from the runway side', () => {
    expect(barGreen('bar0', 300, -2000)).toBe(true); expect(barGreen('bar0', 300, 1500)).toBe(false);
    expect(barGreen('bar1', 3500, 6000)).toBe(true); expect(barGreen('bar1', 3500, 1000)).toBe(false);
  });
});
