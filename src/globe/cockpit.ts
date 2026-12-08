import * as Cesium from 'cesium';
import type { AircraftConfig } from '../flight/aircraft';
import type { FlightModel } from '../flight/model';
import type { Autopilot } from '../flight/autopilot';
import { eulerFromQ } from '../flight/math';
import { Pfd, PFD_W, PFD_H, adi } from '../ui/hud';
import { box } from './aircraftView';

// A simple cockpit built in code, seen from the cockpit camera: instrument panel with live instruments, glare shield, window
// frames, roof and side walls. GENERIC and ESTIMATED: sizes are placed around each aircraft's eye point, not taken from drawings.
// Jets (side by side seats): a display in front of each seat and a center box with engine, flaps, gear and autopilot.
// WWII fighters (one seat, bubble canopy): six round gauges, no roof; the real nose and wings stay visible outside.
// Body frame: x forward, y right, z down (meters).
const { Cartesian3, Color, Primitive, PerInstanceColorAppearance, MaterialAppearance, Material } = Cesium;
const KT_MPH = 1.15078, FT = 3.28084, FPM = 196.85, DEG = 180 / Math.PI;
// Panel texture resolution: 1,024 px per meter on Retina screens (512 otherwise), at most 2,048 px wide (the A320 panel is 2.4 m).
const pxPerM = (wM: number) => Math.min(512 * Math.min(2, devicePixelRatio || 1), 2048 / wM);
const PANEL_HZ = 10;  // ponytail: the whole panel is redrawn and uploaded as one texture 10 times a second (up to 2 MB each on
                      // Retina). Cheap enough on the Mac; if the iPad shows hitches, upload only the display areas or draw at 5 Hz.

export class CockpitView {
  private frame: Cesium.Primitive; private panel: Cesium.Primitive; private mat: Cesium.Material;
  private cv: HTMLCanvasElement[]; private flip = 0; private pfd: Pfd[]; private lastDraw = 0;
  private matrix = new Cesium.Matrix4();
  private wM: number; private hM: number; private jet: boolean;
  private eyeY: number;

