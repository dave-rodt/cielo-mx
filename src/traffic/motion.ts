import { destination } from '../globe/geo';
import type { Aircraft } from './normalize';

// Dead reckoning: reports arrive every 20 s or so, aircraft move 250 m/s, so positions are advanced along the reported track and speed.
export const MAX_EXTRAPOLATE_S = 60; // never extrapolate further than this...
// ...except the flight followed in Fly Alongside: an airliner keeps flying when reports stop (receiver gaps over parts of
// Mexico), so its last track and speed are the best guess for up to 10 minutes. The UI labels such positions "estimated".
export const ANCHOR_EXTRAPOLATE_S = 600;
export const FADE_AFTER_S = 60;      // icons fade from this data age...
export const DROP_AFTER_S = 90;      // ...and disappear at this age

export interface Pose { lat: number; lon: number; vsMs: number; trackDeg: number | null }

// Position of an aircraft elapsedS seconds after its report (the age at fetch time plus the time since the fetch).
export function predict(ac: Aircraft, elapsedS: number, maxS = MAX_EXTRAPOLATE_S): Pose {
  const t = Math.min(Math.max(elapsedS, 0), maxS);
  let lat = ac.lat, lon = ac.lon;
  if (!ac.onGround && ac.gsMs !== null && ac.trackDeg !== null && ac.gsMs > 1) [lat, lon] = destination(ac.lat, ac.lon, ac.trackDeg, ac.gsMs * t);
  return { lat, lon, vsMs: ac.onGround ? 0 : (ac.vsMs ?? 0), trackDeg: ac.trackDeg };
}

// Height above the ellipsoid in meters. Geometric altitude is already ellipsoidal. Pressure altitude is converted with the
// sea-level offset (estimated, off by up to about 150 m when pressure differs from standard). On the ground: the terrain height.
export function heightOf(ac: Aircraft, elapsedS: number, mslOffset: number, groundM: number | null): number {
  if (ac.onGround) return groundM ?? ac.altGeoM ?? 0;
  const t = Math.min(Math.max(elapsedS, 0), MAX_EXTRAPOLATE_S), climb = (ac.vsMs ?? 0) * t;
  return (ac.altGeoM ?? (ac.altBaroM !== null ? ac.altBaroM - mslOffset : 0)) + climb;
}

export const alphaForAge = (ageS: number) => (ageS <= FADE_AFTER_S ? 1 : Math.max(0.25, 1 - (ageS - FADE_AFTER_S) / (DROP_AFTER_S - FADE_AFTER_S) * 0.75));

// Move an angle toward a target along the shortest way (degrees).
export function easeAngle(from: number, to: number, k: number): number {
  const d = ((to - from + 540) % 360) - 180;
  return (from + d * k + 360) % 360;
}
