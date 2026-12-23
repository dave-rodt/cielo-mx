import * as Cesium from 'cesium';
import { AIRPORTS } from '../data/airports';
import type { FlightModel } from '../flight/model';
import type { Autopilot } from '../flight/autopilot';
import { eulerFromQ } from '../flight/math';
import { deviation } from '../flight/ils';
import { stallIasKt } from '../flight/aircraft';
import { bearingDeg, distanceKm } from './geo';
import { adi, needles, tapeMarks } from '../ui/hud';

// Live screens for the A320's 3D flight deck: primary flight display and navigation display in front of each pilot, engine and systems
// displays in the middle. Laid out like an Airbus's, simplified. They show only what the simulator models: no fuel, oil or exhaust
// temperature. Headings are true, as everywhere in the app. The model's own screens are blank, so each picture sits 3 mm in front of one.
// Screen corners measured in the FlightGear model (Models/Instruments/*/res/*.ac), placed by A320-interior.xml's offset
// (-16.47411, -0.00015, -0.09483) plus the 0.831 m of the exterior file; then model frame to body frame as in aircraft.ts.
const N = 512, S = 1.024, MAG = '#e055e0', GRN = '#4be04b', CYN = '#5fd7ff', AMB = '#ffb63d', DIM = '#9aa6b5';
const KT = 1.94384, FT = 3.28084, FPM = 196.85, DEG = 180 / Math.PI;
const body = (x: number, y: number, z: number): [number, number, number] => [-2.97 - (x - 16.47411), y - 0.00015, -0.36 - (z - 0.09483 + 0.831)];
// Left edge (from the pilot's seat), top and bottom (x, z), and the picture in the atlas (column, row).
const SCREENS: { y: number; top: [number, number]; bot: [number, number]; at: [number, number] }[] = [
  { y: -0.6368, top: [-0.5794, 0.3026], bot: [-0.5326, 0.1436], at: [0, 0] }, { y: 0.4686, top: [-0.5794, 0.3026], bot: [-0.5326, 0.1436], at: [0, 0] },
  { y: -0.4369, top: [-0.5794, 0.3026], bot: [-0.5326, 0.1436], at: [1, 0] }, { y: 0.2683, top: [-0.5794, 0.3026], bot: [-0.5326, 0.1436], at: [1, 0] },
  { y: -0.0714, top: [-0.5813, 0.3083], bot: [-0.5344, 0.1493], at: [0, 1] }, { y: -0.0714, top: [-0.5294, 0.1323], bot: [-0.4826, -0.0267], at: [1, 1] },
];
const WIDTH = 0.1683, HZ = 10; // ponytail: all four pictures are one 1024 px texture, uploaded 10 times a second (4 MB each); draw at 5 Hz if the iPad stutters

export interface GlassEnv { oatC: number; utcSec: number; dest: string }

