// FPS and memory readout. performance.memory exists only in Chromium; Safari has no JS memory API,
// so on the iPad use Safari Web Inspector from the Mac (see README) for real memory numbers.
export function startStats(el: HTMLElement, extra: () => string) {
  let frames = 0, last = performance.now(), fps = 0;
  const tick = () => {
    frames++;
    const now = performance.now();
    if (now - last >= 1000) { fps = (frames * 1000) / (now - last); frames = 0; last = now; render(); }
    requestAnimationFrame(tick);
  };
  const render = () => {
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const mem = m ? `${(m.usedJSHeapSize / 1048576).toFixed(0)} MB JS heap` : 'memory: n/a on this browser';
    el.textContent = `${fps.toFixed(0)} fps\n${mem}\n${extra()}`;
  };
  requestAnimationFrame(tick);
}
