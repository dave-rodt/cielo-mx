import * as Cesium from 'cesium';
import { AIRPORTS, type Airport, type Runway, type RunwayEnd } from '../data/airports';
import { PRESETS, renderScale, type PresetName } from '../core/presets';
import { bearingDeg, destination, distanceKm } from './geo';
import { RunwayView } from './runway';
import { Airfield } from './airfield';
import { nightLights } from './nightlights';
import { setGoogleTiles, setOsmBuildings, tilesReady, tilesIdle, groundAt, seedGround } from './tiles';

const NM = 1852;

// World Terrain loading state. 'failed' when ion cannot be reached (offline, bad token): the globe stays a smooth ellipsoid and
// spawns use it as the ground (see spawn). Cesium raises Terrain.errorEvent / readyEvent once (Terrain.js).
export let terrainState: 'loading' | 'ready' | 'failed' = 'loading';

export function createViewer(container: string): Cesium.Viewer {
  // Cesium World Terrain (needs ion token). Vertex normals let the sun shade slopes; without them lighting is only day and night.
  // The water mask lets Cesium draw moving waves on the sea (Globe.showWaterEffect, on for Medium and High; see applyPreset).
  // https://cesium.com/learn/cesiumjs/ref-doc/global.html#createWorldTerrainAsync
  const terrain = Cesium.Terrain.fromWorldTerrain({ requestVertexNormals: true, requestWaterMask: true });
  terrain.readyEvent.addEventListener(() => { terrainState = 'ready'; });
  terrain.errorEvent.addEventListener(() => { terrainState = 'failed'; });
  const imagery = Cesium.ImageryLayer.fromWorldImagery({}); // satellite imagery via ion
  baseLayer = imagery;
  const viewer = new Cesium.Viewer(container, {
    terrain, baseLayer: imagery,
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
    animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
    requestRenderMode: false, useDefaultRenderLoop: false, // our own loop below, for the frame cap
  });
  // On failure Cesium leaves scene.terrainProvider undefined, and then draws no globe at all: fall back to the smooth ellipsoid.
  terrain.errorEvent.addEventListener(() => { viewer.scene.terrainProvider = new Cesium.EllipsoidTerrainProvider(); });
  startRenderLoop(viewer);
  viewer.scene.globe.depthTestAgainstTerrain = true;
  // Cesium's default sky has a green-yellow band at the horizon. Less blue scattering and less haze (Mie) make it pale blue
  // to white, as in clear air. Taste values, compared side by side; defaults in SkyAtmosphere.js: (5.5, 13, 28.4)e-6 and 21e-6.
  const sky = viewer.scene.skyAtmosphere;
  if (sky) { sky.atmosphereRayleighCoefficient = new Cesium.Cartesian3(5.5e-6, 11e-6, 22.4e-6); sky.atmosphereMieCoefficient = new Cesium.Cartesian3(12e-6, 12e-6, 12e-6); }
  // An imagery layer that fails to load (offline, no access) never becomes ready, and Cesium then draws no globe tiles at all
  // (seen headless, Cesium 1.148): remove it. Without imagery the globe shows its base color, a dull green-brown reads as ground.
  imagery.errorEvent.addEventListener(() => { viewer.imageryLayers.remove(imagery); baseLayer = null; viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#4a5440'); });
  // Mexico overview.
  viewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(-101.5, 23.5, 3_500_000) });
  addAirportLabels(viewer);
  return viewer;
}

