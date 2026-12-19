# N262MR maintenance app

Private web app for Ed and Joe: due items, squawks, pictorial guides citing manual pages,
job checklists that work offline in the hangar, end-of-job report and logbook entry,
and a "Post to Duet" share of each closed job.

Runs on Cloudflare (Worker + D1 database + R2 photo bucket), behind Cloudflare Access.
Installs on iPhone and iPad from Safari: Share > Add to Home Screen.

## One-time setup (Ed, in the Cloudflare dashboard)

1. **D1 database**: Storage & Databases > D1 > Create > name `n262mr-mx`.
   Copy its Database ID into `wrangler.jsonc` (`database_id`), or send it to Claude.
2. **R2 bucket**: R2 > Create bucket > name `n262mr-mx-photos` (enable R2 first if asked; free tier is plenty).
3. **Worker from GitHub**: Workers & Pages > Create > Import a repository > `oaregithub/n262mr-mx`.
   Build command: `npx wrangler d1 migrations apply n262mr-mx --remote`  
   Deploy command: `npx wrangler deploy`  
   A push to `main` redeploys, same as the Flying Library site.
4. **Cloudflare Access** (Zero Trust > Access > Applications > Add > Self-hosted):
   - Domain: the Worker's address, e.g. `n262mr-mx.edstratford.workers.dev`
   - Policy: Allow, Include > Emails: `edstratford@gmail.com`, `joefisa@gmail.com`
   - Session duration: 1 month
   - After saving, copy the **Application Audience (AUD) tag** and your team domain
     (`<team>.cloudflareaccess.com`, under Zero Trust > Settings) into `wrangler.jsonc`
     (`ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`), or send them to Claude.

The Worker refuses every request that lacks a valid Access token for an allowed email,
so a mistake in the Access app does not expose the data.

## Local development

```
npm install
npm run db:local
npm run dev        # http://localhost:8787, signed in as DEV_USER from .dev.vars
```

## Layout

- `src/worker.js`: API and Access check
- `migrations/`: database schema and the import from the Due items sheet (12/19/2026)
- `public/`: the app (no build step), guides as JSON, figures and cited manual pages
- `public/guides/oil-change.json`: oil change steps, each citing SVMM01/SVIOM01 section and PDF page

## Adding a guide

Write `public/guides/<id>.json` like the oil change one, render each cited page to
`public/manual-pages/<DOC>-p<NNN>.png` (`pdftoppm -r 110 -png -gray -singlefile -f N -l N`),
add it to `GUIDES` in `public/app.js` and to the cache list in `public/sw.js`.
