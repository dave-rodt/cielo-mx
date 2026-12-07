import * as Cesium from 'cesium';
import { qRotate, type Q, type V3 } from '../flight/math';

// PLACEHOLDER jet drawn from boxes and cylinders (about 150 triangles). It is not a model of a real aircraft.
// Real low-poly glTF models arrive in Phase 5. Body frame: x forward, y right, z down (up is -z).
const { Cartesian3, Matrix3, Matrix4, Color, GeometryInstance, BoxGeometry, CylinderGeometry, ColorGeometryInstanceAttribute, PerInstanceColorAppearance, Primitive } = Cesium;
const VF = PerInstanceColorAppearance.VERTEX_FORMAT;

const place = (rot: Cesium.Matrix3, x: number, y: number, z: number) => Matrix4.fromRotationTranslation(rot, new Cartesian3(x, y, z));
const col = (c: Cesium.Color) => ({ color: ColorGeometryInstanceAttribute.fromColor(c) });
const box = (dx: number, dy: number, dz: number, x: number, y: number, z: number, c: Cesium.Color, rotZ = 0) =>
  new GeometryInstance({ geometry: BoxGeometry.fromDimensions({ dimensions: new Cartesian3(dx, dy, dz), vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationZ(rotZ), x, y, z), attributes: col(c) });
// Cylinder along the body x axis. top = the +x end.
const cylX = (len: number, rTop: number, rBot: number, x: number, y: number, z: number, c: Cesium.Color) =>
  new GeometryInstance({ geometry: new CylinderGeometry({ length: len, topRadius: rTop, bottomRadius: rBot, slices: 12, vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationY(Math.PI / 2), x, y, z), attributes: col(c) });
const wheel = (x: number, y: number, z: number) =>
  new GeometryInstance({ geometry: new CylinderGeometry({ length: 0.25, topRadius: 0.3, bottomRadius: 0.3, slices: 10, vertexFormat: VF }),
    modelMatrix: place(Matrix3.fromRotationX(Math.PI / 2), x, y, z), attributes: col(Color.fromCssColorString('#222')) });

export class AircraftView {
  private airframe: Cesium.Primitive; private gear: Cesium.Primitive;
  constructor(private scene: Cesium.Scene) {
    const white = Color.fromCssColorString('#f2f4f7'), blue = Color.fromCssColorString('#1d5fd1'),
      grey = Color.fromCssColorString('#aab2bd'), dark = Color.fromCssColorString('#4a4f57');
    const app = () => new PerInstanceColorAppearance({ translucent: false, closed: true });
    this.airframe = new Primitive({ asynchronous: false, appearance: app(), geometryInstances: [
      cylX(9, 0.85, 0.85, 0, 0, 0, white),            // fuselage, x -4.5 to 4.5
      cylX(3, 0, 0.85, 6, 0, 0, blue),                // nose cone, tip at x 7.5
      cylX(3.6, 0.85, 0.2, -6.3, 0, -0.1, white),     // tail cone, ends at x -8.1
      box(2.2, 8, 0.2, -0.5, 4.1, 0.55, grey, 0.14),  // right wing (swept back)
      box(2.2, 8, 0.2, -0.5, -4.1, 0.55, grey, -0.14),// left wing
      box(2.2, 0.15, 2.8, -7.2, 0, -1.9, blue),       // tail fin
      box(1.3, 5, 0.12, -7.5, 0, -3.3, grey),         // T-tail stabilizer
      cylX(2.2, 0.4, 0.4, -5, 1.25, -0.1, dark),      // right engine
      cylX(2.2, 0.4, 0.4, -5, -1.25, -0.1, dark),     // left engine
    ] });
    this.gear = new Primitive({ asynchronous: false, appearance: app(), geometryInstances: [
      wheel(5.2, 0, 1.6), wheel(-0.9, -1.7, 1.6), wheel(-0.9, 1.7, 1.6),
      box(0.12, 0.12, 1.3, 5.2, 0, 1.0, dark), box(0.12, 0.12, 1.3, -0.9, -1.7, 1.0, dark), box(0.12, 0.12, 1.3, -0.9, 1.7, 1.0, dark),
    ] });
    scene.primitives.add(this.airframe); scene.primitives.add(this.gear);
  }
  update(m: Cesium.Matrix4, gearDown: boolean, visible: boolean) {
    this.airframe.modelMatrix = m; this.gear.modelMatrix = m;
    this.airframe.show = visible; this.gear.show = visible && gearDown;
  }
  destroy() { this.scene.primitives.remove(this.airframe); this.scene.primitives.remove(this.gear); }
}

// Body axes expressed in Earth-fixed (ECEF) coordinates, for the model matrix and cameras.
export function bodyFrame(latRad: number, lonRad: number, hM: number, q: Q) {
  const sl = Math.sin(latRad), cl = Math.cos(latRad), so = Math.sin(lonRad), co = Math.cos(lonRad);
  const east: V3 = [-so, co, 0], north: V3 = [-sl * co, -sl * so, cl], up: V3 = [cl * co, cl * so, sl];
  const toEcef = (ned: V3) => new Cartesian3(
    east[0] * ned[1] + north[0] * ned[0] - up[0] * ned[2],
    east[1] * ned[1] + north[1] * ned[0] - up[1] * ned[2],
    east[2] * ned[1] + north[2] * ned[0] - up[2] * ned[2]);
  const ex = toEcef(qRotate(q, [1, 0, 0])), ey = toEcef(qRotate(q, [0, 1, 0])), ez = toEcef(qRotate(q, [0, 0, 1]));
  const pos = Cartesian3.fromRadians(lonRad, latRad, hM);
  const matrix = Matrix4.fromArray([ex.x, ex.y, ex.z, 0, ey.x, ey.y, ey.z, 0, ez.x, ez.y, ez.z, 0, pos.x, pos.y, pos.z, 1]);
  // World position of a point given in body coordinates.
  const at = (b: V3) => new Cartesian3(pos.x + ex.x * b[0] + ey.x * b[1] + ez.x * b[2], pos.y + ex.y * b[0] + ey.y * b[1] + ez.y * b[2], pos.z + ex.z * b[0] + ey.z * b[1] + ez.z * b[2]);
  return { pos, ex, ey, ez, matrix, at };
}
