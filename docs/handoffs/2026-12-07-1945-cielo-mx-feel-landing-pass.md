# Handoff: Cielo MX, smoothness, feel and landing passes done (one commit not pushed)

## Goal
Cielo MX: a browser flight simulator for Mexico on CesiumJS, for iPad Safari and desktop. Full spec in `PROJECT_BRIEF.md` (section 0 rules apply). Repo `dave-rodt/cielo-mx` (public). Live at https://dave-rodt.github.io/cielo-mx/. This session: the user asked for improvements to make it run smoother, use less GPU and feel better, within the iPad and HD 530 limits. Matching the look of Microsoft Flight Simulator is not possible; the target is good light, motion and camera feel.

## Status
- Phases 1-4 built. Phase 4 (live traffic) is still waiting for the user's Mac test, then one 10-minute iPad check. No fps or memory numbers exist yet for the iPad or the HD 530 PC.
- Smoothness and feel pass: done, commit `4d92605`, pushed and deployed (GitHub Actions run succeeded).
- Feel and landing pass: done, commit `0fdbbe3`, committed locally, NOT pushed (`main` is 1 ahead of `origin/main`). The user has not yet said whether to push.
- Phase 8 (visual polish): planned, recorded in `PROGRESS.md`, not started.
- Phases 5 (3 more aircraft, sounds, autopilot), 6 (Fly Alongside), 7 (polish, PWA, gamepad): not started.
- `docs/handoffs/2026-12-07-1554-cielo-mx-phase4-traffic-plan.md` is untracked (an older handoff); leave it.

## Decisions
- Pass 1 (`4d92605`):
  - Frames draw a blend of the last two 60 Hz physics states (`qNlerp` in `src/flight/math.ts`, `prev` in `src/sim.ts`).
  - Own render loop with a frame cap per preset: Low and Medium 30 fps, High none. Cesium's `targetFrameRate` was not used because its exact interval check can miss a refresh.
  - MSAA by preset 1/2/4. Cesium 1.148 defaults to 4 and the app never set it. FXAA removed.
  - Chase camera attitude lags the jet by `CHASE_LAG_S = 0.3` s (a taste value). The cockpit view stays rigid.
  - World Terrain is requested with `requestVertexNormals: true`, so the sun shades slopes.
  - HUD text updates at 10 Hz; the artificial horizon still draws every frame.
  - `bodyFrame` and the camera math reuse objects instead of creating new ones every frame.
  - The stats readout counts drawn frames (`scene.postRender`) and shows the slowest frame each second.
- Pass 2 (`0fdbbe3`), the user's items 1-5:
  - (1) `beforeFrame` event in `src/globe/globe.ts`, raised before `viewer.render()`. Sim and Traffic move there, because Cesium points the orbit and tracked-entity cameras during its clock tick, which runs before `scene.preUpdate`.
  - Camera shake now uses the real frame time.
  - (2) Stall buffet: a fast shake from 85% of the stall angle of attack.
  - (3) Ground effect: `groundEffect()` in `src/flight/model.ts`, the Wieselsberger relation, checked against the FAA handbook figures. Only induced drag changes; the lift increase is not modeled. `wingZ: 0.55` (estimated) in `src/flight/aircraft.ts`.
  - (4) Screen wake lock in `src/main.ts`, while `sim.running`.
  - (5) `src/globe/runway.ts`:
    - Draws generic ICAO-style markings and a 4-light PAPI on the left at 300 m, set for 3°. Labeled "PAPI 3° (generic)" because real PAPI positions and angles are not in the data.
    - The runway surface and markings are GroundPrimitives, drawn in order: surface, then markings.
    - Paint is dimmed with `groundLight()` from `src/weather/effects.ts`, which mirrors Cesium's terrain lighting: sun factor × 0.9 + 0.3. Fog keeps its own `fogDaylight()`.
- The user put items 6-8 (instruments, night lights, ocean, cloud edge rebuild, cockpit head motion) in a separate Phase 8.

## Dead ends
- A fog shader that names `normalEC` breaks the fog. Cesium's `Globe.js makeShadersDirty` scans material text for `normalEC` or `slope`. If it finds either, it throws while the terrain provider is undefined, and it drops the material entirely when terrain has no normals. The fix reads the normal from `materialInput.tangentToEyeMatrix[2]`. Never put `normalEC` or `slope` in the fog shader string.
- With vertex lighting, Cesium applies lighting after the globe material, so fog would be shaded by slope. The material divides out `lambert*0.9+0.3` under `#ifdef ENABLE_VERTEX_LIGHTING`.
- `LabelCollection` with `heightReference` needs `new LabelCollection({ scene })`. Without it: "DeveloperError: Height reference is not supported without a scene."
- With a dummy Cesium token, `viewer.scene.terrainProvider` is `undefined`, not an `EllipsoidTerrainProvider`, and the app's globe does not render at all. The PAPI code waits for a real provider and retries every 5 s. The spawn `waitFor` in `globe.ts` has the same undefined case: harmless, it falls back.
- The first night dimming factor for runway paint was 0.04, far darker than the lit ground (floor 0.3), so runways turned black. Replaced by `groundLight`.
- The Vite dev server lock: the user's own `npm run dev` holds port 5173, and a second Vite instance refuses to start. Point headless checks at http://localhost:5173/ instead.

