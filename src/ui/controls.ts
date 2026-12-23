import { clamp } from '../flight/math';
import type { ControlInput } from '../flight/model';

export type Action = 'gear' | 'flapsDown' | 'flapsUp' | 'camera' | 'pause' | 'restart' | 'trim' | 'exit' | 'mute' | 'ap' | 'app' | 'menu'
  | 'hdgLeft' | 'hdgRight' | 'altUp' | 'altDown' | 'spdUp' | 'spdDown';
type Held = 'pitchDown' | 'pitchUp' | 'rollLeft' | 'rollRight' | 'yawLeft' | 'yawRight' | 'throttleUp' | 'throttleDown' | 'brake';
export type Binding = Action | Held;

// Default keys (KeyboardEvent.code, so they follow the key's position, not the letter on a Spanish or French keyboard).
// Space always brakes as well. The key binding screen (settings) changes these and saves them in this browser.
export const DEFAULT_KEYS: Record<Binding, string> = {
  pitchDown: 'ArrowUp', pitchUp: 'ArrowDown', rollLeft: 'ArrowLeft', rollRight: 'ArrowRight', yawLeft: 'KeyA', yawRight: 'KeyD',
  throttleUp: 'KeyW', throttleDown: 'KeyS', brake: 'KeyB',
  gear: 'KeyG', flapsDown: 'KeyF', flapsUp: 'KeyV', camera: 'KeyC', pause: 'KeyP', restart: 'KeyR', trim: 'KeyT', exit: 'Escape', mute: 'KeyM', menu: 'KeyH',
  ap: 'KeyZ', app: 'KeyL', hdgLeft: 'BracketLeft', hdgRight: 'BracketRight', altDown: 'Minus', altUp: 'Equal', spdDown: 'Digit9', spdUp: 'Digit0',
};
export const BINDING_LABELS: Record<Binding, string> = {
  pitchDown: 'Nose down', pitchUp: 'Nose up (pull)', rollLeft: 'Roll left', rollRight: 'Roll right', yawLeft: 'Rudder left', yawRight: 'Rudder right',
  throttleUp: 'Throttle up', throttleDown: 'Throttle down', brake: 'Brakes (hold)', gear: 'Gear', flapsDown: 'Flaps down', flapsUp: 'Flaps up',
  camera: 'Change camera', pause: 'Pause', restart: 'Restart', trim: 'Auto-trim and bank assist', exit: 'Pause menu', mute: 'Sound on/off', menu: 'Menu show/hide',
  ap: 'Autopilot on/off', app: 'ILS approach and autoland', hdgLeft: 'Autopilot heading -5°', hdgRight: 'Autopilot heading +5°', altDown: 'Autopilot altitude -500 ft', altUp: 'Autopilot altitude +500 ft',
  spdDown: 'Autopilot speed -5 kt', spdUp: 'Autopilot speed +5 kt',
};

// Gamepad and joystick axes (Gamepad API, https://developer.mozilla.org/docs/Web/API/Gamepad_API). axis = index in gamepad.axes,
// -1 = not used. A throttle axis is absolute (a joystick lever); without one, a standard gamepad's right stick moves the
// throttle up and down. Defaults fit the "standard" layout (Xbox and PlayStation pads); joysticks need Detect in settings.
export interface AxisMap { roll: number; pitch: number; rudder: number; throttle: number; inv: { roll: boolean; pitch: boolean; rudder: boolean; throttle: boolean } }
export const DEFAULT_AXES: AxisMap = { roll: 0, pitch: 1, rudder: 2, throttle: -1, inv: { roll: false, pitch: false, rudder: false, throttle: true } };
// Standard layout buttons: 0 A/cross, 1 B/circle, 2 X/square, 3 Y/triangle, 6 left trigger, 8 back/share, 9 start/options.
const PAD_BUTTONS: [number, Action][] = [[0, 'flapsDown'], [1, 'flapsUp'], [2, 'gear'], [3, 'camera'], [8, 'ap'], [9, 'pause']];
const DEAD = 0.08;
const dz = (v: number) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } };

// Keyboard, gamepad, on-screen stick and throttle, and tilt-to-steer. All sources add together.
export class Controls {
  state: ControlInput = { elev: 0, ail: 0, rud: 0, throttle: 0, brake: 0 };
  actions: Partial<Record<Action, () => void>> = {};
  onThrottleChange: (v: number) => void = () => {};
  keys: Record<Binding, string> = load('keys', DEFAULT_KEYS);
  axes: AxisMap = load('axes', DEFAULT_AXES);
  padName = '';
  capture: ((code: string) => void) | null = null; // the key binding screen grabs the next key press
  menuOpen = false; // a game screen is up: only the exit action (Escape) works, so keys cannot spawn or move the camera behind it
  private down = new Set<string>();
  private ax = { elev: 0, ail: 0, rud: 0 };
  private stick = { x: 0, y: 0 };
  private touchBrake = false;
  private padPrev: boolean[] = []; private padThr = NaN;
  private tilt = { on: false, roll: 0, pitch: 0, r0: 0, n0: 0, lastR: 0, lastN: 0, invRoll: false, invPitch: false };

