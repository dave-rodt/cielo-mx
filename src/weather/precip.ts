import * as Cesium from 'cesium';
import type { Precip } from './awc';
import type { V3 } from '../flight/math';

// Rain and snow: one full-screen pass drawing drops in three layers (near ones bigger and faster).
// The drops move the way they move past the camera: falling (rain about 7 m/s, snow about 1.5 m/s, ESTIMATED typical
// speeds), carried by the wind, minus the camera's own motion. At speed, drops stream outward from the point the camera
// moves toward ("rush"). Only below the lowest cloud base (precipitation falls from it). No drops on the windscreen.
// Rain streaks are darker than a bright background and lighter than a dark one, as real rain reads.
// In the cockpit, drops show only through the window: view rays between the glareshield and roof elevations, measured in the
// aircraft's frame (so it holds when looking around). Sizes, counts and colors are taste values.
const SHADER = `
uniform sampler2D colorTexture;
in vec2 v_textureCoordinates;
uniform float amount, snow, tFall, tRush, rush, light, inside, sinLo, sinHi;
uniform vec2 fall, foe, tanHalf;
uniform vec3 upEC;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// One drop per cell, present with probability dens. lx across the streak, ly along it (0..1 in the cell).
float drop(vec2 cell, vec2 l, float dens, float seed) {
  if (h21(cell + seed) > dens) return 0.0;
  float x0 = 0.2 + 0.6 * h21(cell + seed + 1.7), y0 = 0.6 * h21(cell + seed + 3.1);
  if (snow > 0.5) {
    float r = 0.07 + 0.06 * h21(cell + seed + 5.3);
    return smoothstep(r, r * 0.3, length((l - vec2(x0, y0 + 0.2)) * vec2(1.0, 3.0)));
  }
  float a = (l.y - y0) / 0.35;
  return smoothstep(0.06, 0.0, abs(l.x - x0)) * step(0.0, a) * step(a, 1.0) * sin(a * 3.14159);
}
void main() {
  vec4 col = texture(colorTexture, v_textureCoordinates);
  if (amount <= 0.0) { out_FragColor = col; return; }
  vec2 asp = vec2(czm_viewport.z / czm_viewport.w, 1.0), p = v_textureCoordinates * asp;
  vec2 side = vec2(-fall.y, fall.x);
  vec2 d = (v_textureCoordinates - foe) * asp;
  float rad = length(d), ang = atan(d.y, d.x) / 6.28318;
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i), scale = 14.0 + fi * 10.0, w = 1.0 - fi * 0.25, cellLen = snow > 0.5 ? 1.0 : 3.0;
    float dens = amount * (snow > 0.5 ? 0.35 : 0.8);
    // Falling: streaks along the fall direction.
    vec2 q = vec2(dot(p, side), dot(p, fall)) * scale;
    q.y = q.y / cellLen - tFall * (1.6 - fi * 0.3) * (snow > 0.5 ? 1.0 : 3.0) / cellLen;
    q.x += snow > 0.5 ? 0.25 * sin(tFall * 0.7 + floor(q.y) * 1.7) : 0.0;
    float af = drop(floor(q), fract(q), dens, fi * 17.0);
    // Rush: streaks along rays from the point the camera moves toward, moving out (log radius).
    vec2 r = vec2(ang * scale * 9.0, log(max(rad, 1e-3)) * scale * 0.5 / cellLen - tRush * (1.3 - fi * 0.25));
    float ar = drop(floor(r), fract(r), dens, fi * 31.0 + 7.0) * smoothstep(0.03, 0.3, rad);
    a += mix(af, ar, rush) * w;
  }
  if (inside > 0.5) {
    vec3 ray = normalize(vec3((v_textureCoordinates * 2.0 - 1.0) * tanHalf, -1.0));
    float s = dot(ray, upEC);
    a *= smoothstep(sinLo - 0.02, sinLo + 0.02, s) * (1.0 - smoothstep(sinHi - 0.02, sinHi + 0.02, s));
  }
  float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
  vec3 dc = snow > 0.5 ? vec3(0.95) * light : (lum > 0.5 ? col.rgb * 0.62 : col.rgb + vec3(0.22) * light);
  out_FragColor = vec4(mix(col.rgb, dc, clamp(a * (snow > 0.5 ? 0.85 : 0.55), 0.0, 1.0)), col.a);
}`;

