import data from './airports.json';

export interface RunwayEnd { id: string; lat: number; lon: number; elevM: number | null; headingTrue: number | null; displacedM: number }
export interface Runway { lengthM: number; widthM: number; surface: string; ends: [RunwayEnd, RunwayEnd] }
export interface Airport { icao: string; iata: string; name: string; city: string; country: string; type: string; lat: number; lon: number; elevM: number; runways: Runway[] }

// Built by scripts/build-airports.mjs from OurAirports (public domain), https://ourairports.com/data/
// OurAirports spells Mazatlán with the wrong accent.
export const AIRPORTS = (data as Airport[]).map(a => ({ ...a, city: a.city.replace('Mazatlàn', 'Mazatlán') }));

// Suggested airports, Mazatlán and Mexico first. Outside Mexico: picked for live tracking and scenery.
// tracking: from adsb.lol, one or two samples on 2026-12-23 around 19:45 UTC (traffic changes with the hour, so it is a hint, not a rating).
// strong = 20 or more aircraft within 6 NM and below 1,500 ft, some = 5 to 19 or 50 or more within 40 NM, few = less. Ground-level reception
// is what lets a flight be followed all the way to the gate. Every country here is marked for Google 3D map tiles
// (https://developers.google.com/maps/documentation/tile/coverage, read 2026-12-23); that page gives no image dates.
export const SUGGESTED: Record<string, 'strong' | 'some' | 'few'> = {
  MMMZ: 'few', MMMX: 'few', MMTJ: 'some', MMUN: 'few', MMGL: 'few',
  KLAX: 'strong', KLAS: 'strong', CYYZ: 'strong', EGLL: 'strong', KSFO: 'strong', KDEN: 'strong', EHAM: 'strong', KJFK: 'strong', YSSY: 'strong',
  RJTT: 'some', LEBL: 'some', LEMD: 'some', LSZH: 'some',
};
const names = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (iso: string) => names.of(iso) ?? iso;

// The 12 airports the brief requires. Listed first in the picker.
export const REQUIRED = ['MMMX','MMSM','MMUN','MMGL','MMMY','MMTJ','MMPR','MMSD','MMMD','MMTO','MMLO','MMOX'];
