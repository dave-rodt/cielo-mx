import { FlightModel, type ControlInput } from '../src/flight/model';
import { Autopilot } from '../src/flight/autopilot';
import { isa } from '../src/flight/atmosphere';
import { eulerFromQ } from '../src/flight/math';
import type { AircraftConfig } from '../src/flight/aircraft';

// Shared by the autopilot and aircraft tests (not a test file itself).
const KT = 0.514444, FT = 0.3048, D = Math.PI / 180;
const wrapDeg = (a: number) => ((a + 540) % 360) - 180;

// Fly with the autopilot for `secs` and return the errors at the end (worst over the last 20 s).
export function apRun(cfg: AircraftConfig, altFt: number, ktsIas: number, tgt: { dAltFt: number; dHdgDeg: number; dKt: number }, secs: number) {
  const m = new FlightModel(cfg), ap = new Autopilot();
  const h = altFt * FT, sigma = isa(h).sigma;
  m.place({ lat: 0.3, lon: -1.7, h, psi: 0, mslOffset: 0, onGround: false, tasMps: ktsIas * KT / Math.sqrt(sigma), gammaRad: 0, gearDown: false, flapIdx: 0 });
  m.step(1 / 60, { elev: 0, ail: 0, rud: 0, throttle: m.throttle, brake: 0 }, { groundH: NaN, wind: [0, 0, 0], dT: 0 }); // computes airspeed
  ap.engage(m);
  ap.alt! += tgt.dAltFt * FT; ap.hdg! += tgt.dHdgDeg * D; ap.spd! += tgt.dKt * KT;
  const env = { groundH: NaN, wind: [0, 0, 0] as [number, number, number], dT: 0 };
  const c: ControlInput = { elev: 0, ail: 0, rud: 0, throttle: m.throttle, brake: 0 };
  let worst = { alt: 0, hdg: 0, spd: 0 }, maxBank = 0;
  for (let i = 0; i < secs * 60; i++) {
    const o = ap.update(m, 1 / 60);
    c.elev = o.elev ?? 0; c.ail = o.ail ?? 0; c.throttle = o.throttle ?? c.throttle;
    m.step(1 / 60, c, env);
    const e = eulerFromQ(m.q);
    maxBank = Math.max(maxBank, Math.abs(e.phi) / D);
    if (i > (secs - 20) * 60) worst = {
      alt: Math.max(worst.alt, Math.abs(m.h - ap.alt!) / FT),
      hdg: Math.max(worst.hdg, Math.abs(wrapDeg((e.psi - ap.hdg!) / D))),
      spd: Math.max(worst.spd, Math.abs(m.out.ias - ap.spd!) / KT),
    };
  }
  return { ...worst, maxBank, crashed: m.crashed };
}

