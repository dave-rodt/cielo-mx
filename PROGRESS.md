# Progress

## Current phase: polish. Phase A (game screens, bcfaa39), Phase B (graphics, 012ef9b) and Phase C (A320neo 3D model, c4cd2af) Phase D (clouds, 564d1e3) and Phase E (aircraft lights, tyre smoke, d021393) Phase F (runway look, 3cc0045), Phase G (sun glare, 8d1967b) and Phase H (rain and snow) built 2026-12-08. Next: then Cesium OSM Buildings (needs the user's token in `.env` for testing). P-51D, C172 extras and the city lights fix deployed (commit a5b228b).

User decisions 2026-12-08: MSFS-like look (dark glass menus); commit and push at the end of each phase once the checks pass. Visual plan approved the same day: A320 from FlightGear (or a model rebuilt from its files), better clouds, aircraft lights, natural runways, lighting finish, rain and snow; OSM Buildings once the token is in `.env`.

### Phase A: game screens (2026-12-08, built)
- Home screen over a slow camera circle around the Valley of Mexico: Free Flight, Fly Alongside, Logbook, Settings. Airport labels hide behind it.
- Free Flight setup: aircraft card (opens the hangar), airport search (ignores accents: "cancun" finds Cancún), runway, start (runway or 5 NM final), time of day (Now, Morning 08:30, Noon 12:30, Golden hour = 30 min before sunset (sun about 6 degrees up), Night = 2.5 h after sunset; sunset from the usual declination formula, about 15 min accuracy), weather (Live, or made-up presets Clear, Scattered, Low overcast, Windy, applied as Manual weather), live traffic on or off. The camera flies to the chosen airport.
- Hangar: one card per aircraft with a picture and three figures from the cited sources. C172 and P-51D pictures are renders of the real 3D models in the sim (headless, 3x size, scaled down). The A320 picture is a render of its FlightGear model too.
- Loading screen with the aircraft picture, the flight, progress from Cesium's tile queue (waits until the ground has loaded, at most 15 s), a tip, then a fade into the flight. The flight stays paused until then.
- Pause menu (Esc or the ☰ button): Resume, Restart flight, Change flight, Options (the old panel as a sheet, all tabs), Main menu. Escape now opens this menu (it used to leave the aircraft for a free camera). While a game screen is up, flight keys do nothing.
- The old panel, its form fields and the in-flight button bar use the same dark style. H still opens the old panel in flight.
- The C172's wing undersides also carried the real registration 4X-CHV; both now read XB-CMX.
- HUD: AOA shows -- below 20 kt (parked it showed random values like -166°).
- Checked headless on Mac (1440x900) and iPad (1180x820, touch) sizes: every screen, Escape and back buttons, R does not spawn behind the home screen, search, runway chips, hangar pick, conditions applied, loading to flight, pause, options, main menu, settings; the production build serves the pictures under /cielo-mx/. Not seen with real terrain (needs the token).

### Phase B: graphics (2026-12-08, built)
- Sun shadows on High only (Cesium shadow map, 600 m reach, soft edges, shade keeps half the light so cockpit gauges stay readable). The aircraft shades itself and its cockpit, and throws its shadow on the ground. Limit: our drawn runways and markings are Cesium ground primitives, which cannot receive sun shadows, so the shadow shows on grass and terrain but not on the runway paint. Google 3D Tiles (next) would carry it, since their real runways are geometry that receives shadows. The A320 placeholder shapes now cast shadows too.
- Haze color: gray in fog and mist, pale sky blue in clear air (3 km to 30 km visibility, log scale), warmer toward sunset, and it stays bright while the sun is above +4 degrees (it used to dim from +10 degrees, which left a gray band under the orange sky at golden hour). Taste values, matched by eye.
- HUD: VIS readout (amber under 5 km; "10+ km" when the report says 10 km or more, or no report).
- Model lighting: Cesium 1.148 already lights glTF models with a sky reflection map by default (DynamicEnvironmentMapManager), so nothing was added.
- Cost: not measurable headless (the frame rate sits at the 60 Hz display limit with shadows on or off). Check the High preset on the PC.

### Phase C: A320neo 3D model (2026-12-08, built)
- Exterior and full cockpit from FlightGear's A320-family (GPL-2.0), the A320neo with CFM LEAP engines, converted with `scripts/fg2gltf.py` (`scripts/fg/a320neo.json`). 550k triangles, 5.8 MB (the cockpit is most of it). Replaces the placeholder of boxes and cylinders.
- Repainted by `scripts/a320-livery.py` in the made-up Cielo MX livery (the upstream paint is green factory primer with the real registration N680AW): white fuselage, gray wings and belly, dark blue fin with a sun ring, "CIELO MX" titles, registration XA-CMX. The engine maker's badges are painted out. No real airline livery is used.
- Moving parts: ailerons, elevators, rudder, flaps and slats at FlightGear's angles per setting (from its `Systems/a320-fcs.xml`), gear and gear doors. Directions checked on the model.
- Gear, eye, belly and wingtip points re-measured on the model; the physics wheels now sit under the model's wheels. The pilot eye is FlightGear's captain view. Cockpit screens stay blank. The outer windshield hides from inside; the head-up display glass is left out.
- The hangar card is now a render of this model (the drawing and its script are removed).
- Fly Alongside still draws the followed flight as the simple placeholder: its real type is often not an A320.

### Phase H: rain and snow (2026-12-08, built)
- Live weather: precipitation comes from the METAR's present-weather groups (intensity -, none, +; drizzle, rain, snow and the other codes), the first group in the report. "VC" (nearby), "RE" (recent) and remarks are ignored. Tested in tests/weather.test.ts.
- Manual weather has a Precipitation choice (drizzle, light/moderate/heavy rain and snow), and the setup screen has a made-up "Rain" sky (overcast 1,500 ft, 5 km, rain).
- The effect is one screen pass on every preset: drops in three layers, falling at about 7 m/s (rain) or 1.5 m/s (snow, both ESTIMATED), carried by the wind, minus the aircraft's motion. At speed they stream out from the point you fly toward. Rain streaks are darker than a bright sky, lighter than dark ground. Only below the lowest cloud base.
- In the cockpit, drops show only through the window: between the glareshield and the roof, angles per aircraft ESTIMATED from the cockpit views (A320 -12 to 18 degrees, C172 -8 to 16, P-51D -8 up).
- Not done: drops on the windscreen (needs a mask of the glass), rain sound.

