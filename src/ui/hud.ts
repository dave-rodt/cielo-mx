import type { FlightModel } from '../flight/model';
import { eulerFromQ } from '../flight/math';
import type { TurbResult } from '../weather/turbulence';

// Wind from direction and speed, from the north/east components of the air mass velocity (m/s).
const windFrom = (n: number, e: number) => { const sp = Math.hypot(n, e) * 1.94384; return sp < 0.5 ? 'CALM' : `${String(Math.round(((Math.atan2(-e, -n) * 180 / Math.PI) + 360) % 360) || 360).padStart(3, '0')}/${sp.toFixed(0)}kt`; };
const KT = 1.94384, FT = 3.28084, FPM = 196.85, DEG = 180 / Math.PI;

export class Hud {
  private el = document.getElementById('hud')!;
  private txt = document.getElementById('hudText')!;
  private warn = document.getElementById('hudWarn')!;
  private cv = document.getElementById('adi') as HTMLCanvasElement;
  private ctx = this.cv.getContext('2d')!;
  show(on: boolean) { this.el.style.display = on ? 'block' : 'none'; }

  private lastText = 0;
  update(m: FlightModel, o: { camera: string; paused: boolean; autoTrim: boolean; turb: TurbResult }) {
    const e = eulerFromQ(m.q), v = m.out, now = performance.now();
    this.drawAdi(e.theta, e.phi); // the horizon moves every frame
    // Text 10 times a second: writing page text makes the browser redo the page layout, and numbers changing faster cannot be read.
    if (now - this.lastText < 100) return;
    this.lastText = now;
    const hdg = ((e.psi * DEG) % 360 + 360) % 360;
    const alt = (m.h + m.mslOffset) * FT;
    this.txt.textContent =
      `IAS ${(v.ias * KT).toFixed(0)} kt   M ${v.mach.toFixed(2)}\n` +
      `ALT ${alt.toFixed(0)} ft (est. MSL)\n` +
      `VS ${(v.vsMps * FPM).toFixed(0)} fpm   AGL ${Number.isFinite(v.aglM) ? (v.aglM * FT).toFixed(0) : '--'} ft\n` +
      `HDG ${hdg.toFixed(0)}° true   GS ${(v.groundSpeed * KT).toFixed(0)} kt\n` +
      `AoA ${(v.alpha * DEG).toFixed(1)}°   G ${v.nz.toFixed(1)}   WIND ${windFrom(v.windN, v.windE)}\n` +
      `THR ${(m.throttle * 100).toFixed(0)}%   FLAPS ${m.cfg.flaps[m.flapIdx].label}   GEAR ${m.gearDown ? 'DOWN' : 'UP'}\n` +
      `TURB ${o.turb.level.toUpperCase()} (estimated)${o.turb.parts.length ? ': ' + o.turb.parts.slice(0, 2).map(p => p.name).join(', ') : ''}\n` +
      `TRIM/ASSIST ${o.autoTrim ? 'ON' : 'OFF'}   CAM ${o.camera.toUpperCase()}`;
    const w: string[] = [];
    if (m.crashed) w.push(`CRASHED: ${m.crashed}. Press R to restart`);
    else {
      if (o.paused) w.push('PAUSED');
      if (v.stall) w.push('STALL');
      if (v.overspeed) w.push('OVERSPEED');
      if (m.hardLanding) w.push('HARD LANDING');
      if (m.tailStrike) w.push('TAIL STRIKE');
    }
    this.warn.textContent = w.join('   ');
  }

  // Artificial horizon. Sky blue above, brown below, 5 degree pitch ticks.
  private drawAdi(theta: number, phi: number) {
    const c = this.ctx, W = this.cv.width, H = this.cv.height, px = (H / 2) / (30 / DEG);
    c.save(); c.clearRect(0, 0, W, H);
    c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, 7); c.clip();
    c.translate(W / 2, H / 2); c.rotate(-phi); c.translate(0, theta * px);
    c.fillStyle = '#3d7fd0'; c.fillRect(-W, -H * 2, W * 2, H * 2);
    c.fillStyle = '#7a5530'; c.fillRect(-W, 0, W * 2, H * 2);
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(-W, 0); c.lineTo(W, 0); c.stroke();
    c.lineWidth = 1; c.font = '10px system-ui'; c.fillStyle = '#fff';
    for (let d = -20; d <= 20; d += 5) { if (!d) continue; const y = -d / DEG * px, w = d % 10 ? 10 : 20; c.beginPath(); c.moveTo(-w, y); c.lineTo(w, y); c.stroke(); }
    c.restore();
    c.strokeStyle = '#ffd166'; c.lineWidth = 3; c.beginPath(); c.moveTo(W / 2 - 30, H / 2); c.lineTo(W / 2 - 10, H / 2); c.lineTo(W / 2, H / 2 + 8); c.lineTo(W / 2 + 10, H / 2); c.lineTo(W / 2 + 30, H / 2); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(W / 2, H / 2, W / 2 - 2, 0, 7); c.stroke();
  }
}
