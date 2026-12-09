// aviationweather.gov Data API (METAR, TAF, PIREP). Docs: https://aviationweather.gov/data/api/
// Verified 2026-12-07: no CORS headers (so browsers need our proxy), limit 100 requests/min, data refreshes about once a minute.
// JSON units: wind and gust in knots, visibility in statute miles (string "10+" means 10 or more), cloud base in feet above ground,
// temperature in Celsius, altimeter in hPa, station elevation in meters.
const FT = 0.3048, SM = 1609.344, KT = 0.514444;

export type Cover = 'FEW' | 'SCT' | 'BKN' | 'OVC' | 'VV';
export interface CloudLayer { cover: Cover; baseM: number } // base above ground level, meters
export interface Metar {
  icao: string; name: string; lat: number; lon: number; elevM: number; obsTime: number; // ms since epoch
  tempC: number | null; dewC: number | null; windDirDeg: number | null; // null = variable
  windMs: number; gustMs: number | null; visM: number; visCapped: boolean; altimHpa: number | null;
  clouds: CloudLayer[]; raw: string;
}

const num = (v: unknown): number | null => { const n = typeof v === 'string' ? parseFloat(v) : (v as number); return Number.isFinite(n) ? n : null; };

// Returns null if the record has no usable position or time.
export function parseMetar(j: Record<string, unknown>): Metar | null {
  const lat = num(j.lat), lon = num(j.lon), t = num(j.obsTime);
  if (lat === null || lon === null || t === null || typeof j.icaoId !== 'string') return null;
  const visRaw = j.visib, visNum = num(visRaw);
  const clouds: CloudLayer[] = [];
  for (const c of (Array.isArray(j.clouds) ? j.clouds : []) as { cover?: string; base?: number | null }[]) {
    if (c.cover && ['FEW', 'SCT', 'BKN', 'OVC', 'VV'].includes(c.cover) && typeof c.base === 'number') clouds.push({ cover: c.cover as Cover, baseM: c.base * FT });
  }
  const gust = num(j.wgst);
  return {
    icao: j.icaoId, name: String(j.name ?? j.icaoId), lat, lon, elevM: num(j.elev) ?? 0, obsTime: t * 1000,
    tempC: num(j.temp), dewC: num(j.dewp), windDirDeg: j.wdir === 'VRB' ? null : num(j.wdir),
    windMs: (num(j.wspd) ?? 0) * KT, gustMs: gust === null ? null : gust * KT,
    visM: (visNum ?? 10) * SM, visCapped: typeof visRaw === 'string' && visRaw.endsWith('+'),
    altimHpa: num(j.altim), clouds, raw: String(j.rawOb ?? ''),
  };
}
export const parseMetars = (arr: unknown): Metar[] => (Array.isArray(arr) ? arr : []).map(parseMetar).filter((m): m is Metar => m !== null);

export interface Pirep { lat: number; lon: number; obsTime: number; fltLvl: number | null; turbulence: number; raw: string } // turbulence 0..3 (none, light, moderate, severe)
const TB: Record<string, number> = { NEG: 0, SMTH: 0, LGT: 1, 'LGT-MOD': 1.5, MOD: 2, 'MOD-SEV': 2.5, SEV: 3, EXTRM: 3 };
export function parsePireps(arr: unknown): Pirep[] {
  const out: Pirep[] = [];
  for (const p of (Array.isArray(arr) ? arr : []) as Record<string, unknown>[]) {
    const lat = num(p.lat), lon = num(p.lon), t = num(p.obsTime);
    if (lat === null || lon === null || t === null) continue;
    const ints = [p.tbInt1, p.tbInt2].map(v => (typeof v === 'string' ? TB[v.toUpperCase()] : undefined)).filter((v): v is number => v !== undefined);
    if (!ints.length) continue; // only reports that say something about turbulence
    out.push({ lat, lon, obsTime: t * 1000, fltLvl: num(p.fltLvl), turbulence: Math.max(...ints), raw: String(p.rawOb ?? '') });
  }
  return out;
}

// Base URL of the proxy: '/wx' in dev (Vite proxy), the Cloudflare Worker URL in production.
export const WX_BASE: string = import.meta.env.VITE_WX_API ?? (import.meta.env.DEV ? '/wx' : '');

async function getJson(path: string): Promise<unknown> {
  if (!WX_BASE) throw new Error('weather proxy not configured');
  const r = await fetch(`${WX_BASE}/awc/${path}`);
  if (!r.ok) throw new Error(`aviationweather ${r.status}`);
  return r.json();
}
export const fetchMetars = async (ids: string[]) => parseMetars(await getJson(`metar?ids=${ids.join(',')}&format=json`));
export const fetchMetarsBox = async (b: string) => parseMetars(await getJson(`metar?bbox=${b}&format=json`));
export async function fetchTaf(icao: string): Promise<string> {
  const a = await getJson(`taf?ids=${icao}&format=json`) as { rawTAF?: string }[];
  return a[0]?.rawTAF ?? '';
}
export const fetchPireps = async (bbox: string) => parsePireps(await getJson(`pirep?bbox=${bbox}&age=3&format=json`));

// Precipitation from a METAR's present-weather groups: intensity "-" light, none moderate, "+" heavy, then an optional
// descriptor (SH showers, TS thunderstorm, FZ freezing...), then precipitation codes (DZ drizzle, RA rain, SN snow, SG snow
// grains, PL ice pellets, GR hail, GS small hail, IC ice crystals, UP unknown). Sources: FMH-1 chapter 8
// (https://webarchive.library.unt.edu/eot2008/20090115024600/http:/www.ofcm.gov/fmh-1/pdf/H-CH8.pdf), NZ CAA aerodrome weather
// codes (https://www.aviation.govt.nz/assets/licensing-and-certification/meteorology/aerodrome-weather-codes.pdf).
// The first precipitation group in the report is used; "VC" (in the vicinity), "RE" (recent) and the remarks are not
// precipitation at the station. intensity: 0.35 light, 0.65 moderate, 1 heavy (scale for the visual effect, a taste value).
export type PrecipKind = 'rain' | 'drizzle' | 'snow';
export interface Precip { kind: PrecipKind; intensity: number }
export function parsePrecip(raw: string): Precip | null {
  for (const tok of raw.split(' RMK')[0].trim().split(/\s+/)) {
    const m = /^([-+])?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|PL|GR|GS|IC|UP)+)$/.exec(tok);
    if (!m) continue;
    const first = m[3].slice(0, 2);
    const kind: PrecipKind = first === 'DZ' ? 'drizzle' : first === 'SN' || first === 'SG' || first === 'IC' ? 'snow' : 'rain';
    return { kind, intensity: m[1] === '-' ? 0.35 : m[1] === '+' ? 1 : 0.65 };
  }
  return null;
}
