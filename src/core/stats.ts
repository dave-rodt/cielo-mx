// FPS and memory readout. performance.memory exists only in Chromium; Safari has no JS memory API,
// so on the iPad use Safari Web Inspector from the Mac (see README) for real memory numbers.
// Counts frames Cesium actually draws (postRender), not display refreshes, so the frame cap shows.
import type { Scene } from 'cesium';
export function startStats(el: HTMLElement, scene: Scene, extra: () => string) {
  let frames = 0, last = performance.now(), worst = 0, prev = last;
  scene.postRender.addEventListener(() => {
    const now = performance.now();
    frames++; worst = Math.max(worst, now - prev); prev = now;
    if (now - last < 1000) return;
    const fps = (frames * 1000) / (now - last);
    const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const mem = m ? `${(m.usedJSHeapSize / 1048576).toFixed(0)} MB JS heap` : 'memory: n/a on this browser';
    el.textContent = `${fps.toFixed(0)} fps, slowest frame ${worst.toFixed(0)} ms\n${mem}\n${extra()}`;
    frames = 0; worst = 0; last = now;
  });
}
