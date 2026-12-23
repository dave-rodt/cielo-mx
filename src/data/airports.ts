import data from './airports.json';

export interface RunwayEnd { id: string; lat: number; lon: number; elevM: number | null; headingTrue: number | null; displacedM: number }
export interface Runway { lengthM: number; widthM: number; surface: string; ends: [RunwayEnd, RunwayEnd] }
export interface Airport { icao: string; iata: string; name: string; city: string; type: string; lat: number; lon: number; elevM: number; runways: Runway[] }

// Built by scripts/build-airports.mjs from OurAirports (public domain), https://ourairports.com/data/
// OurAirports spells Mazatlán with the wrong accent.
export const AIRPORTS = (data as Airport[]).map(a => ({ ...a, city: a.city.replace('Mazatlàn', 'Mazatlán') }));

// The 12 airports the brief requires. Listed first in the picker.
export const REQUIRED = ['MMMX','MMSM','MMUN','MMGL','MMMY','MMTJ','MMPR','MMSD','MMMD','MMTO','MMLO','MMOX'];
