import { defineConfig } from 'vite';
import cesium from 'vite-plugin-cesium';

// BASE is set by the deploy workflow (GitHub Pages serves under /cielo-mx/).
export default defineConfig({
  base: process.env.BASE ?? '/',
  // devMinifyCesium: the dev server otherwise serves the unminified Cesium build, which loads slowly.
  plugins: [cesium({ devMinifyCesium: true })],
  server: { host: true, allowedHosts: ['.trycloudflare.com'] },
});
