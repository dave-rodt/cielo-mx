import * as Cesium from 'cesium';
import type { Airport, Runway } from '../data/airports';
import { terrainState } from './globe';

// Runway surface, painted markings and PAPI lights for the selected airport.
// GENERIC, not surveyed: OurAirports gives only the runway ends, width and displaced thresholds, so every runway gets
// ICAO-style markings and a PAPI on the left at 300 m, whatever the real airport has. The PAPI label says "generic".
// Sources: threshold stripe count by width (4/6/8/12/16 for 18/23/30/45/60 m) from ICAO Annex 14 Vol I 5.2.4 as quoted in
// UK CAA RA3514 (https://assets.publishing.service.gov.uk/media/6062ccff8fa8f55b7245c423/RA3514_Issue_3.pdf); stripe length
// 30 m. Other sizes are APPROXIMATE (designation 18 m high, centerline 30 m dashes with 20 m gaps, aiming point and touchdown
// zone spacing after the Annex 14 pattern). PAPI settings for a 3 degree path: 3°30', 3°10', 2°50', 2°30' from the unit nearest
// the runway outward; on the path the two inner units show red and the two outer white
// (https://en.wikipedia.org/wiki/Precision_approach_path_indicator).

type P = [number, number]; // runway frame: s = meters along the runway from end 0 toward end 1, c = meters right of that direction
type Quad = [P, P, P, P];

// A painted stroke from A to B, w wide, extended w/2 past both ends so strokes join cleanly at corners.
function stroke(a: P, b: P, w: number): Quad {
  const ds = b[0] - a[0], dc = b[1] - a[1], L = Math.hypot(ds, dc) || 1, us = ds / L, uc = dc / L, h = w / 2;
  const a2: P = [a[0] - us * h, a[1] - uc * h], b2: P = [b[0] + us * h, b[1] + uc * h];
  return [[a2[0] - uc * h, a2[1] + us * h], [b2[0] - uc * h, b2[1] + us * h], [b2[0] + uc * h, b2[1] - us * h], [a2[0] + uc * h, a2[1] - us * h]];
}
const rect = (s0: number, s1: number, c0: number, c1: number): Quad => [[s0, c0], [s1, c0], [s1, c1], [s0, c1]];

// Stroke font for runway designations, in a box 1 wide and 1 tall (y = 1 is the far end, read from the approach).
const GLYPHS: Record<string, number[][]> = {
  '0': [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  '1': [[0.5, 0, 0.5, 1]],
  '2': [[0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0, 0.5, 0, 0], [0, 0, 1, 0]],
  '3': [[0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0], [0.15, 0.5, 1, 0.5]],
  '4': [[0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 1, 1, 0]],
  '5': [[1, 1, 0, 1], [0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 0.5, 1, 0], [1, 0, 0, 0]],
  '6': [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.5], [1, 0.5, 0, 0.5]],
  '7': [[0, 1, 1, 1], [1, 1, 1, 0]],
  '8': [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0, 0.5, 1, 0.5]],
  '9': [[1, 0.5, 0, 0.5], [0, 0.5, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0]],
  L: [[0, 1, 0, 0], [0, 0, 1, 0]],
  C: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
  R: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0.4, 0.5, 1, 0]],
};

export const PAPI_DIST_M = 300, PAPI_SETTINGS_DEG = [3.5, 19 / 6, 17 / 6, 2.5]; // inner (nearest the runway) to outer

