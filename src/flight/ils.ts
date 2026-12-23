import type { Airport } from '../data/airports';
import { bearingDeg, destination } from '../globe/geo';

// ILS-style guidance to a runway: how far the aircraft is from the extended centerline and from a 3 degree glide path.
// ESTIMATED: OurAirports has no localizer or glide slope data (its navaids file lists only VOR, DME, NDB and TACAN, checked
// 2026-12-23), so every runway gets a straight-in 3 degree path that crosses the threshold at 15 m. The real runway may have no ILS,
// an offset one or a steeper path. The screen says "ILS est.".
export interface Ils { icao: string; city: string; id: string; lat: number; lon: number; courseDeg: number; lengthM: number; elevM: number } // threshold, degrees; elevM above sea level

const D = Math.PI / 180, R = 6371000;
export const GS_DEG = 3, TCH_M = 15;
const AIM_M = TCH_M / Math.tan(GS_DEG * D); // where the path meets the ground, past the threshold (286 m)
const wrap = (d: number) => ((d + 540) % 360) - 180;

// distM: before the threshold (negative past it). crossM: right of the centerline. hErrM: above the glide path.
// loc and gs: the needles, in degrees (full scale is 2.5 and 0.7 degrees on the displays).
export function deviation(i: Ils, latDeg: number, lonDeg: number, hMslM: number) {
  const e = wrap(lonDeg - i.lon) * D * R * Math.cos(i.lat * D), n = (latDeg - i.lat) * D * R, s = Math.sin(i.courseDeg * D), c = Math.cos(i.courseDeg * D);
  const distM = -(e * s + n * c), crossM = e * c - n * s, up = hMslM - i.elevM;
  return { distM, crossM, hErrM: up - (distM + AIM_M) * Math.tan(GS_DEG * D),
    loc: Math.atan2(crossM, Math.max(1, distM + i.lengthM + 300)) / D, gs: distM + AIM_M > 50 ? Math.atan2(up, distM + AIM_M) / D - GS_DEG : 0 };
}

// The runway the aircraft is approaching: ahead of it, within 25 NM, inside 35 degrees of the centerline, heading within 90 degrees.
export function findIls(latDeg: number, lonDeg: number, hdgDeg: number, airports: Airport[]): Ils | null {
  let best: Ils | null = null, bs = Infinity;
  for (const a of airports) {
    if (Math.abs(a.lat - latDeg) > 0.6 || Math.abs(a.lon - lonDeg) > 0.7) continue;
    for (const r of a.runways) for (const [k, end] of r.ends.entries()) {
      const o = r.ends[1 - k], courseDeg = bearingDeg(end.lat, end.lon, o.lat, o.lon);
      if (Math.abs(wrap(courseDeg - hdgDeg)) > 90) continue;
      const [lat, lon] = end.displacedM ? destination(end.lat, end.lon, courseDeg, end.displacedM) : [end.lat, end.lon];
      const i = { icao: a.icao, city: a.city, id: end.id, lat, lon, courseDeg, lengthM: r.lengthM - end.displacedM, elevM: end.elevM ?? a.elevM };
      const { distM, crossM } = deviation(i, latDeg, lonDeg, 0), off = Math.atan2(Math.abs(crossM), distM) / D;
      if (distM < 300 || distM > 46300 || off > 35) continue;
      const score = distM + Math.abs(crossM) * 5; // nearest threshold, strongly preferring the centerline (parallel runways)
      if (score < bs) { bs = score; best = i; }
    }
  }
  return best;
}
