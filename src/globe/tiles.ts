import * as Cesium from 'cesium';

// Google Photorealistic 3D Tiles through Cesium ion (High preset only). Docs: https://cesium.com/learn/cesiumjs/ref-doc/global.html#createGooglePhotorealistic3DTileset
// Free ion plan: personal and non-commercial use, about 1,000 root-tile loads a month (Cesium pricing page, checked 2026-12). One load per page visit.
// Google requires its attribution on screen; Cesium's credit display shows it from the tileset.
// While the tiles are on, the globe is hidden (tiles and globe at the same height z-fight). Any load error or quota stop puts the globe back.
export let tilesOn = false; // tiles are loaded and drawn
export const tilesReady = () => tilesOn && !!tileset;
// All tiles for the current view are loaded (the globe's own tilesLoaded means nothing while the globe is hidden).
export const tilesIdle = () => !tilesOn || !tileset || tileset.tilesLoaded;
let tileset: Cesium.Cesium3DTileset | null = null, wanted = false, loading = false, failed = false;
let fogShader: Cesium.CustomShader | null = null;
// The tiles carry baked daylight and no normals, so the look follows the sun and the fog like the globe does (see effects.ts setFog and tint).
const FOG_FS = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  float s = length(fsInput.attributes.positionEC) * u_invVis;
  vec3 c = material.diffuse * u_day;
  material.diffuse = mix(c, u_fog, clamp(1.0 - exp(-3.912 * s * s), 0.0, 1.0));
}`;
const look = { invVis: 0, fog: new Cesium.Cartesian3(0.8, 0.82, 0.85), day: 1 };
export function setTileLook(invVis: number, fog: Cesium.Cartesian3, day: number) {
  look.invVis = invVis; look.fog = fog; look.day = day;
  if (fogShader) { fogShader.setUniform('u_invVis', invVis); fogShader.setUniform('u_fog', fog); fogShader.setUniform('u_day', day); }
}

export async function setGoogleTiles(viewer: Cesium.Viewer, on: boolean) {
  wanted = on;
  if (tileset) { tileset.show = on && !failed; viewer.scene.globe.show = !(on && tilesOn); tilesOn = on && !failed; return; }
  if (!on || loading || failed) return;
  loading = true;
  try {
    fogShader = new Cesium.CustomShader({
      uniforms: { u_invVis: { type: Cesium.UniformType.FLOAT, value: look.invVis }, u_fog: { type: Cesium.UniformType.VEC3, value: look.fog }, u_day: { type: Cesium.UniformType.FLOAT, value: look.day } },
      fragmentShaderText: FOG_FS,
    });
    const t = await Cesium.createGooglePhotorealistic3DTileset({}, { cacheBytes: 256 * 1024 * 1024, maximumCacheOverflowBytes: 128 * 1024 * 1024, maximumScreenSpaceError: 8 });
    t.customShader = fogShader;
    // Receive shadows only. With the default (cast and receive) the tiles shadow themselves: rings of dark dots (shadow acne) on the runway.
    t.shadows = Cesium.ShadowMode.RECEIVE_ONLY;
    // Quota stop, network loss or a bad token while streaming: drop the tiles and show the globe again.
    t.tileFailed.addEventListener(() => fail(viewer));
    t.allTilesLoaded.addEventListener(() => { if (wanted && !failed && !tilesOn) { tilesOn = true; viewer.scene.globe.show = false; } });
    tileset = viewer.scene.primitives.add(t); tileset.show = wanted;
  } catch { failed = true; } // ponytail: no retry until the page reloads
  loading = false;
}
function fail(viewer: Cesium.Viewer) {
  if (failed) return; failed = true; tilesOn = false;
  viewer.scene.globe.show = true; if (tileset) tileset.show = false;
}

// Ground height under a point: the tile surface (buildings and trees count as ground), else the terrain. scene.sampleHeight draws a small
// picking pass, so it runs at most every 100 ms and is reused for points within 3 m. Everything except the tiles is hidden during the
// call (sampleHeightSupported needs depth texture support).
let ok: { lat: number; lon: number; h: number } | null = null;
export const seedGround = (c: Cesium.Cartographic | null, h = 0) => { ok = c ? { lat: c.latitude, lon: c.longitude, h } : null; cache.t = -1e9; };
let cache = { t: -1e9, lat: 0, lon: 0, h: undefined as number | undefined };
export function groundAt(scene: Cesium.Scene, c: Cesium.Cartographic): number | undefined {
  if (!tilesOn || !tileset || !scene.sampleHeightSupported) return scene.globe.getHeight(c);
  const now = performance.now(), dN = (c.latitude - cache.lat) * 6371000, dE = (c.longitude - cache.lon) * 6371000 * Math.cos(c.latitude);
  const moved = Math.hypot(dN, dE);
  if ((cache.h !== undefined && moved < 3) || (now - cache.t < 100 && moved < 30)) return cache.h;
  // Exclusion lists do not match point, billboard or label hits (seen at MMMX: the sample hit our own runway light), so hide every other
  // primitive for the length of the call instead. The globe is hidden while the tiles are on.
  const hid: { show: boolean }[] = [];
  for (let i = 0; i < scene.primitives.length; i++) { const p = scene.primitives.get(i); if (p !== tileset && p.show) { p.show = false; hid.push(p); } }
  let h: number | undefined;
  try { h = scene.sampleHeight(c); } catch { h = undefined; }
  finally { for (const p of hid) p.show = true; }
  // A coarse tile (its children not loaded yet) is a flat face that can cut far under the real ground: MMGL read -752 m, 2,300 m below
  // the airport, and the camera went under the ground (black screen). So a sample is rejected when it jumps from the last good one by
  // more than 60 m plus 0.4 m per metre moved, and the last good value is used instead. The first good value comes from the terrain, see
  // seedGround and globe.ts groundHeight.
  if (h !== undefined && ok && Math.abs(h - ok.h) > 60 + 0.4 * Math.hypot((c.latitude - ok.lat) * 6371000, (c.longitude - ok.lon) * 6371000 * Math.cos(c.latitude))) h = undefined;
  if (h !== undefined) ok = { lat: c.latitude, lon: c.longitude, h }; else h = ok?.h;
  cache = { t: now, lat: c.latitude, lon: c.longitude, h };
  return h;
}

