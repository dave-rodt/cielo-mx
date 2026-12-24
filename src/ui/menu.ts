import * as Cesium from 'cesium';
import './menu.css';
import type { AircraftConfig } from '../flight/aircraft';
import { countryName, SUGGESTED, type Airport } from '../data/airports';
import { sunsetSolarHour } from '../globe/geo';
import { frameCap } from '../globe/globe';
import { tilesIdle } from '../globe/tiles';

// Game screens over the live globe: home, flight setup, hangar, loading and pause. They drive the existing menu controls
// (the selects and inputs in index.html, whose handlers in main.ts do the work), so spawning, weather and traffic are unchanged.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
// Lower case without accents, so 'cancun' finds Cancún.
const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const imgOf = (id: string) => `${import.meta.env.BASE_URL}img/aircraft/${id}.webp`;
const fire = (id: string, ev = 'change') => $(id).dispatchEvent(new Event(ev));
const setVal = (id: string, v: string) => { $<HTMLInputElement>(id).value = v; };
const BACK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5l-7 7 7 7"/></svg>';
const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export type Screen = 'home' | 'setup' | 'hangar' | 'loading' | 'pause';
export interface MenuHooks {
  viewer: Cesium.Viewer;
  aircraft: AircraftConfig[];
  airports: Airport[];          // the brief's airports first
  fly: (kind: 'ground' | 'final') => Promise<void>; // resolves once the aircraft is placed
  running: () => boolean;
  paused: () => boolean;
  setPaused: (p: boolean) => void;
  restart: () => void;
  stop: () => void;             // end the flight
  setMenuOpen: (open: boolean) => void;
  showTab: (tab: string) => void; // the options panel's tab
}

type TimeChoice = 'now' | 'morning' | 'noon' | 'golden' | 'night';
type WxChoice = 'live' | 'clear' | 'scattered' | 'overcast' | 'windy' | 'rain';
const TIMES: [TimeChoice, string][] = [['now', 'Now'], ['morning', 'Morning'], ['noon', 'Noon'], ['golden', 'Golden hour'], ['night', 'Night']];
// Manual weather presets: [wind from, kt, gust, visibility km, cover, base ft above ground, precipitation]. Made-up skies, not real reports.
const WX: [WxChoice, string, [number, number, number, number, string, number, string] | null][] = [
  ['live', 'Live', null], ['clear', 'Clear', [270, 5, 0, 60, 'NONE', 4000, '']], ['scattered', 'Scattered', [250, 10, 0, 30, 'SCT', 3500, '']],
  ['overcast', 'Low overcast', [200, 12, 0, 8, 'OVC', 1200, '']], ['windy', 'Windy', [300, 22, 32, 20, 'BKN', 5000, '']],
  ['rain', 'Rain', [160, 12, 20, 5, 'OVC', 1500, 'RA']],
];
const TIPS = [
  matchMedia('(pointer: coarse)').matches ? 'The menu button at the top left pauses the flight.' : 'Press Esc to pause, restart or change your flight.',
  'Change the camera for the chase, cockpit and tower views. In the cockpit, drag to look around.',
  'ILS guides you to the runway ahead. The A320neo can land itself.',
  'Live weather comes from the nearest airport report, updated as you fly.',
  'Tap a live aircraft on the map or the globe to follow it.',
  'On final, aim for the PAPI: two white and two red lights means on the glide path.',
  'Your landings are rated and kept in the Logbook.',
];

interface Setup { time: TimeChoice; wx: WxChoice; start: 'ground' | 'final' }

export class Menu {
  screen: Screen | null = null;
  private setup: Setup = { time: 'now', wx: 'live', start: 'ground', ...JSON.parse(localStorage.getItem('setup') ?? '{}') };
  private query = ''; private country = ''; // '' = the suggested airports
  private wasPaused = false;
  private sheetBack: Screen | null = null;

