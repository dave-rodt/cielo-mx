// Small vector and quaternion helpers. Frames: NED = north, east, down. Body = x forward, y right, z down.
export type V3 = [number, number, number];
export type Q = [number, number, number, number]; // w, x, y, z. Rotates body vectors into NED.

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export function qMul(a: Q, b: Q): Q {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
export function qNormalize(q: Q): Q { const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; }

// Body -> NED.
export function qRotate(q: Q, v: V3): V3 {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
// NED -> body.
export const qRotateInv = (q: Q, v: V3): V3 => qRotate([q[0], -q[1], -q[2], -q[3]], v);

// Integrate body rates (rad/s, relative to NED) over dt.
export function qIntegrate(q: Q, w: V3, dt: number): Q {
  const d = qMul(q, [0, w[0], w[1], w[2]]);
  return qNormalize([q[0] + 0.5 * d[0] * dt, q[1] + 0.5 * d[1] * dt, q[2] + 0.5 * d[2] * dt, q[3] + 0.5 * d[3] * dt]);
}

// Aerospace 3-2-1 Euler angles (yaw psi, pitch theta, roll phi), radians.
export function qFromEuler(psi: number, theta: number, phi: number): Q {
  const cy = Math.cos(psi / 2), sy = Math.sin(psi / 2), cp = Math.cos(theta / 2), sp = Math.sin(theta / 2), cr = Math.cos(phi / 2), sr = Math.sin(phi / 2);
  return [cr * cp * cy + sr * sp * sy, sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy];
}
export function eulerFromQ(q: Q): { psi: number; theta: number; phi: number } {
  const [w, x, y, z] = q;
  return {
    phi: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
    theta: Math.asin(clamp(2 * (w * y - z * x), -1, 1)),
    psi: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
  };
}

// Blend from a to b (t = 0..1) along the shorter way round, then renormalize. Close to slerp for the small angles used here
// (one physics step, or a camera easing toward the aircraft).
export function qNlerp(a: Q, b: Q, t: number): Q {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -t : t, u = 1 - t;
  return qNormalize([a[0] * u + b[0] * s, a[1] * u + b[1] * s, a[2] * u + b[2] * s, a[3] * u + b[3] * s]);
}
