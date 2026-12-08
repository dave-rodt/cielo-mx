// vite-plugin-cesium copies Cesium to dist/<BASE>/cesium when BASE is not "/".
// The page requests <BASE>cesium/, which GitHub Pages maps to dist/cesium/. Move it there.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
const base = (process.env.BASE ?? '/').replace(/^\/|\/$/g, '');
if (base && existsSync(`dist/${base}/cesium`)) {
  rmSync('dist/cesium', { recursive: true, force: true });
  renameSync(`dist/${base}/cesium`, 'dist/cesium');
  rmSync(`dist/${base}`, { recursive: true, force: true });
}
if (!existsSync('dist/cesium/Cesium.js')) throw new Error('dist/cesium/Cesium.js missing after build');

// Service worker cache name: a new one per build, so installed apps pick up the new files.
if (existsSync('dist/sw.js')) writeFileSync('dist/sw.js', readFileSync('dist/sw.js', 'utf8').replace('__BUILD__', Date.now().toString(36)));
