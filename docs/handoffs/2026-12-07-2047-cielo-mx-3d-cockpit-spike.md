# Handoff: Cielo MX, 3D cockpit spike (waiting for the user to download a model)

## Goal
Cielo MX: a browser flight simulator for Mexico on CesiumJS, for iPad Safari and desktop. Full spec in `PROJECT_BRIEF.md` (section 0 rules apply). Repo `dave-rodt/cielo-mx` (public). Live at https://dave-rodt.github.io/cielo-mx/.

The user now wants a real 3D cockpit. Their words: "let's try the 3D cockpit. If it doesn't look that it can run on an ipad in safari then we can switch to 2D." The fallback is a 2D instrument panel (speed and altitude tapes, horizon, heading, engine gauges), possibly with a simple frame built in code.

## Status
- The previous handoff, `docs/handoffs/2026-12-07-1945-cielo-mx-feel-landing-pass.md`, covers everything before this. It is untracked; read it first.
- Commit `0fdbbe3` (the feel and landing pass: camera order, stall buffet, ground effect, wake lock, runway markings and PAPI) is committed locally and NOT pushed. `main` is 1 ahead of `origin/main`. The user has not answered whether to push.
- 3D cockpit: research done, no code written. Waiting for the user to download a model from Sketchfab.
- Phase 8 (visual polish) is planned in `PROGRESS.md`. The cockpit work belongs there; the user pulled it forward as a test.
- Phases 5-7: not started.

## Decisions
- The brief does not forbid a 3D cockpit. "Study-level cockpits" (working systems) is the non-goal; a cockpit that looks real with dead switches is allowed. The real limits are licensed models and iPad memory: 6 GB, and Safari kills tabs that use too much. Smooth running on the iPad is priority 1 in the brief.
- Only CC BY or CC0 models are acceptable, because the repo is public and the files get redistributed. Credit the author in `CREDITS.md` and in the UI.
  - Ruled out: Sketchfab "Free Standard" licenses (no redistribution of the raw file), CC BY-NC, and paid or "editorial use" models on CGTrader, TurboSquid and Free3D.
- Plan for the test:
  - Load the A320 cockpit into the current cockpit view of the CJ3 (the only aircraft flying today). The mismatch does not matter; the point is to measure fps and memory with a real cockpit model on the iPad.
  - If it holds 30 fps on Medium and memory stays reasonable, keep 3D cockpits and decide the other aircraft one by one.
  - If not, switch to the 2D panel.
- Shrink files with `npx @gltf-transform/cli` (for example `optimize in.glb out.glb --compress meshopt --texture-size 1024`) so no new project dependency is added. Cesium supports meshopt compression and WebP and KTX2 textures. KTX2 would need the `toktx` binary.
- The user must download the model. Sketchfab requires a logged-in account to download, and I will not log in for the user.

## Candidates found
Found through the Sketchfab API: `https://api.sketchfab.com/v3/search?type=models&q=...&downloadable=true`, and `/v3/models/<uid>` for details. Archive sizes are not public without logging in.
- A320, best candidate: "A320 Part Cockpit" by cloudhub, uid `a31a149df8f344ca9a688dbc07b9f4df`, https://sketchfab.com/3d-models/a320-part-cockpit-a31a149df8f344ca9a688dbc07b9f4df.
  - CC Attribution. 197,887 faces, 126,513 vertices, 0 textures, 83 materials.
  - The preview shows a full flight deck: panels, pedestal, glareshield and window frames.
  - Estimated GPU memory about 10 MB. Merge the materials to cut draw calls.
- A320 alternative: "A320 Cockpit 2", uid `5fb0c671a91042c1a9d8f2cf3e2df021`. CC BY, 537,648 faces, 11 textures. Heavier and darker.
- CJ3 (business jet): no suitable free CC BY model.
  - The closest: "FREE plane cockpit" by zihanchi, uid `09ba86525638447d90f6daa2eb43475e`. CC BY, 54,341 faces, 15 textures; the author says "probably a boeing". Usable labeled as a "generic cockpit".
  - "cessna skyhawk Cockpit", uid `94737a2ea27c4b97a17b5f3c2d53ef07`, is a piston-plane panel, wrong for a jet.