export class PrecipFx {
  private stage: Cesium.PostProcessStage;
  private tFall = 0; private tRush = 0; private last = performance.now();
  private enu = new Cesium.Matrix4(); private v = new Cesium.Cartesian3(); private tmp = new Cesium.Cartesian3();
  constructor(private scene: Cesium.Scene) {
    this.stage = new Cesium.PostProcessStage({ fragmentShader: SHADER, uniforms: { amount: 0, snow: 0, tFall: 0, tRush: 0, rush: 0, light: 1,
      fall: new Cesium.Cartesian2(0, -1), foe: new Cesium.Cartesian2(0.5, 0.5), inside: 0, sinLo: -1, sinHi: 1, tanHalf: new Cesium.Cartesian2(1, 1), upEC: new Cesium.Cartesian3(0, 1, 0) } });
    this.stage.enabled = false;
    scene.postProcessStages.add(this.stage);
  }

  // precip: from the weather; belowBase: 0..1, the camera below the lowest cloud base (1) or above it (0).
  // windNE: wind at the camera [north, east] m/s; camVelNED: the camera's velocity (the aircraft's), m/s; light: 0..1 daylight.
  // cockpit: the aircraft's up direction (world) and the window's elevation span in degrees, when the camera is in the cockpit.
  update(precip: Precip | null, belowBase: number, windNE: [number, number], camVelNED: V3, light: number, cockpit: { upW: Cesium.Cartesian3; windowDeg: [number, number] } | null) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const amount = precip ? precip.intensity * belowBase * (precip.kind === 'drizzle' ? 0.6 : 1) : 0;
    this.stage.enabled = amount > 0.01;
    if (!this.stage.enabled) return;
    const u = this.stage.uniforms, cam = this.scene.camera, C = Cesium.Cartesian3, snow = precip!.kind === 'snow';
    // Drop velocity relative to the camera, NED, then world (east-north-up frame at the camera).
    const fallMs = snow ? 1.5 : precip!.kind === 'drizzle' ? 3 : 7;
    const rel: V3 = [windNE[0] - camVelNED[0], windNE[1] - camVelNED[1], fallMs - camVelNED[2]];
    Cesium.Transforms.eastNorthUpToFixedFrame(cam.positionWC, undefined, this.enu);
    const col = (i: number) => C.fromElements(this.enu[i * 4], this.enu[i * 4 + 1], this.enu[i * 4 + 2], this.tmp);
    const v = C.multiplyByScalar(col(0), rel[1], this.v);
    C.add(v, C.multiplyByScalar(col(1), rel[0], this.tmp), v);
    C.add(v, C.multiplyByScalar(col(2), -rel[2], this.tmp), v);
    const sp = C.magnitude(v) || 1, x = C.dot(v, cam.rightWC), y = C.dot(v, cam.upWC), z = C.dot(v, cam.directionWC), xy = Math.hypot(x, y);
    u.fall = xy > 0.05 * sp ? new Cesium.Cartesian2(x / xy, y / xy) : new Cesium.Cartesian2(0, -1);
    // Drops coming toward the camera at speed stream from the screen point opposite their motion.
    let rush = Math.max(0, -z / sp) * Math.min(1, Math.max(0, (sp - 10) / 30));
    if (rush > 0) {
      const src = C.add(cam.positionWC, C.multiplyByScalar(v, -1000 / sp, this.tmp), this.tmp);
      const win = Cesium.SceneTransforms.worldToWindowCoordinates(this.scene, src);
      const cv = this.scene.canvas;
      if (win) u.foe = new Cesium.Cartesian2(win.x / cv.clientWidth, 1 - win.y / cv.clientHeight); else rush = 0;
    }
    this.tFall += dt * Math.min(xy, 40) / (snow ? 1.5 : 7); this.tRush += dt * sp / 25;
    u.tFall = this.tFall % 1000; u.tRush = this.tRush % 1000;
    u.amount = amount; u.snow = snow ? 1 : 0; u.rush = rush; u.light = 0.25 + 0.75 * light;
    u.inside = cockpit ? 1 : 0;
    if (cockpit) {
      const w = cockpit.upW, f = cam.frustum as Cesium.PerspectiveFrustum, ty = Math.tan((f.fovy ?? 1) / 2);
      u.upEC = new Cesium.Cartesian3(C.dot(w, cam.rightWC), C.dot(w, cam.upWC), -C.dot(w, cam.directionWC));
      u.tanHalf = new Cesium.Cartesian2(ty * (f.aspectRatio ?? 1), ty);
      u.sinLo = Math.sin(cockpit.windowDeg[0] * Math.PI / 180); u.sinHi = Math.sin(cockpit.windowDeg[1] * Math.PI / 180);
    }
  }
}
