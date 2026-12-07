# Cielo MX: working rules

Full spec: PROJECT_BRIEF.md. Read it first. Section 0 rules:

- Plan before code. One phase at a time. Stop at the end of a phase, give plain test steps for Mac and iPad, wait for go-ahead.
- Verify every external API, dataset, library and model (docs, auth, limits, CORS, license) before use. Cite sources in code comments. Never hardcode unverified facts.
- Be honest about limits. Label estimates "estimated" in the UI. Never fake data.
- Update PROGRESS.md at the end of every session. Record licenses in CREDITS.md.
- Ask the user when a decision is theirs (cost, accounts, taste). Otherwise pick a sensible default and log it.
- Public repo: never commit secrets. `.env` is ignored.

Commands: `npm run dev` (dev server), `npm run tunnel` (HTTPS URL for the iPad), `npm test`, `npm run build`, `npm run data` (rebuild airports.json).
GitHub user: dave-rodt. Repo: cielo-mx. Hosting: GitHub Pages.
