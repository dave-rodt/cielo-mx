// Flight logbook, kept in this browser (localStorage). One entry per landing or crash, and one per Fly Alongside trip.
export interface LogEntry {
  date: string; aircraft: string; from: string; to: string; minutes: number; maxAltFt: number;
  result: string;     // "Butter, 95 fpm, 92/100", "Crashed: ...", or the alongside summary
  score?: number;     // landing score, for the personal best
}
const KEY = 'logbook', MAX = 200;

export function readLog(): LogEntry[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function addLog(e: LogEntry) {
  const log = readLog(); log.unshift(e);
  try { localStorage.setItem(KEY, JSON.stringify(log.slice(0, MAX))); } catch { /* storage full: skip */ }
}

export function renderLog(el: HTMLElement, pilot: string) {
  const log = readLog();
  const best = new Map<string, number>();
  for (const e of log) if (e.score !== undefined) best.set(e.aircraft, Math.max(best.get(e.aircraft) ?? 0, e.score));
  const head = `${pilot || 'Pilot'}'s logbook: ${log.length} entries\n` +
    (best.size ? 'Best landings: ' + [...best].map(([a, s]) => `${a} ${s}`).join(', ') + '\n' : '');
  el.textContent = head + '\n' + (log.length ? log.slice(0, 40).map(e =>
    `${e.date}  ${e.aircraft}  ${e.from || '?'} → ${e.to || '?'}  ${e.minutes} min  ${e.maxAltFt.toLocaleString('en-US')} ft\n  ${e.result}`).join('\n') : 'No flights yet. Land somewhere!');
}
