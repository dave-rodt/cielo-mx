import type { FlightModel } from '../flight/model';
import { eulerFromQ } from '../flight/math';
import type { TurbResult } from '../weather/turbulence';
import type { Autopilot } from '../flight/autopilot';
import { stallIasKt } from '../flight/aircraft';
import { deviation } from '../flight/ils';

// Wind from direction and speed, from the north/east components of the air mass velocity (m/s).
const windFrom = (n: number, e: number) => { const sp = Math.hypot(n, e) * 1.94384; return sp < 0.5 ? 'CALM' : `${String(Math.round(((Math.atan2(-e, -n) * 180 / Math.PI) + 360) % 360) || 360).padStart(3, '0')}/${sp.toFixed(0)}kt`; };
const KT = 1.94384, FT = 3.28084, FPM = 196.85, DEG = 180 / Math.PI;
const hdg360 = (rad: number) => ((rad * DEG) % 360 + 360) % 360;

// Marks on a moving tape: every value that is a multiple of step within half the tape's height of the current value.
// y is in pixels from the tape's middle, positive down (higher values sit higher on the tape).
export function tapeMarks(value: number, pxPer: number, halfPx: number, step: number): { v: number; y: number }[] {
  const out: { v: number; y: number }[] = [], span = halfPx / pxPer;
  for (let v = Math.ceil((value - span) / step) * step; v <= value + span; v += step) out.push({ v, y: (value - v) * pxPer });
  return out;
}

// Primary flight display on one canvas: speed tape (IAS) | artificial horizon | altitude tape and vertical speed, heading strip
// under the horizon. Magenta marks are autopilot targets. The red band under the speed tape is the estimated 1 g stall speed for
// the current flaps; the red band above is Vmo.
export const PFD_W = 300, PFD_H = 166;
const W = PFD_W, H = PFD_H;
const SPD = { x: 0, w: 54 }, ADI = { x: 60, w: 168, cx: 144, cy: 68, r: 64 }, ALT = { x: 234, w: 66 }, TAPE = { top: 4, h: 128 }, HDG = { y: 138, h: 26 };

// Flight HUD, laid out like most desktop simulators: the instrument display in the bottom-left corner, small labeled readouts in
// the bottom-right, warnings at the top. On touch screens both sit at the top, clear of the throttle, stick and buttons (CSS).
// While flying the menu folds away (H or a tap on its title brings it back); on a Mac the button bar shows only with the menu.
export class Hud {
  private el = document.getElementById('hud')!;
  private info = document.getElementById('hudInfo')!;
  private warn = document.getElementById('hudWarn')!;
  private msg = document.getElementById('hudMsg')!;
  private cv = document.getElementById('pfd') as HTMLCanvasElement;
  private pfd = new Pfd(this.cv.getContext('2d')!);
  private dpr = 0;
  private cells = new Map<string, HTMLElement>();
  show(on: boolean) {
    this.el.style.display = on ? 'block' : 'none';
    document.body.classList.toggle('flying', on);
    document.getElementById('panel')?.classList.toggle('collapsed', on);
  }

  // One readout box: small label over the value. Only rewritten when the text changes (each write makes the browser redo layout).
  // extra: shown only with "Show all flight data" on, or while it is a warning (CSS).
  private set(label: string, value: string, cls = '', extra = false) {
    let b = this.cells.get(label);
    if (!b) {
      const d = document.createElement('div'); if (extra) d.dataset.extra = label; const l = document.createElement('span'); l.textContent = label;
      b = document.createElement('b'); d.append(l, b); this.info.insertBefore(d, this.info.lastElementChild); this.cells.set(label, b);
    }
    if (b.textContent !== value) b.textContent = value;
    const d = b.parentElement!; if (d.className !== cls) d.className = cls;
  }

