// Fly Alongside share link: .../?flight=VOI1234&seat=23A. Also used for what the follower types in the box.
// ADS-B callsigns are the airline's ICAO code plus the flight number (seen live over Mexico City: AMX258, VIV1248, SLI1418).
// Tickets show the IATA code (Y4 1234), so IATA codes of Mexican airlines are mapped to ICAO. Codes checked 2026-12-08 against
// https://en.wikipedia.org/wiki/List_of_airlines_of_Mexico and each airline's page. Aeroméxico Connect flights are sold with
// AM numbers but broadcast SLI, so AM tries both. Ceased airlines (Aeromar, Calafia) and the suspended Magnicharters are left out.
export const IATA_TO_ICAO: Record<string, string[]> = {
  Y4: ['VOI'],          // Volaris
  AM: ['AMX', 'SLI'],   // Aeroméxico, then Aeroméxico Connect
  '5D': ['SLI'],        // Aeroméxico Connect
  VB: ['VIV'],          // Viva Aerobus
  XN: ['MXA'],          // Mexicana (2023+)
  YQ: ['LCT'],          // TAR Aerolíneas
};

export interface Seat { row: number; letter: string; window: 'left' | 'right' | null }
export interface ShareLink { callsigns: string[]; typed: string; seat: Seat | null; takeoff: string }

// Callsigns to try for what the person typed: "VOI1234", "voi 1234", "Y4 1234", "Y41234", "AM 2510". Null if it does not look
// like a flight number. Leading zeros in the number are dropped (callsigns do not carry them).
export function callsignsFor(input: string): string[] | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '');
  let m = s.match(/^([A-Z]{3})0*(\d{1,4})([A-Z]?)$/);
  if (m) return [m[1] + m[2] + m[3]];
  m = s.match(/^([A-Z0-9]{2})0*(\d{1,4})([A-Z]?)$/);
  if (m && /[A-Z]/.test(m[1])) { const icao = IATA_TO_ICAO[m[1]]; return icao ? icao.map(c => c + m![2] + m![3]) : null; }
  return null;
}

// Seats like 23A. A320 family cabins are 3-3 with A and F at the windows (Volaris seat maps, https://www.aerolopa.com/y4-32n-1).
export function parseSeat(input: string | null): Seat | null {
  const m = (input ?? '').toUpperCase().trim().match(/^(\d{1,2})([A-F])$/);
  if (!m || +m[1] < 1) return null;
  return { row: +m[1], letter: m[2], window: m[2] === 'A' ? 'left' : m[2] === 'F' ? 'right' : null };
}

export function parseShareLink(search: string): ShareLink | null {
  const q = new URLSearchParams(search), f = q.get('flight');
  if (!f) return null;
  const cs = callsignsFor(f);
  return cs ? { callsigns: cs, typed: f.trim().toUpperCase(), seat: parseSeat(q.get('seat')), takeoff: parseTakeoff(q.get('dep')) } : null;
}

// Takeoff time "14:05" (local at the departure airport), or '' when missing or malformed.
export const parseTakeoff = (v: string | null) => { const m = (v ?? '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };

export function shareLinkFor(base: string, flight: string, seat: string, takeoff = ''): string {
  const u = new URL(base); u.search = '';
  u.searchParams.set('flight', flight.toUpperCase().replace(/\s/g, ''));
  if (seat) u.searchParams.set('seat', seat.toUpperCase());
  if (parseTakeoff(takeoff)) u.searchParams.set('dep', parseTakeoff(takeoff));
  return u.toString();
}
