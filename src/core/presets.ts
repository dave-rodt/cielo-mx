// Quality presets. Values are starting points; measure on the iPad and tune (see PROGRESS.md).
// Cesium option docs: https://cesium.com/learn/cesiumjs/ref-doc/Globe.html (tileCacheSize, maximumScreenSpaceError),
// https://cesium.com/learn/cesiumjs/ref-doc/Scene.html (msaaSamples, default 4 in Cesium 1.148)
export type PresetName = 'low' | 'medium' | 'high';
export interface Preset {
  label: string;
  tileCacheSize: number;      // max terrain/imagery tiles kept in memory
  maxScreenSpaceError: number; // higher = coarser tiles = less memory and GPU work
  resolutionScale: number;    // most device pixels drawn per CSS pixel, see renderScale (Retina Macs and iPads have 2)
  msaa: number;               // multisample anti-aliasing samples (Cesium's default is 4, costly on integrated GPUs; 1 = off)
  fpsCap: number;             // most frames drawn per second (0 = no cap). A steady 30 looks smoother than a swinging 35-50, and keeps the iPad cooler.
  cloudRadiusM: number;       // clouds are drawn within this distance of the aircraft
  cloudMax: number;           // hard cap on cloud sprites (iPad memory)
  trafficMax: number;         // most live aircraft drawn at once
  water: boolean;             // animated sea surface (Cesium water effect, needs the terrain water mask)
  cityLights: boolean;        // NASA night lights imagery layer on the dark side of the Earth
  shadows: boolean;           // sun shadows (the aircraft on the ground, the cockpit inside): one extra render pass
  glare: boolean;             // sun glare when the sun is in view: one full-screen pass
  tiles: boolean;             // Google Photorealistic 3D Tiles (ion free plan, about 1,000 loads a month): real buildings and ground
  grade: boolean;             // bloom, tone curve and vignette: one full-screen pass
  buildings: boolean;         // Cesium OSM Buildings (3D blocks from OpenStreetMap) where the Google tiles are off
}
export const PRESETS: Record<PresetName, Preset> = {
  low:    { label: 'Low',    tileCacheSize: 60,  maxScreenSpaceError: 6,   resolutionScale: 0.8, msaa: 1, fpsCap: 30, cloudRadiusM: 7000, cloudMax: 30, trafficMax: 30, water: false, cityLights: false, shadows: false, glare: false, grade: false, tiles: false, buildings: false },
  medium: { label: 'Medium', tileCacheSize: 150, maxScreenSpaceError: 2,   resolutionScale: 1.5,   msaa: 4, fpsCap: 30, cloudRadiusM: 12000, cloudMax: 80, trafficMax: 60, water: true, cityLights: true, shadows: false, glare: false, grade: false, tiles: false, buildings: true },
  high:   { label: 'High',   tileCacheSize: 400, maxScreenSpaceError: 1.5, resolutionScale: 2,   msaa: 4, fpsCap: 0,   cloudRadiusM: 18000, cloudMax: 150, trafficMax: 100, water: true, cityLights: true, shadows: true, glare: true, grade: true, tiles: true, buildings: true },
};
// Cesium's resolutionScale for a preset on this screen. By default Cesium draws 1 pixel per CSS pixel and stretches the picture, which
// is a quarter of a Retina screen's pixels (CesiumWidget.js configurePixelRatio). Never more than the screen has.
export const renderScale = (p: Preset, dpr: number) => Math.min(p.resolutionScale, Math.max(1, dpr || 1));
export const DEFAULT_PRESET: PresetName = 'medium';
