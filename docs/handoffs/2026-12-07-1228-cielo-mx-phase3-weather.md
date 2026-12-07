# Handoff: Cielo MX, Phase 3 built, waiting on user test and Worker deploy

## Goal
Cielo MX (working name): a browser flight simulator focused on Mexico, for iPad Safari and desktop. Signature feature (Phase 6): fly alongside a real commercial flight, in the same real sky and weather. Full spec: `PROJECT_BRIEF.md` (read it first, section 0 rules apply). GitHub user `dave-rodt`, repo `dave-rodt/cielo-mx` (public), deployed at https://dave-rodt.github.io/cielo-mx/.

## Status
- Phase 1 (globe, Mexico airports, spawn, presets, FPS readout): done and verified by the user on the Mac. iPad and HD 530 PC fps/memory measurements are deferred by the user.
- Phase 2 (custom TS flight model, Citation CJ3+, HUD, keyboard/touch/tilt controls, cameras, crash rules): built, pushed. The user has NOT yet reported how it flies by hand (asked, then said "carry on").
- Phase 3 (live weather and turbulence): built, pushed, CI deploy green (commit 636221c). Includes METAR/TAF/PIREP parsers, Open-Meteo winds aloft, wind and gusts in the model, fog from visibility, METAR cloud sprites, real sun, time of day, estimated turbulence with camera shake, Live/Frozen/Manual modes, offline cache.
- Not done: Cloudflare Worker (`worker/`) is written and type-checked but NOT deployed. Deployed site has no METAR until it is (Open-Meteo still works). User agreed to create the free Cloudflare account.
- Not started: Phase 4 (live traffic, Follow, 2D map), Phase 5 (3 more aircraft, synthesized sounds, autopilot), Phase 6 (Fly Alongside), Phase 7 (polish, PWA, gamepad, 2 h iPad test, README).

## Decisions
- Stack: Vite + TypeScript, CesiumJS 1.148.1, Vitest. Custom TS flight model, not JSBSim (size, iPad memory). Hosting on GitHub Pages (public repo), Cloudflare only for the weather/traffic proxy.
- Flight model uses angle-of-attack target (stick), rate commands and ground kinematics, not full moment-based 6-DOF: inertias and derivatives are unpublished. Auto-trim plus bank assist on by default (T toggles).
- Verified CJ3+ specs from Plane & Pilot (cited in `src/flight/aircraft.ts`); everything else (stall speeds, aero, thrust curve, gear geometry, mass 5,700 kg) is ESTIMATED and labeled. No stall speed was published.
- Placeholder jet shape built from boxes until Phase 5.
- Sounds: synthesized in Web Audio in Phase 5. FlightGear sounds rejected (mixed licenses, public repo).
- Testing: Mac only in Phases 2-5; one 10-minute iPad check after Phase 4; full iPad/HD 530 tests before Phase 7 sign-off. Tilt-to-steer is UNTESTED (needs iPad). iPad controls = tilt-to-steer first, Bluetooth controller later.
- Weather: aviationweather.gov has no CORS (needs proxy, 100 req/min); Open-Meteo is non-commercial only (user confirmed personal, non-commercial) with CC BY attribution shown in the panel. Query METARs by code for the 4 nearest airports in `airports.json` (bulk bbox misses MMTO, MMSD, MMTJ, MMSM). METAR wins over model data. Turbulence categories use 2001 ICAO mid-size EDR bounds 0.1/0.3/0.5.
- adsb.lol also returned no CORS header in one test; verify in Phase 4, likely reuse the Worker.

## Dead ends
- Cesium plugin `vite-plugin-cesium` copies files to `dist/<base>/cesium`; fixed by `scripts/fix-cesium-path.mjs`. Dev serves unminified Cesium unless `devMinifyCesium: true` (set).
- Early spawns went to wrong places: coarse terrain and collision detection pushed the camera. Fixed by freezing input/collision while terrain loads, then re-placing at sampled height.
- Open-Meteo model gusts used when the METAR had none produced false "moderate" turbulence; fixed (METAR wins).
- A forced weather refresh was lost to an in-flight refresh; fixed with a `force` flag in `Weather.tick`.