  constructor(private h: MenuHooks) {
    document.body.insertAdjacentHTML('beforeend', this.html());
    $('menuBtn').onclick = () => this.openPause();
    document.querySelectorAll<HTMLButtonElement>('#home .tile').forEach(b => { b.onclick = () => this.homeGo(b.dataset.go!); });
    document.querySelectorAll<HTMLButtonElement>('[data-back]').forEach(b => { b.onclick = () => this.escape(); });
    document.querySelectorAll<HTMLButtonElement>('#pause [data-p]').forEach(b => { b.onclick = () => this.pauseGo(b.dataset.p!); });
    $('suAc').onclick = () => this.show('hangar');
    const search = $<HTMLInputElement>('suSearch');
    search.oninput = () => { this.query = norm(search.value.trim()); this.renderAirports(); };
    search.onkeydown = e => { if (e.key === 'Enter') (search.parentElement!.querySelector('.apt') as HTMLButtonElement | null)?.click(); if (e.key === 'Escape') search.blur(); };
    const cs = $<HTMLSelectElement>('suCountry'), n = new Map<string, number>();
    for (const a of h.airports) n.set(a.country, (n.get(a.country) ?? 0) + 1);
    const opt = (iso: string) => new Option(`${countryName(iso)} (${n.get(iso)})`, iso);
    cs.add(new Option('Suggested airports', '')); cs.add(opt('MX'));
    for (const iso of [...n.keys()].filter(i => i !== 'MX').sort((a, b) => countryName(a).localeCompare(countryName(b)))) cs.add(opt(iso));
    cs.onchange = () => { this.country = cs.value; this.query = search.value = ''; this.renderAirports(); $('suApts').scrollTop = 0; };
    $('suFly').onclick = () => void this.fly();
    $('sheetClose').onclick = () => this.closeSheet();
    $('sheetX').onclick = () => this.closeSheet();
    $('sheetDim').onclick = () => this.closeSheet();
  }

  // Escape (or a back button): one step back.
  escape() {
    if (document.body.classList.contains('sheetOpen')) return this.closeSheet();
    switch (this.screen) {
      case 'hangar': return this.show('setup');
      case 'setup': return this.goHome();
      case 'pause': return this.resume();
      case null: if (this.h.running()) this.openPause(); return;
    }
  }

  show(s: Screen | null) {
    for (const id of ['home', 'setup', 'hangar', 'loading', 'pause']) $(id).classList.toggle('on', id === s);
    $('loading').classList.remove('out');
    this.screen = s;
    if (s !== 'home') this.wake(); // every way out of the home screen: at its 4 frames a second a flight runs in slow motion
    document.body.classList.toggle('homeOn', s === 'home'); $('splash').classList.add('gone');
    if (s) $('result').classList.remove('on');
    document.body.classList.toggle('menu', s !== null);
    this.h.setMenuOpen(s !== null);
    if (s === 'setup') this.renderSetup();
    if (s === 'hangar') this.renderHangar();
  }

  goHome() {
    if (this.h.running()) this.h.stop();
    this.show('home');
    this.rest();
  }

  goSetup() {
    if (this.h.running()) this.h.stop();
    this.wake();
    this.show('setup');
    this.flyToAirport();
  }

  private homeGo(go: string) {
    if (go === 'free') this.goSetup();
    else this.openSheet(go === 'along' ? 'along' : go === 'log' ? 'log' : 'set');
  }

  // The options panel as a centered sheet. From the home screen only the chosen tab shows; from the pause menu all tabs.
  openSheet(tab: string, tabs = false) {
    this.sheetBack = this.screen;
    $('panel').classList.add('sheet'); $('panel').classList.remove('collapsed');
    $('tabs').style.display = tabs ? '' : 'none';
    $('sheetTitle').textContent = tabs ? 'Options' : { along: 'Fly Alongside', log: 'Logbook', set: 'Settings' }[tab] ?? 'Options';
    document.body.classList.add('sheetOpen');
    this.h.showTab(tab);
  }
  closeSheet() {
    $('panel').classList.remove('sheet'); $('tabs').style.display = '';
    document.body.classList.remove('sheetOpen');
    if (this.h.running()) $('panel').classList.add('collapsed');
    if (this.sheetBack) this.show(this.sheetBack);
  }
  // Fly Alongside started from the sheet: leave the menus once it has found the flight.
  alongStarted() {
    if (!document.body.classList.contains('sheetOpen')) return;
    $('panel').classList.remove('sheet'); $('tabs').style.display = ''; document.body.classList.remove('sheetOpen');
    this.wake(); this.show(null);
  }

