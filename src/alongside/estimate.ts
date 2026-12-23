// Estimated position of a scheduled flight from its takeoff time, for when no receiver hears it yet (no live coverage near
// Mazatlán at low altitude, checked 2026-12-14 on adsb.lol, airplanes.live, adsb.fi and OpenSky). Shown as "estimated" in the UI.
// It flies the great circle from the departure airport to the arrival airport with a typical A320 climb, cruise and descent.
// No wind, no departure or arrival procedure, no runway direction. Pure functions, no DOM or Cesium.
import { bearingDeg, destination, distanceKm } from '../globe/geo';

const FT = 0.3048, KT = 0.514444, FPM = FT / 60;

// Mexican time zones by airport (IANA tz database; since the 2022 Ley de los Husos Horarios most of Mexico keeps one time all year,
// and the US border strips follow US daylight time). Every airport not listed is America/Mexico_City.
const TZ: Record<string, string> = {
  MMTJ: 'America/Tijuana', MMML: 'America/Tijuana', MMES: 'America/Tijuana',
  MMHO: 'America/Hermosillo', MMGM: 'America/Hermosillo', MMNG: 'America/Hermosillo', MMCN: 'America/Hermosillo',
  MMMZ: 'America/Mazatlan', MMCL: 'America/Mazatlan', MMLM: 'America/Mazatlan', MMLP: 'America/Mazatlan', MMLT: 'America/Mazatlan',
  MMSD: 'America/Mazatlan', MMSL: 'America/Mazatlan', MMEP: 'America/Mazatlan',
  MMUN: 'America/Cancun', MMCZ: 'America/Cancun', MMCM: 'America/Cancun',
  MMCS: 'America/Ciudad_Juarez',
  MMMA: 'America/Matamoros', MMRX: 'America/Matamoros', MMNL: 'America/Matamoros', MMPG: 'America/Matamoros', MMCC: 'America/Matamoros',
};
// Time zone of an airport; null outside Mexico (the caller then uses the device's own time zone).
export const tzFor = (icao: string): string | null => TZ[icao] ?? (icao.startsWith('MM') ? 'America/Mexico_City' : null);

// "14:05" today in time zone tz (null = this device's zone) as a UTC timestamp. "Today" is the date in that zone at nowMs.
export function takeoffUtc(hhmm: string, tz: string | null, nowMs: number): number | null {
  const m = hhmm.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const zone = tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  let fmt: Intl.DateTimeFormat;
  try { fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }); }
  catch { return null; } // zone unknown to this browser
  const parts = (t: number) => Object.fromEntries(fmt.formatToParts(t).map(p => [p.type, +p.value])) as Record<string, number>;
  const offset = (t: number) => { const p = parts(t); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60000) * 60000; };
  const d = parts(nowMs), wall = Date.UTC(d.year, d.month - 1, d.day, +m[1], +m[2]);
  let t = wall - offset(wall); t = wall - offset(t); // second pass settles a guess that crossed a daylight-time change
  return t;
}

export interface Airfield { icao: string; lat: number; lon: number; elevM: number }
export interface EstPoint { lat: number; lon: number; altM: number; trackDeg: number; gsMs: number; vsMs: number; onGround: boolean }
export interface Profile { durationS: number; cruiseFt: number; at(tS: number): EstPoint }

// Typical A320 speeds and climb and descent rates, ESTIMATED from the EUROCONTROL Aircraft Performance Database, A320 page
// (https://contentzone.eurocontrol.int/aircraftperformance/details.aspx?ICAO=A320): climb 175 kt IAS and 2,500 fpm to 5,000 ft,
// 290 kt and 2,000 fpm to FL150, 1,400 fpm to FL240, 1,000 fpm above; cruise 450 kt TAS; descent 290 kt, 250 kt below FL100,
// 210 kt approach, about 145 kt on final. 250 kt below 10,000 ft is the usual speed limit. Average descent rates here are taste values.
// True airspeed from IAS: +2% per 1,000 ft (rule of thumb), at most 450 kt.
const tas = (iasKt: number, hFt: number) => Math.min(450, iasKt * (1 + 0.02 * hFt / 1000)) * KT;
function climbStep(hFt: number, aglFt: number) {
  const ias = aglFt < 5000 ? 175 : hFt < 10000 ? 250 : 290;
  const roc = aglFt < 5000 ? 2500 : hFt < 15000 ? 2000 : hFt < 24000 ? 1400 : 1000;
  return { gs: tas(ias, hFt), vs: roc * FPM };
}
function descentStep(hFt: number, aglFt: number) {
  const ias = aglFt < 2000 ? 145 : aglFt < 5000 ? 210 : hFt < 10000 ? 250 : 290, gs = tas(ias, hFt);
  // Final 3 degree path below 3,000 ft above the field; 1,500 fpm below FL100; 2,500 fpm above.
  const rod = aglFt < 3000 ? gs * Math.tan(3 * Math.PI / 180) / FPM : hFt < 10000 ? 1500 : 2500;
  return { gs, vs: -rod * FPM };
}
// One phase at 1 s steps from fromFt to toFt (climb up, descent down). Returns samples of distance (m) and height (ft).
function phase(fromFt: number, toFt: number, fieldFt: number, climb: boolean) {
  const out: { s: number; h: number; gs: number; vs: number }[] = [];
  let h = fromFt, s = 0;
  for (let i = 0; i < 20000; i++) {
    const st = climb ? climbStep(h, h - fieldFt) : descentStep(h, h - fieldFt);
    out.push({ s, h, gs: st.gs, vs: st.vs });
    if (climb ? h >= toFt : h <= toFt) break;
    h = climb ? Math.min(toFt, h + st.vs / FT) : Math.max(toFt, h + st.vs / FT); s += st.gs; // 1 s step
  }
  return out;
}

