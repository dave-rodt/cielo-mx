// Open-Meteo forecast API. Docs: https://open-meteo.com/en/docs
// Verified 2026-12-07: CORS allowed for all origins. Free tier is NON-COMMERCIAL only: 600 calls/min, 5,000/hour, 10,000/day.
// Data is CC BY 4.0, so the UI must show "Open-Meteo.com". It is model data (a forecast grid), not an observation.
export const LEVELS_HPA = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200];

export interface Level { hPa: number; heightM: number; speedMs: number; dirDeg: number } // heightM = geopotential height, used as altitude above sea level
export interface OmData {
  fetchedAt: number; lat: number; lon: number; elevM: number; temp2mC: number;
  wind10Ms: number; wind10Dir: number; gust10Ms: number; capeJkg: number; pressureMslHpa: number;
  cloudLow: number; cloudMid: number; cloudHigh: number; // percent
  levels: Level[]; // sorted from low to high altitude
}

export function omUrl(lat: number, lon: number): string {
  const hourly = LEVELS_HPA.flatMap(l => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]).join(',');
  const current = 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cape,pressure_msl,cloud_cover_low,cloud_cover_mid,cloud_cover_high';
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=${current}&hourly=${hourly}&forecast_days=1&timezone=GMT&wind_speed_unit=ms`;
}

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export function parseOm(j: J, now = Date.now()): OmData | null {
  const c = j?.current, h = j?.hourly;
  if (!c || !h || !Array.isArray(h.time)) return null;
  // Pick the hourly row nearest to the current time (timezone is GMT, so the strings are UTC).
  const t = Date.parse(String(c.time) + ':00Z');
  let idx = 0, best = Infinity;
  h.time.forEach((s: string, i: number) => { const d = Math.abs(Date.parse(s + ':00Z') - t); if (d < best) { best = d; idx = i; } });
  const levels: Level[] = [];
  for (const l of LEVELS_HPA) {
    const sp = h[`wind_speed_${l}hPa`]?.[idx], dir = h[`wind_direction_${l}hPa`]?.[idx], gh = h[`geopotential_height_${l}hPa`]?.[idx];
    if ([sp, dir, gh].every(v => typeof v === 'number')) levels.push({ hPa: l, heightM: gh, speedMs: sp, dirDeg: dir });
  }
  levels.sort((a, b) => a.heightM - b.heightM);
  const n = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
  return {
    fetchedAt: now, lat: n(j.latitude), lon: n(j.longitude), elevM: n(j.elevation), temp2mC: n(c.temperature_2m, 15),
    wind10Ms: n(c.wind_speed_10m), wind10Dir: n(c.wind_direction_10m), gust10Ms: n(c.wind_gusts_10m), capeJkg: n(c.cape), pressureMslHpa: n(c.pressure_msl, 1013),
    cloudLow: n(c.cloud_cover_low), cloudMid: n(c.cloud_cover_mid), cloudHigh: n(c.cloud_cover_high), levels,
  };
}

export async function fetchOm(lat: number, lon: number): Promise<OmData> {
  const r = await fetch(omUrl(lat, lon));
  if (!r.ok) throw new Error(`open-meteo ${r.status}`);
  const d = parseOm(await r.json());
  if (!d) throw new Error('open-meteo: unexpected response');
  return d;
}
