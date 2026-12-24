// Airport layouts (taxiways, stands, control towers) from OpenStreetMap, one small file per airport in public/airports/.
// Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright); the files here are a derived database under ODbL too.
// Overpass API: about 10,000 requests a day allowed, 429 or 504 = wait (https://dev.overpass-api.de/overpass-doc/en/preface/commons.html).
// Mexico and the suggested airports only: about 80 requests. Run: node scripts/build-layouts.mjs [ICAO...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const all = JSON.parse(readFileSync('src/data/airports.json', 'utf8'));
const suggested = [...readFileSync('src/data/airports.ts', 'utf8').matchAll(/\b([A-Z]{4}): '(?:strong|some|few)'/g)].map(m => m[1]);
const only = process.argv.slice(2), list = all.filter(a => only.length ? only.includes(a.icao) : a.country === 'MX' || suggested.includes(a.icao));
const D = Math.PI / 180, r6 = v => Math.round(v * 1e6) / 1e6, sleep = ms => new Promise(r => setTimeout(r, ms));
const metres = (p, q) => Math.hypot((q[0] - p[0]) * 111195, (q[1] - p[1]) * 111195 * Math.cos(p[0] * D));
const bearing = (p, q) => (Math.atan2((q[1] - p[1]) * Math.cos(p[0] * D), q[0] - p[0]) / D + 360) % 360;
const inside = ([y, x], poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j]; if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };

async function query(q) {
  for (let k = 0; k < 5; k++) {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'User-Agent': 'flight-sim-data-build', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
    if (r.ok) return (await r.json()).elements;
    if (![429, 502, 503, 504].includes(r.status)) throw new Error(`Overpass ${r.status}`);
    await sleep(15000 * (k + 1));
  }
  throw new Error('Overpass busy');
}

mkdirSync('public/airports', { recursive: true });
for (const a of list) {
  const file = `public/airports/${a.icao}.json`;
  if (existsSync(file) && !only.length) continue;
  const ends = a.runways.flatMap(r => r.ends), P = 0.012, la = ends.map(e => e.lat), lo = ends.map(e => e.lon);
  const box = [Math.min(...la) - P, Math.min(...lo) - P, Math.max(...la) + P, Math.max(...lo) + P].map(v => v.toFixed(4)).join(',');
  let els;
  try {
    els = await query(`[out:json][timeout:40];(way["aeroway"~"^(taxiway|taxilane|apron|parking_position)$"](${box});relation["aeroway"="apron"](${box});node["aeroway"~"^(gate|parking_position)$"](${box});nwr["aeroway"="control_tower"](${box});nwr["service"="aircraft_control"](${box}););out tags geom;`);
  } catch (e) { console.log(a.icao, String(e)); continue; }
  const geo = e => (e.geometry ?? []).map(p => [r6(p.lat), r6(p.lon)]), way = k => els.filter(e => e.type === 'way' && k.includes(e.tags.aeroway)).map(geo).filter(g => g.length > 1);
  const taxi = way(['taxiway', 'taxilane']), stands = [];
  const aprons = [...way(['apron']), ...els.filter(e => e.type === 'relation').flatMap(e => (e.members ?? []).filter(m => m.role === 'outer').map(geo))].filter(g => g.length > 2);
  const add = (p, hdg) => { if (!stands.some(s => metres(s, p) < 45)) stands.push([p[0], p[1], Math.round(hdg)]); };
  for (const g of way(['parking_position'])) add(g.at(-1), bearing(g.at(-2), g.at(-1)));
  // Where the stands are not mapped: the ends of taxi lines that stop inside an apron.
  const uses = new Map(); for (const g of taxi) for (const p of g) uses.set(p.join(), (uses.get(p.join()) ?? 0) + 1);
  for (const g of taxi) for (const [p, q] of [[g[0], g[1]], [g.at(-1), g.at(-2)]]) if (uses.get(p.join()) === 1 && aprons.some(b => inside(p, b))) add(p, bearing(q, p));
  const tw = els.find(e => e.tags?.aeroway === 'control_tower' || e.tags?.service === 'aircraft_control'), tg = tw && (tw.type === 'node' ? [[tw.lat, tw.lon]] : geo(tw));
  const tower = tg?.length ? [0, 1].map(i => r6(tg.reduce((s, p) => s + p[i], 0) / tg.length)) : null;
  writeFileSync(file, JSON.stringify({ taxi, stands: stands.slice(0, 150), tower }));
  console.log(a.icao, 'taxi', taxi.length, 'stands', stands.length, 'tower', !!tower);
  await sleep(1500);
}
