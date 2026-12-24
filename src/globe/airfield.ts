import * as Cesium from 'cesium';
import type { Airport } from '../data/airports';
import { mulberry32 } from '../weather/turbulence';
import { terrainState } from './globe';
import { tilesReady } from './tiles';
import { runwayFrame } from './runway';

// Life on the airfield around the selected airport: painted taxi lines, blue taxiway lights at night, parked airliners, the control tower.
// Where they are is real: taxiways, stands and towers come from OpenStreetMap (ODbL), one file per airport made by scripts/build-layouts.mjs.
// Airports without a file (most outside Mexico) get none of this. What stands there is made up: a plain airliner on about 60% of the
// stands, a standard tower, lights at most 60 m apart. Off while the Google tiles are on: they show the real airfield.
interface Layout { taxi: [number, number][][]; stands: [number, number, number][]; tower: [number, number] | null }
const D = Math.PI / 180, C3 = Cesium.Cartesian3, MAX_PLANES = 70, MAX_LIGHTS = 1600;
type P3 = [number, number, number];

// Meshes in the aircraft's own frame: x forward, y left, z up, origin on the ground under the middle.
function geometry(tris: P3[]): Cesium.Geometry {
  const g = new Cesium.Geometry({ attributes: { position: new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: new Float64Array(tris.flat()) }) } as unknown as Cesium.GeometryAttributes,
    indices: new Uint16Array(tris.length).map((_, i) => i), primitiveType: Cesium.PrimitiveType.TRIANGLES, boundingSphere: Cesium.BoundingSphere.fromPoints(tris.map(p => new C3(...p))) });
  return Cesium.GeometryPipeline.computeNormal(g); // no shared corners, so every face is flat shaded
}
// A tube through rings [x, center z, radius].
function tube(rings: P3[], y = 0, n = 14): P3[] {
  const out: P3[] = [], at = ([x, z, r]: P3, k: number): P3 => [x, y + Math.sin(k / n * 2 * Math.PI) * r, z + Math.cos(k / n * 2 * Math.PI) * r];
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < n; k++) { const a = at(rings[i], k), b = at(rings[i], k + 1), c = at(rings[i + 1], k + 1), d = at(rings[i + 1], k); out.push(a, b, c, a, c, d); }
  return out;
}
// A flat tapered panel, drawn on both sides: four corners.
const panel = (a: P3, b: P3, c: P3, d: P3): P3[] => [a, b, c, a, c, d, a, c, b, a, d, c];
// Rough A320 sizes: 37.6 m long, 34 m span, 11.8 m high.
const airliner = () => {
  const body = tube([[18.4, 3.0, 0.05], [17.6, 3.1, 0.9], [16, 3.4, 1.6], [13.5, 3.6, 1.97], [-8, 3.6, 1.97], [-14, 4.2, 1.35], [-19, 4.9, 0.25]]);
  const wings = [1, -1].flatMap(s => [...panel([4.2, s * 1.6, 2.6], [-2.8, s * 1.6, 2.6], [-6.0, s * 17, 3.9], [-4.4, s * 17, 3.9]), ...panel([-13.5, s * 0.6, 4.9], [-17.4, s * 0.6, 4.9], [-18.6, s * 6.2, 5.4], [-17.2, s * 6.2, 5.4])]);
  const engines = [1, -1].flatMap(s => tube([[4.6, 1.6, 0.95], [3.5, 1.6, 1.15], [0.8, 1.6, 0.9], [-0.4, 1.6, 0.4]], s * 5.75, 10));
  const gear = [[12.6, 0], [-0.8, 3.8], [-0.8, -3.8]].flatMap(([x, y]) => [...panel([x + 0.5, y, 0], [x - 0.5, y, 0], [x - 0.3, y, 2.4], [x + 0.3, y, 2.4]), ...panel([x, y + 0.3, 0], [x, y - 0.3, 0], [x, y - 0.2, 2.4], [x, y + 0.2, 2.4])]);
  const windows = [1, -1].flatMap(s => panel([13, s * 1.99, 3.85], [-9, s * 1.99, 3.85], [-9, s * 1.97, 4.15], [13, s * 1.97, 4.15]));
  return { white: geometry([...body, ...wings]), dark: geometry([...engines, ...gear, ...windows]), tail: geometry(panel([-12.2, 0, 5.4], [-17.8, 0, 5.6], [-19.0, 0, 11.6], [-17.2, 0, 11.6])) };
};
const TAILS = ['#1f3f77', '#a8242f', '#1d6b4f', '#e0832b', '#5b2a78', '#2b8fb8', '#c9ced6']; // plain colors, no airline's livery