  private lastText = 0;
  // pfd = false hides the instrument display (the cockpit panel shows it instead). cockpit: the cockpit camera is on.
  update(m: FlightModel, o: { qnhHpa: number; visM?: number; camera: string; paused: boolean; autoTrim: boolean; turb: TurbResult; ap: Autopilot; msg: string; extra?: () => string; pfd?: boolean; cockpit?: boolean }) {
    const e = eulerFromQ(m.q), v = m.out, now = performance.now(), showPfd = o.pfd !== false;
    if (this.cv.hidden === showPfd) this.cv.hidden = !showPfd;
    if (this.el.classList.contains('ck') !== !!o.cockpit) this.el.classList.toggle('ck', !!o.cockpit); // cockpit: readouts move to the top
    if (showPfd) { // instruments move every frame
      const dpr = Math.min(2, devicePixelRatio || 1);
      if (dpr !== this.dpr) { this.dpr = dpr; this.cv.width = W * dpr; this.cv.height = H * dpr; } // sharp on Retina screens
      this.pfd.c.setTransform(dpr, 0, 0, dpr, 0, 0); this.pfd.c.clearRect(0, 0, W, H);
      this.pfd.draw(m, e, o.ap);
    }
    // Text 10 times a second: numbers changing faster cannot be read.
    if (now - this.lastText < 100) return;
    this.lastText = now;
    // Speed and altitude also show here in the cockpit view, where the touch buttons partly cover the panel.
    this.set('IAS', `${(v.ias * KT).toFixed(0)} kt`, '', true); this.set('ALT', `${(Math.round((m.h + m.mslOffset) * FT / 10) * 10).toLocaleString('en-US')} ft`, '', true);
    this.set('GS', `${(v.groundSpeed * KT).toFixed(0)} kt`);
    this.set('AGL', Number.isFinite(v.aglM) ? `${(v.aglM * FT).toFixed(0)} ft` : '--');
    this.set('MACH', v.mach.toFixed(2), '', true);
    this.set('THR', `${(m.throttle * 100).toFixed(0)}%`, '', true);
    this.set('FLAPS', m.cfg.flaps[m.flapIdx].label);
    this.set('GEAR', m.gearDown ? 'DOWN' : 'UP', m.gearDown ? 'ok' : '');
    this.set('AOA', v.ias * KT < 20 ? '--' : `${(v.alpha * DEG).toFixed(1)}°`, '', true); // below 20 kt the airflow angle means nothing (parked: any value)
    this.set('G', v.nz.toFixed(1), '', true);
    this.set('WIND', windFrom(v.windN, v.windE));
    this.set('QNH', String(Math.round(o.qnhHpa)), '', true);
    // Visibility from the weather in use. 40 km stands for a report of 10 km or more (or no report), so it shows as 10+ km.
    if (o.visM !== undefined) this.set('VIS', o.visM >= 40000 ? '10+ km' : o.visM >= 10000 ? `${Math.round(o.visM / 1000)} km` : `${(o.visM / 1000).toFixed(1)} km`, o.visM < 5000 ? 'warn' : '', true);
    this.set('TURB est.', o.turb.level.toUpperCase(), o.turb.level === 'none' ? '' : 'warn', true);
    this.set('TRIM', o.autoTrim ? 'ON' : 'OFF', '', true);
    this.set('CAM', o.camera.toUpperCase(), '', true);
    this.set('AP', o.ap.app ? `ILS${o.ap.gsOn ? ' LOC G/S' : ' LOC'}` : o.ap.on ? [o.ap.hdg !== null ? 'H' + String(Math.round(hdg360(o.ap.hdg)) || 360).padStart(3, '0') : '',
      o.ap.alt !== null ? Math.round(o.ap.alt * FT / 100) * 100 + '' : '', o.ap.spd !== null ? Math.round(o.ap.spd * KT) + 'kt' : ''].filter(Boolean).join(' ') : 'OFF', o.ap.on ? 'ap' : '', true);
    const extra = [o.turb.parts.length && document.body.classList.contains('details') ? 'Turbulence: ' + o.turb.parts.slice(0, 2).map(p => p.name).join(', ') : '', o.extra?.() ?? ''].filter(Boolean).join('\n');
    const x = this.info.lastElementChild!; if (x.textContent !== extra) x.textContent = extra;
    const w: string[] = [];
    if (m.crashed) w.push('CRASHED');
    else {
      if (o.paused) w.push('PAUSED');
      if (v.stall) w.push('STALL');
      if (v.overspeed) w.push('OVERSPEED');
      if (m.hardLanding) w.push('HARD LANDING');
      if (m.tailStrike) w.push('TAIL STRIKE');
    }
    const wt = w.join('   '); if (this.warn.textContent !== wt) this.warn.textContent = wt;
    if (this.msg.textContent !== o.msg) this.msg.textContent = o.msg;
  }
}

