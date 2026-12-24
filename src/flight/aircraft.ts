import type { V3 } from './math';
import type { ModelSpec } from '../globe/aircraftModel';
import type { LightSpec } from '../globe/aircraftFx';

// pos: flap and slat positions on the 3D model, as fractions of their full travel (A320 only).
export interface FlapSetting { label: string; dCl0: number; dClMax: number; dCd: number; pos?: [number, number] }

// Propeller engine. powerW: rated shaft power (all engines). sigmaCrit: air density ratio at the engine's critical altitude
// (1 = no supercharger). diaM: propeller diameter. eff: propeller efficiency in flight.
export interface PropConfig { powerW: number; sigmaCrit: number; diaM: number; eff: number }

// Placeholder outline of an aircraft, in meters, body frame (x forward, y right, z down). ESTIMATED from the published length
// and wingspan; not a model of the real aircraft's shape.
export interface Shape {
  len: number; r: number;              // fuselage length and radius
  span: number; chord: number; sweepDeg: number; wingX: number; wingZ: number; // wing: span, mean chord, sweep, position
  engines: 'tail' | 'wing' | 'nose';   // jets beside the rear fuselage, jets under the wings, or a propeller in the nose
  tTail: boolean; finH: number;        // T-tail or a low tailplane; fin height
  accent: string;                      // second color (nose, tail)
  body?: string;                       // default main color (the player can change it)
}

export interface AircraftConfig {
  id: string; name: string; short: string;
  // Hangar card: role line and a few figures, all from the VERIFIED sources cited above each aircraft.
  card: { role: string; stats: [string, string][] };
  prop?: PropConfig;   // propeller aircraft; without it the jet thrust fields below are used
  vappKt: number;      // approach speed used for the 'Spawn on final' start (ESTIMATED unless cited)
  cylinders?: number;  // piston engine cylinders, for the engine sound
  autopilot: boolean;  // heading, altitude and speed hold (the brief asks for it on the two jets)
  autoland?: boolean;  // the approach mode also lands and brakes (otherwise it hands over at 200 ft)
  // eye: pilot's eye in body coordinates (m). chase: chase camera offset (m). Both ESTIMATED from the aircraft's size.
  // windowDeg: from the cockpit eye, the window spans these elevations in the aircraft's frame (glareshield to roof), ESTIMATED
  // from the cockpit view. Rain and snow show only there.
  view: { eye: V3; chase: V3; windowDeg: [number, number] };
  shape: Shape;
  model?: ModelSpec;    // real 3D model (otherwise the placeholder built from shape)
  lights?: LightSpec;   // exterior lights, body frame (from the 3D model's light positions)
  massKg: number; wingAreaM2: number; wingspanM: number; wingZ: number; // wingZ: wing below the center of gravity (m, body z), for ground effect
  cl0: number; clAlpha: number; clMax: number; cd0: number; oswald: number; cyBeta: number;
  thrustN: number; thrustLapseExp: number; thrustMach1: number; thrustMach2: number; idleFrac: number; spoolTau: number;
  flaps: FlapSetting[]; gearCd: number; machCrit: number; waveCoef: number;
  vmoKt: number; mmo: number; nMax: number; nMin: number;
  ctrl: { alphaRange: number; kAlpha: number; pitchRate: number; rollRate: number; yawRate: number; qRef: number;
          groundPitchRate: number; steerRate: number };
  // wheels: [nose or tail wheel, left main, right main] contact points. restPitchRad: pitch at rest on the ground (> 0 nose up).
  // fixed: the gear does not retract.
  gear: { wheels: V3[]; belly: V3[]; tips: V3[]; cgHeightM: number; restPitchRad?: number; fixed?: boolean };
  limits: { hardLandingMps: number; crashSinkMps: number; tailStrikeRad: number };
  brakeMu: number; rollMu: number;
}

const LB = 0.45359237, FT2 = 0.09290304, FT = 0.3048;


const HP = 745.7;

