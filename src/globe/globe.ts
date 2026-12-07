import * as Cesium from 'cesium';
import { AIRPORTS, type Airport, type Runway, type RunwayEnd } from '../data/airports';
import { PRESETS, type PresetName } from '../core/presets';
import { bearingDeg, destination } from './geo';

const NM = 1852;

export function createViewer(container: string): Cesium.Viewer {
  const viewer = new Cesium.Viewer(container, {
    // Cesium World Terrain (needs ion token). Vertex normals let the sun shade slopes; without them lighting is only day and night.
    // https://cesium.com/learn/cesiumjs/ref-doc/global.html#createWorldTerrainAsync
    terrain: Cesium.Terrain.fromWorldTerrain({ requestVertexNormals: true }),
    baseLayer: Cesium.ImageryLayer.fromWorldImagery({}), // satellite imagery via ion
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
    animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false,
    requestRenderMode: false, useDefaultRenderLoop: false, // our own loop below, for the frame cap
  });
  startRenderLoop(viewer);
  viewer.scene.globe.depthTestAgainstTerrain = true;
  // Mexico overview.
  viewer.camera.setView({ destination: Cesium.Cartesian3.fromDegrees(-101.5, 23.5, 3_500_000) });
  addAirportLabels(viewer);
  return viewer;
}

// Frame cap. Cesium's own targetFrameRate compares exact intervals, so with display refresh timing jitter a 30 fps cap
// can miss a refresh and wait for the next (a 50 ms frame). This loop draws on the first refresh that comes at least
// (1/cap - 4 ms) after the last drawn frame: 30 fps is every 2nd refresh at 60 Hz and every 4th at 120 Hz.
let fpsCap = 0;
function startRenderLoop(viewer: Cesium.Viewer) {
  let last = -1e9;
  const loop = (t: number) => {
    if (viewer.isDestroyed()) return;
    if (!fpsCap || t - last >= 1000 / fpsCap - 4) {
      last = t;
      try { viewer.resize(); viewer.render(); }
      catch (e) { viewer.cesiumWidget.showErrorPanel('An error occurred while rendering. Rendering has stopped.', undefined, String((e as Error)?.stack ?? e)); return; }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

export function applyPreset(viewer: Cesium.Viewer, name: PresetName) {
  const p = PRESETS[name];
  viewer.scene.globe.tileCacheSize = p.tileCacheSize;
  viewer.scene.globe.maximumScreenSpaceError = p.maxScreenSpaceError;
  viewer.resolutionScale = p.resolutionScale;
  viewer.scene.msaaSamples = p.msaa; // Cesium clamps this to what the GPU supports
  fpsCap = p.fpsCap;
}

function addAirportLabels(viewer: Cesium.Viewer) {
  for (const a of AIRPORTS) {
    viewer.entities.add({
      id: `apt-${a.icao}`,
      position: Cesium.Cartesian3.fromDegrees(a.lon, a.lat, a.elevM + 30),
      point: { pixelSize: 6, color: Cesium.Color.ORANGE, heightReference: Cesium.HeightReference.NONE,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2_500_000) },
      label: { text: `${a.icao}  ${a.city}`, font: '13px system-ui', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cesium.Cartesian2(10, -2),
        horizontalOrigin: Cesium.HorizontalOrigin.LEFT, disableDepthTestDistance: Number.POSITIVE_INFINITY,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, a.type === 'large_airport' ? 2_500_000 : 500_000) },
    });
  }
}

// Runway surfaces are drawn only for the selected airport (keeps memory low).
let runwayEntities: Cesium.Entity[] = [];
export function showRunways(viewer: Cesium.Viewer, a: Airport) {
  runwayEntities.forEach(e => viewer.entities.remove(e));
  runwayEntities = [];
  for (const r of a.runways) {
    const [e0, e1] = r.ends;
    const pts = Cesium.Cartesian3.fromDegreesArray([e0.lon, e0.lat, e1.lon, e1.lat]);
    runwayEntities.push(viewer.entities.add({
      corridor: { positions: pts, width: r.widthM || 45, material: Cesium.Color.fromCssColorString('#3b3f46'), cornerType: Cesium.CornerType.MITERED,
        classificationType: Cesium.ClassificationType.TERRAIN },
    }));
    runwayEntities.push(viewer.entities.add({
      polyline: { positions: pts, width: 2, material: Cesium.Color.WHITE, clampToGround: true },
    }));
    for (const e of r.ends) runwayEntities.push(viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(e.lon, e.lat, (e.elevM ?? a.elevM) + 8),
      label: { text: e.id, font: 'bold 16px system-ui', fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK, outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE, distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 20_000),
        disableDepthTestDistance: Number.POSITIVE_INFINITY },
    }));
  }
}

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

async function groundHeight(viewer: Cesium.Viewer, lat: number, lon: number, fallback: number): Promise<number> {
  try {
    const [c] = await Cesium.sampleTerrainMostDetailed(viewer.scene.terrainProvider, [Cesium.Cartographic.fromDegrees(lon, lat)]);
    return c.height ?? fallback;
  } catch { return fallback; }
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
    const ready = await waitFor(() => id !== spawnId || !(viewer.scene.terrainProvider instanceof Cesium.EllipsoidTerrainProvider), 30_000);
    if (ready && id === spawnId) { h = await groundHeight(viewer, tLat, tLon, datasetM); if (id === spawnId) place(h); }
    // 3. Wait for the tiles around the camera, then place once more (the camera may have been moved while loading).
    await waitFor(() => id !== spawnId || viewer.scene.globe.tilesLoaded, 30_000);
    if (id === spawnId) {
      const g = await groundHeight(viewer, tLat, tLon, h);
      h = g; place(g);
      status(viewer.scene.globe.tilesLoaded ? '' : 'Terrain is slow to load (network).');
    }
  } finally { release(); }
  return { kind, lat, lon, headingDeg: hdg, groundH: h, upM: up, datasetElevM: datasetM };
}
export type SpawnPose = Awaited<ReturnType<typeof spawn>>;
