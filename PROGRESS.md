# Progress

## Current phase: 1 done on the Mac. Phase 2 plan awaiting approval.

Deferred by the user (Dec 7, 2026): iPad and HD 530 PC fps and memory measurements. Do them before Phase 7 at the latest.
Testing decision: Mac only in Phases 2-5. One 10-minute iPad check after Phase 4. Full iPad and HD 530 tests before Phase 7 is signed off. Tilt-to-steer stays untested until an iPad check.
Control decision: iPad uses tilt-to-steer. Bluetooth controller later.

### Done
- Scaffold: Vite + TypeScript, CesiumJS 1.148.1, Vitest.
- Airport data: 68 Mexican large and medium airports, 85 runways, built from OurAirports. All 12 required airports present. MMMX 2230 m, MMTO 2580 m match reality.
- Globe: World Terrain + satellite imagery, airport labels, runway surfaces for the selected airport, spawn on runway or on 5 NM final (3 degree glide path), free camera (Cesium default, mouse and touch).
- Presets Low/Medium/High (tile cache, screen-space error, resolution, FXAA) and an FPS + memory readout.
- GitHub Pages deploy workflow. iPad dev link through `npm run tunnel`.
- Smoke tests: geo math and airport data (4 passing).

### Verified on the Mac (user)
- Spawn on runway works in one click and lines up under the user. Imagery streams in after arrival (network-bound, expected).
- Spawn waits for World Terrain, corrects height, shows a "Loading terrain…" status.
- Spawn freezes input and collision detection while terrain loads, then places the camera at the real terrain height. Fixed wrong-place spawns at MMUN and MMOX. Cause: coarse terrain pushed the camera up. Dataset elevations are above sea level, Cesium heights are ellipsoid, so the dataset value is only a first guess.
- Deploy fixed: the Cesium plugin copied files to dist/<base>/cesium. scripts/fix-cesium-path.mjs moves them.
- Dev server serves minified Cesium (was unminified, slow).

### Not verified yet
- iPad and HD 530 PC fps and memory: not measured.

### Next (user steps)
1. Create Cesium ion token, run it on the Mac, then the iPad.
2. Measure fps and memory, record below.

## Decisions
- Custom TypeScript flight model, not JSBSim (size, iPad memory, build complexity). Revisit in Phase 2 only if needed.
- GitHub Pages hosting (public repo). Cloudflare only if a Phase 3 API needs the proxy.
- iPad dev testing through Cloudflare quick tunnel: real HTTPS certificate, no account.
- Runway heading is computed from the two threshold coordinates. The dataset leaves some headings empty.
- Safari has no JS memory API. Memory on the iPad is read with Safari Web Inspector from the Mac.
- Token is read from a build variable or typed once into the page (localStorage).

## Known issues
- Imagery loads progressively after a spawn. Phase 2 will prioritize tiles along the flight path and lower detail at speed.
- Preset values are first guesses. Tune after iPad measurements.

## Measurements
| Device | Preset | FPS | Memory | Date |
|---|---|---|---|---|
| (none yet) | | | | |