- P-51: no CC BY P-51 cockpit. "The Spitfire Cockpit experience", uid `fff15c46761b43049520cca82b5b4334`, is CC BY with 427,641 faces and 84 textures. Detailed, but it would need heavy decimation and smaller textures. The brief allows a Spitfire instead of the P-51.
- P-47: nothing found.
- Before using any model, check that the uploader appears to be the real author (some free uploads are ripped from games).

## Dead ends
- Web search finds mostly paid or editorial-only models. Querying the Sketchfab API directly works better.
- The Sketchfab model API returns `archives: None` without logging in, so file sizes and texture resolutions cannot be read in advance.

## Files
- `src/sim.ts`: cameras.
  - The cockpit view: `f.at([3.4, -0.45, -0.9])` looking along the body x axis. The exterior model is hidden in the cockpit view (`this.view?.update(..., this.cam !== 'cockpit')`).
  - The cockpit model would be placed with the same `bodyFrame` matrix, as the placeholder jet in `src/globe/aircraftView.ts` is.
- `src/core/presets.ts`: add any cockpit option per preset here (for example, 3D on High only).
- `src/core/stats.ts`: fps, slowest frame, JS heap. On the iPad, read memory with Safari Web Inspector from the Mac.
- `CREDITS.md`: record each model's license and author.
- `PROGRESS.md`: the Phase 8 plan and the open cockpit decision.
- Headless check scripts (not in the repo), in `/private/tmp/claude-503/s/879513616663/scratchpad/smoke/`. They drive Chrome over CDP against the user's dev server at http://localhost:5173/ with a dummy token in a separate profile:
  - `smoke.mjs`: spawn, fps, roll lag, cockpit camera distance (3.55 m).
  - `smoke2.mjs`: offline-globe screenshots.
  - `smoke3.mjs`: orbit-camera distance.
- Sketchfab API results and a preview contact sheet: `/private/tmp/claude-503/s/879513616663/scratchpad/sf/` (`sheet.jpg`, `m_<uid>.json`).

## Verification
- `npx tsc --noEmit`: clean.
- `npm test`: 61 passed.
- `npm run build`: OK, as of commit `0fdbbe3`.
- For the cockpit test, add these checks:
  - the model loads with no console errors;
  - the cockpit stays in place relative to the camera at speed (it uses the same blended `bodyFrame` as the camera);
  - nothing is clipped near the eye;
  - fps and slowest frame on Medium on the Mac;
  - then the iPad: fps, and memory from Safari Web Inspector.

## Next steps
1. When the user has placed the downloaded A320 Part Cockpit glTF in the project folder:
   - Read it: check scale, origin, axes, triangle and material counts, and the author and license notes in the file.
   - Shrink it with `npx @gltf-transform/cli` into something like `public/models/cockpit-a320.glb`.
   - Record the license in `CREDITS.md`.
2. Load it with `Cesium.Model.fromGltfAsync` in `src/sim.ts`. Show it only in the cockpit view, with its `modelMatrix` taken from the same blended `bodyFrame` each frame. Align the eye point with the captain's seat.
3. Lower the camera's near plane in the cockpit view (`viewer.camera.frustum.near`, default 1.0 m) to about 0.1 m, and restore it in the other views. Otherwise the panel is clipped.
4. Run the headless check, then give the user Mac test steps and the iPad check (fps on Medium, memory in Safari Web Inspector). Update `PROGRESS.md`.
5. Based on the iPad result, decide with the user: keep 3D cockpits (and choose models for the CJ3, P-47 and P-51/Spitfire), offer 3D on High only, or switch to the 2D panel.

## Open questions
- Will the user create a free Sketchfab account and download "A320 Part Cockpit" as glTF into the project folder? (Asked, not answered.)
- Push `0fdbbe3`? Pushing redeploys the public site.
- CJ3 cockpit: use the generic "FREE plane cockpit" labeled "generic", or another approach?
- Aircraft 4: switch from the P-51 to the Spitfire to use the Spitfire cockpit?
- Still pending from earlier sessions:
  - the Mac test results of both feel passes (camera lag amount, 30 fps on Medium, shaded terrain, fog, PAPI, buffet, ground effect, steady orbit view);
  - the iPad check after Phase 4;
  - the adsb.lol key.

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
- Project rules (`CLAUDE.md`, `PROJECT_BRIEF.md` section 0):
  - Verify every external API, dataset, model and license before use.
  - One phase at a time; stop with Mac and iPad test steps.
  - Update `PROGRESS.md` every session.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Pushing deploys the public site: confirm before pushing. Public repo: never commit secrets.
