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
