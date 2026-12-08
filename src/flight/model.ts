import { clamp, add, sub, norm, qRotate, qRotateInv, qIntegrate, qFromEuler, eulerFromQ, type V3, type Q } from './math';
import { isa, RHO0 } from './atmosphere';
import type { AircraftConfig, PropConfig } from './aircraft';

const G = 9.80665, RE = 6378137, ALPHA_NEG = -0.25;
// Piston engine speed from power 0..1: about 700 rpm at idle to 2,700 at full power (ESTIMATED range, for sound and the tachometer).
export const pistonRpm = (power: number) => 700 + 2000 * power;

export interface ControlInput { elev: number; ail: number; rud: number; throttle: number; brake: number } // elev +1 = pull (nose up)
export interface Env { groundH: number; wind: V3; dT: number; qnhHpa?: number } // groundH = terrain height under the aircraft (ellipsoid m), NaN if unknown; qnhHpa = sea-level pressure

export interface AeroIn { rho: number; a: number; sigma: number; V: number; alpha: number; beta: number; flapIdx: number; gearDown: boolean; thrustFrac: number;
  ge?: number } // ground effect: induced drag factor, 1 = out of ground effect (see groundEffect)

// Ground effect: induced drag in ground effect divided by induced drag out of it, for a wing at height h above the ground
// with span b. Wieselsberger's relation, 1 - (1 - 1.32 x) / (1.05 + 7.4 x) with x = h/b. It matches the FAA figures within
// 1.5 points (induced drag 47.6% lower at 1/10 span, 23.5% at 1/4 span, 1.4% at one span; Pilot's Handbook of Aeronautical
// Knowledge, as quoted in https://www.aopa.org/news-and-media/all-news/2016/february/29/training-tip). Simplified: the small
// lift increase in ground effect is not modeled.
export function groundEffect(hM: number, spanM: number): number {
  const x = Math.max(0.03, hM / spanM);
  return clamp(1 - (1 - 1.32 * x) / (1.05 + 7.4 * x), 0, 1);
}
// Propeller thrust. In flight: thrust = efficiency x shaft power / airspeed. At low speed that formula grows without limit, so it
// is capped by the static thrust from actuator-disk momentum theory, T0 = FM (2 rho A P^2)^(1/3) with figure of merit FM = 0.75
// (estimated; typical for propellers). A supercharged engine keeps its rated power up to its critical altitude (sigmaCrit),
// above that power falls with air density. Simplified: no torque, P-factor or slipstream effects.
export function propThrust(p: PropConfig, thr: number, rho: number, sigma: number, V: number): number {
  const P = p.powerW * thr * Math.min(1, sigma / p.sigmaCrit);
  const A = Math.PI * p.diaM * p.diaM / 4;
  const T0 = 0.75 * Math.cbrt(2 * rho * A * P * P);
  return Math.min(T0, p.eff * P / Math.max(V, 1));
}
export interface AeroOut { L: number; D: number; Fy: number; T: number; CL: number; CD: number; aStall: number; clMax: number; cl0: number; mach: number }

// Pure aerodynamics and thrust. Also used by the self-checks.
export function aero(cfg: AircraftConfig, i: AeroIn): AeroOut {
  const fl = cfg.flaps[i.flapIdx];
  const cl0 = cfg.cl0 + fl.dCl0, clMax = cfg.clMax + fl.dClMax;
  const aStall = (clMax - cl0) / cfg.clAlpha;
  let CL: number;
  if (i.alpha > aStall) CL = clMax * (1 - 0.35 * clamp((i.alpha - aStall) / 0.15, 0, 1));
  else if (i.alpha < ALPHA_NEG) CL = cl0 + cfg.clAlpha * ALPHA_NEG;
  else CL = cl0 + cfg.clAlpha * i.alpha;
  const mach = i.V / i.a;
  const AR = cfg.wingspanM ** 2 / cfg.wingAreaM2;
  const wave = cfg.waveCoef * Math.max(0, mach - cfg.machCrit) ** 3;
  const CD = cfg.cd0 + (i.ge ?? 1) * CL * CL / (Math.PI * cfg.oswald * AR) + fl.dCd + (i.gearDown ? cfg.gearCd : 0) + wave;
  const qS = 0.5 * i.rho * i.V * i.V * cfg.wingAreaM2;
  const thr = cfg.idleFrac + (1 - cfg.idleFrac) * i.thrustFrac;
  const T = cfg.prop ? propThrust(cfg.prop, thr, i.rho, i.sigma, i.V)
    : cfg.thrustN * thr * Math.pow(i.sigma, cfg.thrustLapseExp) * Math.max(0.2, 1 - cfg.thrustMach1 * mach + cfg.thrustMach2 * mach * mach);
  return { L: qS * CL, D: qS * CD, Fy: -qS * cfg.cyBeta * i.beta, T, CL, CD, aStall, clMax, cl0, mach };
}

