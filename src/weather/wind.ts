import type { V3 } from '../flight/math';
import type { OmData } from './openmeteo';

export interface WindPoint { hMsl: number; u: number; v: number } // u = toward east, v = toward north (m/s)
export type WindProfile = WindPoint[]; // sorted by altitude

// Weather reports give the direction the wind blows FROM. Convert to the direction it blows TOWARD.
export const windVector = (speed: number, fromDeg: number) => ({ u: -speed * Math.sin(fromDeg * Math.PI / 180), v: -speed * Math.cos(fromDeg * Math.PI / 180) });

// Surface wind from the METAR (observed) plus pressure-level winds from Open-Meteo (model). Levels that lie below the ground are
// skipped: at MMMX (2,230 m) the 850 hPa level is underground and its wind is an extrapolation.
export function buildProfile(surface: { elevM: number; speedMs: number; dirDeg: number | null }, om?: OmData): WindProfile {
  const dir = surface.dirDeg ?? om?.wind10Dir ?? 0;
  const s = windVector(surface.speedMs, dir);
  const p: WindProfile = [{ hMsl: surface.elevM + 10, u: s.u, v: s.v }];
  for (const l of om?.levels ?? []) {
    if (l.heightM <= surface.elevM + 150) continue;
    const w = windVector(l.speedMs, l.dirDeg);
    p.push({ hMsl: l.heightM, u: w.u, v: w.v });
  }
  return p.sort((a, b) => a.hMsl - b.hMsl);
}

// Mean wind at an altitude, linear between points, constant outside. Returned in NED (north, east, down).
// A NaN altitude gets the lowest point (the comparisons are written so NaN fails them; the loop below would run off the end).
export function windAt(p: WindProfile, hMsl: number): V3 {
  if (!p.length) return [0, 0, 0];
  if (!(hMsl > p[0].hMsl)) return [p[0].v, p[0].u, 0];
  const last = p[p.length - 1];
  if (!(hMsl < last.hMsl)) return [last.v, last.u, 0];
  let i = 1; while (p[i].hMsl < hMsl) i++;
  const a = p[i - 1], b = p[i], f = (hMsl - a.hMsl) / (b.hMsl - a.hMsl);
  return [a.v + (b.v - a.v) * f, a.u + (b.u - a.u) * f, 0];
}