  // Leave every screen (the performance test starts its own flight).
  leave() { $('panel').classList.remove('sheet'); $('tabs').style.display = ''; document.body.classList.remove('sheetOpen'); this.wake(); this.show(null); }

  openPause() {
    if (!this.h.running() || this.screen) return;
    this.wasPaused = this.h.paused(); this.h.setPaused(true);
    this.show('pause');
  }
  private resume() { this.show(null); this.h.setPaused(this.wasPaused); }
  private pauseGo(p: string) {
    if (p === 'resume') this.resume();
    else if (p === 'restart') { this.show(null); this.h.restart(); }
    else if (p === 'setup') this.goSetup();
    else if (p === 'options') this.openSheet('fly', true);
    else if (p === 'home') this.goHome();
  }

  // The home screen shows a picture taken in the game (index.html #boot). Behind it the globe waits at the chosen airport, almost idle.
  private rest() { frameCap.idle = true; this.h.viewer.scene.screenSpaceCameraController.enableInputs = false; this.flyToAirport(0); }
  private wake() {
    if (!frameCap.idle) return;
    frameCap.idle = false;
    if (!this.h.running()) this.h.viewer.scene.screenSpaceCameraController.enableInputs = true; // a flight sets its own camera inputs
  }

  private airport() { const icao = $<HTMLSelectElement>('airport').value; return this.h.airports.find(a => a.icao === icao) ?? this.h.airports[0]; }
  private flyToAirport(duration = 2.2) {
    const a = this.airport(), v = this.h.viewer;
    v.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    // 7 km up, looking north 40 degrees down: the airport sits in the middle of the free space right of the panel.
    v.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(a.lon - 0.03, a.lat - 0.075, a.elevM + 7000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-40), roll: 0 }, duration });
  }

  // Card after a landing or a crash. A landing card closes by itself, so you can taxi on.
  private cardTimer = 0;
  result(r: { title: string; score?: number; lines: [string, string][]; crash?: boolean; replay?: () => boolean }) {
    const el = $('result'), stars = r.score === undefined ? 0 : r.score >= 90 ? 3 : r.score >= 70 ? 2 : r.score >= 45 ? 1 : 0;
    el.className = 'on' + (r.crash ? ' crash' : '');
    el.innerHTML = (r.crash ? '' : `<div class="stars" aria-label="${stars} of 3 stars">${'★★★'.split('').map((c, i) => `<i class="${i < stars ? 'on' : ''}">${c}</i>`).join('')}</div>`) +
      `<h2>${esc(r.title)}</h2>` + r.lines.map(([k, v]) => `<div class="ln"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') +
      `<div class="bt"><button class="btn pri" data-r="again">Fly again</button>${r.replay ? '<button class="btn" data-r="replay">Replay</button>' : ''}<button class="btn" data-r="${r.crash ? 'home' : 'close'}">${r.crash ? 'Main menu' : 'Continue'}</button></div>`;
    el.querySelectorAll<HTMLButtonElement>('[data-r]').forEach(b => { b.onclick = () => { el.classList.remove('on'); if (b.dataset.r === 'again') this.h.restart(); if (b.dataset.r === 'replay') r.replay!(); if (b.dataset.r === 'home') this.goHome(); }; });
    clearTimeout(this.cardTimer); if (!r.crash) this.cardTimer = window.setTimeout(() => el.classList.remove('on'), 15000);
  }

  private save() { localStorage.setItem('setup', JSON.stringify(this.setup)); }
  private chips(el: string, items: [string, string][], cur: string, pick: (k: string) => void) {
    const box = $(el); box.textContent = '';
    for (const [k, label] of items) {
      const b = document.createElement('button'); b.className = 'chip' + (k === cur ? ' on' : ''); b.textContent = label;
      b.onclick = () => { pick(k); this.renderSetup(); }; box.append(b);
    }
  }

  private renderSetup() {
    const ac = this.h.aircraft.find(a => a.id === $<HTMLSelectElement>('aircraft').value) ?? this.h.aircraft[0];
    $('suAc').innerHTML = `<img src="${imgOf(ac.id)}" alt=""><div><b>${esc(ac.name)}</b><span>${esc(ac.card.role)}</span></div><em>Change</em>`;
    this.renderAirports();
    const rwy = $<HTMLSelectElement>('runway');
    this.chips('suRwy', [...rwy.options].map(o => [o.value, o.text.replace(/ \((\d+) m\)/, (_, m) => ` · ${(+m).toLocaleString('en-US')} m`)]), rwy.value,
      k => { rwy.value = k; fire('runway'); });
    this.chips('suStart', [['ground', 'On the runway'], ['final', '5 NM final']], this.setup.start, k => { this.setup.start = k as Setup['start']; this.save(); });
    this.chips('suTime', TIMES, this.setup.time, k => { this.setup.time = k as TimeChoice; this.save(); });
    this.chips('suWx', WX.map(([k, l]) => [k, l]), this.setup.wx, k => { this.setup.wx = k as WxChoice; this.save(); });
    const tfc = $<HTMLSelectElement>('trafficMode');
    this.chips('suTfc', [['on', 'On'], ['off', 'Off']], tfc.value, k => { tfc.value = k; fire('trafficMode'); });
    const a = this.airport(), r = rwy.options[rwy.selectedIndex]?.text.split(' ')[0] ?? '';
    $('suSum').innerHTML = `<b>${esc(ac.short)}</b> · ${esc(a.icao)} ${esc(a.city)} · ${this.setup.start === 'ground' ? `runway ${esc(r)}` : `5 NM final ${esc(r)}`}<br>` +
      `${esc(TIMES.find(t => t[0] === this.setup.time)![1])} · ${esc(WX.find(w => w[0] === this.setup.wx)![1])} weather`;
  }

  private renderAirports() {
    const cur = this.airport(), q = this.query;
    const list = q ? this.h.airports.filter(a => [a.icao, a.iata, a.city, a.name, countryName(a.country)].some(s => s && norm(s).includes(q))).slice(0, 40)
      : this.country ? this.h.airports.filter(a => a.country === this.country)
      : [cur, ...Object.keys(SUGGESTED).map(i => this.h.airports.find(a => a.icao === i)!).filter(a => a && a !== cur)];
    const box = $('suApts'); box.textContent = '';
    if (!list.length) { box.innerHTML = '<span class="cap" style="padding:8px">No airport found</span>'; return; }
    for (const a of list) {
      const b = document.createElement('button'); b.className = 'apt' + (a === cur ? ' on' : '');
      const live = SUGGESTED[a.icao];
      b.innerHTML = `<b>${esc(a.iata || a.icao)}</b><span><i>${esc(a.city || a.name)}</i>${esc(a.country === 'MX' ? a.name : `${countryName(a.country)} · ${a.name}`)}</span>` +
        (live && live !== 'few' ? `<em class="${live}" title="Aircraft seen by live tracking around this airport">${live === 'strong' ? 'Busy live traffic' : 'Live traffic'}</em>` : '');
      b.onclick = () => {
        const sel = $<HTMLSelectElement>('airport'); if (sel.value === a.icao) return;
        sel.value = a.icao; fire('airport'); this.renderSetup(); this.flyToAirport();
      };
      box.append(b);
    }
  }

  private renderHangar() {
    const sel = $<HTMLSelectElement>('aircraft'), grid = $('hgGrid'); grid.textContent = '';
    for (const ac of this.h.aircraft) {
      const b = document.createElement('button'); b.className = 'ac' + (ac.id === sel.value ? ' on' : '');
      b.innerHTML = `<img src="${imgOf(ac.id)}" alt="${esc(ac.name)}"><div class="info"><b>${esc(ac.name)}</b><span>${esc(ac.card.role)}</span>` +
        `<dl>${ac.card.stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>`;
      b.onclick = () => { sel.value = ac.id; fire('aircraft'); this.show('setup'); };
      grid.append(b);
    }
  }

  // Applies the time and weather choices to the options panel's controls.
  private applyConditions() {
    const a = this.airport(), tm = $<HTMLSelectElement>('timeMode');
    if (this.setup.time === 'now') tm.value = 'real';
    else {
      const sunset = sunsetSolarHour(a.lat, new Date());
      const h = { morning: 8.5, noon: 12.5, golden: sunset - 0.5, night: sunset + 2.5 }[this.setup.time];
      tm.value = 'custom'; setVal('hour', String(Math.round(h * 2) / 2)); fire('hour', 'input');
    }
    fire('timeMode');
    const w = WX.find(x => x[0] === this.setup.wx)![2], wm = $<HTMLSelectElement>('wxMode');
    if (!w) wm.value = 'live';
    else {
      wm.value = 'manual';
      ['mDir', 'mKt', 'mGust', 'mVis', 'mCover', 'mBase', 'mPrecip'].forEach((id, i) => setVal(id, String(w[i])));
      setVal('mTurb', '-1');
    }
    fire('wxMode');
  }

  private async fly() {
    const btn = $<HTMLButtonElement>('suFly'); if (btn.disabled) return;
    btn.disabled = true; $('suErr').textContent = '';
    const ac = this.h.aircraft.find(a => a.id === $<HTMLSelectElement>('aircraft').value) ?? this.h.aircraft[0], a = this.airport();
    const rwy = $<HTMLSelectElement>('runway'), r = rwy.options[rwy.selectedIndex]?.text.split(' ')[0] ?? '';
    $('loading').style.backgroundImage = `url("${imgOf(ac.id)}")`;
    $('ldTitle').innerHTML = `${esc(a.city)}<small>${esc(a.icao)} · ${this.setup.start === 'ground' ? 'runway' : '5 NM final'} ${esc(r)}</small>`;
    $('ldLine').textContent = `${ac.name} · ${TIMES.find(t => t[0] === this.setup.time)![1]} · ${WX.find(w => w[0] === this.setup.wx)![1]} weather`;
    $('ldTip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    const bar = $('ldBar'); bar.style.width = '8%';
    this.show('loading');
    this.applyConditions();
    const t0 = performance.now(), statusEl = $('status');
    const poll = setInterval(() => { $('ldStatus').textContent = statusEl.textContent || 'Loading terrain…'; }, 200);
    try {
      await this.h.fly(this.setup.start);
      this.h.setPaused(true);
      bar.style.width = '40%';
      await this.waitTiles(p => { bar.style.width = `${40 + 60 * p}%`; });
      const wait = 1800 - (performance.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
      bar.style.width = '100%';
      $('loading').classList.add('out');
      await new Promise(r => setTimeout(r, 450));
      this.show(null); this.h.setPaused(false);
    } catch (e) {
      this.show('setup'); $('suErr').textContent = `Could not start the flight: ${(e as Error)?.message ?? e}`;
    } finally { clearInterval(poll); btn.disabled = false; }
  }

  // Waits until the ground around the aircraft has loaded (Cesium's tile queue empties twice in a row), at most 15 s.
  private waitTiles(progress: (p: number) => void) {
    const g = this.h.viewer.scene.globe;
    return new Promise<void>(done => {
      let most = 1, calm = 0;
      const off = g.tileLoadProgressEvent.addEventListener((q: number) => { most = Math.max(most, q); progress(1 - q / most); });
      const iv = setInterval(() => {
        calm = (g.show ? g.tilesLoaded : true) && tilesIdle() ? calm + 1 : 0;
        if (calm >= 2) finish();
      }, 250);
      const to = setTimeout(() => finish(), 15000);
      const finish = () => { off(); clearInterval(iv); clearTimeout(to); progress(1); done(); };
    });
  }

  private html() {
    return `
<button id="menuBtn" aria-label="Menu">${icon('<path d="M4 7h16M4 12h16M4 17h16"/>').replace('<svg', '<svg width="22" height="22"')}</button>
<div id="sheetDim"></div>
<div id="home" class="scr">
  <div class="brand"><div class="logo">CIELO <i>MX</i></div><p>Fly Mexico and the world with real weather and live traffic.</p></div>
  <div class="tiles">
    <button class="tile" data-go="free" style="background-image:url('${imgOf('c172')}')"><div class="t"><b>Free Flight</b><span>Choose a plane, an airport and the sky</span></div></button>
    <button class="tile" data-go="along" style="background-image:url('${imgOf('a320')}')"><div class="t"><b>Fly Alongside</b><span>Fly next to a real airliner, live</span></div></button>
    <button class="tile" data-go="log">${icon('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6"/>')}<div class="t"><b>Logbook</b><span>Your flights and landings</span></div></button>
    <button class="tile" data-go="set">${icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>')}<div class="t"><b>Settings</b><span>Quality, sound and controls</span></div></button>
  </div>
  <div class="foot">Weather: aviationweather.gov, <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0) · Traffic: <a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> (<a href="https://opendatacommons.org/licenses/odbl/1.0/" target="_blank" rel="noopener">ODbL</a>) · Map © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</div>
</div>
<div id="setup" class="scr">
  <div class="side">
    <header><button class="back" data-back aria-label="Back">${BACK}</button><h2>Free Flight</h2></header>
    <div class="body">
      <div class="sect"><span class="cap">Aircraft</span><button class="acCard" id="suAc"></button></div>
      <div class="sect"><span class="cap">Departure</span><select class="search" id="suCountry" aria-label="Country"></select><input class="search" id="suSearch" placeholder="Search airport, city, country or code" autocomplete="off" spellcheck="false"><div class="apts" id="suApts"></div></div>
      <div class="sect"><span class="cap">Runway</span><div class="chips" id="suRwy"></div></div>
      <div class="sect"><span class="cap">Start</span><div class="chips" id="suStart"></div></div>
      <div class="sect"><span class="cap">Time of day</span><div class="chips" id="suTime"></div></div>
      <div class="sect"><span class="cap">Weather</span><div class="chips" id="suWx"></div></div>
      <div class="sect"><span class="cap">Live traffic</span><div class="chips" id="suTfc"></div></div>
    </div>
  </div>
  <div class="go"><div class="sum" id="suSum"></div><button class="fly" id="suFly">FLY</button><div class="err" id="suErr"></div></div>
</div>
<div id="hangar" class="scr"><header><button class="back" data-back aria-label="Back">${BACK}</button><h2>Hangar</h2></header><div class="grid" id="hgGrid"></div></div>
<div id="loading" class="scr"><div class="info"><span class="cap">Free Flight</span><h1 id="ldTitle"></h1><div class="line" id="ldLine"></div>
  <div class="bar"><i id="ldBar"></i></div><div class="status" id="ldStatus"></div><div class="tip" id="ldTip"></div></div></div>
<div id="pause" class="scr"><div class="col"><h2>PAUSED</h2>
  <button class="btn pri" data-p="resume">Resume</button><button class="btn" data-p="restart">Restart flight</button>
  <button class="btn" data-p="setup">Change flight</button><button class="btn" data-p="options">Options</button>
  <button class="btn" data-p="home">Main menu</button></div></div>`;
  }
}