// Markings for one runway end, in that end's own frame (a = meters from its runway end toward the other end, c = meters right).
function endMarkings(id: string, displacedM: number, lengthM: number, W: number): { quads: [number, number][][]; centerStart: number } {
  const q: Quad[] = [], t = displacedM; // markings start at the (possibly displaced) threshold
  // Threshold stripes: 30 m long, starting 6 m after the threshold, spread to within 3 m of each edge, gap in the middle.
  const n = W < 20 ? 4 : W < 26 ? 6 : W < 37 ? 8 : W < 52 ? 12 : 16, usable = W - 6, g = usable / (n + 1);
  for (let i = 0; i <= n; i++) if (i !== n / 2) { const c = -usable / 2 + g * (i + 0.5); q.push(rect(t + 6, t + 36, c - g * 0.28, c + g * 0.28)); }
  // Designation: letter (L, C, R) first, then the number, 12 m after the stripes.
  const h = Math.min(18, Math.max(9, W * 0.4)), gw = h / 3, sw = h / 12;
  const m = /^(\d{1,2})([LCR]?)$/.exec(id.toUpperCase());
  let row = t + 48;
  const glyph = (ch: string, c0: number) => { for (const [x0, y0, x1, y1] of GLYPHS[ch] ?? []) q.push(stroke([row + y0 * h, c0 + x0 * gw], [row + y1 * h, c0 + x1 * gw], sw)); };
  if (m) {
    if (m[2]) { glyph(m[2], -gw / 2); row += h + 6; }
    const digits = m[1].padStart(2, '0'), total = digits.length * gw + (digits.length - 1) * gw / 2;
    [...digits].forEach((d, i) => glyph(d, -total / 2 + i * 1.5 * gw));
    row += h;
  }
  // Aiming point (two wide stripes) and touchdown zone pairs, distances from the threshold by available length.
  const lda = lengthM - t, inner = Math.min(18, Math.max(6, 0.4 * W)) / 2;
  const aim = lda < 800 ? 150 : lda < 1200 ? 250 : lda < 2400 ? 300 : 400;
  const aimW = W >= 30 ? 6 : 4;
  for (const sgn of [-1, 1]) q.push(rect(t + aim, t + aim + 45, sgn * inner, sgn * (inner + aimW)));
  const pairs = lda < 900 ? 1 : lda < 1200 ? 2 : lda < 1500 ? 3 : lda < 2400 ? 4 : 6, counts = [3, 3, 2, 2, 1, 1];
  for (let k = 0; k < pairs; k++) {
    const s = t + 150 * (k + 1);
    if (Math.abs(s - aim) < 60 || s > lengthM / 2 - 30) continue; // the aiming point is there, or past mid-runway
    for (let j = 0; j < counts[k]; j++) for (const sgn of [-1, 1]) q.push(rect(s, s + 22.5, sgn * (inner + j * 4.5), sgn * (inner + j * 4.5 + 3)));
  }
  return { quads: q, centerStart: row + 12 };
}

// All markings of a runway in the end-0 frame. Pure, for the self-check.
export function runwayMarkings(r: Runway, lengthM: number): Quad[] {
  const W = r.widthM || 45;
  const e0 = endMarkings(r.ends[0].id, r.ends[0].displacedM, lengthM, W), e1 = endMarkings(r.ends[1].id, r.ends[1].displacedM, lengthM, W);
  const out: Quad[] = [...e0.quads as Quad[], ...(e1.quads as Quad[]).map(q => q.map(([a, c]) => [lengthM - a, -c]) as Quad)];
  for (let s = e0.centerStart; s + 30 <= lengthM - e1.centerStart; s += 50) out.push(rect(s, s + 30, -0.45, 0.45)); // centerline
  for (const sgn of [-1, 1]) out.push(rect(0, lengthM, sgn * (W / 2 - 1.35), sgn * (W / 2 - 0.45))); // side stripes
  return out;
}

// PAPI units per end in the end-0 frame, with the angle above which each shows white.
export function papiUnits(r: Runway, lengthM: number): { s: number; c: number; setting: number; end: 0 | 1 }[] {
  const W = r.widthM || 45, out: { s: number; c: number; setting: number; end: 0 | 1 }[] = [];
  r.ends.forEach((e, i) => PAPI_SETTINGS_DEG.forEach((setting, k) => {
    const a = e.displacedM + PAPI_DIST_M, c = -(W / 2 + 15 + 9 * k); // left of the runway as seen on approach
    out.push(i === 0 ? { s: a, c, setting, end: 0 } : { s: lengthM - a, c: -c, setting, end: 1 });
  }));
  return out;
}