// Frame cap. Cesium's own targetFrameRate compares exact intervals, so with display refresh timing jitter a 30 fps cap
// can miss a refresh and wait for the next (a 50 ms frame). This loop draws on the first refresh that comes at least
// (1/cap - 4 ms) after the last drawn frame: 30 fps is every 2nd refresh at 60 Hz and every 4th at 120 Hz.
let fpsCap = 0;
export const frameCap = { on: true, idle: false }; // off during the performance test; idle: the home picture covers the globe, so draw 4 frames a second (saves battery)
// Raised before each frame, before Cesium's clock tick. Code that moves things the camera follows must run here: Cesium points
// the orbit and tracked-entity cameras during the clock tick (CesiumWidget._onTick), before scene.preUpdate, so moving the
// aircraft in preUpdate left those cameras aiming at last frame's position.
export const beforeFrame = new Cesium.Event<() => void>();
// Dynamic resolution: when most frames of a 2 s window come late, draw fewer pixels (resolutionScale down 10%, to half the preset's
// value); when they are on time for 10 s, try one step up again. It looks at the median frame, not the average: a few long frames while
// scenery loads are CPU work that fewer pixels do not fix (the average took a fast Mac on Medium down to half resolution).
// A step up that makes frames late again waits 60 s before the next try,
// so it does not flip back and forth. Cheap devices keep their frame rate; fast ones keep full sharpness.
export const dynRes = { on: true, base: 1, scale: 1, lastChange: 0, lastUpFailed: 0, upAt: -1 };
function adjustResolution(viewer: Cesium.Viewer, midMs: number, now: number) {
  const budget = 1000 / ((frameCap.on && fpsCap) || 60), d = dynRes, step = d.base * 0.1;
  if (!d.on) { if (d.scale !== d.base) viewer.resolutionScale = d.scale = d.base; return; }
  if (midMs > budget * 1.15 && d.scale > d.base * 0.5 + 0.01) {
    if (d.upAt > 0 && now - d.upAt < 4000) d.lastUpFailed = now; // the last step up was too much
    d.scale = Math.max(d.base * 0.5, d.scale - step); d.lastChange = now; d.upAt = -1;
  } else if (midMs < budget * 1.05 && d.scale < d.base - 0.01 && now - d.lastChange > 10000 && now - d.lastUpFailed > 60000) {
    d.scale = Math.min(d.base, d.scale + step); d.lastChange = now; d.upAt = now;
  } else return;
  viewer.resolutionScale = d.scale;
}

