import * as Cesium from 'cesium';
import type { V3 } from '../flight/math';
import { puffImage } from '../weather/effects';

// Aircraft lights and tyre smoke, drawn as glowing sprites.
// Lights: positions per aircraft in aircraft.ts (body frame, from the FlightGear models). Navigation lights steady (red left,
// green right, white tail); red beacons and white strobes flash. Anti-collision flash rate must be 40 to 100 per minute
// (FAA AC 43-217, quoting 14 CFR 25/27/29.1401): 55 here; the strobes' double flash is the Airbus pattern, shown on all
// strobe-equipped aircraft (ESTIMATED timing). When they are on (taste values, close to common practice): navigation lights
// and beacons always; strobes on the runway and in the air; landing lights below 2,500 ft above ground with the gear down.
// Sizes are pixels: larger at night (glow), smaller by day.
// Tyre smoke: at touchdown, puffs at the main wheels that grow and fade in 1.6 s where they formed.
export interface LightSpec { nav: [V3, V3, V3]; strobes?: V3[]; beacons?: V3[]; landing?: V3[] }
type Kind = 'red' | 'green' | 'white' | 'strobe' | 'beacon' | 'landing';
const COLORS: Record<Kind, Cesium.Color> = {
  red: new Cesium.Color(1, 0.12, 0.08, 1), green: new Cesium.Color(0.15, 1, 0.35, 1), white: new Cesium.Color(1, 1, 0.95, 1),
  strobe: new Cesium.Color(0.95, 0.97, 1, 1), beacon: new Cesium.Color(1, 0.1, 0.05, 1), landing: new Cesium.Color(1, 0.97, 0.88, 1),
};
const SIZE: Record<Kind, [number, number]> = { red: [5, 13], green: [5, 13], white: [5, 12], strobe: [16, 30], beacon: [9, 18], landing: [12, 34] }; // day, night
const PERIOD_S = 60 / 55, SMOKE_S = 1.6;

export function glowImage(): string {
  const N = 64, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!, r = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,0.95)'); r.addColorStop(0.45, 'rgba(255,255,255,0.3)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, N, N); return c.toDataURL();
}
let glow: string | undefined, puff: string | undefined;

// cockpit: the camera is in the cockpit, where the landing lights and beacons are out of sight (only their glow on the ground
// would show, which this does not draw).
export interface LightState { night: number; strobes: boolean; landing: boolean; visible: boolean; cockpit: boolean }

export class AircraftFx {
  private bb: Cesium.BillboardCollection;
  private lights: { b: Cesium.Billboard; off: Cesium.Cartesian3; kind: Kind; phase: number }[] = [];
  private smoke: { b: Cesium.Billboard; t0: number; size: number; alpha: number; g: number }[] = [];
  private p = new Cesium.Cartesian3();
  constructor(private scene: Cesium.Scene, spec: LightSpec | undefined, private wheels: V3[], private smokeM: number) {
    glow ??= glowImage(); puff ??= puffImage();
    this.bb = scene.primitives.add(new Cesium.BillboardCollection({ scene, blendOption: Cesium.BlendOption.TRANSLUCENT }));
    const add = (pts: V3[] | undefined, kind: (i: number) => Kind, phase: (i: number) => number = () => 0) => (pts ?? []).forEach((o, i) => {
      const k = kind(i);
      this.lights.push({ off: new Cesium.Cartesian3(...o), kind: k, phase: phase(i), b: this.bb.add({ position: Cesium.Cartesian3.ZERO, image: glow, color: COLORS[k], show: false,
        // Toward the viewer, so the light's own housing does not hide it; strobes a little more, to draw over the nav light beside them.
        eyeOffset: new Cesium.Cartesian3(0, 0, k === 'strobe' ? -0.9 : -0.6),
        scaleByDistance: new Cesium.NearFarScalar(60, 1, 6000, 0.35) }) });
    });
    if (spec) {
      add(spec.nav, i => (['red', 'green', 'white'] as Kind[])[i]);
      add(spec.strobes, () => 'strobe');
      add(spec.beacons, () => 'beacon', i => i * 0.5); // top and bottom beacons alternate
      add(spec.landing, () => 'landing');
    }
  }

  // body: body frame to world (bodyFrame().matrix). nowS: seconds.
  update(body: Cesium.Matrix4, nowS: number, s: LightState) {
    for (const l of this.lights) {
      const on = s.visible && (l.kind === 'strobe' ? s.strobes : l.kind === 'landing' ? s.landing && !s.cockpit : l.kind === 'beacon' ? !s.cockpit : true);
      const t = ((nowS / PERIOD_S + l.phase) % 1) * PERIOD_S;
      const lit = l.kind === 'strobe' ? t < 0.05 || (t > 0.16 && t < 0.21) : l.kind === 'beacon' ? t < 0.15 : true;
      l.b.show = on && lit;
      if (!l.b.show) continue;
      l.b.position = Cesium.Matrix4.multiplyByPoint(body, l.off, this.p);
      const [d, n] = SIZE[l.kind]; l.b.width = l.b.height = d + (n - d) * s.night;
    }
    this.smoke = this.smoke.filter(p => {
      const a = nowS - p.t0;
      if (a > SMOKE_S) { this.bb.remove(p.b); return false; }
      p.b.width = p.b.height = p.size * (0.3 + 0.7 * (1 - Math.exp(-a / 0.35)));
      p.b.color = new Cesium.Color(p.g, p.g, p.g, a < 0 ? 0 : p.alpha * (1 - a / SMOKE_S));
      return true;
    });
  }

  // Touchdown: three puffs at each main wheel. strength 0..1 (from the ground speed: the wheels spin up from rest).
  touchdown(body: Cesium.Matrix4, nowS: number, strength: number, daylight: number) {
    for (const w of this.wheels.slice(1, 3)) for (let k = 0; k < 3; k++) {
      const pos = Cesium.Matrix4.multiplyByPoint(body, new Cesium.Cartesian3(w[0] - k * 1.2 * this.smokeM / 4, w[1], w[2] - 0.2 * this.smokeM), new Cesium.Cartesian3());
      const g = 0.86 * Math.max(0.15, daylight);
      this.smoke.push({ t0: nowS + k * 0.05, size: this.smokeM * (1 + 0.3 * k), alpha: 0.6 * strength, g,
        b: this.bb.add({ position: pos, image: puff, sizeInMeters: true, width: 0.1, height: 0.1, color: new Cesium.Color(g, g, g, 0) }) });
    }
  }

  destroy() { this.scene.primitives.remove(this.bb); }
}
