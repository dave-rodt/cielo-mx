// Builds src/data/airports.json from OurAirports (public domain).
// Source: https://ourairports.com/data/  (data dictionary: https://ourairports.com/help/data-dictionary.html)
import { writeFileSync } from 'node:fs';

const BASE = 'https://davidmegginson.github.io/ourairports-data/';

function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...r] = rows;
  return r.filter(x => x.length === h.length).map(x => Object.fromEntries(h.map((k, i) => [k, x[i]])));
}
const get = async n => parseCsv(await (await fetch(BASE + n)).text());
const num = v => (v === '' ? null : Number(v));

const [airports, runways] = await Promise.all([get('airports.csv'), get('runways.csv')]);
const REQUIRED = ['MMMX','MMSM','MMUN','MMGL','MMMY','MMTJ','MMPR','MMSD','MMMD','MMTO','MMLO','MMOX'];

const byAirport = new Map(); for (const r of runways) { if (!byAirport.has(r.airport_ident)) byAirport.set(r.airport_ident, []); byAirport.get(r.airport_ident).push(r); }
const round = v => Math.round(v * 1e6) / 1e6; // 0.1 m
const metres = (p, q) => Math.hypot((q.lat - p.lat) * 111195, (q.lon - p.lon) * 111195 * Math.cos(p.lat * Math.PI / 180));
const out = [], dropped = []; // dropped: airports with no usable runway
for (const a of airports) {
  // Mexico: large and medium airports. Everywhere else: large airports only, with a paved runway of 1,800 m or more.
  const mx = a.iso_country === 'MX';
  if (a.type !== 'large_airport' && !(mx && a.type === 'medium_airport')) continue;
  const rw = (byAirport.get(a.ident) ?? []).filter(r => r.closed !== '1')
    .filter(r => mx || (num(r.length_ft) >= 5905 && num(r.width_ft) >= 66 && r.le_ident && r.he_ident && !/grass|turf|dirt|grav|sand|water/i.test(r.surface)))
    .filter(r => r.le_latitude_deg && r.le_longitude_deg && r.he_latitude_deg && r.he_longitude_deg)
    .map(r => ({
      lengthM: Math.round(num(r.length_ft) * 0.3048),
      widthM: Math.round(num(r.width_ft) * 0.3048),
      surface: r.surface,
      ends: [['le', 'he'], ['he', 'le']].map(([s]) => ({
        id: r[`${s}_ident`], lat: round(num(r[`${s}_latitude_deg`])), lon: round(num(r[`${s}_longitude_deg`])),
        elevM: r[`${s}_elevation_ft`] === '' ? null : Math.round(num(r[`${s}_elevation_ft`]) * 0.3048),
        headingTrue: num(r[`${s}_heading_degT`]), displacedM: Math.round((num(r[`${s}_displaced_threshold_ft`]) || 0) * 0.3048),
      })),
    }));
  // Some runways have thresholds in the wrong place (the distance between them does not match the length, or they are far from the airport).
  // A flight would start in a field, so leave those runways out.
  const good = rw.filter(r => {
    const [p, q] = r.ends, d = metres(p, q);
    return Math.abs(d - r.lengthM) <= Math.max(400, r.lengthM * 0.25) && metres(p, { lat: num(a.latitude_deg), lon: num(a.longitude_deg) }) < 12000;
  });
  if (!good.length || a.elevation_ft === '') { dropped.push(a.ident); continue; }
  out.push({ icao: a.ident, iata: a.iata_code, name: a.name, city: a.municipality, country: a.iso_country, type: a.type,
    lat: num(a.latitude_deg), lon: num(a.longitude_deg), elevM: Math.round(num(a.elevation_ft) * 0.3048), runways: good });
}
const missing = REQUIRED.filter(c => !out.find(a => a.icao === c));
if (missing.length) throw new Error('Required airports missing: ' + missing.join(','));
out.sort((a, b) => a.icao.localeCompare(b.icao));
writeFileSync(new URL('../src/data/airports.json', import.meta.url), JSON.stringify(out));
console.log('Left out, no usable runway position:', dropped.join(' '));
console.log(`${out.length} airports, ${out.reduce((n, a) => n + a.runways.length, 0)} runways`);