export class GlassCockpit {
  private prim: Cesium.Primitive; private mat: Cesium.Material; private cv: HTMLCanvasElement[]; private flip = 0; private last = 0;
  constructor(private scene: Cesium.Scene) {
    this.cv = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: 2 * N, height: 2 * N })); // two in turn: Cesium uploads only a new canvas object
    this.mat = Cesium.Material.fromType('Image', { image: this.cv[0] });
    const pos: number[] = [], st: number[] = [], nor: number[] = [], idx: number[] = [];
    SCREENS.forEach((s, i) => {
      const len = Math.hypot(s.bot[0] - s.top[0], s.bot[1] - s.top[1]), nx = (s.top[1] - s.bot[1]) / len, nz = (s.bot[0] - s.top[0]) / len, d = 0.003; // toward the pilot: aft and up
      const c = (p: [number, number], y: number) => body(p[0] + nx * d, y, p[1] + nz * d);
      pos.push(...c(s.bot, s.y), ...c(s.bot, s.y + WIDTH), ...c(s.top, s.y + WIDTH), ...c(s.top, s.y));
      const u = s.at[0] / 2, v = (1 - s.at[1]) / 2; // the canvas is flipped on upload: row 0 is the top half
      st.push(u, v, u + 0.5, v, u + 0.5, v + 0.5, u, v + 0.5);
      for (let k = 0; k < 4; k++) nor.push(-nx, 0, -nz);
      idx.push(...[0, 1, 2, 0, 2, 3].map(k => k + i * 4));
    });
    const attr = (n: number, values: Float32Array | Float64Array, t: Cesium.ComponentDatatype) => new Cesium.GeometryAttribute({ componentDatatype: t, componentsPerAttribute: n, values });
    const geometry = new Cesium.Geometry({ attributes: { position: attr(3, new Float64Array(pos), Cesium.ComponentDatatype.DOUBLE), normal: attr(3, new Float32Array(nor), Cesium.ComponentDatatype.FLOAT),
      st: attr(2, new Float32Array(st), Cesium.ComponentDatatype.FLOAT) } as unknown as Cesium.GeometryAttributes, indices: new Uint16Array(idx), primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices(pos) });
    // flat: screens make their own light, so they look the same day and night.
    this.prim = scene.primitives.add(new Cesium.Primitive({ asynchronous: false, geometryInstances: new Cesium.GeometryInstance({ geometry }),
      appearance: new Cesium.MaterialAppearance({ material: this.mat, flat: true, translucent: false, closed: false, materialSupport: Cesium.MaterialAppearance.MaterialSupport.TEXTURED }) }));
  }
  update(matrix: Cesium.Matrix4, show: boolean, m: FlightModel, ap: Autopilot, env: () => GlassEnv) {
    this.prim.show = show; if (!show) return;
    Cesium.Matrix4.clone(matrix, this.prim.modelMatrix);
    const now = performance.now(); if (now - this.last < 1000 / HZ) return;
    this.last = now; this.flip ^= 1;
    const c = this.cv[this.flip].getContext('2d')!, e = env();
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#05070a'; c.fillRect(0, 0, 2 * N, 2 * N);
    ([[0, 0, pfd], [1, 0, nd], [0, 1, engines], [1, 1, systems]] as const).forEach(([x, y, draw]) => {
      c.save(); c.setTransform(S, 0, 0, S, x * N, y * N); c.beginPath(); c.rect(0, 0, 500, 500); c.clip(); draw(c, m, ap, e); c.restore();
    });
    this.mat.uniforms.image = this.cv[this.flip];
  }
  destroy() { this.scene.primitives.remove(this.prim); }
}

type C = CanvasRenderingContext2D;
function txt(c: C, s: string, x: number, y: number, size: number, color = '#fff', align: CanvasTextAlign = 'left') {
  c.font = `600 ${size}px ui-monospace, Menlo, monospace`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
}
const line = (c: C, color: string, w: number, ...p: [number, number][]) => { c.strokeStyle = color; c.lineWidth = w; c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };
const deg3 = (d: number) => String(Math.round((d % 360 + 360) % 360) || 360).padStart(3, '0');

