import * as Cesium from 'cesium';
import type { Conditions } from './weather';
import type { CloudLayer } from './awc';
import { mulberry32 } from './turbulence';
import { windAt } from './wind';
import { PRESETS, type PresetName } from '../core/presets';

// Visual weather: fog from visibility, cloud sprites from METAR layers, sun from the real clock.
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

export class WeatherFx {
  private clouds: Cesium.CloudCollection;
  // Clouds drift with the wind at their altitude. Each layer keeps the distance (m) it has drifted east and north; cloud cells are
  // fixed in the drifting frame, so the same cell always gives the same cloud.
  private drift = [{ e: 0, n: 0 }, { e: 0, n: 0 }, { e: 0, n: 0 }]; private drift0 = [{ e: 0, n: 0 }, { e: 0, n: 0 }, { e: 0, n: 0 }];
  private meta: { li: number; lat: number; lon: number; z: number }[] = []; private lastDriftAt = performance.now();
  private invVis = 0; private visM = 40000; sunElevDeg = 45; private fogMat: Cesium.Material;
  private key = ''; private lastPos: [number, number] = [NaN, NaN];
  count = 0;

  constructor(private viewer: Cesium.Viewer) {
    this.clouds = viewer.scene.primitives.add(new Cesium.CloudCollection({ noiseDetail: 8 }));
    viewer.scene.preUpdate.addEventListener(() => this.frame());
    // Fog is drawn by a material on the globe: it shades only the ground, so the aircraft and clouds stay sharp.
    // The material is blended over the imagery with alpha = fog amount (see setFog).
    this.fogMat = new Cesium.Material({ fabric: { type: 'CieloFog', uniforms: { invVis: 0, fogColor: new Cesium.Cartesian3(0.8, 0.82, 0.85) },
      // Cesium lights the globe after this material, and with terrain normals that shades slopes. Fog does not get darker on a
      // slope facing away from the sun, so divide out the same light factor Cesium applies (GlobeFS.glsl, ENABLE_VERTEX_LIGHTING,
      // with Globe defaults lambertDiffuseMultiplier 0.9 and vertexShadowDarkness 0.3).
      // The surface normal is read from column 2 of tangentToEyeMatrix. The shader text must not name the normal field directly:
      // Cesium scans material text for it (Globe.js makeShadersDirty) and then drops the material when terrain has no normals,
      // and throws while terrain is still loading.
      source: `czm_material czm_getMaterial(czm_materialInput materialInput) {
        czm_material m = czm_getDefaultMaterial(materialInput);
        float s = length(materialInput.positionToEyeEC) * invVis;
        m.diffuse = fogColor;
        #ifdef ENABLE_VERTEX_LIGHTING
        m.diffuse /= max(0.05, clamp(czm_getLambertDiffuse(czm_lightDirectionEC, materialInput.tangentToEyeMatrix[2]) * 0.9 + 0.3, 0.0, 1.0));
        #endif
        m.alpha = clamp(1.0 - exp(-3.912 * s * s), 0.0, 1.0); return m; }` } });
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
    const cam = this.viewer.camera, f = this.viewer.scene.fog;
    const n = Cesium.Cartesian3.normalize(cam.positionWC, new Cesium.Cartesian3());
    const tilt = 1 - Math.abs(Cesium.Cartesian3.dot(cam.directionWC, n));
    f.density = 2.0 * this.invVis / Math.max(0.3, tilt);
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
    this.tint();
  }

  // Fog color. Thick fog and mist are light gray; in clear air distant ground fades to a pale sky blue (aerial perspective),
  // from 3 km visibility (gray) to 30 km (blue) on a log scale. A low sun (below 12 degrees) warms it toward orange. It dims
  // with the daylight (see fogDaylight). All colors are taste values, matched by
  // eye to Cesium's sky near the horizon.
  private tint() {
    const c = Math.min(1, Math.max(0, Math.log10(this.visM / 3000)));
    const w = Math.min(1, Math.max(0, (12 - this.sunElevDeg) / 12)), b = fogDaylight(this.sunElevDeg);
    const mix = (gray: number, blue: number, warm: number) => Math.min(1, (gray + (blue - gray) * c) * (1 + (warm - 1) * w)) * b;
    this.fogMat.uniforms.fogColor = new Cesium.Cartesian3(mix(0.80, 0.70, 1.3), mix(0.82, 0.80, 0.97), mix(0.85, 0.91, 0.68));
  }

