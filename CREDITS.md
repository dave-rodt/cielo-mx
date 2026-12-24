# Credits and licenses

| Item | Use | License | Source |
|---|---|---|---|
| OurAirports data | Airports and runways | Public domain | https://ourairports.com/data/ |
| CesiumJS | Globe renderer | Apache-2.0 | https://github.com/CesiumGS/cesium |
| Cesium ion (World Terrain, imagery) | Terrain and satellite imagery | Free community tier, requires attribution (shown by the Cesium credit bar) | https://ion.cesium.com |
| Cessna 172P specifications | Flight model | Facts, cited in src/flight/aircraft.ts | FAA TCDS 3A12 rev 84, Cessna 172P POH (1981, 1986), JSBSim c172p.xml (geometry, CG, gear points) |
| aviationweather.gov Data API | METAR, TAF, PIREP | US government data, no terms page found; limit 100 requests/min, custom User-Agent requested, no browser CORS | https://aviationweather.gov/data/api/ |
| Open-Meteo | Winds at pressure levels, CAPE, cloud cover | CC BY 4.0, free tier NON-COMMERCIAL only (600/min, 10,000/day) | https://open-meteo.com/en/terms |
| EDR turbulence categories | Turbulence labels | 2001 ICAO mid-size values as quoted by UCAR (0.1 / 0.3 / 0.5) | https://cpaess.ucar.edu/sites/default/files/2023-08/Sharman-Bob.pdf |
| adsb.lol API | Live aircraft positions | ODbL 1.0 (show "adsb.lol"), 500 requests/day per IP without a key | https://www.adsb.lol/docs/open-data/api/ |
| Cesium OSM Buildings (ion asset 96188) | 3D buildings on Medium | OpenStreetMap data, ODbL (attribution shown by the Cesium credit bar); free with the ion community tier | https://cesium.com/platform/cesium-ion/content/cesium-osm-buildings/ |
| OpenStreetMap tiles | 2D map | ODbL, tile usage policy (attribution, no prefetch, no offline) | https://operations.osmfoundation.org/policies/tiles/ |
| OpenStreetMap airport layouts (`public/airports/`) | Taxi lines, parking stands, tower positions | © OpenStreetMap contributors, ODbL 1.0; these files are a derived database under the same license. Downloaded with the Overpass API | https://www.openstreetmap.org/copyright |
| Leaflet 1.9.4 | 2D map library | BSD-2-Clause | https://leafletjs.com |
| A320neo specifications | Flight model | Facts, cited in src/flight/aircraft.ts | Airbus Aircraft Characteristics A320 (2023-05), EASA TCDS A.064 and E.110 |
| P-51D specifications | Flight model (geometry from the FlightGear JSBSim file, see below) | Facts, cited in src/flight/aircraft.ts | Wright Field and NAA test reports at wwiiaircraftperformance.org, warbirdsresourcegroup.org, mustangsmustangs.com |
| Airline codes | Flight number lookup | Facts | Wikipedia, List of airlines of Mexico (checked 2026-12-08) |
| adsb.lol route files (VRS standing data) | Scheduled route of a followed flight | Served by adsb.lol, shown as "scheduled" | https://vrs-standing-data.adsb.lol/routes/ |
| EUROCONTROL Aircraft Performance Database (A320) | Estimated climb, cruise and descent of a followed flight before live data | Typical values used as estimates, cited in src/alongside/estimate.ts | https://contentzone.eurocontrol.int/aircraftperformance/ |
| IANA time zone database | Takeoff time at the departure airport | Public domain, through the browser's Intl API | https://www.iana.org/time-zones |
| Sounds | Engine, wind, warnings | Synthesized in code (no recordings) | src/audio/sound.ts |
| App icon | PWA icon | Drawn for this project (public/icon.svg) | |
| NASA Black Marble "Earth at Night" (Cesium ion asset 3812) | Decides where and how many street lamps show at night (Medium; the lamp positions are made up) | NASA imagery, generally not copyrighted in the US; acknowledge NASA as the source. Exact ion asset terms not confirmed (the ion asset page did not load); ion sends its credit text to the Cesium credit bar | https://www.nasa.gov/nasa-brand-center/images-and-media/ |
| ICAO Annex 14 Vol I (9th ed., 2022) | Runway light spacing and colors | Facts, cited in src/globe/runway.ts | https://www.bazl.admin.ch/dam/en/sd-web/PzvzqQpFptul/an14_v1_cons.pdf |
| NWS pressure altitude formula | QNH in air density, self-check | Facts, cited in src/flight/atmosphere.ts | https://www.weather.gov/media/epz/wxcalc/pressureAltitude.pdf |
| FlightGear Cessna 172P 3D model (exterior and cockpit) | public/models/c172p.glb | GPL-2.0. Source files in third_party/flightgear/c172p/ | https://github.com/c172p-team/c172p, commit 66ae50bd (2026-11-24). Authors: David Megginson, Gilberto Agostinho, Wayne Bragg, Juan Vera del Campo and the c172p team (full list in third_party/flightgear/c172p/c172p-set.xml and Thanks) |
| FlightGear A320neo 3D model (exterior and cockpit) | public/models/a320neo.glb; gear, eye, flap and surface angles in src/flight/aircraft.ts; cockpit screen positions in src/globe/glass.ts | GPL-2.0. Source files in third_party/flightgear/a320neo/ (fuselage and engine textures repainted) | https://github.com/legoboyvdlp/A320-family, commit 26555dec (2026-11-23). Authors: Josh Davidson, Jonathan Redpath, merspieler, Matthew Maring, Thorsten Herrmann, Semir Gebran (README.copyright.md) |
| FlightGear P-51D Mustang 3D model (exterior and cockpit) | public/models/p51d.glb; CG, gear and eye points in src/flight/aircraft.ts | GPL-2.0. Source files in third_party/flightgear/p51d/ | https://github.com/zaretto/p51d, commit bf94556c (2018-04-15). Authors: Jim Wilson, Jon Berndt, Hal V. Engel, onox |