// Airbus A320neo, the airliner of the brief (and the real flight in Fly Alongside).
// VERIFIED:
//   Airbus "Aircraft Characteristics - Airport and Maintenance Planning" A320, rev May 2023 (AC),
//   https://www.airbus.com/sites/default/files/2023-05/Airbus-techdata-AC-A320_0523.pdf : span with sharklets 35.80 m (2-2-0),
//   length 37.57 m (2-2-0), final approach speed 131.5 kt at 67,400 kg (3-5-0), pilot eye 2.41 m behind the nose, 4.56 m above
//   the ground, 0.53 m off the centerline (4-4-0, "approximate").
//   EASA type certificate data sheet EASA.A.064 issue 63, https://www.easa.europa.eu/en/downloads/16507/en : MTOW 79,000 kg,
//   MLW up to 68,400 kg, MZFW 65,300 kg, VMO 350 kt / MMO 0.82, max operating altitude 39,100 ft (39,800 or 41,000 with mods),
//   flap settings CONF 1+F, 2, 3, FULL.
//   CFM LEAP-1A26 takeoff thrust 120.6 kN, EASA.E.110 issue 14, https://www.easa.europa.eu/en/downloads/20086/en
// 3D model and cockpit: FlightGear A320-family (legoboyvdlp/A320-family, GPL-2.0, commit 26555dec), A320neo CFM, repainted
//   in the made-up Cielo MX livery (scripts/a320-livery.py). Model frame: x aft, z up, meters, origin mid-fuselage. Measured
//   on the model: main wheels 1.37 m forward of the origin, 3.87 m either side, bottoms 3.56 m below; nose wheel 13.55 m
//   forward, 3.51 m below; wingtip (sharklet foot) 17.9 m out, 3.0 m aft, 1.04 m up; belly 1.4 m below at 11 m forward
//   and 1.46 m below at 5 m aft. Pilot eye from A320-200-CFM-set.xml (Captain View): 16.193 m forward, 0.45 m left, 1.403 m up.
//   Flap and slat angles per setting, and surface travel (ailerons 25, elevator 30 up / 15 down, rudder 25 degrees), from
//   its flight controls, Systems/a320-fcs.xml (FULL: flaps 35 degrees on CFM engines, 40 on IAE).
// ESTIMATED: wing area 122.6 m2 (the commonly quoted figure; not in the Airbus or EASA documents read), weight 66,000 kg,
//   aero coefficients (clean and FULL CLmax chosen so the stall in FULL at 67,400 kg is about 107 kt = 131.5 / 1.23),
//   thrust lapse, control rates; the center of gravity, placed 1.6 m ahead of the main wheels.
// Model frame to body frame: body = (-2.97 - x, y, -0.36 - z) m.
export const A320: AircraftConfig = {
  id: 'a320', name: 'Airbus A320neo', short: 'A320neo', autopilot: true, autoland: true, vappKt: 135,
  card: { role: 'Twin-jet airliner', stats: [['Max Mach', '0.82'], ['Max altitude', '39,100 ft'], ['Wingspan', '35.8 m']] },
  view: { eye: [13.22, -0.45, -1.76], chase: [-70, 0, -16], windowDeg: [-12, 18] },
  model: { url: 'models/a320neo.glb', cg: [-2.97, -0.36], interior: true, hideInside: ['Windsheild'], paint: { names: /Fuse-Main|Fuse-Placards|Static-Elements|^DefaultWhite$|^engine-LEAP_/, rough: 0.3, metal: 0 } }, // the outer windshield is opaque
  // From A320-common.xml light offsets (that file's own 0.831 m up included): wingtips, tail cone, beacons on top and under
  // the fuselage, landing lights under the wing roots, taxi light on the nose gear.
  lights: { nav: [[-4.86, -16.65, -1.51], [-4.86, 16.65, -1.51], [-21.77, 0, -1.86]], strobes: [[-5.01, -16.73, -1.51], [-5.01, 16.73, -1.51], [-21.77, 0, -1.86]],
    beacons: [[0.62, 0, -3.14], [1.0, 0, 1.31]], landing: [[-0.89, -2.22, 0.5], [-0.89, 2.22, 0.5], [10.54, 0, 1.12]] },
  shape: { len: 37.57, r: 1.98, span: 35.8, chord: 3.6, sweepDeg: 25, wingX: -1.5, wingZ: 1.0, engines: 'wing', tTail: false, finH: 5.5, accent: '#6c2d91', body: '#f4f4f6' },
  massKg: 66000, wingAreaM2: 122.6, wingspanM: 35.8, wingZ: 1.9,
  cl0: 0.25, clAlpha: 5.5, clMax: 1.45, cd0: 0.019, oswald: 0.8, cyBeta: 0.8,
  thrustN: 2 * 120600, thrustLapseExp: 0.75, thrustMach1: 1.0, thrustMach2: 0.45, idleFrac: 0.05, spoolTau: 2.5,
  flaps: [
    { label: '0', dCl0: 0, dClMax: 0, dCd: 0 },
    { label: '1+F', dCl0: 0.3, dClMax: 0.6, dCd: 0.01, pos: [10 / 40, 18 / 27] },
    { label: '2', dCl0: 0.5, dClMax: 1.0, dCd: 0.025, pos: [15 / 40, 22 / 27] },
    { label: '3', dCl0: 0.65, dClMax: 1.2, dCd: 0.04, pos: [20 / 40, 22 / 27] },
    { label: 'FULL', dCl0: 0.85, dClMax: 1.45, dCd: 0.07, pos: [35 / 40, 1] },
  ],
  gearCd: 0.012, machCrit: 0.76, waveCoef: 40,
  vmoKt: 350, mmo: 0.82,
  nMax: 2.5, nMin: -1.0,
  ctrl: { alphaRange: 0.14, kAlpha: 2.2, pitchRate: 0.2, rollRate: 0.4, yawRate: 0.15, qRef: 0.5 * 1.225 * 75 * 75, groundPitchRate: 0.06, steerRate: 0.3 },
  gear: { wheels: [[10.58, 0, 3.15], [-1.6, -3.87, 3.2], [-1.6, 3.87, 3.2]], belly: [[8, 0, 1.04], [-8, 0, 1.1]], tips: [[-6, -17.9, -1.4], [-6, 17.9, -1.4]], cgHeightM: 3.2 },
  limits: { hardLandingMps: 3.0, crashSinkMps: 4.6, tailStrikeRad: 11 * Math.PI / 180 },
  brakeMu: 0.4, rollMu: 0.02,
};

