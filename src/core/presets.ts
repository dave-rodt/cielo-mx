// Quality presets. Values are starting points; measure on the iPad and tune (see PROGRESS.md).
// Cesium option docs: https://cesium.com/learn/cesiumjs/ref-doc/Globe.html (tileCacheSize, maximumScreenSpaceError)
export type PresetName = 'low' | 'medium' | 'high';
export interface Preset {
  label: string;
  tileCacheSize: number;      // max terrain/imagery tiles kept in memory
  maxScreenSpaceError: number; // higher = coarser tiles = less memory and GPU work
  resolutionScale: number;    // render scale vs device pixels
  fxaa: boolean;
  cloudRadiusM: number;       // clouds are drawn within this distance of the aircraft
  cloudMax: number;           // hard cap on cloud sprites (iPad memory)
  trafficMax: number;         // most live aircraft drawn at once
}
export const PRESETS: Record<PresetName, Preset> = {
  low:    { label: 'Low',    tileCacheSize: 60,  maxScreenSpaceError: 6,   resolutionScale: 0.7, fxaa: false, cloudRadiusM: 7000, cloudMax: 30, trafficMax: 30 },
  medium: { label: 'Medium', tileCacheSize: 150, maxScreenSpaceError: 3,   resolutionScale: 1,   fxaa: false, cloudRadiusM: 12000, cloudMax: 80, trafficMax: 60 },
  high:   { label: 'High',   tileCacheSize: 400, maxScreenSpaceError: 1.5, resolutionScale: 1,   fxaa: true,  cloudRadiusM: 18000, cloudMax: 150, trafficMax: 100 },
};
export const DEFAULT_PRESET: PresetName = 'medium';
