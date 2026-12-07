import type { V3 } from '../flight/math';

// Small seeded random generator so tests are repeatable.
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

// Gust and turbulence velocity (NED, m/s) added to the mean wind. First-order filtered noise (Ornstein-Uhlenbeck):
// each axis has standard deviation sigma and correlation time tau. A simple stand-in for the Dryden turbulence spectrum.
export class Gusts {
  private x: V3 = [0, 0, 0];
  constructor(private rand: () => number = Math.random, public tau = 2.0) {}
  // sigma = horizontal standard deviation (m/s). Vertical is 0.7 of it.
  step(dt: number, sigma: number): V3 {
    const a = Math.exp(-dt / this.tau), b = Math.sqrt(1 - a * a);
    const s: V3 = [sigma, sigma, sigma * 0.7];
    for (let i = 0; i < 3; i++) this.x[i] = this.x[i] * a + s[i] * b * gauss(this.rand);
    return [this.x[0], this.x[1], this.x[2]];
  }
}
