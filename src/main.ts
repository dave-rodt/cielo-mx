import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { AIRPORTS, REQUIRED } from './data/airports';
import { PRESETS, DEFAULT_PRESET, type PresetName } from './core/presets';
import { startStats } from './core/stats';
import { createViewer, applyPreset, showRunways, setRunwayDaylight, setRunwayLights, setLabelMode, updateAirportLabels, setCityLightsSun, setGlareSun, spawn } from './globe/globe';
import { Sim } from './sim';
import { Controls } from './ui/controls';
import { Hud } from './ui/hud';
import { mountTouchUI } from './ui/touch';
import { Weather, type Conditions } from './weather/weather';
import { WeatherFx, groundLight } from './weather/effects';
import { PrecipFx } from './weather/precip';
import { windAt } from './weather/wind';
import { Traffic } from './traffic/traffic';
import { Map2D } from './ui/map2d';
import { eulerFromQ } from './flight/math';
import { AIRCRAFT } from './flight/aircraft';
import { bearingDeg, distanceKm } from './globe/geo';
import { dynRes, frameCap } from './globe/globe';
import { tilesIdle } from './globe/tiles';
import { runPerf, advise } from './core/perf';
import { Radio } from './audio/atc';
import { deviation, findIls } from './flight/ils';
import { sound } from './audio/sound';
import { look } from './ui/look';
import { Alongside, type Slot } from './alongside/alongside';
import { callsignsFor, parseSeat, parseShareLink, shareLinkFor, parseTakeoff } from './alongside/link';
import { addLog, renderLog } from './ui/logbook';
import { renderBindings } from './ui/settings';
import { Menu } from './ui/menu';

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
// Installable app (Add to Home Screen) and offline start. Only in the built site: in development it would cache stale files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {});

