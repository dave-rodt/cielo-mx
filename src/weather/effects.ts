import * as Cesium from 'cesium';
import { setNight, setTileLook } from '../globe/tiles';
import type { Conditions } from './weather';
import type { CloudLayer } from './awc';
import { mulberry32 } from './turbulence';
import { windAt } from './wind';
import { GROUND_GLSL, localFrame, setShadowSun, shadow, sun as sunAt } from '../globe/ground';
import { PRESETS, type PresetName } from '../core/presets';
import { Deck, DECK_THICK_M } from './deck';

// Visual weather: fog from visibility, clouds from METAR layers (cumulus sprites for FEW and SCT, decks for BKN and OVC),
// sun from the real clock.
// FOG_GAIN: 1 = fog is 98% at the reported visibility. Raise (for example 1.3) for denser fog.
const FOG_GAIN = 1.0;
const CELL_M = 2500, M_PER_DEG = 111320, COS_LAT = Math.cos(23 * Math.PI / 180); // fixed grid scale, good enough for Mexico (14N-33N)
// Fraction of grid cells that hold a cloud. FEW = 1-2 oktas, SCT = 3-4, BKN = 5-7, OVC = 8.
const COVERAGE: Record<CloudLayer['cover'], number> = { FEW: 0.18, SCT: 0.42, BKN: 0.72, OVC: 1, VV: 1 };

// Fog brightness: 1 while the sun is above +4 degrees (the sky at the horizon stays bright until sunset), dimming down to
// -6 degrees (end of civil twilight), 0.04 at night. Taste values, matched by eye to Cesium's sky.
const fogDaylight = (sunElevDeg: number) => Math.min(1, Math.max(0.04, 0.04 + (sunElevDeg + 6) / 10 * 0.96));
// Light on flat ground, as Cesium lights the terrain (GlobeFS.glsl with vertex normals: sun factor * 0.9 + 0.3, at most 1).
// For surfaces Cesium does not light (runway paint), so they match the ground around them, day and night.
export const groundLight = (sunElevDeg: number) => Math.min(1, Math.max(0, Math.sin(sunElevDeg * Math.PI / 180)) * 0.9 + 0.3);

// Soft cloud puff (white; alpha is a radial falloff broken up by two octaves of value noise), drawn once. Taste values.
// shaded: lit from above on its bumps, for clouds; plain white for smoke.
export function puffImage(shaded = false): string {
  const N = 128, G = 17, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!, img = g.createImageData(N, N), rnd = mulberry32(7), lat = Array.from({ length: G * G }, () => rnd());
  const vn = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => lat[(b % G) * G + (a % G)];
    return (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy;
  };
  const bump = (x: number, y: number) => 0.6 * vn(x / N * 4, y / N * 4) + 0.4 * vn(x / N * 9, y / N * 9);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1, r = Math.hypot(u, v);
    const n = bump(x, y), lum = shaded ? Math.min(255, Math.max(150, 255 * (0.9 - 0.13 * v + 0.9 * (n - bump(x, Math.max(0, y - 5)))))) : 255;
    let a = Math.min(1, Math.max(0, (1 - r) * 1.7 - 0.2 + (n - 0.5) * 0.9)); a = a * a * (3 - 2 * a);
    const k = (y * N + x) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = lum; img.data[k + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0); return c.toDataURL();
}

export class WeatherFx {
  // Cumulus: each cloud is about a dozen soft sprites piled on a flat base (Cesium's CloudCollection looked speckled up close).
  private clouds: Cesium.BillboardCollection; private puff = puffImage(true);
  // Clouds drift with the wind at their altitude. Each layer keeps the distance (m) it has drifted east and north; cloud cells are
  // fixed in the drifting frame, so the same cell always gives the same cloud.
  private drift = [{ e: 0, n: 0 }, { e: 0, n: 0 }, { e: 0, n: 0 }]; private drift0 = [{ e: 0, n: 0 }, { e: 0, n: 0 }, { e: 0, n: 0 }];
  // Per sprite: layer, position in the drifting frame, shade (darker at the cloud base) and haze (0..1, by distance).
  private meta: { li: number; lat: number; lon: number; z: number; shade: number; haze: number }[] = []; private lastDriftAt = performance.now();
  private invVis = 0; private visM = 40000; sunElevDeg = 45; private fogMat: Cesium.Material;
  private key = ''; private lastPos: [number, number] = [NaN, NaN];
  // BKN and OVC layers are decks (see deck.ts). center: deck center in the grid frame (meters east, north).
  private decks: { deck: Deck; li: number; e: number; n: number }[] = []; private deckKey = '';
  // Inside a deck: a white sphere around the camera hides everything farther than 60 m (the cockpit and a chase-view
  // aircraft stay visible).
  private whiteout: Cesium.Primitive;
  private light = [1, 1, 1]; private ambient = [0.66, 0.71, 0.8]; private cloudColor = new Cesium.Color(1, 1, 1, 1); private carto = new Cesium.Cartographic();
  count = 0;

