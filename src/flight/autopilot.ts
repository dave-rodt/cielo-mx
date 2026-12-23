import { clamp } from './math';
import { eulerFromQ } from './math';
import type { FlightModel } from './model';
import { stallIasKt } from './aircraft';
import { deviation, GS_DEG, type Ils } from './ils';

// Basic autopilot: heading hold (bank toward the heading), altitude hold (climb or descend at a limited vertical speed) and
// speed hold (autothrottle). Each mode is a target or null (off). It drives the same inputs as the pilot, so the flight model
// does not know who is flying. Gains are ESTIMATED and checked by the headless tests in tests/autopilot.test.ts.
// Formation flying (Fly Alongside) moves the targets every frame.
// Approach mode (app) follows ILS-style guidance: it turns onto the centerline, follows the glide path down, and with cfg.autoland flares,
// touches down and brakes on the centerline. Without autoland it hands over at 200 ft (a normal Category I decision height).
const D = Math.PI / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Autopilot {
  hdg: number | null = null;  // true heading target, radians
  alt: number | null = null;  // altitude target, meters above sea level
  spd: number | null = null;  // indicated airspeed target, m/s
  maxVs = 9;                  // most vertical speed the autopilot commands, m/s (about 1,800 fpm)
  maxBank = 25 * Math.PI / 180;
  ils: Ils | null = null;      // guidance shown on the displays (also with the autopilot off)
  app = false; gsOn = false;   // approach mode; glide path captured
  note = '';                   // something to tell the pilot, taken by the simulator
  private iVs = 0; private iRoll = 0; private thr = 0;

  get on() { return this.hdg !== null || this.alt !== null || this.spd !== null; }

  // Turn on all modes, holding what the aircraft is doing now.
  engage(m: FlightModel) {
    this.hdg = eulerFromQ(m.q).psi; this.alt = m.h + m.mslOffset; this.spd = m.out.ias;
    this.reset(m);
  }
  reset(m: FlightModel) { this.iVs = 0; this.iRoll = 0; this.thr = m.throttle; }
  off() { this.hdg = this.alt = this.spd = null; this.app = this.gsOn = false; }
  approach(m: FlightModel, i: Ils) { if (!this.on) this.engage(m); this.ils = i; this.app = true; this.gsOn = false; }

  // Inputs for this physics step. Axes the autopilot does not hold are returned as undefined (the pilot keeps them).
  update(m: FlightModel, dt: number): { elev?: number; ail?: number; throttle?: number; rud?: number; brake?: number } {
    const out: { elev?: number; ail?: number; throttle?: number; rud?: number; brake?: number } = {};
    if (m.crashed) { this.off(); return out; }
    if (m.onGround) return this.app && this.gsOn && m.cfg.autoland ? this.rollout(m) : (this.off(), out);
    const e = eulerFromQ(m.q), [p, q] = m.rates, o = m.out;
    let vsCmd: number | null = this.alt !== null ? clamp((this.alt - (m.h + m.mslOffset)) * 0.08, -this.maxVs, this.maxVs) : null, maxBank = this.maxBank, kVs = 0.05; // kVs: stick per m/s of vertical speed error
    if (this.app && this.ils) {
      const d = deviation(this.ils, m.lat / D, m.lon / D, m.h + m.mslOffset), track = Math.atan2(m.vel[1], m.vel[0]), course = this.ils.courseDeg * D;
      // Fly the track that closes the centerline (at most 30 degrees across it). Aiming the track, not the nose, corrects for wind.
      this.hdg = e.psi + wrap(course - clamp(d.crossM * 0.001, -Math.PI / 6, Math.PI / 6) - track);
      // Glide path: captured from below, or from slightly above, once near the centerline. Until then the altitude hold stays on.
      if (!this.gsOn && Math.abs(d.loc) < 2.5 && d.gs > -0.1 && d.gs < 1.5) { this.gsOn = true; this.note = 'Glide path captured'; }
      if (this.gsOn) {
        this.spd = Math.max(m.cfg.vappKt, 1.25 * stallIasKt(m.cfg, m.cfg.massKg, m.flapIdx)) * 0.514444;
        vsCmd = clamp(-o.groundSpeed * Math.tan(GS_DEG * D) - 0.12 * d.hErrM, -this.maxVs, 2); kVs = 0.15; // firmer than altitude hold: at 0.05 it swung 14 m around the path
        const wheels = o.aglM - m.cfg.gear.cgHeightM; // the radio altimeter
        if (!m.cfg.autoland && wheels < 61) { this.off(); this.note = 'Minimums: 200 ft, autopilot off. Land by hand'; return out; }
        // Flare from 20 m: sink falls with height to 0.6 m/s at the ground, engines to idle below 9 m, and the rudder lines the nose up with
        // the runway. Heights and gains ESTIMATED, tuned with tests/ils.test.ts.
        if (wheels < 20) { vsCmd = Math.max(vsCmd, -(0.6 + 0.19 * wheels)); maxBank = 5 * D; kVs = 0.25; }
        if (wheels < 9) { this.spd = null; out.throttle = this.thr = Math.max(0, this.thr - 0.25 * dt); out.rud = clamp(6 * wrap(course - e.psi), -1, 1); }
      }
    }
    if (vsCmd !== null) {
      const vErr = vsCmd - o.vsMps;
      this.iVs = clamp(this.iVs + 0.012 * vErr * dt, -0.6, 0.6);
      out.elev = clamp(kVs * vErr + this.iVs - 0.6 * q, -1, 1);
    }
    if (this.hdg !== null) {
      const bankCmd = clamp(wrap(this.hdg - e.psi) * 2.5, -maxBank, maxBank);
      const bErr = bankCmd - e.phi;
      this.iRoll = clamp(this.iRoll + 0.3 * bErr * dt, -0.3, 0.3);
      out.ail = clamp(2.2 * bErr + this.iRoll - 0.5 * p, -1, 1);
    }
    if (this.spd !== null) {
      const sErr = this.spd - o.ias;
      this.thr = clamp(this.thr + 0.025 * sErr * dt, 0, 1);
      out.throttle = clamp(this.thr + 0.08 * sErr, 0, 1);
    }
    return out;
  }

  // After an automatic landing: engines idle, brakes, rudder back to the centerline, until walking pace.
  private rollout(m: FlightModel) {
    const d = deviation(this.ils!, m.lat / D, m.lon / D, 0), psi = eulerFromQ(m.q).psi;
    if (m.out.groundSpeed < 8) { this.off(); this.note = 'Automatic landing complete. You have control'; return {}; }
    return { elev: -0.1, ail: 0, throttle: 0, brake: 0.5, rud: clamp(4 * wrap(this.ils!.courseDeg * D - clamp(d.crossM * 0.01, -0.1, 0.1) - psi), -1, 1) };
  }
}
