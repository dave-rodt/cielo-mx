// Cloudflare Worker: CORS proxy and cache for aviationweather.gov and live air traffic (neither allows browser cross-origin requests).
// Routes: /awc/metar, /awc/taf, /awc/pirep, /traffic/area, /traffic/callsign/{CALLSIGN}. Optional secret: ADSBLOL_KEY.
// Only the three paths below are passed through, with an allowlist of query parameters. It is not an open proxy.
// Upstream limit: 100 requests/min (https://aviationweather.gov/data/api/). Responses are cached for 60 s at the edge,
// so many users share one upstream request.
import { parseAdsbLol, boxToPoint, boxArea, inBox, type Box, type TrafficReply } from '../../src/traffic/normalize';

interface Env { ADSBLOL_KEY?: string }
const UPSTREAM = 'https://aviationweather.gov/api/data/';
const UA = 'cielo-mx (personal, non-commercial flight simulator)';

// ---- Live traffic from adsb.lol: https://www.adsb.lol/docs/open-data/api/ (ODbL 1.0 data). Without a key the limit is 500 requests
// per day per IP address; a free key (optional secret ADSBLOL_KEY, header x-api-key) raises it to 1,000.
// Checked 2026-12-07 from Cloudflare's network: OpenSky returns 522 (unreachable) and adsb.fi / adsb.one / airplanes.live return 403,
// so adsb.lol is the only source that works here. parseOpenSky in src/traffic/normalize.ts is kept for a future proxy elsewhere.
async function adsbArea(env: Env, b: Box): Promise<TrafficReply> {
  const p = boxToPoint(b);
  const headers: Record<string, string> = { 'User-Agent': UA };
  if (env.ADSBLOL_KEY) headers['x-api-key'] = env.ADSBLOL_KEY;
  const r = await fetch(`https://api.adsb.lol/v2/point/${p.lat.toFixed(3)}/${p.lon.toFixed(3)}/${p.nm}`, { headers });
  if (!r.ok) throw new Error(`adsb.lol ${r.status}`);
  const t = parseAdsbLol(await r.json() as never);
  const rem = parseInt((r.headers.get('x-ratelimit-remaining') ?? '').split(',')[0], 10);
  return { ...t, remaining: Number.isFinite(rem) ? rem : null, aircraft: t.aircraft.filter(a => inBox(a, b)) };
}