## Files
- `src/sim.ts`: physics blending, chase camera lag, shake and buffet, `beforeFrame` hook.
- `src/globe/globe.ts`: render loop with frame cap, `beforeFrame`, `applyPreset` (MSAA, cap), `showRunways` and `setRunwayDaylight`, spawn.
- `src/globe/runway.ts`: markings layout (pure `runwayMarkings`, `papiUnits`, `runwayFrame`) and `RunwayView`.
- `src/globe/aircraftView.ts`: `bodyFrame`, which returns a shared scratch object.
- `src/core/presets.ts`: `msaa` and `fpsCap` per preset.
- `src/core/stats.ts`: fps and slowest-frame readout.
- `src/flight/model.ts`, `src/flight/aircraft.ts`, `src/flight/math.ts`: ground effect, `wingZ`, `qNlerp`.
- `src/weather/effects.ts`: fog material with the lighting compensation, `groundLight`.
- `src/main.ts`: wake lock; runway daylight in the 1 s interval.
- `tests/flight.test.ts`, `tests/geo.test.ts`, `tests/runway.test.ts`: self-checks.
- `PROGRESS.md`: state, the Phase 8 plan, the open cockpit question.
- Headless scripts (not in the repo), in `/private/tmp/claude-503/s/879513616663/scratchpad/smoke/`. They drive Chrome over CDP with Node's built-in WebSocket and set a dummy token in a separate profile:
  - `smoke.mjs`: spawn, fps, roll lag, cockpit distance.
  - `smoke2.mjs`: offline globe screenshots `top.png` and `approach.png`.
  - `smoke3.mjs`: orbit-camera distance check.

## Verification
- `npx tsc --noEmit`: clean.
- `npm test`: 61 passed.
- `npm run build`: OK.
- Headless (`node smoke.mjs http://localhost:5173/ medium`): 30 fps on Low and Medium, slowest frame 34-37 ms; 60 fps on High; no console errors; the chase camera lags and then catches up.
- Orbit camera-to-jet distance: constant 47.13 m. It was 49.46-49.77 m before the fix.
- Screenshots on the offline globe show correct markings: 12 stripes, "L" then "05" reading from the approach, plain asphalt before the displaced threshold.
- Not yet seen by anyone: shaded terrain and fog with real World Terrain, PAPI lights, the feel of the buffet and ground effect, and the wake lock on the iPad.

## Next steps
1. Ask the user whether to push `0fdbbe3`. Pushing redeploys the public site via `.github/workflows/deploy.yml`.
2. Get the user's Mac test results:
   - camera lag amount (`CHASE_LAG_S`);
   - whether 30 fps on Medium feels fine;
   - shaded mountains near MMTO;
   - even fog at 3 km visibility;
   - PAPI two red, two white on 5 NM final at MMMX;
   - the buffet and the float in the flare;
   - the orbit view is steady.
3. The 10-minute iPad check after Phase 4. Record fps, slowest frame and memory (Safari Web Inspector) in the `PROGRESS.md` Measurements table.
4. Then Phase 5, or Phase 8 if the user chooses. Follow the phase rules: plan first, stop at the end of the phase with Mac and iPad test steps.

## Open questions
- Push `0fdbbe3` now?
- Cockpit for Phase 8. The recommendation given was the 2D panel plus a simple frame. A full 3D cockpit would need licensed models and leans toward the brief's non-goal.
  - (a) A 2D instrument panel in the cockpit view: tapes, horizon, heading, engine gauges.
  - (b) The same panel plus a simple 3D frame built in code: window posts and a glareshield.
- Still pending from earlier sessions:
  - an adsb.lol API key (`npx wrangler secret put ADSBLOL_KEY --config worker/wrangler.toml`);
  - METAR text on the deployed site;
  - revisiting the fog look;
  - whether to use METAR pressure for altitude.

## Standing instructions from the user
- Write plain, short technical English. Report only what is needed for the decision; give a recommendation, not a survey.
- Never use these words and constructions: gates, load-bearing, failure mode, structural, non-negotiable, "the crux", "worth noting", "not X, it is Y".
- No headings on short answers. No tables where a sentence works.
- Ask rather than assume; show the simpler plan.
- Code:
  - Least code; reuse what exists; no new dependencies.
  - Fix root causes.
  - One runnable check behind non-trivial logic.
  - Cite sources for external facts in code comments.
  - Label anything estimated or generic as "estimated" or "generic" in the UI. Never fake data.
- Update `PROGRESS.md` every session.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Pushing deploys the public site: confirm before pushing. Public repo: never commit secrets.