  constructor(private scene: Cesium.Scene, private cfg: AircraftConfig) {
    const [ex, ey, ez] = cfg.view.eye, r = cfg.shape.r;
    this.jet = !cfg.prop; this.eyeY = ey;
    const dark = Color.fromCssColorString('#1f2328'), mid = Color.fromCssColorString('#3a3f47'), wall = Color.fromCssColorString(this.jet ? '#5b6068' : '#4b5243');
    // Panel: 0.8 m ahead of the eye (jets) or 0.75 m (fighters), top 0.2 m below the eye line, so the pilot sees about 14° down
    // over the glare shield (estimated; light jets and airliners give 15-20°, WWII fighters much less because of the long nose).
    const px = ex + (this.jet ? 0.8 : 0.75), top = ez + 0.2;
    this.wM = this.jet ? Math.min(2 * r * 0.8, 2.4) : 0.8; this.hM = 0.3;
    const w = this.wM, h = this.hM, side = this.jet ? r * 0.92 : Math.max(0.42, r * 0.75);
    const parts = [
      box(0.14, w + 0.04, 0.03, px - 0.05, 0, top - 0.015, dark),                   // glare shield: a thin lip over the panel
      box(0.08, w + 0.1, h + 0.15, px + 0.05, 0, top + (h + 0.15) / 2, dark),       // panel back (under the lip, down to the knees)
    ];
    // Side walls up to the window sills. Fighters: down to the fuselage floor, as the exterior's fuselage slice around the
    // seat is hidden from the cockpit (AircraftView cut), plus a floor.
    const wTop = top - 0.025, wBot = this.jet ? top + 0.525 : r, wLen = this.jet ? 1.4 : 1.55;
    for (const s of [-1, 1]) parts.push(box(wLen, 0.06, wBot - wTop, ex + 0.1, s * side, (wTop + wBot) / 2, wall));
    if (!this.jet) parts.push(box(wLen, 2 * side, 0.05, ex + 0.1, 0, r * 0.7, dark));
    if (this.jet) {
      const roof = ez - 0.32;
      parts.push(
        box(1.2, 2 * side + 0.06, 0.05, ex - 0.25, 0, roof, wall),                 // roof
        box(0.06, 2 * side, 0.05, px - 0.45, 0, roof + 0.03, mid),                // windscreen top frame
        box(0.04, 0.04, top - roof, px - 0.2, 0, (top + roof) / 2, mid),          // center post
        ...[-1, 1].map(s => box(0.04, 0.04, top - roof, px - 0.2, s * (side - 0.04), (top + roof) / 2, mid)), // side posts
        ...[-1, 1].map(s => box(0.06, 0.05, top - roof, ex - 0.35, s * (side - 0.02), (top + roof) / 2, mid)),           // side window rear posts
      );
    } else {
      // No windscreen frame: upright boxes read as bars across the view (the real frames slant back); the canopy rails stay.
      parts.push(
        ...[-1, 1].map(s => box(1.6, 0.05, 0.05, ex - 0.3, s * side, top + 0.02, mid)),                     // canopy rails
      );
    }
    this.frame = new Primitive({ asynchronous: false, appearance: new PerInstanceColorAppearance({ closed: true }), geometryInstances: parts });

    // Panel face: one quad facing the pilot, textured with a canvas (two canvases in turn: Cesium uploads a canvas texture only
    // when the uniform gets a different canvas object, Material.js createTexture2DUpdateFunction).
    const ppm = pxPerM(w), cw = Math.round(w * ppm), ch = Math.round(h * ppm);
    this.cv = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: cw, height: ch }));
    this.pfd = this.cv.map(c => new Pfd(c.getContext('2d')!));
    this.mat = Material.fromType('Image', { image: this.cv[0] });
    const fx = px - 0.005, y0 = -w / 2, y1 = w / 2, z0 = top + h, z1 = top; // bottom and top (z down)
    const geometry = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3,
          values: new Float64Array([fx, y0, z0, fx, y1, z0, fx, y1, z1, fx, y0, z1]) }),
        normal: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 3,
          values: new Float32Array([-1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0]) }),
        st: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 2,
          values: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]) }),
      } as unknown as Cesium.GeometryAttributes,
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]), primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: Cesium.BoundingSphere.fromVertices([fx, y0, z0, fx, y1, z0, fx, y1, z1, fx, y0, z1]),
    });
    // flat: instruments are lit from behind, so they read the same by day and night.
    this.panel = new Primitive({ asynchronous: false, geometryInstances: new Cesium.GeometryInstance({ geometry }),
      appearance: new MaterialAppearance({ material: this.mat, flat: true, materialSupport: MaterialAppearance.MaterialSupport.TEXTURED }) });
    scene.primitives.add(this.frame); scene.primitives.add(this.panel);
  }

  update(m: Cesium.Matrix4, visible: boolean, model: FlightModel, ap: Autopilot) {
    Cesium.Matrix4.clone(m, this.matrix);
    this.frame.modelMatrix = this.matrix; this.panel.modelMatrix = this.matrix;
    this.frame.show = this.panel.show = visible;
    const now = performance.now();
    if (!visible || now - this.lastDraw < 1000 / PANEL_HZ) return;
    this.lastDraw = now; this.flip ^= 1;
    this.draw(this.cv[this.flip].getContext('2d')!, this.pfd[this.flip], model, ap);
    this.mat.uniforms.image = this.cv[this.flip];
  }

  private draw(c: CanvasRenderingContext2D, pfd: Pfd, m: FlightModel, ap: Autopilot) {
    const W = c.canvas.width, H = c.canvas.height, e = eulerFromQ(m.q);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = this.jet ? '#2a2e35' : '#17191b'; c.fillRect(0, 0, W, H);
    if (this.jet) {
      // A display in front of each seat (same picture as the HUD), and a center box.
      const s = H * 0.86 / PFD_H, dw = PFD_W * s;
      for (const y of [this.eyeY, -this.eyeY]) {
        const cx = (y / this.wM + 0.5) * W;
        c.fillStyle = '#000'; c.fillRect(cx - dw / 2 - 6, H * 0.04, dw + 12, H * 0.92);
        c.setTransform(s, 0, 0, s, cx - dw / 2, H * 0.07); pfd.draw(m, e, ap); c.setTransform(1, 0, 0, 1, 0, 0);
      }
      const cx = W / 2, bw = Math.min(W - 2 * ((this.eyeY / this.wM + 0.5) * W + dw / 2) - 24, H * 1.2);
      if (bw > 60) {
        c.fillStyle = '#000'; c.fillRect(cx - bw / 2, H * 0.08, bw, H * 0.84);
        c.font = `bold ${Math.round(H * 0.1)}px ui-monospace, monospace`; c.textAlign = 'left'; c.textBaseline = 'top';
        const lines: [string, string][] = [
          [`THR ${Math.round(m.throttle * 100)}%`, '#9cf09c'], [`N1  ${Math.round(m.thrustFrac * 100)}%`, '#9cf09c'],
          [`FLAPS ${m.cfg.flaps[m.flapIdx].label}`, '#fff'], [`GEAR ${m.gearDown ? 'DOWN' : 'UP'}`, m.gearDown ? '#9cf09c' : '#fff'],
          [ap.on ? 'AP ON' : 'AP OFF', ap.on ? '#e055e0' : '#9aa6b5'],
        ];
        lines.forEach(([t, col], i) => { c.fillStyle = col; c.fillText(t, cx - bw / 2 + 10, H * (0.12 + i * 0.15)); });
      }
    } else {
      // Six round gauges, WWII layout: airspeed (mph, as US fighters were marked), attitude, altimeter / power, heading, climb.
      const r = Math.min(W / 6.6, H / 4.4), xs = [W / 2 - 2.25 * r, W / 2, W / 2 + 2.25 * r], ys = [H / 2 - 1.1 * r, H / 2 + 1.1 * r];
      const ias = m.out.ias * 1.94384 * KT_MPH, alt = (m.h + m.mslOffset) * FT;
      dial(c, xs[0], ys[0], r, 'AIRSPEED', 'MPH', ias, 0, 500, 50, 100, v => String(v / 10));
      c.save(); adi(c, xs[1], ys[0], r * 0.92, e.theta, e.phi); c.restore();
      altimeter(c, xs[2], ys[0], r, alt);
      dial(c, xs[0], ys[1], r, 'POWER', '%', m.thrustFrac * 100, 0, 100, 5, 20, v => String(v));
      heading(c, xs[1], ys[1], r, ((e.psi * DEG) % 360 + 360) % 360);
      dial(c, xs[2], ys[1], r, 'CLIMB', 'x1000 FT/MIN', m.out.vsMps * FPM, -4000, 4000, 500, 1000, v => String(Math.abs(v / 1000)), -1.35 * Math.PI, 1.7 * Math.PI); // 0 at 9 o'clock, climb clockwise
    }
  }

  destroy() { this.scene.primitives.remove(this.frame); this.scene.primitives.remove(this.panel); }
}

