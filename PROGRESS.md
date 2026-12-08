# Progress

## Current phase: 4 built, plus a smoothness and feel pass and a feel and landing pass. Waiting for the user's Mac test, then the 10-minute iPad check.

Testing decision: Mac only in Phases 2-5. One 10-minute iPad check after Phase 4. Full iPad and HD 530 PC tests before Phase 7 is signed off. Tilt-to-steer stays untested until an iPad check.
Control decision: iPad uses tilt-to-steer. Bluetooth controller later.
Sounds: synthesized in code (Web Audio), in Phase 5. FlightGear sounds not used (mixed licenses).

## Planned: Phase 8, visual polish (user decision 2026-12-07: keep these as a separate phase)
- Real instruments: speed and altitude tapes on the HUD canvas instead of the text block.
- Night: runway lights; city lights (already agreed, after the iPad check).
- Animated ocean (terrain water mask) on Medium/High.
- Rebuild clouds at the edges only, if the slowest-frame readout shows a hitch every 1.5 km.
- Cockpit head motion with G and look-around (overlaps Phase 6).
- Open question for the user: a more real cockpit. No phase builds one: the brief asks only for a "HUD or simple 2D instrument panel" and lists study-level cockpits as a non-goal.

## Feel and landing pass (2026-12-07): built, waiting for the user's Mac test
- Orbit and Follow cameras no longer lag a frame: aircraft and traffic now move in `beforeFrame` (`src/globe/globe.ts`), before Cesium's clock tick points those cameras. Measured headless: orbit camera-to-jet distance was 49.46-49.77 m frame to frame, now constant.
- Camera shake used a fixed 1/60 s step, so at the 30 fps cap it ran at half speed. Now uses the real frame time.
- Stall buffet: fast camera shake from 85% of the stall angle of attack, full at the stall (a cue, strength is a taste value).
- Ground effect: less induced drag within about one wingspan of the ground (Wieselsberger relation, matches the FAA handbook figures within 1.5 points; `groundEffect` in `src/flight/model.ts`). Lift increase not modeled. Wing height 0.55 m below the CG (estimated).
- Screen wake lock while flying (Safari 16.4+; in home-screen apps reportedly only since iPadOS 18.4). Untested on the iPad.
- Runway surface, markings and PAPI (`src/globe/runway.ts`), GENERIC: every runway gets ICAO-style markings (threshold stripes by width, designation with L/C/R, centerline, side stripes, aiming point, touchdown zone) at its real displaced threshold, and a 4-light PAPI on the left at 300 m set for 3 degrees, labeled "PAPI 3° (generic)". Real PAPI positions and angles are not in our data. Paint is dimmed like the lit ground at night. PAPI needs World Terrain heights, so it does not show without terrain. Seen in headless screenshots on an offline globe (markings correct); PAPI not yet seen.
- Checks: 61 tests (adds ground effect, runway frame and layout, PAPI colors on, above and below the path).

## Smoothness and feel pass (2026-12-07): built, waiting for the user's Mac test
Done (user asked for it between Phase 4 and Phase 5):
- Frames draw a blend of the last two physics states (physics stays at a fixed 60 Hz), so motion is even when a frame gets 0 or 2 steps.
- Frame cap per preset: Low and Medium 30 fps, High none. Own render loop in `src/globe/globe.ts` (Cesium's targetFrameRate can miss a refresh with timing jitter). The FPS readout now counts drawn frames and shows the slowest frame each second (hitches show there).
- MSAA per preset: Low 1, Medium 2, High 4. Cesium 1.148 defaults to 4 and the app never set it. FXAA dropped from High (double smoothing).
- Chase camera attitude lags the aircraft by 0.3 s (`CHASE_LAG_S` in `src/sim.ts`, a taste value). Cockpit stays rigid.
- Terrain requested with vertex normals: the sun shades slopes (before, lighting was only day and night). The fog material divides out Cesium's slope lighting so fog stays even (`src/weather/effects.ts`). Not yet seen with real terrain (headless check has no Cesium token).
- HUD text updates 10 times a second (horizon every frame). Camera math and `bodyFrame` reuse objects instead of creating new ones every frame (fewer Safari garbage-collection pauses).
- Checks: 54 tests (adds quaternion blend and bodyFrame). Headless Chrome: app starts, spawn on final, 30 fps on Low/Medium with slowest frame 35-37 ms, 60 fps on High, chase camera lags then catches up, cockpit camera at the right spot, no console errors.

Next candidates (not built, decide after the iPad check): water mask (animated ocean) on Medium/High; rebuild clouds at the edges only if the slowest-frame readout shows a hitch every 1.5 km; cockpit head motion with G and look-around (overlaps Phase 6).

## Phase 4 (live traffic): built, waiting on an adsb.lol key and the user's Mac test
Built (all pushed):
- Worker route `/traffic/area` (adsb.lol only, 20 s cache, boxes snapped to 0.5 deg so viewers share answers, stale copy up to 10 min served when the source fails, optional secret `ADSBLOL_KEY`). Deployed.
- `src/traffic/normalize.ts` parsers (adsb.lol and OpenSky), `motion.ts` dead reckoning (extrapolates up to 60 s, fade after 60 s of data age, drop at 90 s), `icons.ts`, `traffic.ts` (polling every 20 s with backoff, billboards and labels, tap to select, details panel, Follow camera, caps 30/60/100 by preset).
- `src/ui/map2d.ts`: Leaflet map with OSM tiles (dark look through a CSS filter), your trail, traffic, followed flight, Center button.
- Clouds drift with the real wind at their altitude (checked: 8 s at 40 kt moved them 165 m).
- 52 tests (parsers on real data, motion, boxes). Headless check with a real saved adsb.lol response (71 aircraft): 60 drawn at Medium, selecting and following work, 61 markers on the map.

Findings that shaped the design (2026-12-07):
- Cloudflare Workers cannot reach OpenSky (login and data both return 522). adsb.fi, adsb.one and airplanes.live return 403 to non-browser clients; not worked around. OpenSky parser kept for a future proxy. OpenSky secrets removed from the Worker; the user's file `credentials_opensky.json` is git-ignored in the project folder.
- adsb.lol allows 500 requests/day per IP without a key. Workers share IP addresses, so the Worker sometimes gets 429 (answered as "source busy" with a stale copy if one exists). Retrying from another address to dodge the quota was considered and rejected. The legitimate fix is a free adsb.lol key (1,000/day, per key): the user requests it at https://www.adsb.lol/mmb, then `npx wrangler secret put ADSBLOL_KEY --config worker/wrangler.toml`.
- OSM tile policy (https://operations.osmfoundation.org/policies/tiles/): attribution must stay visible, no prefetch, no offline use. Phase 7 PWA must NOT cache tile.openstreetmap.org tiles. If OSM blocks us, switch provider.
- Icons are camera-facing billboards turned along the screen direction of motion, not 3D models (user agreed).

Not done / limits: the live Worker path could not be tested end to end because of the quota (tested with real saved data). Traffic on the ground is shown within 12 km only. Pressure altitude is converted to height with the runway offset (estimated). City lights at night: after the iPad check (user said yes). 3D buildings: optional later.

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
