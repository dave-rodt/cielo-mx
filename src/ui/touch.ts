import type { Controls, Action } from './controls';

// On-screen controls: throttle slider, virtual stick, and action buttons. Works with finger or mouse.
// apOn: whether the autopilot is engaged; its heading, altitude and speed buttons show only then (no keyboard on the iPad).
export function mountTouchUI(root: HTMLElement, controls: Controls, apOn: () => boolean) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  root.innerHTML = `
    <div id="thr" class="${coarse ? '' : 'off'}"><div id="thrFill"></div><span>THR</span></div>
    <div id="stick" class="${coarse ? '' : 'off'}"><div id="knob"></div></div>
    <div id="bottom"><div id="apBtns" hidden></div><div id="btns"></div></div>
    <div id="tiltMsg"></div>`;
  const $ = (id: string) => root.querySelector('#' + id) as HTMLElement;

  // Throttle: drag anywhere on the track. Top = full.
  const thr = $('thr'), fill = $('thrFill');
  const setFill = (v: number) => { fill.style.height = `${v * 100}%`; };
  controls.onThrottleChange = setFill;
  const thrMove = (e: PointerEvent) => { const r = thr.getBoundingClientRect(); controls.setThrottle(1 - (e.clientY - r.top) / r.height); };
  thr.onpointerdown = e => { thr.setPointerCapture(e.pointerId); thrMove(e); };
  thr.onpointermove = e => { if (thr.hasPointerCapture(e.pointerId)) thrMove(e); };

  // Stick: drag down = pull up (nose up), drag right = roll right. Springs back to center.
  const stick = $('stick'), knob = $('knob');
  const stickMove = (e: PointerEvent) => {
    const r = stick.getBoundingClientRect(), R = r.width / 2;
    const x = Math.max(-1, Math.min(1, (e.clientX - (r.left + R)) / R)), y = Math.max(-1, Math.min(1, (e.clientY - (r.top + R)) / R));
    controls.setStick(x, y); knob.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`;
  };
  stick.onpointerdown = e => { stick.setPointerCapture(e.pointerId); stickMove(e); };
  stick.onpointermove = e => { if (stick.hasPointerCapture(e.pointerId)) stickMove(e); };
  const release = () => { controls.setStick(0, 0); knob.style.transform = ''; };
  stick.onpointerup = release; stick.onpointercancel = release;

  // Buttons.
  const btns = $('btns');
  const add = (label: string, fn: () => void, box = btns) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { fn(); b.blur(); }; box.appendChild(b); return b; };
  const act = (label: string, a: Action, box = btns) => add(label, () => controls.actions[a]?.(), box);
  const ap = $('apBtns');
  ([['HDG −5°', 'hdgLeft'], ['HDG +5°', 'hdgRight'], ['ALT −500', 'altDown'], ['ALT +500', 'altUp'], ['SPD −5', 'spdDown'], ['SPD +5', 'spdUp']] as const)
    .forEach(([l, a]) => act(l, a, ap));
  setInterval(() => { const on = apOn(); if (ap.hidden === on) ap.hidden = !on; }, 250);
  act('Gear (G)', 'gear'); act('Flaps - (V)', 'flapsUp'); act('Flaps + (F)', 'flapsDown');
  const brake = add('Brake (B)', () => {});
  brake.onclick = null; brake.onpointerdown = () => controls.setBrake(true);
  brake.onpointerup = brake.onpointerleave = brake.onpointercancel = () => controls.setBrake(false);
  act('Camera (C)', 'camera'); act('AP (Z)', 'ap'); act('Sound (M)', 'mute'); act('Pause (P)', 'pause'); act('Restart (R)', 'restart'); act('Trim (T)', 'trim'); act('Free cam', 'exit');
  const msg = $('tiltMsg');
  const tilt = add('Tilt: off', async () => {
    if (controls.tiltOn) { controls.disableTilt(); tilt.textContent = 'Tilt: off'; msg.textContent = ''; return; }
    const ok = await controls.enableTilt();
    tilt.textContent = ok ? 'Tilt: on' : 'Tilt: off';
    msg.textContent = ok ? 'Tilt is UNTESTED. Hold the iPad like a steering wheel. Use Recenter and the Flip buttons if it feels backwards.' : 'Tilt permission denied or not supported on this device.';
  });
  add('Recenter', () => controls.recenter());
  add('Flip L/R', () => controls.flipTilt('roll'));
  add('Flip F/B', () => controls.flipTilt('pitch'));
}
