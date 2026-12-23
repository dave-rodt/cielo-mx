// Shared by the app and the Cloudflare Worker (the Worker bundles this file). No DOM or Cesium imports here.
// Sources verified 2026-12-07:
//   OpenSky /states/all?extended=1  https://openskynetwork.github.io/opensky-api/rest.html
//     row: [0 icao24, 1 callsign, 2 country, 3 time_position (s), 4 last_contact (s), 5 lon, 6 lat, 7 baro_altitude (m), 8 on_ground,
//           9 velocity (m/s), 10 true_track (deg), 11 vertical_rate (m/s), 12 sensors, 13 geo_altitude (m), 14 squawk, 15 spi,
//           16 position_source, 17 category]
//   adsb.lol /v2/point/{lat}/{lon}/{nm}  https://www.adsb.lol/docs/open-data/api/  (readsb JSON: alt in feet, gs in knots,
//           baro_rate in ft/min, seen_pos = seconds since the position was received, category A0-C7)
const FT = 0.3048, KT = 0.514444, FPM = 0.00508;

export type SizeClass = 'heavy' | 'large' | 'small' | 'light' | 'heli' | 'unknown';

export interface Aircraft {
  hex: string; callsign: string; reg: string | null; type: string | null; // type = ICAO type code such as A320 (adsb.lol only)
  lat: number; lon: number;
  altBaroM: number | null; // pressure altitude, meters
  altGeoM: number | null;  // geometric altitude above the WGS84 ellipsoid, meters (matches Cesium heights)
  gsMs: number | null; trackDeg: number | null; vsMs: number | null;
  onGround: boolean; cls: SizeClass;
  ageS: number;            // seconds between the position report and the moment the server answered
  source: 'opensky' | 'adsb.lol' | 'estimate';
}
export interface TrafficReply { source: Aircraft['source']; serverTime: number; remaining: number | null; aircraft: Aircraft[] }

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// OpenSky category numbers: 2 light, 3 small, 4 large, 5 high vortex large, 6 heavy, 7 high performance, 8 rotorcraft, 9 glider,
// 10 lighter than air, 11 parachutist, 12 ultralight, 14 UAV, 16-20 surface vehicles and obstacles (skipped by the caller).
function clsFromOpenSky(c: unknown): SizeClass | 'skip' {
  switch (c) {
    case 2: case 9: case 10: case 11: case 12: return 'light';
    case 3: case 7: return 'small';
    case 4: case 5: return 'large';
    case 6: return 'heavy';
    case 8: return 'heli';
    case 14: case 16: case 17: case 18: case 19: case 20: return 'skip';
    default: return 'unknown';
  }
}
// readsb categories: A1 light, A2 small, A3 large, A4 high vortex, A5 heavy, A6 high performance, A7 rotorcraft, B* gliders/balloons/UAV, C* surface.
function clsFromAdsb(c: unknown): SizeClass | 'skip' {
  if (typeof c !== 'string') return 'unknown';
  switch (c) {
    case 'A1': case 'B1': case 'B2': case 'B4': return 'light';
    case 'A2': case 'A6': return 'small';
    case 'A3': case 'A4': return 'large';
    case 'A5': return 'heavy';
    case 'A7': return 'heli';
    default: return c[0] === 'C' || c === 'B6' ? 'skip' : 'unknown';
  }
}

export function parseOpenSky(j: { time?: number; states?: unknown[][] | null }, remaining: number | null = null): TrafficReply {
  const now = num(j.time) ?? Math.floor(Date.now() / 1000), out: Aircraft[] = [];
  for (const r of j.states ?? []) {
    const lat = num(r[6]), lon = num(r[5]), hex = r[0];
    if (lat === null || lon === null || typeof hex !== 'string') continue;
    const cls = clsFromOpenSky(r[17]);
    if (cls === 'skip') continue;
    const ts = num(r[3]) ?? num(r[4]) ?? now;
    out.push({ hex, callsign: typeof r[1] === 'string' ? r[1].trim() : '', reg: null, type: null, lat, lon, altBaroM: num(r[7]), altGeoM: num(r[13]),
      gsMs: num(r[9]), trackDeg: num(r[10]), vsMs: num(r[11]), onGround: r[8] === true, cls, ageS: Math.max(0, now - ts), source: 'opensky' });
  }
  return { source: 'opensky', serverTime: now, remaining, aircraft: out };
}

