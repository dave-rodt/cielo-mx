import * as Cesium from 'cesium';
import { eulerFromQ, type Q } from '../flight/math';

// Close-up ground: detail on the satellite picture, and the aircraft's shadow. Shared by the globe material (effects.ts) and the runway
// material (runway.ts), so both work on every preset, without a shadow map.
// Detail: the satellite picture is a blur from a few hundred metres down. Made-up noise in three sizes (grain, clumps, patches) darkens
// and lightens it. Each size fades with distance before it would flicker.
// Shadow: a drawn outline (body, wings, tail) from the aircraft's length and span, moved away from the sun and softer with height.
// Everything is computed in a local east-north frame whose origin moves only when the camera is 20 km away, so the pattern stays put.
const frame = { origin: null as Cesium.Cartesian3 | null, inv: new Cesium.Matrix4(), rot: new Cesium.Matrix3(), cam: new Cesium.Cartesian3() };
const tmp = new Cesium.Cartesian3();
export function localFrame(cam: Cesium.Cartesian3) {
  if (!frame.origin || Cesium.Cartesian3.distance(cam, frame.origin) > 20000) {
    frame.origin = Cesium.Cartesian3.clone(cam);
    Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(cam), frame.inv);
    Cesium.Matrix4.getMatrix3(frame.inv, frame.rot);
  }
  Cesium.Matrix4.multiplyByPoint(frame.inv, cam, frame.cam);
  return frame;
}

// The shadow: nose direction (x east, y north), center in the local frame, sizes and strength. Set once per frame by the simulator.
export const shadow = { pos: new Cesium.Cartesian2(), dir: new Cesium.Cartesian2(0, 1), size: new Cesium.Cartesian4(30, 30, 0.5, 0) }; // length, span, soft edge (m), strength
export const sun = { az: 0, el: 45 };
export function setShadowSun(azRad: number, elevDeg: number) { sun.az = azRad; sun.el = elevDeg; }
export function setShadow(pos: Cesium.Cartesian3 | null, q: Q, aglM: number, len: number, span: number) {
  const k = !pos || !Number.isFinite(aglM) ? 0 : Math.min(1, Math.max(0, (sun.el - 1) / 5)) * Math.min(1, Math.max(0, (400 - aglM) / 300));
  shadow.size.x = len; shadow.size.y = span; shadow.size.z = 0.4 + aglM * 0.02; shadow.size.w = 0.55 * k;
  if (!k || !pos || !frame.origin) { shadow.size.w = 0; return; }
  const p = Cesium.Matrix4.multiplyByPoint(frame.inv, pos, tmp), off = Math.max(0, aglM) / Math.tan(Math.max(4, sun.el) * Math.PI / 180), psi = eulerFromQ(q).psi;
  shadow.pos.x = p.x - Math.sin(sun.az) * off; shadow.pos.y = p.y - Math.cos(sun.az) * off;
  shadow.dir.x = Math.sin(psi); shadow.dir.y = Math.cos(psi);
}

// The hash is "Hash without Sine" (Dave Hoskins, MIT, https://www.shadertoy.com/view/4djSRW), as in weather/deck.ts.
export const GROUND_GLSL = `
float gd_h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gd_n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gd_h(i), gd_h(i + vec2(1.0, 0.0)), f.x), mix(gd_h(i + vec2(0.0, 1.0)), gd_h(i + vec2(1.0)), f.x), f.y) - 0.5; }
// -1..1; d = distance to the eye (m)
float gd_detail(vec2 p, float d) {
  return gd_n(p * 5.0) * 0.9 * (1.0 - smoothstep(25.0, 120.0, d)) + gd_n(p * 1.1 + 7.0) * 0.6 * (1.0 - smoothstep(120.0, 500.0, d))
    + (gd_n(p * 0.21 + 3.0) + 0.5 * gd_n(p * 0.47)) * 0.7 * (1.0 - smoothstep(500.0, 2200.0, d));
}
// Shadow of an aircraft at c pointing along dir; size = length, span, edge, strength. Swept wing and tail as tapered bars.
float gd_bar(vec2 q, float x0, float sweep, float chord, float half_, float e) {
  float r = abs(q.y), c = chord * (1.0 - 0.6 * r / half_);
  return smoothstep(-e, e, c * 0.5 - abs(q.x - (x0 - sweep * r))) * smoothstep(-e, e, half_ - r);
}
float gd_shadow(vec2 p, vec2 c, vec2 dir, vec4 size) {
  if (size.w <= 0.0) return 0.0;
  vec2 v = p - c, q = vec2(dot(v, dir), dot(v, vec2(-dir.y, dir.x))); float L = size.x, e = size.z;
  if (abs(q.x) > L || abs(q.y) > size.y) return 0.0;
  float body = smoothstep(-e, e, L * 0.052 - length(vec2(max(abs(q.x) - L * 0.44, 0.0), q.y)));
  float sw = L > 20.0 ? 0.42 : 0.03;
  float s = max(body, max(gd_bar(q, L * 0.09, sw, L * 0.17, size.y * 0.5, e), gd_bar(q, -L * 0.41, sw, L * 0.1, size.y * 0.18, e)));
  return s * size.w * (0.4 + 0.6 / (1.0 + e * 0.25));
}`;