// The instrument display, drawn in a PFD_W x PFD_H box at the context's current transform (the HUD and the cockpit panel use it).
export class Pfd {
  constructor(readonly c: CanvasRenderingContext2D) {}
  draw(m: FlightModel, e: { theta: number; phi: number; psi: number }, ap: Autopilot) {
    const c = this.c;
    this.drawAdi(e.theta, e.phi);
    if (ap.ils) needles(c, ADI.cx, ADI.cy, ADI.r, deviation(ap.ils, m.lat * DEG, m.lon * DEG, m.h + m.mslOffset));
    const v = m.out, ias = v.ias * KT, alt = (m.h + m.mslOffset) * FT;
    // Speed tape: 2 px per knot, ticks every 5 kt, numbers every 10.
    this.tape(SPD.x, SPD.w, ias, 2, 5, 10, 'right', ap.spd !== null ? ap.spd * KT : null, b => {
      const red = (lo: number, hi: number) => { const y0 = Math.max(TAPE.top, b(hi)), y1 = Math.min(TAPE.top + TAPE.h, b(lo)); if (y1 > y0) { c.fillStyle = '#e04848'; c.fillRect(SPD.x + SPD.w - 5, y0, 5, y1 - y0); } };
      red(-1e3, stallIasKt(m.cfg, m.cfg.massKg, m.flapIdx)); red(m.cfg.vmoKt, 1e4);
    });
    // Altitude tape: 0.1 px per foot, ticks every 100 ft, numbers every 200.
    this.tape(ALT.x, ALT.w, alt, 0.1, 100, 200, 'left', ap.alt !== null ? ap.alt * FT : null);
    c.font = '9px system-ui'; c.fillStyle = '#cfd8e3'; c.textAlign = 'left';
    c.fillText('KT IAS', SPD.x + 2, TAPE.top + TAPE.h + 12); c.fillText('FT MSL est.', ALT.x + 2, TAPE.top + TAPE.h + 12);
    // Vertical speed under the altitude tape.
    const vs = v.vsMps * FPM;
    c.font = 'bold 12px ui-monospace, monospace'; c.fillStyle = Math.abs(vs) > 50 ? '#fff' : '#9aa6b5';
    c.fillText(`${vs >= 0 ? '↑' : '↓'}${Math.abs(Math.round(vs / 10) * 10)}`, ALT.x + 2, TAPE.top + TAPE.h + 26);
    c.font = '9px system-ui'; c.fillStyle = '#cfd8e3'; c.fillText('FPM', ALT.x + 46, TAPE.top + TAPE.h + 26);
    this.heading(hdg360(e.psi), ap.hdg !== null ? hdg360(ap.hdg) : null);
  }

  // One vertical tape centered on value. band(yOf) may draw colored ranges; yOf maps a tape value to canvas y.
  private tape(x: number, w: number, value: number, pxPer: number, tick: number, label: number, side: 'left' | 'right', bug: number | null, band?: (yOf: (v: number) => number) => void) {
    const c = this.c, mid = TAPE.top + TAPE.h / 2, yOf = (t: number) => mid + (value - t) * pxPer;
    c.save();
    c.beginPath(); c.rect(x, TAPE.top, w, TAPE.h); c.clip();
    c.fillStyle = 'rgba(30,38,50,.85)'; c.fillRect(x, TAPE.top, w, TAPE.h);
    band?.(yOf);
    c.strokeStyle = '#fff'; c.fillStyle = '#fff'; c.lineWidth = 1; c.font = '11px ui-monospace, monospace';
    const edge = side === 'right' ? x + w : x;
    c.textAlign = side === 'right' ? 'right' : 'left'; c.textBaseline = 'middle';
    for (const mk of tapeMarks(value, pxPer, TAPE.h / 2 + 8, tick)) {
      const y = mid + mk.y, big = mk.v % label === 0, len = big ? 8 : 4, dir = side === 'right' ? -1 : 1;
      c.beginPath(); c.moveTo(edge, y); c.lineTo(edge + dir * len, y); c.stroke();
      if (big && mk.v >= 0) c.fillText(String(mk.v), edge + dir * 11, y);
    }
    if (bug !== null) { // autopilot target: magenta notch, pinned to the tape's end when off scale
      const y = Math.min(TAPE.top + TAPE.h - 3, Math.max(TAPE.top + 3, yOf(bug)));
      c.fillStyle = '#e055e0'; c.fillRect(side === 'right' ? x + w - 4 : x, y - 5, 4, 10);
    }
    c.restore();
    // Current value box.
    c.fillStyle = '#000'; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    c.fillRect(x + 2, mid - 10, w - 4, 20); c.strokeRect(x + 2, mid - 10, w - 4, 20);
    c.fillStyle = '#fff'; c.font = 'bold 13px ui-monospace, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(String(Math.round(pxPer < 1 ? value / 10 : value) * (pxPer < 1 ? 10 : 1)), x + w / 2, mid + 1);
    c.textBaseline = 'alphabetic';
  }