export class Airfield {
  private ground = new Cesium.PrimitiveCollection(); private solid = new Cesium.PrimitiveCollection(); private points = new Cesium.PointPrimitiveCollection();
  private yellow = Cesium.Material.fromType('Color', { color: Cesium.Color.fromCssColorString('#d9a514') });
  private gone = false; private lightsOn = false; private listener: () => void;
  constructor(private viewer: Cesium.Viewer, private a: Airport) {
    const s = viewer.scene;
    s.groundPrimitives.add(this.ground); s.primitives.add(this.solid); s.primitives.add(this.points);
    this.listener = s.preRender.addEventListener(() => { const on = !tilesReady(); this.ground.show = this.solid.show = on; this.points.show = on && this.lightsOn; });
    void this.load().catch(() => { /* offline: a bare airfield */ });
  }
  setLights(on: boolean) { this.lightsOn = on; }
  // The planes and the tower stay readable at night, lit a little by the apron.
  private day = 1; private solids: { id: string; css: string }[] = [];
  setDaylight(b: number) {
    if (Math.abs(b - this.day) > 0.02) { this.day = b; this.shadeSolids(); }
    Cesium.Color.multiplyByScalar(Cesium.Color.fromCssColorString('#d9a514'), b, this.yellow.uniforms.color); this.yellow.uniforms.color.alpha = 0.85; }

  private shadeSolids() {
    const p = this.solid.length ? this.solid.get(0) as Cesium.Primitive : null; if (!p?.ready) { if (p) this.day = -1; return; } // not drawn yet: try again next second
    const k = Math.max(0.42, (this.day - 0.3) / 0.7);
    for (const s of this.solids) { const a = p.getGeometryInstanceAttributes(s.id), c = Cesium.Color.fromCssColorString(s.css); if (a) a.color = Cesium.ColorGeometryInstanceAttribute.toValue(new Cesium.Color(c.red * k, c.green * k, c.blue * k, 1)); }
  }

  private async load() {
    const r = await fetch(`airports/${this.a.icao}.json`);
    if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) return; // no file for this airport (the dev server answers with the page)
    const lay = await r.json() as Layout, rnd = mulberry32([...this.a.icao].reduce((s, c) => s * 31 + c.charCodeAt(0), 7));
    while (terrainState === 'loading' && !this.gone) await new Promise(f => setTimeout(f, 300));
    if (this.gone) return;
    const frames = this.a.runways.map(rw => ({ f: runwayFrame(rw), half: (rw.widthM || 45) / 2 }));
    const clear = (lat: number, lon: number, m: number) => frames.every(({ f, half }) => { const [s, c] = f.fromDeg(lat, lon); return s < -m || s > f.lengthM + m || Math.abs(c) > half + m; });
    // No taxi paint on the runways: cut the lines where they cross one.
    const cut = lay.taxi.flatMap(g => { const out: [number, number][][] = [[]]; g.forEach((p, i) => {
      const n = g[i + 1], ok = clear(p[0], p[1], 2); if (ok) out[out.length - 1].push(p);
      if (!ok || (n && !clear((p[0] + n[0]) / 2, (p[1] + n[1]) / 2, 2))) out.push([]); }); return out.filter(l => l.length > 1); });
    const lines = cut.map(g => new Cesium.CorridorGeometry({ positions: g.map(([la, lo]) => C3.fromDegrees(lo, la)), width: 0.3, cornerType: Cesium.CornerType.BEVELED }));
    // The nearest stands to the airport's middle first, so the terminal fills before the far aprons.
    const mid = (p: number[]) => Math.hypot(p[0] - this.a.lat, (p[1] - this.a.lon) * Math.cos(this.a.lat * D));
    const parked = lay.stands.filter(p => clear(p[0], p[1], 45) && rnd() < 0.6).sort((p, q) => mid(p) - mid(q)).slice(0, MAX_PLANES);
    // Edge lights 11 m to both sides of the taxi lines.
    const lamps: [number, number][] = [], total = lay.taxi.reduce((s, g) => s + g.slice(1).reduce((t, p, i) => t + len(g[i], p), 0), 0), step = Math.max(60, 2 * total / MAX_LIGHTS);
    for (const g of lay.taxi) { let carry = step / 2;
      for (let i = 1; i < g.length; i++) { const [p, q] = [g[i - 1], g[i]], L = len(p, q), k = Math.cos(p[0] * D), n = (q[0] - p[0]) * 111195 / L, e = (q[1] - p[1]) * 111195 * k / L;
        for (; carry < L; carry += step) for (const s of [11, -11]) { const la = p[0] + (n * carry - e * s) / 111195, lo = p[1] + (e * carry + n * s) / (111195 * k); if (clear(la, lo, 4)) lamps.push([la, lo]); }
        carry -= L; } }
    const spots = [...parked.map(p => [p[0], p[1]]), ...lamps, ...(lay.tower ? [lay.tower] : [])].map(([la, lo]) => Cesium.Cartographic.fromDegrees(lo, la));
    if (terrainState === 'ready') await Cesium.sampleTerrainMostDetailed(this.viewer.scene.terrainProvider, spots); else spots.forEach(c => { c.height = 0; });
    if (this.gone) return;

