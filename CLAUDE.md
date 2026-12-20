# Bonuri – receipt tracker (context for Claude Code)

Family spending tracker for Arpi and Adina (2 users). Photograph a Romanian receipt ("bon fiscal") →
Gemini reads it → only TEXT is stored in a Google Sheet. Goal: 2–3 months of detailed spending data
for a later personal-finance analysis.

## Architecture
- `app/` – PWA, plain HTML/CSS/JS, **no build step, no dependencies**. Hosted on GitHub Pages.
  - `index.html`, `app.js`, `style.css`, `sw.js` (service worker), `manifest.webmanifest`, `icons/`
  - Calls the backend with `fetch(POST, Content-Type: text/plain)` (avoids CORS preflight).
- `apps-script/Code.gs` – Google Apps Script web app bound to the Google Sheet.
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
- No secrets, PIN or `/exec` URL in the repo (the repo is public).

## Behaviour
- Receipts are read in the background (job queue in IndexedDB, store `jobs`).
- Auto-save (setting, default ON) only if: confidence `ridicată`, item totals − discounts_total = total
  (±0.05 lei), store/date/total present. Otherwise status "De verificat". Duplicates never auto-saved.
- Identical products are merged (`mergeItems_`: same name + category + subcategory + unit price).
- Whole-receipt discounts are distributed proportionally across items on save.
- Timer: `data.timing` from backend (`server_ms`, `gemini_ms`, `model`, `escalated`) + client `client_ms`.

## Deploying changes
- **App (`app/`)**: commit + push to GitHub (Pages serves the repo). **Always bump `CACHE` in `sw.js`**
  (`bonuri-vN`) on every app change, otherwise phones keep the old version.
- **Backend (`Code.gs`)**: paste into the Apps Script editor (or `clasp push`), then
  Deploy → Manage deployments → edit → **New version** → Deploy. The `/exec` URL stays the same.
  Script-property changes need NO redeploy.
- Web app settings: Execute as **Me**, access **Anyone** (required – the PWA can't send Google auth).

## Testing
- No test framework. Syntax: `node --check app/app.js` and `node --check` on a `.js` copy of `Code.gs`.
- Backend logic can be unit-tested in Node by loading `Code.gs` in a `vm` context with mocked
  `UrlFetchApp`, `PropertiesService`, `CacheService`, `LockService`, `Utilities`, `SpreadsheetApp`.
- PWA can be tested locally with `python3 -m http.server -d app` and a mocked backend.
- `testGemini()` in the editor calls each model once (uses daily free quota – don't run repeatedly).
