# Project Brief: Cielo MX (working name)

A lightweight web flight simulator focused on Mexico, inspired by Microsoft Flight Simulator 2020/2024. It runs in the browser on an iPad or a computer, with no install. Its signature feature: while I'm a passenger on a real commercial flight, someone at home can fly a plane right next to mine, in the same real sky, with the same weather.

---

## 0. How to work on this project (read first, follow always)

1. **Plan before code.** Read this entire brief. Then reply with: your chosen stack and why, the folder structure, any risks or things in this brief you think are unrealistic, and questions you need answered. Wait for my approval before writing code.
2. **One phase at a time.** Build only the current phase. When its acceptance criteria are met, stop, tell me exactly how to test it on the Mac and on the iPad (plain steps, I'm not an expert), and wait for my go-ahead.
3. **Verify, don't assume.** Before using any external API, dataset, library or 3D model, check its current docs, auth method, rate limits, CORS behavior and license. Never hardcode facts (airport codes, coordinates, aircraft specs) you have not verified from a source. Cite sources in code comments.
4. **Be honest about limits.** If something isn't achievable on the target devices or with free data, say so plainly and propose the closest workable option. Never fake data or silently stub a feature. Anything estimated must be labeled "estimated" in the UI.
5. **Keep a progress log.** Maintain `PROGRESS.md`: current phase, what's done, what's next, known issues, decisions made and why, and performance measurements. Update it at the end of every work session so any new session can resume from it.
6. **Create `CLAUDE.md`** in the repo root with a short summary of these working rules and the key commands, so future sessions follow them.
7. **Ask when blocked.** If a decision is genuinely mine (cost, accounts, design taste), ask. For conventional choices, pick the sensible default and note it in `PROGRESS.md`.

---

## 1. Priorities (when tradeoffs come up, higher wins)

1. Runs smoothly on the target devices, especially the iPad.
2. Real data is accurate and honestly labeled (positions, weather, turbulence).
3. "Fly alongside a real flight" feels immersive.
4. Flying feels believable for each aircraft.
5. Visual beauty.

**Non-goals for v1:** native iOS app, App Store, phone sensor recording, replay of past flights, photorealistic cities, detailed airport buildings, VR, study-level cockpits, multiplayer, any paid service.

---

## 2. Devices

**Development:** MacBook Air (macOS). Claude Code runs here.

**Targets (the follower at home uses one of these):**
- **iPad with A16 chip, Safari** (primary target). Only 6 GB RAM, and Safari kills tabs that use too much memory, so memory is the main risk. No vibration motor.
- **Desktop browsers:** Chrome, Edge and Safari on Mac or Windows.
- **Low-end baseline:** HP ProDesk 600 G3 Mini (Intel Core i5-6500T, Intel HD Graphics 530 integrated, 16 GB RAM, Windows 10). If it runs acceptably here, it runs anywhere.

**Performance targets:**
- iPad: stable 30 fps or better on Medium, and no tab crash during a 2-hour session.
- HD 530 PC: stable 30 fps at 1280x720 on Low.
- Low / Medium / High presets and an on-screen FPS and memory indicator from Phase 1 onward.
- Forbidden by default: raymarched volumetric clouds, heavy post-processing, shadow cascades, full photogrammetry.
- Set explicit limits on Cesium's tile cache and other memory use per preset.
- Measure on the iPad at the end of every phase and record results in `PROGRESS.md`.

---

## 3. Stack (recommended; challenge it in your plan only with a strong reason)

- **App:** static web app, installable as a PWA (iPad: Safari, "Add to Home Screen", runs full screen). Works offline with cached data.
- **Hosting:** free static hosting over HTTPS (e.g. Cloudflare Pages or GitHub Pages). HTTPS is required for the PWA and for iPad motion sensors. The follower must be able to use it from any network, without my Mac being on.
- **API proxy:** a tiny serverless proxy on a free tier (e.g. Cloudflare Workers) that holds API keys, handles CORS, caches responses and respects rate limits. Only build it for APIs that actually need it; check each API's CORS behavior first.
- **Globe and rendering:** CesiumJS with Cesium World Terrain and satellite imagery via a free Cesium ion token. Restrict the token to the app's URL in the Cesium ion dashboard. Google Photorealistic 3D Tiles only as an optional High toggle, off by default.
- **2D map panel:** Leaflet + OpenStreetMap.
- **Flight dynamics:** runs in the browser. Evaluate JSBSim compiled to WebAssembly versus a custom simplified 6-DOF model in TypeScript. Recommend one. Each aircraft is defined by its own config file.
- **Language:** TypeScript throughout.
- **Local development:** one command on the Mac starts a dev server that the iPad on the same Wi-Fi can open over HTTPS, so I can test on the iPad during development.

---

## 4. Features and acceptance criteria

### 4.1 Real map and Mexico airports
- Load airports and runways from the OurAirports open dataset. Filter to `iso_country = MX`, large and medium airports, with runway coordinates, headings and elevations. Pre-process into a small bundled file.
- Required spawn airports (verify each code against the dataset): MMMX Mexico City AICM, MMSM Felipe Ángeles AIFA, MMUN Cancún, MMGL Guadalajara, MMMY Monterrey, MMTJ Tijuana, MMPR Puerto Vallarta, MMSD Los Cabos, MMMD Mérida, MMTO Toluca, MMLO León/Bajío, MMOX Oaxaca.
- Spawn on a runway threshold or in the air on approach.
- Simple runway markings and airport labels.

**Done when:** I can pick any required airport and runway and spawn there, correctly aligned with the real runway on the terrain, on both the Mac and the iPad.

### 4.2 Aircraft (four)
Each has a flight model config, HUD or simple 2D instrument panel, engine sounds, and a low-poly glTF exterior model (roughly under 20k triangles). Only use models whose license allows this; record every license in `CREDITS.md`.

1. **Private jet:** generic light business jet, Citation/Phenom class.
2. **Airliner:** Airbus A320neo in Volaris colors (personal, non-commercial use).
3. **WWII:** P-47D Thunderbolt (flown by Mexico's Escuadrón 201).
4. **WWII:** P-51D Mustang, or Spitfire if a better model is available.

- Realistic stall speed, cruise, ceiling, climb rate and thrust/power, sourced in comments.
- Density altitude modeled correctly (MMMX and MMTO are above 2,200 m; takeoff rolls there must be noticeably longer).
- Basic autopilot on the two jets: heading, altitude and speed hold.

**Done when:** each aircraft can take off, cruise and land at MMMX and at a sea-level airport, and performance differences are obvious.

### 4.3 Live real-world weather
- METAR/TAF from the aviationweather.gov Data API for the nearest Mexican stations.
- Winds aloft, pressure-level winds and convection (CAPE) from Open-Meteo.
- Effects: wind and gusts push the aircraft; METAR cloud layers set cloud bases and coverage; visibility sets fog; real sun position sets lighting.
- **Turbulence model** driven by real inputs: gust factor, vertical wind shear between pressure levels, CAPE near storms, mountain wave when winds cross the Sierra Madre, nearby PIREPs when available. HUD shows level (none / light / moderate / severe) and its source, labeled "estimated". Turbulence is felt through camera shake, sound and gamepad rumble where the browser supports it.
- Clouds: lightweight only (CesiumJS CloudCollection or billboard impostors), scaled by preset.
- Options: live, frozen, or manual weather.
- Works offline with last-known cached weather.

**Done when:** flying near a real station shows wind, clouds and visibility that match its current METAR, and turbulence visibly changes with conditions.

### 4.4 Live real-world air traffic
- Real flights over Mexico in both the 3D view and the 2D map.
- Sources to evaluate: adsb.lol and OpenSky Network. ADS-B coverage over parts of Mexico is patchy; handle gaps gracefully.
- Poll at a safe interval; interpolate smoothly between updates; low-poly models or icons by size, with callsign and altitude labels. Limit how many are rendered on the iPad.
- Click or tap a flight for details, plus "Follow" (camera chases it) and "Fly alongside" (see 4.5).

**Done when:** live traffic near MMMX moves smoothly and matches a public flight tracker within reasonable delay.

### 4.5 Fly alongside a real flight (signature feature)
Context: I'll be a passenger on a real commercial flight with no internet on board. The follower at home uses only public live data. Nothing is sent from my phone.

- **Share link:** before boarding, I send the follower a link like `.../?flight=VOI1234&seat=23A`. Opening it loads straight into Fly Alongside with my flight and seat prefilled. The follower can also type a flight number or pick a flight from the traffic list.
- Resolve the flight number to the aircraft's ICAO hex or callsign. If the flight isn't airborne yet, show its status and wait, then start automatically when it appears.
- Render the real flight as the Volaris A320neo, smoothed with interpolation plus short-term dead reckoning. HUD shows "data age"; fade the model if data is older than 30 s.
- Spawn the follower 100 m off the wing at matching altitude and speed.
- **Formation-hold autopilot** keeps the follower at a chosen offset (left wing, right wing, behind, above) so non-pilots can just look around. Can be turned off to fly manually.
- Same sky: weather sampled at the real flight's position, real sun position.
- Estimated turbulence from fluctuations in the real flight's altitude and vertical rate, combined with the 4.3 model, labeled "estimated".
- **Window seat camera:** uses the seat from the link (e.g. 23A). Camera sits at that seat's approximate position inside the real aircraft (row maps to fuselage station; A/F means window side), looking out, with a window frame overlay.
- **Look around by moving the iPad:** in window seat and cockpit views, the follower can turn the iPad physically to look around, using device orientation (with the iOS permission prompt and a recenter button). Mouse drag on computers.
- Arrival: when the real flight lands, show a simple summary (route, duration, max altitude, turbulence encountered).

**Done when:** from a share link, a follower on the iPad can fly in formation next to a real Volaris flight, switch to my window seat view, and look around by moving the iPad.

### 4.6 Controls, cameras, UI
- Computers: keyboard and mouse; gamepad and USB joystick via the Gamepad API; key-binding screen.
- iPad: on-screen touch controls (throttle slider, virtual stick), optional tilt-to-steer, and Bluetooth Xbox/PlayStation controllers via the Gamepad API.
- Cameras: cockpit, chase, free orbit, tower, window seat.
- Main menu: aircraft, airport/runway or in-air start, time (real or custom), weather (live/frozen/manual), Fly Alongside.
- HUD: airspeed, altitude, vertical speed, heading, attitude, wind, turbulence level and source, FPS. Readable and touch-friendly on the iPad in landscape.
- 2D map panel: my position, trail, live traffic, the followed flight.
- Pause, restart, crash detection, simple flight log.

---

## 5. Phases

| Phase | Scope | Done when |
|---|---|---|
| 1 | Scaffold, HTTPS dev server reachable from the iPad, deploy pipeline to free hosting, Cesium globe over Mexico, airports loaded, free camera, presets, FPS and memory indicator | 4.1 met (minus flying); fps and memory measured on the iPad and the HD 530 PC |
| 2 | Flight model, private jet, HUD, keyboard and touch controls, takeoff and landing | Jet flies MMMX to MMTO and lands, on the Mac and the iPad |
| 3 | Live weather and turbulence model, API proxy if needed | 4.3 met |
| 4 | Live air traffic, Follow, 2D map | 4.4 met |
| 5 | Remaining three aircraft, sounds, autopilot | 4.2 met |
| 6 | Fly Alongside: share link, formation hold, window seat camera, look around by moving the iPad | 4.5 met |
| 7 | Polish: menus, key bindings, gamepad, PWA install and offline, 2-hour iPad stability test, README | A non-expert can install it on an iPad from the README alone |

---

## 6. Engineering rules

- Git repo from the start; commit at the end of each phase (and sub-step) with a clear message.
- Secret API keys only in the proxy's environment, never in the frontend. Provide `.env.example`; `.env` in `.gitignore`. Tell me exactly which free accounts to create and where each key goes.
- Cache API responses; the app opens and flies offline with cached weather and no traffic.
- One command starts development on the Mac; one command deploys. Both documented in `README.md` for a non-expert.
- Tests or smoke checks for flight model math, data parsers and the share-link format.

---

## 7. Backlog (do not build until I ask)

- Phone turbulence recorder (my phone's GPS and accelerometer during the flight) and a Relive mode that replays my real flight with the bumps I actually felt.
- Native iPad and iPhone apps.
- ATC-style radio and real SID/STAR procedures for MMMX and MMUN.
- Multiplayer with friends.
- Popocatépetl ash advisories and hurricane data from NHC.
- Career mode with real Volaris routes.
