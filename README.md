# Cielo MX (working name)

Browser flight simulator focused on Mexico. See PROJECT_BRIEF.md for the full plan. Phase 1 status: see PROGRESS.md.

## One-time setup (Mac)
1. Install Node (already installed) and run `npm install`.
2. Make a free Cesium ion account at https://ion.cesium.com, open "Access Tokens", copy the default token.
3. Run `npm run dev`, open http://localhost:5173, paste the token when asked.

## Run on the Mac
`npm run dev`

## Test on the iPad during development
1. Terminal 1: `npm run dev`
2. Terminal 2: `npm run tunnel`. It prints a `https://something.trycloudflare.com` link.
3. Open that link in Safari on the iPad. Paste the token when asked.

## Deploy
Push to `main`. GitHub Actions builds and publishes to https://dave-rodt.github.io/cielo-mx/.
One-time: in the repo Settings > Secrets and variables > Actions > Variables, add `VITE_CESIUM_TOKEN`.
In Cesium ion, restrict the token to your site URL.

## Other commands
`npm test`, `npm run build`, `npm run data` (rebuild the airport file).

## Flying (Phase 2)
1. Pick an airport and runway, then "Spawn on runway" (cold start on the runway) or "Spawn on 5 NM final" (landing practice).
2. Keys: arrows = pitch and roll (up arrow pushes the nose down, down arrow pulls up). A/D = rudder. W/S = throttle. B or Space = brakes (hold). G = gear. F/V = flaps down/up. C = camera. P = pause. R = restart. T = auto-trim and bank assist on/off.
3. Takeoff: flaps 15 (press F once, the runway spawn already sets 15), hold W until full throttle, at about 105-120 knots hold the down arrow to rotate, then press G to raise the gear.
4. Touch: use the throttle slider and the round stick. "Tilt" turns on tilt-to-steer (UNTESTED, needs an iPad).