// Runway lights in the end-0 frame, GENERIC like the markings: edge lights 1 m outside both edges, evenly spaced at most 60 m apart
// (ICAO Annex 14 Vol I, 9th ed. 2022, 5.3.9.6, instrument runways), and a bar of threshold/end lights across each (displaced)
// threshold, about 3 m apart (estimated). Threshold lights show green toward the approach (5.3.10.9), end lights red toward the
// runway (5.3.11.4); one fitting may serve as both (note to 5.3.11.1). Source copy: https://www.bazl.admin.ch/dam/en/sd-web/PzvzqQpFptul/an14_v1_cons.pdf
// Simplified: no approach, centerline or touchdown zone lights; edge lights all white (the yellow caution zone is optional, 5.3.9.7).
export type LightKind = 'edge' | 'bar0' | 'bar1';
export function runwayLights(r: Runway, lengthM: number): { s: number; c: number; kind: LightKind }[] {
  const W = r.widthM || 45, out: { s: number; c: number; kind: LightKind }[] = [];
  const n = Math.ceil(lengthM / 60);
  for (let i = 0; i <= n; i++) for (const sgn of [-1, 1]) out.push({ s: lengthM * i / n, c: sgn * (W / 2 + 1), kind: 'edge' });
  const m = Math.max(2, Math.round(W / 3));
  for (let j = 0; j <= m; j++) {
    const c = -W / 2 + W * j / m;
    out.push({ s: r.ends[0].displacedM, c, kind: 'bar0' }, { s: lengthM - r.ends[1].displacedM, c, kind: 'bar1' });
  }
  return out;
}
// A threshold bar shows green toward the approach (the eye is outside the runway, before that threshold) and red toward the
// runway (the eye is past it: it marks the runway end). eyeS = the eye's distance along the runway in the end-0 frame.
export const barGreen = (kind: 'bar0' | 'bar1', barS: number, eyeS: number) => kind === 'bar0' ? eyeS < barS : eyeS > barS;

// Local flat frame at a point (WGS84 radii of curvature): meters north and east per degree.
function metersPerDeg(latDeg: number): [number, number] {
  const a = 6378137, e2 = 0.00669437999014, s = Math.sin(latDeg * Math.PI / 180), w = 1 - e2 * s * s, r = Math.PI / 180;
  return [a * (1 - e2) / Math.pow(w, 1.5) * r, a / Math.sqrt(w) * Math.cos(latDeg * Math.PI / 180) * r];
}

// Converts between degrees and the end-0 runway frame. Exact at both runway ends.
export function runwayFrame(r: Runway) {
  const [e0, e1] = r.ends, [mn, me] = metersPerDeg(e0.lat);
  const n = (e1.lat - e0.lat) * mn, e = (e1.lon - e0.lon) * me, L = Math.hypot(n, e), un = n / L, ue = e / L;
  return {
    lengthM: L,
    toDeg: ([s, c]: P): P => [e0.lat + (s * un - c * ue) / mn, e0.lon + (s * ue + c * un) / me], // right of (un, ue) is (-ue, un)
    fromDeg: (lat: number, lon: number): P => { const dn = (lat - e0.lat) * mn, de = (lon - e0.lon) * me; return [dn * un + de * ue, -dn * ue + de * un]; },
  };
}

// Brightness of daylight surfaces (painted markings are not lit by Cesium): set from the sun, see setDaylight.
const PAINT = new Cesium.Color(0.92, 0.92, 0.9, 1), ASPHALT = Cesium.Color.fromCssColorString('#3b3f46');
const EDGE = Cesium.Color.fromCssColorString('#fff3d6'), GREEN = Cesium.Color.fromCssColorString('#46ff73'), RED = Cesium.Color.fromCssColorString('#ff3b30');