function start() {
  const viewer = createViewer('globe');

  // Personal settings, kept in this browser.
  interface Prefs { pilot: string; aircraft: string; colors: Record<string, string>; volume: number; assist: boolean; dynRes: boolean; radio: boolean; details: boolean; airport: string; runway: string; dest: string }
  const link = parseShareLink(location.search);
  const prefs: Prefs = { pilot: '', aircraft: link ? 'a320' : 'c172', colors: {}, volume: 0.7, assist: true, dynRes: true, radio: true, details: false, airport: '', runway: '', dest: '', ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
  const savePrefs = () => localStorage.setItem('prefs', JSON.stringify(prefs));

  // Tabs.
  const tabBtns = [...document.querySelectorAll<HTMLButtonElement>('#tabs button')];
  const showTab = (t: string) => {
    tabBtns.forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll<HTMLElement>('#panel section').forEach(s => { s.hidden = s.dataset.tab !== t; });
    if (t === 'log') renderLog($('logbook'), prefs.pilot);
    if (t === 'set') renderBindings($('bindings'), controls);
  };
  tabBtns.forEach(b => { b.onclick = () => showTab(b.dataset.tab!); });

  const presetSel = $<HTMLSelectElement>('preset');
  for (const [k, p] of Object.entries(PRESETS)) presetSel.add(new Option(p.label, k));
  presetSel.value = (localStorage.getItem('preset') as PresetName) || DEFAULT_PRESET;
  const setPreset = () => { localStorage.setItem('preset', presetSel.value); applyPreset(viewer, presetSel.value as PresetName); };
  presetSel.onchange = setPreset; setPreset();

  const aptSel = $<HTMLSelectElement>('airport'), rwySel = $<HTMLSelectElement>('runway');
  // Mazatlán (MMMZ) is the first airport in every list and the one selected at each start (the user's choice, 2026-12-09).
  const FIRST = 'MMMZ';
  const rank = (icao: string) => { const i = REQUIRED.indexOf(icao); return icao === FIRST ? -1 : i < 0 ? 99 : i; };
  const sorted = [...AIRPORTS].sort((a, b) => rank(a.icao) - rank(b.icao) || (a.country === 'MX' ? 0 : 1) - (b.country === 'MX' ? 0 : 1) || a.icao.localeCompare(b.icao));
  for (const a of sorted) aptSel.add(new Option(`${a.icao} ${a.city} (${a.elevM} m)`, a.icao));
  const cur = () => AIRPORTS.find(a => a.icao === aptSel.value)!;
  const fillRunways = () => {
    rwySel.length = 0;
    cur().runways.forEach((r, ri) => r.ends.forEach((e, ei) => rwySel.add(new Option(`${e.id} (${r.lengthM} m)`, `${ri}:${ei}`))));
    showRunways(viewer, cur());
  };
  aptSel.onchange = () => { prefs.airport = aptSel.value; savePrefs(); fillRunways(); };
  aptSel.value = FIRST;
  fillRunways();
  if (prefs.runway && [...rwySel.options].some(o => o.value === prefs.runway)) rwySel.value = prefs.runway;
  rwySel.onchange = () => { prefs.runway = rwySel.value; savePrefs(); };
  const destSel = $<HTMLSelectElement>('dest');
  for (const a of sorted) destSel.add(new Option(`${a.icao} ${a.city}`, a.icao));
  destSel.value = prefs.dest; destSel.onchange = () => { prefs.dest = destSel.value; savePrefs(); destSel.blur(); };

  const controls = new Controls();
  const weather = new Weather();
  const sim = new Sim(viewer, controls, new Hud(), weather);
  mountTouchUI($('touch'), controls, () => sim.running && sim.ap.on && !sim.ap.app, () => ({ gear: sim.running && sim.model.gearDown, ap: sim.running && sim.ap.on, app: sim.running && sim.ap.app, sound: !sound.isMuted }));
  look.attach(viewer.canvas);

  // Aircraft, color, assists, sound.
  const acSel = $<HTMLSelectElement>('aircraft'), colorIn = $<HTMLInputElement>('color');
  for (const a of AIRCRAFT) acSel.add(new Option(a.name, a.id));
  const cfgOf = (id: string) => AIRCRAFT.find(a => a.id === id) ?? AIRCRAFT[0];
  const setAircraft = () => {
    const cfg = cfgOf(acSel.value); prefs.aircraft = cfg.id; savePrefs();
    sim.setAircraft(cfg); colorIn.value = prefs.colors[cfg.id] ?? cfg.shape.body ?? '#f2f4f7'; sim.bodyColor = colorIn.value;
  };
  acSel.value = cfgOf(prefs.aircraft).id; acSel.onchange = () => { setAircraft(); acSel.blur(); }; setAircraft();
  colorIn.oninput = () => { prefs.colors[sim.cfg.id] = colorIn.value; savePrefs(); sim.setBodyColor(colorIn.value); };
  const pilotIn = $<HTMLInputElement>('pilot'); pilotIn.value = prefs.pilot; pilotIn.oninput = () => { prefs.pilot = pilotIn.value.trim(); savePrefs(); };
  const volIn = $<HTMLInputElement>('volume'); volIn.value = String(prefs.volume); sound.setVolume(prefs.volume);
  const radio = new Radio(); radio.volume = prefs.volume; radio.enabled = prefs.radio; radio.onText = t => { $('atc').textContent = t; };
  volIn.oninput = () => { prefs.volume = radio.volume = +volIn.value; savePrefs(); sound.setVolume(prefs.volume); };
  const radioIn = $<HTMLInputElement>('radio'); radioIn.checked = prefs.radio; radioIn.onchange = () => { prefs.radio = radio.enabled = radioIn.checked; savePrefs(); if (!prefs.radio) radio.reset(); };
  const CALLSIGN: Record<string, string> = { a320: 'Cielo 320', c172: 'Cessna Charlie Mike X-ray', p51: 'Mustang Charlie Mike X-ray' };
  setInterval(() => {
    if (!sim.running || sim.paused || sim.model.crashed || along.state !== 'idle') return;
    const m = sim.model, lat = m.lat * D, lon = m.lon * D, hdg = eulerFromQ(m.q).psi * D, ils = sim.ap.ils ?? (m.onGround ? null : findIls(lat, lon, hdg, AIRPORTS));
    const w = weather.conditions, wind = windAt(w.profile, w.groundElevM);
    radio.muted = sound.isMuted;
    radio.tick({ onGround: m.onGround, aglM: m.out.aglM, groundSpeed: m.out.groundSpeed, airborneS: sim.trip.airborneS, ils, distM: ils ? deviation(ils, lat, lon, 0).distM : null, app: !!sim.ap.ils,
      windFrom: (Math.atan2(-wind[1], -wind[0]) * D + 360) % 360, windKt: Math.hypot(wind[0], wind[1]) * 1.94384, city: ils?.city ?? nearestApt(lat, lon).a.city, departure: departure }, CALLSIGN[sim.cfg.id] ?? sim.cfg.short);
  }, 1000);
  // The runway of a start on the ground, as an approach a little before its threshold would see it (null for a start in the air).
  let departure: ReturnType<typeof findIls> = null;
  const assistIn = $<HTMLInputElement>('assist'); assistIn.checked = prefs.assist; assistIn.onchange = () => { prefs.assist = assistIn.checked; savePrefs(); sim.model.autoTrim = prefs.assist; };
  const detIn = $<HTMLInputElement>('details'), setDet = () => { document.body.classList.toggle('details', prefs.details); }; detIn.checked = prefs.details; setDet(); detIn.onchange = () => { prefs.details = detIn.checked; savePrefs(); setDet(); };
  const dynIn = $<HTMLInputElement>('dynRes'); dynIn.checked = dynRes.on = prefs.dynRes; dynIn.onchange = () => { prefs.dynRes = dynRes.on = dynIn.checked; savePrefs(); };
  $('bindReset').onclick = () => { controls.resetBindings(); renderBindings($('bindings'), controls); };
  // Browsers start sound only after a tap or key press.
  addEventListener('pointerdown', () => sound.unlock(), { once: true }); addEventListener('keydown', () => sound.unlock(), { once: true });

  // Logbook entries from landings and crashes.
  const D = 180 / Math.PI;
  const nearestApt = (lat: number, lon: number) => { let best = AIRPORTS[0], bd = Infinity; for (const a of AIRPORTS) { const d = distanceKm(lat, lon, a.lat, a.lon); if (d < bd) { bd = d; best = a; } } return { a: best, km: bd }; };
  let cardWait = 0;
  sim.onEvent = e => {
    const t = sim.trip, base = { date: new Date().toISOString().slice(0, 16).replace('T', ' '), aircraft: sim.cfg.short, from: t.from, minutes: Math.round(t.airborneS / 60), maxAltFt: Math.round(t.maxAltFt / 100) * 100 };
    if (e.kind === 'landing') {
      const r = e.result, w = r.runway;
      const card = () => menu.result({ title: r.grade, replay: () => sim.replay(card), score: r.score, lines: [['Score', `${r.score}/100`], ['Touchdown', `${r.fpm} ft/min`],
        ...(w ? [['Runway', `${w.airport} ${w.id}`], ['Past the threshold', `${w.pastThresholdM} m`], ['Off center', `${Math.abs(w.offCenterM)} m ${w.offCenterM >= 0 ? 'right' : 'left'}`]] as [string, string][] : [['Runway', 'None']] as [string, string][])] });
      // Wait until the plane has slowed to about 30 kt: the card covers the runway while you still steer. A touch-and-go shows none.
      const m = sim.model; clearInterval(cardWait);
      cardWait = window.setInterval(() => {
        if (sim.model !== m || !sim.running || m.crashed || m.out.aglM > 15) clearInterval(cardWait);
        else if (m.onGround && m.out.groundSpeed < 15) { clearInterval(cardWait); card(); }
      }, 300);
    } else {
      const card = () => menu.result({ title: 'Crashed', crash: true, lines: [['Cause', e.why]], replay: () => sim.replay(card) });
      clearInterval(cardWait); sim.onCrashOver = card;
      if (along.window) { along.setWindow(false); renderAlong(); } // see your own aircraft, not the real one's window
    }
    if (e.kind === 'landing') addLog({ ...base, to: e.result.runway?.airport ?? 'field', result: `${e.result.grade}, ${e.result.fpm} fpm, ${e.result.score}/100${e.result.runway ? ` on ${e.result.runway.id}` : ''}`, score: e.result.score });
    else if (t.airborneS > 5 || t.distKm > 0.3) addLog({ ...base, to: nearestApt(sim.model.lat * D, sim.model.lon * D).a.icao, result: `Crashed: ${e.why}` });
  };

  sim.fewSprites = () => presetSel.value === 'low';
  viewer.canvas.addEventListener('pointerdown', () => sim.skipWreck());

  // HUD lines: destination (bearing, distance, time) and what you are flying over.
  sim.hudExtra = () => {
    const m = sim.model, lat = m.lat * D, lon = m.lon * D, out: string[] = [];
    if (along.state === 'flying') out.push(along.status.split('\n')[0] + (along.estimated ? '  ESTIMATED position' : ''));
    const dest = AIRPORTS.find(a => a.icao === destSel.value);
    if (dest) {
      const km = distanceKm(lat, lon, dest.lat, dest.lon), gs = m.out.groundSpeed;
      const min = gs > 20 ? Math.round(km * 1000 / gs / 60) : null;
      out.push(`DEST ${dest.icao} ${dest.city}: ${String(Math.round(bearingDeg(lat, lon, dest.lat, dest.lon))).padStart(3, '0')}° ${Math.round(km / 1.852)} NM${min !== null ? `, ${min} min` : ''}`);
    }
    if (!m.onGround) { const n = nearestApt(lat, lon); if (n.km < 60) out.push(`Near ${n.a.city} (${n.a.icao}), ${Math.round(n.km)} km`); }
    return out.join('\n');
  };
  $('panel').querySelector('strong')!.addEventListener('click', () => $('panel').classList.toggle('collapsed'));
  controls.actions.menu = () => $('panel').classList.toggle('collapsed');

  const fx = new WeatherFx(viewer);
  // Rain and snow, every frame: below the lowest cloud base (fading out over 100 m above it), moving with the camera.
  const precip = new PrecipFx(viewer.scene);
  let wxCond: Conditions | null = null; // the latest, from the 1 s weather loop
  viewer.scene.preUpdate.addEventListener(() => {
    const cond = wxCond; if (!cond) return;
    const off = sim.running ? sim.model.mslOffset : fxOffset, hMsl = viewer.camera.positionCartographic.height + off;
    const base = Math.min(Infinity, ...cond.clouds.map(c => cond.groundElevM + c.baseM));
    const w = windAt(cond.profile, hMsl);
    const m = sim.bodyMatrix, up = new Cesium.Cartesian3(-m[8], -m[9], -m[10]); // minus the body z axis (down)
    precip.update(cond.precip, Math.min(1, Math.max(0, 1 - (hMsl - base) / 100)), [w[0], w[1]], sim.running ? sim.model.vel : [0, 0, 0], groundLight(fx.sunElevDeg),
      sim.inCockpit ? { upW: up, windowDeg: sim.model.cfg.view.windowDeg } : null);
  });
  sim.destIcao = () => destSel.value;
  let fxOffset = 0; // sea-level offset used before the first spawn (updated by every spawn)
  // Live traffic, details panel, follow camera, 2D map.
  const traffic = new Traffic(viewer);
  // Cuts between cameras dip to black for a moment.
  sim.onCut = () => { const f = $('camFade'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); };
  sim.onReplay = on => document.body.classList.toggle('replay', on);
  $('replayBar').onclick = () => sim.endReplay();
  sim.onView = (flying, cockpit) => { setLabelMode(flying, cockpit); traffic.setDepthTest(cockpit); };
  let curPos: [number, number] = [19.4, -99.1];
  const renderTfc = () => {
    const hex = traffic.selected, lines = hex ? traffic.details(hex) : null;
    $('tfc').style.display = lines ? 'block' : 'none';
    if (lines && hex) {
      $('tfcText').textContent = lines.join('\n'); $('tfcFollow').textContent = traffic.following === hex ? 'Stop following' : 'Follow';
      const t = traffic.get(hex); $<HTMLButtonElement>('tfcAlong').disabled = !t?.ac.callsign || t.ac.onGround;
    }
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
      cover: v('mCover') as 'NONE', cloudBaseFt: +v('mBase') || 4000, turb: +v('mTurb') as -1, precip: v('mPrecip') };
  };
  ['mDir', 'mKt', 'mGust', 'mVis', 'mCover', 'mBase', 'mTurb', 'mPrecip'].forEach(id => $(id).addEventListener('input', readManual));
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
    const cond = weather.conditions; wxCond = cond;
    const agl = sim.running ? sim.model.out.aglM : Cesium.Cartographic.fromCartesian(viewer.camera.position).height;
    fx.setFog(cond.visM, agl); updateAirportLabels(sim.running, lat, lon, destSel.value);
    fx.setSun(clockFor(lon), lat, lon); setRunwayDaylight(groundLight(fx.sunElevDeg)); setCityLightsSun(fx.sunElevDeg); sim.sunElevDeg = fx.sunElevDeg; setGlareSun(fx.sunElevDeg);
    setRunwayLights(fx.sunElevDeg < 3 || cond.visM < 5000); // lights on from about sunset, and in low visibility (taste values)
    fx.driftClouds(cond);
    fx.updateClouds(cond, lat, lon, sim.running ? sim.model.mslOffset : fxOffset, presetSel.value as PresetName);
  }, 1000);

  let lastKind: 'ground' | 'final' = 'ground';
  let spawning = false;
  const go = async (kind: 'ground' | 'final') => {
    if (spawning) return;
    spawning = true; lastKind = kind;
    (document.activeElement as HTMLElement | null)?.blur(); // keep arrow keys from changing the dropdowns
    sim.stop(); clearInterval(cardWait); $('result').classList.remove('on');
    try {
      const [ri, ei] = rwySel.value.split(':').map(Number);
      const r = cur().runways[ri];
      const pose = await spawn(viewer, cur(), r, r.ends[ei], kind, msg => { $('status').textContent = msg; });
      along.stop(); sim.start(pose, cur().icao); radio.reset();
      departure = kind === 'ground' ? { icao: cur().icao, city: cur().city, id: r.ends[ei].id, lat: pose.lat, lon: pose.lon, courseDeg: pose.headingDeg, lengthM: r.lengthM, elevM: pose.datasetElevM } : null; sim.model.autoTrim = prefs.assist; fxOffset = sim.model.mslOffset; weather.forceRefresh();
    } finally { spawning = false; }
  };
  sim.onRestart = () => go(lastKind);
  $('spawnGround').onclick = () => { sound.unlock(); void go('ground'); };
  $('spawnAir').onclick = () => { sound.unlock(); void go('final'); };

  // Fly Alongside.
  const along = new Alongside(viewer, traffic, sim);
  const alFlight = $<HTMLInputElement>('alFlight'), alSeat = $<HTMLInputElement>('alSeat'), alSlot = $<HTMLSelectElement>('alSlot'), alHold = $<HTMLInputElement>('alHold'), alTakeoff = $<HTMLInputElement>('alTakeoff');
  const windowFrame = $('windowFrame');
  const renderAlong = () => {
    $('alStatus').textContent = along.status;
    $('alWindow').textContent = along.window ? 'Leave window seat' : 'Window seat view';
    windowFrame.style.display = along.window ? 'block' : 'none';
    const s = along.summary;
    $('alSummary').textContent = s ? `Arrived: ${s.callsign}, ${s.route}\n${s.minutes} min alongside, max ${s.maxAltFt.toLocaleString('en-US')} ft\nTurbulence: ${s.worstTurb} (estimated)\nIn position ${s.inSlotPct}% of the time` : '';
    if (s && !along.logged) { along.logged = true; addLog({ date: new Date().toISOString().slice(0, 16).replace('T', ' '), aircraft: sim.cfg.short, from: s.route.split(' → ')[0] ?? '', to: s.route.split(' → ')[1] ?? '', minutes: s.minutes, maxAltFt: s.maxAltFt, result: `Flew alongside ${s.callsign}, in position ${s.inSlotPct}%, turbulence ${s.worstTurb}` }); }
  };
  along.pickAircraft = gs => {
    if (sim.cfg.autopilot && gs / 0.514444 <= sim.cfg.vmoKt * 0.85) return;
    acSel.value = 'a320'; setAircraft(); sim.say('Switched to the A320neo: the real flight is too fast for the aircraft you had', 8);
  };
  along.onChange = () => { alHold.checked = along.hold; renderAlong(); if (along.state === 'flying') menu.alongStarted(); };
  setInterval(() => { if (along.state === 'flying' || along.state === 'waiting') renderAlong(); }, 1000);
  const startAlong = (callsigns: string[], seatText: string, known?: import('./traffic/normalize').Aircraft) => {
    sound.unlock(); along.logged = false;
    if (!sim.cfg.autopilot) sim.say('Tip: formation hold needs a jet; the A320neo keeps up best at cruise', 8);
    along.slot = alSlot.value as Slot; along.hold = alHold.checked;
    void along.start(callsigns, parseSeat(seatText), known, parseTakeoff(alTakeoff.value));
    showTab('along');
  };
  $('alStart').onclick = () => {
    const cs = callsignsFor(alFlight.value);
    if (!cs) { $('alStatus').textContent = 'Type a flight number like VOI1234 or Y4 1234.'; return; }
    if (alSeat.value && !parseSeat(alSeat.value)) { $('alStatus').textContent = 'Seat looks like 23A (rows 1-99, letters A-F).'; return; }
    startAlong(cs, alSeat.value);
  };
  // Link to the flight's public FlightAware page, opened by the person (FlightAware's terms allow only human browsing, no automated
  // reads: https://www.flightaware.com/about/termsofuse). They read the departure time there and type it in.
  const alFa = $<HTMLAnchorElement>('alFa');
  const faLink = () => { const cs = callsignsFor(alFlight.value); alFa.hidden = !cs; if (cs) alFa.href = `https://www.flightaware.com/live/flight/${cs[0]}`; };
  alFlight.addEventListener('input', faLink);
  $('alStop').onclick = () => along.stop();
  alSlot.onchange = () => { along.setSlot(alSlot.value as Slot); alSlot.blur(); };
  alHold.onchange = () => along.setHold(alHold.checked);
  $('alWindow').onclick = () => {
    if (!along.seat?.window) { $('alStatus').textContent = 'The window view needs a window seat (A or F), e.g. 23A.'; return; }
    along.setWindow(!along.window); renderAlong();
  };
  $('alLook').onclick = async () => {
    if (look.device) { look.disableDevice(); $('alLook').textContent = 'Look by moving the iPad'; return; }
    if (controls.tiltOn) controls.disableTilt(); // tilt-to-steer and look-around both use the device angle
    const ok = await look.enableDevice();
    $('alLook').textContent = ok ? 'Stop looking by moving' : 'Motion not available';
  };
  $('lnMake').onclick = async () => {
    const cs = callsignsFor($<HTMLInputElement>('lnFlight').value), seat = $<HTMLInputElement>('lnSeat').value.trim();
    if (!cs) { $('lnOut').textContent = 'Type your flight number, e.g. Y4 1234.'; return; }
    const url = shareLinkFor(location.href, $<HTMLInputElement>('lnFlight').value, parseSeat(seat) ? seat : '', $<HTMLInputElement>('lnTakeoff').value);
    try { await navigator.clipboard.writeText(url); $('lnOut').textContent = 'Copied:\n' + url; } catch { $('lnOut').textContent = url; }
  };
  $('tfcAlong').onclick = () => { const h = traffic.selected; const t = h ? traffic.get(h) : null; if (!t?.ac.callsign) return; traffic.stopFollow(); alFlight.value = t.ac.callsign; startAlong([t.ac.callsign], alSeat.value, t.ac); };
  // Game screens (home, flight setup, hangar, loading, pause). Escape steps back through them, or pauses a flight.
  const menu = new Menu({
    viewer, aircraft: AIRCRAFT, airports: sorted,
    fly: kind => go(kind), running: () => sim.running, paused: () => sim.paused, setPaused: p => { sim.paused = p; },
    restart: () => void go(lastKind), stop: () => { along.stop(); sim.stop(); }, setMenuOpen: o => { controls.menuOpen = o; }, showTab,
  });
  controls.actions.exit = () => menu.escape();
  // Performance test: an A320 autoland approach at Mazatlán at noon, on each preset in turn. It changes many settings, so it saves the
  // player's own first, puts them back at the end, and the page reloads.
  $('perfRun').onclick = async () => {
    const saved = Object.entries({ ...localStorage }), txt = $('perfText'), done = $('perfDone'), restore = () => { localStorage.clear(); for (const [k, v] of saved) localStorage.setItem(k, v); };
    sound.unlock(); menu.leave(); $('perf').style.display = 'block'; done.hidden = true; radio.enabled = false; frameCap.on = false; dynRes.on = false;
    try {
      aptSel.value = FIRST; fillRunways(); rwySel.selectedIndex = 0; acSel.value = 'a320'; setAircraft(); trafficMode.value = 'off'; traffic.enabled = false;
      for (const [id, v] of [['mCover', 'FEW'], ['mVis', '40'], ['mKt', '0'], ['mGust', '0'], ['mTurb', '0'], ['mPrecip', '']]) $<HTMLInputElement>(id).value = v;
      weather.mode = 'manual'; readManual(); timeMode.value = 'custom'; hour.value = '12.5';
      txt.textContent = 'Performance test: loading…'; await go('final'); sim.setCam('chase'); sim.toggleApproach();
      const rows = await runPerf(viewer, p => { presetSel.value = p; applyPreset(viewer, p); }, () => viewer.scene.globe.show ? viewer.scene.globe.tilesLoaded : tilesIdle(), s => { txt.textContent = s; });
      const best = advise(rows);
      txt.textContent = `Performance test, screen ${innerWidth}x${innerHeight} at ${devicePixelRatio}x\n\n` + rows.map(r => `${PRESETS[r.preset].label.padEnd(7)}${String(r.fps).padStart(4)} fps  slow frames ${String(r.low).padStart(3)} fps  worst ${r.worstMs} ms  ${r.px}${r.memMB ? `  ${r.memMB} MB` : ''}`).join('\n') + `\n\nBest for this device: ${PRESETS[best].label}`;
      const use = $('perfUse'); use.hidden = false; use.textContent = `Use ${PRESETS[best].label}`; use.onclick = () => { restore(); localStorage.setItem('preset', best); location.reload(); };
    } catch (e) { txt.textContent = `The test stopped: ${(e as Error)?.message ?? e}`; }
    done.hidden = false; done.onclick = () => { restore(); location.reload(); };
    addEventListener('pagehide', restore, { once: true });
  };
  // Opened from a share link: fill the form and start (no home screen). Otherwise the home screen.
  if (link) { alFlight.value = link.typed; alTakeoff.value = link.takeoff; faLink(); alSeat.value = link.seat ? `${link.seat.row}${link.seat.letter}` : ''; startAlong(link.callsigns, alSeat.value); }
  else menu.goHome();

  startStats($('stats'), viewer.scene, () => {
    const cam = viewer.camera, c = Cesium.Cartographic.fromCartesian(cam.position);
    const g = viewer.scene.globe.getHeight(c);
    const agl = g === undefined ? 'n/a' : (c.height - g).toFixed(0);
    return `lat ${Cesium.Math.toDegrees(c.latitude).toFixed(4)} lon ${Cesium.Math.toDegrees(c.longitude).toFixed(4)}\n` +
      `hdg ${Cesium.Math.toDegrees(cam.heading).toFixed(0)} pitch ${Cesium.Math.toDegrees(cam.pitch).toFixed(0)}\n` +
      `alt ${c.height.toFixed(0)} m (ellipsoid), ${agl} m above ground\n` +
      `tiles ${viewer.scene.globe.tilesLoaded ? 'ready' : 'loading'}`;
  });
  Object.assign(window, { radio, viewer, sim, weather, fx, traffic, along, menu }); // handy for console debugging and the headless smoke check
}
