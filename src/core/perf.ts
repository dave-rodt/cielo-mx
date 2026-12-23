import type * as Cesium from 'cesium';
import { PRESETS, type PresetName } from './presets';

// Performance test: the same approach on each preset, 12 s of frames each, with the frame cap and the automatic resolution off.
export interface PerfRow { preset: PresetName; fps: number; low: number; worstMs: number; px: string; memMB: number | null }
// gaps: ms between frames. low: the frame rate of the slowest 5% of frames (what a stutter feels like).
export function summarize(gaps: number[]) {
  const s = [...gaps].sort((a, b) => a - b), mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { fps: Math.round(1000 / mean), low: Math.round(1000 / s[Math.floor(s.length * 0.95)]), worstMs: Math.round(s[s.length - 1]) };
}
// The best preset that keeps 30 fps (27 allows for timer noise), for all but the slowest 5% of frames.
export const advise = (rows: PerfRow[]): PresetName => [...rows].reverse().find(r => r.low >= 27)?.preset ?? 'low';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export async function runPerf(viewer: Cesium.Viewer, apply: (p: PresetName) => void, idle: () => boolean, status: (t: string) => void): Promise<PerfRow[]> {
  const rows: PerfRow[] = [];
  for (const preset of Object.keys(PRESETS) as PresetName[]) {
    apply(preset); status(`Performance test: ${PRESETS[preset].label}, loading scenery…`);
    await sleep(3000); for (let i = 0; i < 32 && !idle(); i++) await sleep(250); // scenery loads for at most 11 s
    status(`Performance test: ${PRESETS[preset].label}, measuring…`);
    const gaps: number[] = []; let prev = 0;
    const off = viewer.scene.postRender.addEventListener(() => { const t = performance.now(); if (prev) gaps.push(t - prev); prev = t; });
    await sleep(12000); off();
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    rows.push({ preset, ...summarize(gaps), px: `${viewer.canvas.width}x${viewer.canvas.height}`, memMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null });
  }
  return rows;
}