// Primary flight display. Every picture is drawn in a 500 x 500 box.
function pfd(c: C, m: FlightModel, ap: Autopilot) {
  const e = eulerFromQ(m.q), o = m.out, ias = o.ias * KT, alt = (m.h + m.mslOffset) * FT, cy = 240, half = 150, vs = o.vsMps * FPM;
  // Autopilot modes along the top: speed, vertical, lateral, engaged.
  txt(c, ap.spd !== null ? 'SPEED' : '', 62, 24, 20, GRN, 'center'); txt(c, ap.gsOn ? 'G/S' : ap.alt !== null ? 'ALT' : '', 185, 24, 20, GRN, 'center');
  txt(c, ap.app ? 'LOC' : ap.hdg !== null ? 'HDG' : '', 310, 24, 20, GRN, 'center'); txt(c, ap.on ? 'AP1' : '', 440, 24, 20, '#fff', 'center');
  if (ap.app && !ap.gsOn) txt(c, 'G/S', 185, 50, 18, CYN, 'center');
  adi(c, 245, cy, 135, e.theta, e.phi);
  if (ap.ils) needles(c, 245, cy, 135, deviation(ap.ils, m.lat * DEG, m.lon * DEG, m.h + m.mslOffset));
  if (!m.onGround && o.aglM * FT < 2500) txt(c, String(Math.max(0, Math.round((o.aglM - m.cfg.gear.cgHeightM) * FT / 10) * 10)), 245, cy + 119, 24, o.aglM * FT < 400 ? AMB : GRN, 'center');
  const tape = (x: number, w: number, v: number, px: number, tick: number, lab: number, right: boolean, bug: number | null, bands: [number, number, string][] = []) => {
    c.save(); c.beginPath(); c.rect(x, cy - half, w, 2 * half); c.clip(); c.fillStyle = '#3b424c'; c.fillRect(x, cy - half, w, 2 * half);
    for (const [lo, hi, col] of bands) { c.fillStyle = col; const y0 = cy + (v - hi) * px, y1 = cy + (v - lo) * px; c.fillRect(right ? x + w - 9 : x, y0, 9, y1 - y0); }
    for (const t of tapeMarks(v, px, half + 12, tick)) {
      if (t.v < 0 && !lab) continue; const y = cy + t.y, a = right ? x + w : x, d = right ? -1 : 1;
      line(c, '#fff', 2, [a, y], [a + d * 10, y]); if (t.v % lab === 0 && t.v >= 0) txt(c, right ? String(t.v) : String(t.v / 100).padStart(3, '0'), a + d * 15, y, 20, '#fff', right ? 'right' : 'left');
    }
    if (bug !== null) { const y = Math.max(cy - half + 5, Math.min(cy + half - 5, cy + (v - bug) * px)); c.fillStyle = ap.gsOn ? MAG : CYN; c.beginPath(); const a = right ? x + w : x, d = right ? -1 : 1; c.moveTo(a + d * 14, y); c.lineTo(a, y - 9); c.lineTo(a, y + 9); c.fill(); }
    c.restore();
  };
  tape(12, 78, ias, 3.2, 10, 20, true, ap.spd !== null ? ap.spd * KT : null, [[-1000, stallIasKt(m.cfg, m.cfg.massKg, m.flapIdx), '#e04848'], [m.cfg.vmoKt, 2000, '#e04848']]);
  line(c, '#ffd21e', 4, [70, cy], [104, cy]);
  tape(400, 72, alt, 0.3, 100, 500, false, ap.alt !== null && !ap.gsOn ? ap.alt * FT : null);
  c.fillStyle = '#000'; c.fillRect(396, cy - 18, 82, 36); c.strokeStyle = '#ffd21e'; c.lineWidth = 2; c.strokeRect(396, cy - 18, 82, 36); txt(c, String(Math.round(alt / 10) * 10), 472, cy + 1, 26, GRN, 'right');
  line(c, Math.abs(vs) > 2000 ? AMB : GRN, 4, [498, cy], [478, cy - Math.max(-130, Math.min(130, vs / 15))]);
  if (Math.abs(vs) > 150) txt(c, String(Math.abs(Math.round(vs / 100))).padStart(2, '0'), 488, cy - Math.max(-140, Math.min(140, vs / 15)) + (vs > 0 ? -12 : 12), 16, GRN, 'center');
  txt(c, 'M ' + o.mach.toFixed(2).slice(1), 50, 418, 22, GRN, 'center');
  if (ap.ils) { txt(c, `${ap.ils.icao} ${ap.ils.id}`, 12, 448, 18, MAG); txt(c, 'ILS est.', 12, 472, 18, MAG); }
  // Heading strip.
  const hdg = (e.psi * DEG + 360) % 360, x0 = 245; c.save(); c.beginPath(); c.rect(120, 425, 250, 48); c.clip(); c.fillStyle = '#3b424c'; c.fillRect(120, 425, 250, 48);
  for (const t of tapeMarks(hdg, 5, 140, 5)) { const x = x0 - t.y, d = (t.v % 360 + 360) % 360; line(c, '#fff', 2, [x, 425], [x, d % 10 ? 432 : 438]); if (d % 10 === 0) txt(c, String(d / 10), x, 454, 19, '#fff', 'center'); }
  const trk = ((Math.atan2(m.vel[1], m.vel[0]) * DEG - hdg + 540) % 360) - 180; if (o.groundSpeed > 15) txt(c, '◆', x0 + trk * 5, 433, 16, GRN, 'center');
  c.restore(); line(c, '#ffd21e', 4, [x0, 412], [x0, 436]);
}

