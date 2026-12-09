import { describe, it, expect } from 'vitest';
import metarJson from './fixtures/metar.json';
import omJson from './fixtures/openmeteo.json';
import { parseMetar, parseMetars, parsePireps, parsePrecip } from '../src/weather/awc';
import { Weather } from '../src/weather/weather';
import { parseOm, omUrl } from '../src/weather/openmeteo';
import { Gusts, mulberry32 } from '../src/weather/turbulence';
import { windVector, buildProfile, windAt } from '../src/weather/wind';

describe('METAR parser (real fixtures from aviationweather.gov)', () => {
  const ms = parseMetars(metarJson);
  const by = (id: string) => ms.find(m => m.icao === id)!;
  it('parses all fixture stations', () => { expect(ms.length).toBe(metarJson.length); });
  it('converts units: knots to m/s, miles to meters, feet to meters', () => {
    const m = by('MMVR'); // 01017G27KT 5SM FEW060
    expect(m.windMs).toBeCloseTo(17 * 0.514444, 2);
    expect(m.gustMs).toBeCloseTo(27 * 0.514444, 2);
    expect(m.visM).toBeCloseTo(5 * 1609.344, 0);
    expect(m.clouds[0]).toEqual({ cover: 'FEW', baseM: 6000 * 0.3048 });
  });
  it('keeps multiple cloud layers', () => { expect(by('MMQT').clouds.map(c => c.cover)).toEqual(['SCT', 'BKN']); });
  it('handles variable wind, "10+" visibility and missing gust', () => {
    const m = parseMetar({ icaoId: 'TEST', lat: 1, lon: 2, obsTime: 1, wdir: 'VRB', wspd: 3, visib: '10+', clouds: [], elev: 5 })!;
    expect(m.windDirDeg).toBeNull(); expect(m.gustMs).toBeNull(); expect(m.visCapped).toBe(true); expect(m.visM).toBeCloseTo(16093, -1);
  });
  it('rejects records without a position', () => { expect(parseMetar({ icaoId: 'X' })).toBeNull(); });
});

describe('PIREP parser', () => {
  it('keeps only reports with a turbulence intensity', () => {
    const p = parsePireps([{ lat: 20, lon: -100, obsTime: 5, tbInt1: 'MOD', rawOb: 'a' }, { lat: 20, lon: -100, obsTime: 5, rawOb: 'b' }, { lat: 20, lon: -100, obsTime: 5, tbInt1: 'NEG' }]);
    expect(p.map(x => x.turbulence)).toEqual([2, 0]);
  });
});

describe('Open-Meteo parser', () => {
  const om = parseOm(omJson, 0)!;
  it('reads surface values and 10 pressure levels, sorted by height', () => {
    expect(om.levels.length).toBe(10);
    for (let i = 1; i < om.levels.length; i++) expect(om.levels[i].heightM).toBeGreaterThan(om.levels[i - 1].heightM);
    expect(om.elevM).toBeGreaterThan(2000); // Mexico City
    expect(om.capeJkg).toBeGreaterThanOrEqual(0);
  });
  it('builds a URL with every pressure level', () => { expect(omUrl(19.4, -99.1)).toContain('wind_speed_250hPa'); });
});

describe('wind', () => {
  it('wind FROM west blows toward east', () => {
    const w = windVector(10, 270); expect(w.u).toBeCloseTo(10, 5); expect(w.v).toBeCloseTo(0, 5);
    const n = windVector(10, 0); expect(n.v).toBeCloseTo(-10, 5); // from north = toward south
  });
  it('skips underground pressure levels and interpolates', () => {
    const om = parseOm(omJson, 0)!;
    const p = buildProfile({ elevM: 2230, speedMs: 2, dirDeg: 100 }, om);
    expect(p[0].hMsl).toBe(2240);
    expect(p.every(q => q.hMsl >= 2240)).toBe(true);
    const mid = windAt([{ hMsl: 0, u: 0, v: 0 }, { hMsl: 1000, u: 10, v: 20 }], 500);
    expect(mid).toEqual([10, 5, 0]); // NED: north 10, east 5
  });
  it('a NaN altitude gets the lowest point instead of running off the end', () => {
    expect(windAt([{ hMsl: -500, u: 3, v: 4 }], NaN)).toEqual([4, 3, 0]);
    expect(windAt([{ hMsl: 0, u: 1, v: 2 }, { hMsl: 1000, u: 10, v: 20 }], NaN)).toEqual([2, 1, 0]);
  });
});

describe('gusts', () => {
  it('have the requested standard deviation and are time-correlated', () => {
    const g = new Gusts(mulberry32(1), 2); const xs: number[] = [];
    for (let i = 0; i < 60 * 600; i++) xs.push(g.step(1 / 60, 3)[0]);
    const mean = xs.reduce((a, b) => a + b) / xs.length, sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
    expect(sd).toBeGreaterThan(2.4); expect(sd).toBeLessThan(3.6);
    expect(Math.abs(xs[1000] - xs[1001])).toBeLessThan(0.3); // neighbouring steps are close
  });
  it('are zero when sigma is zero', () => { const g = new Gusts(mulberry32(2)); expect(g.step(0.1, 0)).toEqual([0, 0, 0]); });
});

