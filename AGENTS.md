# ED Doc: rules for every coding agent

ED Doc is an offline clinical clerking web app (plain HTML/JS, no framework, no npm build),
live at https://eddoc.pages.dev. More than one agent works on it (Claude Code, Hermes, ...),
sometimes from different copies of this repo. Follow these steps so no one undoes anyone else's work.

## Before you start
1. `git pull` on `main`. Never start from a stale copy.
2. Read `git log --oneline -15` to see what changed recently and why.

## While you work
- App code is in `assets/js/*.js` (loaded in file-name order), `assets/clinical_templates.js`
  (form fields and chip buttons) and `index.html`. The Template Editor is `schema_editor.html`.
- Preview locally: `python3 scripts/serve_offline.py --port 8080`, then open http://localhost:8080.
- Clinical text must never be changed silently. Doses such as "0.9% NaCl" or "1.5L" must survive
  every chip, numbering and formatting step. Test with real-looking values.
- `pc-helper/` is gitignored and must never be committed. It ships only as the protected zip that
  `scripts/build_dist.py` makes.
- The repo is public. Never commit secrets, account IDs, patient data or work-PC/eHIS details.

## Before you finish
1. Run the tests. All must pass:
   - `node scripts/test_pc_helper.js`
   - `node scripts/test_serial.js`
   - `node scripts/test_notes.js`
   - `node scripts/test_consent.js`
   - `node scripts/test_ra301.js`
   - `node scripts/test_dose_calc.js` (TTO doses by weight; `scripts/dose_cases.txt` also runs on the PC side)
   - `node scripts/test_auth.js`, `node scripts/test_patients.js`, `node scripts/test_results_watch.js` (accounts, My patients, Results tracker; need Node 22+ for node:sqlite)
2. If the PC helper version changes, keep `EHIS_HELPER_VERSION` in `assets/js/20-pc-helper.js`
   equal to `$HelperVersion` in `pc-helper/ehis-to-eddoc.ps1` (the build checks this).
3. Commit with a clear message that says what changed and why. The next agent reads it.
4. `git push origin main`. Push BEFORE you deploy, so GitHub always holds what is live.

## Deploy (Cloudflare Pages project `eddoc`)
1. Check what is live: `curl -s https://eddoc.pages.dev/build_id.txt`. If someone else's work is
   live and not in your `main`, pull and merge it first. Never deploy over it.
2. Build: `python3 scripts/build_dist.py` (writes `dist/`).
3. Copy `dist/` outside any Google-Drive-synced folder, skipping macOS `Icon\r` files:
   `rsync -a --exclude $'Icon\r' dist/ <tmp-dir>/`
4. Deploy:
   `CLOUDFLARE_ACCOUNT_ID=<account that owns the eddoc Pages project; see npx wrangler whoami> npx wrangler pages deploy <tmp-dir> --project-name eddoc --branch main --commit-dirty=true --force`
   - `--force` is required (a Worker with the same name exists). Deploy only to the Pages project
     `eddoc`, never to any Worker.
   - Uploads sometimes time out. Re-run until "Deployment complete"; each retry
     sends only the missing files.
5. Verify: `curl -s https://eddoc.pages.dev/build_id.txt` must equal the build id that
   `build_dist.py` printed.

Users get the new version through the app's "Update now" bar (service worker), not on a plain reload.
