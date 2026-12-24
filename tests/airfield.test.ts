import { describe, it, expect } from 'vitest';
import * as Cesium from 'cesium';
import { AIRPORTS } from '../src/data/airports';
import { distanceKm } from '../src/globe/geo';
import { localFrame, setShadow, setShadowSun, shadow } from '../src/globe/ground';

describe('airfield files', () => {
  it('belong to a known airport and lie within 8 km of it', () => {
    const files = import.meta.glob('../public/airports/*.json', { eager: true, import: 'default' }) as Record<string, { taxi: number[][][]; stands: number[][]; tower: number[] | null }>, bad: string[] = [];
    expect(Object.keys(files)).toContain('../public/airports/MMMZ.json');
    for (const [f, d] of Object.entries(files)) {
      const a = AIRPORTS.find(x => f.endsWith(`/${x.icao}.json`));
      const pts = [...d.taxi.flat(), ...d.stands, ...(d.tower ? [d.tower] : [])];
      if (!a || pts.some((p: number[]) => !(distanceKm(a.lat, a.lon, p[0], p[1]) < 8))) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});

describe('aircraft shadow', () => {
  it('falls away from the sun, by the height over the tangent of its elevation', () => {
    const at = (h: number) => Cesium.Cartesian3.fromDegrees(-106.27, 23.16, h);
    localFrame(at(0)); setShadowSun(Math.PI / 2, 45); // sun in the east, 45 degrees up
    setShadow(at(100), [1, 0, 0, 0], 100, 37, 35);
    expect(shadow.pos.x).toBeCloseTo(-100, 0); expect(shadow.pos.y).toBeCloseTo(0, 0); expect(shadow.dir.y).toBeCloseTo(1, 5); expect(shadow.size.w).toBeGreaterThan(0.3);
    setShadowSun(Math.PI / 2, -3); setShadow(at(0), [1, 0, 0, 0], 0, 37, 35); expect(shadow.size.w).toBe(0); // no sun, no shadow
  });
});
