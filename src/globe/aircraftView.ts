import * as Cesium from 'cesium';
import type { Q, V3 } from '../flight/math';
import type { Shape } from '../flight/aircraft';

// PLACEHOLDER aircraft drawn from boxes and cylinders (a few hundred triangles), one outline per aircraft type (see Shape).
// Real glTF models need a download by the user (see PROGRESS.md). Body frame: x forward, y right, z down (up is -z).
const { Cartesian3, Matrix3, Matrix4, Color, GeometryInstance, BoxGeometry, CylinderGeometry, ColorGeometryInstanceAttribute, PerInstanceColorAppearance, Primitive } = Cesium;
const VF = PerInstanceColorAppearance.VERTEX_FORMAT;

const place = (rot: Cesium.Matrix3, x: number, y: number, z: number) => Matrix4.fromRotationTranslation(rot, new Cartesian3(x, y, z));
const col = (c: Cesium.Color) => ({ color: ColorGeometryInstanceAttribute.fromColor(c) });
export const box = (dx: number, dy: number, dz: number, x: number, y: number, z: number, c: Cesium.Color, rotZ = 0) =>
  new GeometryInstance({ geometry: BoxGeometry.fromDimensions({ dimensions: new Cartesian3(dx, dy, dz), vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationZ(rotZ), x, y, z), attributes: col(c) });
// Cylinder along the body x axis. top = the +x end.
const cylX = (len: number, rTop: number, rBot: number, x: number, y: number, z: number, c: Cesium.Color, slices = 12) =>
  new GeometryInstance({ geometry: new CylinderGeometry({ length: len, topRadius: rTop, bottomRadius: rBot, slices, vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationY(Math.PI / 2), x, y, z), attributes: col(c) });
const wheel = (x: number, y: number, z: number) =>
  new GeometryInstance({ geometry: new CylinderGeometry({ length: 0.25, topRadius: 0.3, bottomRadius: 0.3, slices: 10, vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationX(Math.PI / 2), x, y, z), attributes: col(Color.fromCssColorString('#222')) });

export class AircraftView {
  private airframe: Cesium.Primitive; private gear: Cesium.Primitive;
  private colors: Cesium.Color[] = []; private alpha = 1;
  // translucent: allows setAlpha (Fly Alongside fades the real flight when its data is old). Costs a little: drawn in the translucent pass.
  // cut: [x0, x1], a slice of the center fuselage drawn on its own, hidden from the cockpit so the code-built cockpit
  // (globe/cockpit.ts) shows in its place. Used for the fighters, whose real nose and wings stay visible from the cockpit.
  constructor(private scene: Cesium.Scene, sh: Shape, wheels: V3[], bodyColor = sh.body ?? '#f2f4f7', private translucent = false, cut?: [number, number]) {
    const body = Color.fromCssColorString(bodyColor), accent = Color.fromCssColorString(sh.accent),
      grey = Color.fromCssColorString('#aab2bd'), dark = Color.fromCssColorString('#4a4f57');
    const app = () => new PerInstanceColorAppearance({ translucent, closed: true });
    const L = sh.len, r = sh.r, mid = L * 0.55, nose = L * 0.17, tail = L - mid - nose; // fuselage split: nose, center, tail cone
    const xf = L / 2 - nose - mid / 2; // center section's middle (x = 0 is the center of gravity, near mid-length)
    const sw = sh.sweepDeg * Math.PI / 180, half = sh.span / 2 - r;
    const wing = (side: number) => box(sh.chord, half, Math.max(0.12, r * 0.12), sh.wingX - Math.tan(sw) * half / 2, side * (r + half / 2), sh.wingZ, grey, side * sw);
    const tx = -L / 2 + sh.chord * 0.6;
    const c0 = xf - mid / 2, c1 = xf + mid / 2, [k0, k1] = cut ?? [c1, c1];
    const parts = [
      cylX(k0 - c0, r, r, (c0 + k0) / 2, 0, 0, body),
      ...(k1 < c1 ? [cylX(c1 - k1, r, r, (k1 + c1) / 2, 0, 0, body)] : []),
      cylX(nose, sh.engines === 'nose' ? r * 0.35 : 0, r, xf + mid / 2 + nose / 2, 0, 0, sh.engines === 'nose' ? body : accent),
      cylX(tail, r, r * 0.25, xf - mid / 2 - tail / 2, 0, -r * 0.1, body),
      wing(1), wing(-1),
      box(sh.chord * 0.9, 0.15, sh.finH, tx, 0, -r - sh.finH / 2 + 0.2, accent),
      box(sh.chord * 0.55, sh.span * 0.32, 0.12, tx - 0.2, 0, sh.tTail ? -r - sh.finH + 0.3 : -r * 0.2, grey),
    ];
    if (sh.engines === 'tail') for (const y of [-1, 1]) parts.push(cylX(L * 0.14, r * 0.45, r * 0.45, -L * 0.3, y * r * 1.5, -r * 0.1, dark));
    if (sh.engines === 'wing') for (const y of [-1, 1]) parts.push(cylX(L * 0.11, r * 0.5, r * 0.45, sh.wingX + sh.chord * 0.6, y * sh.span * 0.17, sh.wingZ + r * 0.45, dark));
    parts.forEach((p, i) => { p.id = i; this.colors.push(Color.fromBytes(...(p.attributes as { color: { value: Uint8Array } }).color.value)); });
    this.airframe = new Primitive({ asynchronous: false, appearance: app(), geometryInstances: parts, shadows: Cesium.ShadowMode.ENABLED }); // sun shadow on High
    const g = wheels.flatMap(([x, y, z]) => [wheel(x, y, z - 0.3), box(0.12, 0.12, Math.max(0.2, z - 0.3 - r * 0.5), x, y, (z - 0.3 + r * 0.5) / 2, dark)]);
    this.gear = new Primitive({ asynchronous: false, appearance: app(), geometryInstances: g, shadows: Cesium.ShadowMode.ENABLED });
    // Spinning propeller: a faint disc (see-through, so the view ahead stays clear from the cockpit).
    if (sh.engines === 'nose') this.prop = new Primitive({ asynchronous: false, appearance: new PerInstanceColorAppearance({ translucent: true, closed: true }),
      geometryInstances: cylX(0.04, r * 1.9, r * 1.9, L / 2 + 0.05, 0, 0, Color.fromCssColorString('#2a2e33').withAlpha(0.1), 64) });
    if (cut) this.cut = new Primitive({ asynchronous: false, appearance: app(), geometryInstances: cylX(k1 - k0, r, r, (k0 + k1) / 2, 0, 0, body) });
    for (const p of [this.airframe, this.gear, this.prop, this.cut]) if (p) scene.primitives.add(p);
  }
  private prop: Cesium.Primitive | null = null; private cut: Cesium.Primitive | null = null;
  private matrix = new Matrix4();
  // Copies m: bodyFrame() returns one shared matrix that the next call overwrites (chase camera, other aircraft).
  // inside: seen from the cockpit. Hides the cut slice and the propeller disc (its edges read as a polygon in front of the view).
  update(m: Cesium.Matrix4, gearDown: boolean, visible: boolean, inside = false) {
    Matrix4.clone(m, this.matrix);
    this.airframe.modelMatrix = this.matrix; this.gear.modelMatrix = this.matrix;
    this.airframe.show = visible; this.gear.show = visible && gearDown;
    for (const p of [this.prop, this.cut]) if (p) { p.modelMatrix = this.matrix; p.show = visible && !inside; }
  }
  setAlpha(a: number) {
    if (!this.translucent || Math.abs(a - this.alpha) < 0.02 || !this.airframe.ready) return;
    this.alpha = a;
    this.colors.forEach((c, i) => { this.airframe.getGeometryInstanceAttributes(i).color = ColorGeometryInstanceAttribute.toValue(c.withAlpha(a)); });
  }
  destroy() { for (const p of [this.airframe, this.gear, this.prop, this.cut]) if (p) this.scene.primitives.remove(p); }
}

// Body axes expressed in Earth-fixed (ECEF) coordinates, for the model matrix and cameras.
// Returns one shared object, overwritten by the next call (no new objects per frame, so Safari has less garbage to collect).
const F = { pos: new Cartesian3(), ex: new Cartesian3(), ey: new Cartesian3(), ez: new Cartesian3(), matrix: new Matrix4(),
  // World position of a point given in body coordinates.
  at(b: V3, result = new Cartesian3()) {
    const { pos, ex, ey, ez } = F;
    return Cartesian3.fromElements(pos.x + ex.x * b[0] + ey.x * b[1] + ez.x * b[2], pos.y + ex.y * b[0] + ey.y * b[1] + ez.y * b[2],
      pos.z + ex.z * b[0] + ey.z * b[1] + ez.z * b[2], result);
  } };
export type BodyFrame = typeof F;
const MA: number[] = new Array(16).fill(0);
export function bodyFrame(latRad: number, lonRad: number, hM: number, q: Q): BodyFrame {
  const sl = Math.sin(latRad), cl = Math.cos(latRad), so = Math.sin(lonRad), co = Math.cos(lonRad);
  const [w, x, y, z] = q;
  // Columns of the body-to-NED rotation matrix are the body x, y, z axes in NED (same rotation as qRotate).
  const axis = (n: number, e: number, d: number, r: Cesium.Cartesian3) => Cartesian3.fromElements(
    -so * e - sl * co * n - cl * co * d, co * e - sl * so * n - cl * so * d, cl * n - sl * d, r);
  axis(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), F.ex);
  axis(2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), F.ey);
  axis(2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), F.ez);
  Cartesian3.fromRadians(lonRad, latRad, hM, undefined, F.pos);
  const { ex, ey, ez, pos } = F, m = MA; // column-major, like Matrix4.fromArray
  m[0] = ex.x; m[1] = ex.y; m[2] = ex.z; m[3] = 0; m[4] = ey.x; m[5] = ey.y; m[6] = ey.z; m[7] = 0;
  m[8] = ez.x; m[9] = ez.y; m[10] = ez.z; m[11] = 0; m[12] = pos.x; m[13] = pos.y; m[14] = pos.z; m[15] = 1;
  Matrix4.fromArray(m, 0, F.matrix);
  return F;
}
