import { describe, it, expect } from 'vitest';
import { nextCall, spoken, type RadioState } from '../src/audio/atc';
import { advise, summarize, type PerfRow } from '../src/core/perf';
import { renderScale, PRESETS } from '../src/core/presets';

const ils = { icao: 'MMMZ', city: 'Mazatlán', id: '09', lat: 0, lon: 0, courseDeg: 90, lengthM: 2700, elevM: 3 };
const base: RadioState = { onGround: true, aglM: 3, groundSpeed: 0, airborneS: 0, distM: null, ils: null, app: false, windFrom: 268, windKt: 10, city: 'Mazatlán', departure: ils };
describe('radio', () => {
  it('says numbers digit by digit', () => { expect(spoken('runway 09, wind 270 at 10, 27L')).toBe('runway zero niner, wind two seven zero at one zero, two seven left'); });
  it('makes each call once, in order, through a flight', () => {
    const done = new Set<string>(), say = (s: Partial<RadioState>) => { const c = nextCall({ ...base, ...s }, 'Cielo 320', done); if (c) done.add(c.id); return c?.id ?? null; };
    expect(nextCall(base, 'Cielo 320', done)!.text).toBe('Cielo 320, wind 270 at 10, runway 09, cleared for takeoff');
    expect(say({})).toBe('takeoff'); expect(say({})).toBeNull();
    expect(say({ onGround: false, aglM: 600, airborneS: 60 })).toBe('dep');
    expect(say({ onGround: false, aglM: 900, airborneS: 600, distM: 20000, ils, app: true })).toBe('app');
    expect(say({ onGround: false, aglM: 400, airborneS: 700, distM: 8000, ils, app: true })).toBe('land');
    expect(say({ airborneS: 800, groundSpeed: 60 })).toBeNull(); expect(say({ airborneS: 800, groundSpeed: 10 })).toBe('exit');
  });
});
describe('performance test', () => {
  const row = (preset: PerfRow['preset'], low: number): PerfRow => ({ preset, low, fps: low, worstMs: 0, px: '', memMB: null });
  it('picks the best preset that keeps 30 fps', () => { expect(advise([row('low', 60), row('medium', 31), row('high', 14)])).toBe('medium'); expect(advise([row('low', 12), row('medium', 9), row('high', 5)])).toBe('low'); });
  it('reads the slow frames', () => { const r = summarize([...Array(90).fill(16), ...Array(10).fill(50)]); expect(r.low).toBe(20); expect(r.worstMs).toBe(50); });
  it('never draws more pixels than the screen has', () => { expect(renderScale(PRESETS.high, 1)).toBe(1); expect(renderScale(PRESETS.high, 2)).toBe(2); expect(renderScale(PRESETS.medium, 2)).toBe(1.5); });
});
