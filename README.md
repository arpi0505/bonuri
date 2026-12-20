# Bonuri – setup guide

A small app for both of your phones: photograph a receipt, Gemini reads it, you check it, and only the **text** is saved to a Google Sheet. Photos are never uploaded or stored. They exist only in the phone's memory while the receipt is being read. If you're offline, the photo waits on the phone itself until you have internet again.

```
apps-script/   → backend (paste into Google Apps Script)
   Code.gs
   appsscript.json
app/           → the phone app (upload to GitHub Pages)
   index.html, app.js, style.css, sw.js, manifest.webmanifest, icons/
```

Total setup time: about 30 minutes.

---

## 1. Get a free Gemini API key (2 min)

1. Go to **https://aistudio.google.com** and sign in with your Google account.
2. Click **Get API key → Create API key**. Copy it.
3. Don't enable billing. That keeps you on the free tier.

## 2. Create the Google Sheet and the backend (10 min)

1. Create a new Google Sheet, for example **"Cheltuieli – bonuri"**.
2. In the sheet: **Extensions → Apps Script**.
3. Delete the sample code and paste the entire contents of `apps-script/Code.gs`. Save (💾).
4. *(Optional, recommended)* ⚙️ **Project Settings** → tick **"Show appsscript.json manifest file in editor"**. Then open `appsscript.json` in the editor and replace its contents with the provided file. This sets the Bucharest time zone and minimal permissions.
5. ⚙️ **Project Settings → Script properties → Add script property**:
   | Property | Value |
   |---|---|
   | `GEMINI_API_KEY` | the key from step 1 |
   | `APP_PIN` | a PIN of your choice, e.g. 6 digits |
6. Back in the editor, choose the function **`setup`** in the dropdown → **Run**.
   - Google asks for authorization. Because this is your own script, you'll see a "Google hasn't verified this app" warning: click **Advanced → Go to … (unsafe)** → **Allow**.
   - The sheet now has the tabs **Bonuri**, **Produse**, **Categorii** and **Rezumat**.
7. *(Check)* Run the function **`testGemini`** and look at **Execution log**. It should start with `200`.

## 3. Publish the backend as a web app (3 min)

1. **Deploy → New deployment** → type ⚙️ **Web app**.
2. **Execute as: Me** · **Who has access: Anyone** (the PIN protects it).
3. **Deploy** → copy the **Web app URL** (it ends in `/exec`).

> When you change `Code.gs` later: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.

## 4. Put the app on GitHub Pages (5 min)

1. On GitHub: **New repository**, e.g. `bonuri`, **Public**. (Free GitHub Pages requires public repos. The app code contains no keys or PIN, so this is safe.)
2. **Add file → Upload files** → drag in **the contents** of the `app/` folder (`index.html` must sit at the top level of the repo, along with the `icons` folder). Commit.
3. **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.
4. After a minute the app is at `https://<your-username>.github.io/bonuri/`.

## 5. Install on the phones

**Android (Chrome):** open the link → menu ⋮ → **Install app** (or "Add to Home screen").

**iPhone (Safari):** open the link → **Share** button → **Add to Home Screen**.

Open the app **from the icon**. On iPhone, the installed app has separate storage from Safari, so do the settings there. Then:
- paste the `/exec` URL and the PIN
- choose who uses the phone (Arpi / Adina) and the default account
- **Salvează și testează conexiunea** → should show "Conexiune OK ✓"

---

## Daily use

- **Scanează**: take a photo (or several for a long receipt) → **Citește bonul**. The receipt is read **in the background**, so you can photograph the next one right away. The list underneath shows each receipt:
  - **✅ Salvat automat**: high confidence and the totals add up, so it was saved without asking (you can turn this off in Setări).
  - **✋ De verificat**: lower confidence. Tap **Verifică**, fix anything, **Salvează**. If the sum check turns red, a price was misread.
  - **⚠️ Posibil duplicat**: already in the sheet? Check it and decide.
  - **⏱**: how long the reading took (details on the review screen).
- **Manual**: expenses without a receipt (parking, market, cash).
- **Istoric**: the latest receipts. Tap one to see its products or delete it.
- **Rezumat**: per month, by category, by who paid, top subcategories and stores.
- **No internet:** photos wait on the phone and are read automatically when you're back online (even if you close the app in between). Saved receipts that couldn't be sent go out automatically too.
- Scan receipts **the same day**, because thermal paper fades. Put the receipt on a dark surface in good light.

## The data in the Sheet

- **Bonuri**: one row per receipt (date, store, CUI, total, payment method, who paid, account, category, source scan/manual).
- **Produse**: one row per product (name as printed and cleaned-up name, quantity, discount, total, category, subcategory). Discounts on the whole receipt are spread proportionally across products, so category totals are correct.
- **Rezumat**: automatic tables per month (categories, who paid, subcategories).

At the end of the 2–3 months, the Sheet goes straight into the detailed analysis, together with the bank statements.

## Changes

- **Categories, accounts, people**: edit `CATEGORIES`, `ACCOUNTS`, `PAYERS` at the top of `Code.gs` → publish a new version (step 3) → in the app, press **Salvează și testează conexiunea** once to load the new lists.
- **Gemini models**: by default `gemini-3.5-flash-lite` reads every receipt (fastest, large free limit, thinking `minimal`). `gemini-3.8-flash` (stronger, thinking `low`) is used (a) if the first model is unavailable, and (b) as a **second opinion** when a receipt comes back with low confidence or totals that don't add up. Override with the Script properties `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_THINKING`, `GEMINI_FALLBACK_THINKING`. No code change needed.
- **App changes** (files in `app/`): upload the new files to GitHub and increase `CACHE = 'bonuri-v1'` → `v2` in `sw.js`, so the phones pick up the new version.

## Security built in

- **Wrong PIN:** after 5 wrong attempts, access is blocked for 15 minutes (for everyone). If you lock yourselves out, run `unlockPin` in the Apps Script editor.
- **Daily limit:** at most 60 receipt readings per day for both phones together (change it with the Script property `MAX_SCANS_PER_DAY`). Manual entry still works above the limit.
- **Photos:** max 4 per receipt, max ~3 MB each, JPEG/PNG/WebP only.
- **Sheet text:** text starting with `=`, `+`, `-` or `@` is saved as plain text, never as a formula.

## Troubleshooting

| Message | Cause |
|---|---|
| `PIN greșit` | The PIN in the app doesn't match `APP_PIN` |
| `Prea multe încercări…` | 5 wrong PINs → wait 15 minutes or run `unlockPin` |
| `Limita zilnică…` | 60 readings/day reached → use Manual, or raise `MAX_SCANS_PER_DAY` |
| `Răspuns invalid…` | Wrong URL (needs `/exec`, not `/dev`) or access isn't set to **Anyone** |
| `Lipsește foaia…` | `setup()` hasn't been run |
| `Gemini … 429` | Free-tier limit reached (per minute or per day). Try again shortly |
| `Gemini … 400/404 model` | Model name changed. Set `GEMINI_MODEL` (see above) |
| Camera won't open | The app must be opened over `https://` (GitHub Pages is fine) |

**Privacy:** photos go only to Gemini for reading and are not stored anywhere. With the free tier, Google's API terms apply to what is sent; check the current terms in AI Studio.
