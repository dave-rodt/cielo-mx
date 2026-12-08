import type { V3 } from '../flight/math';
import type { WindProfile } from './wind';
import { clamp } from '../flight/math';

// Small seeded random generator so tests are repeatable.
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

// Gust and turbulence velocity (NED, m/s) added to the mean wind. First-order filtered noise (Ornstein-Uhlenbeck):
// each axis has standard deviation sigma and correlation time tau. A simple stand-in for the Dryden turbulence spectrum.
export class Gusts {
  private x: V3 = [0, 0, 0];
  constructor(private rand: () => number = Math.random, public tau = 2.0) {}
  // sigma = horizontal standard deviation (m/s). Vertical is 0.7 of it.
  step(dt: number, sigma: number): V3 {
    const a = Math.exp(-dt / this.tau), b = Math.sqrt(1 - a * a);
    const s: V3 = [sigma, sigma, sigma * 0.7];
    for (let i = 0; i < 3; i++) this.x[i] = this.x[i] * a + s[i] * b * gauss(this.rand);
    return [this.x[0], this.x[1], this.x[2]];
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Turbulence ESTIMATE. Everything here is a heuristic built from real inputs. It is never a measurement. The UI says "estimated".
// Intensity is an EDR-like number (eddy dissipation rate ^ 1/3, in m^(2/3)/s). Category lower bounds are the 2001 ICAO values for
// medium-size aircraft as quoted in a UCAR presentation (light 0.1, moderate 0.3, severe 0.5). Newer ICAO sets differ; tune here.
// https://cpaess.ucar.edu/sites/default/files/2023-08/Sharman-Bob.pdf
// Mapping to gust speed: rms vertical gust is about 4.8 * EDR (assumes a 500 m outer scale), horizontal rms = vertical / 0.7.
// ---------------------------------------------------------------------------------------------------------------------
export const EDR_LIGHT = 0.1, EDR_MODERATE = 0.3, EDR_SEVERE = 0.5;
export type TurbLevel = 'none' | 'light' | 'moderate' | 'severe';
export const levelOf = (edr: number): TurbLevel => (edr >= EDR_SEVERE ? 'severe' : edr >= EDR_MODERATE ? 'moderate' : edr >= EDR_LIGHT ? 'light' : 'none');
export const sigmaHFromEdr = (edr: number) => edr * 4.8 / 0.7;

export interface TurbInputs {
  aglM: number; altMsl: number;
  surfaceWindMs: number; gustMs: number;      // from the METAR (or model) at the nearest station
  profile: WindProfile;                       // winds at pressure levels, for vertical shear
  capeJkg: number; cloudPct: number; cb: boolean; // convection
  reliefM: number; windAtAltMs: number;       // terrain relief within 15 km and wind speed at the aircraft: mountain wave
  pirep: { rating: number; weight: number } | null; // 0..3 and how much to trust it (distance and age)
  override: number | null;                    // manual weather: fixed level 0..3
  real?: { edr: number; name: string } | null; // bumps seen in a real flight's data (Fly Alongside), estimated
}
export interface TurbResult { edr: number; level: TurbLevel; parts: { name: string; edr: number }[]; sigmaH: number }

// Vertical wind shear (1/s) between the two pressure levels around an altitude. The surface point is skipped: it comes from a
// different source (METAR) and a short gap would give false shear.
export function shearAt(profile: WindProfile, hMsl: number): number {
  const p = profile.slice(1);
  for (let i = 1; i < p.length; i++) {
    if (hMsl >= p[i - 1].hMsl && hMsl <= p[i].hMsl) {
      const dz = p[i].hMsl - p[i - 1].hMsl;
      return dz < 300 ? 0 : Math.hypot(p[i].u - p[i - 1].u, p[i].v - p[i - 1].v) / dz;
    }
  }
  return 0;
}

const OVERRIDE_EDR = [0, 0.15, 0.4, 0.65];
const PIREP_EDR = (r: number) => (r <= 0 ? 0 : r <= 1 ? 0.15 : r <= 1.5 ? 0.22 : r <= 2 ? 0.3 : r <= 2.5 ? 0.4 : 0.5);

export function estimateTurbulence(i: TurbInputs): TurbResult {
  const parts: { name: string; edr: number }[] = [];
  if (i.override !== null) {
    const e = OVERRIDE_EDR[Math.round(clamp(i.override, 0, 3))];
    return { edr: e, level: levelOf(e), parts: [{ name: 'manual setting', edr: e }], sigmaH: sigmaHFromEdr(e) };
  }
  // 1. Gusty surface wind (mechanical turbulence), strongest near the ground, gone by 1,500 m above ground.
  const sigmaGust = Math.max(0, i.gustMs - i.surfaceWindMs) / 3; // a reported gust is about the mean plus 3 sigma
  const gust = (sigmaGust / sigmaHFromEdr(1)) * clamp(1 - i.aglM / 1500, 0, 1);
  parts.push({ name: 'gusts', edr: gust });
  // 2. Vertical wind shear: 0.01 /s (about 6 kt per 1,000 ft) gives 0.25, 0.02 /s gives 0.5.
  const S = shearAt(i.profile, i.altMsl);
  parts.push({ name: 'wind shear', edr: S > 0.004 ? clamp(S / 0.04, 0, 0.6) : 0 });
  // 3. Convection: a storm cloud reported nearby, or high CAPE with cloud cover. Only below the typical cloud top (about 12 km).
  const lowEnough = i.altMsl < 12000 ? 1 : 0;
  const cape = i.cb ? 0.55 : clamp((i.capeJkg - 300) / 2200 * 0.45, 0, 0.45) * Math.max(0.3, i.cloudPct / 100);
  parts.push({ name: i.cb ? 'storm cloud reported' : 'convection (CAPE)', edr: cape * lowEnough });
  // 4. Mountain wave: strong wind over rough terrain, within a few relief heights above it. Ridge direction is not modeled.
  const reach = clamp(1 - i.aglM / (3 * i.reliefM + 1500), 0, 1);
  parts.push({ name: 'mountain wave', edr: clamp((i.windAtAltMs - 8) / 20, 0, 1) * clamp(i.reliefM / 1500, 0, 1) * 0.5 * reach });
  // 5. Pilot reports nearby, if any. Reports are rare over Mexico.
  if (i.pirep) parts.push({ name: 'pilot report', edr: PIREP_EDR(i.pirep.rating) * i.pirep.weight });
  // 6. Bumps in the real flight's own data, when flying alongside it.
  if (i.real) parts.push({ name: i.real.name, edr: i.real.edr });
  // Combine like energies, but never less than the strongest single cause.
  const edr = Math.sqrt(parts.reduce((a, p) => a + p.edr * p.edr, 0));
  return { edr, level: levelOf(edr), parts: parts.filter(p => p.edr > 0.02).sort((a, b) => b.edr - a.edr), sigmaH: sigmaHFromEdr(edr) };
}
