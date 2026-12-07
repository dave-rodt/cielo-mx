import { defineConfig } from 'vite';
import cesium from 'vite-plugin-cesium';

// BASE is set by the deploy workflow (GitHub Pages serves under /cielo-mx/).
export default defineConfig({
  base: process.env.BASE ?? '/',
  plugins: [cesium()],
  server: { host: true, allowedHosts: ['.trycloudflare.com'] },
});
