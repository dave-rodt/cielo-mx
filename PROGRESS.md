# Progress

## Current phase: 2 built, waiting for the user's Mac test (MMMX to MMTO flight)

Testing decision: Mac only in Phases 2-5. One 10-minute iPad check after Phase 4. Full iPad and HD 530 PC tests before Phase 7 is signed off. Tilt-to-steer stays untested until an iPad check.
Control decision: iPad uses tilt-to-steer. Bluetooth controller later.

## Phase 2 (jet, flight model, HUD, controls)
Built:
- Flight model (src/flight): custom TypeScript, fixed 60 Hz. ISA atmosphere with density altitude. Lift, drag, stall, thrust lapse with density and Mach, gear, flaps, ground contact, brakes, crash rules.
- Stick sets an angle-of-attack target (like a trimmed airplane). Auto-trim and bank assist are on by default (T key toggles).
- Citation CJ3+ config. Verified numbers: wing area, span, weights, thrust, Vmo/Mmo, max cruise, ceiling (Plane & Pilot spec tables, see aircraft.ts). Estimated and labeled in code: stall speeds (derived from wing loading), aero coefficients, thrust curve, control rates, gear geometry, loading.
- Placeholder jet shape built in code. Real models in Phase 5.
- HUD: horizon, IAS, Mach, altitude, vertical speed, AGL, heading, ground speed, AoA, G, throttle, flaps, gear, warnings. Altitude is labeled "est. MSL".
- Controls: keyboard; on-screen throttle slider and stick; tilt-to-steer (UNTESTED, needs an iPad, has Recenter and Flip buttons).
- Cameras: chase, cockpit (no cockpit model yet), orbit.
- Pause, restart (R), free camera.
- Self-checks (17 tests): atmosphere, takeoff roll longer at MMMX than sea level, stall speed, cruise at FL350 and FL450, 3 degree glide, bank assist, flared landing and stop, gear-up and hard-landing crashes.
- Headless Chrome smoke check (not in the repo): sim starts, no console errors, takeoff, gear and camera keys work.

Model numbers (headless): takeoff roll at max weight sea level 598 m (published field length 969 m), MMMX 865 m, MMMX +15C 946 m, MMTO 920 m. Landing config stall about 76-80 kt (estimated).

Not verified by a person yet: how it feels to fly. Everything about feel is tunable in src/flight/aircraft.ts (ctrl block).

Simplifications (known): no fuel burn, no wind or turbulence (Phase 3), flat ground plane under the aircraft, constant sea-level offset from the runway, no autopilot (Phase 5), no V-speeds or checklists.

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
- Placeholder jet shape until Phase 5.
- Controls use rate and angle-of-attack targets, not full moment-based 6-DOF, because the inertias and derivatives are not published. Honest simplification, gives stable believable flight.
- Gear cannot retract on the ground (weight-on-wheels rule).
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
