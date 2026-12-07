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

const out = [];
for (const a of airports) {
  if (a.iso_country !== 'MX' || !['large_airport', 'medium_airport'].includes(a.type)) continue;
  const rw = runways.filter(r => r.airport_ident === a.ident && r.closed !== '1')
    .filter(r => r.le_latitude_deg && r.le_longitude_deg && r.he_latitude_deg && r.he_longitude_deg)
    .map(r => ({
      lengthM: Math.round(num(r.length_ft) * 0.3048),
      widthM: Math.round(num(r.width_ft) * 0.3048),
      surface: r.surface,
      ends: [['le', 'he'], ['he', 'le']].map(([s]) => ({
        id: r[`${s}_ident`], lat: num(r[`${s}_latitude_deg`]), lon: num(r[`${s}_longitude_deg`]),
        elevM: r[`${s}_elevation_ft`] === '' ? null : Math.round(num(r[`${s}_elevation_ft`]) * 0.3048),
        headingTrue: num(r[`${s}_heading_degT`]), displacedM: Math.round((num(r[`${s}_displaced_threshold_ft`]) || 0) * 0.3048),
      })),
    }));
  if (!rw.length) continue;
  out.push({ icao: a.ident, iata: a.iata_code, name: a.name, city: a.municipality, type: a.type,
    lat: num(a.latitude_deg), lon: num(a.longitude_deg), elevM: Math.round(num(a.elevation_ft) * 0.3048), runways: rw });
}
const missing = REQUIRED.filter(c => !out.find(a => a.icao === c));
if (missing.length) throw new Error('Required airports missing: ' + missing.join(','));
out.sort((a, b) => a.icao.localeCompare(b.icao));
writeFileSync(new URL('../src/data/airports.json', import.meta.url), JSON.stringify(out));
console.log(`${out.length} airports, ${out.reduce((n, a) => n + a.runways.length, 0)} runways`);
