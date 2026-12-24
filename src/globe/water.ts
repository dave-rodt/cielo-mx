import * as Cesium from 'cesium';

// Is this point water? From Cesium World Terrain's water mask: one byte for a whole tile, or 256 x 256 bytes from the north-west corner,
// 255 = water (https://github.com/CesiumGS/quantized-mesh, "Water Mask"). Tiles are asked for while flying low, so the answer is ready
// at a crash. Level 12 is about 19 m per mask pixel at the equator.
const LEVEL = 12;
export function maskAt(mask: ArrayLike<number>, u: number, v: number): number { // u east, v south, 0..1
  if (mask.length < 65536) return mask[0] ?? 0;
  const i = (x: number) => Math.min(255, Math.max(0, Math.floor(x * 256)));
  return mask[i(v) * 256 + i(u)];
}
let key = '', mask: ArrayLike<number> | null = null, rect: Cesium.Rectangle | null = null;
export function isWater(provider: Cesium.TerrainProvider | undefined, c: Cesium.Cartographic): boolean {
  if (!provider?.hasWaterMask) return false;
  let level = LEVEL, xy = provider.tilingScheme.positionToTileXY(c, level);
  while (xy && level > 0 && provider.getTileDataAvailable(xy.x, xy.y, level) === false) xy = provider.tilingScheme.positionToTileXY(c, --level);
  if (!xy) return false;
  const k = `${level}/${xy.x}/${xy.y}`;
  if (k !== key) {
    const got = provider.requestTileGeometry(xy.x, xy.y, level); if (!got) return false; // too many requests now: asked again next time
    key = k; mask = null; rect = provider.tilingScheme.tileXYToRectangle(xy.x, xy.y, level);
    got.then(t => { if (key === k) mask = t.waterMask instanceof Uint8Array ? t.waterMask : null; }).catch(() => { if (key === k) key = ''; });
  }
  return !!mask && !!rect && maskAt(mask, (c.longitude - rect.west) / rect.width, (rect.north - c.latitude) / rect.height) > 127;
}
