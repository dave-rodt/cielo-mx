# Cielo MX (working name)

Browser flight simulator focused on Mexico. See PROJECT_BRIEF.md for the full plan and PROGRESS.md for the current state.

## Use it on an iPad (no setup)
1. On the iPad, open https://dave-rodt.github.io/cielo-mx/ in Safari.
2. Tap the Share button (square with an arrow), then "Add to Home Screen", then "Add".
3. Open Cielo MX from the home screen. It runs full screen.
4. Turn the iPad sideways (landscape). Pick an airport and tap "Spawn on runway".
5. Fly with the round stick (right) and the throttle bar (left). The buttons along the bottom do the rest.

Without a network it still opens and flies, with the last weather it saw. The scenery is then flat and plain, and there is no live traffic.
A share link from a passenger (like `.../?flight=VOI1234&seat=23A`) opens straight into Fly Alongside.

## One-time setup (Mac, for development)
1. Install Node 22 or newer from https://nodejs.org (the LTS button). In Terminal, in this folder, run `npm install`. A warning about "install scripts" is harmless.
2. Make a free Cesium ion account at https://ion.cesium.com, open "Access Tokens", copy the default token.
3. Optional, for city lights at night: in ion, open "Asset Depot", find "Earth at Night" and add it to My Assets.
4. Run `npm run dev`, open http://localhost:5173, paste the token when asked.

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

## Flying
1. Fly tab: pick an aircraft (Cessna 172P, Airbus A320neo, P-51D Mustang), an airport and a runway, then "Spawn on runway" or "Spawn on 5 NM final". Optional: a destination (the HUD shows its bearing, distance and time).
2. Keys (change them in Settings): arrows = pitch and roll (up arrow pushes the nose down). A/D = rudder. W/S = throttle. B or Space = brakes. G = gear. F/V = flaps down/up. C = camera (chase, cockpit, orbit, tower). P = pause. R = restart. T = assists. M = sound. Esc = leave the aircraft.
3. Autopilot (C172P and A320neo): Z on/off. [ and ] heading, - and = altitude, 9 and 0 speed. On a touch screen, purple HDG, ALT and SPD buttons appear while it is on. Moving the stick turns it off.
4. Instruments: speed tape on the left (red below the estimated stall speed and above the maximum), horizon in the middle with the heading under it, altitude and climb rate on the right. Magenta marks are the autopilot's targets.
5. In the cockpit view, drag with the mouse or a finger to look around. Double-click looks ahead again.
6. Every landing gets a rating and goes into the Logbook tab. At night and in low visibility the runways have edge, threshold and end lights.
7. Controllers: Xbox and PlayStation pads work when connected (left stick flies, right stick throttle and rudder, left trigger brakes). Joysticks: Settings, "Detect" each axis.
8. Touch: throttle slider, round stick, and buttons. "Tilt" turns on tilt-to-steer (untested on an iPad so far).

## Fly alongside a real flight
- As the passenger, before boarding: Alongside tab, "Make a link for a follower", type your flight number (like Y4 1234) and seat (like 23A), "Copy share link", send it.
- As the follower: open the link. The app finds the flight in live data. If it is not in the air yet, it checks every minute and starts by itself.
- Position: right wing, left wing, behind or above. "Formation hold" keeps you there; untick it to fly yourself.
- "Window seat view" puts you at the passenger's window. "Look by moving the iPad" turns the view as you turn the iPad.
- You can also tap any aircraft on the map or globe and press "Fly alongside".
- Choose the A320neo to keep up with an airliner at cruise. Data comes from adsb.lol volunteers' receivers; over parts of Mexico there are gaps, and the app shows how old the data is.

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

## Live traffic and the 2D map
Traffic comes from adsb.lol through the Worker (`/traffic/area`, and `/traffic/callsign/...` for Fly Alongside; run `npm run worker:deploy` after changing the Worker). Tap an aircraft icon or a map marker to see details, press Follow to chase it, press Close to go back.
Without a key adsb.lol allows 500 requests a day per address and the Worker shares addresses, so traffic can show "source busy". Fix: request a free key at https://www.adsb.lol/mmb (docs: keys give 1,000 requests a day), then in Terminal in this folder run `npx wrangler secret put ADSBLOL_KEY --config worker/wrangler.toml` and paste the key.
The map uses OpenStreetMap tiles under their tile policy. Keep the attribution visible.

## License
The code is open source under the MIT License (see `LICENSE`). The data and libraries it uses keep their own licenses: aircraft data from adsb.lol (ODbL 1.0), weather from aviationweather.gov and Open-Meteo (CC BY 4.0), map tiles from OpenStreetMap contributors, CesiumJS (Apache-2.0), Leaflet (BSD-2-Clause). See `CREDITS.md`. The MIT License covers this project's code only, not that data.
