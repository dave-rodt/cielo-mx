import type { Airport } from '../data/airports';
import { bearingDeg, destination } from '../globe/geo';

// Landing rating, shown after each touchdown and kept in the logbook. The runway is found from the touchdown point, so it works
// at any airport in the data, also after a long trip. Grade limits are TASTE values (common simulator practice, not a standard):
// under 120 fpm "butter", 240 smooth, 400 firm, 600 hard, above that very hard.
export interface Touchdown { lat: number; lon: number; trackDeg: number; sinkMps: number; bankDeg: number }
export interface LandingResult {
  grade: string; fpm: number; score: number;
  runway: { airport: string; id: string; pastThresholdM: number; offCenterM: number } | null;
}

const R = 6371000, D = Math.PI / 180;
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

// Local east/north offset in meters of point 2 from point 1 (flat earth, fine within a few km).
function en(lat1: number, lon1: number, lat2: number, lon2: number): [number, number] {
  return [(lon2 - lon1) * D * R * Math.cos(lat1 * D), (lat2 - lat1) * D * R];
}

export function findRunway(t: Touchdown, airports: Airport[]) {
  let best: LandingResult['runway'] & { score: number } | null = null;
  for (const a of airports) {
    const [ae, an] = en(t.lat, t.lon, a.lat, a.lon);
    if (Math.hypot(ae, an) > 8000) continue;
    for (const r of a.runways) for (const [i, end] of r.ends.entries()) {
      const other = r.ends[1 - i], hdg = bearingDeg(end.lat, end.lon, other.lat, other.lon);
      if (angDiff(hdg, t.trackDeg) > 30) continue;
      const [thLat, thLon] = end.displacedM ? destination(end.lat, end.lon, hdg, end.displacedM) : [end.lat, end.lon];
      const [e, n] = en(thLat, thLon, t.lat, t.lon), ux = Math.sin(hdg * D), uy = Math.cos(hdg * D);
      const along = e * ux + n * uy, cross = e * uy - n * ux;
      if (along < -300 || along > r.lengthM || Math.abs(cross) > r.widthM * 2) continue;
      const s = Math.abs(cross) + Math.max(0, -along);
      if (!best || s < best.score) best = { airport: a.icao, id: end.id, pastThresholdM: Math.round(along), offCenterM: Math.round(cross * 10) / 10, score: s };
    }
  }
  if (!best) return null;
  const { score: _s, ...rw } = best; void _s;
  return rw;
}

export function rateLanding(t: Touchdown, airports: Airport[]): LandingResult {
  const fpm = Math.round(t.sinkMps * 196.85);
  const grade = fpm < 120 ? 'Butter' : fpm < 240 ? 'Smooth' : fpm < 400 ? 'Firm' : fpm < 600 ? 'Hard' : 'Very hard';
  const runway = findRunway(t, airports);
  // Score out of 100: sink rate, then (on a runway) centerline and touchdown point. Ideal touchdown zone 150-600 m past the
  // threshold (around the aiming point markings, which start about 300 m in). Off a runway the landing scores at most 40.
  let score = 100 - Math.max(0, fpm - 60) / 6 - Math.max(0, Math.abs(t.bankDeg) - 2) * 3;
  if (runway) {
    score -= Math.abs(runway.offCenterM) * 2;
    const p = runway.pastThresholdM;
    score -= p < 150 ? (150 - p) / 10 : p > 600 ? (p - 600) / 20 : 0;
  } else score = Math.min(score, 40);
  return { grade, fpm, score: Math.max(0, Math.round(score)), runway };
}