export function parseAdsbLol(j: { now?: number; ac?: Record<string, unknown>[] }): TrafficReply {
  const nowMs = num(j.now) ?? Date.now(), out: Aircraft[] = [];
  for (const a of j.ac ?? []) {
    const lat = num(a.lat), lon = num(a.lon), hex = a.hex;
    if (lat === null || lon === null || typeof hex !== 'string') continue;
    const cls = clsFromAdsb(a.category);
    if (cls === 'skip') continue;
    const ground = a.alt_baro === 'ground', baro = num(a.alt_baro), geo = num(a.alt_geom), vs = num(a.baro_rate) ?? num(a.geom_rate), gs = num(a.gs);
    out.push({ hex, callsign: typeof a.flight === 'string' ? a.flight.trim() : '', reg: typeof a.r === 'string' ? a.r : null, type: typeof a.t === 'string' ? a.t : null,
      lat, lon, altBaroM: ground ? 0 : baro === null ? null : baro * FT, altGeoM: geo === null ? null : geo * FT,
      gsMs: gs === null ? null : gs * KT, trackDeg: num(a.track), vsMs: vs === null ? null : vs * FPM, onGround: ground,
      cls: cls === 'unknown' && typeof a.t === 'string' && /^(A3|A2|B7|B3|E1|E2|CRJ|AT7|DH8)/i.test(a.t) ? 'large' : cls,
      ageS: num(a.seen_pos) ?? num(a.seen) ?? 0, source: 'adsb.lol' });
  }
  return { source: 'adsb.lol', serverTime: nowMs / 1000, remaining: null, aircraft: out };
}

// Ages in a reply count from serverTime, when the source built it. The Worker caches answers (20 s, its fallback copy up to
// 10 minutes) and the browser may cache them too, so a reply can arrive well after serverTime. That time is added to every age;
// without it the app drew aircraft up to about 30 s behind their real position (7 km at cruise) and they jumped ahead at each report.
// It is measured with this device's clock (normally network-synced). A clock more than 5 s behind the server's, or so far ahead
// that the reply would be older than the Worker ever serves it, is treated as wrong: the reply then counts as fresh.
export const MAX_REPLY_AGE_S = 660;
export function ageReply(r: TrafficReply, nowMs = Date.now()): { aircraft: Aircraft[]; clockOk: boolean } {
  const extra = nowMs / 1000 - r.serverTime, clockOk = extra > -5 && extra < MAX_REPLY_AGE_S;
  const add = clockOk ? Math.max(0, extra) : 0;
  return { aircraft: add ? r.aircraft.map(a => ({ ...a, ageS: a.ageS + add })) : r.aircraft, clockOk };
}

export interface Box { lamin: number; lomin: number; lamax: number; lomax: number }
export const boxArea = (b: Box) => (b.lamax - b.lamin) * (b.lomax - b.lomin); // square degrees (OpenSky prices requests by this)
export const inBox = (a: { lat: number; lon: number }, b: Box) => a.lat >= b.lamin && a.lat <= b.lamax && a.lon >= b.lomin && a.lon <= b.lomax;

// Center and radius (nautical miles, capped at 250) that cover a box, for the adsb.lol point query.
export function boxToPoint(b: Box): { lat: number; lon: number; nm: number } {
  const lat = (b.lamin + b.lamax) / 2, lon = (b.lomin + b.lomax) / 2, r = Math.PI / 180;
  const dLat = ((b.lamax - b.lamin) / 2) * 60, dLon = ((b.lomax - b.lomin) / 2) * 60 * Math.cos(lat * r); // 1 degree of latitude = 60 NM
  return { lat, lon, nm: Math.min(250, Math.ceil(Math.hypot(dLat, dLon))) };
}