## GPL model files
The app code is MIT. The converted aircraft models are GPL-2.0, because their FlightGear sources are. They are separate files that the app loads at run time. Each model ships with its source: the original AC3D, XML and texture files in `third_party/flightgear/<aircraft>/`, plus the converter (`scripts/fg2gltf.py`) and its settings (`scripts/fg/<aircraft>.json`). Anyone may rebuild or change them under the GPL.

## ODbL 1.0 compliance (adsb.lol data)
Written 2026-12-07 for the adsb.lol key request. Not legal advice.
- **Attribution:** the app shows "Aircraft data: contains information from adsb.lol, made available under the ODbL 1.0" with links, always visible under the map. Every Worker answer carries `license`, `licenseUrl` and `attribution` fields.
- **No database is redistributed.** The Worker shows live data to the person using the app. It keeps a copy only in a short cache (20 seconds, and up to 10 minutes as a fallback when the source is down). It stores no history and offers no bulk download. Answers are limited to a map box.
- **Derived data stays open.** The Worker answer is a reformatted extract of adsb.lol data (units changed, fields renamed). It carries the ODbL notice, so anyone who receives it can use it under the same license.
- **Share-alike for anything we publish as a database:** none today. The repository holds code and a 10-aircraft test sample (`tests/fixtures/adsblol.json`, with a notice in `tests/fixtures/README.md`).
- **Use:** personal, non-commercial, no ads, no resale. Rate limits are respected (20 s polling, shared 20 s cache, back-off on errors, a free key to raise the daily limit).

## Google Photorealistic 3D Tiles (High preset)
- **Source:** Google Photorealistic 3D Tiles, streamed through Cesium ion (`Cesium.createGooglePhotorealistic3DTileset`).
- **Terms:** free Cesium ion Community plan, personal and non-commercial use, about 1,000 root-tile loads a month (Cesium pricing page, checked 2026-12). Commercial use needs a paid ion plan.
- **Attribution:** Cesium's credit display shows "Google Maps" and a data attribution link whenever the tiles are on. Do not hide it.
- **Limit:** the ion token is public in the page, so every visitor counts against the quota. When the quota stops, the app drops the tiles and shows the normal globe.