// Navigation display: arc view ahead, 20 NM (10 on an approach), airports, the runway centerline and the route to the destination.
function nd(c: C, m: FlightModel, ap: Autopilot, env: GlassEnv) {
  const lat = m.lat * DEG, lon = m.lon * DEG, hdg = eulerFromQ(m.q).psi * DEG, cx = 250, cy = 420, R = 330, o = m.out;
  const range = ap.ils && distanceKm(lat, lon, ap.ils.lat, ap.ils.lon) < 17 ? 10 : 20, px = R / (range * 1.852); // px per km
  const at = (la: number, lo: number): [number, number] => { const b = (bearingDeg(lat, lon, la, lo) - hdg) / DEG, d = distanceKm(lat, lon, la, lo) * px; return [cx + Math.sin(b) * d, cy - Math.cos(b) * d]; };
  txt(c, `GS ${(o.groundSpeed * KT).toFixed(0)}  TAS ${(o.tas * KT).toFixed(0)}`, 12, 22, 20, GRN);
  const ws = Math.hypot(o.windN, o.windE) * KT, wd = Math.atan2(-o.windE, -o.windN) * DEG; txt(c, ws < 1 ? '---/--' : `${deg3(wd)}/${ws.toFixed(0)}`, 12, 48, 20, GRN);
  c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
  c.setLineDash([8, 10]); c.strokeStyle = '#8b96a3'; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, R / 2, 0, 7); c.stroke(); c.setLineDash([]);
  const dest = AIRPORTS.find(a => a.icao === env.dest); if (dest) line(c, GRN, 3, [cx, cy], at(dest.lat, dest.lon));
  for (const a of AIRPORTS) if (Math.abs(a.lat - lat) < 0.5 && Math.abs(a.lon - lon) < 0.5) {
    for (const r of a.runways) line(c, '#fff', 4, at(r.ends[0].lat, r.ends[0].lon), at(r.ends[1].lat, r.ends[1].lon));
    const [x, y] = at(a.lat, a.lon); txt(c, '✱', x, y, 24, MAG, 'center'); txt(c, a.icao, x + 14, y - 14, 19, MAG);
  }
  if (ap.ils) { const b = (ap.ils.courseDeg + 180 - hdg) / DEG, [x, y] = at(ap.ils.lat, ap.ils.lon), L = 18.52 * px; c.setLineDash([14, 8]); line(c, MAG, 2, [x, y], [x + Math.sin(b) * L, y - Math.cos(b) * L]); c.setLineDash([]); }
  c.restore();
  c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  for (let d = 0; d < 360; d += 5) {
    const r = (d - hdg) / DEG, s = Math.sin(r), k = -Math.cos(r); if (k > -0.4) continue; const l = d % 10 ? 8 : 15;
    line(c, '#fff', 2, [cx + s * R, cy + k * R], [cx + s * (R + l), cy + k * (R + l)]); if (d % 30 === 0) txt(c, String(d / 10), cx + s * (R + 28), cy + k * (R + 28), 21, '#fff', 'center');
  }
  if (ap.hdg !== null) { const r = ap.hdg - hdg / DEG; txt(c, '▲', cx + Math.sin(r) * (R + 8), cy - Math.cos(r) * (R + 8), 18, CYN, 'center'); }
  line(c, '#ffd21e', 5, [cx, cy - R - 14], [cx, cy - R + 16]);
  line(c, '#ffd21e', 5, [cx, cy - 22], [cx, cy + 26]); line(c, '#ffd21e', 5, [cx - 24, cy], [cx + 24, cy]); line(c, '#ffd21e', 4, [cx - 9, cy + 20], [cx + 9, cy + 20]);
  txt(c, String(range / 2), cx - R / 2 * 0.72 - 16, cy - R / 2 * 0.72, 18, CYN, 'center'); txt(c, `${range} NM`, 488, 470, 18, CYN, 'right'); txt(c, 'TRUE', 488, 492, 14, DIM, 'right');
  const to = ap.ils ? { n: `${ap.ils.icao} ${ap.ils.id}`, la: ap.ils.lat, lo: ap.ils.lon } : dest ? { n: dest.icao, la: dest.lat, lo: dest.lon } : null;
  if (to) { const km = distanceKm(lat, lon, to.la, to.lo); txt(c, `${to.n}  ${deg3(bearingDeg(lat, lon, to.la, to.lo))}°`, 488, 22, 20, '#fff', 'right'); txt(c, `${(km / 1.852).toFixed(1)} NM`, 488, 48, 20, GRN, 'right'); }
}

