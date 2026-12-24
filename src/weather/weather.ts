import { AIRPORTS } from '../data/airports';
import { distanceKm } from '../globe/geo';
import { isa, STD_HPA } from '../flight/atmosphere';
import { fetchMetars, fetchMetarsBox, fetchPireps, fetchTaf, parsePrecip, WX_BASE, type CloudLayer, type Metar, type Pirep, type Precip } from './awc';
import { fetchOm, type OmData } from './openmeteo';
import { buildProfile, windAt, type WindProfile } from './wind';
import type { V3 } from '../flight/math';

export type WxMode = 'live' | 'frozen' | 'manual';
// precip: a METAR present-weather group ('-RA', 'SN'...) or '' for none.
export interface Manual { windDir: number; windKt: number; gustKt: number; visKm: number; cover: 'NONE' | 'FEW' | 'SCT' | 'BKN' | 'OVC'; cloudBaseFt: number; turb: 0 | 1 | 2 | 3 | -1; precip: string } // turb -1 = computed
export const DEFAULT_MANUAL: Manual = { windDir: 270, windKt: 10, gustKt: 0, visKm: 16, cover: 'NONE', cloudBaseFt: 4000, turb: -1, precip: '' };

// What the rest of the app reads. All numbers in SI.
export interface Conditions {
  profile: WindProfile; gustMs: number; visM: number; clouds: CloudLayer[]; groundElevM: number; cirrusPct: number; // high thin cloud (above 8 km)
  dT: number; qnhHpa: number; capeJkg: number; cloudPct: number; cb: boolean; surfaceWindMs: number; turbOverride: number | null; label: string; estimated: string[];
  precip: Precip | null;
}

const REFRESH_MS = 10 * 60_000, MOVE_KM = 40, MAX_STATION_KM = 150, RETRY_MS = 30_000, KT = 0.514444;
const COVER_PCT: Record<string, number> = { FEW: 20, SCT: 45, BKN: 75, OVC: 100, VV: 100 };
const CACHE_KEY = 'cielo-wx-v1';
const nearestAirportElevM = (lat: number, lon: number) =>
  AIRPORTS.reduce((b, a) => { const d = distanceKm(lat, lon, a.lat, a.lon); return d < b.d ? { d, e: a.elevM } : b; }, { d: Infinity, e: 0 }).e;

export class Weather {
  mode: WxMode = 'live';
  manual: Manual = { ...DEFAULT_MANUAL };
  pireps: Pirep[] = [];
  metar?: Metar; taf = ''; om?: OmData; stationKm = NaN; status = ''; fetchedAt = 0;
  // Manual cloud bases are above ground: measured from the nearest airport's elevation, as a METAR's are from its station.
  private manualElevM = 0;
  private force = false; private busy = false; private lastTry = 0; private lastPos: [number, number] | null = null;
  onChange: () => void = () => {};

  constructor() {
    try { // offline start: reuse the last data
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
      if (c?.fetchedAt) { this.metar = c.metar; this.taf = c.taf ?? ''; this.om = c.om; this.fetchedAt = c.fetchedAt; this.lastPos = c.pos ?? null; this.stationKm = c.stationKm ?? NaN; this.status = 'cached'; }
    } catch { /* ignore a broken cache */ }
  }

  // Allow an immediate refresh (after a spawn the position jumps).
  forceRefresh() { this.force = true; }

  // Call about once a second with the aircraft (or camera) position in degrees.
  tick(lat: number, lon: number, now = Date.now()) {
    if (this.mode === 'manual') this.manualElevM = nearestAirportElevM(lat, lon);
    if (this.mode !== 'live' || this.busy) return;
    if (this.force) { this.force = false; void this.refresh(lat, lon); return; } // runs as soon as any refresh in progress has finished
    if (now - this.lastTry < RETRY_MS) return;
    const stale = now - this.fetchedAt > REFRESH_MS, moved = !this.lastPos || distanceKm(lat, lon, this.lastPos[0], this.lastPos[1]) > MOVE_KM;
    if (stale || moved) void this.refresh(lat, lon);
  }

