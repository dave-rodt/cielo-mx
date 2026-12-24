import type { FlightModel } from './model';
import { clamp, eulerFromQ, qFromEuler, qRotate, type V3 } from './math';

// What the aircraft does after a crash. Made-up motion for the picture, not crash physics: the flight model stops at the impact and this
// moves it. All numbers here are taste values.
export type CrashKind = 'slide' | 'tumble' | 'explode' | 'splash';

// closing = speed into the ground (m/s), speed = total speed (m/s).
export function crashKind(why: string, closing: number, speed: number, water: boolean): CrashKind {
  if (water) return 'splash';
  if (closing > 12 || speed > 105) return 'explode';
  return why === 'Gear up landing' || why === 'Wing hit the ground' ? 'slide' : 'tumble';
}
// Speed into the ground, with the slope (rise per meter along the track) counted: level flight into a hillside closes fast.
export const closingSpeed = (vel: V3, slope: number) => (vel[2] + Math.hypot(vel[0], vel[1]) * slope) / Math.hypot(1, slope);

const G = 9.81, RE = 6371000;
const DECEL: Record<CrashKind, number> = { slide: 0.9 * G, tumble: 0.9 * G, explode: 0, splash: 1.6 * G };

export class CrashMotion {
  t = 0; speed: number; destroyed: boolean; // destroyed: the aircraft is gone, only pieces are left
  private up: number; private trk: number; private yaw: number; private roll: number; private pitch: number;
  constructor(private m: FlightModel, readonly kind: CrashKind, closing: number) {
    const e = eulerFromQ(m.q), v = m.vel;
    this.speed = Math.hypot(v[0], v[1]); this.trk = Math.atan2(v[1], v[0]);
    this.destroyed = kind === 'explode' || (kind === 'splash' && closing > 12);
    if (this.destroyed) this.speed = 0;
    const side = e.phi < 0 ? -1 : 1; // it turns and leans toward the low wing
    this.up = kind === 'tumble' ? clamp(closing * 0.45, 1, 3.5) : 0;
    this.yaw = kind === 'splash' ? 0.08 * side : 0.14 * side;
    this.roll = kind === 'splash' ? 0.05 * side : 0.12 * side; this.pitch = kind === 'splash' ? -0.05 : 0;
    if (kind === 'tumble' && !m.cfg.gear.fixed) m.gearDown = false; // the gear gives way
  }
  get moving() { return this.speed > 0.5; }

  // One physics step. groundH: ground height under the aircraft (m).
  step(dt: number, groundH: number) {
    const m = this.m; this.t += dt;
    if (!this.destroyed) {
      const e = eulerFromQ(m.q), k = 1 - Math.exp(-dt / 0.5), air = this.up > 0 || m.h > this.rest(groundH) + 0.1;
      if (!air || this.kind === 'splash') this.speed = Math.max(0, this.speed - DECEL[this.kind] * dt);
      const turn = this.yaw * Math.min(1, this.speed / 25);
      m.q = qFromEuler(e.psi + turn * dt, e.theta + (this.pitch - e.theta) * k, e.phi + (this.roll - e.phi) * k);
      m.lat += Math.cos(this.trk) * this.speed * dt / RE; m.lon += Math.sin(this.trk) * this.speed * dt / (RE * Math.cos(m.lat));
      this.up -= G * dt; m.h += this.up * dt;
      // On water it floats for 3 s, then goes down slowly.
      const floor = this.rest(groundH) - (this.kind === 'splash' ? 0.6 + Math.max(0, this.t - 3) * 0.5 : 0);
      if (m.h <= floor) { m.h = floor; this.up = this.up < -1.5 && this.kind === 'tumble' ? -this.up * 0.25 : 0; }
    }
    m.vel = [Math.cos(this.trk) * this.speed, Math.sin(this.trk) * this.speed, -this.up]; m.rates = [0, 0, 0]; m.thrustFrac *= Math.exp(-dt);
    const o = m.out; o.groundSpeed = this.speed; o.ias = o.tas = this.speed; o.vsMps = 0; o.aglM = m.h - groundH; o.stall = false; o.nz = 1; o.ny = 0;
  }
  // Height of the center of gravity with the belly or a wing tip on the ground.
  private rest(groundH: number) { const g = this.m.cfg.gear; return groundH + Math.max(...[...g.belly, ...g.tips].map(p => qRotate(this.m.q, p)[2])); }
}
