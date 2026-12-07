import { defineConfig } from 'vite';
import cesium from 'vite-plugin-cesium';

// BASE is set by the deploy workflow (GitHub Pages serves under /cielo-mx/).
// Dev only: aviationweather.gov does not allow browser cross-origin requests, so the dev server forwards /wx/awc/* to it.
// Production uses the Cloudflare Worker in /worker (VITE_WX_API).
const awc = { '/wx/awc': { target: 'https://aviationweather.gov', changeOrigin: true,
  rewrite: (p: string) => p.replace(/^\/wx\/awc/, '/api/data'), headers: { 'User-Agent': 'cielo-mx (personal, non-commercial flight simulator)' } } };

export default defineConfig({
  base: process.env.BASE ?? '/',
  // devMinifyCesium: the dev server otherwise serves the unminified Cesium build, which loads slowly.
  plugins: [cesium({ devMinifyCesium: true })],
  server: { host: true, allowedHosts: ['.trycloudflare.com'], proxy: awc },
  preview: { proxy: awc },
});
