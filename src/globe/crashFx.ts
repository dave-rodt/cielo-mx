import * as Cesium from 'cesium';
import type { CrashKind } from '../flight/crash';
import { mulberry32 } from '../weather/turbulence';
import { glowImage } from './aircraftFx';
import { puffImage } from '../weather/effects';

// Crash pictures: sparks, dust, fire, smoke, spray and loose pieces. Sprites that fly in a straight line, fall and fade. All made up.
type RGB = [number, number, number];
interface Bit { b: Cesium.Billboard; e: number; n: number; u: number; ve: number; vn: number; vu: number; g: number; drag: number; age: number; life: number; s0: number; s1: number; c: RGB; c1: RGB; a: number; floor: boolean }
interface Piece { p: Cesium.Primitive; e: number; n: number; u: number; ve: number; vn: number; vu: number; axis: Cesium.Cartesian3; spin: number; ang: number; half: number }
const FIRE: RGB = [1, 0.62, 0.18], EMBER: RGB = [0.75, 0.16, 0.04], SPARK: RGB = [1, 0.8, 0.4], DUST: RGB = [0.62, 0.55, 0.44], SMOKE: RGB = [0.1, 0.1, 0.1], ASH: RGB = [0.3, 0.29, 0.28], FOAM: RGB = [0.95, 0.98, 1];
const SMOKING_S = 25;
let glow: string | undefined, puff: string | undefined;