export interface Pose { lat: number; lon: number; h: number; psi: number; mslOffset: number;
  onGround: boolean; tasMps?: number; gammaRad?: number; gearDown?: boolean; flapIdx?: number; throttle?: number }

// A tail-dragger's first wheel is behind the center of gravity (gear.wheels[0] is the nose or tail wheel).
const tailWheel = (g: AircraftConfig['gear']) => g.wheels[0][0] < 0;

export class FlightModel {
  lat = 0; lon = 0; h = 0; mslOffset = 0; // lat, lon in radians. h = ellipsoid height (m). MSL = h + mslOffset.
  vel: V3 = [0, 0, 0]; q: Q = [1, 0, 0, 0]; rates: V3 = [0, 0, 0]; // rates p, q, r (rad/s, body, relative to NED)
  throttle = 0; thrustFrac = 0; flapIdx = 0; gearDown = true; autoTrim = true; alphaTrim = 0;
  onGround = true; crashed: string | null = null; hardLanding = false; tailStrike = false; time = 0;
  out = { windN: 0, windE: 0, ias: 0, tas: 0, mach: 0, alpha: 0, beta: 0, nz: 1, aglM: 0, stall: false, overspeed: false, vsMps: 0, groundSpeed: 0, aStall: 0, ny: 0 }; // ny = sideways load factor (g, + right)

  constructor(public cfg: AircraftConfig) {}