  async refresh(lat: number, lon: number) {
    if (this.busy) return;
    this.busy = true; this.lastTry = Date.now();
    const notes: string[] = [];
    try {
      // Ask for the 4 nearest airports in our own list by code (works for MMTO, MMSD, MMTJ, MMSM; the bulk box query misses them).
      const near = AIRPORTS.map(a => ({ a, d: distanceKm(lat, lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d).slice(0, 4);
      let ms: Metar[] = [];
      if (WX_BASE) {
        try { ms = await fetchMetars(near.map(n => n.a.icao)); } catch (e) { notes.push(`METAR: ${(e as Error).message}`); }
        if (!ms.length) try { ms = await fetchMetarsBox(`${(lat - 2).toFixed(1)},${(lon - 2).toFixed(1)},${(lat + 2).toFixed(1)},${(lon + 2).toFixed(1)}`); } catch { /* keep notes */ }
      } else notes.push('METAR: proxy not configured');
      const best = ms.map(m => ({ m, d: distanceKm(lat, lon, m.lat, m.lon) })).sort((x, y) => x.d - y.d)[0];
      if (best && best.d <= MAX_STATION_KM) {
        this.metar = best.m; this.stationKm = best.d;
        try { this.taf = await fetchTaf(best.m.icao); } catch { this.taf = ''; }
      } else if (ms.length) { this.metar = undefined; notes.push(`no METAR station within ${MAX_STATION_KM} km`); }
      if (WX_BASE) try { this.pireps = await fetchPireps(`${(lat - 3).toFixed(1)},${(lon - 3).toFixed(1)},${(lat + 3).toFixed(1)},${(lon + 3).toFixed(1)}`); } catch { this.pireps = []; }
      try { this.om = await fetchOm(lat, lon); } catch (e) { notes.push(`Open-Meteo: ${(e as Error).message}`); }
      if (this.metar || this.om) {
        this.fetchedAt = Date.now(); this.lastPos = [lat, lon];
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ metar: this.metar, taf: this.taf, om: this.om, fetchedAt: this.fetchedAt, pos: this.lastPos, stationKm: this.stationKm })); } catch { /* storage full */ }
      }
      this.status = notes.join('; ');
    } finally { this.busy = false; this.onChange(); }
  }

  get conditions(): Conditions {
    const est: string[] = [];
    if (this.mode === 'manual') {
      const m = this.manual, sp = m.windKt * KT;
      const profile = buildProfile({ elevM: -500, speedMs: sp, dirDeg: m.windDir });
      const clouds: CloudLayer[] = m.cover === 'NONE' ? [] : [{ cover: m.cover, baseM: m.cloudBaseFt * 0.3048 }];
      return { profile, gustMs: Math.max(sp, m.gustKt * KT), visM: m.visKm * 1000, clouds, groundElevM: this.manualElevM, cirrusPct: 35, dT: 0, qnhHpa: STD_HPA, capeJkg: 0, cloudPct: m.cover === 'NONE' ? 0 : COVER_PCT[m.cover], cb: false, surfaceWindMs: sp, turbOverride: m.turb < 0 ? null : m.turb, label: 'MANUAL', estimated: [], precip: parsePrecip(m.precip) };
    }
    const mt = this.metar, om = this.om;
    const elev = mt?.elevM ?? om?.elevM ?? 0;
    const speed = mt?.windMs ?? om?.wind10Ms ?? 0;
    const profile = buildProfile({ elevM: elev, speedMs: speed, dirDeg: mt ? mt.windDirDeg : om?.wind10Dir ?? 0 }, om);
    if (!om) est.push('winds aloft unavailable: surface wind used at all altitudes');
    // Temperature offset from standard: sets air density (hot day = longer takeoff).
    let dT = 0;
    if (mt?.tempC != null) dT = mt.tempC + 273.15 - isa(mt.elevM).T; else if (om) dT = om.temp2mC + 273.15 - isa(om.elevM).T;
    // Sea-level pressure: the METAR altimeter setting, else the model's mean sea-level pressure. Values outside 850-1100 hPa
    // are treated as a broken report and ignored.
    const okP = (v: number | null | undefined): v is number => typeof v === 'number' && v >= 850 && v <= 1100;
    const qnhHpa = okP(mt?.altimHpa) ? mt.altimHpa : okP(om?.pressureMslHpa) ? om.pressureMslHpa : STD_HPA;
    return {
      profile, // An observed METAR wins over the model: no gust in the report means no gust. The model gust is used only without a METAR.
      gustMs: Math.max(speed, mt ? (mt.gustMs ?? speed) : (om?.gust10Ms ?? speed)), visM: mt ? (mt.visCapped ? 40000 : mt.visM) : 40000, clouds: mt?.clouds ?? [], groundElevM: elev, cirrusPct: om?.cloudHigh ?? 0,
      dT, qnhHpa, capeJkg: om?.capeJkg ?? 0, turbOverride: null, surfaceWindMs: speed,
      cloudPct: mt ? Math.max(0, ...mt.clouds.map(c => COVER_PCT[c.cover])) : Math.max(om?.cloudLow ?? 0, om?.cloudMid ?? 0),
      cb: !!mt && /(FEW|SCT|BKN|OVC)\d{3}(CB|TCU)/.test(mt.raw), label: this.mode.toUpperCase(), estimated: est, precip: mt ? parsePrecip(mt.raw) : null,
    };
  }

  // Mean wind (NED, m/s) at an altitude above sea level.
  windAt(hMsl: number): V3 { return windAt(this.conditions.profile, hMsl); }

  // The most relevant recent pilot report: within 150 km, 3 hours and 3,000 ft of the aircraft. Weight falls with distance and age.
  pirepNear(lat: number, lon: number, altMsl: number, now = Date.now()): { rating: number; weight: number } | null {
    let best: { rating: number; weight: number } | null = null;
    for (const p of this.pireps) {
      const d = distanceKm(lat, lon, p.lat, p.lon), age = (now - p.obsTime) / 3_600_000;
      if (d > 150 || age > 3) continue;
      if (p.fltLvl !== null && Math.abs(p.fltLvl * 100 * 0.3048 - altMsl) > 915) continue;
      const w = (1 - d / 150) * (1 - age / 3);
      if (!best || p.turbulence * w > best.rating * best.weight) best = { rating: p.turbulence, weight: w };
    }
    return best;
  }

  ageMin(): number { return this.fetchedAt ? Math.round((Date.now() - this.fetchedAt) / 60000) : NaN; }

  describe(): string {
    if (this.mode === 'manual') { const m = this.manual; return `WEATHER MANUAL\nwind ${m.windDir}° ${m.windKt} kt G${m.gustKt}\nvis ${m.visKm} km  cloud ${m.cover}`; }
    const l: string[] = [`WEATHER ${this.mode.toUpperCase()}`];
    const mt = this.metar;
    if (mt) {
      const age = Math.round((Date.now() - mt.obsTime) / 60000);
      l.push(`${mt.icao} ${Number.isFinite(this.stationKm) ? this.stationKm.toFixed(0) + ' km' : ''}  obs ${age} min ago`, mt.raw.replace(/^METAR /, '').replace(/ RMK.*/, ''));
    } else l.push('no METAR station in range');
    if (this.om) l.push(`aloft: Open-Meteo model ${this.ageMin()} min old`, `CAPE ${this.om.capeJkg.toFixed(0)} J/kg`);
    if (this.status) l.push(`(${this.status})`);
    l.push('Data: aviationweather.gov, Open-Meteo.com (CC BY 4.0)');
    return l.join('\n');
  }
}