### Test steps for Phase H (Mac and iPad)
1. Free Flight, weather "Rain", on the runway, chase view: slanted streaks drifting with the wind.
2. Take off: as speed builds the streaks stream from ahead. Climb above 1,500 ft into the cloud: the rain stops.
3. Cockpit view: rain through the windshield, none over the instrument panel. Look around (drag or arrow keys): still only in the windows.
4. Pause menu > Weather > Manual > Precipitation "Snow": slow drifting flakes.
5. Live weather at an airport reporting rain (check its METAR in the weather panel): rain shows.

### Phase G: lighting finish (2026-12-08, built)
- Sun glare on High: a glow around the sun and three faint lens ghosts when the sun is in view. It turns off when the pixels at the sun are dimmer than the sun disc (terrain, the aircraft or a cloud in front), and fades in as the sun clears the horizon. Cesium's own lens flare works only from space (Cesium issue #5932), so this is a small stage of ours. One full-screen pass, High only.
- Tried and left off: Cesium's HDR mode (washed the low-sun sky white and hid the sun disc; no visible gain at noon) and its bloom (no visible gain on the lights, which already draw their own glow).

### Test steps for Phase G (Mac, High)
1. Golden hour, fly toward the sun: a soft glow around it and faint colored circles across the screen. Turn away: gone.
2. Put the sun behind a cloud or a hill: the glare goes away.
3. Medium or Low (Medium is the default): no glare.

### Phase F: runway look (2026-12-08, built)
- Each runway is one textured quad drawn on a canvas: asphalt, or concrete with slab joints (OurAirports surface "CON"), tone blotches and grain, rubber streaks from 100 to 900 m past each threshold, slightly worn paint. The surface is 10% see-through, so the satellite photo of the real runway shows faintly. All looks are taste values; markings are the same generic ICAO-style set as before.
- The texture is mipmapped so far markings do not shimmer. This uses Cesium's internal Texture class (exported but not documented); without it the plain canvas is used.
- Cost: one 4096x256 (or smaller) texture per runway of the selected airport, about 5 MB each with mipmaps.

### Test steps for Phase F (Mac)
1. Free Flight, Mexico City, on the runway, cockpit view: darker rubber streaks around the centerline ahead, the paint slightly speckled, no shimmer far down the runway.
2. 5 NM final: the runway reads as a gray strip with markings as you get closer; the PAPI and edge lights sit at its sides.
3. An airport with a concrete runway (OurAirports lists 7): lighter gray with slab joints.
4. Night: the runway is dim, not glowing.

### Phase E: aircraft lights and tyre smoke (2026-12-08, built)
- Lights on all three 3D models, at the positions in their FlightGear model files: red and green wingtip and white tail navigation lights, white strobes (A320, C172), red beacons (A320 top and bottom, C172 fin), landing lights (A320 wing roots and nose gear, C172 left wing, P-51D left wheel well).
- Beacons and strobes flash 55 times a minute (the rule is 40 to 100, FAA AC 43-217). Strobe double flash timing is ESTIMATED.
- When they are on (taste, close to common practice): nav lights and beacons always; strobes in the air and on the runway above 15 m/s; landing lights with the gear down below 2,500 ft above ground, or on the ground above 15 m/s. The cockpit view hides beacons and landing lights.
- Glows are larger at night. They are sprites: they do not light the ground.
- Tyre smoke: at touchdown, puffs at the main wheels that grow and fade in 1.6 s. Size ESTIMATED, about 3 m (C172) to 6 m (A320); thicker at higher ground speed.

### Test steps for Phase E (Mac)
1. Free Flight, Night, A320, start on final, chase view: green and red wingtips, white tail, red beacon flashing, white strobes double-flashing, landing lights on.
2. Land: a puff of smoke at each main wheel. Taxi slowly: strobes and landing lights go off.
3. Cockpit view: no beacon or landing-light glow in the windows.
4. iPad: same, and the frame rate does not drop.

### Phase D: clouds (2026-12-08, built)
- Bug fixed: in Manual weather (and so in every setup preset) cloud bases were measured from sea level instead of the ground, so at Mexico City (2,230 m) the clouds sat underground and never showed. Manual bases are now above the nearest airport's elevation, as a METAR's are above its station.
- Bug fixed: the wind lookup ran off the end of its table for a NaN altitude and stopped the renderer ("Cannot read properties of undefined (reading 'hMsl')"). Seen only from a test script, fixed in the shared function, with a test.
- Cumulus (FEW, SCT): each cloud is 9-13 soft sprites piled in a dome on a flat base, replacing Cesium's procedural clouds (speckled up close). Bases take the sky's cool light, tops the sun's (warm at golden hour), dark at night. Far clouds fade into the haze.
- BKN, OVC and VV layers are decks: a noise-textured sheet, gray from below, white from above, with gaps for BKN. Inside a deck (600 m thick, ESTIMATED) a white-out hides everything farther than 60 m; the cockpit and a chase-view aircraft stay visible.
- Colors are taste values. Sprite counts: about 165 (Low), 440 (Medium), 825 (High).

### Test steps for Phase D (Mac)
1. Free Flight, Noon, Scattered: cumulus with flat gray-blue bases and white tops. Golden hour: peach tops. Night: dark.
2. Low overcast, start on final: a gray ceiling. Climb through it: white-out, then a white deck below you.
3. Windy (broken): blue gaps in the deck.

### Test steps for Phase C (Mac)
1. Free Flight, hangar: the A320 card shows the white Cielo MX jet. Fly it at noon.
2. Chase view: the jet sits on its wheels. Roll, pitch and yaw: ailerons, elevators and rudder move. Flaps (F/V keys) move flaps and slats. G: the gear folds up after takeoff.
3. Cockpit view (C): the A320 flight deck, clear windshield. Check the frame rate here; if it stutters on the iPad, tell me.

### Test steps for Phase A (Mac, then iPad)
1. Open the site: the home screen shows over Mexico (with real terrain: the valley and the volcanoes turning slowly).
2. Free Flight: type "cancun" in the search, pick MMUN, pick a runway, Golden hour, Scattered. The camera flies to Cancún. Change: the hangar shows three planes; pick the P-51D.
3. FLY: the loading screen shows the P-51D and Cancún, then fades into the flight on the runway.
4. Esc (iPad: ☰ top left): pause menu. Options shows the panel; Done closes it. Main menu returns home.
5. Home, Settings: the settings sheet; Done closes it. Home, Logbook: your flights.
6. Home, Fly Alongside: type a flight number; once found, the menus close and you fly next to it.
7. Phase B: Settings, Quality High. Fly low over grass at noon: the plane's shadow follows on the ground. Cockpit: the roof shades the panel. Golden hour, Clear: distant haze warm, not gray. The HUD shows VIS.