function startRenderLoop(viewer: Cesium.Viewer) {
  let last = -1e9, winStart = 0, gaps: number[] = [];
  const loop = (t: number) => {
    if (viewer.isDestroyed()) return;
    const cap = frameCap.idle ? 4 : fpsCap;
    if (!cap || !frameCap.on || t - last >= 1000 / cap - 4) {
      // Median frame interval over 2 s windows (hidden tabs pause requestAnimationFrame, so skip windows longer than 4 s).
      gaps.push(t - last);
      if (t - winStart >= 2000) { if (t - winStart < 4000 && !frameCap.idle) adjustResolution(viewer, gaps.sort((a, b) => a - b)[gaps.length >> 1], t); winStart = t; gaps = []; }
      last = t;
      try { beforeFrame.raiseEvent(); viewer.resize(); viewer.render(); }
      catch (e) { viewer.cesiumWidget.showErrorPanel('An error occurred while rendering. Rendering has stopped.', undefined, String((e as Error)?.stack ?? e)); return; }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// City lights at night: NASA Black Marble "Earth at Night", 500 m resolution, Cesium ion asset 3812 (Cesium 1.148.1
// createDefaultImageryProviderViewModels.js). Cesium's own dayAlpha / nightAlpha do nothing here: they apply only under
// ENABLE_DAYNIGHT_SHADING, which Cesium uses only for terrain without vertex normals (GlobeSurfaceShaderSet.js, GlobeFS.glsl),
// and we request normals for slope shading. So the layer's alpha follows the sun at the aircraft (setCityLightsSun).
// The ion account may need "Earth at Night" added from the Asset Depot to My Assets; without access the layer just fails. Cesium lights the night side
// at 30% (GlobeFS.glsl: lambert * 0.9 + 0.3 with vertex normals), so brightness 3 brings the lights back to about full (taste value).
// Created on first use (Medium and High), hidden on Low.
let nightLayer: Cesium.ImageryLayer | null = null, nightFailed = false;
function setCityLights(viewer: Cesium.Viewer, on: boolean) {
  if (on && !nightLayer && !nightFailed) {
    const l = nightLayer = Cesium.ImageryLayer.fromProviderAsync(nightLights(3812), { alpha: nightAlpha, brightness: 3 });
    // Offline or no access: no city lights. A failed layer must go, or the globe stops drawing (see createViewer).
    l.errorEvent.addEventListener(() => { viewer.imageryLayers.remove(l); nightLayer = null; nightFailed = true; });
    viewer.imageryLayers.add(l);
  }
  if (nightLayer) nightLayer.show = on;
}
// Lights fade in from sun +2 degrees to -4 degrees (taste values, around sunset). ponytail: one alpha for the whole layer, from the
// sun at the aircraft, so the night side is not lit separately when the whole Earth is in view; a per-pixel fade needs a custom shader.
let nightAlpha = 0, baseLayer: Cesium.ImageryLayer | null = null;
export function setCityLightsSun(sunElevDeg: number) {
  nightAlpha = Math.min(1, Math.max(0, (2 - sunElevDeg) / 6));
  if (nightLayer) nightLayer.alpha = nightAlpha;
  if (baseLayer) baseLayer.brightness = 1 - 0.6 * nightAlpha; // Cesium keeps the night side at 30%, too bright beside the lamps
}

// Sun glare (High only). Cesium's lens flare stage works only from space (its shader, Cesium issue #5932), so this is a small
// stage of our own: a glow and three faint ghosts when the sun is on screen and not hidden. Hidden = the pixels at the sun's
// position are dimmer than the sun disc (terrain, the aircraft or a cloud in front). The depth buffer cannot tell: with clouds
// drawn it is filled over the sky too (seen headless). Strengths and sizes are taste values. Cesium's HDR mode washed the low-sun sky white and hid the sun disc, and its bloom added nothing the
// light sprites' own glow does not already show, so both stay off.
const GLARE = `
uniform sampler2D colorTexture;
uniform float strength;
in vec2 v_textureCoordinates;
float ghost(vec2 p, vec2 c, float r) { float d = length((p - c) * vec2(czm_viewport.z / czm_viewport.w, 1.0)); return smoothstep(r, r * 0.6, d); }
void main() {
  vec4 col = texture(colorTexture, v_textureCoordinates);
  vec4 sunEC = czm_view * vec4(czm_sunPositionWC, 1.0);
  vec2 sun = czm_eyeToWindowCoordinates(sunEC).xy / czm_viewport.zw;
  if (sunEC.z > 0.0 || any(lessThan(sun, vec2(-0.05))) || any(greaterThan(sun, vec2(1.05)))) { out_FragColor = col; return; }
  vec2 sc = clamp(sun, vec2(0.002), vec2(0.998));
  float vis = 0.0;
  for (int i = 0; i < 5; i++) {
    vec2 o = sc + vec2(float(i - 2) * 0.004, float((i * 3) % 5 - 2) * 0.004);
    vec3 c = texture(colorTexture, o).rgb;
    vis += smoothstep(0.85, 0.97, dot(c, vec3(0.299, 0.587, 0.114))) * 0.2;
  }
  vec2 asp = vec2(czm_viewport.z / czm_viewport.w, 1.0);
  float d = length((v_textureCoordinates - sun) * asp);
  vec3 tint = vec3(1.0, 0.93, 0.8);
  vec3 add = tint * (0.22 * exp(-d * 9.0) + 0.35 * exp(-d * 40.0));
  vec2 axis = vec2(0.5) - sun;
  add += vec3(0.6, 0.8, 1.0) * 0.05 * ghost(v_textureCoordinates, sun + axis * 0.7, 0.03);
  add += vec3(1.0, 0.8, 0.5) * 0.04 * ghost(v_textureCoordinates, sun + axis * 1.3, 0.07);
  add += vec3(0.7, 1.0, 0.8) * 0.03 * ghost(v_textureCoordinates, sun + axis * 1.7, 0.045);
  out_FragColor = vec4(col.rgb + add * vis * strength, col.a);
}`;
let glare: Cesium.PostProcessStage | null = null, glareOn = false, lastSunDeg = 45;
function setGlare(scene: Cesium.Scene, on: boolean) {
  glareOn = on;
  if (on && !glare) { glare = new Cesium.PostProcessStage({ fragmentShader: GLARE, uniforms: { strength: 1 } }); scene.postProcessStages.add(glare); }
  setGlareSun(lastSunDeg);
}
// The glare fades in as the sun clears the horizon.
export function setGlareSun(sunElevDeg: number) {
  lastSunDeg = sunElevDeg;
  if (glare) { glare.enabled = glareOn && sunElevDeg > -1; glare.uniforms.strength = Math.min(1, Math.max(0, (sunElevDeg + 1) / 4)); }
}

// Look pass (High only): soft bloom on bright pixels (sun, runway and aircraft lights, specular glints), a gentle filmic curve with a little
// more color, and a light vignette. One full-screen pass, 12 bloom taps in two rings. Strengths are taste values. HDR stays off (it washed
// out the low-sun sky, see above), so the bloom reads the 8-bit image: threshold 0.93, then it only adds light.
const GRADE = `
uniform sampler2D colorTexture;
in vec2 v_textureCoordinates;
void main() {
  vec2 uv = v_textureCoordinates;
  vec3 c = texture(colorTexture, uv).rgb;
  vec2 px = czm_pixelRatio / czm_viewport.zw; // the glow keeps its size on Retina screens
  vec3 b = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    float r = (i % 2 == 0) ? 6.0 : 14.0;
    vec3 t = texture(colorTexture, uv + vec2(cos(a), sin(a)) * r * px).rgb;
    float l = dot(t, vec3(0.299, 0.587, 0.114));
    b += t * smoothstep(0.93, 1.0, l);
  }
  c += b * (0.16 / 12.0);
  c = c * (1.0 + 0.12 * (1.0 - c)) ; // lifts mid-tones a little, leaves white at white
  float g = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(g), c, 1.08);
  vec2 d = uv - 0.5;
  c *= 1.0 - 0.28 * smoothstep(0.35, 0.8, length(d * vec2(1.0, 0.9)));
  out_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
let grade: Cesium.PostProcessStage | null = null;
function setGrade(scene: Cesium.Scene, on: boolean) {
  if (on && !grade) { grade = new Cesium.PostProcessStage({ fragmentShader: GRADE }); scene.postProcessStages.add(grade); }
  if (grade) grade.enabled = on;
}

export function applyPreset(viewer: Cesium.Viewer, name: PresetName) {
  const p = PRESETS[name];
  setCityLights(viewer, p.cityLights);
  viewer.scene.globe.tileCacheSize = p.tileCacheSize;
  viewer.scene.globe.maximumScreenSpaceError = p.maxScreenSpaceError;
  viewer.resolutionScale = dynRes.base = dynRes.scale = renderScale(p, devicePixelRatio); dynRes.lastChange = performance.now();
  viewer.scene.msaaSamples = p.msaa; // Cesium clamps this to what the GPU supports
  viewer.scene.globe.showWaterEffect = p.water;
  // Sun shadows (https://cesium.com/learn/cesiumjs/ref-doc/ShadowMap.html). Only the aircraft casts them (its 3D model, or the placeholder
  // shapes; other primitives are created without shadows); the ground receives them (Viewer terrainShadows default RECEIVE_ONLY). A 600 m reach keeps
  // the 2048 px map sharp around the aircraft; the cascades split it by distance. Soft edges (more lookups) hide the stair steps.
  viewer.shadows = p.shadows;
  const sm = viewer.scene.shadowMap; sm.maximumDistance = 600; sm.softShadows = true; sm.darkness = 0.5; // half the light in shade keeps the cockpit gauges readable (taste)
  fpsCap = p.fpsCap;
  setGlare(viewer.scene, p.glare);
  setGrade(viewer.scene, p.grade);
  void setGoogleTiles(viewer, p.tiles).then(() => setOsmBuildings(viewer, p.buildings));
}

// Label text is light gray, not pure white, so the bloom pass (threshold 0.93) does not smear it.
// Labels are drawn at 2x size and shown at scale 0.5 (font and outline doubled): Cesium rasterizes label text at its font size, so a 12 px font looks blurry
// and blocky on a high-density screen or at a reduced render scale; the 2x texture is sampled down and stays sharp.
export const LABEL_FILL = Cesium.Color.fromCssColorString('#d9e0e8');
// Names sit on a dark rounded box, easier to read over scenery than outlined text.
export const LABEL_PILL = { fillColor: LABEL_FILL, showBackground: true, backgroundColor: new Cesium.Color(0.05, 0.09, 0.15, 0.62), backgroundPadding: new Cesium.Cartesian2(18, 11), style: Cesium.LabelStyle.FILL };
const airportEntities: { e: Cesium.Entity; large: boolean; a: Airport }[] = [];
function addAirportLabels(viewer: Cesium.Viewer) {
  for (const a of AIRPORTS) {
    airportEntities.push({ a, large: a.type === 'large_airport', e: viewer.entities.add({
      id: `apt-${a.icao}`,
      position: Cesium.Cartesian3.fromDegrees(a.lon, a.lat, a.elevM + 30),
      point: { pixelSize: 6, color: Cesium.Color.ORANGE, heightReference: Cesium.HeightReference.NONE,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2_500_000) },
      label: { text: a.city || a.name, font: '600 26px system-ui', scale: 0.5, ...LABEL_PILL, pixelOffset: new Cesium.Cartesian2(10, -2),
        horizontalOrigin: Cesium.HorizontalOrigin.LEFT, disableDepthTestDistance: Number.POSITIVE_INFINITY,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, a.type === 'large_airport' ? 2_500_000 : 500_000) },
    }) });
  }
}

// Labels while flying. Airports: only within 150 km (large) or 60 km (others), so far-away names do not pile up on the horizon;
// from the globe view they show from far away. From the cockpit, airport labels are depth tested (the cockpit hides them, and
// so does terrain) and runway names are hidden. Distances are taste values.
let labelMode = '';
export function setLabelMode(flying: boolean, cockpit: boolean) {
  const key = `${flying}/${cockpit}`; if (key === labelMode) return; labelMode = key;
  const depth = cockpit ? 0 : Number.POSITIVE_INFINITY;
  for (const { e, large } of airportEntities) {
    const ddc = new Cesium.DistanceDisplayCondition(0, flying ? (large ? 150_000 : 60_000) : (large ? 2_500_000 : 500_000));
    e.point!.distanceDisplayCondition = new Cesium.ConstantProperty(ddc); e.label!.distanceDisplayCondition = new Cesium.ConstantProperty(ddc);
    e.point!.disableDepthTestDistance = new Cesium.ConstantProperty(depth); e.label!.disableDepthTestDistance = new Cesium.ConstantProperty(depth);
  }
  runways?.setLabels(!cockpit);
}
// In flight only two airport names show: the destination and the nearest large airport more than 16 km away (closer in, the runway's name takes over).
// Called once a second. Without a flight all names show again.
let shown = '';
export function updateAirportLabels(flying: boolean, lat: number, lon: number, dest: string) {
  let near = '', best = Infinity;
  if (flying) for (const { a, large } of airportEntities) { const d = distanceKm(lat, lon, a.lat, a.lon); if (large && d > 16 && d < best) { best = d; near = a.icao; } }
  const key = flying ? `${near}/${dest}` : 'all'; if (key === shown) return; shown = key;
  for (const { e, a } of airportEntities) e.show = !flying || a.icao === near || a.icao === dest;
}

// Runway surface, markings and PAPI are drawn only for the selected airport (keeps memory low). See runway.ts.
let runways: RunwayView | null = null, airfield: Airfield | null = null;
export function showRunways(viewer: Cesium.Viewer, a: Airport) { runways?.destroy(); runways = new RunwayView(viewer, a); airfield?.destroy(); airfield = new Airfield(viewer, a); }
export function setRunwayDaylight(b: number) { runways?.setDaylight(b); airfield?.setDaylight(b); }
export function setRunwayLights(on: boolean) { runways?.setLights(on); airfield?.setLights(on); }

// Runway heading is computed from the two threshold coordinates, not from the dataset's heading field,
// because the dataset leaves some headings empty.
function runwayHeading(r: Runway, end: RunwayEnd): number {
  const other = r.ends[0] === end ? r.ends[1] : r.ends[0];
  return bearingDeg(end.lat, end.lon, other.lat, other.lon);
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Wait until cond() is true or timeoutMs passes. Returns whether cond became true.
async function waitFor(cond: () => boolean, timeoutMs: number): Promise<boolean> {
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) { if (cond()) return true; await sleep(150); }
  return cond();
}

export async function groundHeight(viewer: Cesium.Viewer, lat: number, lon: number, fallback: number): Promise<number> {
  let t = fallback;
  try { const [c] = await Cesium.sampleTerrainMostDetailed(viewer.scene.terrainProvider, [Cesium.Cartographic.fromDegrees(lon, lat)]); t = c.height ?? fallback; } catch { /* keep the fallback */ }
  if (!tilesReady()) return t;
  // With the 3D tiles on, the ground is the tile surface (it can differ from World Terrain by tens of metres). Wait until the tiles
  // there are fully loaded, then take the tile height only if it is within 120 m of the terrain: a coarse tile can read km too low.
  const c = Cesium.Cartographic.fromDegrees(lon, lat); let h: number | undefined;
  seedGround(null);
  await waitFor(tilesIdle, 15_000);
  await waitFor(() => (h = groundAt(viewer.scene, c)) !== undefined, 5_000);
  const good = h !== undefined && Math.abs(h - t) < 120 ? h : t;
  seedGround(c, good);
  return good;
}

export type SpawnKind = 'ground' | 'final';
let spawnId = 0; // a newer spawn cancels the older one
export async function spawn(viewer: Cesium.Viewer, a: Airport, r: Runway, end: RunwayEnd, kind: SpawnKind, status: (msg: string) => void = () => {}) {
  const id = ++spawnId;
  const hdg = runwayHeading(r, end);
  // Start on the usable threshold: displaced threshold moves the landing point down the runway.
  const [tLat, tLon] = end.displacedM ? destination(end.lat, end.lon, hdg, end.displacedM) : [end.lat, end.lon];
  let lat = tLat, lon = tLon, up: number, pitch: number;
  if (kind === 'ground') { up = 3; pitch = -2; }
  else {
    [lat, lon] = destination(tLat, tLon, (hdg + 180) % 360, 5 * NM);
    up = 5 * NM * Math.tan(3 * Math.PI / 180) + 15; // 3 degree glide path, 15 m threshold crossing height
    pitch = -3;
  }
  let placed = Cesium.Cartesian3.ZERO;
  // While terrain is still coarse, Cesium's collision check can push the camera up (the camera ends up
  // below the rough ground). Cesium also keeps gliding after a drag. So for the load, freeze user input,
  // turn collision off, and place the camera again once the real ground is there.
  const ctl = viewer.scene.screenSpaceCameraController;
  viewer.camera.cancelFlight();
  ctl.enableInputs = false; ctl.enableCollisionDetection = false;
  const release = () => { if (id === spawnId) { ctl.enableInputs = true; ctl.enableCollisionDetection = true; } };
  const place = (groundM: number) => {
    placed = Cesium.Cartesian3.fromDegrees(lon, lat, groundM + up);
    viewer.camera.setView({ destination: placed,
      orientation: { heading: Cesium.Math.toRadians(hdg), pitch: Cesium.Math.toRadians(pitch), roll: 0 } });
  };
  // 1. Move at once using the dataset elevation (a rough guess: it is height above sea level, not the ellipsoid).
  const datasetM = end.elevM ?? a.elevM;
  place(datasetM);
  status('Loading terrain…');
  let h = datasetM;
  try {
    // 2. Once World Terrain is ready, place again at the real terrain height.
    await waitFor(() => id !== spawnId || terrainState !== 'loading', 30_000);
    if (terrainState === 'failed') {
      // No terrain (offline or no access to Cesium ion): the ground is the smooth globe surface, height 0. The caller keeps the
      // airport's elevation as the sea-level offset, so altitude and air density stay right; only the scenery is flat.
      if (id === spawnId) place(0);
      status('No terrain (offline?): flying over a flat globe. Altitude and air density use the airport elevation.');
      return { kind, lat, lon, headingDeg: hdg, groundH: 0, upM: up, datasetElevM: datasetM };
    }
    if (terrainState === 'ready' && id === spawnId) { h = await groundHeight(viewer, tLat, tLon, datasetM); if (id === spawnId) place(h); }
    // 3. Wait for the tiles around the camera, then place once more (the camera may have been moved while loading).
    await waitFor(() => id !== spawnId || (viewer.scene.globe.show ? viewer.scene.globe.tilesLoaded : tilesIdle()), 30_000);
    if (id === spawnId) {
      const g = await groundHeight(viewer, tLat, tLon, h);
      h = g; place(g);
      status(viewer.scene.globe.tilesLoaded || tilesReady() ? '' : 'Terrain is slow to load (network).');
    }
  } finally { release(); }
  return { kind, lat, lon, headingDeg: hdg, groundH: h, upM: up, datasetElevM: datasetM };
}
export type SpawnPose = Awaited<ReturnType<typeof spawn>>;
