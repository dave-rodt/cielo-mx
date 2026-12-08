import { clamp } from './math';
import { eulerFromQ } from './math';
import type { FlightModel } from './model';

// Basic autopilot: heading hold (bank toward the heading), altitude hold (climb or descend at a limited vertical speed) and
// speed hold (autothrottle). Each mode is a target or null (off). It drives the same inputs as the pilot, so the flight model
// does not know who is flying. Gains are ESTIMATED and checked by the headless tests in tests/autopilot.test.ts.
// Formation flying (Fly Alongside) moves the targets every frame.
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Autopilot {
  hdg: number | null = null;  // true heading target, radians
  alt: number | null = null;  // altitude target, meters above sea level
  spd: number | null = null;  // indicated airspeed target, m/s
  maxVs = 9;                  // most vertical speed the autopilot commands, m/s (about 1,800 fpm)
  maxBank = 25 * Math.PI / 180;
  private iVs = 0; private iRoll = 0; private thr = 0;

  get on() { return this.hdg !== null || this.alt !== null || this.spd !== null; }

  // Turn on all modes, holding what the aircraft is doing now.
  engage(m: FlightModel) {
    this.hdg = eulerFromQ(m.q).psi; this.alt = m.h + m.mslOffset; this.spd = m.out.ias;
    this.reset(m);
  }
  reset(m: FlightModel) { this.iVs = 0; this.iRoll = 0; this.thr = m.throttle; }
  off() { this.hdg = this.alt = this.spd = null; }

  // Inputs for this physics step. Axes the autopilot does not hold are returned as undefined (the pilot keeps them).
  update(m: FlightModel, dt: number): { elev?: number; ail?: number; throttle?: number } {
    const out: { elev?: number; ail?: number; throttle?: number } = {};
    if (m.onGround || m.crashed) { this.off(); return out; }
    const e = eulerFromQ(m.q), [p, q] = m.rates, o = m.out;
    if (this.alt !== null) {
      const err = this.alt - (m.h + m.mslOffset);
      const vsCmd = clamp(err * 0.08, -this.maxVs, this.maxVs);
      const vErr = vsCmd - o.vsMps;
      this.iVs = clamp(this.iVs + 0.012 * vErr * dt, -0.6, 0.6);
      out.elev = clamp(0.05 * vErr + this.iVs - 0.6 * q, -1, 1);
    }
    if (this.hdg !== null) {
      const bankCmd = clamp(wrap(this.hdg - e.psi) * 2.5, -this.maxBank, this.maxBank);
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
}