## Files
- `PROJECT_BRIEF.md`, `PROGRESS.md` (current state, decisions, limits), `CLAUDE.md`, `README.md`, `CREDITS.md`
- `src/flight/{model,aircraft,atmosphere,math}.ts` physics and CJ3+ config
- `src/sim.ts` glue: fixed 60 Hz step, cameras, turbulence, shake
- `src/globe/{globe,aircraftView,geo}.ts` Cesium viewer, spawn, placeholder jet
- `src/ui/{controls,touch,hud}.ts`
- `src/weather/{awc,openmeteo,wind,weather,turbulence,effects}.ts`
- `worker/src/index.ts`, `worker/wrangler.toml` weather proxy (not deployed)
- `vite.config.ts` dev proxy `/wx/awc` -> aviationweather.gov
- `tests/*.test.ts`, `tests/fixtures/*.json` (real METAR and Open-Meteo data)
- `.github/workflows/deploy.yml` (uses repo variables `VITE_CESIUM_TOKEN`, `VITE_WX_API`)
- Scratchpad headless-Chrome smoke scripts (not in repo): `/private/tmp/claude-503/-Users-davidrodriguez-Documents-other-game-flight-simulator/6f50f53e-10c8-470c-84f4-00a499ba4805/scratchpad/*.mjs`; they use Chrome at `/Applications/Google Chrome.app`, a dummy Cesium token, and the dev server on port 5173.

## Verification
- `npx tsc --noEmit` clean; `npx vitest run` -> 37 passed (last run). Worker: `npx tsc --noEmit --ignoreConfig --target es2022 --lib es2022,dom --strict --skipLibCheck worker/src/index.ts` clean.
- `BASE=/cielo-mx/ npm run build` works; GitHub Actions deploy: success.
- Headless smoke: sim starts, takeoff, gear/flaps/camera keys, live METAR at MMMX/MMTO/MMUN, manual severe turbulence, no console errors except expected Cesium ion RequestErrorEvent from the dummy token. Terrain and imagery with weather were never seen.
- Model numbers (headless): takeoff roll at max weight SL 598 m, MMMX 865 m, MMMX +15C 946 m, MMTO 920 m.

## Next steps
1. Ask the user for Phase 2/3 Mac flight feedback (feel, MMMX to MMTO trip: 258 deg true, 29 NM; turbulence shake and wind strength) and tune `src/flight/aircraft.ts` ctrl block and `src/weather/turbulence.ts` constants.
2. Deploy the Worker with the user: they create a free Cloudflare account, run `! npx wrangler login`, then `npm run worker:deploy`; set repo variable `VITE_WX_API` to the printed URL (no trailing slash); redeploy.
3. Start Phase 4 per brief 4.4: verify adsb.lol and OpenSky (CORS, auth, limits, license) first, then give the user a short plan and questions before coding. Extend the Worker for traffic. Then the one iPad check.
4. Keep `PROGRESS.md` updated each session; commit per sub-step with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Open questions
- Did the Phase 2 jet feel right, and does the Phase 3 weather/turbulence feel right?
- Is the Cloudflare account created, and what is the Worker URL?
- User's Cesium ion token variable `VITE_CESIUM_TOKEN` in GitHub: set or not (site asks for the token on first load if not).

## Standing instructions from the user (`~/.claude/CLAUDE.md` and this chat)
- Write plain, short technical English. No filler phrases (gates, load-bearing, failure mode, structural, etc.), no "not X, it is Y", no tables where a sentence works, no headings on short answers.
- Ask rather than assume. Show the simpler plan. Report only what is needed for the decision.
- Code: least code, reuse, no new dependency if avoidable; mark deliberate simplifications with a `# ponytail:` style comment; one runnable check behind non-trivial logic; fix root causes.
- Project rules (`PROJECT_BRIEF.md` section 0): plan before code, one phase at a time, verify external APIs/licenses before use, label estimates "estimated", no fake data, update `PROGRESS.md`, ask when a decision is the user's. Never commit secrets (public repo).
