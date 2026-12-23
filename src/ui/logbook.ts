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
  const log = readLog(), add = (to: HTMLElement, cls: string, text = '') => { const d = document.createElement('div'); d.className = cls; d.textContent = text; to.append(d); return d; };
  el.textContent = '';
  const best = Math.max(0, ...log.map(e => e.score ?? 0)), min = log.reduce((t, e) => t + e.minutes, 0), sum = add(el, 'lgSum');
  for (const [k, v] of [['Pilot', pilot || 'Captain'], ['Flights', String(log.length)], ['Flight time', `${Math.floor(min / 60)} h ${min % 60} min`], ['Best landing', best ? `${best}/100` : 'None yet']]) { const c = add(sum, 'lgStat'); add(c, 'k', k); add(c, 'v', v); }
  if (!log.length) { add(el, 'lgNone', 'No flights yet. Your landings will appear here.'); return; }
  for (const e of log.slice(0, 40)) {
    const row = add(el, 'lgRow'), sc = add(row, 'lgScore' + (e.score === undefined ? ' none' : e.score >= 80 ? ' good' : e.score >= 50 ? ' mid' : ' low'), e.score === undefined ? '–' : String(e.score)); sc.title = 'Landing score';
    const t = add(row, 'lgText'); add(t, 'r', `${e.from || '?'} → ${e.to || '?'}`); add(t, 's', e.result);
    const m = add(row, 'lgMeta'); add(m, 'r', e.aircraft); add(m, 's', `${e.date.slice(0, 10)} · ${e.minutes} min · ${e.maxAltFt.toLocaleString('en-US')} ft`);
  }
}
