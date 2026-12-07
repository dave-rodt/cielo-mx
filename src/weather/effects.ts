import * as Cesium from 'cesium';
import type { Conditions } from './weather';
import type { CloudLayer } from './awc';
import { mulberry32 } from './turbulence';
import { PRESETS, type PresetName } from '../core/presets';

// Visual weather: fog from visibility, cloud sprites from METAR layers, sun from the real clock.
// FOG_GAIN > 1 makes fog look stronger than the strict 2% contrast rule. Tuned by eye (the strict value looked too weak). Raise for denser fog.
const FOG_GAIN = 1.5;
const CELL_M = 2500, M_PER_DEG = 111320, COS_LAT = Math.cos(23 * Math.PI / 180); // fixed grid scale, good enough for Mexico (14N-33N)
// Fraction of grid cells that hold a cloud. FEW = 1-2 oktas, SCT = 3-4, BKN = 5-7, OVC = 8.
const COVERAGE: Record<CloudLayer['cover'], number> = { FEW: 0.18, SCT: 0.42, BKN: 0.72, OVC: 1, VV: 1 };

export class WeatherFx {
  private clouds: Cesium.CloudCollection;
  private fogBase = 0;
  private key = ''; private lastPos: [number, number] = [NaN, NaN];
  count = 0;

  constructor(private viewer: Cesium.Viewer) {
    this.clouds = viewer.scene.primitives.add(new Cesium.CloudCollection({ noiseDetail: 8 }));
    viewer.scene.preUpdate.addEventListener(() => this.frame());
    viewer.scene.globe.enableLighting = true; // real sun position lights the globe, night side is dark
  }

  // Fog from visibility. Cesium scales fog density by camera height (heightScalar 0.001, falloff 0.59) and by a visual factor 0.15,
  // which made a 1 km visibility almost invisible. Those factors are cancelled here (falloff 0, scalar 1, visual 1).
  // Shader (Cesium czm_fog): fog = 1 - exp(-((m*s + m) * s * (1+m))), s = distance * density. With m = 1, fog is 98% at s = 0.985,
  // which is the Koschmieder "2% contrast" rule, so density = 0.985 / visibility. Cesium also fades fog as the view tilts down
  // (factor 1 - |cos of angle to the vertical|).
  // Real fog and haze are a low layer, so density falls off with height above ground. Layer depth is an ESTIMATE: 1,200 m for fog
  // (under 2 km visibility), 2,000 m for mist, 3,000 m for haze, full strength below that and fading above. Visibility is clamped to 300 m .. 60 km.
  setFog(visM: number, aglM: number) {
    const f = this.viewer.scene.fog, v = Math.min(60000, Math.max(300, visM));
    f.enabled = true; f.heightFalloff = 0; f.heightScalar = 1; f.visualDensityScalar = 1;
    // Fog layer depth (ESTIMATE): full strength up to H above ground, then it fades out over another H.
    const H = v < 2000 ? 1200 : v < 5000 ? 2000 : 3000;
    const above = Math.max(0, (Number.isFinite(aglM) ? aglM : 0) - H);
    this.fogBase = FOG_GAIN * (0.985 / v) * Math.exp(-above / H);
  }

  // Runs every frame before Cesium updates its fog. Cesium multiplies density by (1 - |cos of the angle between the view direction and
  // straight down|), which weakens fog a lot when looking down at the ground from a plane. Divide that factor back out (not below 0.3).
  private frame() {
    const cam = this.viewer.camera, f = this.viewer.scene.fog;
    const n = Cesium.Cartesian3.normalize(cam.positionWC, new Cesium.Cartesian3());
    const tilt = 1 - Math.abs(Cesium.Cartesian3.dot(cam.directionWC, n));
    f.density = this.fogBase / Math.max(0.3, tilt);
  }

  setSun(date: Date) { this.viewer.clock.currentTime = Cesium.JulianDate.fromDate(date); this.viewer.clock.shouldAnimate = false; }

  // Rebuild cloud sprites when the aircraft moved 1.5 km, the layers changed, or the preset changed.
  // mslOffset converts sea-level altitude to ellipsoid height (h = msl - mslOffset).
  updateClouds(cond: Conditions, latDeg: number, lonDeg: number, mslOffset: number, preset: PresetName) {
    const reach = Math.max(2500, cond.visM * 1.5); // clouds farther than this would be lost in the haze (they are not fogged by Cesium)
    const p = PRESETS[preset];
    const key = JSON.stringify([cond.clouds.map(c => [c.cover, Math.round(c.baseM / 50)]), Math.round(cond.groundElevM / 50), preset, Math.round(mslOffset / 20), Math.round(reach / 500)]);
    const moved = Math.hypot((latDeg - this.lastPos[0]) * M_PER_DEG, (lonDeg - this.lastPos[1]) * M_PER_DEG * COS_LAT);
    if (key === this.key && !(moved > 1500)) return;
    this.key = key; this.lastPos = [latDeg, lonDeg];
    this.clouds.removeAll();
    this.count = 0;
    const cx = Math.floor(lonDeg * M_PER_DEG * COS_LAT / CELL_M), cy = Math.floor(latDeg * M_PER_DEG / CELL_M), R = Math.ceil(p.cloudRadiusM / CELL_M);
    const cands: { d: number; lat: number; lon: number; layer: CloudLayer; li: number; rnd: () => number }[] = [];
    cond.clouds.slice(0, 3).forEach((layer, li) => {
      for (let iy = cy - R; iy <= cy + R; iy++) for (let ix = cx - R; ix <= cx + R; ix++) {
        // The same cell always gives the same cloud (fixed seed), so clouds stay put in the world.
        const rnd = mulberry32((ix * 73856093) ^ (iy * 19349663) ^ ((li + 1) * 83492791));
        if (rnd() > COVERAGE[layer.cover]) continue;
        const lon = (ix + rnd()) * CELL_M / (M_PER_DEG * COS_LAT), lat = (iy + rnd()) * CELL_M / M_PER_DEG;
        const d = Math.hypot((lat - latDeg) * M_PER_DEG, (lon - lonDeg) * M_PER_DEG * COS_LAT);
        if (d <= Math.min(p.cloudRadiusM, reach)) cands.push({ d, lat, lon, layer, li, rnd });
      }
    });
    cands.sort((a, b) => a.d - b.d); // nearest first, so the cap removes the far ones
    for (const c of cands.slice(0, p.cloudMax)) {
      const flat = c.layer.cover === 'BKN' || c.layer.cover === 'OVC' || c.layer.cover === 'VV';
      const w = flat ? 4500 + c.rnd() * 2000 : 1800 + c.rnd() * 2200, h = flat ? 600 + c.rnd() * 300 : 700 + c.rnd() * 700;
      const baseMsl = cond.groundElevM + c.layer.baseM;
      this.clouds.add({
        position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, baseMsl + h / 2 - mslOffset),
        scale: new Cesium.Cartesian2(w, h), brightness: flat ? 0.8 : 1, slice: 0.3 + c.rnd() * 0.4,
      });
      this.count++;
    }
  }
}
