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

## Weather (Phase 3)
Dev: nothing to set up. The dev server forwards `/wx/awc/*` to aviationweather.gov, and Open-Meteo works directly.
Menu: Weather = Live (real METAR plus winds aloft), Frozen (keep the last data), Manual (set wind, gusts, visibility, clouds, turbulence). Time of day = real or a custom local hour.
Turbulence is always labeled "estimated". It is built from gusts, wind shear, convection, terrain and nearby pilot reports.

### Deploy the weather proxy (one time, needed for METAR on the deployed site)
1. Make a free account at https://dash.cloudflare.com (email and password).
2. In Terminal in this folder: `npx wrangler login`. A browser window opens. Click Allow.
3. `npm run worker:deploy`. It prints a URL like `https://cielo-mx-wx.YOURNAME.workers.dev`.
4. In the GitHub repo: Settings > Secrets and variables > Actions > Variables > New variable. Name `VITE_WX_API`, value = that URL without a trailing slash.
5. Push any change (or re-run the workflow) to redeploy the site.

## Live traffic and the 2D map (Phase 4)
Traffic comes from adsb.lol through the Worker (`/traffic/area`). Tap an aircraft icon or a map marker to see details, press Follow to chase it, press Close to go back.
Without a key adsb.lol allows 500 requests a day per address and the Worker shares addresses, so traffic can show "source busy". Fix: request a free key at https://www.adsb.lol/mmb (docs: keys give 1,000 requests a day), then in Terminal in this folder run `npx wrangler secret put ADSBLOL_KEY --config worker/wrangler.toml` and paste the key.
The map uses OpenStreetMap tiles under their tile policy. Keep the attribution visible.

## License
The code is open source under the MIT License (see `LICENSE`). The data and libraries it uses keep their own licenses: aircraft data from adsb.lol (ODbL 1.0), weather from aviationweather.gov and Open-Meteo (CC BY 4.0), map tiles from OpenStreetMap contributors, CesiumJS (Apache-2.0), Leaflet (BSD-2-Clause). See `CREDITS.md`. The MIT License covers this project's code only, not that data.