export class CrashFx {
  private bb: Cesium.BillboardCollection; private bits: Bit[] = []; private pieces: Piece[] = [];
  private frame: Cesium.Matrix4; private inv: Cesium.Matrix4; private rnd = mulberry32(11);
  private t = 0; private owed = 0; private last: Cesium.Cartesian3 | null = null; private tmp = new Cesium.Cartesian3();
  // at: the impact. size: aircraft length (m). vel: speed east and north at the impact (m/s). few: fewer sprites (Low preset). day: 0 at night to 1.
  constructor(private scene: Cesium.Scene, private kind: CrashKind, private destroyed: boolean, at: Cesium.Cartesian3, private size: number, vel: [number, number], private few: boolean, flash: boolean, body: string, private day: number) {
    glow ??= glowImage(); puff ??= puffImage();
    this.frame = Cesium.Transforms.eastNorthUpToFixedFrame(at); this.inv = Cesium.Matrix4.inverseTransformation(this.frame, new Cesium.Matrix4());
    // Not TRANSLUCENT: with that option every sprite writes depth and cuts a hard edge into the ones behind it.
    this.bb = scene.primitives.add(new Cesium.BillboardCollection({ scene, blendOption: Cesium.BlendOption.OPAQUE_AND_TRANSLUCENT }));
    const S = size, r = this.rnd, push = 0.12, n = (k: number) => few ? Math.ceil(k / 2) : k;
    const burst = (count: number, speed: number, up: number, o: Partial<Bit>, image = puff!) => {
      for (let i = 0; i < n(count); i++) { const a = r() * 6.283, v = speed * Math.sqrt(r()); this.add(image, { ve: Math.cos(a) * v + vel[0] * push, vn: Math.sin(a) * v + vel[1] * push, vu: up * (0.3 + 0.7 * r()), e: (r() - 0.5) * S * 0.3, n: (r() - 0.5) * S * 0.3, ...o }); }
    };
    if (kind === 'explode') {
      if (flash) this.add(glow, { life: 0.35, s0: S * 3, s1: S * 5, c: [1, 0.95, 0.8], c1: FIRE, a: 0.9, u: S * 0.2 });
      burst(14, S * 0.5, S * 0.9, { life: 6, s0: S * 0.3, s1: S * 1.4, c: SMOKE, c1: ASH, a: 0.75, drag: 1.1, g: -1.5 });
      burst(26, S * 0.7, S * 0.7, { life: 2.4, s0: S * 0.25, s1: S * 0.9, c: FIRE, c1: EMBER, a: 0.95, drag: 1.6, g: -2 });
      burst(12, S * 0.4, S * 0.6, { life: 1.3, s0: S * 0.3, s1: S * 0.8, c: [1, 0.85, 0.45], c1: FIRE, a: 0.8, drag: 1.6, g: -2 }, glow);
      burst(30, S * 1.3, S * 1.2, { life: 1.8, s0: S * 0.03, s1: S * 0.01, c: SPARK, c1: EMBER, a: 1, g: 9.8 }, glow);
    } else if (kind === 'splash') {
      burst(destroyed ? 44 : 26, S * 0.35, S * (destroyed ? 1.1 : 0.55), { life: 2.6, s0: S * 0.08, s1: S * 0.5, c: FOAM, c1: FOAM, a: 0.8, g: 9.8, drag: 0.3 });
    } else burst(12, S * 0.3, S * 0.12, { life: 2.6, s0: S * 0.1, s1: S * 0.5, c: DUST, c1: DUST, a: 0.55, drag: 1.2 });
    if (destroyed) for (let i = 0; i < n(16); i++) {
      const a = r() * 6.283, v = S * (0.25 + 0.6 * r()), l = S * (0.03 + 0.09 * r()), dims = new Cesium.Cartesian3(l, l * (0.3 + 0.4 * r()), 0.15 + l * 0.12 * r());
      const color = Cesium.Color.fromCssColorString(i % 3 ? '#3b3d40' : body), lit = Math.max(0.3, day); color.red *= lit; color.green *= lit; color.blue *= lit;
      this.pieces.push({ e: 0, n: 0, u: 1, ve: Math.cos(a) * v + vel[0] * 0.3, vn: Math.sin(a) * v + vel[1] * 0.3, vu: S * (0.25 + 0.5 * r()), spin: 3 + 9 * r(), ang: 0, half: dims.z / 2,
        axis: Cesium.Cartesian3.normalize(new Cesium.Cartesian3(r() - 0.5, r() - 0.5, r() - 0.5), new Cesium.Cartesian3()),
        p: scene.primitives.add(new Cesium.Primitive({ asynchronous: false, geometryInstances: new Cesium.GeometryInstance({ geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: dims, vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT }), attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) } }), appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }) })) });
    }
  }

  private add(image: string, o: Partial<Bit>) {
    const z = { e: 0, n: 0, u: 0.5, ve: 0, vn: 0, vu: 0, g: 0, drag: 0, age: 0, life: 1, s0: 1, s1: 1, c: FOAM, c1: FOAM, a: 1, floor: true, ...o };
    this.bits.push({ ...z, b: this.bb.add({ image, sizeInMeters: true, width: 0.1, height: 0.1, position: Cesium.Cartesian3.ZERO, color: Cesium.Color.TRANSPARENT, rotation: this.rnd() * 6.283 }) });
  }

  // ground: a point on the ground under the aircraft; speed (m/s) and wind (east, north; m/s).
  update(dt: number, ground: Cesium.Cartesian3, speed: number, wind: [number, number]) {
    this.t += dt;
    const S = this.size, r = this.rnd, at = Cesium.Matrix4.multiplyByPoint(this.inv, ground, new Cesium.Cartesian3()), rate = this.few ? 0.5 : 1;
    const sliding = speed > 3 && !this.destroyed, burning = this.kind === 'explode' && this.t < SMOKING_S;
    // Sparks fly along with the aircraft for a moment: they start with about half its speed, so they stream out behind it.
    const l = this.last ?? at, d0 = Math.hypot(at.x - l.x, at.y - l.y), f = d0 > 0 ? speed * 0.45 / d0 : 0, fe = (at.x - l.x) * f, fn = (at.y - l.y) * f; this.last = at;
    this.owed += dt * rate * (sliding ? 60 : burning ? 14 : 0);
    for (; this.owed >= 1; this.owed--) {
      const here = { e: at.x + (r() - 0.5) * S * 0.25, n: at.y + (r() - 0.5) * S * 0.25, u: at.z + 0.4 }, k = Math.min(1, speed / 40);
      if (burning) this.add(puff!, r() < 0.45 ? { ...here, vu: S * 0.18, life: 1.4, s0: S * 0.34, s1: S * 0.14, c: FIRE, c1: EMBER, a: 0.85 }
        : { ...here, u: at.z + S * 0.15, vu: S * 0.2, life: 8, s0: S * 0.2, s1: S * 1.1, c: SMOKE, c1: ASH, a: 0.6, drag: 0.1 });
      else if (this.kind === 'splash') this.add(puff!, { ...here, ve: (r() - 0.5) * 8, vn: (r() - 0.5) * 8, vu: 3 + 8 * k * r(), g: 9.8, life: 1.4, s0: S * 0.05, s1: S * 0.22, a: 0.7 });
      else if (r() < 0.6) this.add(glow!, { ...here, ve: fe + (r() - 0.5) * 14, vn: fn + (r() - 0.5) * 14, vu: 2 + 8 * r(), g: 9.8, life: 1.1, s0: 0.5 + S * 0.03, s1: 0.4 + S * 0.012, c: [1, 0.9, 0.55], c1: FIRE, a: k });
      else this.add(puff!, { ...here, vu: 1.2, life: 2.4, s0: S * 0.06, s1: S * 0.35, c: DUST, c1: DUST, a: 0.4 * k });
    }
    const light = Math.max(0.3, this.day);
    this.bits = this.bits.filter(p => {
      p.age += dt; const x = p.age / p.life;
      if (x >= 1) { this.bb.remove(p.b); return false; }
      const d = Math.exp(-p.drag * dt), w = 1 - Math.exp(-dt / 2); // smoke and dust pick up the wind
      p.ve *= d; p.vn *= d; p.vu = p.vu * d - p.g * dt;
      if (p.life > 2) { p.ve += (wind[0] - p.ve) * w; p.vn += (wind[1] - p.vn) * w; }
      p.e += p.ve * dt; p.n += p.vn * dt; p.u += p.vu * dt; if (p.g > 5 && p.u < at.z) p.u = at.z;
      const s = p.s0 + (p.s1 - p.s0) * (1 - (1 - x) * (1 - x)), hot = p.c1 === FIRE || p.c1 === EMBER, L = hot ? 1 : light;
      const mix = (i: number) => (p.c[i] + (p.c1[i] - p.c[i]) * x) * L;
      p.b.width = p.b.height = s; p.b.color = new Cesium.Color(mix(0), mix(1), mix(2), p.a * Math.min(1, x * 12) * (1 - (p.g > 9 && hot ? x * x * x : x)));
      p.b.position = Cesium.Matrix4.multiplyByPoint(this.frame, Cesium.Cartesian3.fromElements(p.e, p.n, p.u, this.tmp), this.tmp);
      return true;
    });
    for (const p of this.pieces) {
      const down = p.u <= at.z + p.half && p.vu <= 0;
      if (down && this.kind === 'splash') { p.u -= dt; p.ve = p.vn = 0; }
      else if (down) { p.u = at.z + p.half; p.vu = p.vu < -4 ? -p.vu * 0.3 : 0; const f = Math.exp(-3 * dt); p.ve *= f; p.vn *= f; p.spin *= f; }
      else p.vu -= 9.8 * dt;
      p.e += p.ve * dt; p.n += p.vn * dt; p.u += p.vu * dt; p.ang += p.spin * dt;
      const local = Cesium.Matrix4.fromTranslationQuaternionRotationScale(new Cesium.Cartesian3(p.e, p.n, p.u), Cesium.Quaternion.fromAxisAngle(p.axis, p.ang), new Cesium.Cartesian3(1, 1, 1));
      p.p.modelMatrix = Cesium.Matrix4.multiplyTransformation(this.frame, local, local);
    }
  }

  destroy() { this.scene.primitives.remove(this.bb); for (const p of this.pieces) this.scene.primitives.remove(p.p); }
}