export class RunwayView {
  private ground = new Cesium.PrimitiveCollection();
  private paint: Cesium.Material[] = [];
  private points = new Cesium.PointPrimitiveCollection();
  private labels: Cesium.LabelCollection;
  // PAPI units (setting = angle above which the unit shows white) and runway lights (kind). frame = its runway's frame.
  private lights: { pt: Cesium.PointPrimitive; lat: number; lon: number; groundH: number | null; setting?: number; kind?: LightKind; s: number; frame: ReturnType<typeof runwayFrame> }[] = [];
  private lightsOn = false;
  private removeListener: () => void;
  private sampling = false; private retryAt = 0;
  private carto = new Cesium.Cartographic();

  constructor(private viewer: Cesium.Viewer, a: Airport) {
    const scene = viewer.scene, mats = Cesium.GroundPrimitive.supportsMaterials(scene);
    this.labels = new Cesium.LabelCollection({ scene }); // the scene is needed for labels clamped to the ground
    scene.groundPrimitives.add(this.ground); // surface first, markings after: ground primitives draw in the order added
    scene.primitives.add(this.points); scene.primitives.add(this.labels);
    const toCart = ([lat, lon]: P) => Cesium.Cartesian3.fromDegrees(lon, lat);
    const layer = (geoms: (Cesium.CorridorGeometry | Cesium.PolygonGeometry)[], color: Cesium.Color) => {
      if (!geoms.length) return;
      const material = Cesium.Material.fromType('Color', { color: color.clone() });
      if (mats) this.paint.push(material);
      this.ground.add(new Cesium.GroundPrimitive({
        classificationType: Cesium.ClassificationType.TERRAIN,
        geometryInstances: geoms.map(g => new Cesium.GeometryInstance({ geometry: g,
          attributes: mats ? undefined : { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) } })),
        appearance: mats ? new Cesium.MaterialAppearance({ material, flat: true }) : new Cesium.PerInstanceColorAppearance({ flat: true }),
      }));
    };
    const surfaces: Cesium.CorridorGeometry[] = [], marks: Cesium.PolygonGeometry[] = [];
    for (const r of a.runways) {
      const f = runwayFrame(r), W = r.widthM || 45;
      surfaces.push(new Cesium.CorridorGeometry({ positions: [toCart(f.toDeg([0, 0])), toCart(f.toDeg([f.lengthM, 0]))], width: W, cornerType: Cesium.CornerType.MITERED }));
      for (const q of runwayMarkings(r, f.lengthM)) marks.push(new Cesium.PolygonGeometry({ polygonHierarchy: new Cesium.PolygonHierarchy(q.map(p => toCart(f.toDeg(p)))) }));
      for (const u of papiUnits(r, f.lengthM)) {
        const [lat, lon] = f.toDeg([u.s, u.c]);
        this.lights.push({ lat, lon, groundH: null, setting: u.setting, s: u.s, frame: f,
          pt: this.points.add({ show: false, pixelSize: 5, color: Cesium.Color.RED, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 20_000),
            scaleByDistance: new Cesium.NearFarScalar(300, 1.8, 8000, 1) }) });
      }
      for (const l of runwayLights(r, f.lengthM)) {
        const [lat, lon] = f.toDeg([l.s, l.c]);
        this.lights.push({ lat, lon, groundH: null, kind: l.kind, s: l.s, frame: f,
          pt: this.points.add({ show: false, pixelSize: l.kind === 'edge' ? 3 : 4, color: EDGE, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 15_000),
            scaleByDistance: new Cesium.NearFarScalar(200, 2, 8000, 0.8) }) });
      }
      r.ends.forEach((e, i) => {
        const [lat, lon] = f.toDeg(i === 0 ? [e.displacedM + PAPI_DIST_M, -(W / 2 + 28)] : [f.lengthM - e.displacedM - PAPI_DIST_M, W / 2 + 28]);
        this.labels.add({ position: Cesium.Cartesian3.fromDegrees(lon, lat, (e.elevM ?? a.elevM) + 6), text: 'PAPI 3° (generic)', font: '12px system-ui',
          fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, verticalOrigin: Cesium.VerticalOrigin.BOTTOM, pixelOffset: new Cesium.Cartesian2(0, -8),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1500), disableDepthTestDistance: Number.POSITIVE_INFINITY });
        this.labels.add({ position: Cesium.Cartesian3.fromDegrees(e.lon, e.lat, (e.elevM ?? a.elevM) + 8), text: e.id, font: 'bold 16px system-ui',
          fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 20_000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY });
      });
    }
    layer(surfaces, ASPHALT); layer(marks, PAINT);
    this.removeListener = scene.preRender.addEventListener(() => this.updatePapi());
  }

  // Markings and asphalt are not lit by Cesium; dim them like the lit ground around them (see groundLight) so they do not glow at night.
  setDaylight(b: number) {
    if (this.paint.length !== 2) return;
    Cesium.Color.multiplyByScalar(ASPHALT, b, this.paint[0].uniforms.color); this.paint[0].uniforms.color.alpha = 1;
    Cesium.Color.multiplyByScalar(PAINT, b, this.paint[1].uniforms.color); this.paint[1].uniforms.color.alpha = 1;
  }

  // Runway lights burn at night and in low visibility; the PAPI is always on (as at real airports).
  setLights(on: boolean) { this.lightsOn = on; }
  setLabels(on: boolean) { this.labels.show = on; }

  // Each PAPI unit is white when the eye (the camera) is above its setting, red below. Threshold bars are green or red by the
  // side the eye is on. Needs the real ground height under each light, sampled once World Terrain is ready
  // (without terrain the ground is the globe surface, height 0).
  private updatePapi() {
    const scene = this.viewer.scene;
    if (this.lights[0]?.groundH === null) {
      const place = (i: number, h: number) => { const l = this.lights[i]; l.groundH = h; l.pt.position = Cesium.Cartesian3.fromDegrees(l.lon, l.lat, h + 1); };
      if (terrainState === 'failed') this.lights.forEach((_, i) => place(i, 0));
      else if (!this.sampling && terrainState === 'ready' && performance.now() > this.retryAt) {
        this.sampling = true;
        Cesium.sampleTerrainMostDetailed(scene.terrainProvider, this.lights.map(l => Cesium.Cartographic.fromDegrees(l.lon, l.lat)))
          .then(cs => cs.forEach((c, i) => place(i, c.height ?? 0)))
          .catch(() => { this.sampling = false; this.retryAt = performance.now() + 5000; }); // network trouble: try again in 5 s
      }
      return;
    }
    const cam = this.viewer.camera.positionWC, eye = Cesium.Cartographic.fromCartesian(cam, undefined, this.carto);
    const D = 180 / Math.PI, eyeLat = eye.latitude * D, eyeLon = eye.longitude * D;
    let lastFrame: unknown = null, eyeS = 0;
    for (const l of this.lights) {
      if (l.groundH === null) continue;
      if (l.setting !== undefined) {
        l.pt.show = true;
        const dist = Cesium.Cartesian3.distance(cam, l.pt.position);
        const angle = Math.asin(Math.max(-1, Math.min(1, (eye.height - l.groundH - 1) / Math.max(1, dist)))) * D;
        l.pt.color = angle > l.setting ? Cesium.Color.WHITE : RED;
        continue;
      }
      l.pt.show = this.lightsOn;
      if (!this.lightsOn || l.kind === 'edge') continue;
      if (l.frame !== lastFrame) { lastFrame = l.frame; eyeS = l.frame.fromDeg(eyeLat, eyeLon)[0]; }
      l.pt.color = barGreen(l.kind as 'bar0' | 'bar1', l.s, eyeS) ? GREEN : RED;
    }
  }

  destroy() {
    this.removeListener();
    const scene = this.viewer.scene;
    scene.groundPrimitives.remove(this.ground); scene.primitives.remove(this.points); scene.primitives.remove(this.labels);
  }
}
