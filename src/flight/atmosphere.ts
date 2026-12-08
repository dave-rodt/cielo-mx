// International Standard Atmosphere (ISA), 0 to 20 km. Source: ICAO Doc 7488 / U.S. Standard Atmosphere 1976.
// Constants: sea level T0 = 288.15 K, P0 = 101325 Pa, lapse 6.5 K/km to 11 km, isothermal 216.65 K to 20 km.
const G0 = 9.80665, R = 287.05287, T0 = 288.15, P0 = 101325, LAPSE = 0.0065;
const H_TROP = 11000, T_STRAT = 216.65, P_TROP = 22632.06;
export const RHO0 = P0 / (R * T0);

export interface Air { T: number; p: number; rho: number; a: number; sigma: number }

// altM = altitude above mean sea level. dT = temperature offset from ISA (K), e.g. +15 on a hot day.
// qnhHpa = sea-level pressure (the METAR altimeter setting). Pressure at every altitude scales by qnh / 1013.25. That is the
// standard pressure-altitude relation, h_ft = (1 - (p / 1013.25)^0.190284) x 145366.45 (NWS,
// https://www.weather.gov/media/epz/wxcalc/pressureAltitude.pdf), with 1013.25 replaced by QNH (our derivation). With it, an
// altimeter set to QNH would read this model's altitude exactly (no temperature error is modeled).
export const STD_HPA = 1013.25;
export function isa(altM: number, dT = 0, qnhHpa = STD_HPA): Air {
  const h = Math.min(Math.max(altM, -500), 20000);
  let Tstd: number, p: number;
  if (h <= H_TROP) { Tstd = T0 - LAPSE * h; p = P0 * Math.pow(Tstd / T0, G0 / (R * LAPSE)); }
  else { Tstd = T_STRAT; p = P_TROP * Math.exp(-G0 * (h - H_TROP) / (R * T_STRAT)); }
  p *= qnhHpa / STD_HPA;
  const T = Tstd + dT, rho = p / (R * T);
  return { T, p, rho, a: Math.sqrt(1.4 * R * T), sigma: rho / RHO0 };
}

// Density altitude: the standard-atmosphere altitude with the same air density.
export function densityAltitude(rho: number): number {
  let lo = -500, hi = 20000;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (isa(mid).rho > rho) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
