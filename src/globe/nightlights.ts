import * as Cesium from 'cesium';

// Night city lights with detail. The real data is NASA Black Marble (ion asset 3812): one dot per 500 m, a gray smear from low altitude.
// Below its deepest level this provider draws small lamps on a street-like grid. How many and how bright follows the real picture;
// the exact lamp positions are MADE UP. Lamps sit on a fixed grid in tile coordinates, so neighboring tiles match.
const N = 256, KEEP = 48;
const hash = (x: number, y: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
// Brightness of the night picture (0..1) as a chance that a lamp is lit. Dark country (sensor glow, moonlit ground) stays dark.
export const lampChance = (lum: number) => Math.min(0.8, Math.max(0, (lum - 0.16) / 0.7));

export async function nightLights(assetId: number): Promise<Cesium.ImageryProvider> {
  const base = await Cesium.IonImageryProvider.fromAssetId(assetId), deep = base.maximumLevel ?? 8;
  const parents = new Map<string, Promise<ImageData | null>>();
  const pixels = (x: number, y: number, level: number) => {
    const key = `${level}/${x}/${y}`; let p = parents.get(key);
    if (!p) {
      p = Promise.resolve(base.requestImage(x, y, level, new Cesium.Request())).then(img => {
        const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d', { willReadFrequently: true })!;
        if (img instanceof ImageBitmap) { g.translate(0, N); g.scale(1, -1); } // Cesium decodes bitmaps upside down (ImageryProvider.loadImage, flipY)
        g.drawImage(img as CanvasImageSource, 0, 0, N, N); return g.getImageData(0, 0, N, N);
      }).catch(() => { parents.delete(key); return null; });
      parents.set(key, p); if (parents.size > KEEP) parents.delete(parents.keys().next().value!);
    }
    return p;
  };
  const requestImage = async (x: number, y: number, level: number) => {
    const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d')!;
    const d = Math.max(0, level - deep), src = await pixels(x >> d, y >> d, Math.min(level, deep));
    if (!src) return c;
    const span = N / 2 ** d, ox = (x & (2 ** d - 1)) * span, oy = (y & (2 ** d - 1)) * span;
    // Bilinear brightness at a point of this tile (0..N).
    const lum = (px: number, py: number) => {
      const u = Math.min(N - 1.001, Math.max(0, ox + px / N * span - 0.5)), v = Math.min(N - 1.001, Math.max(0, oy + py / N * span - 0.5)), i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
      const at = (a: number, b: number) => { const k = (b * N + a) * 4; return (src.data[k] * 0.5 + src.data[k + 1] * 0.35 + src.data[k + 2] * 0.15) / 255; };
      return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
    };
    // Soft warm glow under the lamps (a coarse 32 x 32 picture, stretched smooth).
    const lo = document.createElement('canvas'), n = d ? 32 : N; lo.width = lo.height = n; const lg = lo.getContext('2d')!, im = lg.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = (j * n + i) * 4, p = lampChance(lum((i + 0.5) * N / n, (j + 0.5) * N / n)); im.data[k] = 255; im.data[k + 1] = 176; im.data[k + 2] = 96; im.data[k + 3] = p * (d ? 34 : 190); }
    lg.putImageData(im, 0, 0); g.drawImage(lo, 0, 0, N, N);
    if (!d) return c;
    // Lamp grid: about 38 m between lamps at level 14 and deeper, wider when a tile covers more ground. Every 3rd row or column is a street.
    const fine = Math.min(level, 14), cells = 64, scale = 2 ** (level - fine), step = N * scale / cells, x0 = x / scale * cells, y0 = y / scale * cells, count = cells / scale;
    for (let j = -1; j <= count; j++) for (let i = -1; i <= count; i++) {
      const cx = Math.floor(x0) + i, cy = Math.floor(y0) + j; if (cx % 3 && cy % 4) continue;
      const h = hash(cx, cy), px = (cx - x0 + 0.5 + (hash(cx, cy + 91) - 0.5) * 0.8) * step, py = (cy - y0 + 0.5 + (hash(cx + 53, cy) - 0.5) * 0.8) * step;
      if (h > lampChance(lum(px, py))) continue;
      const main = cx % 12 === 0 || cy % 16 === 0, r = Math.max(main ? 1 : 0.7, step * (main ? 0.1 : 0.06)), t = hash(cy, cx + 7), rgb = t < 0.7 ? '255,190,110' : t < 0.93 ? '255,232,200' : '215,230,255';
      const gr = g.createRadialGradient(px, py, 0, px, py, r * 3); gr.addColorStop(0, `rgba(${rgb},${main ? 1 : 0.7})`); gr.addColorStop(0.3, `rgba(${rgb},.5)`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(px - r * 3, py - r * 3, r * 6, r * 6);
    }
    return c;
  };
  return { tileWidth: N, tileHeight: N, minimumLevel: 0, maximumLevel: 16, tilingScheme: base.tilingScheme, rectangle: base.rectangle, tileDiscardPolicy: undefined, errorEvent: base.errorEvent,
    credit: base.credit, proxy: undefined, hasAlphaChannel: true, getTileCredits: () => [], requestImage, pickFeatures: () => undefined } as unknown as Cesium.ImageryProvider;
}
