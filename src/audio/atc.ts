import type { Ils } from '../flight/ils';

// Scripted tower radio, spoken by the browser's own voices (Web Speech API, free and mostly offline:
// https://developer.mozilla.org/docs/Web/API/SpeechSynthesis). SIMULATED: phrases follow common English phraseology, simplified. No real
// controller, frequency, clearance or traffic is behind it, and wind is from true north like the rest of the app.
export interface RadioState { onGround: boolean; aglM: number; groundSpeed: number; airborneS: number; distM: number | null; ils: Ils | null; app: boolean; windFrom: number; windKt: number; city: string; departure: Ils | null }
export interface Call { id: string; who: string; text: string; reply: string }

const DIGIT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const SIDE: Record<string, string> = { L: 'left', R: 'right', C: 'center' };
// Numbers as radio operators say them: 09 is "zero niner", 27L is "two seven left".
export const spoken = (s: string) => s.replace(/\b(\d+)([LRC])?\b/g, (_, d: string, side?: string) => [...d].map(x => DIGIT[+x]).join(' ') + (side ? ' ' + SIDE[side] : ''));

// The next call to make, or null. done holds the ids already made on this flight.
export function nextCall(s: RadioState, cs: string, done: Set<string>): Call | null {
  const wind = s.windKt < 3 ? 'wind calm' : `wind ${String(Math.round(s.windFrom / 10) * 10 || 360).padStart(3, '0')} at ${Math.round(s.windKt)}`;
  const call = (id: string, who: string, text: string, reply: string) => (done.has(id) ? null : { id, who: `${s.city} ${who}`, text: `${cs}, ${text}`, reply: `${reply}, ${cs}` });
  if (s.onGround) {
    if (s.airborneS < 5) return s.groundSpeed < 2 && s.departure ? call('takeoff', 'Tower', `${wind}, runway ${s.departure.id}, cleared for takeoff`, `Cleared for takeoff, runway ${s.departure.id}`) : null;
    return s.groundSpeed < 20 && done.has('land') ? call('exit', 'Tower', `welcome to ${s.city}. Exit the runway when able`, 'Exiting when able') : null;
  }
  if (s.distM !== null && s.ils) {
    if (s.distM < 9500) return call('land', 'Tower', `${wind}, runway ${s.ils.id}, cleared to land`, `Cleared to land, runway ${s.ils.id}`);
    if (s.app && s.distM < 37000) return call('app', 'Approach', `cleared I L S approach, runway ${s.ils.id}`, `Cleared I L S approach, runway ${s.ils.id}`);
  }
  if (done.has('takeoff') && s.aglM > 450) return call('dep', 'Departure', 'radar contact, resume own navigation', 'Own navigation');
  return null;
}

export class Radio {
  enabled = true; volume = 0.7; muted = false; onText: (t: string) => void = () => {};
  private done = new Set<string>(); private busyUntil = 0; private clear = 0;
  reset() { this.done.clear(); this.busyUntil = performance.now() + 2500; clearTimeout(this.clear); this.onText(''); window.speechSynthesis?.cancel(); }
  tick(s: RadioState, cs: string) {
    if (!this.enabled || performance.now() < this.busyUntil) return;
    const c = nextCall(s, cs, this.done); if (!c) return;
    this.done.add(c.id); this.busyUntil = performance.now() + 14000;
    this.onText(`${c.who} (simulated): ${c.text}.\nYou: ${c.reply}.`);
    clearTimeout(this.clear); this.clear = window.setTimeout(() => this.onText(''), 13000);
    const syn = window.speechSynthesis; if (!syn || this.muted || this.volume === 0) return;
    const v = syn.getVoices().filter(x => x.lang.startsWith('en'));
    [c.text, c.reply].forEach((t, i) => { const u = new SpeechSynthesisUtterance(spoken(t)); u.lang = 'en-US'; if (v.length) u.voice = v[(i * 3) % v.length]; u.rate = 1.15; u.pitch = i ? 1.1 : 0.85; u.volume = this.volume; syn.speak(u); });
  }
}