// Cessna 172P Skyhawk (1981-1986), the classic four-seat trainer. 3D model and cockpit: FlightGear c172p (GPL-2.0, see CREDITS.md).
// VERIFIED: max weight 2,400 lb (normal category), Lycoming O-320-D2J 160 hp at 2,700 rpm, propeller 75 in, flaps 0-30 degrees
//   (FAA TCDS 3A12 rev. 84, https://dyzz9obi78pm5.cloudfront.net/app/image/id/615b6a6626e5f007327b23d1/n/3a12-rev-84.pdf);
//   wing area 174 ft2, Vne 152 KCAS, Vfe 10 deg 108 KCAS and 10-30 deg 84 KCAS, load factor +3.8/-1.52 g, power-off stall at
//   2,400 lb 51-52 KCAS flaps up, 48-49 flaps 10, 46 flaps 30, sea-level climb 700 ft/min, top speed 123 kt at sea level (with
//   wheel fairings), service ceiling 13,000 ft, takeoff ground roll 890 ft, normal approach 60-70 KIAS with flaps 30
//   (Cessna 1986 Model 172P POH, https://www.highspeedaviationservices.com/wp-content/uploads/2025/09/POH-1986-172P.pdf);
//   span 36 ft (1981 POH, https://www.lsvr.de/de/wp-content/uploads/2019/10/POH-Cessna-172-P-D-EKRM.pdf).
//   Center of gravity, eye and wheel contact points from FlightGear's JSBSim file (c172p.xml: CG 39.06/0/25 in, gear contacts,
//   visual reference point 34/0/35.75 in), which match the 3D model's wheels to 1 cm.
// ESTIMATED: drag, lift slope and propeller efficiency. The model has one constant efficiency; a fixed-pitch propeller turns
//   slower in the climb, so the efficiency (0.59) and drag (0.025 with the gear) are the one pair that gives both the POH top
//   speed and climb rate. Also estimated: flap lift and drag, control rates,
//   tail strike angle (13 degrees, from the model's tail cone). Stall lift per flap setting comes from the POH stall speeds (KCAS).
// Model frame to body frame: body = (0.129 - x, y, -0.273 - z) m (center of gravity in the model frame: x 0.129, z -0.273).
const C172_REST = Math.atan2(1.151 - 1.024, 1.179 + 0.463); // nose wheel contact is 12.7 cm lower than the mains: about 4.4 degrees nose up
export const C172: AircraftConfig = {
  id: 'c172', name: 'Cessna 172P Skyhawk', short: 'C172P', autopilot: true, vappKt: 65, cylinders: 4,
  card: { role: 'Four-seat trainer', stats: [['Top speed', '123 kt'], ['Climb', '700 ft/min'], ['Ceiling', '13,000 ft']] },
  prop: { powerW: 160 * HP, sigmaCrit: 1, diaM: 75 * 0.0254, eff: 0.59 },
  view: { eye: [-0.231, -0.21, -0.546], chase: [-13, 0, -3.2], windowDeg: [-8, 16] },
  shape: { len: 8.2, r: 0.6, span: 11.0, chord: 1.5, sweepDeg: 0, wingX: -0.5, wingZ: -0.75, engines: 'nose', tTail: false, finH: 1.5, accent: '#1d3f8a' },
  model: { url: 'models/c172p.glb', cg: [0.129, -0.273], interior: true, hideInside: ['Propeller.Fast'], paint: { names: /^exterior-parts|^external_mat/, rough: 0.3, metal: 0 } },
  // From c172p.xml light offsets and the beacon, landing and taxi light objects in c172-common.ac, turned by the model's
  // 3 degree pitch offset: wingtips, tail, beacon on the fin top, landing and taxi lights in the left wing's leading edge.
  lights: { nav: [[0.05, -5.66, -0.81], [0.05, 5.66, -0.81], [-5.92, 0, -1.56]], strobes: [[0.01, -5.66, -0.81], [0.01, 5.66, -0.81]],
    beacons: [[-5.31, 0, -1.61]], landing: [[0.43, -2.96, -0.77], [0.38, -2.78, -0.76]] },
  massKg: 2400 * LB, wingAreaM2: 174 * FT2, wingspanM: 36 * FT, wingZ: -0.72, // high wing, 0.72 m above the center of gravity
  cl0: 0.3, clAlpha: 4.6, clMax: 1.57, cd0: 0.017, oswald: 0.72, cyBeta: 0.6,
  thrustN: 0, thrustLapseExp: 0, thrustMach1: 0, thrustMach2: 0, idleFrac: 0.06, spoolTau: 0.3,
  flaps: [{ label: '0', dCl0: 0, dClMax: 0, dCd: 0 }, { label: '10', dCl0: 0.2, dClMax: 0.2, dCd: 0.008 },
    { label: '20', dCl0: 0.38, dClMax: 0.28, dCd: 0.025 }, { label: '30', dCl0: 0.5, dClMax: 0.36, dCd: 0.05 }],
  gearCd: 0.008, machCrit: 0.7, waveCoef: 0,
  vmoKt: 152, mmo: 0.4,
  nMax: 3.8, nMin: -1.52,
  ctrl: { alphaRange: 0.22, kAlpha: 3.5, pitchRate: 0.5, rollRate: 0.8, yawRate: 0.4, qRef: 0.5 * 1.225 * 50 * 50, groundPitchRate: 0.25, steerRate: 0.6 },
  gear: { wheels: [[1.179, 0, 1.151], [-0.463, -1.092, 1.024], [-0.463, 1.092, 1.024]],
    belly: [[1.0, 0, 0.85], [-3.0, 0, 0.5]], tips: [[0.01, -5.5, -0.81], [0.01, 5.5, -0.81]],
    cgHeightM: 1.024 * Math.cos(C172_REST) + 0.463 * Math.sin(C172_REST), restPitchRad: C172_REST, fixed: true },
  limits: { hardLandingMps: 2.5, crashSinkMps: 4.0, tailStrikeRad: 13 * Math.PI / 180 },
  brakeMu: 0.4, rollMu: 0.02,
};


