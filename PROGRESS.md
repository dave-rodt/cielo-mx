# Progress

## Current phase: 3 built (data, wind, fog, clouds, sun, turbulence, modes). Waiting for the user's Mac test and the Cloudflare Worker deploy.

Testing decision: Mac only in Phases 2-5. One 10-minute iPad check after Phase 4. Full iPad and HD 530 PC tests before Phase 7 is signed off. Tilt-to-steer stays untested until an iPad check.
Control decision: iPad uses tilt-to-steer. Bluetooth controller later.
Sounds: synthesized in code (Web Audio), in Phase 5. FlightGear sounds not used (mixed licenses).

## Phase 4 (live traffic): approved, building next
User answers (2026-12-07): OpenSky account OK, plane icons OK (preview in docs/icons-preview.html), Leaflet + OSM OK. User wants the world to feel more alive: ideas offered (traffic, clouds drifting with wind, night city lights, optional 3D buildings on High, sound in Phase 5, 2D map animation). User has not yet chosen which ones.
OpenSky API client created by the user. Credentials file `credentials_opensky.json` sits in the project folder, git-ignored (`credentials*.json` in .gitignore), never committed. Secrets `OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` are set on the Worker `cielo-mx-wx`. Verified: token request 200 (30 min lifetime), `/states/all` call 200 with 39 aircraft in a box over central Mexico, 3,998 credits left of 4,000 (standard account). Suggest the user moves the credentials file out of the repo folder.

## To revisit later
- Fog: user says "okish" (2026-12-07). Revisit look and strength (FOG_GAIN, fog color, sky tint, layer depth), night behavior, clouds inside fog.
- Pressure (METAR altimeter) is not used for altitude or air density.
- Weather proxy (Cloudflare Worker) is live; METAR/TAF/PIREP on the deployed site not yet checked by the user.

## Phase 3 (live weather and turbulence)
Verified 2026-12-07:
- aviationweather.gov sends no CORS headers; its docs say cross-origin is not permitted. Limit 100/min. So a proxy is needed (Cloudflare Worker in /worker, Vite proxy in dev).
- Open-Meteo allows browser calls. Free tier is non-commercial only, CC BY 4.0 attribution shown in the panel.
- Bulk METAR box queries miss some airports (MMTO, MMSD, MMTJ, MMSM). Querying by airport code works, so the app asks for the 4 nearest airports from its own list.
- PIREPs over Mexico are very rare (3 in 12 hours south of 28N), so they rarely affect turbulence.

Built:
- Data: METAR/TAF/PIREP parsers (real fixtures), Open-Meteo client, wind profile (METAR surface + pressure levels, underground levels skipped), nearest-station logic, 10-minute refresh, refresh after moving 40 km or spawning, localStorage cache for offline start.
- Wind and gusts push the aircraft (headwind shortens the takeoff roll, test). Temperature offset from the METAR sets air density.
- Visibility sets fog (v4, tested in a standalone Cesium page with offline imagery, not yet seen in the app by the user). History: Cesium's built-in fog was too weak, then its color was dark navy at low altitude (ground-atmosphere scattering, ignores atmosphere settings) and it removed fully fogged tiles (dark holes). A screen post-process was tried and dropped: Cesium's depth texture has only the globe and 3D tiles, so it fogged the aircraft. Now: a material on the globe (`fogMat` in `src/weather/effects.ts`) blends the ground toward light gray with fog = 1 - exp(-3.912 (d/V)^2), clear nearby, 98% at the visibility. FOG_GAIN = 1 (raise for denser fog). Fog color dims with the sun (dark at night). Sky atmosphere washes out as visibility drops. Cesium's fog stays on with renderable = false only to skip loading tiles beyond 2 x visibility. Fog is a low layer (1,200 m fog, 2,000 m mist, 3,000 m haze, estimated). METAR "10+ SM" counts as 40 km. Clouds beyond 1.5 x visibility are hidden. Aircraft and clouds are not fogged (they are not part of the globe).
- Turbulence estimate: gusts, wind shear between levels, convection (CB in the METAR or CAPE), mountain wave (wind speed x terrain relief within 10 km), pilot reports. Shown in the HUD as "estimated" with its top causes. Felt as aircraft motion (gust noise) and camera shake. Categories: 0.1 / 0.3 / 0.5 EDR.
- Modes: Live, Frozen, Manual (wind, gust, visibility, clouds, turbulence). Time: real or custom local hour.
- Self-checks: 37 tests (parsers on real data, wind, gusts, turbulence sources, flight in turbulence).

Not done or limited (honest):
- Sound and gamepad rumble for turbulence: sound in Phase 5, rumble in Phase 7.
- Mountain wave ignores ridge direction. Shear uses only pressure-level winds (layers 1-3 km thick), so thin shear layers are missed.
- Between stations, clouds and visibility come from the nearest station only (up to 150 km). Open-Meteo cloud cover is not drawn.
- Cloud sprites cost GPU time: not measured on the iPad yet.
- Cloudflare Worker DEPLOYED (2026-12-07): https://cielo-mx-wx.cielo-mx.workers.dev (account of the user; subdomain `cielo-mx`). Checked: CORS only for dave-rodt.github.io, localhost and trycloudflare; other paths 404; unknown parameters 400; 60 s edge cache. GitHub variable VITE_WX_API set; site redeployed with it. Redeploy the Worker with `npm run worker:deploy`. Cloudflare skills plugin installed in Claude Code (`cloudflare@cloudflare`, user scope).
- The headless test uses a dummy Cesium token, so terrain and imagery were not seen with the weather.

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
