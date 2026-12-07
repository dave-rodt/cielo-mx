import type { SizeClass } from './normalize';

// Top-down aircraft silhouettes (nose up), drawn once to canvas and reused by the 3D view and the 2D map. Shapes match docs/icons-preview.html.
export type IconKind = 'airliner' | 'bizjet' | 'prop' | 'heli' | 'me';
const PATHS: Record<Exclude<IconKind, 'heli'>, string[]> = {
  airliner: ['M24 2c2 0 3 4 3 10v26l4 5v2l-7-2-7 2v-2l4-5V12c0-6 1-10 3-10z', 'M21 17 3 31v3l18-6h6l18 6v-3L27 17z'],
  bizjet: ['M24 4c1.6 0 2.4 3 2.4 8v24l3 4v2l-5.4-1.5L18.6 42v-2l3-4V12c0-5 .8-8 2.4-8z', 'M21.6 20 8 31v2.5l13.6-4h4.8l13.6 4V31L26.4 20z'],
  prop: ['M24 6c1.4 0 2 2 2 6v24l2.6 4v2L24 41l-4.6 1v-2L22 36V12c0-4 .6-6 2-6z', 'M5 22h38v5H5z', 'M16 40h16v3H16z', 'M19 4h10v2H19z'],
  me: ['M24 3c1.6 0 2.4 3 2.4 8v25l3.6 5v2l-6-2-6 2v-2l3.6-5V11c0-5 .8-8 2.4-8z', 'M21.6 18 7 31v2.5l14.6-4.5h4.8L41 33.5V31L26.4 18z', 'M18 40h12v2.5H18z'],
};
export const iconFor = (cls: SizeClass): IconKind => (cls === 'heli' ? 'heli' : cls === 'light' ? 'prop' : cls === 'small' ? 'bizjet' : 'airliner');
// Relative drawing size by class (1 = airliner).
export const sizeFor = (cls: SizeClass): number => ({ heavy: 1.15, large: 1, small: 0.8, light: 0.65, heli: 0.7, unknown: 0.85 }[cls]);

const cache = new Map<string, string>();
// Returns a PNG data URL. tint: 'white' normal traffic, 'blue' followed flight, 'gold' you.
export function iconUrl(kind: IconKind, tint: 'white' | 'blue' | 'gold' = 'white', px = 64): string {
  const key = `${kind}/${tint}/${px}`;
  const hit = cache.get(key); if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = px;
  const g = c.getContext('2d')!; g.scale(px / 48, px / 48);
  g.fillStyle = tint === 'blue' ? '#2b7de9' : tint === 'gold' ? '#ffd166' : '#f2f6fa'; g.strokeStyle = '#0b1117'; g.lineWidth = 1.4; g.lineJoin = 'round';
  if (kind === 'heli') {
    g.beginPath(); g.ellipse(24, 22, 6, 9, 0, 0, 7); g.fill(); g.stroke();
    g.fillRect(22.8, 30, 2.4, 14); g.fillRect(18, 43, 12, 2);
    g.globalAlpha = 0.85; g.beginPath(); g.arc(24, 22, 19, 0, 7); g.moveTo(5, 22); g.lineTo(43, 22); g.moveTo(24, 3); g.lineTo(24, 41); g.stroke(); g.globalAlpha = 1;
  } else for (const d of PATHS[kind]) { const p = new Path2D(d); g.fill(p); g.stroke(p); }
  const url = c.toDataURL('image/png'); cache.set(key, url); return url;
}
