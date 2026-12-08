import type { V3 } from './math';

export interface FlapSetting { label: string; dCl0: number; dClMax: number; dCd: number }

export interface AircraftConfig {
  id: string; name: string;
  massKg: number; wingAreaM2: number; wingspanM: number; wingZ: number; // wingZ: wing below the center of gravity (m, body z), for ground effect
  cl0: number; clAlpha: number; clMax: number; cd0: number; oswald: number; cyBeta: number;
  thrustN: number; thrustLapseExp: number; thrustMach1: number; thrustMach2: number; idleFrac: number; spoolTau: number;
  flaps: FlapSetting[]; gearCd: number; machCrit: number; waveCoef: number;
  vmoKt: number; mmo: number; nMax: number; nMin: number;
  ctrl: { alphaRange: number; kAlpha: number; pitchRate: number; rollRate: number; yawRate: number; qRef: number;
          groundPitchRate: number; steerRate: number };
  gear: { wheels: V3[]; belly: V3[]; tips: V3[]; cgHeightM: number };
  limits: { hardLandingMps: number; crashSinkMps: number; tailStrikeRad: number };
  brakeMu: number; rollMu: number;
}

const LB = 0.45359237, FT2 = 0.09290304, FT = 0.3048, LBF = 4.4482216;

// Cessna Citation CJ3+ (Model 525B), light business jet.
// VERIFIED (Plane & Pilot spec tables, https://planeandpilotmag.com/citation-cj3/, article dated 2015-04-28):
//   wing area 294.1 ft2, wingspan 53.3 ft, length 51.1 ft, max takeoff weight 13,870 lb, max landing weight 12,750 lb,
//   standard empty weight 8,380 lb, 2 x Williams FJ44-3A at 2,820 lbf, max cruise 415 kt, max operating altitude 45,000 ft,
//   Vmo 278 KIAS / Mmo 0.737, sea-level takeoff field length 3,180 ft (used as a test ceiling, not as a model input).
// ESTIMATED (no source found; tuned to be believable, labeled "estimated" in the UI):
//   everything under aero coefficients, flaps, control rates, gear geometry, loading, thrust lapse, stall speeds.
//   Stall speed is NOT published in the sources read. It is derived from wing loading and the assumed CLmax values below.
export const CJ3: AircraftConfig = {
  id: 'cj3', name: 'Citation CJ3+ (generic light jet)',
  massKg: 5700,                       // ESTIMATED: empty 3,801 kg + crew, passengers, bags and about 1,400 kg fuel (12,566 lb). Fuel burn not modeled yet.
  wingAreaM2: 294.1 * FT2, wingspanM: 53.3 * FT, wingZ: 0.55, // wingZ ESTIMATED (low wing)
  cl0: 0.2, clAlpha: 5.1, clMax: 1.5, cd0: 0.022, oswald: 0.8, cyBeta: 0.7,         // ESTIMATED
  thrustN: 2 * 2820 * LBF, thrustLapseExp: 0.45, thrustMach1: 1.2, thrustMach2: 0.5, idleFrac: 0.06, spoolTau: 1.8, // thrust = static * (1 - 1.2 M + 0.5 M^2) * sigma^0.45. ESTIMATED; tuned so cruise matches 415 kt max cruise and climb is about 3,500-4,500 fpm
  flaps: [
    { label: '0', dCl0: 0, dClMax: 0, dCd: 0 },
    { label: '15', dCl0: 0.3, dClMax: 0.4, dCd: 0.012 },   // ESTIMATED detents
    { label: '35', dCl0: 0.55, dClMax: 0.7, dCd: 0.06 },
  ],
  gearCd: 0.015, machCrit: 0.70, waveCoef: 60,
  vmoKt: 278, mmo: 0.737,
  nMax: 3.5, nMin: -1.2,              // ESTIMATED envelope protection, not a structural limit
  ctrl: { alphaRange: 0.14, kAlpha: 3.0, pitchRate: 0.35, rollRate: 0.75, yawRate: 0.3, qRef: 0.5 * 1.225 * 70 * 70,
          groundPitchRate: 0.14, steerRate: 0.5 },
  gear: {
    // body frame: x forward, y right, z down, origin at the center of gravity. ESTIMATED from the 51.1 ft length.
    wheels: [[5.2, 0, 1.9], [-0.9, -1.7, 1.9], [-0.9, 1.7, 1.9]],
    belly: [[4.2, 0, 1.1], [-3.5, 0, 1.1]],
    tips: [[-0.8, -8.1, 0.3], [-0.8, 8.1, 0.3]],
    cgHeightM: 1.9,
  },
  limits: { hardLandingMps: 2.5, crashSinkMps: 4.5, tailStrikeRad: 11 * Math.PI / 180 }, // ESTIMATED
  brakeMu: 0.42, rollMu: 0.025,
};
void LB; void FT;