    if (lines.length && Cesium.GroundPrimitive.supportsMaterials(this.viewer.scene)) this.ground.add(new Cesium.GroundPrimitive({ classificationType: Cesium.ClassificationType.TERRAIN,
      geometryInstances: lines.map(geometry => new Cesium.GeometryInstance({ geometry })), appearance: new Cesium.MaterialAppearance({ material: this.yellow, flat: true }) }));
    const at = (c: Cesium.Cartographic, hdg: number) => Cesium.Matrix4.multiplyByMatrix3(Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartographic.toCartesian(c)), Cesium.Matrix3.fromRotationZ((90 - hdg) * D), new Cesium.Matrix4());
    const solids: Cesium.GeometryInstance[] = [], shade: Cesium.GeometryInstance[] = [];
    const add = (geometry: Cesium.Geometry, modelMatrix: Cesium.Matrix4, css: string) => { const id = `af${solids.length}`; this.solids.push({ id, css });
      solids.push(new Cesium.GeometryInstance({ id, geometry, modelMatrix, attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString(css)) } })); };
    if (parked.length) {
      const mesh = airliner();
      parked.forEach((p, i) => {
        const modelMatrix = at(spots[i], p[2]), tail = TAILS[Math.floor(rnd() * TAILS.length)];
        add(mesh.white, modelMatrix, '#eef1f4'); add(mesh.dark, modelMatrix, '#4a525c'); add(mesh.tail, modelMatrix, tail);
        // The dark patch under it, as body and wings.
        for (const [pts, width] of [[[[17, 0], [-17, 0]], 4], [[[-4, 15], [0.5, 0], [-4, -15]], 4.5]] as [number[][], number][])
          shade.push(new Cesium.GeometryInstance({ geometry: new Cesium.CorridorGeometry({ width, cornerType: Cesium.CornerType.MITERED, positions: pts.map(([x, y]) => Cesium.Matrix4.multiplyByPoint(modelMatrix, new C3(x, y, 0), new C3())) }) }));
      });
      if (Cesium.GroundPrimitive.supportsMaterials(this.viewer.scene)) this.ground.add(new Cesium.GroundPrimitive({ classificationType: Cesium.ClassificationType.TERRAIN, geometryInstances: shade,
        appearance: new Cesium.MaterialAppearance({ material: Cesium.Material.fromType('Color', { color: new Cesium.Color(0.03, 0.04, 0.05, 0.42) }), flat: true }) }));
    }
    if (lay.tower) {
      const m = at(spots[spots.length - 1], 0), H = 32;
      add(geometry(tower([[0, 3.6], [H - 7, 2.8], [H - 6, 4.6], [H - 5, 4.8]])), m, '#d8d6cf'); add(geometry(tower([[H - 5, 4.6], [H - 1.6, 5.4]])), m, '#24343f');
      add(geometry(tower([[H - 1.6, 5.7], [H - 1, 5.7], [H, 0.3], [H + 5, 0.08]])), m, '#c4c7c9');
    }
    if (solids.length) this.solid.add(new Cesium.Primitive({ geometryInstances: solids, asynchronous: false, appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: false }) }));
    this.day = -1; // color them for the hour on the next call
    lamps.forEach((_, i) => { const c = spots[parked.length + i]; this.points.add({ position: C3.fromRadians(c.longitude, c.latitude, (c.height ?? 0) + 0.5), pixelSize: 3, color: Cesium.Color.fromCssColorString('#4d7dff'),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 8000), scaleByDistance: new Cesium.NearFarScalar(150, 1.7, 5000, 0.6) }); });
  }
  destroy() { this.gone = true; this.listener(); const s = this.viewer.scene; s.groundPrimitives.remove(this.ground); s.primitives.remove(this.solid); s.primitives.remove(this.points); }
}
const len = (p: [number, number], q: [number, number]) => Math.max(0.01, Math.hypot((q[0] - p[0]) * 111195, (q[1] - p[1]) * 111195 * Math.cos(p[0] * D)));
// A round tower through rings [height, radius].
const tower = (rings: [number, number][], n = 12): P3[] => { const out: P3[] = [], at = ([z, r]: [number, number], k: number): P3 => [Math.cos(k / n * 2 * Math.PI) * r, Math.sin(k / n * 2 * Math.PI) * r, z];
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < n; k++) { const a = at(rings[i], k), b = at(rings[i], k + 1), c = at(rings[i + 1], k + 1), d = at(rings[i + 1], k); out.push(a, b, c, a, c, d); } return out; };
