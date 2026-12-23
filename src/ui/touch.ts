import type { Controls, Action } from './controls';

// On-screen controls: throttle slider, virtual stick, and action buttons. Works with finger or mouse.
// Buttons sit in cockpit-style panel groups; a lamp on top of a button lights while its system is on (lamps(): gear down, autopilot, sound).
// apOn: whether the autopilot is engaged; its heading, altitude and speed buttons show only then (no keyboard on the iPad).
export function mountTouchUI(root: HTMLElement, controls: Controls, apOn: () => boolean, lamps: () => Record<string, boolean> = () => ({})) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  root.innerHTML = `
    <div id="thr" class="${coarse ? '' : 'off'}"><div id="thrFill"></div><span>THR</span></div>
    <div id="stick" class="${coarse ? '' : 'off'}"><div id="knob"></div></div>
    <div id="side"></div>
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

  // Buttons, in panel groups. Each has a name, the key in small type, and a lamp (data-lamp) that lights while it is on.
  const btns = $('btns');
  const group = (name: string, parent: HTMLElement = btns) => { const g = document.createElement('div'); g.className = 'grp'; g.dataset.name = name; parent.appendChild(g); return g; };
  const add = (label: string, key: string, fn: () => void, box: HTMLElement, lamp = '') => {
    const b = document.createElement('button'); b.innerHTML = `${label}${key ? `<small>${key}</small>` : ''}`; if (lamp) b.dataset.lamp = lamp;
    b.onclick = () => { fn(); b.blur(); }; box.appendChild(b); return b;
  };
  const act = (label: string, key: string, a: Action, box: HTMLElement, lamp = '') => add(label, key, () => controls.actions[a]?.(), box, lamp);
  const ap = $('apBtns');
  ([['HDG −5°', 'hdgLeft'], ['HDG +5°', 'hdgRight'], ['ALT −500', 'altDown'], ['ALT +500', 'altUp'], ['SPD −5', 'spdDown'], ['SPD +5', 'spdUp']] as const)
    .forEach(([l, a]) => act(l, '', a, ap));
  setInterval(() => {
    const on = apOn(); if (ap.hidden === on) ap.hidden = !on;
    const st = lamps(); btns.querySelectorAll<HTMLElement>('button[data-lamp]').forEach(b => b.classList.toggle('lit', !!st[b.dataset.lamp!]));
  }, 250);
  const fl = group('flight');
  act('Gear', 'G', 'gear', fl, 'gear'); act('Flaps −', 'V', 'flapsUp', fl); act('Flaps +', 'F', 'flapsDown', fl);
  const brake = add('Brake', 'B', () => {}, fl);
  brake.onclick = null; brake.onpointerdown = () => { controls.setBrake(true); brake.classList.add('lit'); };
  brake.onpointerup = brake.onpointerleave = brake.onpointercancel = () => { controls.setBrake(false); brake.classList.remove('lit'); };
  const sy = group('systems');
  act('AP', 'Z', 'ap', sy, 'ap'); act('ILS', 'L', 'app', sy, 'app'); act('Camera', 'C', 'camera', sy); act('Trim', 'T', 'trim', sy); act('Sound', 'M', 'mute', sy, 'sound');
  // Pause, Restart, Free cam and Tilt sit in a column on the right edge, above the stick, so they stay off the aircraft.
  const sm = group('sim', $('side'));
  act('Pause', 'P', 'pause', sm); act('Restart', 'R', 'restart', sm); act('Free cam', 'Esc', 'exit', sm);
  // Tilt-to-steer is untested, so its buttons fold behind one button.
  const tg = group('tilt', $('side')), msg = $('tiltMsg'); let tiltOpen = false;
  const more = add('Tilt', '', () => { tiltOpen = !tiltOpen; tg.classList.toggle('open', tiltOpen); }, sm);
  more.classList.add('minor');
  const tilt = add('Tilt: off', '', async () => {
    if (controls.tiltOn) { controls.disableTilt(); tilt.innerHTML = 'Tilt: off'; tilt.classList.remove('lit'); msg.textContent = ''; return; }
    const ok = await controls.enableTilt();
    tilt.innerHTML = ok ? 'Tilt: on' : 'Tilt: off'; tilt.classList.toggle('lit', ok);
    msg.textContent = ok ? 'Tilt is UNTESTED. Hold the iPad like a steering wheel. Use Recenter and the Flip buttons if it feels backwards.' : 'Tilt permission denied or not supported on this device.';
  }, tg);
  add('Recenter', '', () => controls.recenter(), tg);
  add('Flip L/R', '', () => controls.flipTilt('roll'), tg);
  add('Flip F/B', '', () => controls.flipTilt('pitch'), tg);
}
