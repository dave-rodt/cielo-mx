import { BINDING_LABELS, type Binding, type Controls, type AxisMap } from './controls';

// Key binding screen: click a key's button, press the new key. Controller axes: click Detect, move the axis.
const keyName = (code: string) => code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '↑').replace('↑Up', '↑').replace('↑Down', '↓').replace('↑Left', '←').replace('↑Right', '→');

export function renderBindings(el: HTMLElement, controls: Controls) {
  el.textContent = '';
  const row = (label: string, btn: HTMLButtonElement) => { const d = document.createElement('div'); const s = document.createElement('span'); s.textContent = label; d.append(s, btn); el.append(d); };
  for (const b of Object.keys(BINDING_LABELS) as Binding[]) {
    const btn = document.createElement('button');
    btn.textContent = keyName(controls.keys[b]);
    btn.onclick = () => {
      btn.textContent = 'press a key…';
      controls.capture = code => { controls.keys[b] = code; controls.saveBindings(); renderBindings(el, controls); };
    };
    row(BINDING_LABELS[b], btn);
  }
  const pad = document.createElement('div');
  pad.textContent = controls.pad() ? `Controller: ${controls.pad()!.id.slice(0, 40)}` : 'Controller: none (press a button on it to connect)';
  pad.style.marginTop = '8px'; el.append(pad);
  const axes: (keyof Omit<AxisMap, 'inv'>)[] = ['roll', 'pitch', 'rudder', 'throttle'];
  for (const a of axes) {
    const btn = document.createElement('button'), inv = document.createElement('button');
    btn.textContent = controls.axes[a] < 0 ? 'none' : `axis ${controls.axes[a]}`;
    btn.onclick = () => detectAxis(controls, btn, i => { controls.axes[a] = i; controls.saveBindings(); renderBindings(el, controls); });
    inv.textContent = controls.axes.inv[a] ? 'inverted' : 'normal';
    inv.onclick = () => { controls.axes.inv[a] = !controls.axes.inv[a]; controls.saveBindings(); renderBindings(el, controls); };
    const d = document.createElement('div'), s = document.createElement('span');
    s.textContent = a[0].toUpperCase() + a.slice(1) + ' axis'; d.append(s, btn, inv); el.append(d);
  }
}

// The axis that moves most within 5 s is taken.
function detectAxis(controls: Controls, btn: HTMLButtonElement, done: (i: number) => void) {
  const g0 = controls.pad();
  if (!g0) { btn.textContent = 'no controller'; return; }
  const start = [...g0.axes], t0 = performance.now();
  btn.textContent = 'move it…';
  const poll = () => {
    const g = controls.pad(); if (!g) return;
    let best = -1, bd = 0.5;
    g.axes.forEach((v, i) => { const d = Math.abs(v - (start[i] ?? 0)); if (d > bd) { bd = d; best = i; } });
    if (best >= 0) done(best);
    else if (performance.now() - t0 < 5000) requestAnimationFrame(poll);
    else btn.textContent = 'nothing moved';
  };
  requestAnimationFrame(poll);
}
