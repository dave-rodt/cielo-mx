// vite-plugin-cesium copies Cesium to dist/<BASE>/cesium when BASE is not "/".
// The page requests <BASE>cesium/, which GitHub Pages maps to dist/cesium/. Move it there.
import { existsSync, renameSync, rmSync } from 'node:fs';
const base = (process.env.BASE ?? '/').replace(/^\/|\/$/g, '');
if (base && existsSync(`dist/${base}/cesium`)) {
  rmSync('dist/cesium', { recursive: true, force: true });
  renameSync(`dist/${base}/cesium`, 'dist/cesium');
  rmSync(`dist/${base}`, { recursive: true, force: true });
}
if (!existsSync('dist/cesium/Cesium.js')) throw new Error('dist/cesium/Cesium.js missing after build');