// A round gauge: needle sweeps from `from` (radians, 0 = 12 o'clock, clockwise) over `sweep` as the value goes min..max.
function dial(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, title: string, unit: string, value: number, min: number, max: number,
  minor: number, major: number, label: (v: number) => string, from = -0.75 * Math.PI, sweep = 1.5 * Math.PI) {
  face(c, cx, cy, r);
  const ang = (v: number) => from + sweep * (Math.min(max, Math.max(min, v)) - min) / (max - min);
  c.strokeStyle = '#eee'; c.fillStyle = '#eee'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `${Math.round(r * 0.2)}px system-ui`;
  for (let v = min; v <= max + 1e-6; v += minor) {
    const a = ang(v), big = Math.abs(v % major) < 1e-6, l = big ? 0.16 : 0.08;
    c.lineWidth = big ? 2 : 1; c.beginPath(); c.moveTo(cx + Math.sin(a) * r * 0.92, cy - Math.cos(a) * r * 0.92); c.lineTo(cx + Math.sin(a) * r * (0.92 - l), cy - Math.cos(a) * r * (0.92 - l)); c.stroke();
    if (big) c.fillText(label(v), cx + Math.sin(a) * r * 0.62, cy - Math.cos(a) * r * 0.62);
  }
  c.font = `${Math.round(r * 0.13)}px system-ui`; c.fillText(title, cx, cy + r * 0.35); c.fillText(unit, cx, cy + r * 0.52);
  needle(c, cx, cy, r * 0.8, ang(value), 3);
}

