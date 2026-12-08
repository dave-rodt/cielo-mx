import * as Cesium from 'cesium';

// A broken (BKN) or overcast (OVC, VV) cloud layer, drawn as a deck: two large horizontal sheets, one at the base (seen from
// below, gray) and one at the top (seen from above, white). Only the sheet facing the camera shows. Inside the layer the
// camera gets a white-out instead (see WeatherFx). The pattern is value noise fixed in the world (it drifts with the wind),
// with gaps for BKN. Thickness is ESTIMATED (600 m: stratocumulus decks are typically a few hundred meters to 1 km).
// Colors are taste values.
export const DECK_THICK_M = 600;
const NOISE_M = 5000; // size of the largest noise feature, meters

// Sheet shader. Noise: the common sine-free hash (Dave Hoskins, "Hash without Sine", MIT, https://www.shadertoy.com/view/4djSRW)
// and value noise summed over 5 octaves (0..1, roughly normal around 0.5). nn rescales it to about a standard normal, so
// coverage maps to a threshold z (probit of 1 - cover, computed on the CPU).
const SOURCE = `
float cielo_h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float cielo_vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cielo_h12(i), cielo_h12(i + vec2(1.0, 0.0)), f.x), mix(cielo_h12(i + vec2(0.0, 1.0)), cielo_h12(i + vec2(1.0, 1.0)), f.x), f.y);
}
czm_material czm_getMaterial(czm_materialInput mi) {
  czm_material m = czm_getDefaultMaterial(mi);
  vec2 p = offset + (mi.st - 0.5) * size;
  float n = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { n += a * cielo_vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  float nn = (n / 0.97 - 0.5) / 0.12;
  float d = gap > -9.0 ? smoothstep(gap - 0.35, gap + 0.45, nn) : 1.0;
  float shade = above > 0.5 ? mix(0.72, 1.06, clamp(0.5 + nn * 0.3, 0.0, 1.0)) : mix(1.1, 0.8, clamp(0.5 + nn * 0.25, 0.0, 1.0));
  float dist = length(mi.positionToEyeEC) * invVis;
  vec3 c = mix(color * shade, haze, clamp(1.0 - exp(-3.912 * dist * dist), 0.0, 1.0));
  vec2 e = abs(mi.st - 0.5) * 2.0;
  m.diffuse = c;
  m.alpha = d * (1.0 - smoothstep(0.75, 1.0, max(e.x, e.y)));
  return m;
}`;

// Inverse of the standard normal CDF (Acklam's rational approximation, relative error under 1.2e-9).
function probit(p: number): number {
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const q = Math.min(Math.max(p, 1e-9), 1 - 1e-9);
  if (q < 0.02425) { const r = Math.sqrt(-2 * Math.log(q)); return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); }
  if (q > 1 - 0.02425) return -probit(1 - q);
  const r = q - 0.5, s = r * r;
  return (((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1);
}

export class Deck {
  private sheets: { prim: Cesium.Primitive; mat: Cesium.Material }[] = [];
  // baseH, topH: ellipsoid heights (m). cover: fraction of sky covered (0.75 BKN, 1 OVC). eastM, northM: where the deck
  // center is in the fixed grid frame (meters), so the noise stays put in the world.
  constructor(private scene: Cesium.Scene, rect: Cesium.Rectangle, sizeM: [number, number], readonly baseH: number, readonly topH: number,
    cover: number, private gray: number) {
    const gap = cover >= 0.99 ? -10 : probit(1 - cover);
    for (const [h, above] of [[baseH, 0], [topH, 1]]) {
      const mat = new Cesium.Material({ fabric: { type: `CieloDeck${above}`, source: SOURCE, uniforms: {
        offset: new Cesium.Cartesian2(), size: new Cesium.Cartesian2(sizeM[0] / NOISE_M, sizeM[1] / NOISE_M), gap, above,
        color: new Cesium.Cartesian3(1, 1, 1), haze: new Cesium.Cartesian3(0.8, 0.82, 0.85), invVis: 0 } }, translucent: true });
      const prim = new Cesium.Primitive({ asynchronous: false, geometryInstances: new Cesium.GeometryInstance({
        geometry: new Cesium.RectangleGeometry({ rectangle: rect, height: h, granularity: Cesium.Math.toRadians(0.05), vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT }) }),
        appearance: new Cesium.EllipsoidSurfaceAppearance({ material: mat, flat: true, translucent: true, aboveGround: true }) }); // aboveGround: draw both faces
      scene.primitives.add(prim); this.sheets.push({ prim, mat });
    }
  }
  // offsetE, offsetN: where the deck center is in the drifting frame (meters). below, above: light on the base (mostly the
  // sky's) and on the top (the sun's); haze: fog color.
  update(offsetE: number, offsetN: number, below: number[], above: number[], haze: Cesium.Cartesian3, invVis: number) {
    this.sheets.forEach(({ mat }, i) => {
      const u = mat.uniforms, g = i ? 0.97 : this.gray / 0.75, L = i ? above : below;
      u.offset = new Cesium.Cartesian2(offsetE / NOISE_M % 256, offsetN / NOISE_M % 256);
      u.color = new Cesium.Cartesian3(L[0] * g, L[1] * g, L[2] * g); u.haze = haze; u.invVis = invVis;
    });
  }
  // Shows the sheet that faces the camera. Returns how deep the camera is inside the layer (0 outside, 1 more than 40 m in).
  show(camH: number): number {
    this.sheets[0].prim.show = camH < this.baseH; this.sheets[1].prim.show = camH > this.topH;
    return Math.max(0, Math.min(1, Math.min(camH - this.baseH, this.topH - camH) / 40));
  }
  destroy() { for (const s of this.sheets) this.scene.primitives.remove(s.prim); this.sheets = []; }
}
