import * as Cesium from 'cesium';
import { clamp } from '../flight/math';

const D = Math.PI / 180;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// Where the back of the device points, from the W3C DeviceOrientation angles (degrees). The spec's rotation is
// R = Rz(alpha) Rx(beta) Ry(gamma), device frame to Earth frame (x east, y north, z up); the camera looks out of the back of
// the screen (device -z), so the result does not depend on portrait or landscape. yaw: compass-like angle (alpha on iPad
// starts at an arbitrary heading, so only changes matter). pitch: up is positive. Both radians.
// https://www.w3.org/TR/orientation-event/#deviceorientation
export function deviceLook(alpha: number, beta: number, gamma: number): { yaw: number; pitch: number } {
  const a = alpha * D, b = beta * D, g = gamma * D;
  const ca = Math.cos(a), sa = Math.sin(a), sb = Math.sin(b), cb = Math.cos(b), sg = Math.sin(g), cg = Math.cos(g);
  const e = -(ca * sg + sa * sb * cg), n = -(sa * sg - ca * sb * cg), u = -cb * cg;
  return { yaw: Math.atan2(e, n), pitch: Math.asin(clamp(u, -1, 1)) };
}

const sQ = new Cesium.Quaternion(), sM = new Cesium.Matrix3(), sRight = new Cesium.Cartesian3();
const oDir = new Cesium.Cartesian3(), oUp = new Cesium.Cartesian3();

// Looking around in the cockpit and window seat views: drag with the mouse or a finger, or turn the iPad (device mode).
// yaw > 0 looks right, pitch > 0 looks up. Double-click or double-tap looks straight ahead again.
class Look {
  yaw = 0; pitch = 0; active = false; device = false;
  private dragYaw = 0; private dragPitch = 0; private devYaw = 0; private devPitch = 0; private y0 = 0; private p0 = 0; private fresh = true;
  private drag: { id: number; x: number; y: number } | null = null;

  attach(el: HTMLElement) {
    el.addEventListener('pointerdown', e => { if (this.active) this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointermove', e => {
      const d = this.drag; if (!d || d.id !== e.pointerId || !this.active) return;
      this.dragYaw = clamp(this.dragYaw - (e.clientX - d.x) * 0.25 * D, -170 * D, 170 * D);
      this.dragPitch = clamp(this.dragPitch + (e.clientY - d.y) * 0.25 * D, -70 * D, 70 * D);
      d.x = e.clientX; d.y = e.clientY; this.sum();
    });
    const end = () => { this.drag = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => this.reset());
  }

  reset() { this.dragYaw = this.dragPitch = 0; this.y0 = this.devYaw; this.p0 = this.devPitch; this.sum(); }
  private sum() {
    const dy = this.device ? wrap(this.devYaw - this.y0) : 0, dp = this.device ? this.devPitch - this.p0 : 0;
    // Turning the device to the right raises the compass-like yaw, so it adds directly.
    this.yaw = clamp(this.dragYaw + dy, -170 * D, 170 * D);
    this.pitch = clamp(this.dragPitch + dp, -80 * D, 80 * D);
  }

  // Ask for motion permission (iPad Safari shows a prompt; must run inside a tap) and follow the device.
  async enableDevice(): Promise<boolean> {
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE.requestPermission === 'function') {
      try { if ((await DOE.requestPermission()) !== 'granted') return false; } catch { return false; }
    }
    if (!('DeviceOrientationEvent' in window)) return false;
    addEventListener('deviceorientation', this.onOrient);
    this.device = true; this.fresh = true;
    return true;
  }
  disableDevice() { removeEventListener('deviceorientation', this.onOrient); this.device = false; this.sum(); }

  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const l = deviceLook(e.alpha, e.beta, e.gamma);
    this.devYaw = l.yaw; this.devPitch = l.pitch;
    if (this.fresh) { this.fresh = false; this.y0 = l.yaw; this.p0 = l.pitch; } // the first reading is straight ahead
    this.sum();
  };

  // Turn a view (direction and up, unit vectors) by the look angles. Returns scratch vectors, valid until the next call.
  apply(dir: Cesium.Cartesian3, up: Cesium.Cartesian3) {
    const C = Cesium.Cartesian3;
    if (this.yaw === 0 && this.pitch === 0) return { dir, up };
    Cesium.Matrix3.fromQuaternion(Cesium.Quaternion.fromAxisAngle(up, -this.yaw, sQ), sM);
    Cesium.Matrix3.multiplyByVector(sM, dir, oDir);
    const right = C.normalize(C.cross(oDir, up, sRight), sRight);
    Cesium.Matrix3.fromQuaternion(Cesium.Quaternion.fromAxisAngle(right, this.pitch, sQ), sM);
    Cesium.Matrix3.multiplyByVector(sM, oDir, oDir);
    Cesium.Matrix3.multiplyByVector(sM, up, oUp);
    return { dir: oDir, up: oUp };
  }
}
export const look = new Look();
