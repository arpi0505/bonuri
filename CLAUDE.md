# Bonuri – receipt tracker (context for Claude Code)
 
Family spending tracker for Arpi and Adina (2 users). Photograph a Romanian receipt ("bon fiscal") →
Gemini reads it → only TEXT is stored in a Google Sheet. Goal: 2–3 months of detailed spending data
for a later personal-finance analysis.
 
## Architecture
- **Repo root** – PWA, plain HTML/CSS/JS, **no build step, no dependencies**. Hosted on GitHub Pages
  (https://arpi0505.github.io/bonuri/, served from the repo root).
  - `index.html`, `app.js`, `style.css`, `sw.js` (service worker), `manifest.webmanifest`, `icons/`
  - Calls the backend with `fetch(POST, Content-Type: text/plain)` (avoids CORS preflight).
- `apps-script/Code.js` – Google Apps Script web app bound to the Google Sheet (synced with `clasp`;
  `.clasp.json` is local only and git-ignored).
  - Actions: `ping`, `scan`, `save`, `recent`, `receipt`, `delete`, `summary`.
  - Secrets only in Script properties: `GEMINI_API_KEY`, `APP_PIN`. Optional: `GEMINI_MODEL`,
    `GEMINI_FALLBACK_MODEL`, `GEMINI_THINKING`, `GEMINI_FALLBACK_THINKING`, `MAX_SCANS_PER_DAY`.
  - Models: `gemini-3.5-flash-lite` (thinking `minimal`) reads every receipt; `gemini-3.8-flash`
    (thinking `low`) is fallback + "second opinion" when confidence is low or totals don't match.
    Gemini free tier, no billing. Free limits: 3.8 Flash ≈ 5 RPM / 20 RPD; 3.5 Flash-Lite ≈ 15 RPM / 500 RPD.
 
## Hard rules (do not break)
- **Photos are never uploaded/stored anywhere** except: sent to Gemini for reading, and kept in the
  phone's IndexedDB until read (then deleted). Never add Drive/Sheet image storage.
- **UI language is Romanian** (with diacritics ș ț ă î â). Code comments may be Romanian or English.
- **Sheet layout is fixed** – existing data must keep working. Never reorder/remove columns in
  `RECEIPT_HEADERS` / `ITEM_HEADERS`; only append new columns at the end. Columns `Ora` and `Cont`
  are intentionally kept but left empty (the user removed time/account from the UI).
  `Rezumat` tab formulas reference `Produse` columns C (Luna), K (Total), L (Categorie), M (Subcategorie), N (Plătit de).
- All text written to the Sheet goes through `txt_()` (formula-injection protection).
- Categories are validated with `hasCat_()` / `fixCategory_()` – never index `CATEGORIES[x]` directly.
- Keep security features: PIN check + lockout (`checkPin_`), daily scan limit (`countScan_`),
  image size/type/count limits, `esc()` for every value put into `innerHTML` in `app.js`.
- No secrets, PIN, `/exec` URL or deployment ID (`AKfycb…`) in the repo (the repo is public).
 
## Behaviour
- Receipts are read in the background (job queue in IndexedDB, store `jobs`).
- Auto-save (setting, default ON) only if: confidence `ridicată`, item totals − discounts_total = total
  (±0.05 lei), store/date/total present. Otherwise status "De verificat". Duplicates never auto-saved.
- Identical products are merged (`mergeItems_`: same name + category + subcategory + unit price).
- Whole-receipt discounts are distributed proportionally across items on save.
- Timer: `data.timing` from backend (`server_ms`, `gemini_ms`, `model`, `escalated`) + client `client_ms`.
 
## Deploying changes
- **App (repo root)**: commit + push to GitHub (Pages serves the repo). **Always bump `CACHE` in `sw.js`**
  (`bonuri-vN`) on every app change, otherwise phones keep the old version.
- **Backend (`apps-script/Code.js`)**: `cd apps-script && clasp push`, then
  `clasp deploy -i <deploymentId> -d "description"` (same deployment ID → the `/exec` URL stays the same).
  Never create a new deployment unless asked (it changes the URL on both phones).
  Script-property changes need NO redeploy.
- Web app settings: Execute as **Me**, access **Anyone** (required – the PWA can't send Google auth).
 
## Testing
- No test framework. Syntax: `node --check app.js` and `node --check apps-script/Code.js`.
- Backend logic can be unit-tested in Node by loading `apps-script/Code.js` in a `vm` context with mocked
  `UrlFetchApp`, `PropertiesService`, `CacheService`, `LockService`, `Utilities`, `SpreadsheetApp`.
- PWA can be tested locally with `python3 -m http.server` (repo root) and a mocked backend.
- `testGemini()` in the editor calls each model once (uses daily free quota – don't run repeatedly).
 