import { estimateTurbulence, shearAt, levelOf, type TurbInputs } from '../src/weather/turbulence';
describe('turbulence estimate', () => {
  const calm: TurbInputs = { aglM: 3000, altMsl: 6000, surfaceWindMs: 3, gustMs: 3, profile: [{ hMsl: 2000, u: 3, v: 0 }, { hMsl: 5000, u: 6, v: 0 }, { hMsl: 8000, u: 9, v: 0 }], capeJkg: 0, cloudPct: 0, cb: false, reliefM: 100, windAtAltMs: 7, pirep: null, override: null };
  it('calm air is none', () => { expect(estimateTurbulence(calm).level).toBe('none'); });
  it('strong gusts on short final are at least light, and fade with height', () => {
    const low = estimateTurbulence({ ...calm, aglM: 60, altMsl: 2300, surfaceWindMs: 8, gustMs: 17 });
    const high = estimateTurbulence({ ...calm, aglM: 2000, altMsl: 4000, surfaceWindMs: 8, gustMs: 17 });
    expect(['light', 'moderate', 'severe']).toContain(low.level);
    expect(high.edr).toBeLessThan(low.edr);
  });
  it('a reported storm cloud gives at least moderate below 12 km, none above', () => {
    expect(['moderate', 'severe']).toContain(estimateTurbulence({ ...calm, cb: true }).level);
    expect(estimateTurbulence({ ...calm, cb: true, altMsl: 13000 }).level).toBe('none');
  });
  it('strong shear between levels is flagged', () => {
    const shear = [{ hMsl: 2000, u: 0, v: 0 }, { hMsl: 4000, u: 0, v: 0 }, { hMsl: 5000, u: 40, v: 0 }, { hMsl: 8000, u: 40, v: 0 }];
    expect(shearAt(shear, 4500)).toBeCloseTo(0.04, 3);
    expect(estimateTurbulence({ ...calm, profile: shear, altMsl: 4500 }).parts[0].name).toBe('wind shear');
  });
  it('mountain wave needs both strong wind and rough terrain', () => {
    const wave = estimateTurbulence({ ...calm, aglM: 800, windAtAltMs: 25, reliefM: 1500 });
    expect(wave.parts.find(p => p.name === 'mountain wave')!.edr).toBeGreaterThan(0.1);
    expect(estimateTurbulence({ ...calm, windAtAltMs: 25, reliefM: 100 }).level).toBe('none');
    expect(estimateTurbulence({ ...calm, windAtAltMs: 3, reliefM: 1500 }).level).toBe('none');
  });
  it('manual override wins, and category bounds are 0.1 / 0.3 / 0.5', () => {
    expect(estimateTurbulence({ ...calm, override: 3 }).level).toBe('severe');
    expect([0.05, 0.1, 0.3, 0.5].map(levelOf)).toEqual(['none', 'light', 'moderate', 'severe']);
  });
});

describe('sea-level pressure (QNH)', () => {
  const base = parseMetars(metarJson)[0];
  it('uses the METAR altimeter, then the model, then standard; ignores impossible values', () => {
    const w = new Weather(), om = parseOm(omJson)!;
    w.metar = { ...base, altimHpa: 1021 }; expect(w.conditions.qnhHpa).toBe(1021);
    w.metar = { ...base, altimHpa: 30.1 }; w.om = { ...om, pressureMslHpa: 1008 }; expect(w.conditions.qnhHpa).toBe(1008); // inches, not hPa
    w.metar = undefined; w.om = undefined; expect(w.conditions.qnhHpa).toBe(1013.25);
  });
});

describe('METAR precipitation', () => {
  it('reads intensity, kind and the first precipitation group only', () => {
    expect(parsePrecip('METAR MMMX 081846Z 02010KT 6SM -RA BKN020 OVC080 17/12 A3030')).toEqual({ kind: 'rain', intensity: 0.35 });
    expect(parsePrecip('METAR MMTO 081846Z 18012G22KT 2SM +TSRA BR OVC010CB 10/09 A3025')).toEqual({ kind: 'rain', intensity: 1 });
    expect(parsePrecip('SPECI KDEN 081846Z 36015KT 1/2SM SHSNRA FG VV005 M01/M02 A2990')).toEqual({ kind: 'snow', intensity: 0.65 });
    expect(parsePrecip('METAR EGLL 081846Z 24008KT 9999 -DZ OVC006 08/07 Q1012')).toEqual({ kind: 'drizzle', intensity: 0.35 });
  });
  it('ignores the vicinity, recent weather and remarks', () => {
    expect(parsePrecip('METAR MMUN 081846Z 09012KT 10SM VCSH SCT020 29/24 A2992 RMK RAB15E30')).toBeNull();
    expect(parsePrecip('METAR MMGL 081846Z 27008KT 7SM SCT030 RERA 22/15 A3010')).toBeNull();
    expect(parsePrecip('METAR MMMY 081846Z 00000KT 10SM TS SCT030CB 30/20 A2990')).toBeNull();
  });
});