export function buildProfile(dep: Airfield, arr: Airfield): Profile {
  const total = distanceKm(dep.lat, dep.lon, arr.lat, arr.lon) * 1000, depFt = dep.elevM / FT, arrFt = arr.elevM / FT;
  // Highest cruise level (FL370 down to 1,500 ft above the higher field) whose climb and descent leave at least 10% of the trip in cruise.
  let up = phase(depFt, depFt, depFt, true), down = phase(arrFt, arrFt, arrFt, false), cruiseFt = Math.max(depFt, arrFt);
  for (let fl = 37000; fl >= Math.max(depFt, arrFt) + 1500; fl -= 1000) {
    const u = phase(depFt, fl, depFt, true), d = phase(fl, arrFt, arrFt, false);
    up = u; down = d; cruiseFt = fl;
    if (u[u.length - 1].s + d[d.length - 1].s <= 0.9 * total) break;
  }
  const upS = up[up.length - 1].s, downS = down[down.length - 1].s;
  const scale = Math.min(1, total / Math.max(1, upS + downS)); // very short hop: squeeze both phases to fit
  const cruiseM = Math.max(0, total - (upS + downS) * scale), cruiseT = cruiseM / tas(450, cruiseFt);
  // Samples: time, distance along the route, height (ft), ground speed, vertical speed.
  const pts: { t: number; s: number; h: number; gs: number; vs: number }[] = [];
  up.forEach((p, i) => pts.push({ t: i, s: p.s * scale, h: p.h, gs: p.gs, vs: p.vs }));
  const t1 = up.length - 1, s1 = upS * scale;
  if (cruiseT > 0) pts.push({ t: t1 + cruiseT, s: s1 + cruiseM, h: cruiseFt, gs: tas(450, cruiseFt), vs: 0 });
  const t2 = pts[pts.length - 1].t, s2 = pts[pts.length - 1].s;
  down.forEach((p, i) => { if (i > 0) pts.push({ t: t2 + i, s: s2 + p.s * scale, h: p.h, gs: p.gs, vs: p.vs }); }); // sample 0 = the cruise end
  const durationS = pts[pts.length - 1].t, crs = bearingDeg(dep.lat, dep.lon, arr.lat, arr.lon);
  return {
    durationS, cruiseFt,
    at(tS: number): EstPoint {
      const t = Math.min(Math.max(tS, 0), durationS);
      let i = 0, j = pts.length - 1; // binary search for the sample pair around t
      while (j - i > 1) { const k = (i + j) >> 1; if (pts[k].t <= t) i = k; else j = k; }
      const a = pts[i], b = pts[j], f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
      const s = a.s + (b.s - a.s) * f, h = a.h + (b.h - a.h) * f;
      // A point at distance s along the initial course is on the great circle; the track there turns toward the arrival.
      const [lat, lon] = destination(dep.lat, dep.lon, crs, s), near = total - s < 500;
      return { lat, lon, altM: h * FT, trackDeg: near ? bearingDeg(dep.lat, dep.lon, arr.lat, arr.lon) : bearingDeg(lat, lon, arr.lat, arr.lon), gsMs: tS >= durationS ? 0 : a.gs + (b.gs - a.gs) * f, vsMs: tS >= durationS ? 0 : a.vs, onGround: tS >= durationS };
    },
  };
}
