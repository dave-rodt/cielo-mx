import * as Cesium from 'cesium';

// Google Photorealistic 3D Tiles through Cesium ion (High preset only). Docs: https://cesium.com/learn/cesiumjs/ref-doc/global.html#createGooglePhotorealistic3DTileset
// Free ion plan: personal and non-commercial use, about 1,000 root-tile loads a month (Cesium pricing page, checked 2026-12). One load per page visit.
// Google requires its attribution on screen; Cesium's credit display shows it from the tileset.
// While the tiles are on, the globe is hidden (tiles and globe at the same height z-fight). Any load error or quota stop puts the globe back.
export let tilesOn = false; // tiles are loaded and drawn
export const tilesReady = () => tilesOn && !!tileset;
// All tiles for the current view are loaded (the globe's own tilesLoaded means nothing while the globe is hidden).
export const tilesIdle = () => !wanted || failed || !tileset || (tilesOn && tileset.tilesLoaded);
let tileset: Cesium.Cesium3DTileset | null = null, wanted = false, loading = false, failed = false;
let fogShader: Cesium.CustomShader | null = null;
// The tiles carry baked daylight and no normals, so the look follows the sun and the fog like the globe does (see effects.ts setFog and tint).
const FOG_FS = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  float s = length(fsInput.attributes.positionEC) * u_invVis;
  // Colors here are linear light; Cesium turns them into screen colors after this. The globe mixes its fog in screen colors, so do the
  // same: mixed in linear light a thin haze looks several times thicker.
  vec3 c = czm_linearToSrgb(material.diffuse * u_day);
  material.diffuse = czm_srgbToLinear(mix(c, u_fog, clamp(1.0 - exp(-3.912 * s * s), 0.0, 1.0)));
}`;
const look = { invVis: 0, fog: new Cesium.Cartesian3(0.8, 0.82, 0.85), day: 1 };
export function setTileLook(invVis: number, fog: Cesium.Cartesian3, day: number) {
  look.invVis = invVis; look.fog = fog; look.day = day;
  for (const sh of [fogShader, bldShader]) if (sh) { sh.setUniform('u_invVis', invVis); sh.setUniform('u_fog', fog); sh.setUniform('u_day', day); }
}
// Night windows: how dark it is (0 day, 1 night) and the local frame. The frame's origin moves only when the camera is 40 km away from it.
const night = { v: 0, cam: new Cesium.Cartesian3(), rot: new Cesium.Matrix3(), inv: new Cesium.Matrix4(), origin: null as Cesium.Cartesian3 | null };
export function setNight(v: number) { night.v = v; bldShader?.setUniform('u_night', v); }
function nightFrame(cam: Cesium.Cartesian3) {
  if (!bldShader || !night.v) return;
  if (!night.origin || Cesium.Cartesian3.distance(cam, night.origin) > 40000) {
    night.origin = Cesium.Cartesian3.clone(cam);
    night.inv = Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(cam), new Cesium.Matrix4());
    Cesium.Matrix4.getMatrix3(night.inv, night.rot); bldShader.setUniform('u_local', night.rot);
  }
  bldShader.setUniform('u_cam', Cesium.Matrix4.multiplyByPoint(night.inv, cam, night.cam));
}
const nightUniforms = () => ({ u_night: { type: Cesium.UniformType.FLOAT, value: night.v }, u_cam: { type: Cesium.UniformType.VEC3, value: night.cam }, u_local: { type: Cesium.UniformType.MAT3, value: night.rot } });
const lookUniforms = () => ({ u_invVis: { type: Cesium.UniformType.FLOAT, value: look.invVis }, u_fog: { type: Cesium.UniformType.VEC3, value: look.fog }, u_day: { type: Cesium.UniformType.FLOAT, value: look.day } });

// Cesium OSM Buildings (ion asset 96188, OpenStreetMap footprints extruded to their height; ODbL): 3D buildings on Medium, and on High
// when the Google tiles are off or failed. Docs: https://cesium.com/learn/cesiumjs/ref-doc/global.html#createOsmBuildingsAsync
// They sit on World Terrain. They are not physics ground (the aircraft passes through them); only the Google tiles are.
// Colors: the building's own OSM colour tag when set, else warm stucco tones picked from the OSM id (taste values, Mexican towns),
// light concrete for tall towers, gray for sheds and hangars. REPLACE blend puts the style color in the material before our shader,
// so the shader's daylight and fog apply on top of it (Cesium ModelFS.glsl: materialStage, customShaderStage, lightingStage, cpuStylingStage).
// After sunset about a third of the windows light up (made-up pattern, 3 m cells on the walls). The shader needs wall positions that stay put
// while the camera moves and are precise to centimeters, so it works in a local east-north-up frame near the aircraft (nightFrame).
// Shading is unlit plus our own sun term, so the buildings fog and darken like the globe material (effects.ts setFog).
const BLD_FS = `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  float s = length(fsInput.attributes.positionEC) * u_invVis;
  float sun = max(dot(normalize(fsInput.attributes.normalEC), czm_lightDirectionEC), 0.0);
  vec3 c = czm_linearToSrgb(material.diffuse * u_day * (0.6 + 0.5 * sun)); // fog in screen colors, as above
  if (u_night > 0.0) {
    mat3 toLocal = u_local * czm_inverseViewRotation;
    vec3 p = u_cam + toLocal * fsInput.attributes.positionEC, n = toLocal * normalize(fsInput.attributes.normalEC);
    if (abs(n.z) < 0.5) {
      vec2 q = vec2(dot(p.xy, normalize(vec2(-n.y, n.x))), p.z) / vec2(3.0, 3.2), id = floor(q), f = fract(q);
      float h = fract(sin(dot(id, vec2(12.9898, 78.233)) + floor(dot(p.xy, n.xy) * 0.2)) * 43758.5453);
      vec2 w = fwidth(q);
      float pane = step(0.22, f.x) * step(f.x, 0.78) * step(0.3, f.y) * step(f.y, 0.8) * step(h, 0.32);
      float lit = mix(pane, 0.09, smoothstep(0.25, 0.9, max(w.x, w.y))); // far away: the average, so the walls do not flicker
      c += mix(vec3(1.0, 0.72, 0.38), vec3(0.95, 0.93, 0.85), step(0.7, fract(h * 37.0))) * lit * u_night * 0.85;
    }
  }
  material.diffuse = czm_srgbToLinear(mix(c, u_fog, clamp(1.0 - exp(-3.912 * s * s), 0.0, 1.0)));
}`;
const BLD_STYLE = new Cesium.Cesium3DTileStyle({ color: { conditions: [
  ["Boolean(${feature['cesium#color']})", "color(${feature['cesium#color']})"],
  ["${feature['cesium#estimatedHeight']} >= 30", "color('#dcd8d0')"],
  ["${feature['building']} === 'industrial' || ${feature['building']} === 'warehouse' || ${feature['building']} === 'hangar' || ${feature['building']} === 'roof'", "color('#b9bcbf')"],
  ["${feature['elementId']} % 5 === 0", "color('#e9c9a4')"],
  ["${feature['elementId']} % 5 === 1", "color('#efe3cc')"],
  ["${feature['elementId']} % 5 === 2", "color('#dca88a')"],
  ["${feature['elementId']} % 5 === 3", "color('#f3eee4')"],
  ['true', "color('#e2d2b8')"],
] } });
let bld: Cesium.Cesium3DTileset | null = null, bldShader: Cesium.CustomShader | null = null, bldWanted = false, bldLoading = false, bldFailed = false;
export async function setOsmBuildings(viewer: Cesium.Viewer, on: boolean) {
  bldWanted = on;
  const show = on && !(wanted && !failed); // the Google tiles carry their own buildings
  if (bld) { bld.show = show; return; }
  if (!show || bldLoading || bldFailed) return;
  bldLoading = true;
  try {
    bldShader = new Cesium.CustomShader({ uniforms: { ...lookUniforms(), ...nightUniforms() }, lightingModel: Cesium.LightingModel.UNLIT, fragmentShaderText: BLD_FS });
    const t = await Cesium.createOsmBuildingsAsync({ style: BLD_STYLE });
    t.maximumScreenSpaceError = 16; t.cacheBytes = 128 * 1024 * 1024; // Cesium defaults (16, 512 MB); smaller cache for the iPad
    t.showOutline = false; // the drawn black edges look like a cartoon
    t.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.REPLACE;
    t.customShader = bldShader;
    t.shadows = Cesium.ShadowMode.DISABLED;
    viewer.scene.preRender.addEventListener(() => nightFrame(viewer.camera.positionWC));
    bld = viewer.scene.primitives.add(t);
    bld.show = bldWanted && !(wanted && !failed);
  } catch { bldFailed = true; } // offline or no access: flat imagery only. ponytail: no retry until reload
  bldLoading = false;
}

export async function setGoogleTiles(viewer: Cesium.Viewer, on: boolean) {
  wanted = on;
  if (tileset) { tileset.show = on && !failed; viewer.scene.globe.show = !(on && tilesOn); tilesOn = on && !failed; return; }
  if (!on || loading || failed) return;
  loading = true;
  try {
    fogShader = new Cesium.CustomShader({ uniforms: lookUniforms(), fragmentShaderText: FOG_FS });
    const t = await Cesium.createGooglePhotorealistic3DTileset({}, { cacheBytes: 256 * 1024 * 1024, maximumCacheOverflowBytes: 128 * 1024 * 1024, maximumScreenSpaceError: 8 });
    t.customShader = fogShader;
    // Receive shadows only. With the default (cast and receive) the tiles shadow themselves: rings of dark dots (shadow acne) on the runway.
    t.shadows = Cesium.ShadowMode.RECEIVE_ONLY;
    // Quota stop, network loss or a bad token while streaming: drop the tiles and show the globe again.
    t.tileFailed.addEventListener(() => fail(viewer));
    // Hide the globe as soon as the tiles cover the view once. Until then both show, and the globe pokes through as dark patches.
    const cover = () => { if (wanted && !failed && !tilesOn) { tilesOn = true; viewer.scene.globe.show = false; } };
    t.initialTilesLoaded.addEventListener(cover); t.allTilesLoaded.addEventListener(cover);
    tileset = viewer.scene.primitives.add(t); tileset.show = wanted;
  } catch { failed = true; void setOsmBuildings(viewer, bldWanted); } // ponytail: no retry until the page reloads
  loading = false;
}
function fail(viewer: Cesium.Viewer) {
  if (failed) return; failed = true; tilesOn = false;
  viewer.scene.globe.show = true; if (tileset) tileset.show = false;
  void setOsmBuildings(viewer, bldWanted);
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