Testing decision: Mac only in Phases 2-5. One 10-minute iPad check after Phase 4. Full iPad and HD 530 PC tests before Phase 7 is signed off. Tilt-to-steer and look-by-moving stay untested until an iPad check.
Control decision: iPad uses tilt-to-steer. Bluetooth controller through the Gamepad API.
Sounds: synthesized in code (Web Audio). FlightGear sounds not used (mixed licenses).

### Needs the user
1. Done 2026-12-08: Worker deployed with `/traffic/callsign/{CALLSIGN}` (checked live: AMX563 answers 200). Without a key adsb.lol already answered 429 once (500 requests a day per IP; the Worker shares one Cloudflare IP pool).
2. Done 2026-12-08: adsb.lol key set as the Worker secret ADSBLOL_KEY (portal: https://www.adsb.lol/portal; header x-api-key; source https://www.adsb.lol/docs/open-data/api/). Checked after: both traffic routes answer 200.
3. Done 2026-12-08: A320neo model from FlightGear (no download needed).
4. Done 2026-12-08: committed and pushed (7c19665); the site redeployed and serves the C172 model.
5. City lights: in Cesium ion, Asset Depot, add "Earth at Night" (asset 3812) to My Assets, if it is not there already. Without it the layer fails quietly and the night stays dark.

### Fly Alongside position fix (2026-12-08, built, deployed)
- Bug: report ages count from when adsb.lol built its answer, but the Worker (20 s, fallback up to 10 min) and the browser cache answers, and the app never added that time. Live test: the real flight was drawn up to about 30 s behind (7 km at cruise), jumped 2-3.5 km ahead at each report, and the follower ended 14 km behind. Fixed in one shared helper (`ageReply` in `src/traffic/normalize.ts`) used by both traffic routes; the browser no longer keeps its own copy (`cache: 'no-store'`); server time keeps its milliseconds. A device clock that is clearly wrong is detected and shown in the traffic status.
- Bug: after 60 s without a report the followed flight froze in mid-air and the follower flew past it. The followed flight now keeps its last track and speed for up to 10 minutes (labeled estimated; other traffic still stops at 60 s).
- The follower now starts beside the flight's predicted position, not where its icon was still easing from.
- Live headless test (CJT920 at cruise): corrections at new reports 49 m and 4 m (were 1.9 and 3.5 km); started 1 m from the slot. That flight was faster than the A320neo can fly at its altitude, so the follower slowly fell back (about 3 m/s), as the panel says.
- Worker side (optional redeploy): the shared parser now keeps server time to the millisecond; until the Worker is redeployed it is rounded to the second (up to 224 m ahead at cruise).

### Look and HUD round 1 (2026-12-08, built, deployed)
After comparing with MSFS 2024 screenshots (user decisions 2026-12-08: MSFS-style HUD yes; Google Photorealistic 3D Tiles on High yes, next round; search for cockpit models).
- HUD: instrument display bottom-left, small labeled readouts bottom-right, warnings top center. In the cockpit view the readouts move to the top. On touch screens both sit at the top, clear of the throttle, stick and buttons. The menu folds to its title while flying (H key or tap the title to open it); on a Mac the button bar hides with it.
- Labels: while flying, airports are labeled only within 150 km (large) or 60 km (others); from the globe view they still show from far away. From the cockpit, airport and traffic labels are depth tested, so the cockpit (and terrain) hides them; runway names are hidden.
- Cockpit: panel texture twice as sharp on Retina (up to 2,048 px wide), view 7° down with the panel top 0.2 m under the eye, thinner posts, no upright windscreen bars on the fighters.
- Propeller disc: smooth circle (64 sides, fainter).
- Checked headless at 1280 x 720 (Mac) and 1180 x 820 with touch (iPad): no overlaps except the touch buttons over the lower cockpit panel. Labels behind the cockpit not checked headless (needs terrain and traffic).

### Aircraft lineup change (user decision 2026-12-08; C172 deployed, P-51D built 2026-12-08, not committed)
- Lineup: Cessna 172P (replaces the CJ3, now the default), A320neo, P-51D. The CJ3 and P-47D are removed. Cockpits and exteriors for the 172 and P-51D come from FlightGear (GPL-2.0). The A320neo exterior will come from Sketchfab (CC BY, user download).
- `scripts/fg2gltf.py` (runs in Blender 5.3) converts a FlightGear model (XML + AC3D) to glTF. Config per aircraft in `scripts/fg/`. It places sub-models by their offsets, honors `<texture-path>`, tints self-lit parts by their texture, and leaves out lights, glass, hotspots and the radio digit strips. FlightGear rotate and translate animations on supported properties become nodes `anim0`, `anim1`... with their steps in glTF extras.
- C172P model: c172p-team/c172p at commit 66ae50bd, 128k triangles, 2.5 MB after `gltf-transform optimize` (meshopt + WebP, `--join-named false` keeps the moving parts). Source files ship in `third_party/flightgear/c172p/` (GPL); rebuilding from them gives the same model. The registration 4X-CHV (may be a real aircraft) is now the made-up XB-CMX, and the maker's logo is painted off the tail.
- Moving parts, driven each frame (`src/globe/aircraftModel.ts`): airspeed, attitude, altimeter, vertical speed, heading card and bug, turn coordinator and ball, tachometer, ailerons, elevator, rudder, flaps. Checked headless: needles read the same as the flight model in a climb, descent and right bank; surfaces move the right way. The tachometer uses the same ESTIMATED rpm as the engine sound (700 idle to 2,700 full power).
- In the C172 cockpit the HUD instrument display is off (the real gauges show it), and the propeller blur is hidden (it darkened the whole view).
- C172 flight model from the POH and TCDS (cited in `src/flight/aircraft.ts`): top speed 121 kt (POH 123), climb 755 ft/min (POH 700), takeoff roll 322 m (POH 271 m). Fixed gear.
- C172 extras (2026-12-08): yoke, pedals, throttle, clock and engine gauges move. The panel's registration placard now reads XB-CMX. Engine temperatures, oil, fuel, vacuum and amps show fixed ESTIMATED mid-range values (those systems are not simulated). Radios stay blank. The player cannot recolor the 3D models (proposal pending).
- P-51D model: zaretto/p51d at commit bf94556c (2018), 242k triangles, 2.9 MB. Plain bare-metal livery, no markings. Source files in `third_party/flightgear/p51d/` (GPL); rebuilding from them gives the same model. Its model frame is the JSBSim frame, so the center of gravity, wheels, wing tips and pilot view come straight from `p51d-jsbsim.xml` and `Sim/views.xml` (the model's wheels sit within 6 cm of the JSBSim contact points). Three-point attitude is now 13.7° (was an estimated 11°).
- P-51D moving parts: airspeed (mph), altimeter, attitude (roll), turn and bank, vertical speed, directional gyro, remote and magnetic compass, tachometer, manifold pressure (ESTIMATED, 12 to 61 inHg with power), G meter, clock, engine gauges (fixed ESTIMATED values), stick, pedals, throttle, flaps, ailerons, elevator, rudder, gear and gear doors. The gear takes 7 s (ESTIMATED) to move on the model; the flight model still switches at once. FlightGear's P-51 drives the rudder with JSBSim's sign (+1 = trailing edge left), handled by its own property.
- Checked headless: rests on its wheels at 13.7° (not crashed); cockpit view from the pilot's eye; gear retracts; flaps lower; surface signs checked from the animation data (left aileron down on a right roll, elevator up on a pull, rudder right on a right pedal).
- The converter now also reads Windows-style texture paths and AC3D files that promise more objects than they hold (as FlightGear does).

### Planned next: Google Photorealistic 3D Tiles on High (user said yes 2026-12-08)
- CesiumJS 1.148 has `createGooglePhotorealistic3DTileset()`; with no Google key it loads through Cesium ion (our token). Its default cache is 1.5 GB plus 1 GB overflow: must be set far lower.
- Cesium's free plan: about 1,000 tileset starts a month for all visitors together, non-commercial use only (Cesium pricing page and forum; re-check before building).
- Work it brings: the tiles replace the globe surface, so ground height for the physics, runway markings and lights, and the fog material (it is on the globe) need another source or a rework.

### Code-built cockpit (2026-12-08, built, deployed)
- The cockpit camera now shows a cockpit made in code (`src/globe/cockpit.ts`): glare shield, panel, side walls, window posts and roof (jets) or canopy rails and windscreen frame (fighters). Sizes are placed around each aircraft's eye point: estimated, not from drawings.
- Live instruments on the panel, redrawn 10 times a second. CJ3 and A320: a display in front of each seat (same picture as the HUD instruments) and a center box with thrust, N1, flaps, gear and autopilot. P-47 and P-51: six round gauges (airspeed in mph, attitude, altimeter, power, heading, climb).
- Fighters keep their real nose and wings in view; the fuselage slice around the seat is hidden from the cockpit so the panel shows inside it. The propeller disc is hidden from the cockpit.
- Cockpit view: 80° wide (was 60°), near clip 5 cm. The HUD instrument display hides in the cockpit since the panel shows the same.
- Checked headless (CJ3, A320, P-51 at 1280 x 720): the panel and view ahead both show. The touch button bar covers the bottom edge of the panel.
- Not measured: the cost of the 10 Hz panel upload on the iPad.

### Gaps closed and Phase 8 (2026-12-08, built, deployed)
- iPad autopilot: purple HDG -5/+5, ALT -500/+500, SPD -5/+5 buttons appear in the touch bar while the autopilot is on. Checked headless (buttons show, HDG +5 moves the target 5°).
- Offline and no-terrain start. Two old bugs found: when World Terrain fails (offline, bad token) Cesium leaves no terrain provider and draws no globe; and a failed imagery layer never becomes ready, which also stops the globe drawing. Now: a failed terrain falls back to the smooth globe, failed imagery layers are removed (dull green-brown base color), and a spawn uses ground height 0 with the airport elevation as the sea-level offset (altitude and air density stay right). Spawn takes 0.03 s instead of about 60 s. Checked headless with the built site and its service worker: opened with the network off, spawned at MMUN, took off, no errors, no false hard landing.
- QNH: the METAR altimeter setting (else Open-Meteo sea-level pressure, else 1013.25) scales air pressure and density. Shown in the HUD. Values outside 850-1100 hPa are ignored.
- README: an "iPad, no setup" section first; the developer setup was run on a clean copy of the working tree (npm ci, 97 tests, build, dev server, token prompt): all worked. Not yet tried by a non-expert.
- Instruments (Phase 8): speed tape (IAS, red band below the estimated 1 g stall speed for the current flaps and above Vmo), horizon, altitude tape (est. MSL) with vertical speed, heading strip (true). Magenta marks are autopilot targets. Drawn sharp on Retina. Smaller on screens under 1260 px wide so it clears the side panels on an iPad in landscape (checked at 1180 x 820).
- Runway lights (Phase 8, generic): edge lights at most 60 m apart, threshold/end bars green toward the approach and red toward the runway, on from about sunset (sun under 3°) or visibility under 5 km. The PAPI is always on. Checked headless at night: 346 lights on at MMMX, colors right from both sides.
- City lights (Phase 8): NASA Black Marble, Medium and High only. The user added the asset on 2026-12-08, and the lights then covered Mexico City in white in daylight: Cesium ignores a layer's dayAlpha/nightAlpha when terrain has vertex normals. Fixed (not yet deployed): the layer's alpha now follows the sun at the aircraft (full below -4 degrees, off above +2). Night look not yet checked by the user.
- Animated ocean (Phase 8): terrain water mask requested, waves on Medium and High. Not seen yet (needs real terrain).
- Cockpit head motion (Phase 8): the eye sinks a little under G and leans against sideways force. The G readout now shows 1.0 on the ground (it showed 0.0).
- Clouds at the edges only (Phase 8): not built. Measured headless on Medium and High, 60 s at 250 kt through broken clouds (5 rebuilds): no slow frame at any rebuild (worst 16.8 ms). Re-check on the iPad.
- Checks: 97 tests (adds tape marks, runway lights and bar colors, QNH against the NWS formula, QNH source order).
- Memory cost of the city lights layer and water mask on the iPad: not measured.

### Test steps for this round (Mac)
1. `npm run dev`, Fly tab, spawn on 5 NM final at MMMX. Read the new instruments. Z for the autopilot: magenta marks appear on the tapes.
2. Time of day: Custom, 22:00. Spawn on runway: edge lights, green bar behind you, red bar at the far end. Settings, Quality Medium: city lights around Mexico City (after adding "Earth at Night" in ion).
3. Spawn at MMUN on Medium in daylight and fly over the sea: the water should move.
4. Cockpit camera (C), pull hard: the view dips a little.
5. Offline: `npm run build && npm run preview`, open it once, then turn Wi-Fi off and reload. It opens, the status says "No terrain (offline?)", and you can fly.
6. HUD: after spawning, the menu folds to "Cielo MX ▸ menu (H)"; H opens and closes it. Instruments bottom-left, readouts bottom-right; far airports no longer labeled on the horizon.
7. Cockpit: spawn the A320 and P-51, press C until CAM COCKPIT. A320: two displays and a center box. P-51: six gauges, the nose ahead. Drag to look around.
8. P-51D: spawn on the runway: tail down, on its wheels. Cockpit: canopy frame, gunsight, panel below (drag down to see it). In the air press G: the gear folds over about 7 s. Stick and pedals move with the controls.
9. Cessna 172 (the default now): spawn on the runway, chase view, then look from the side (C to tower): registration XB-CMX. Press C to the cockpit: a real 172 panel, no HUD instrument display. Take off: the airspeed, altimeter and climb needles move, the tachometer rises with throttle. Bank: the attitude ball tilts and the turn coordinator's airplane banks. Back to chase: ailerons, elevator and rudder move with the controls; flaps move with F.
iPad: touch the AP button in the air, the purple buttons appear above the others; check the HUD does not cover the map. In the cockpit, check the panel stays smooth.

### Phase 5: aircraft, sounds, autopilot (built)
- Four aircraft (`src/flight/aircraft.ts`), each with sourced numbers in comments and estimates marked: Citation CJ3+, Airbus A320neo (Airbus AC document, EASA TCDS A.064, EASA engine TCDS), Republic P-47D (NACA test report, Green and Swanborough, historyofwar), North American P-51D (Wright Field and NAA test reports). Escuadrón 201 link to the P-47D confirmed (Smithsonian).
- Propeller thrust model (`propThrust` in `src/flight/model.ts`): efficiency x power / speed, capped by static thrust from momentum theory; power held to the supercharger's critical altitude. No torque or P-factor.
- Tail-draggers: rest pitch on the tail wheel, tail settles at low speed, prop strike instead of nose-gear-first.
- Checks against published numbers (tests/aircraft.test.ts): A320 cruises at FL370 M0.78 and flies level at 39,100 ft, FULL stall 107 kt at 67,400 kg (131.5 kt / 1.23), sea-level takeoff under 2,100 m and longer at MMMX. P-47D top speed at 30,000 ft and climb within 10% and 20% of 426 mph and 3,120 fpm. P-51D top speed at 26,000 ft within 10% of 442 mph, climb within 20% of 3,410 fpm, landing stall about 95 mph.
- Placeholder outline per aircraft (length, span, sweep, engine layout, tail) in your chosen color. Real glTF models wait for downloads (see above).
- Sounds (`src/audio/sound.ts`): jet roar and whine or piston firing pulses (frequency from rpm and cylinder count), wind by airspeed, runway rumble, touchdown thump, gear and flap sounds, stall horn, turbulence rumble, autopilot disconnect chime. M = mute. Volume in Settings.
- Autopilot on the two jets (`src/flight/autopilot.ts`): heading, altitude and speed hold. Z on/off, [ ] heading -/+5°, - = altitude -/+500 ft, 9 0 speed -/+5 kt. Moving the stick disconnects it (chime); moving the throttle cancels the speed hold. Tests: holds within 50 ft, 2° and 5 kt after climbs, turns and speed changes.
- Cameras: chase, cockpit (drag to look around), orbit, tower (from the nearest airport, zooms with distance).
- Landing rating at every touchdown (`src/flight/landing.ts`): sink rate grade, runway found from the touchdown point, distance past the threshold, centerline offset, score out of 100. Grades are taste values.

### Phase 6: Fly Alongside (built, tested headless with a fake flight and the local Worker with a real one)
- Share link `?flight=VOI1234&seat=23A`; also accepts IATA numbers (Y4 1234). Airline code table in `src/alongside/link.ts` (Volaris, Aeroméxico and Connect, Viva, Mexicana, TAR). AM numbers try AMX and SLI (Connect flies AM numbers with the SLI callsign).
- Lookup: Worker `/traffic/callsign/{CALLSIGN}` (adsb.lol /v2/callsign, empty when not airborne). Not airborne: shows status and checks every 60 s, starts by itself.
- Then follows the flight with the existing `/traffic/area` polling (box around it). Drawn as the A320neo placeholder (whatever its real type), attitude from its track and vertical rate, faded when data is older than 30 s, data age shown.
- Scheduled route from adsb.lol's route files (vrs-standing-data.adsb.lol, CORS open), labeled "scheduled".
- Follower starts 100 m off the right wing at the same height and speed. Formation hold: the autopilot chases a slot (right, left, behind, above). Headless: holds within about 20 m at cruise with realistic data. If the real flight is faster than the chosen aircraft can fly, the panel says so. The CJ3 (Mmo 0.737) cannot keep up with an airliner at cruise; the A320neo can.
- Window seat camera from the seat (row to fuselage station, A/F window side, estimated), window frame overlay. Look around by dragging, or by moving the iPad (DeviceOrientation, permission prompt, UNTESTED on a real iPad).
- Turbulence from the real flight's vertical-rate spread (estimated), added to the weather estimate.
- Arrival summary (route, minutes, max altitude, worst turbulence, time in position) and a logbook entry.

### Phase 7: polish (built except the iPad items)
- Menu tabs: Fly, Alongside, Settings, Logbook. Settings: pilot name, aircraft color, quality, volume, assists, automatic resolution, key bindings, controller axes (Detect and invert). Choices are kept in this browser.
- Gamepad API: standard pads (left stick, right stick X rudder, right stick Y throttle, left trigger brakes, A/B flaps, X gear, Y camera, back autopilot, start pause) and joysticks (assign axes). Rumble on turbulence, touchdown and crash (Chrome and Edge only).
- PWA: manifest, icons, service worker (`public/sw.js`) caching only the app's own files. Not cached: OpenStreetMap tiles (policy), Cesium ion terrain and imagery, live APIs. Offline: the app opens with cached weather; terrain and imagery need the network.
- Logbook: landings (with personal best per aircraft), crashes, alongside trips.
- Free flight destination: bearing, distance and time in the HUD; "Near <city>" while flying.
- Not done: README rewrite for a non-expert install (updated, not tested by a non-expert), 2-hour iPad stability test.

### Efficiency (this round)
- Dynamic resolution (`dynRes` in `src/globe/globe.ts`, on by default, Settings toggle): frames late for 2 s lower the render scale by 0.1 (down to half the preset's), 10 s on time steps back up; a step up that fails waits 60 s.
- Fixed: every aircraft was drawn with the last matrix `bodyFrame` produced (shared object kept by reference). Own aircraft used the chase camera's lagging attitude (the chase lag never showed on screen); in Fly Alongside the follower was drawn inside the leader. `AircraftView.update` now copies the matrix.
- Fixed: traffic was drawn about one easing time behind its data (230 m for an airliner). Now only the correction after each report fades.
- Fixed: after an in-air start over unloaded terrain the ground height could read tens of km low and took an hour to recover. It now catches up fast when far above the ground.
- Alongside status text 4 times a second instead of every frame.
- Headless (Mac, Medium): 30 fps, slowest frame 35-38 ms, in all four aircraft and in Fly Alongside.

### Test steps (Mac)
1. `npm run dev`, open http://localhost:5173.
2. Fly tab: pick each aircraft, "Spawn on runway" at MMMX and at MMUN; compare takeoff runs (P-51 short, A320 long, longer at MMMX). Listen to the engines (click once first: browsers start sound after a click).
3. In a jet in the air: Z (autopilot), then [ ] - = 9 0. Move the arrows: it disconnects with a chime.
4. Land: read the rating in the HUD, then the Logbook tab.
5. C cycles chase, cockpit (drag to look), orbit, tower.
6. Alongside tab: tap an aircraft on the map or globe, then "Fly alongside" in its panel (works now in dev through the deployed Worker's area route). Typing a flight number needs the Worker deploy (step 1 of "Needs the user").
7. Settings: change a key, plug in a controller and press a button, Detect its axes.
iPad (after the Worker deploy and a push): open a share link like `https://dave-rodt.github.io/cielo-mx/?flight=VOI1234&seat=23A` for a flight that is in the air, try the window seat and "Look by moving the iPad", Add to Home Screen.

## Planned: Phase 8, visual polish (user decision 2026-12-07: keep these as a separate phase). Mostly built 2026-12-08, see above.
- Real instruments: speed and altitude tapes on the HUD canvas instead of the text block.
- Night: runway lights; city lights (already agreed, after the iPad check).
- Animated ocean (terrain water mask) on Medium/High.
- Rebuild clouds at the edges only, if the slowest-frame readout shows a hitch every 1.5 km.
- Cockpit head motion with G and look-around (overlaps Phase 6).
- 3D cockpit: user asked to try one; it waits on a usable model download (see "Needs the user"). Fallback is a 2D panel.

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
| Mac M5, 1440x900 at 2x (headless Chrome, real GPU) | Low / Medium / High | 60 / 60 / 56 (slowest 5%: 56 / 56 / 42) | 181 / 175 / 513 MB JS heap | 2026-12-23 |

## Phase C: look pass (High only)
- `GRADE` post stage in `src/globe/globe.ts` (preset field `grade`): bloom on bright pixels, mild tone curve, saturation 1.08, vignette. One full-screen pass.
- Checked headless (swiftshader): Medium and High load with no console errors; High shows the bloom and vignette.
- Not measured: cost on the HD 530 PC and the iPad. Test steps: set Quality to High, fly at day, sunset and night, look for washed-out sky, too much glow around lights, or a frame rate drop. If too heavy, set `grade: false` in `src/core/presets.ts`.
- Not changed: water and horizon haze (already in), night lights beyond the existing layer.

## Phase D: Google Photorealistic 3D Tiles (High only)
- `src/globe/tiles.ts`: loads the tileset on High, hides the globe while the tiles are on (they z-fight), brings the globe back on any tile error. Fog and daylight reach the tiles through a custom shader (`setTileLook`, called from `effects.ts tint`).
- Physics ground is the tile surface (buildings and trees count as ground): `groundAt()` uses `scene.sampleHeight` (hides every other primitive for the call, at most every 100 ms). Used by `sim.ts` step and by `groundHeight()` at spawn, which waits for `tilesLoaded` (before this wait the aircraft fell 9 m and crashed).
- Tile height differs from World Terrain by 25 to 35 m at MMMX. Runway lights and PAPI are shifted by the difference measured once a second at the light nearest the camera (`runway.ts`).
- Checked headless at MMMX: aircraft stays on the real runway, no console errors, PAPI at ground level. Medium and Low unchanged (globe, no tiles).
- Known limits: tiles carry baked daylight, so at night they are only darkened (no city lights on them); the runway paint we draw is hidden under the real one; ground traffic icons still use World Terrain height; lights are within about 1 to 3 m of the tile ground.
- Not measured: cost on the PC and the iPad. Test steps: Quality High, Free Flight at MMMX, MMUN and MMTO; roll, take off, land; look for floating lights, a hard "crash" on the ground, or stutter when tiles load. Turn it off with `tiles: false` in `src/core/presets.ts`.

## Fix: Fly Alongside overspeed and no manual control
- Fly Alongside switches the player to the A320neo when the real flight's ground speed is above 85% of the current aircraft's Vmo, or the aircraft has no autopilot (`Alongside.pickAircraft`, set in `main.ts`). A C172 chasing a 450 kt airliner showed OVERSPEED and could not keep up, so the airliner flew out of sight.
- Moving the stick now turns Formation hold off and keeps it off (it used to re-engage on the next step, so the arrows seemed dead). The Formation hold box shows the state; tick it to re-engage.
- Checked headless with a fake leader: aircraft becomes A320neo, no overspeed, ArrowUp hands over control. Not checked: keeping up with a real flight in real time (headless runs too slowly to tell).

## Fix: black disc next to the sun
- Cesium draws the Moon as a lit ball; at new moon it showed as a black disc beside the sun glare. `WeatherFx.setSun` hides the Moon within 25 degrees of the sun. Checked headless: hidden on 2026-12-09 (new moon), shown on 2026-12-16.

## Fix: black screen on takeoff at MMGL (3D tiles)
- Cause: while the tiles around the aircraft were still coarse, `scene.sampleHeight` read the ground at -752 m (MMGL is about 1,520 m): a coarse tile is a flat face that can cut km under the real ground. The aircraft and camera dropped under the ground (black screen) until the tiles refined. Reproduced headless at MMGL on the A320neo.
- Fix (`src/globe/tiles.ts`, `groundHeight` in `src/globe/globe.ts`): spawn waits for all tiles to load, takes the tile height only if within 120 m of World Terrain (else the terrain height), and seeds it. Later samples that jump more than 60 m + 0.4 m per metre moved from the last good one are rejected and the last good value is kept.
- Checked headless at MMGL: ground 1,515 m, climbs normally. MMMX unchanged.
- Limit: a building taller than about 60 m under a low pass is ignored by physics.

## iPad controls: bigger, cockpit panel look
- Touch UI (`src/ui/touch.ts`, styles in `index.html`): throttle 96x300, stick 250 px, buttons in panel groups (Flight, Systems, Sim) with the key in small type and a lamp that lights for gear down, autopilot on, sound on and brake held. Tilt buttons fold behind one Tilt button (untested feature).
- Mazatlán (MMMZ) is the first airport and the default at every start (`src/main.ts`).
- Checked headless with an iPad-sized touch viewport (1180x820). Not checked on a real iPad: test sizes and reach with both thumbs, and the portrait layout (the groups stack in one column below about 900 px).

## iPad layout and label fixes
- Plane labels are HTML text over the globe (`#tlabels` in `index.html`, `Traffic.frame` in `src/traffic/traffic.ts`): crisp at any render scale. Cockpit view keeps the Cesium labels (they must be hidden by the cockpit). Other Cesium labels are drawn at 2x size, shown at scale 0.5.
- Touch buttons: the Flight and Systems groups sit at the bottom edge, more transparent; Pause, Restart, Free cam and Tilt are a 2x2 block on the right edge above the stick, off the aircraft.
- HUD: on touch screens and in the cockpit view the warning and message lines flow under the readouts and the turbulence line (`#hudTop` moved into `#hudInfo`), so "Autopilot off (pilot input)" no longer overlaps the turbulence text.
- Checked headless with an iPad-sized touch viewport. Not checked on a real iPad.

## 3D buildings on Medium
- Medium (and High when the Google tiles are off or fail) shows Cesium OSM Buildings: OpenStreetMap footprints extruded to height (`setOsmBuildings` in `src/globe/tiles.ts`, preset field `buildings`). Colors: the OSM colour tag when set, else warm stucco tones, light concrete for towers over 30 m, gray for sheds and hangars. They get the same fog and daylight as the ground (custom shader).
- Medium terrain detail raised (`maxScreenSpaceError` 3 to 2): sharper mountains and coast.
- They are not physics ground: on Medium the aircraft passes through them. On High the Google tiles are the ground.
- Checked headless at Mazatlán: about 1,500 to 9,000 buildings load depending on the view, no console errors; 112 tests and build pass.
- High (Google 3D tiles) still looks far better in Mazatlán (real houses, Cerro del Crestón, lighthouse). Headless shows rows of dark dots on the sea with the Google tiles, with or without shadows; not checked on a real GPU.
- Not measured: cost on the iPad and the HP PC. Test steps: Quality Medium, Free Flight at MMMZ, fly over the city and Zona Dorada at 300 to 1,000 ft; watch for stutter or blocks floating or sinking. Turn off with `buildings: false` in `src/core/presets.ts`.

## Following Y4 1407 (VOI1407)
- Route file: VOI1407 is scheduled MMMZ to MMGL. Live coverage near Mazatlán is thin: at 13:00 local on 2026-12-14, adsb.lol, airplanes.live, adsb.fi and OpenSky showed no aircraft below cruise altitude within 120 NM of MZT. So the flight likely appears only after it climbs. Fly Alongside keeps checking every 60 s and starts on its own.
- Estimated position before live data (`src/alongside/estimate.ts`, `Alongside.tryEstimate`): type the takeoff time (local at the departure airport) in Fly Alongside, or add `&dep=14:05` to the share link. With no live data, the game flies the scheduled route (adsb.lol route file) from that time with a typical A320 climb, cruise and descent (EUROCONTROL performance data, no wind), labeled ESTIMATED. It keeps checking for live data every 60 s and moves to the real flight when it appears; the follower is moved too if the estimate was more than 3 km off.
- MZT to GDL comes out at 37 min airborne at FL310 (estimated).
- Checked headless: share link with a takeoff 10 minutes ago starts the estimate beside the A320 at FL200; a fake live report 2 km away switches without moving the follower, 10 km away moves it. 117 tests pass. Not checked: a real switch from estimate to live.
- Test steps (Mac or iPad): Fly Alongside, flight Y4 1407, takeoff time 10 minutes before now in Mazatlán time (one hour behind Mexico City), Fly alongside. Expect the ESTIMATED line in the status and the HUD.
- Fly Alongside shows a "Look it up on FlightAware" link for the typed flight (opens flightaware.com/live/flight/VOI1407). The person reads the departure time and types it. FlightAware's terms allow only human browsing, so the game does not read the page itself. Automatic takeoff time would need AeroAPI (Personal tier, free up to US$5 a month, needs an account).

## Sharper picture, live A320 screens, ILS and autoland, radio (2026-12-23, built)
- Sharpness: Cesium drew 1 pixel per CSS pixel, a quarter of a Retina screen's pixels. Presets now draw up to 0.8 (Low), 1.5 (Medium) and 2 (High) device pixels per CSS pixel.
- The automatic resolution used the average frame time, so loading hitches took a fast Mac on Medium down to 720x450. It now uses the median frame.
- Haze on the Google tiles and OSM buildings was mixed in linear light and looked several times too thick. It now matches the globe.
- Sky: no green band at the horizon. Clouds: no hard-edged holes.
- Performance test: Settings, "Test this device" (about 1 minute). It flies the same approach on each preset with no frame cap, shows the results and offers the best preset. Settings are put back at the end.
- A320 cockpit: live flight, navigation, engine and systems displays (`src/globe/glass.ts`). They show only what the simulator models.
- ILS (L key or the ILS button): guidance to the runway ahead, within 25 NM and 35 degrees. ESTIMATED: OurAirports has no ILS data, so every runway gets a straight 3 degree path. The A320 lands and brakes by itself, the C172's autopilot hands over at 200 ft, the P-51D shows only the needles. The pilot still sets gear and flaps.
- Radio: scripted tower calls with the browser's voices and a text line, labeled simulated (`src/audio/atc.ts`). Switch in Settings. Off during Fly Alongside.
- A skip of under 3 s at touchdown no longer counts as a second landing.
- Checked: 129 tests (autoland at MMMZ, MMMX and MMGL, with up to 14 kt of wind); one full autoland in the running app with a 12 kt crosswind (228 fpm, 1.5 m off center); pictures of Low, Medium and High.
- Not checked: a real iPad, the HD 530 PC, the sound of the voices, autoland in gusts or turbulence.
- Y4 1407 on 2026-12-20: not known whether the follow worked. The switch from estimated to live position is still unconfirmed on a real flight.

### Test steps (Mac, then iPad)
1. Settings, "Test this device". Note the three lines, then press "Use ...".
2. Free Flight, A320, Mazatlán, 5 NM final. Press L (iPad: ILS). It lands by itself. Listen for the tower.
3. Press C for the cockpit: the screens move with the aircraft.
4. Take off again from the runway: the tower clears you for takeoff.

## iPad game look, twilight and night, world airports (2026-12-23, built)
- iPad flight screen: one row of icon buttons (Gear, Flaps, Brake, AP, ILS, Camera), new throttle and stick, only the main readouts (Settings, "Show all flight data" brings back the rest). Pause and Restart are in the menu button. Tilt steering is in Settings.
- Settings, Logbook and Fly Alongside are finished sheets: switches, sections, close button. The key list shows only with a mouse. The logbook shows totals and scores.
- Landing card with stars, score and touchdown data, shown when the plane has slowed to about 30 kt. Crash card with "Fly again".
- Home screen: a picture taken in the game, shown at once while the app loads. The globe behind it draws 4 frames a second to save battery. The pictures hold only our own sky, clouds and aircraft, no map imagery (licenses).
- Twilight: our own sky dome from sunset until the sun is 12 degrees down (`src/weather/effects.ts`).
- Night on Medium: street lamps drawn from NASA Black Marble (`src/globe/nightlights.ts`). How many lamps follows the real picture, their exact places are made up. Lit windows on the 3D buildings, also made up. High uses Google's tiles, which get neither.
- Fixed on High: the plain globe showed through Google's tiles as dark patches until every tile had loaded.
- Airports: every large airport in the world with a paved runway of 1,800 m or more, plus Mexico's medium ones. The build script leaves out runways with wrong coordinates.
- Flight setup has a country list and a Suggested list: Mazatlán and Mexico first, then airports picked for live tracking and Google 3D scenery.
- Live tracking, sampled from adsb.lol on 2026-12-23 about 19:45 UTC, aircraft within 40 NM: Mazatlán 0, Cancún 0, Guadalajara 2, Mexico City 20, Tijuana 101, Los Angeles 197. Mazatlán and Cancún were 0 in two samples a few minutes apart. Weak coverage there can stop Fly Alongside from finding a flight.
- Checked in headless Chrome: full autolands at Mazatlán and Los Angeles, all screens in iPad landscape, home, setup and flight in portrait, cockpit and pause with a mouse.
- Not checked: a real iPad (frame rate, touch feel, sound), the slow PC.

### Test steps (iPad, then Mac)
1. Open the site, close and reopen it once so the new version loads. The sunset picture shows at once.
2. Free Flight, Mazatlán, "5 NM final", Golden hour. Tap ILS. It lands by itself and the landing card appears.
3. Same flight at Night over Mexico City: street lamps and lit windows.
4. Free Flight, country United States, Los Angeles: fly among live traffic.
5. Settings, "Test this device", and note the three lines.

## Ground, sky, camera and airport life (2026-12-23, built)
- Ground: fine detail close to the ground, worn runway shoulders, a soft shadow under the aircraft (`src/globe/ground.ts`). The detail is made up, the satellite picture underneath is real.
- Aircraft: glossier paint with sky and sun reflections. Medium uses 4x edge smoothing.
- Sky: high thin clouds and horizon haze. Live weather sets how much high cloud there is (Open-Meteo `cloud_cover_high`). Fuller clouds, brighter on the sunny side.
- Labels: only the runway ahead, the nearest large airport and the destination.
- Camera: a 6 second fly-around before takeoff (throttle ends it), smooth moves between cameras, a small shake at touchdown, a Replay button on the landing card. The system setting "reduce motion" turns the fly-around off.
- Airports: taxi lines, blue taxiway lights at night, parked airliners and a control tower (`src/globe/airfield.ts`). Positions come from OpenStreetMap. The shapes, the choice of occupied stands and the light spacing are made up. Hidden on High, where Google's tiles show the real buildings.
- `npm run layouts` downloads missing airport layouts into `public/airports/`. Airports without a file have only the runway.
- Fixed: a parked aircraft could crash with "Landing too hard" when finer terrain loaded under it. It now moves with the ground.
- Limit: runways follow the terrain data. Where it dips, as at the west end of Los Angeles 6L, the runway bends with it.
- Checked in headless Chrome on the Mac: pictures by day, dusk and night, Low, Medium and High, cockpit, C172 and P-51D; a full autoland with landing card and replay.
- Not checked: a real iPad, the slow PC.
- The live site asks each new browser for a Cesium ion token, because the repo variable `VITE_CESIUM_TOKEN` is not set (README, one-time setup).

### Test steps (Mac, then iPad)
1. Open the site, close and reopen it once so the new version loads.
2. Free Flight, A320, Mazatlán, on the runway, Medium. Watch the fly-around, then add throttle.
3. Free Flight, Mazatlán, "5 NM final". Press L (iPad: ILS). After landing, tap Replay on the card. Tap the screen to skip it.
4. Same flight at Night: blue taxiway lights and the tower.
5. Press C (iPad: Camera) a few times: the view glides between chase and orbit.
6. iPad: Settings, "Test this device", and note the three lines.

## Crash animations (2026-12-24, built)
- Four kinds, picked from the cause, the speed into the ground (with the slope ahead) and whether there is water below (`src/flight/crash.ts`): a belly slide with sparks and dust, a bounce and slide, a fireball with smoke and flying pieces, and a splash after which the aircraft sinks.
- The motion, the pieces and the limits between the kinds are made up, not crash physics. The aircraft stays whole except at high speed.
- Water comes from the water mask of Cesium World Terrain (`src/globe/water.ts`), about 19 m per pixel.
- The camera jolts, then shows the crash from outside, also from the cockpit and the window seat. The Camera button goes back to the normal views.
- The card comes after 4 to 8 seconds, or at once with a tap. It has a Replay button.
- Low draws half the sprites. With the system setting "reduce motion" there is no flash and no shake.
- Not detected: buildings and parked aircraft (the game has no collisions with them).
- Checked in headless Chrome: all four kinds, A320 and C172, day and night, Low and Medium, replay, "Fly again", Fly Alongside from the window seat, a gear-up P-51D. About 30 fps on the Mac. Not checked: sound by ear, a real iPad.

### Test steps (Mac, then iPad)
1. Free Flight, A320, Mazatlán, "5 NM final". Press G (iPad: Gear) to raise the gear and land: belly slide with sparks.
2. Same start, push the nose down hard: fireball. Tap Replay on the card.
3. Same start, turn toward the sea and descend to the water: splash.
4. Same start with the C172 and hit the runway hard: bounce and slide.
