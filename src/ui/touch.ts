import type { Controls, Action } from './controls';

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON: Record<string, string> = {
  Gear: svg('<path d="M12 3v9"/><circle cx="8.5" cy="17" r="3.5"/><circle cx="15.5" cy="17" r="3.5"/>'),
  'Flaps −': svg('<path d="M3 13c5-4 9-4 12-2"/><path d="M17 12h4"/>'),
  'Flaps +': svg('<path d="M3 11c5-4 9-4 12-2"/><path d="M16 11l4 7"/>'),
  Brake: svg('<circle cx="12" cy="12" r="6"/><path d="M12 9v3.5M12 15v.1M4 6a10 10 0 0 0 0 12M20 6a10 10 0 0 1 0 12"/>'),
  AP: svg('<path d="M12 3l2 7 7 4-7 .5L13 20l2 1H9l2-1-1-5.500L3 14l7-4z"/>'),
  ILS: svg('<path d="M4 20h16M12 16V4M12 16l-4-4M12 16l4-4"/>'),
  Camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.500"/>'),
};

// On-screen controls: throttle slider, virtual stick, and action buttons. Works with finger or mouse.
// Buttons sit in cockpit-style panel groups; a lamp on top of a button lights while its system is on (lamps(): gear down, autopilot, sound).
// apOn: whether the autopilot is engaged; its heading, altitude and speed buttons show only then (no keyboard on the iPad).
export function mountTouchUI(root: HTMLElement, controls: Controls, apOn: () => boolean, lamps: () => Record<string, boolean> = () => ({})) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  root.innerHTML = `
    <div id="thr" class="${coarse ? '' : 'off'}"><div id="thrFill"></div><i id="thrGrip"></i><span>PWR</span><b id="thrVal">0%</b></div>
    <div id="stick" class="${coarse ? '' : 'off'}"><div id="knob"></div></div>
    <div id="side"></div>
    <div id="bottom"><div id="apBtns" hidden></div><div id="btns"></div></div>
    <div id="tiltMsg"></div>`;
  const $ = (id: string) => root.querySelector('#' + id) as HTMLElement;

  // Throttle: drag anywhere on the track. Top = full.
  const thr = $('thr'), fill = $('thrFill');
  const grip = $('thrGrip'), val = $('thrVal');
  const setFill = (v: number) => { fill.style.height = `${v * 100}%`; grip.style.bottom = `calc(${v} * (100% - 26px))`; val.textContent = `${Math.round(v * 100)}%`; };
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
    const b = document.createElement('button'); b.innerHTML = `${ICON[label] ?? ''}<span>${label}</span>${key && !coarse ? `<small>${key}</small>` : ''}`; if (lamp) b.dataset.lamp = lamp;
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
  act('AP', 'Z', 'ap', sy, 'ap'); act('ILS', 'L', 'app', sy, 'app'); act('Camera', 'C', 'camera', sy);
  if (!coarse) { act('Trim', 'T', 'trim', sy); act('Sound', 'M', 'mute', sy, 'sound'); } // on the iPad both are in Settings
  // Mac: Pause, Restart, Free cam and Tilt sit in a column on the right edge. iPad: the menu button pauses and restarts, and Tilt is in Settings.
  const sm = group('sim', $('side'));
  act('Pause', 'P', 'pause', sm); act('Restart', 'R', 'restart', sm); act('Free cam', 'Esc', 'exit', sm);
  // Tilt-to-steer is untested, so its buttons fold behind one button.
  const box = document.getElementById('tiltBox'), tg = group('tilt', coarse && box ? box : $('side')), msg = $('tiltMsg');
  if (coarse && box) { box.insertAdjacentHTML('afterbegin', '<label>Steer by tilting the iPad (untested)</label>'); box.append(msg); $('side').hidden = true; } let tiltOpen = false;
  const more = add('Tilt', '', () => { tiltOpen = !tiltOpen; tg.classList.toggle('open', tiltOpen); }, sm);
  more.classList.add('minor');
  const tilt = add('Tilt: off', '', async () => {
    if (controls.tiltOn) { controls.disableTilt(); tilt.textContent = 'Tilt: off'; tilt.classList.remove('lit'); msg.textContent = ''; return; }
    const ok = await controls.enableTilt();
    tilt.textContent = ok ? 'Tilt: on' : 'Tilt: off'; tilt.classList.toggle('lit', ok);
    msg.textContent = ok ? 'Tilt is UNTESTED. Hold the iPad like a steering wheel. Use Recenter and the Flip buttons if it feels backwards.' : 'Tilt permission denied or not supported on this device.';
  }, tg);
  add('Recenter', '', () => controls.recenter(), tg);
  add('Flip L/R', '', () => controls.flipTilt('roll'), tg);
  add('Flip F/B', '', () => controls.flipTilt('pitch'), tg);
}