// Altimeter: long hand one turn per 1,000 ft, short hand one turn per 10,000 ft. Reads the model's sea-level altitude (estimated).
function altimeter(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, ft: number) {
  face(c, cx, cy, r);
  c.fillStyle = '#eee'; c.strokeStyle = '#eee'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `${Math.round(r * 0.22)}px system-ui`;
  for (let i = 0; i < 50; i++) {
    const a = i / 50 * 2 * Math.PI, big = i % 5 === 0, l = big ? 0.16 : 0.07;
    c.lineWidth = big ? 2 : 1; c.beginPath(); c.moveTo(cx + Math.sin(a) * r * 0.92, cy - Math.cos(a) * r * 0.92); c.lineTo(cx + Math.sin(a) * r * (0.92 - l), cy - Math.cos(a) * r * (0.92 - l)); c.stroke();
    if (big) c.fillText(String(i / 5), cx + Math.sin(a) * r * 0.62, cy - Math.cos(a) * r * 0.62);
  }
  c.font = `${Math.round(r * 0.13)}px system-ui`; c.fillText('ALT', cx, cy + r * 0.35); c.fillText('FT est.', cx, cy + r * 0.52);
  const f = Math.max(0, ft);
  needle(c, cx, cy, r * 0.5, (f % 10000) / 10000 * 2 * Math.PI, 5);
  needle(c, cx, cy, r * 0.82, (f % 1000) / 1000 * 2 * Math.PI, 3);
}

// Heading (directional gyro): the card turns, the aircraft symbol and the top mark stay fixed. True heading.
function heading(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, hdg: number) {
  face(c, cx, cy, r);
  c.save(); c.translate(cx, cy); c.rotate(-hdg / DEG);
  c.fillStyle = '#eee'; c.strokeStyle = '#eee'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `bold ${Math.round(r * 0.2)}px system-ui`;
  for (let d = 0; d < 360; d += 10) {
    const a = d / DEG, big = d % 30 === 0;
    c.lineWidth = big ? 2 : 1; c.beginPath(); c.moveTo(Math.sin(a) * r * 0.92, -Math.cos(a) * r * 0.92); c.lineTo(Math.sin(a) * r * (big ? 0.76 : 0.84), -Math.cos(a) * r * (big ? 0.76 : 0.84)); c.stroke();
    if (big) { c.save(); c.translate(Math.sin(a) * r * 0.6, -Math.cos(a) * r * 0.6); c.rotate(a); c.fillText(({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[d] ?? String(d / 10), 0, 0); c.restore(); }
  }
  c.restore();
  c.strokeStyle = '#ffb020'; c.lineWidth = 3; c.beginPath(); c.moveTo(cx, cy - r * 0.95); c.lineTo(cx, cy - r * 0.72); c.stroke();
  c.beginPath(); c.moveTo(cx - r * 0.3, cy); c.lineTo(cx + r * 0.3, cy); c.moveTo(cx, cy - r * 0.2); c.lineTo(cx, cy + r * 0.3); c.stroke();
}

function face(c: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  c.fillStyle = '#0c0d0e'; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fill();
  c.strokeStyle = '#555b63'; c.lineWidth = Math.max(2, r * 0.06); c.stroke();
}
function needle(c: CanvasRenderingContext2D, cx: number, cy: number, len: number, a: number, w: number) {
  c.strokeStyle = '#f2f2f2'; c.lineWidth = w; c.lineCap = 'round';
  c.beginPath(); c.moveTo(cx - Math.sin(a) * len * 0.15, cy + Math.cos(a) * len * 0.15); c.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len); c.stroke();
  c.lineCap = 'butt'; c.fillStyle = '#888'; c.beginPath(); c.arc(cx, cy, w * 1.5, 0, 7); c.fill();
}
