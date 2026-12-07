// Cloudflare Worker: CORS proxy and cache for aviationweather.gov (which does not allow browser cross-origin requests).
// Only the three paths below are passed through, with an allowlist of query parameters. It is not an open proxy.
// Upstream limit: 100 requests/min (https://aviationweather.gov/data/api/). Responses are cached for 60 s at the edge,
// so many users share one upstream request.
const UPSTREAM = 'https://aviationweather.gov/api/data/';
const ROUTES: Record<string, Record<string, RegExp>> = {
  metar: { ids: /^[A-Z0-9,]{3,60}$/, bbox: /^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/, format: /^json$/, hours: /^\d{1,2}$/ },
  taf: { ids: /^[A-Z0-9,]{3,60}$/, format: /^json$/ },
  pirep: { bbox: /^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/, age: /^\d{1,2}$/, format: /^json$/ },
};
const ORIGINS = [/^https:\/\/dave-rodt\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/];

export default {
  async fetch(req: Request, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const origin = req.headers.get('Origin') ?? '';
    const cors: Record<string, string> = ORIGINS.some(r => r.test(origin)) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' } });
    if (req.method !== 'GET') return new Response('method not allowed', { status: 405, headers: cors });
    const url = new URL(req.url);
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
