# Credits and licenses

| Item | Use | License | Source |
|---|---|---|---|
| OurAirports data | Airports and runways | Public domain | https://ourairports.com/data/ |
| CesiumJS | Globe renderer | Apache-2.0 | https://github.com/CesiumGS/cesium |
| Cesium ion (World Terrain, imagery) | Terrain and satellite imagery | Free community tier, requires attribution (shown by the Cesium credit bar) | https://ion.cesium.com |
| Citation CJ3+ specifications | Flight model numbers (wing area, weights, thrust, speeds) | Facts, cited in src/flight/aircraft.ts | Plane & Pilot, https://planeandpilotmag.com/citation-cj3/ (2015-04-28) |
| aviationweather.gov Data API | METAR, TAF, PIREP | US government data, no terms page found; limit 100 requests/min, custom User-Agent requested, no browser CORS | https://aviationweather.gov/data/api/ |
| Open-Meteo | Winds at pressure levels, CAPE, cloud cover | CC BY 4.0, free tier NON-COMMERCIAL only (600/min, 10,000/day) | https://open-meteo.com/en/terms |
| EDR turbulence categories | Turbulence labels | 2001 ICAO mid-size values as quoted by UCAR (0.1 / 0.3 / 0.5) | https://cpaess.ucar.edu/sites/default/files/2023-08/Sharman-Bob.pdf |
| adsb.lol API | Live aircraft positions | ODbL 1.0 (show "adsb.lol"), 500 requests/day per IP without a key | https://www.adsb.lol/docs/open-data/api/ |
| OpenStreetMap tiles | 2D map | ODbL, tile usage policy (attribution, no prefetch, no offline) | https://operations.osmfoundation.org/policies/tiles/ |
| Leaflet 1.9.4 | 2D map library | BSD-2-Clause | https://leafletjs.com |

## ODbL 1.0 compliance (adsb.lol data)
Written 2026-12-07 for the adsb.lol key request. Not legal advice.
- **Attribution:** the app shows "Aircraft data: contains information from adsb.lol, made available under the ODbL 1.0" with links, always visible under the map. Every Worker answer carries `license`, `licenseUrl` and `attribution` fields.
- **No database is redistributed.** The Worker shows live data to the person using the app. It keeps a copy only in a short cache (20 seconds, and up to 10 minutes as a fallback when the source is down). It stores no history and offers no bulk download. Answers are limited to a map box.
- **Derived data stays open.** The Worker answer is a reformatted extract of adsb.lol data (units changed, fields renamed). It carries the ODbL notice, so anyone who receives it can use it under the same license.
- **Share-alike for anything we publish as a database:** none today. The repository holds code and a 10-aircraft test sample (`tests/fixtures/adsblol.json`, with a notice in `tests/fixtures/README.md`).
- **Use:** personal, non-commercial, no ads, no resale. Rate limits are respected (20 s polling, shared 20 s cache, back-off on errors, a free key to raise the daily limit).
