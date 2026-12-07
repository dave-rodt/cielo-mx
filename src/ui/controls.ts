import { clamp } from '../flight/math';
import type { ControlInput } from '../flight/model';

export type Action = 'gear' | 'flapsDown' | 'flapsUp' | 'camera' | 'pause' | 'restart' | 'trim' | 'exit';

// Keyboard, on-screen stick and throttle, and tilt-to-steer. All sources add together.
// Keys: arrows = pitch and roll (up arrow pushes the nose down, down arrow pulls up), A/D = rudder, W/S = throttle,
// B or Space = brakes, G = gear, F/V = flaps down/up, C = camera, P = pause, R = restart, T = auto-trim and bank assist.
export class Controls {
  state: ControlInput = { elev: 0, ail: 0, rud: 0, throttle: 0, brake: 0 };
  actions: Partial<Record<Action, () => void>> = {};
  onThrottleChange: (v: number) => void = () => {};
  private keys = new Set<string>();
  private ax = { elev: 0, ail: 0, rud: 0 };
  private stick = { x: 0, y: 0 };
  private touchBrake = false;
  private tilt = { on: false, roll: 0, pitch: 0, r0: 0, n0: 0, lastR: 0, lastN: 0, invRoll: false, invPitch: false };

  constructor() {
    addEventListener('keydown', e => this.key(e, true));
    addEventListener('keyup', e => this.key(e, false));
    addEventListener('blur', () => this.keys.clear());
  }

  private key(e: KeyboardEvent, down: boolean) {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (down) this.keys.add(e.code); else this.keys.delete(e.code);
    if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
    if (!down || e.repeat) return;
    const map: Record<string, Action> = { KeyG: 'gear', KeyF: 'flapsDown', KeyV: 'flapsUp', KeyC: 'camera', KeyP: 'pause', KeyR: 'restart', KeyT: 'trim' };
    const a = map[e.code]; if (a) this.actions[a]?.();
  }

  setThrottle(v: number) { this.state.throttle = clamp(v, 0, 1); this.onThrottleChange(this.state.throttle); }
  setStick(x: number, y: number) { this.stick.x = x; this.stick.y = y; }
  setBrake(on: boolean) { this.touchBrake = on; }

  // Call once per frame.
  update(dt: number): ControlInput {
    const k = this.keys, s = this.state;
    const tgt = { elev: (k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0), ail: (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0), rud: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) };
    for (const a of ['elev', 'ail', 'rud'] as const) {
      const rate = (tgt[a] === 0 ? 5 : 2.5) * dt;
      this.ax[a] += clamp(tgt[a] - this.ax[a], -rate, rate);
    }
    if (k.has('KeyW')) this.setThrottle(s.throttle + 0.4 * dt);
    if (k.has('KeyS')) this.setThrottle(s.throttle - 0.4 * dt);
    const t = this.tilt;
    const roll = this.stick.x + (t.on ? t.roll : 0);
    s.elev = clamp(this.ax.elev + this.stick.y + (t.on ? t.pitch : 0), -1, 1);
    s.ail = clamp(this.ax.ail + roll, -1, 1);
    // Touch and tilt have no rudder pedals: a little rudder follows the roll input (steers the nose wheel on the ground, coordinates turns in the air).
    s.rud = clamp(this.ax.rud + (this.ax.rud === 0 ? 0.5 * (this.stick.x + (t.on ? t.roll : 0)) : 0), -1, 1);
    s.brake = k.has('KeyB') || k.has('Space') || this.touchBrake ? 1 : 0;
    return s;
  }

  // ---- Tilt-to-steer. UNTESTED on a real iPad (see PROGRESS.md). Uses the W3C DeviceOrientation angles. ----
  // The z components of the device axes in the Earth frame do not depend on compass heading (alpha):
  // device x: -cos(beta) sin(gamma), device y: sin(beta), device z (screen normal): cos(beta) cos(gamma).
  async enableTilt(): Promise<boolean> {
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE.requestPermission === 'function') {
      try { if ((await DOE.requestPermission()) !== 'granted') return false; } catch { return false; }
    }
    addEventListener('deviceorientation', this.onOrient);
    this.tilt.on = true; this.recenter();
    return true;
  }
  disableTilt() { removeEventListener('deviceorientation', this.onOrient); this.tilt.on = false; this.tilt.roll = this.tilt.pitch = 0; }
  get tiltOn() { return this.tilt.on; }
  recenter() { this.tilt.r0 = this.tilt.lastR; this.tilt.n0 = this.tilt.lastN; }
  flipTilt(axis: 'roll' | 'pitch') { if (axis === 'roll') this.tilt.invRoll = !this.tilt.invRoll; else this.tilt.invPitch = !this.tilt.invPitch; }

  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const zx = -Math.cos(b) * Math.sin(g), zy = Math.sin(b), zz = Math.cos(b) * Math.cos(g);
    const angle = ((screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) % 360 + 360) % 360;
    // Screen-right axis expressed in device axes, by screen rotation.
    const sr = angle === 90 ? -zy : angle === 180 ? -zx : angle === 270 ? zy : zx;
    const t = this.tilt;
    t.lastR = sr; t.lastN = zz;
    // Right side down (sr gets more negative) = roll right. Top of screen toward you (zz gets more negative) = pull up.
    t.roll = clamp(-(sr - t.r0) / 0.45, -1, 1) * (t.invRoll ? -1 : 1);
    t.pitch = clamp(-(zz - t.n0) / 0.35, -1, 1) * (t.invPitch ? -1 : 1);
    if (Math.abs(t.roll) < 0.06) t.roll = 0; // dead zone
    if (Math.abs(t.pitch) < 0.06) t.pitch = 0;
  };
}