const ROUTES: Record<string, Record<string, RegExp>> = {
  metar: { ids: /^[A-Z0-9,]{3,60}$/, bbox: /^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/, format: /^json$/, hours: /^\d{1,2}$/ },
  taf: { ids: /^[A-Z0-9,]{3,60}$/, format: /^json$/ },
  pirep: { bbox: /^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/, age: /^\d{1,2}$/, format: /^json$/ },
};
const ORIGINS = [/^https:\/\/dave-rodt\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/];

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const origin = req.headers.get('Origin') ?? '';
    const cors: Record<string, string> = ORIGINS.some(r => r.test(origin)) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' } });
    if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: cors });
    const url = new URL(req.url);
    if (url.pathname === '/traffic/area') return trafficRoute(url, env, ctx, cors);
    const cs = url.pathname.match(/^\/traffic\/callsign\/([A-Z0-9]{3,8})$/);
    if (cs) return callsignRoute(cs[1], env, ctx, cors);
    const m = url.pathname.match(/^\/awc\/(metar|taf|pirep)$/);
    if (!m) return new Response('not found', { status: 404, headers: cors });
    const allow = ROUTES[m[1]], up = new URL(UPSTREAM + m[1]);
    for (const [k, v] of url.searchParams) {
      if (!allow[k] || !allow[k].test(v)) return new Response(`bad parameter ${k}`, { status: 400, headers: cors });
      up.searchParams.set(k, v);
    }
    const cache = (caches as unknown as { default: Cache }).default, key = new Request(up.toString());
    let res = await cache.match(key);
    if (!res) {
      const r = await fetch(up.toString(), { headers: { 'User-Agent': 'cielo-mx (personal, non-commercial flight simulator)' } });
      if (!r.ok) return new Response(`upstream ${r.status}`, { status: 502, headers: cors });
      res = new Response(r.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
};

// Box limits: each side a number in range, area at most 100 square degrees. Edges are snapped outward to 0.5 degrees so that nearby
// viewers ask for the same box and share one cached answer (20 s).
async function trafficRoute(url: URL, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, cors: Record<string, string>): Promise<Response> {
  const q = (k: string) => { const v = url.searchParams.get(k); return v !== null && /^-?\d+(\.\d+)?$/.test(v) ? parseFloat(v) : NaN; };
  const raw = { lamin: q('lamin'), lomin: q('lomin'), lamax: q('lamax'), lomax: q('lomax') };
  const ok = Object.values(raw).every(Number.isFinite) && raw.lamin >= -90 && raw.lamax <= 90 && raw.lomin >= -180 && raw.lomax <= 180 && raw.lamin < raw.lamax && raw.lomin < raw.lomax;
  if (!ok) return new Response('bad box', { status: 400, headers: cors });
  const b: Box = { lamin: Math.floor(raw.lamin * 2) / 2, lomin: Math.floor(raw.lomin * 2) / 2, lamax: Math.ceil(raw.lamax * 2) / 2, lomax: Math.ceil(raw.lomax * 2) / 2 };
  if (boxArea(b) > 100) return new Response('box too large', { status: 400, headers: cors });
  const cache = (caches as unknown as { default: Cache }).default, key = new Request(`https://cache.invalid/traffic/area?${b.lamin},${b.lomin},${b.lamax},${b.lomax}`);
  let res = await cache.match(key);
  const staleKey = new Request(key.url + '&stale');
  if (!res) {
    try {
      // The answer is a reformatted extract of adsb.lol data, so it carries the ODbL notice with it.
      const body = JSON.stringify({ ...(await adsbArea(env, b)), license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1.0/', attribution: 'Contains information from adsb.lol, which is made available under the ODbL.' });
      res = new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=20' } });
      ctx.waitUntil(cache.put(key, res.clone()));
      ctx.waitUntil(cache.put(staleKey, new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } })));
    } catch (e) {
      // Over quota or upstream down: serve the last good answer (up to 10 minutes old) so the client keeps its ages honest.
      const old = await cache.match(staleKey);
      if (!old) return new Response(`traffic unavailable: ${(e as Error).message}`, { status: 502, headers: { ...cors, 'Retry-After': '30' } });
      res = old;
    }
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

// One flight by its ADS-B callsign (Fly Alongside looks it up once, then follows it with /traffic/area).
// adsb.lol /v2/callsign/{callsign} answers like /v2/point and gives an empty list when the flight is not airborne (checked
// 2026-12-08). It sends no CORS headers, so browsers need this route. Cached 15 s; same ODbL notice as /traffic/area.
async function callsignRoute(cs: string, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, cors: Record<string, string>): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default, key = new Request(`https://cache.invalid/traffic/callsign/${cs}`);
  let res = await cache.match(key);
  if (!res) {
    const headers: Record<string, string> = { 'User-Agent': UA };
    if (env.ADSBLOL_KEY) headers['x-api-key'] = env.ADSBLOL_KEY;
    const r = await fetch(`https://api.adsb.lol/v2/callsign/${cs}`, { headers });
    if (!r.ok) return new Response(`traffic unavailable: adsb.lol ${r.status}`, { status: 502, headers: { ...cors, 'Retry-After': '30' } });
    const t = parseAdsbLol(await r.json() as never);
    const body = JSON.stringify({ ...t, license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1.0/', attribution: 'Contains information from adsb.lol, which is made available under the ODbL.' });
    res = new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=15' } });
    ctx.waitUntil(cache.put(key, res.clone()));
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}