// North American P-51D Mustang.
// VERIFIED: max speed 442 mph at 26,000 ft (Wright Field test of P-51D-15 44-15342, 1945,
//   http://www.wwiiaircraftperformance.org/mustang/p51d-15342.html); takeoff weight 9,611 lb, sea-level climb 3,410 ft/min,
//   stall 95.4 mph at 9,071 lb (NAA report NA-46-130, http://www.wwiiaircraftperformance.org/mustang/p-51d-na-46-130.html);
//   span 37 ft, wing area 235 ft2, length 32 ft 3 in (https://warbirdsresourcegroup.org/URG/p51mustang_specifications.html);
//   takeoff power 1,490 hp, propeller 11 ft 2 in (https://mustangsmustangs.com/p-51/variants/p51k).
// ESTIMATED: weight 9,700 lb; full throttle = 1,490 hp held to about 25,000 ft (two-stage supercharger, simplified; war
//   emergency power not modeled); the source's stall speed is taken as gear and flaps down (FULL CLmax 1.66); dive and Mach
//   limits; flap detents; control rates.
// 3D model, gear and eye: FlightGear p51d (zaretto/p51d, GPL-2.0, commit bf94556c). Its model frame is the JSBSim structural
//   frame (p51d-jsbsim.xml: VRP at 0,0,0, inches, x aft, z up); the model's wheels sit within 6 cm of JSBSim's contact points.
//   Empty-weight CG (98, 0, -9) in; main wheels (75.25, +-72, -85); tail wheel (270.2, 0, -37.5); wing tips (103, +-217.5,
//   -11.5); pilot view (Sim/views.xml) 3.29 m aft, 0.675 m up. Belly points measured on the model (cowl, oil radiator scoop).
const IN = 0.0254, P51_CG: [number, number] = [98 * IN, -9 * IN];
const p51Body = (x: number, y: number, z: number): [number, number, number] => [P51_CG[0] - x * IN, y * IN, P51_CG[1] - z * IN];
const P51_MAIN = p51Body(75.25, 72, -85), P51_TAIL = p51Body(270.2, 0, -37.5);
const P51_REST = Math.atan2(P51_MAIN[2] - P51_TAIL[2], P51_MAIN[0] - P51_TAIL[0]); // three-point attitude, about 13.7 degrees
export const P51: AircraftConfig = {
  id: 'p51', name: 'North American P-51D Mustang', short: 'P-51D', autopilot: false, vappKt: 105, cylinders: 12,
  card: { role: 'WWII fighter', stats: [['Top speed', '384 kt'], ['Climb', '3,410 ft/min'], ['Power', '1,490 hp']] },
  prop: { powerW: 1490 * HP, sigmaCrit: 0.448, diaM: (11 + 2 / 12) * FT, eff: 0.8 },
  view: { eye: [P51_CG[0] - 3.28972, 0, P51_CG[1] - 0.675], chase: [-20, 0, -5], windowDeg: [-8, 90] },
  model: { url: 'models/p51d.glb', cg: P51_CG, interior: true, hideInside: ['PropellerDisk'], paint: { names: /fus-texture|wing-texture/, rough: 0.34, metal: 0.55 } },
  // From P-51D-25-NA.xml light offsets: wingtips, tail, landing light in the left wheel well. No strobes or beacon (1940s).
  lights: { nav: [[-0.03, -5.67, -0.02], [-0.04, 5.67, -0.04], [-6.54, 0, -0.43]], landing: [[0.09, -0.88, 0.57]] },
  shape: { len: 9.83, r: 0.65, span: 11.28, chord: 2.0, sweepDeg: 0, wingX: 0.6, wingZ: 0.45, engines: 'nose', tTail: false, finH: 1.6, accent: '#c62828', body: '#c3c9cf' },
  massKg: 9700 * LB, wingAreaM2: 235 * FT2, wingspanM: 37 * FT, wingZ: 0.45,
  cl0: 0.15, clAlpha: 4.9, clMax: 1.5, cd0: 0.0165, oswald: 0.8, cyBeta: 0.6,
  thrustN: 0, thrustLapseExp: 0, thrustMach1: 0, thrustMach2: 0, idleFrac: 0.05, spoolTau: 0.5,
  flaps: [{ label: '0', dCl0: 0, dClMax: 0, dCd: 0 }, { label: '25', dCl0: 0.25, dClMax: 0.1, dCd: 0.015 }, { label: '50', dCl0: 0.45, dClMax: 0.16, dCd: 0.05 }],
  gearCd: 0.02, machCrit: 0.7, waveCoef: 60,
  vmoKt: 439, mmo: 0.75,
  nMax: 6, nMin: -3,
  ctrl: { alphaRange: 0.2, kAlpha: 3.5, pitchRate: 0.6, rollRate: 1.5, yawRate: 0.5, qRef: 0.5 * 1.225 * 55 * 55, groundPitchRate: 0.22, steerRate: 0.6 },
  gear: { wheels: [P51_TAIL, [P51_MAIN[0], -P51_MAIN[1], P51_MAIN[2]], P51_MAIN],
    belly: [[1.5, 0, 0.68], [-1.67, 0, 0.91], [-4.2, 0, 0.3]], tips: [p51Body(103, -217.5, -11.5), p51Body(103, 217.5, -11.5)],
    cgHeightM: P51_MAIN[2] * Math.cos(P51_REST) - P51_MAIN[0] * Math.sin(P51_REST), restPitchRad: P51_REST },
  limits: { hardLandingMps: 3.0, crashSinkMps: 5.0, tailStrikeRad: P51_REST },
  brakeMu: 0.35, rollMu: 0.03,
};

export const AIRCRAFT: AircraftConfig[] = [C172, A320, P51];

// Level-flight 1 g stall speed as indicated airspeed (kt): lift at the highest lift coefficient of this flap setting equals weight
// (sea-level density, so it is the same at every altitude in IAS). ESTIMATED: it uses the estimated clMax values above.
export const stallIasKt = (cfg: AircraftConfig, massKg: number, flapIdx: number) =>
  Math.sqrt(2 * massKg * 9.80665 / (1.225 * cfg.wingAreaM2 * (cfg.clMax + cfg.flaps[flapIdx].dClMax))) * 1.94384;
