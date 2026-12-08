# Handoff: Cielo MX, Phases 1-3 done, Phase 4 (live traffic) planned and awaiting user answers

## Goal
Cielo MX (working name): a browser flight simulator focused on Mexico, for iPad Safari and desktop. Signature feature (Phase 6): fly alongside a real commercial flight in the same real sky and weather. Full spec: `PROJECT_BRIEF.md` (read first; section 0 rules apply). GitHub `dave-rodt/cielo-mx` (public), deployed at https://dave-rodt.github.io/cielo-mx/. Personal, non-commercial use only.

## Status
- Phase 1 (globe, airports, spawn, presets): done, verified by the user on the Mac.
- Phase 2 (custom TS flight model, CJ3+, HUD, keyboard/touch/tilt controls, cameras, crash rules): built. The user said it works and the feel is fine.
- Phase 3 (live weather and turbulence): built and deployed. User checked on the Mac: METAR panel, HUD wind and turbulence, manual mode, time of day all work. Fog went through four versions; the user says "fog looks okish, revisit later". Cloudflare Worker deployed at https://cielo-mx-wx.cielo-mx.workers.dev (GitHub variable `VITE_WX_API` set, site redeployed). Cloudflare skills plugin installed in Claude Code (`cloudflare@cloudflare`).
- Phase 4 (live air traffic, Follow, 2D map): research done, plan sent to the user, NO CODE WRITTEN. Waiting for answers (below).
- Not started: Phase 5 (3 more aircraft, synthesized sounds, autopilot), 6 (Fly Alongside), 7 (polish, PWA, gamepad, 2 h iPad test).

## Decisions
- Stack: Vite + TypeScript, CesiumJS 1.148.1, Vitest, custom TS flight model (not JSBSim). Hosting on GitHub Pages; Cloudflare Worker for proxying APIs.
- Testing: Mac only in Phases 2-5, ONE 10-minute iPad check after Phase 4, full iPad and HD 530 PC tests before Phase 7 sign-off. Tilt-to-steer untested until an iPad check. iPad controls = tilt first, Bluetooth controller later.
- Sounds in Phase 5, synthesized with Web Audio. FlightGear sounds rejected (mixed licenses, public repo).
- Weather: METAR wins over model data; Open-Meteo is non-commercial only with CC BY attribution (shown in the panel). Turbulence is always labeled "estimated", categories use 2001 ICAO mid-size EDR bounds 0.1/0.3/0.5.
- Fog v4: a material on the globe (`fogMat` in `src/weather/effects.ts`), Cesium fog kept only for tile culling (`renderable = false`). `FOG_GAIN = 1`.
- Phase 4 plan sent to the user (not yet approved): Worker traffic routes returning one normalized format; OpenSky (OAuth2, free account, 4,000 credits/day) as main source, adsb.lol as fallback and for callsign lookup (`https://api.adsb.lol/v2/callsign/VOI1202` works); caching 10 s for an area, 5 s for one aircraft; plane icons (billboards and labels), not 3D models; caps 30/60/100 aircraft on Low/Medium/High; interpolation plus dead reckoning; fade at 30 s data age, drop at 60 s; click for details with Follow (chase camera); "Fly alongside" disabled until Phase 6; Leaflet + OpenStreetMap 2D map panel (check OSM tile policy when building); tests on parsers, interpolation, merge.

## Dead ends
- Cesium built-in fog: weak, dark navy color at low altitude (atmosphere settings do not change it), removes fully fogged tiles. Screen post-process fog: Cesium's depth texture lacks ordinary primitives, so it fogged the aircraft; an alpha marker trick and a screen mask also failed or looked bad.
- `vite-plugin-cesium` copies files to `dist/<base>/cesium`; fixed by `scripts/fix-cesium-path.mjs`.
- aviationweather.gov, adsb.lol and adsb.fi send no CORS headers; OpenSky allows only its own origin. airplanes.live returned 403.
- adsb.lol route page `https://www.adsb.lol/docs/open-data/route-api/` is a 404; `/api/0/route/<callsign>` returned a 302 (not followed).
- Headless Chrome with `--use-angle=swiftshader` crashed globe rendering; the app page renders no globe with a dummy Cesium token. A standalone Cesium test page with offline NaturalEarthII imagery worked (scripts live in the session scratchpad, not in the repo).

