import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { AIRPORTS, REQUIRED } from './data/airports';
import { PRESETS, DEFAULT_PRESET, type PresetName } from './core/presets';
import { startStats } from './core/stats';
import { createViewer, applyPreset, showRunways, spawn } from './globe/globe';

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

  const go = async (kind: 'ground' | 'final') => {
    const [ri, ei] = rwySel.value.split(':').map(Number);
    const r = cur().runways[ri];
    await spawn(viewer, cur(), r, r.ends[ei], kind, msg => { $('status').textContent = msg; });
  };
  $('spawnGround').onclick = () => go('ground');
  $('spawnAir').onclick = () => go('final');

  startStats($('stats'), () => {
    const cam = viewer.camera, c = Cesium.Cartographic.fromCartesian(cam.position);
    const g = viewer.scene.globe.getHeight(c);
    const agl = g === undefined ? 'n/a' : (c.height - g).toFixed(0);
    return `lat ${Cesium.Math.toDegrees(c.latitude).toFixed(4)} lon ${Cesium.Math.toDegrees(c.longitude).toFixed(4)}\n` +
      `hdg ${Cesium.Math.toDegrees(cam.heading).toFixed(0)} pitch ${Cesium.Math.toDegrees(cam.pitch).toFixed(0)}\n` +
      `alt ${c.height.toFixed(0)} m (ellipsoid), ${agl} m above ground\n` +
      `tiles ${viewer.scene.globe.tilesLoaded ? 'ready' : 'loading'}`;
  });
  (window as unknown as { viewer: Cesium.Viewer }).viewer = viewer; // handy for console debugging
}