  constructor() {
    addEventListener('keydown', e => this.key(e, true));
    addEventListener('keyup', e => this.key(e, false));
    addEventListener('blur', () => this.down.clear());
  }

  saveBindings() { localStorage.setItem('keys', JSON.stringify(this.keys)); localStorage.setItem('axes', JSON.stringify(this.axes)); }
  resetBindings() { this.keys = { ...DEFAULT_KEYS }; this.axes = structuredClone(DEFAULT_AXES); this.saveBindings(); }

  private held(b: Held) { return this.down.has(this.keys[b]); }

  private key(e: KeyboardEvent, down: boolean) {
    if (this.capture && down) { e.preventDefault(); const c = this.capture; this.capture = null; c(e.code); return; }
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (down) this.down.add(e.code); else this.down.delete(e.code);
    if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
    if (!down || e.repeat) return;
    for (const [b, code] of Object.entries(this.keys)) if (code === e.code && b in BINDING_LABELS && this.isAction(b) && (!this.menuOpen || b === 'exit')) this.actions[b as Action]?.();
  }
  private isAction(b: string) { return !['pitchDown', 'pitchUp', 'rollLeft', 'rollRight', 'yawLeft', 'yawRight', 'throttleUp', 'throttleDown', 'brake'].includes(b); }

  setThrottle(v: number) { this.state.throttle = clamp(v, 0, 1); this.onThrottleChange(this.state.throttle); }
  setStick(x: number, y: number) { this.stick.x = x; this.stick.y = y; }
  setBrake(on: boolean) { this.touchBrake = on; }

  // First connected gamepad or joystick, or null.
  pad(): Gamepad | null {
    if (!navigator.getGamepads) return null;
    for (const g of navigator.getGamepads()) if (g && g.connected) return g;
    return null;
  }
  // Short rumble (turbulence, touchdown). Chrome and Edge support it on Xbox-style pads; others ignore it.
  rumble(strong: number, weak: number, ms = 120) {
    const a = (this.pad() as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    a?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) })?.catch(() => {});
  }

  // Call once per frame.
  update(dt: number): ControlInput {
    const s = this.state, h = (b: Held) => (this.held(b) ? 1 : 0);
    const tgt = { elev: h('pitchUp') - h('pitchDown'), ail: h('rollRight') - h('rollLeft'), rud: h('yawRight') - h('yawLeft') };
    for (const a of ['elev', 'ail', 'rud'] as const) {
      const rate = (tgt[a] === 0 ? 5 : 2.5) * dt;
      this.ax[a] += clamp(tgt[a] - this.ax[a], -rate, rate);
    }
    if (this.held('throttleUp')) this.setThrottle(s.throttle + 0.4 * dt);
    if (this.held('throttleDown')) this.setThrottle(s.throttle - 0.4 * dt);
    // Gamepad.
    const g = this.pad(), A = this.axes;
    let gp = { elev: 0, ail: 0, rud: 0 }, padBrake = false;
    this.padName = g ? g.id : '';
    if (g) {
      const ax = (i: number, inv: boolean) => (i >= 0 && i < g.axes.length ? dz(g.axes[i]) * (inv ? -1 : 1) : 0);
      gp = { ail: ax(A.roll, A.inv.roll), elev: ax(A.pitch, A.inv.pitch), rud: ax(A.rudder, A.inv.rudder) };
      if (A.throttle >= 0 && A.throttle < g.axes.length) {
        const v = (g.axes[A.throttle] * (A.inv.throttle ? -1 : 1) + 1) / 2;
        if (Number.isNaN(this.padThr) || Math.abs(v - this.padThr) > 0.01) { this.padThr = v; this.setThrottle(v); } // lever moved: it sets the throttle
      } else if (g.mapping === 'standard' && g.axes.length > 3) this.setThrottle(s.throttle - dz(g.axes[3]) * 0.5 * dt);
      if (g.mapping === 'standard') {
        padBrake = (g.buttons[6]?.value ?? 0) > 0.3;
        for (const [i, a] of PAD_BUTTONS) {
          const p = !!g.buttons[i]?.pressed;
          if (p && !this.padPrev[i] && (!this.menuOpen || a === 'exit')) this.actions[a]?.();
          this.padPrev[i] = p;
        }
      }
    }
    const t = this.tilt;
    const roll = this.stick.x + (t.on ? t.roll : 0);
    s.elev = clamp(this.ax.elev + gp.elev + this.stick.y + (t.on ? t.pitch : 0), -1, 1);
    s.ail = clamp(this.ax.ail + gp.ail + roll, -1, 1);
    // Touch and tilt have no rudder pedals: a little rudder follows the roll input (steers the nose wheel on the ground, coordinates turns in the air).
    s.rud = clamp(this.ax.rud + gp.rud + (this.ax.rud === 0 && gp.rud === 0 ? 0.5 * roll : 0), -1, 1);
    s.brake = this.held('brake') || this.down.has('Space') || this.touchBrake || padBrake ? 1 : 0;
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
