import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { AIRPORTS, REQUIRED } from './data/airports';
import { PRESETS, DEFAULT_PRESET, type PresetName } from './core/presets';
import { startStats } from './core/stats';
import { createViewer, applyPreset, showRunways, setRunwayDaylight, spawn } from './globe/globe';
import { Sim } from './sim';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
import { mountTouchUI } from './ui/touch';
import { Weather } from './weather/weather';
import { WeatherFx, groundLight } from './weather/effects';
import { Traffic } from './traffic/traffic';
import { Map2D } from './ui/map2d';
import { eulerFromQ } from './flight/math';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Token: build-time env (deploy) or typed once into the page and kept in localStorage.
const token = import.meta.env.VITE_CESIUM_TOKEN || localStorage.getItem('cesiumToken') || '';
if (!token) {
  $('notice').style.display = 'flex';
  $('saveToken').onclick = () => {
    const v = $<HTMLInputElement>('token').value.trim();
    if (v) { localStorage.setItem('cesiumToken', v); location.reload(); }
  };
} else {
  Cesium.Ion.defaultAccessToken = token;
  start();
}

function start() {
  const viewer = createViewer('globe');

  const presetSel = $<HTMLSelectElement>('preset');
  for (const [k, p] of Object.entries(PRESETS)) presetSel.add(new Option(p.label, k));
  presetSel.value = (localStorage.getItem('preset') as PresetName) || DEFAULT_PRESET;
  const setPreset = () => { localStorage.setItem('preset', presetSel.value); applyPreset(viewer, presetSel.value as PresetName); };
  presetSel.onchange = setPreset; setPreset();

  const aptSel = $<HTMLSelectElement>('airport'), rwySel = $<HTMLSelectElement>('runway');
  const sorted = [...AIRPORTS].sort((a, b) => {
    const ia = REQUIRED.indexOf(a.icao), ib = REQUIRED.indexOf(b.icao);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.icao.localeCompare(b.icao);
  });
  for (const a of sorted) aptSel.add(new Option(`${a.icao} ${a.city} (${a.elevM} m)`, a.icao));
  const cur = () => AIRPORTS.find(a => a.icao === aptSel.value)!;
  const fillRunways = () => {
    rwySel.length = 0;
    cur().runways.forEach((r, ri) => r.ends.forEach((e, ei) => rwySel.add(new Option(`${e.id} (${r.lengthM} m)`, `${ri}:${ei}`))));
    showRunways(viewer, cur());
  };
  aptSel.onchange = fillRunways; fillRunways();

  const controls = new Controls();
  const weather = new Weather();
  const sim = new Sim(viewer, controls, new Hud(), weather);
  mountTouchUI($('touch'), controls);
  $('panel').querySelector('strong')!.addEventListener('click', () => $('panel').classList.toggle('collapsed'));

  const fx = new WeatherFx(viewer);
  let fxOffset = 0; // sea-level offset used before the first spawn (updated by every spawn)
  // Live traffic, details panel, follow camera, 2D map.
  const traffic = new Traffic(viewer);
  let curPos: [number, number] = [19.4, -99.1];
  const renderTfc = () => {
    const hex = traffic.selected, lines = hex ? traffic.details(hex) : null;
    $('tfc').style.display = lines ? 'block' : 'none';
    if (lines && hex) { $('tfcText').textContent = lines.join('\n'); $('tfcFollow').textContent = traffic.following === hex ? 'Stop following' : 'Follow'; }
    else if (hex) traffic.select(null); // the selected aircraft left the area
  };
  traffic.onChange = renderTfc;
  traffic.onFollowChange = on => {
    sim.camOverride = on;
    viewer.scene.screenSpaceCameraController.enableInputs = true;
    if (!on) { if (sim.running) sim.setCam(sim.cam); else viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); }
  };
  $('tfcFollow').onclick = () => { const h = traffic.selected; if (!h) return; if (traffic.following === h) traffic.stopFollow(); else traffic.follow(h); };
  $('tfcClose').onclick = () => { if (traffic.following) traffic.stopFollow(); traffic.select(null); };
  const trafficMode = $<HTMLSelectElement>('trafficMode');
  trafficMode.onchange = () => { traffic.enabled = trafficMode.value === 'on'; if (!traffic.enabled) { traffic.stopFollow(); traffic.select(null); } trafficMode.blur(); };
  const map2d = new Map2D($('map2d'), traffic, () => sim.running ? { lat: sim.model.lat * 180 / Math.PI, lon: sim.model.lon * 180 / Math.PI, headingDeg: eulerFromQ(sim.model.q).psi * 180 / Math.PI } : null, () => curPos);
  const mapMode = $<HTMLSelectElement>('mapMode');
  mapMode.onchange = () => { map2d.setVisible(mapMode.value === 'on'); mapMode.blur(); };

  // Weather mode and time of day.
  const wxMode = $<HTMLSelectElement>('wxMode'), timeMode = $<HTMLSelectElement>('timeMode'), hour = $<HTMLInputElement>('hour');
  const readManual = () => {
    const v = (id: string) => $<HTMLInputElement>(id).value;
    weather.manual = { windDir: +v('mDir') || 0, windKt: +v('mKt') || 0, gustKt: +v('mGust') || 0, visKm: Math.max(0.3, +v('mVis') || 16),
      cover: v('mCover') as 'NONE', cloudBaseFt: +v('mBase') || 4000, turb: +v('mTurb') as -1 };
  };
  ['mDir', 'mKt', 'mGust', 'mVis', 'mCover', 'mBase', 'mTurb'].forEach(id => $(id).addEventListener('input', readManual));
  wxMode.onchange = () => { weather.mode = wxMode.value as Weather['mode']; $('manual').style.display = wxMode.value === 'manual' ? 'block' : 'none'; readManual(); wxMode.blur(); };
  timeMode.onchange = () => { const c = timeMode.value === 'custom'; hour.style.display = $('hourLbl').style.display = c ? 'block' : 'none'; timeMode.blur(); };
  // Local mean solar time at the aircraft's longitude, today's UTC date.
  const clockFor = (lon: number) => {
    if (timeMode.value === 'real') return new Date();
    const h = +hour.value, d = new Date(), utcH = h - lon / 15;
    $('hourLbl').textContent = ` ${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'} local`;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + utcH * 3_600_000);
  };
  const showWx = () => { $('wx').textContent = weather.describe(); };
  weather.onChange = showWx; showWx();
  // Keep the screen on while flying: the iPad otherwise dims and locks after a few minutes without a touch (formation flying,
  // the 2-hour test). Screen Wake Lock API, Safari 16.4+; in home-screen apps reportedly only since iPadOS 18.4
  // (https://bugs.webkit.org/show_bug.cgi?id=254545). The browser drops the lock when the page is hidden, so this re-asks.
  // https://developer.mozilla.org/docs/Web/API/Screen_Wake_Lock_API
  let wake: WakeLockSentinel | null = null, asking = false;
  const keepAwake = () => {
    if (!('wakeLock' in navigator)) return;
    if (!sim.running) { void wake?.release(); return; }
    if (wake || asking || document.hidden) return;
    asking = true;
    navigator.wakeLock.request('screen').then(l => { wake = l; l.addEventListener('release', () => { wake = null; }); })
      .catch(() => { /* refused (for example low power mode): the screen may sleep as usual */ }).finally(() => { asking = false; });
  };
  setInterval(() => {
    keepAwake();
    // Position for weather: the aircraft when flying, otherwise the camera.
    let lat: number, lon: number;
    if (sim.running) { lat = sim.model.lat * 180 / Math.PI; lon = sim.model.lon * 180 / Math.PI; }
    else { const c = Cesium.Cartographic.fromCartesian(viewer.camera.position); lat = Cesium.Math.toDegrees(c.latitude); lon = Cesium.Math.toDegrees(c.longitude); }
    curPos = [lat, lon];
    traffic.preset = presetSel.value as PresetName; traffic.mslOffset = sim.running ? sim.model.mslOffset : fxOffset;
    traffic.tick(lat, lon); $('tfcStatus').textContent = traffic.enabled ? traffic.status : 'traffic off'; renderTfc();
    weather.tick(lat, lon); showWx();
    const cond = weather.conditions;
    const agl = sim.running ? sim.model.out.aglM : Cesium.Cartographic.fromCartesian(viewer.camera.position).height;
    fx.setFog(cond.visM, agl);
    fx.setSun(clockFor(lon), lat, lon); setRunwayDaylight(groundLight(fx.sunElevDeg));
    fx.driftClouds(cond);
    fx.updateClouds(cond, lat, lon, sim.running ? sim.model.mslOffset : fxOffset, presetSel.value as PresetName);
  }, 1000);

  let lastKind: 'ground' | 'final' = 'ground';
  let spawning = false;
  const go = async (kind: 'ground' | 'final') => {
    if (spawning) return;
    spawning = true; lastKind = kind;
    (document.activeElement as HTMLElement | null)?.blur(); // keep arrow keys from changing the dropdowns
    sim.stop();
    try {
      const [ri, ei] = rwySel.value.split(':').map(Number);
      const r = cur().runways[ri];
      const pose = await spawn(viewer, cur(), r, r.ends[ei], kind, msg => { $('status').textContent = msg; });
      sim.start(pose); fxOffset = sim.model.mslOffset; weather.forceRefresh();
    } finally { spawning = false; }
  };
  sim.onRestart = () => go(lastKind);
  $('spawnGround').onclick = () => go('ground');
  $('spawnAir').onclick = () => go('final');

  startStats($('stats'), viewer.scene, () => {
    const cam = viewer.camera, c = Cesium.Cartographic.fromCartesian(cam.position);
    const g = viewer.scene.globe.getHeight(c);
    const agl = g === undefined ? 'n/a' : (c.height - g).toFixed(0);
    return `lat ${Cesium.Math.toDegrees(c.latitude).toFixed(4)} lon ${Cesium.Math.toDegrees(c.longitude).toFixed(4)}\n` +
      `hdg ${Cesium.Math.toDegrees(cam.heading).toFixed(0)} pitch ${Cesium.Math.toDegrees(cam.pitch).toFixed(0)}\n` +
      `alt ${c.height.toFixed(0)} m (ellipsoid), ${agl} m above ground\n` +
      `tiles ${viewer.scene.globe.tilesLoaded ? 'ready' : 'loading'}`;
  });
  Object.assign(window, { viewer, sim, weather, fx, traffic }); // handy for console debugging and the headless smoke check
}