  constructor(private viewer: Cesium.Viewer) {
    this.clouds = viewer.scene.primitives.add(new Cesium.BillboardCollection({ scene: viewer.scene, blendOption: Cesium.BlendOption.OPAQUE_AND_TRANSLUCENT })); // TRANSLUCENT alone writes depth for see-through pixels, and nearer sprites cut hard-edged holes in the ones behind
    this.whiteout = viewer.scene.primitives.add(new Cesium.Primitive({ asynchronous: false, show: false,
      geometryInstances: new Cesium.GeometryInstance({ id: 'whiteout', geometry: new Cesium.EllipsoidGeometry({ radii: new Cesium.Cartesian3(60, 60, 60), vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT }),
        attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.WHITE) } }),
      appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true, closed: false }) }));
    viewer.scene.preUpdate.addEventListener(() => this.frame());
    // Fog is drawn by a material on the globe: it shades only the ground, so the aircraft and clouds stay sharp.
    // The material is blended over the imagery with alpha = fog amount (see setFog).
    this.fogMat = new Cesium.Material({ fabric: { type: 'CieloFog', uniforms: { invVis: 0, fogColor: new Cesium.Cartesian3(0.8, 0.82, 0.85),
      cam: new Cesium.Cartesian3(), rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], shPos: new Cesium.Cartesian2(), shDir: new Cesium.Cartesian2(0, 1), shSize: new Cesium.Cartesian4(30, 30, 0.5, 0) },
      // Cesium lights the globe after this material, and with terrain normals that shades slopes. Fog does not get darker on a
      // slope facing away from the sun, so divide out the same light factor Cesium applies (GlobeFS.glsl, ENABLE_VERTEX_LIGHTING,
      // with Globe defaults lambertDiffuseMultiplier 0.9 and vertexShadowDarkness 0.3).
      // The surface normal is read from column 2 of tangentToEyeMatrix. The shader text must not name the normal field directly:
      // Cesium scans material text for it (Globe.js makeShadersDirty) and then drops the material when terrain has no normals,
      // and throws while terrain is still loading.
      // Under the fog: close-up detail and the aircraft's shadow (ground.ts), as a dark or light layer of its own (color g, alpha ga).
      source: GROUND_GLSL + `czm_material czm_getMaterial(czm_materialInput materialInput) {
        czm_material m = czm_getDefaultMaterial(materialInput);
        float s = length(materialInput.positionToEyeEC) * invVis;
        m.diffuse = fogColor;
        #ifdef ENABLE_VERTEX_LIGHTING
        m.diffuse /= max(0.05, clamp(czm_getLambertDiffuse(czm_lightDirectionEC, materialInput.tangentToEyeMatrix[2]) * 0.9 + 0.3, 0.0, 1.0));
        #endif
        float fa = clamp(1.0 - exp(-3.912 * s * s), 0.0, 1.0), d = length(materialInput.positionToEyeEC);
        if (d < 2500.0) {
          vec2 p = (cam + rot * (czm_inverseViewRotation * -materialInput.positionToEyeEC)).xy;
          float n = gd_detail(p, d) * (1.0 - materialInput.waterMask), sh = gd_shadow(p, shPos, shDir, shSize);
          vec3 g = n > 0.0 ? vec3(0.78, 0.74, 0.58) : vec3(0.10, 0.12, 0.05);
          float da = min(0.42, abs(n) * 0.62), ga = 1.0 - (1.0 - da) * (1.0 - sh); g = g * da * (1.0 - sh) / max(ga, 0.001);
          float al = 1.0 - (1.0 - ga) * (1.0 - fa);
          m.diffuse = (g * ga * (1.0 - fa) + m.diffuse * fa) / max(al, 0.001); fa = al;
        }
        m.alpha = fa; return m; }` } });
    viewer.scene.globe.material = this.fogMat;
    viewer.scene.globe.enableLighting = true; // real sun position lights the globe, night side is dark
  }

  // Fog from visibility. Cesium's built-in fog was not usable: its color comes from ground-atmosphere scattering (dark navy at low
  // altitude, and the atmosphere settings do not change it), and it removes fully fogged tiles, leaving dark holes. A screen
  // post-process was also tried, but Cesium's depth texture lacks ordinary primitives (the aircraft), so it fogged the aircraft.
  // So: a material on the globe blends the ground toward a light gray fog color with
  //   fog = 1 - exp(-3.912 * (distance / visibility)^2)   (98% at the visibility distance, Koschmieder 2% contrast; clear nearby).
  // Cesium's own fog stays on only to skip loading tiles beyond 2 x visibility (renderable = false: it draws nothing).
  // The sky atmosphere is washed out (less saturated, brighter) as visibility drops, so the horizon blends with the ground fog.
  // Fog is a low layer: full strength up to H above ground, then it fades over another H. Layer depth is an ESTIMATE:
  // 1,200 m for fog (under 2 km visibility), 2,000 m for mist, 3,000 m for haze. Visibility is clamped to 300 m .. 60 km.
  setFog(visM: number, aglM: number) {
    const v = Math.min(60000, Math.max(300, visM)); this.visM = v;
    const H = v < 2000 ? 1200 : v < 5000 ? 2000 : 3000;
    const layer = Math.exp(-Math.max(0, (Number.isFinite(aglM) ? aglM : 0) - H) / H);
    this.invVis = FOG_GAIN * layer / v;
    this.fogMat.uniforms.invVis = this.invVis;
    const sky = Math.min(1, Math.max(0, 2000 * this.invVis - 0.15 * layer)); // 0 = clear sky, 1 = thick fog
    const at = this.viewer.scene.skyAtmosphere;
    if (at) { at.saturationShift = -0.8 * sky; at.brightnessShift = 0.1 * sky; }
    const f = this.viewer.scene.fog;
    f.enabled = true; f.renderable = false; f.heightFalloff = 0; f.heightScalar = 1;
    this.tint();
  }

  // Runs every frame before Cesium updates its fog (used for tile culling only). Cesium multiplies density by
  // (1 - |cos of the angle to the vertical|); divide that back out (not below 0.3).
  private frame() {
    if (this.sky) { Cesium.Matrix4.fromTranslation(this.viewer.camera.positionWC, this.sky.modelMatrix); const k = this.skyMat!.uniforms, w = this.skyWind, t = performance.now() / 1000; k.rot = Cesium.Matrix3.toArray(localFrame(this.viewer.camera.positionWC).rot); k.drift = new Cesium.Cartesian2(w[1] * t / 9000 % 512, w[0] * t / 9000 % 512); }
    if (this.dome?.show) Cesium.Matrix4.fromTranslation(this.viewer.camera.positionWC, this.dome.modelMatrix); // the dome moves with the camera
    const cam = this.viewer.camera, f = this.viewer.scene.fog, lf = localFrame(cam.positionWC), u = this.fogMat.uniforms;
    u.cam = lf.cam; u.rot = Cesium.Matrix3.toArray(lf.rot); u.shPos = shadow.pos; u.shDir = shadow.dir; u.shSize = shadow.size;
    const n = Cesium.Cartesian3.normalize(cam.positionWC, new Cesium.Cartesian3());
    const tilt = 1 - Math.abs(Cesium.Cartesian3.dot(cam.directionWC, n));
    f.density = 2.0 * this.invVis / Math.max(0.3, tilt);
    // Decks: show the sheet facing the camera; white-out inside one.
    const camH = Cesium.Cartographic.fromCartesian(cam.positionWC, undefined, this.carto)?.height ?? NaN;
    let inside = 0;
    for (const d of this.decks) inside = Math.max(inside, d.deck.show(camH));
    this.whiteout.show = inside > 0;
    if (inside > 0) {
      this.whiteout.modelMatrix = Cesium.Matrix4.fromTranslation(cam.positionWC, this.whiteout.modelMatrix);
      const a = this.whiteout.getGeometryInstanceAttributes('whiteout'), g = 0.82;
      if (a) a.color = Cesium.ColorGeometryInstanceAttribute.toValue(new Cesium.Color(this.light[0] * g, this.light[1] * g, this.light[2] * g, 0.94 * inside), a.color);
    }
  }

  // Real sun: sets the clock (Cesium lights the globe from it) and the fog color. Sun elevation uses Cesium's own sun position (error under 0.5 degrees).
  setSun(date: Date, latDeg: number, lonDeg: number) {
    this.viewer.clock.currentTime = Cesium.JulianDate.fromDate(date); this.viewer.clock.shouldAnimate = false;
    const jd = this.viewer.clock.currentTime;
    const sunI = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(jd);
    const m = Cesium.Transforms.computeTemeToPseudoFixedMatrix(jd);
    const sun = Cesium.Cartesian3.normalize(Cesium.Matrix3.multiplyByVector(m, sunI, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    const up = Cesium.Cartesian3.normalize(Cesium.Cartesian3.fromDegrees(lonDeg, latDeg, 0), new Cesium.Cartesian3());
    this.sunElevDeg = Math.asin(Math.max(-1, Math.min(1, Cesium.Cartesian3.dot(sun, up)))) * 180 / Math.PI;
    // Cesium draws the Moon as a lit ball. Near new moon (within 25 degrees of the sun) its lit side faces away from us, so it showed as a
    // black disc next to the sun (seen 2026-12-09, new moon). A real thin crescent is lost in the glare, so hide it then.
    const moon = Cesium.Cartesian3.normalize(Cesium.Matrix3.multiplyByVector(m, Cesium.Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(jd), new Cesium.Cartesian3()), new Cesium.Cartesian3());
    this.dusk(sun, up);
    const east = Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(Cesium.Cartesian3.UNIT_Z, up, new Cesium.Cartesian3()), new Cesium.Cartesian3()), north = Cesium.Cartesian3.cross(up, east, new Cesium.Cartesian3());
    setShadowSun(Math.atan2(Cesium.Cartesian3.dot(sun, east), Cesium.Cartesian3.dot(sun, north)), this.sunElevDeg);
    if (this.viewer.scene.moon) this.viewer.scene.moon.show = Math.acos(Math.min(1, Cesium.Cartesian3.dot(sun, moon))) * 180 / Math.PI > 25;
    this.tint();
  }

  // High thin cloud and horizon haze, on a dome that follows the camera. The amount of high cloud comes from Open-Meteo's model (cloud_cover_high,
  // above 8 km); its streaks are made up. The haze blends the sky at the horizon into the ground's fog color, more of it in poor visibility.
  private sky: Cesium.Primitive | null = null; private skyMat: Cesium.Material | null = null; private skyWind = [0, 0];
  private highSky(cond: Conditions) {
    if (!this.sky) {
      this.skyMat = new Cesium.Material({ translucent: true, fabric: { type: 'CieloHighSky', uniforms: { rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], drift: new Cesium.Cartesian2(), amount: 0, haze: 0, light: new Cesium.Cartesian3(1, 1, 1), hazeColor: new Cesium.Cartesian3(0.8, 0.85, 0.9) }, source: GROUND_GLSL + `
        float hs_f(vec2 p) { return gd_n(p) + 0.5 * gd_n(p * 2.1 + 5.0) + 0.27 * gd_n(p * 4.3 + 9.0) + 0.15 * gd_n(p * 8.9); }
        czm_material czm_getMaterial(czm_materialInput m) {
          czm_material o = czm_getDefaultMaterial(m);
          vec3 d = rot * normalize(czm_inverseViewRotation * -m.positionToEyeEC);
          vec2 q = mat2(0.82, 0.57, -0.57, 0.82) * (d.xy / max(d.z, 0.06) * 1.3 + drift); // on a flat layer overhead, turned so the streaks run aslant
          float wisp = hs_f(vec2(q.x * 0.55, q.y * 2.4) + 1.6 * vec2(gd_n(q * 0.9), gd_n(q * 0.9 + 31.0))), field = gd_n(q * 0.45 + 17.0) + 0.5;
          float a = smoothstep(0.55 - amount * 0.9, 1.35 - amount * 0.7, wisp + field) * (0.25 + 0.45 * amount) * smoothstep(0.05, 0.28, d.z) * step(0.01, amount);
          float h = haze * exp(-abs(d.z) * 16.0);
          float al = 1.0 - (1.0 - a) * (1.0 - h);
          o.diffuse = vec3(0.0); o.emission = czm_gammaCorrect((light * a * (1.0 - h) + hazeColor * h) / max(al, 0.001)); o.alpha = al; return o; }` } });
      this.sky = this.viewer.scene.primitives.add(new Cesium.Primitive({ asynchronous: false,
        geometryInstances: new Cesium.GeometryInstance({ id: 'highsky', geometry: new Cesium.EllipsoidGeometry({ radii: new Cesium.Cartesian3(8e5, 8e5, 8e5), vertexFormat: Cesium.MaterialAppearance.MaterialSupport.BASIC.vertexFormat }) }),
        appearance: new Cesium.MaterialAppearance({ material: this.skyMat, flat: true, translucent: true, closed: false, materialSupport: Cesium.MaterialAppearance.MaterialSupport.BASIC, renderState: { cull: { enabled: false }, depthTest: { enabled: true }, depthMask: false, blending: Cesium.BlendingState.ALPHA_BLEND } }) }), this.dome ? 1 : 0);
    }
    const u = this.skyMat!.uniforms;
    u.amount = cond.cirrusPct / 100; u.haze = Math.min(0.85, 0.3 + 6000 / this.visM); u.light = new Cesium.Cartesian3(...this.light.map(v => Math.min(1, v)) as [number, number, number]); u.hazeColor = this.fogMat.uniforms.fogColor;
    this.skyWind = windAt(cond.profile, 9000);
  }

  // Twilight. Cesium's sky goes black the moment the sun sets. So from 4 degrees above the horizon a dome of our own fades in over it:
  // orange toward the sun, a dim rose band opposite, dusk blue overhead. It darkens until the sun is 12 degrees down (nautical twilight,
  // https://www.weather.gov/fsd/twilight), then gives way to the stars. The light on the ground and the aircraft keeps a 5 degree height,
  // because Cesium lights from below once the sun is down. Colors are taste values.
  private sunLight = new Cesium.SunLight(); private duskLight = new Cesium.DirectionalLight({ direction: new Cesium.Cartesian3(1, 0, 0), intensity: 2 });
  private dome: Cesium.Primitive | null = null; private domeMat: Cesium.Material | null = null;
  private dusk(sun: Cesium.Cartesian3, up: Cesium.Cartesian3) {
    const C = Cesium.Cartesian3, scene = this.viewer.scene, e = this.sunElevDeg, sat = (v: number) => Math.min(1, Math.max(0, v)), MIN = 5;
    if (scene.skyBox) scene.skyBox.show = e < -7;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = e > -1; // fully behind the dome from 0 degrees; later it would show a day sky, lit by the raised light
    setNight(sat((1 - e) / 6));
    const flat = C.normalize(C.subtract(sun, C.multiplyByScalar(up, C.dot(sun, up), new C()), new C()), new C()), a = MIN * Math.PI / 180;
    const alpha = sat((4 - e) / 4) * sat((e + 15) / 5);
    if (!this.dome && alpha > 0) {
      this.domeMat = new Cesium.Material({ translucent: true, fabric: { type: 'CieloDusk', uniforms: { sunDir: new C(1, 0, 0), level: 1, fade: 0 }, source: `
        czm_material czm_getMaterial(czm_materialInput m) {
          czm_material o = czm_getDefaultMaterial(m);
          vec3 d = normalize(czm_inverseViewRotation * -m.positionToEyeEC), up = normalize(czm_viewerPositionWC);
          float h = dot(d, up), side = dot(normalize(d - up * h), sunDir) * 0.5 + 0.5, w = side * side, y = max(h, 0.0);
          vec3 zen = mix(vec3(0.10, 0.17, 0.36), vec3(0.17, 0.26, 0.48), w);
          vec3 mid = mix(vec3(0.34, 0.33, 0.50), vec3(0.86, 0.52, 0.42), w);
          vec3 low = mix(vec3(0.36, 0.38, 0.50), vec3(1.0, 0.60, 0.26), w);
          vec3 c = mix(low, mid, smoothstep(0.0, 0.14, y)); c = mix(c, zen, smoothstep(0.06, 0.55, y));
          o.diffuse = vec3(0.0); o.emission = czm_gammaCorrect(c * mix(level, sqrt(level), w * (1.0 - smoothstep(0.0, 0.3, y))));
          o.alpha = fade; return o; }` } });
      this.dome = scene.primitives.add(new Cesium.Primitive({ asynchronous: false,
        geometryInstances: new Cesium.GeometryInstance({ id: 'dusk', geometry: new Cesium.EllipsoidGeometry({ radii: new C(9e5, 9e5, 9e5), vertexFormat: Cesium.MaterialAppearance.MaterialSupport.BASIC.vertexFormat }) }),
        appearance: new Cesium.MaterialAppearance({ material: this.domeMat, flat: true, translucent: true, closed: false, materialSupport: Cesium.MaterialAppearance.MaterialSupport.BASIC, renderState: { cull: { enabled: false }, depthTest: { enabled: true }, depthMask: false, blending: Cesium.BlendingState.ALPHA_BLEND } }) }), 0);
    }
    if (this.dome) {
      this.dome.show = alpha > 0; const u = this.domeMat!.uniforms;
      u.sunDir = flat; u.level = sat((e + 12) / 14) ** 1.6; u.fade = alpha;
    }
    if (e >= MIN) { scene.light = this.sunLight; return; }
    const to = C.add(C.multiplyByScalar(flat, Math.cos(a), new C()), C.multiplyByScalar(up, Math.sin(a), new C()), new C());
    C.negate(to, this.duskLight.direction); this.duskLight.intensity = 1 + sat((e + 6) / 10); scene.light = this.duskLight;
  }

  // Fog color. Thick fog and mist are light gray; in clear air distant ground fades to a pale sky blue (aerial perspective),
  // from 3 km visibility (gray) to 30 km (blue) on a log scale. A low sun (below 12 degrees) warms it toward orange. It dims
  // with the daylight (see fogDaylight). All colors are taste values, matched by
  // eye to Cesium's sky near the horizon.
  private tint() {
    const c = Math.min(1, Math.max(0, Math.log10(this.visM / 3000)));
    // Warm toward sunset, then cool again: by 5 degrees below the horizon only blue sky light is left.
    const e = this.sunElevDeg, w = Math.min(1, Math.max(0, (12 - e) / 12)) * Math.min(1, Math.max(-0.25, (e + 5) / 5)), b = fogDaylight(this.sunElevDeg);
    const mix = (gray: number, blue: number, warm: number) => Math.min(1, (gray + (blue - gray) * c) * (1 + (warm - 1) * w)) * b;
    this.fogMat.uniforms.fogColor = new Cesium.Cartesian3(mix(0.80, 0.70, 1.3), mix(0.82, 0.80, 0.97), mix(0.85, 0.91, 0.68));
    setTileLook(this.invVis, this.fogMat.uniforms.fogColor, Math.max(0.035, b)); // the 3D tiles get the same fog and daylight
    // Sunlight on clouds: white by day, warmer as the sun gets low, dark at night (taste values).
    const lb = Math.max(0.035, b), warm = [1.0, 0.8, 0.62];
    this.light = warm.map(k => (1 + (k - 1) * 0.65 * w) * lb);
    this.ambient = [0.66, 0.71, 0.8].map(k => k * lb); // shaded cloud parts take the sky's cool light
    const cc = new Cesium.Color(this.light[0], this.light[1], this.light[2], 1);
    if (!cc.equalsEpsilon(this.cloudColor, 0.01)) { this.cloudColor = cc; this.colorPuffs(); }
    this.updateDecks();
  }

  // Sprite color: from the sky's light (shade 0, the base) to sunlight (shade 1, the top), blended toward the fog color with
  // distance.
  private colorPuffs() {
    const f = this.fogMat.uniforms.fogColor as Cesium.Cartesian3, fog = [f.x, f.y, f.z], L = this.light, A = this.ambient;
    for (let i = 0; i < this.meta.length; i++) {
      const { shade: s, haze: h } = this.meta[i], k = 0.35 + 0.65 * s;
      const c = [0, 1, 2].map(j => { const lit = A[j] + (L[j] - A[j]) * k; return lit + (fog[j] - lit) * h; });
      this.clouds.get(i).color = new Cesium.Color(c[0], c[1], c[2], 1);
    }
  }

  private updateDecks() {
    const haze = this.fogMat.uniforms.fogColor as Cesium.Cartesian3;
    // The noise is fixed in the drifting frame: a feature moves east as the layer drifts east.
    const below = this.light.map((l, j) => this.ambient[j] + (l - this.ambient[j]) * 0.35);
    for (const d of this.decks) d.deck.update(d.e - this.drift[d.li].e, d.n - this.drift[d.li].n, below, this.light, haze, 1 / this.visM);
  }

  // Called about once a second: advance each layer's drift by the wind at its altitude, then move the sprites.
  driftClouds(cond: Conditions) {
    this.highSky(cond);
    const now = performance.now(), dt = Math.min(5, (now - this.lastDriftAt) / 1000); this.lastDriftAt = now;
    cond.clouds.slice(0, 3).forEach((layer, li) => {
      const w = windAt(cond.profile, cond.groundElevM + layer.baseM + 300); // NED: north, east
      this.drift[li].n += w[0] * dt; this.drift[li].e += w[1] * dt;
    });
    for (let i = 0; i < this.meta.length; i++) {
      const m = this.meta[i], d = this.drift[m.li];
      this.clouds.get(i).position = Cesium.Cartesian3.fromDegrees(m.lon + d.e / (M_PER_DEG * COS_LAT), m.lat + d.n / M_PER_DEG, m.z);
    }
    this.updateDecks();
  }

  // Rebuild cloud sprites when the aircraft moved 1.5 km, the layers changed, or the preset changed.
  // mslOffset converts sea-level altitude to ellipsoid height (h = msl - mslOffset).
  updateClouds(cond: Conditions, latDeg: number, lonDeg: number, mslOffset: number, preset: PresetName) {
    const reach = Math.max(2500, cond.visM * 1.5); // clouds farther than this would be lost in the haze (they are not fogged by Cesium)
    const p = PRESETS[preset];
    // Sprites are sorted by distance from the camera, so crossing a layer (above to below) rebuilds them.
    const camH = this.viewer.camera.positionCartographic.height;
    const key = JSON.stringify([cond.clouds.map(c => [c.cover, Math.round(c.baseM / 50), camH > cond.groundElevM + c.baseM - mslOffset + 500]), Math.round(cond.groundElevM / 50), preset, Math.round(mslOffset / 20), Math.round(reach / 500)]);
    const moved = Math.hypot((latDeg - this.lastPos[0]) * M_PER_DEG, (lonDeg - this.lastPos[1]) * M_PER_DEG * COS_LAT);
    const driftMoved = Math.max(...this.drift.map((d, i) => Math.hypot(d.e - this.drift0[i].e, d.n - this.drift0[i].n)));
    if (key === this.key && !(moved > 1500) && !(driftMoved > 1500)) return;
    this.drift0 = this.drift.map(d => ({ ...d }));
    this.key = key; this.lastPos = [latDeg, lonDeg];
    this.clouds.removeAll(); this.meta = [];
    this.count = 0;
    // Decks for BKN, OVC and VV layers, centered on a 10 km grid point near the aircraft (they reach 2.5 cloud radii, at
    // least 20 km, so the edge stays out in the haze). Rebuilt only when the layers or the grid point change.
    const half = Math.max(20000, 2.5 * p.cloudRadiusM), ge = Math.round(lonDeg * M_PER_DEG * COS_LAT / 10000) * 10000, gn = Math.round(latDeg * M_PER_DEG / 10000) * 10000;
    if (`${key} ${ge} ${gn}` !== this.deckKey) {
      this.deckKey = `${key} ${ge} ${gn}`;
      for (const d of this.decks) d.deck.destroy();
      this.decks = [];
      const rect = Cesium.Rectangle.fromDegrees((ge - half) / (M_PER_DEG * COS_LAT), (gn - half) / M_PER_DEG, (ge + half) / (M_PER_DEG * COS_LAT), (gn + half) / M_PER_DEG);
      cond.clouds.slice(0, 3).forEach((layer, li) => {
        if (!isDeck(layer)) return;
        const base = cond.groundElevM + layer.baseM - mslOffset;
        this.decks.push({ deck: new Deck(this.viewer.scene, rect, [2 * half, 2 * half], base, base + DECK_THICK_M, COVERAGE[layer.cover], layer.cover === 'BKN' ? 0.68 : 0.58), li, e: ge, n: gn });
      });
      this.updateDecks();
    }
    const R = Math.ceil(p.cloudRadiusM / CELL_M);
    const cands: { d: number; lat: number; lon: number; layer: CloudLayer; li: number; rnd: () => number }[] = [];
    cond.clouds.slice(0, 3).forEach((layer, li) => {
      if (isDeck(layer)) return;
      // Where the aircraft is in this layer's drifting frame.
      const dr = this.drift[li], fLat = latDeg - dr.n / M_PER_DEG, fLon = lonDeg - dr.e / (M_PER_DEG * COS_LAT);
      const cx = Math.floor(fLon * M_PER_DEG * COS_LAT / CELL_M), cy = Math.floor(fLat * M_PER_DEG / CELL_M);
      for (let iy = cy - R; iy <= cy + R; iy++) for (let ix = cx - R; ix <= cx + R; ix++) {
        // The same cell always gives the same cloud (fixed seed), so clouds stay put in the world.
        const rnd = mulberry32((ix * 73856093) ^ (iy * 19349663) ^ ((li + 1) * 83492791));
        if (rnd() > COVERAGE[layer.cover]) continue;
        const lon = (ix + rnd()) * CELL_M / (M_PER_DEG * COS_LAT), lat = (iy + rnd()) * CELL_M / M_PER_DEG;
        const d = Math.hypot((lat - fLat) * M_PER_DEG, (lon - fLon) * M_PER_DEG * COS_LAT);
        if (d <= Math.min(p.cloudRadiusM, reach)) cands.push({ d, lat, lon, layer, li, rnd });
      }
    });
    cands.sort((a, b) => a.d - b.d); // nearest first, so the cap removes the far ones
    // Each cloud: 13-18 sprites in a dome on a flat base, more of them low and near the middle, smaller toward the top.
    // The base sprites are darker, the sunny side is brighter. Sizes and shades are taste values. Far sprites fade out before the reach.
    const sprites: (typeof this.meta[number] & { size: number; d: number })[] = [];
    for (const c of cands.slice(0, Math.floor(p.cloudMax / 2))) {
      const w = 1300 + c.rnd() * 1500, h = w * (0.5 + c.rnd() * 0.3), n = 13 + Math.floor(c.rnd() * 6);
      const baseMsl = cond.groundElevM + c.layer.baseM;
      for (let k = 0; k < n; k++) {
        const ang = c.rnd() * 2 * Math.PI, rr = Math.sqrt(c.rnd()) * 0.36, t = Math.pow(c.rnd(), 1.3) * (1 - rr * 1.4);
        const size = w * (0.34 + c.rnd() * 0.2) * (1 - 0.35 * t), ox = Math.cos(ang) * rr * w, oy = Math.sin(ang) * rr * w * 0.8;
        const lat = c.lat + oy / M_PER_DEG, lon = c.lon + ox / (M_PER_DEG * COS_LAT);
        const z = baseMsl + size * 0.36 + Math.max(0, t) * (h - size * 0.5) - mslOffset;
        const dr = this.drift[c.li], d = Math.hypot((lat + dr.n / M_PER_DEG - latDeg) * M_PER_DEG, (lon + dr.e / (M_PER_DEG * COS_LAT) - lonDeg) * M_PER_DEG * COS_LAT);
        sprites.push({ li: c.li, lat, lon, z, shade: Math.min(1, Math.max(0, Math.max(0, t) * 1.1 + 0.55 * (ox * Math.sin(sunAt.az) + oy * Math.cos(sunAt.az)) / w + 0.1)), haze: 1 - Math.exp(-3.912 * (d / Math.max(300, cond.visM)) ** 2), size, d: Math.hypot(d, z - camH) });
      }
    }
    // Far to near, so the sprites blend in roughly the right order (one draw call, in insertion order).
    const fade = new Cesium.NearFarScalar(Math.min(p.cloudRadiusM, reach) * 0.6, 1, Math.min(p.cloudRadiusM, reach), 0);
    sprites.sort((a, b) => b.d - a.d);
    for (const sp of sprites) {
      const dr = this.drift[sp.li];
      this.meta.push({ li: sp.li, lat: sp.lat, lon: sp.lon, z: sp.z, shade: sp.shade, haze: sp.haze });
      this.clouds.add({ position: Cesium.Cartesian3.fromDegrees(sp.lon + dr.e / (M_PER_DEG * COS_LAT), sp.lat + dr.n / M_PER_DEG, sp.z),
        image: this.puff, sizeInMeters: true, width: sp.size, height: sp.size, translucencyByDistance: fade });
      this.count++;
    }
    this.colorPuffs();
  }
}

const isDeck = (l: CloudLayer) => l.cover === 'BKN' || l.cover === 'OVC' || l.cover === 'VV';