  // Heading strip under the horizon: 2 px per degree, ticks every 5°, numbers every 10° (N, E, S, W at the cardinal points).
  private heading(hdg: number, bug: number | null) {
    const c = this.c, x = ADI.x, w = ADI.w, mid = x + w / 2, y = HDG.y;
    c.save(); c.beginPath(); c.rect(x, y, w, HDG.h); c.clip();
    c.fillStyle = 'rgba(30,38,50,.85)'; c.fillRect(x, y, w, HDG.h);
    c.strokeStyle = '#fff'; c.fillStyle = '#fff'; c.lineWidth = 1; c.font = '10px ui-monospace, monospace'; c.textAlign = 'center';
    for (const mk of tapeMarks(hdg, 2, w / 2 + 10, 5)) {
      const px = mid - mk.y, d = ((mk.v % 360) + 360) % 360, big = d % 10 === 0;
      c.beginPath(); c.moveTo(px, y); c.lineTo(px, y + (big ? 7 : 4)); c.stroke();
      if (big) c.fillText(({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[d] ?? String(d / 10), px, y + 18);
    }
    if (bug !== null) { const dd = ((bug - hdg + 540) % 360) - 180, px = Math.max(x + 3, Math.min(x + w - 3, mid + dd * 2)); c.fillStyle = '#e055e0'; c.fillRect(px - 5, y, 10, 4); }
    c.restore();
    c.fillStyle = '#000'; c.strokeStyle = '#fff'; c.fillRect(mid - 20, y - 14, 40, 15); c.strokeRect(mid - 20, y - 14, 40, 15);
    c.fillStyle = '#fff'; c.font = 'bold 11px ui-monospace, monospace'; c.fillText(String(Math.round(hdg) % 360 || 360).padStart(3, '0') + '°', mid, y - 3);
    c.font = '8px system-ui'; c.fillStyle = '#cfd8e3'; c.textAlign = 'left'; c.fillText('TRUE', x + w - 24, y - 3);
  }

  private drawAdi(theta: number, phi: number) { adi(this.c, ADI.cx, ADI.cy, ADI.r, theta, phi); }
}

// ILS-style needles over the horizon: magenta diamonds on two dotted scales. Lateral at the bottom, glide path at the right. The diamond
// shows where the path is: diamond left means fly left. Full scale 2.5 degrees sideways and 0.7 degrees up and down.
export function needles(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: { loc: number; gs: number }) {
  const k = r / 64, L = 32 * k, clip = (v: number) => Math.max(-1, Math.min(1, v));
  const mark = (x: number, y: number) => { c.fillStyle = '#ff5cff'; c.beginPath(); c.moveTo(x, y - 5 * k); c.lineTo(x + 5 * k, y); c.lineTo(x, y + 5 * k); c.lineTo(x - 5 * k, y); c.fill(); };
  c.strokeStyle = '#fff'; c.lineWidth = 1.2 * k;
  for (const t of [-1, -0.5, 0.5, 1]) for (const [x, y] of [[cx + t * L, cy + 42 * k], [cx + 52 * k, cy + t * L]]) { c.beginPath(); c.arc(x, y, 1.8 * k, 0, 7); c.stroke(); }
  mark(cx - clip(d.loc / 2.5) * L, cy + 42 * k); mark(cx + 52 * k, cy + clip(d.gs / 0.7) * L);
}

// Artificial horizon in a circle: sky blue above, brown below, pitch marks every 5°, numbers every 10°.
export function adi(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, theta: number, phi: number) {
    const px = r / (30 / DEG);
    c.save();
    c.beginPath(); c.arc(cx, cy, r, 0, 7); c.clip();
    c.translate(cx, cy); c.rotate(-phi); c.translate(0, theta * px);
    c.fillStyle = '#3d7fd0'; c.fillRect(-3 * r, -6 * r, 6 * r, 6 * r);
    c.fillStyle = '#7a5530'; c.fillRect(-3 * r, 0, 6 * r, 6 * r);
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(-3 * r, 0); c.lineTo(3 * r, 0); c.stroke();
    c.lineWidth = 1; c.font = '9px system-ui'; c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle';
    for (let d = -30; d <= 30; d += 5) {
      if (!d) continue;
      const y = -d / DEG * px, w = d % 10 ? 10 : 22;
      c.beginPath(); c.moveTo(-w, y); c.lineTo(w, y); c.stroke();
      if (d % 10 === 0) c.fillText(String(Math.abs(d)), w + 3, y);
    }
    c.restore();
    c.textBaseline = 'alphabetic';
    const k = r / 64; c.strokeStyle = '#ffd166'; c.lineWidth = 3 * k; c.beginPath(); c.moveTo(cx - 34 * k, cy); c.lineTo(cx - 12 * k, cy); c.lineTo(cx, cy + 8 * k); c.lineTo(cx + 12 * k, cy); c.lineTo(cx + 34 * k, cy); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke();
}