  place(p: Pose) {
    const c = this.cfg;
    this.lat = p.lat; this.lon = p.lon; this.h = p.h; this.mslOffset = p.mslOffset;
    this.crashed = null; this.hardLanding = false; this.tailStrike = false; this.time = 0;
    this.gearDown = !!c.gear.fixed || (p.gearDown ?? true); this.flapIdx = p.flapIdx ?? 0; this.onGround = p.onGround;
    this.throttle = this.thrustFrac = p.throttle ?? 0; this.rates = [0, 0, 0];
    if (p.onGround) { this.vel = [0, 0, 0]; this.q = qFromEuler(p.psi, c.gear.restPitchRad ?? 0, 0); this.alphaTrim = 0.05; return; }
    const V = p.tasMps ?? 70, g = p.gammaRad ?? 0;
    const air = isa(p.h + p.mslOffset);
    const fl = c.flaps[this.flapIdx];
    const clReq = c.massKg * G / (0.5 * air.rho * V * V * c.wingAreaM2);
    const alpha = (clReq - c.cl0 - fl.dCl0) / c.clAlpha; // level-flight trim angle of attack at this speed
    this.alphaTrim = alpha;
    if (p.throttle === undefined) { // throttle that holds this flight path: thrust = drag + weight * sin(gamma)
      const a0 = aero(c, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha, beta: 0, flapIdx: this.flapIdx, gearDown: this.gearDown, thrustFrac: 0 });
      const a1 = aero(c, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha, beta: 0, flapIdx: this.flapIdx, gearDown: this.gearDown, thrustFrac: 1 });
      this.throttle = this.thrustFrac = clamp((a0.D + c.massKg * G * Math.sin(g) - a0.T) / (a1.T - a0.T), 0, 1);
    }
    this.vel = [V * Math.cos(g) * Math.cos(p.psi), V * Math.cos(g) * Math.sin(p.psi), -V * Math.sin(g)];
    this.q = qFromEuler(p.psi, g + alpha, 0);
  }

  // Like the real weight-on-wheels switch: the gear cannot retract on the ground.
  toggleGear() { if (this.cfg.gear.fixed || this.gearDown && this.onGround) return; this.gearDown = !this.gearDown; }
  setFlaps(i: number) { this.flapIdx = clamp(i, 0, this.cfg.flaps.length - 1); }

  private crash(why: string) { if (!this.crashed) this.crashed = why; }

  step(dt: number, c: ControlInput, env: Env) {
    if (this.crashed) return;
    const cfg = this.cfg, m = cfg.massKg, S = cfg.wingAreaM2, k = cfg.ctrl;
    this.time += dt;
    const air = isa(this.h + this.mslOffset, env.dT, env.qnhHpa);
    const eul = eulerFromQ(this.q);
    const vb = qRotateInv(this.q, sub(this.vel, env.wind));
    const V = norm(vb);
    const alpha = V > 3 ? Math.atan2(vb[2], vb[0]) : 0;
    const beta = V > 3 ? Math.asin(clamp(vb[1] / V, -1, 1)) : 0;
    const qbar = 0.5 * air.rho * V * V;
    const eff = clamp(qbar / k.qRef, 0, 1.25);

    this.throttle = clamp(c.throttle, 0, 1);
    this.thrustFrac += (this.throttle - this.thrustFrac) * (1 - Math.exp(-dt / cfg.spoolTau));
    const ge = Number.isFinite(env.groundH) ? groundEffect(this.h - env.groundH - cfg.wingZ, cfg.wingspanM) : 1;
    const A = aero(cfg, { rho: air.rho, a: air.a, sigma: air.sigma, V, alpha, beta, flapIdx: this.flapIdx, gearDown: this.gearDown, thrustFrac: this.thrustFrac, ge });

    // Forces in the body frame.
    const uw = Math.hypot(vb[0], vb[2]) || 1;
    const Fb: V3 = [A.T + A.L * vb[2] / uw, A.Fy, -A.L * vb[0] / uw];
    if (V > 0.1) { Fb[0] -= A.D * vb[0] / V; Fb[1] -= A.D * vb[1] / V; Fb[2] -= A.D * vb[2] / V; }
    const fb: V3 = [Fb[0] / m, Fb[1] / m, Fb[2] / m];
    const acc = add(qRotate(this.q, fb), [0, 0, G]);
    this.vel = add(this.vel, [acc[0] * dt, acc[1] * dt, acc[2] * dt]);

    // Attitude control. Airborne: the stick sets an angle of attack target (like a trimmed airplane).
    let pCmd: number, qCmd: number, rCmd: number;
    const stallDepth = clamp((alpha - A.aStall) / 0.05, 0, 1);
    if (!this.onGround) {
      // Bank assist: in a bank, ask for the extra lift (1/cos) that holds altitude, as a pilot would with back pressure.
      let assist = 0;
      if (this.autoTrim) {
        const clTrim = A.cl0 + cfg.clAlpha * this.alphaTrim;
        assist = clamp(clTrim * (1 / Math.max(Math.cos(eul.phi), 0.5) - 1) / cfg.clAlpha, 0, 0.1);
      }
      // Auto-trim: with the stick centered, the trim slowly follows the current angle of attack (minus the assist).
      if (this.autoTrim && Math.abs(c.elev) < 0.03) this.alphaTrim += (alpha - assist - this.alphaTrim) * (1 - Math.exp(-dt / 6));
      let aT = this.alphaTrim + assist + c.elev * k.alphaRange;
      if (qbar > 200) { // load-factor protection
        aT = clamp(aT, (cfg.nMin * m * G / (qbar * S) - A.cl0) / cfg.clAlpha, (cfg.nMax * m * G / (qbar * S) - A.cl0) / cfg.clAlpha);
      }
      aT = Math.min(aT, A.aStall + 0.12);
      // Feed-forward: in a bank the flight path curves, so the nose must keep pitching at about (g tan(phi) / V) * sin(phi).
      const qFF = V > 30 ? G * Math.tan(clamp(eul.phi, -1.2, 1.2)) * Math.sin(eul.phi) / V : 0;
      qCmd = clamp(k.kAlpha * (aT - alpha), -k.pitchRate, k.pitchRate) * clamp(eff, 0.25, 1.2) + qFF - stallDepth * 0.5;
      const ra = clamp(eff, 0.2, 1.3);
      pCmd = c.ail * k.rollRate * ra - 0.5 * beta - 0.05 * eul.phi + stallDepth * 0.3 * (beta >= 0 ? 1 : -1);
      rCmd = c.rud * k.yawRate * ra + 2.0 * beta * clamp(eff, 0.3, 1.3);
    } else {
      const hs = Math.hypot(this.vel[0], this.vel[1]);
      // With little airflow the aircraft settles onto its wheels: nose wheel down (tricycle) or tail wheel down (tail-dragger, rest pitch > 0).
      const rest = cfg.gear.restPitchRad ?? 0, dRest = eul.theta - rest;
      qCmd = c.elev * k.groundPitchRate * clamp(eff, 0, 1.2) - (Math.abs(dRest) > 0.001 ? 0.06 * Math.sign(dRest) * (1 - clamp(eff, 0, 1)) : 0);
      pCmd = 0;
      rCmd = c.rud * k.steerRate * clamp(1 - hs / 60, 0.15, 1) * (hs > 0.3 ? 1 : 0);
    }
    const [p0, q0, r0] = this.rates;
    this.rates = [p0 + (pCmd - p0) * (1 - Math.exp(-dt / 0.25)), q0 + (qCmd - q0) * (1 - Math.exp(-dt / 0.3)), r0 + (rCmd - r0) * (1 - Math.exp(-dt / 0.5))];
    this.q = qIntegrate(this.q, this.rates, dt);

    // Position. Flat-earth step in the local frame, with latitude and longitude kept in radians.
    const rr = RE + this.h;
    this.lat += this.vel[0] * dt / rr;
    this.lon += this.vel[1] * dt / (rr * Math.cos(this.lat));
    this.h -= this.vel[2] * dt;

    // Ground and crash contact. Simplified: the ground is a flat plane at the terrain height under the center of gravity.
    if (Number.isFinite(env.groundH)) this.contact(dt, c, env.groundH, A.L);
    else this.onGround = false;

    // Outputs for the HUD.
    const o = this.out;
    o.windN = env.wind[0]; o.windE = env.wind[1];
    o.tas = V; o.ias = Math.sqrt(2 * qbar / RHO0); o.mach = V / air.a; o.alpha = alpha; o.beta = beta;
    // On the ground the wheels carry the rest of the weight (simplified: 1 g).
    o.nz = this.onGround ? 1 : -fb[2] / G; o.ny = fb[1] / G; o.aglM = Number.isFinite(env.groundH) ? this.h - env.groundH : NaN;
    o.stall = alpha > 0.9 * A.aStall && !this.onGround; o.aStall = A.aStall;
    o.overspeed = o.ias * 1.94384 > cfg.vmoKt || o.mach > cfg.mmo;
    o.vsMps = -this.vel[2]; o.groundSpeed = Math.hypot(this.vel[0], this.vel[1]);
  }

  private contact(dt: number, c: ControlInput, groundH: number, lift: number) {
    const cfg = this.cfg, g = cfg.gear, lim = cfg.limits;
    const clr = (pt: V3) => this.h - qRotate(this.q, pt)[2] - groundH;
    const pts = this.gearDown ? g.wheels : g.belly;
    const clrs = pts.map(clr);
    const tipClr = Math.min(...g.tips.map(clr));
    const minC = Math.min(...clrs, tipClr);
    const e = eulerFromQ(this.q);
    if (minC > 0.05) { this.onGround = false; return; } // 5 cm of hysteresis keeps the ground/air mode from flickering

    const sink = Math.max(0, this.vel[2]);
    const hs = Math.hypot(this.vel[0], this.vel[1]);
    if (tipClr <= 0) this.crash('Wing hit the ground');
    else if (!this.gearDown) this.crash('Gear up landing');
    else if (!this.onGround) { // first touch
      if (sink > lim.crashSinkMps) this.crash('Landing too hard');
      else if (Math.abs(e.phi) > 0.35) this.crash('Touched down banked');
      else if (e.theta < -0.09 && hs > 30) this.crash(tailWheel(g) ? 'Propeller hit the ground' : 'Nose gear first');
      else if (sink > lim.hardLandingMps) this.hardLanding = true;
    }
    if (this.crashed) return;

    if (minC < 0) this.h -= minC; // push back above the ground
    if (this.vel[2] > 0) this.vel[2] = 0;
    if (!this.onGround) this.alphaTrim = this.out.alpha;
    this.onGround = true;

    // Pitch and roll limits while on the main wheels.
    let { psi, theta, phi } = e, changed = false;
    if (Math.min(clrs[1], clrs[2]) <= 0.05) {
      if (theta < 0) { theta = 0; this.rates[1] = Math.max(0, this.rates[1]); changed = true; }
      if (theta > lim.tailStrikeRad) { theta = lim.tailStrikeRad; this.rates[1] = Math.min(0, this.rates[1]); this.tailStrike = !tailWheel(g); changed = true; }
      phi *= Math.exp(-dt * 8); changed = true;
    }
    if (changed) this.q = qFromEuler(psi, theta, phi);
    psi = eulerFromQ(this.q).psi;

    // Wheels follow the heading: sideways speed dies out. Rolling resistance and brakes slow the roll.
    const cp = Math.cos(psi), sp = Math.sin(psi);
    let along = this.vel[0] * cp + this.vel[1] * sp, side = -this.vel[0] * sp + this.vel[1] * cp;
    side *= Math.exp(-dt * 10);
    const nFrac = clamp(1 - lift / (cfg.massKg * G), 0, 1);
    const mu = cfg.rollMu + cfg.brakeMu * clamp(c.brake, 0, 1);
    along = Math.sign(along) * Math.max(0, Math.abs(along) - mu * G * nFrac * dt);
    this.vel[0] = along * cp - side * sp; this.vel[1] = along * sp + side * cp;
  }
}