// Engine display: thrust of each engine (the simulator has one value for both), flaps, gear, and a short memo.
function engines(c: C, m: FlightModel, ap: Autopilot) {
  const p = m.thrustFrac * 100, A0 = Math.PI * 0.75, SW = Math.PI * 1.2;
  for (const x of [130, 370]) {
    c.strokeStyle = '#fff'; c.lineWidth = 4; c.beginPath(); c.arc(x, 130, 82, A0, A0 + SW); c.stroke();
    for (let k = 0; k <= 10; k += 5) { const a = A0 + SW * k / 10; line(c, '#fff', 3, [x + Math.cos(a) * 82, 130 + Math.sin(a) * 82], [x + Math.cos(a) * 70, 130 + Math.sin(a) * 70]); txt(c, String(k), x + Math.cos(a) * 55, 130 + Math.sin(a) * 55, 17, '#fff', 'center'); }
    const t = A0 + SW * m.throttle, a = A0 + SW * m.thrustFrac; c.strokeStyle = CYN; c.lineWidth = 3; c.beginPath(); c.arc(x + Math.cos(t) * 88, 130 + Math.sin(t) * 88, 6, 0, 7); c.stroke();
    line(c, GRN, 5, [x, 130], [x + Math.cos(a) * 78, 130 + Math.sin(a) * 78]); txt(c, p.toFixed(0), x + 62, 188, 28, GRN, 'right');
  }
  txt(c, 'THRUST', 250, 112, 20, '#fff', 'center'); txt(c, '%', 250, 138, 20, CYN, 'center');
  line(c, '#fff', 2, [15, 245], [485, 245]);
  txt(c, 'FLAPS', 250, 275, 20, '#fff', 'center'); const n = m.cfg.flaps.length;
  m.cfg.flaps.forEach((f, i) => { const x = 250 + (i - (n - 1) / 2) * 75, on = i === m.flapIdx; c.fillStyle = on ? GRN : '#4a525c'; c.fillRect(x - 26, 296, 52, 8); txt(c, f.label, x, 324, 20, on ? GRN : DIM, 'center'); });
  line(c, '#fff', 2, [15, 350], [485, 350]);
  const memo: [string, string][] = [];
  if (m.out.stall) memo.push(['STALL', '#ff5a5a']); if (m.out.overspeed) memo.push(['OVERSPEED', '#ff5a5a']);
  if (ap.gsOn && !m.gearDown) memo.push(['LDG GEAR NOT DOWN', '#ff5a5a']); if (ap.gsOn && m.flapIdx < n - 1) memo.push(['FLAPS NOT FULL', AMB]);
  memo.push([m.gearDown ? 'LDG GEAR DOWN' : 'LDG GEAR UP', m.gearDown ? GRN : DIM]); if (m.autoTrim) memo.push(['AUTO TRIM', GRN]);
  if (ap.app) memo.push([m.cfg.autoland ? 'AUTOLAND' : 'APPROACH', GRN]);
  memo.slice(0, 4).forEach(([s, col], i) => txt(c, s, 25, 378 + i * 30, 22, col));
}

// Systems display: the wheel page near the ground, the cruise page above.
function systems(c: C, m: FlightModel, _ap: Autopilot, env: GlassEnv) {
  const o = m.out, low = m.gearDown, w = (x: number, y: number) => { c.fillStyle = m.gearDown ? GRN : '#4a525c'; c.beginPath(); c.moveTo(x - 24, y); c.lineTo(x + 24, y); c.lineTo(x, y + 34); c.fill(); };
  txt(c, low ? 'WHEEL' : 'CRUISE', 250, 28, 26, '#fff', 'center'); line(c, '#fff', 2, [200, 44], [300, 44]);
  if (low) { w(250, 90); w(110, 200); w(390, 200); txt(c, 'NOSE', 250, 146, 18, DIM, 'center'); txt(c, 'LEFT', 110, 256, 18, DIM, 'center'); txt(c, 'RIGHT', 390, 256, 18, DIM, 'center'); }
  else ([['ALT', `${Math.round((m.h + m.mslOffset) * FT / 10) * 10} FT`], ['MACH', o.mach.toFixed(2)], ['GS', `${(o.groundSpeed * KT).toFixed(0)} KT`], ['V/S', `${Math.round(o.vsMps * FPM / 50) * 50} FPM`]] as const)
    .forEach(([k, v], i) => { txt(c, k, 90, 100 + i * 48, 22); txt(c, v, 410, 100 + i * 48, 24, GRN, 'right'); });
  // Control surfaces do not have a page: the outside view shows them.
  line(c, '#fff', 2, [15, 400], [485, 400]);
  const t = env.utcSec, hm = `${String(Math.floor(t / 3600)).padStart(2, '0')} H ${String(Math.floor(t / 60) % 60).padStart(2, '0')}`;
  txt(c, `OAT ${env.oatC >= 0 ? '+' : ''}${env.oatC.toFixed(0)} °C`, 20, 430, 21, GRN); txt(c, `G LOAD ${o.nz.toFixed(1)}`, 20, 464, 21, GRN);
  txt(c, `${hm} UTC`, 480, 430, 21, GRN, 'right'); txt(c, `GW ${Math.round(m.cfg.massKg / 100) * 100} KG`, 480, 464, 21, GRN, 'right');
}
