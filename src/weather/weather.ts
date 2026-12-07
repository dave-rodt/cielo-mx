import { AIRPORTS } from '../data/airports';
import { distanceKm } from '../globe/geo';
import { isa } from '../flight/atmosphere';
import { fetchMetars, fetchMetarsBox, fetchTaf, WX_BASE, type CloudLayer, type Metar } from './awc';
import { fetchOm, type OmData } from './openmeteo';
import { buildProfile, windAt, type WindProfile } from './wind';
import type { V3 } from '../flight/math';

export type WxMode = 'live' | 'frozen' | 'manual';
export interface Manual { windDir: number; windKt: number; gustKt: number; visKm: number; cover: 'NONE' | 'FEW' | 'SCT' | 'BKN' | 'OVC'; cloudBaseFt: number; turb: 0 | 1 | 2 | 3 | -1 } // turb -1 = computed
export const DEFAULT_MANUAL: Manual = { windDir: 270, windKt: 10, gustKt: 0, visKm: 16, cover: 'NONE', cloudBaseFt: 4000, turb: -1 };

// What the rest of the app reads. All numbers in SI.
export interface Conditions {
  profile: WindProfile; gustMs: number; visM: number; clouds: CloudLayer[]; groundElevM: number;
  dT: number; capeJkg: number; turbOverride: number | null; label: string; estimated: string[];
}

const REFRESH_MS = 10 * 60_000, MOVE_KM = 40, MAX_STATION_KM = 150, RETRY_MS = 30_000, KT = 0.514444;
const CACHE_KEY = 'cielo-wx-v1';

export class Weather {
  mode: WxMode = 'live';
  manual: Manual = { ...DEFAULT_MANUAL };
  metar?: Metar; taf = ''; om?: OmData; stationKm = NaN; status = ''; fetchedAt = 0;
  private busy = false; private lastTry = 0; private lastPos: [number, number] | null = null;
  onChange: () => void = () => {};

  constructor() {
    try { // offline start: reuse the last data
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
      if (c?.fetchedAt) { this.metar = c.metar; this.taf = c.taf ?? ''; this.om = c.om; this.fetchedAt = c.fetchedAt; this.lastPos = c.pos ?? null; this.stationKm = c.stationKm ?? NaN; this.status = 'cached'; }
    } catch { /* ignore a broken cache */ }
  }

  // Call about once a second with the aircraft (or camera) position in degrees.
  tick(lat: number, lon: number, now = Date.now()) {
    if (this.mode !== 'live' || this.busy || now - this.lastTry < RETRY_MS) return;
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
      return { profile, gustMs: Math.max(sp, m.gustKt * KT), visM: m.visKm * 1000, clouds, groundElevM: 0, dT: 0, capeJkg: 0, turbOverride: m.turb < 0 ? null : m.turb, label: 'MANUAL', estimated: [] };
    }
    const mt = this.metar, om = this.om;
    const elev = mt?.elevM ?? om?.elevM ?? 0;
    const speed = mt?.windMs ?? om?.wind10Ms ?? 0;
    const profile = buildProfile({ elevM: elev, speedMs: speed, dirDeg: mt ? mt.windDirDeg : om?.wind10Dir ?? 0 }, om);
    if (!om) est.push('winds aloft unavailable: surface wind used at all altitudes');
    // Temperature offset from standard: sets air density (hot day = longer takeoff).
    let dT = 0;
    if (mt?.tempC != null) dT = mt.tempC + 273.15 - isa(mt.elevM).T; else if (om) dT = om.temp2mC + 273.15 - isa(om.elevM).T;
    return {
      profile, gustMs: Math.max(speed, mt?.gustMs ?? om?.gust10Ms ?? speed), visM: mt?.visM ?? 16000, clouds: mt?.clouds ?? [], groundElevM: elev,
      dT, capeJkg: om?.capeJkg ?? 0, turbOverride: null, label: this.mode.toUpperCase(), estimated: est,
    };
  }

  // Mean wind (NED, m/s) at an altitude above sea level.
  windAt(hMsl: number): V3 { return windAt(this.conditions.profile, hMsl); }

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