## Files
- `PROJECT_BRIEF.md`, `PROGRESS.md` (state, decisions, "To revisit later"), `CLAUDE.md`, `README.md`, `CREDITS.md`
- `src/flight/{model,aircraft,atmosphere,math}.ts`, `src/sim.ts`, `src/globe/*`, `src/ui/*`
- `src/weather/{awc,openmeteo,wind,weather,turbulence,effects}.ts`
- `worker/src/index.ts`, `worker/wrangler.toml` (weather proxy; extend for traffic); `npm run worker:deploy`
- `vite.config.ts` (dev proxy `/wx/awc`), `.github/workflows/deploy.yml` (repo variables `VITE_CESIUM_TOKEN`, `VITE_WX_API`)
- `tests/*.test.ts`, `tests/fixtures/{metar,openmeteo}.json` (real data)
- Earlier handoff: `docs/handoffs/2026-12-07-1228-cielo-mx-phase3-weather.md`

## Verification
- `npx tsc --noEmit` clean; `npx vitest run` -> 37 passed (last run). Worker check: `npx tsc --noEmit --ignoreConfig --target es2022 --lib es2022,dom --strict --skipLibCheck worker/src/index.ts`.
- Worker live checks (curl): METAR/TAF/PIREP 200, CORS only for dave-rodt.github.io, localhost and trycloudflare, unknown path 404, bad parameter 400.
- GitHub Actions deploy: success (last: commit ba34dfd "Fog v4", then a docs-only commit).
- API facts verified 2026-12-07 for Phase 4: adsb.lol anonymous 500 requests/day per IP, free key 1,000, feeder 7,200 (https://www.adsb.lol/docs/open-data/api/), data ODbL 1.0; OpenSky anonymous 400 credits/day, standard account 4,000/day, `/states/all` costs 1-4 credits by area, 5 s resolution when authenticated, OAuth2 client credentials only (https://openskynetwork.github.io/opensky-api/rest.html). Coverage near MMMX at one moment: OpenSky 30, adsb.lol 23, adsb.fi 15, 33 unique. Volaris callsigns look like `VOI1202`.

## Next steps
1. Get the user's answers to the three Phase 4 questions (OpenSky account OK? plane icons OK? Leaflet + OSM OK?). If the user agrees to OpenSky, tell them how: create a free account at https://opensky-network.org, create an API client, then you run `npx wrangler secret put OPENSKY_CLIENT_ID` and `OPENSKY_CLIENT_SECRET` from `worker/` (user types the values; never put them in the repo or chat).
2. Extend the Worker with `/traffic/area`, `/traffic/hex`, `/traffic/callsign` (allowlisted parameters, normalized output, OpenSky first, adsb.lol fallback, caching, 429 handling). Save real responses as fixtures; write parser tests.
3. Build the client: traffic store, interpolation and dead reckoning, billboards and labels, tap for details, Follow camera, data-age fade, preset caps, 2D Leaflet panel. Commit per sub-step with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
4. Update `PROGRESS.md` and README, then give the user Mac test steps and the one iPad check.

## Open questions
- Will the user create the free OpenSky account and API client?
- Are plane icons (not 3D models) fine for Phase 4? Is Leaflet with OpenStreetMap tiles fine?
- Pending user checks: METAR text on the deployed site, cloud look, fog later, pressure correction (METAR altimeter not used yet; the user did not answer whether to add it).

## Standing instructions from the user (`~/.claude/CLAUDE.md` and this chat)
- Write plain, short technical English. No filler phrases (gates, load-bearing, failure mode, structural, etc.), no "not X, it is Y", no tables where a sentence works, no headings on a short answer. Report only what is needed for the decision; give a recommendation, not a survey.
- Ask rather than assume. Show the simpler plan.
- Code: least code, reuse, no new dependency if avoidable, mark deliberate simplifications, one runnable check behind non-trivial logic, fix root causes.
- Project rules (`PROJECT_BRIEF.md` section 0): plan before code, one phase at a time, verify external APIs and licenses before use, label estimates "estimated", never fake data, update `PROGRESS.md`, ask when a decision is the user's. Public repo: never commit secrets.