  // Called about once a second: advance each layer's drift by the wind at its altitude, then move the sprites.
  driftClouds(cond: Conditions) {
    const now = performance.now(), dt = Math.min(5, (now - this.lastDriftAt) / 1000); this.lastDriftAt = now;
    cond.clouds.slice(0, 3).forEach((layer, li) => {
      const w = windAt(cond.profile, cond.groundElevM + layer.baseM + 300); // NED: north, east
      this.drift[li].n += w[0] * dt; this.drift[li].e += w[1] * dt;
    });
    for (let i = 0; i < this.meta.length; i++) {
      const m = this.meta[i], d = this.drift[m.li];
      this.clouds.get(i).position = Cesium.Cartesian3.fromDegrees(m.lon + d.e / (M_PER_DEG * COS_LAT), m.lat + d.n / M_PER_DEG, m.z);
    }
  }

  // Rebuild cloud sprites when the aircraft moved 1.5 km, the layers changed, or the preset changed.
  // mslOffset converts sea-level altitude to ellipsoid height (h = msl - mslOffset).
  updateClouds(cond: Conditions, latDeg: number, lonDeg: number, mslOffset: number, preset: PresetName) {
    const reach = Math.max(2500, cond.visM * 1.5); // clouds farther than this would be lost in the haze (they are not fogged by Cesium)
    const p = PRESETS[preset];
    const key = JSON.stringify([cond.clouds.map(c => [c.cover, Math.round(c.baseM / 50)]), Math.round(cond.groundElevM / 50), preset, Math.round(mslOffset / 20), Math.round(reach / 500)]);
    const moved = Math.hypot((latDeg - this.lastPos[0]) * M_PER_DEG, (lonDeg - this.lastPos[1]) * M_PER_DEG * COS_LAT);
    const driftMoved = Math.max(...this.drift.map((d, i) => Math.hypot(d.e - this.drift0[i].e, d.n - this.drift0[i].n)));
    if (key === this.key && !(moved > 1500) && !(driftMoved > 1500)) return;
    this.drift0 = this.drift.map(d => ({ ...d }));
    this.key = key; this.lastPos = [latDeg, lonDeg];
    this.clouds.removeAll(); this.meta = [];
    this.count = 0;
    const R = Math.ceil(p.cloudRadiusM / CELL_M);
    const cands: { d: number; lat: number; lon: number; layer: CloudLayer; li: number; rnd: () => number }[] = [];
    cond.clouds.slice(0, 3).forEach((layer, li) => {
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
    for (const c of cands.slice(0, p.cloudMax)) {
      const flat = c.layer.cover === 'BKN' || c.layer.cover === 'OVC' || c.layer.cover === 'VV';
      const w = flat ? 4500 + c.rnd() * 2000 : 1800 + c.rnd() * 2200, h = flat ? 600 + c.rnd() * 300 : 700 + c.rnd() * 700;
      const baseMsl = cond.groundElevM + c.layer.baseM;
      const z = baseMsl + h / 2 - mslOffset, dr = this.drift[c.li];
      this.meta.push({ li: c.li, lat: c.lat, lon: c.lon, z });
      this.clouds.add({
        position: Cesium.Cartesian3.fromDegrees(c.lon + dr.e / (M_PER_DEG * COS_LAT), c.lat + dr.n / M_PER_DEG, z),
        scale: new Cesium.Cartesian2(w, h), brightness: flat ? 0.8 : 1, slice: 0.3 + c.rnd() * 0.4,
      });
      this.count++;
    }
  }
}
