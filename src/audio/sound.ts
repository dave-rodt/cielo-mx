// Sounds synthesized in code with the Web Audio API (no sound files, so no licenses and nothing to download).
// https://developer.mozilla.org/docs/Web/API/Web_Audio_API
// iPad Safari starts audio only from a tap or key press: call unlock() inside one (the Spawn buttons do).
// Every frame update() moves a few gain and filter values; nothing is created per frame.
import { pistonRpm } from '../flight/model';

export interface SoundState {
  engine: 'jet' | 'prop'; spool: number; // engine power 0..1 (jet spool or propeller power)
  cylinders: number;                     // piston engine cylinders (firing frequency), ignored for jets
  ias: number; onGround: boolean; groundSpeed: number; // m/s
  stall: boolean; bump: number;          // bump: turbulence shake 0..1
  paused: boolean; running: boolean;
}

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private n: Record<string, { g: GainNode; f?: BiquadFilterNode; o?: OscillatorNode }> = {};
  private volume = 0.7; private muted = false;
  private stallOn = false; private stallTimer = 0;

  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.connect(ctx.destination); this.applyVolume();
    // 2 s of white noise, looped by every noise voice (each starts at a different point so they do not sound alike).
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.n.jet = this.noiseVoice('bandpass', 600, 0.9);
    this.n.rumble = this.noiseVoice('lowpass', 110, 0.7);   // engine rumble (both kinds)
    this.n.whine = this.oscVoice('triangle', 3000);         // jet turbine whine
    this.n.prop = this.oscVoice('sawtooth', 80, 'lowpass', 500); // piston engine firing pulses
    this.n.prop2 = this.oscVoice('square', 40, 'lowpass', 300);
    this.n.wind = this.noiseVoice('lowpass', 400, 0.5);
    this.n.roll = this.noiseVoice('lowpass', 70, 1);          // wheels on the runway
    this.n.turb = this.noiseVoice('lowpass', 60, 1);
    this.n.horn = this.oscVoice('square', 900);
  }

  setVolume(v: number) { this.volume = v; this.applyVolume(); }
  toggleMute() { this.muted = !this.muted; this.applyVolume(); return this.muted; }
  get isMuted() { return this.muted; }
  private applyVolume() { if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05); }

  private noiseVoice(type: BiquadFilterType, freq: number, q: number) {
    const ctx = this.ctx!, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
    src.connect(f).connect(g).connect(this.master); src.start(0, Math.random() * 2);
    return { g, f };
  }
  private oscVoice(type: OscillatorType, freq: number, fType?: BiquadFilterType, fFreq = 0) {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = 0;
    let f: BiquadFilterNode | undefined;
    if (fType) { f = ctx.createBiquadFilter(); f.type = fType; f.frequency.value = fFreq; o.connect(f).connect(g); } else o.connect(g);
    g.connect(this.master); o.start();
    return { g, f, o };
  }
  private set(p: AudioParam, v: number, tau = 0.08) { p.setTargetAtTime(v, this.ctx!.currentTime, tau); }

  update(s: SoundState, dt: number) {
    if (!this.ctx) return;
    const n = this.n, on = s.running && !s.paused ? 1 : 0, sp = s.spool;
    const jet = s.engine === 'jet' ? on : 0, prop = s.engine === 'prop' ? on : 0;
    // Jet: roar rises in pitch with spool, faint high whine. Values are taste, not recordings.
    this.set(n.jet.g.gain, jet * (0.05 + 0.25 * sp)); this.set(n.jet.f!.frequency, 350 + 1400 * sp);
    this.set(n.whine.g.gain, jet * (0.004 + 0.012 * sp)); this.set(n.whine.o!.frequency, 1800 + 3200 * sp, 0.4);
    // Piston: firing frequency = rpm / 60 x cylinders / 2 (four-stroke).
    const rpm = pistonRpm(sp), fire = rpm / 60 * s.cylinders / 2;
    this.set(n.prop.g.gain, prop * (0.05 + 0.1 * sp)); this.set(n.prop.o!.frequency, fire, 0.3); this.set(n.prop.f!.frequency, 300 + 700 * sp);
    this.set(n.prop2.g.gain, prop * (0.04 + 0.08 * sp)); this.set(n.prop2.o!.frequency, fire / 2, 0.3);
    this.set(n.rumble.g.gain, on * (0.08 + 0.3 * sp));
    // Wind grows with the square of airspeed (like dynamic pressure), brighter when faster.
    const v = Math.min(1.3, s.ias / 150);
    this.set(n.wind.g.gain, on * 0.18 * v * v); this.set(n.wind.f!.frequency, 250 + 900 * v);
    this.set(n.roll.g.gain, on * (s.onGround ? Math.min(0.5, s.groundSpeed / 50) : 0), 0.04);
    this.set(n.turb.g.gain, on * Math.min(0.6, s.bump * 0.6), 0.05);
    // Stall warning: pulsed horn, 4 times a second.
    this.stallOn = on > 0 && s.stall;
    this.stallTimer = (this.stallTimer + dt) % 0.25;
    this.set(n.horn.g.gain, this.stallOn && this.stallTimer < 0.15 ? 0.05 : 0, 0.01);
  }

  // One-shot sounds.
  private burst(freq: number, dur: number, gain: number, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
    src.buffer = this.noise; src.loop = true; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master); src.start(t, Math.random()); src.stop(t + dur);
  }
  touchdown(sinkMps: number) { this.burst(160, 0.35, Math.min(1, 0.25 + sinkMps * 0.25)); }
  gear() { this.burst(400, 1.6, 0.18, 'bandpass'); }
  flaps() { this.burst(900, 0.8, 0.06, 'bandpass'); }
  crash() { this.burst(300, 1.5, 1); }
  explosion() { this.burst(110, 3.5, 1); this.burst(700, 0.9, 0.7); }
  scrape(secs: number) { this.burst(1400, secs, 0.35, 'bandpass'); }
  splash() { this.burst(800, 2.2, 0.8); }
  // Autopilot disconnect: three falling tones (generic cue, not any manufacturer's sound).
  chime() {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    [1320, 990, 1320].forEach((fr, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i * 0.22;
      o.type = 'triangle'; o.frequency.value = fr;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.22);
    });
  }
}

export const sound = new Sound();
