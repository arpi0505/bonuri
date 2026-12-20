/**
 * BONURI – backend (Google Apps Script, legat de un Google Sheet)
 *
 * - Primește poze de bonuri de la aplicație, le trimite la Gemini și întoarce textul extras.
 * - Pozele NU sunt salvate nicăieri: există doar în memorie cât durează citirea.
 * - În Sheet se scriu doar datele text (bon + produse).
 *
 * Setări necesare (Project Settings → Script properties):
 *   GEMINI_API_KEY         cheia din Google AI Studio
 *   APP_PIN                PIN-ul pe care îl introduceți în aplicație
 *   GEMINI_MODEL           (opțional) implicit: gemini-3.5-flash-lite
 *   GEMINI_FALLBACK_MODEL  (opțional) implicit: gemini-3.8-flash
 *   GEMINI_THINKING        (opțional) implicit: minimal (minimal / low / medium / high)
 *   GEMINI_FALLBACK_THINKING (opțional) implicit: low
 *   MAX_SCANS_PER_DAY      (opțional) implicit: 60 – limită de siguranță pentru citiri pe zi
 */

// ───────────────────────── Configurare ─────────────────────────

const CATEGORIES = {
  'Alimente': ['Fructe și legume', 'Carne și pește', 'Lactate și ouă', 'Pâine și panificație',
    'Cămară (paste, orez, conserve)', 'Congelate', 'Dulciuri și snacks', 'Băuturi non-alcoolice',
    'Alcool', 'Mâncare bebeluși', 'Alte alimente'],
  'Casă și curățenie': ['Produse de curățenie', 'Hârtie și consumabile', 'Obiecte mici pentru casă'],
  'Igienă și cosmetice': ['Igienă personală', 'Cosmetice'],
  'Copii': ['Scutece și șervețele', 'Haine copii', 'Jucării', 'Activități copii', 'Școală (fără manuale)'],
  'Farmacie': ['Medicamente', 'Suplimente', 'Alte produse farmacie'],
  'Mâncat în oraș': ['Restaurant', 'Fast-food', 'Cafea', 'Livrări (Glovo/Tazz)'],
  'Mașini': ['Combustibil / încărcare EV', 'Parcare', 'Spălătorie', 'Rovinietă / taxe drum', 'Piese și service'],
  'Haine și încălțăminte': ['Haine adulți', 'Încălțăminte'],
  'Casă și bricolaj': ['Bricolaj și grădină', 'Electrocasnice', 'Electronice', 'Mobilier și decor'],
  'Ieșiri și recreere': ['Excursii', 'Bilete și intrări', 'Hobby'],
  'Cadouri și ocazii': ['Cadouri', 'Sărbători'],
  'Altele': ['Garanție SGR', 'Taxe și servicii', 'Diverse']
};

const PAYERS = ['Arpi', 'Adina'];

const ACCOUNTS = ['BT Arpi', 'BT card credit Arpi', 'Salt', 'Revolut Arpi',
  'BT Adina', 'BT card credit Adina', 'Revolut Adina',
  'Space Mașini', 'Space Concediu', 'Space Manuale', 'Numerar', 'Altul'];

const PAYMENT_METHODS = ['card', 'numerar', 'mixt', 'necunoscut'];

// Modele Gemini (pot fi schimbate fără cod, din Script properties: GEMINI_MODEL / GEMINI_FALLBACK_MODEL)
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';   // cel mai rapid, limită gratuită mare
const DEFAULT_FALLBACK_MODEL = 'gemini-3.8-flash'; // mai puternic: rezervă + „a doua părere” pentru bonuri greu de citit
const DEFAULT_THINKING = 'minimal';                // gândire model principal: minimal / low / medium / high
const DEFAULT_FALLBACK_THINKING = 'low';           // gândire model de rezervă

// Securitate
const PIN_MAX_FAILS = 5;                 // după atâtea PIN-uri greșite...
const PIN_LOCK_SECONDS = 15 * 60;        // ...blocăm accesul 15 minute
const DEFAULT_MAX_SCANS_PER_DAY = 60;    // citiri Gemini pe zi (ambele telefoane la un loc)
const MAX_IMAGE_BASE64_CHARS = 4500000;  // ~3,3 MB pe poză (aplicația trimite ~0,3–1 MB)
const MAX_ITEMS_PER_RECEIPT = 200;
const MAX_TEXT_LEN = 300;

const SHEET_RECEIPTS = 'Bonuri';
const SHEET_ITEMS = 'Produse';
const SHEET_CATEGORIES = 'Categorii';
const SHEET_SUMMARY = 'Rezumat';

const RECEIPT_HEADERS = ['ID', 'Data', 'Ora', 'Luna', 'Magazin', 'CUI', 'Oraș', 'Total', 'TVA',
  'Discount total', 'Metodă plată', 'Plătit de', 'Cont', 'Categorie', 'Nr. produse', 'Sursă',
  'Încredere', 'Notă', 'Nr. bon', 'Adăugat la', 'Adăugat de'];

const ITEM_HEADERS = ['ID bon', 'Data', 'Luna', 'Magazin', 'Produs (bon)', 'Produs', 'Cantitate',
  'UM', 'Preț unitar', 'Discount', 'Total', 'Categorie', 'Subcategorie', 'Plătit de', 'Cont'];

// ───────────────────────── Intrare HTTP ─────────────────────────

function doGet() {
  return ContentService.createTextOutput('Bonuri backend funcționează.');
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const auth = checkPin_(req.pin);
    if (!auth.ok) return json_({ ok: false, error: auth.error, auth: false });
    switch (req.action) {
      case 'ping':    return json_({ ok: true, config: publicConfig_() });
      case 'scan':    return json_({ ok: true, data: scan_(req.images) });
      case 'save':    return json_(save_(req.receipt, !!req.force));
      case 'recent':  return json_({ ok: true, items: recent_(req.limit || 50) });
      case 'receipt': return json_(Object.assign({ ok: true }, getReceipt_(req.id)));
      case 'delete':  return json_(delete_(req.id));
      case 'summary': return json_({ ok: true, data: summary_(req.month) });
      default:        return json_({ ok: false, error: 'Acțiune necunoscută: ' + req.action });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function publicConfig_() {
  return { categories: CATEGORIES, payers: PAYERS, accounts: ACCOUNTS, paymentMethods: PAYMENT_METHODS };
}

// ───────────────────────── Citire bon cu Gemini ─────────────────────────

function scan_(images) {
  if (!images || !images.length) throw new Error('Nu am primit nicio poză.');
  if (images.length > 4) throw new Error('Maximum 4 poze pentru un bon.');
  images.forEach(function (img) {
    if (!img || typeof img.data !== 'string' || !img.data.length) throw new Error('Poză invalidă.');
    if (img.data.length > MAX_IMAGE_BASE64_CHARS) throw new Error('Poza e prea mare.');
    if (['image/jpeg', 'image/png', 'image/webp'].indexOf(img.mimeType || 'image/jpeg') < 0) throw new Error('Format de poză neacceptat.');
  });
  countScan_(); // limită zilnică – oprește abuzul / consumul cotei Gemini

  const t0 = Date.now();
  const key = prop_('GEMINI_API_KEY');
  const models = [prop_('GEMINI_MODEL', DEFAULT_MODEL), prop_('GEMINI_FALLBACK_MODEL', DEFAULT_FALLBACK_MODEL)];
  const levels = [prop_('GEMINI_THINKING', DEFAULT_THINKING), prop_('GEMINI_FALLBACK_THINKING', DEFAULT_FALLBACK_THINKING)];

  const parts = [{ text: buildPrompt_() }];
  images.forEach(function (img) {
    parts.push({ inline_data: { mime_type: img.mimeType || 'image/jpeg', data: img.data } });
  });
  const body = {
    contents: [{ role: 'user', parts: parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: buildSchema_()
      // thinkingConfig se adaugă per model în callModel_ (gândire redusă = răspuns mult mai rapid)
    }
  };

  // 1) modelul principal (rapid); dacă e indisponibil, modelul de rezervă
  let first = null, lastError = '';
  for (let m = 0; m < models.length && !first; m++) {
    try { first = callModel_(models[m], body, key, levels[m]); }
    catch (e) { lastError = e.message; if (!e.skip) throw e; }
  }
  if (!first) throw new Error(lastError || 'Nu am putut citi bonul.');

  // 2) „a doua părere”: dacă bonul pare greu de citit, îl recitim cu modelul de rezervă (mai puternic)
  let best = first, escalated = false;
  if (first.model === models[0] && models[1] && models[1] !== models[0] && needsSecondOpinion_(first.data)) {
    try {
      const second = callModel_(models[1], body, key, levels[1]);
      escalated = true;
      if (score_(second.data) >= score_(first.data)) best = second;
    } catch (e) { /* păstrăm primul rezultat */ }
  }

  const data = best.data;
  data.model = best.model;
  data.timing = { server_ms: Date.now() - t0, gemini_ms: first.ms + (escalated && best !== first ? best.ms : 0),
    model: best.model, escalated: escalated };
  return data;
}

/** Un apel Gemini cu reîncercări. Aruncă eroare cu .skip=true dacă merită încercat alt model. */
function callModel_(model, body, key, thinkingLevel) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let reqBody = JSON.parse(JSON.stringify(body)), lastError = '';
  if (thinkingLevel) reqBody.generationConfig.thinkingConfig = { thinkingLevel: thinkingLevel };
  for (let attempt = 0; attempt < 3; attempt++) {
    const t = Date.now();
    const res = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json',
      headers: { 'x-goog-api-key': key }, payload: JSON.stringify(reqBody), muteHttpExceptions: true });
    const ms = Date.now() - t;
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code === 200) {
      const out = JSON.parse(text);
      const cand = (out.candidates || [])[0];
      const raw = ((cand && cand.content && cand.content.parts) || []).map(function (p) { return p.text || ''; }).join('');
      if (!raw) { const e0 = new Error('Răspuns gol de la ' + model); e0.skip = true; throw e0; }
      return { model: model, ms: ms, data: normalizeScan_(JSON.parse(raw)) };
    }
    lastError = 'Gemini (' + model + ') a răspuns ' + code + ': ' + shortError_(text);
    // modelul nu acceptă setarea de gândire → reîncercăm fără ea
    if (code === 400 && /thinking/i.test(text) && reqBody.generationConfig.thinkingConfig) {
      reqBody = JSON.parse(JSON.stringify(reqBody));
      delete reqBody.generationConfig.thinkingConfig;
      continue;
    }
    if ((code === 429 || code >= 500) && attempt === 0) { Utilities.sleep(1000); continue; }
    const err = new Error(lastError);
    err.skip = code === 429 || code >= 500 || code === 404 || code === 403;
    throw err;
  }
  const e = new Error(lastError); e.skip = true; throw e;
}

function sumDiff_(d) {
  const sum = (d.items || []).reduce(function (s, it) { return s + (Number(it.total) || 0); }, 0);
  return Math.abs(round2_(sum - (d.discounts_total || 0) - (d.total || 0)));
}
function needsSecondOpinion_(d) { return d.is_receipt && (d.confidence === 'scăzută' || sumDiff_(d) > 0.05); }
function score_(d) {
  const conf = { 'ridicată': 3, 'medie': 2, 'scăzută': 1 }[d.confidence] || 0;
  return (d.is_receipt ? 10 : 0) + (sumDiff_(d) <= 0.05 ? 5 : 0) + conf;
}

function buildPrompt_() {
  return [
    'Extract data from a Romanian fiscal receipt ("bon fiscal"), invoice, online order or receipt screenshot.',
    'Several images = consecutive parts of THE SAME receipt; merge them without duplicating overlapping lines.',
    'Not a receipt → is_receipt=false, items empty.',
    '',
    'Rules:',
    '- date: YYYY-MM-DD (printed as DD.MM.YYYY). total: amount on the TOTAL line.',
    '- payment_method: card, numerar (cash), mixt or necunoscut.',
    '- store_name: commercial name (Kaufland, Lidl, Mega Image, OMV...). cui: store CIF/CUI digits only, no "RO".',
    '- items: one entry per product. "2 BUC x 4,50" / "0,542 KG x 12,99" lines belong to the adjacent product: set quantity, unit (buc, kg, l) and unit_price.',
    '- Discount lines (DISCOUNT, REDUCERE, Lidl Plus, negative amount under a product) belong to the product above: positive "discount", item "total" = price after discount. No separate items for them.',
    '- Whole-receipt discount → discounts_total.',
    '- Same product on several lines at the same unit price → ONE item with summed quantity, discount and total.',
    '- Ignore SUBTOTAL, TOTAL, TVA, CARD, NUMERAR, REST, header and footer.',
    '- Bottle deposit (GARANTIE, SGR) → item with category "Altele", subcategory "Garanție SGR"; returned-bottle voucher → negative total.',
    '- name: short readable Romanian product name, abbreviations expanded, brand kept ("LAPTE ZUZU 1.5% 1L" → "Lapte Zuzu 1,5% 1L").',
    '- Each item gets category + subcategory from the list below. Fuel → Mașini / Combustibil / încărcare EV. Diapers, kids clothes, toys → Copii. Restaurant/café → Mâncat în oraș.',
    '- category: the receipt category with the largest share of the total.',
    '- Numbers as JSON numbers. Item totals minus discounts_total must equal total.',
    '- confidence: "ridicată" only if every line and price was clearly legible and the sum matches; "medie" if anything was guessed; "scăzută" if faded/blurry.',
    '- notes: short Romanian note only if something is uncertain, else empty.',
    '',
    'Categories (JSON): ' + JSON.stringify(CATEGORIES)
  ].join('\n');
}

function buildSchema_() {
  const cats = Object.keys(CATEGORIES);
  const subs = [];
  cats.forEach(function (c) { CATEGORIES[c].forEach(function (s) { if (subs.indexOf(s) < 0) subs.push(s); }); });
  return {
    type: 'OBJECT',
    properties: {
      is_receipt: { type: 'BOOLEAN' },
      store_name: { type: 'STRING' },
      cui: { type: 'STRING', nullable: true },
      date: { type: 'STRING', nullable: true },
      total: { type: 'NUMBER' },
      discounts_total: { type: 'NUMBER', nullable: true },
      payment_method: { type: 'STRING', enum: PAYMENT_METHODS },
      category: { type: 'STRING', enum: cats },
      items: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING' },
            quantity: { type: 'NUMBER' },
            unit: { type: 'STRING', nullable: true },
            unit_price: { type: 'NUMBER', nullable: true },
            discount: { type: 'NUMBER', nullable: true },
            total: { type: 'NUMBER' },
            category: { type: 'STRING', enum: cats },
            subcategory: { type: 'STRING', enum: subs }
          },
          required: ['name', 'quantity', 'total', 'category', 'subcategory']
        }
      },
      confidence: { type: 'STRING', enum: ['ridicată', 'medie', 'scăzută'] },
      notes: { type: 'STRING', nullable: true }
    },
    required: ['is_receipt', 'store_name', 'total', 'payment_method', 'category', 'items', 'confidence']
  };
}

function normalizeScan_(d) {
  d = d || {};
  const items = mergeItems_((d.items || []).map(function (it) {
    const fixed = fixCategory_(it.category, it.subcategory);
    const name = String(it.name || it.name_clean || it.name_raw || '');
    return {
      name_raw: name,
      name_clean: name,
      quantity: num_(it.quantity, 1, 3) || 1,
      unit: it.unit || '',
      unit_price: num_(it.unit_price, null),
      discount: num_(it.discount, 0),
      total: num_(it.total, 0),
      category: fixed[0],
      subcategory: fixed[1]
    };
  }));
  return {
    is_receipt: d.is_receipt !== false,
    store_name: String(d.store_name || ''),
    cui: String(d.cui || '').replace(/\D/g, ''),
    city: '',
    date: normDate_(d.date),
    time: '',
    receipt_number: '',
    total: num_(d.total, 0),
    vat_total: 0,
    discounts_total: num_(d.discounts_total, 0),
    payment_method: PAYMENT_METHODS.indexOf(d.payment_method) >= 0 ? d.payment_method : 'necunoscut',
    category: hasCat_(d.category) ? d.category : dominantCategory_(items),
    items: items,
    confidence: d.confidence || 'medie',
    notes: d.notes || ''
  };
}

/**
 * Unește produsele identice (același text pe bon, aceeași categorie și același preț unitar)
 * într-o singură linie, cu cantitatea, discountul și totalul adunate.
 */
function mergeItems_(items) {
  const out = [], index = {};
  items.forEach(function (it) {
    const qty = it.quantity || 1;
    const unitGross = it.unit_price != null ? it.unit_price : round2_((it.total + (it.discount || 0)) / qty);
    const key = [String(it.name_raw || it.name_clean).trim().toLowerCase(), it.category, it.subcategory, unitGross].join('|');
    const prev = index[key];
    if (prev) {
      prev.quantity = Math.round((prev.quantity + qty) * 1000) / 1000;
      prev.discount = round2_((prev.discount || 0) + (it.discount || 0));
      prev.total = round2_(prev.total + it.total);
    } else {
      const copy = Object.assign({}, it);
      if (copy.unit_price == null) copy.unit_price = unitGross;
      index[key] = copy;
      out.push(copy);
    }
  });
  return out;
}

function hasCat_(c) { return Object.prototype.hasOwnProperty.call(CATEGORIES, c); }

function fixCategory_(cat, sub) {
  if (!hasCat_(cat)) {
    // găsește categoria după subcategorie
    const found = Object.keys(CATEGORIES).filter(function (c) { return CATEGORIES[c].indexOf(sub) >= 0; })[0];
    if (found) return [found, sub];
    return ['Altele', 'Diverse'];
  }
  const list = CATEGORIES[cat];
  return [cat, list.indexOf(sub) >= 0 ? sub : list[list.length - 1]];
}

function dominantCategory_(items) {
  const sums = {};
  (items || []).forEach(function (it) { sums[it.category] = (sums[it.category] || 0) + (Number(it.total) || 0); });
  let best = 'Altele', max = -Infinity;
  Object.keys(sums).forEach(function (c) { if (sums[c] > max) { max = sums[c]; best = c; } });
  return best;
}

// ───────────────────────── Salvare ─────────────────────────

function save_(r, force) {
  if (!r) throw new Error('Lipsesc datele bonului.');
  if (!r.items || !r.items.length) throw new Error('Bonul nu are niciun produs.');
  if (r.items.length > MAX_ITEMS_PER_RECEIPT) throw new Error('Prea multe produse pe un bon.');
  const id = String(r.id || Utilities.getUuid());
  const total = num_(r.total, 0);
  const dateObj = parseDate_(r.date);
  const dateStr = fmtDate_(dateObj);
  const month = dateStr.slice(0, 7);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_(SHEET_RECEIPTS);
    const itemsSh = sheet_(SHEET_ITEMS);
    const last = sh.getLastRow();
    const existing = last > 1 ? sh.getRange(2, 1, last - 1, 8).getValues() : [];

    // Deja salvat (reîncercare din coada offline) → nu dublăm.
    for (let i = 0; i < existing.length; i++) {
      if (String(existing[i][0]) === id) return { ok: true, id: id, already: true };
    }

    // Posibil duplicat: aceeași zi, același total, același magazin sau CUI.
    if (!force) {
      const store = String(r.store || '').trim().toLowerCase();
      const cui = String(r.cui || '').trim();
      for (let i = 0; i < existing.length; i++) {
        const row = existing[i];
        const sameDay = fmtDate_(row[1]) === dateStr;
        const sameTotal = Math.abs(Number(row[7]) - total) < 0.01;
        const sameStore = (store && String(row[4]).trim().toLowerCase() === store) || (cui && String(row[5]) === cui);
        if (sameDay && sameTotal && sameStore) {
          return { ok: false, duplicate: true,
            error: 'Există deja un bon de la ' + row[4] + ' din ' + dateStr + ' cu totalul ' + total + ' lei.' };
        }
      }
    }

    const items = r.items.map(function (it) {
      const fixed = fixCategory_(it.category, it.subcategory);
      return { raw: txt_(it.name_raw || it.name_clean), name: txt_(it.name_clean || it.name_raw),
        qty: num_(it.quantity, 1, 3) || 1, unit: txt_(it.unit), unitPrice: num_(it.unit_price, ''),
        discount: num_(it.discount, 0), total: num_(it.total, 0), category: fixed[0], subcategory: fixed[1] };
    });

    // Discount pe tot bonul: îl împărțim proporțional pe produse, ca totalurile pe categorii să fie corecte.
    const discountsTotal = num_(r.discounts_total, 0);
    const itemsSum = items.reduce(function (s, it) { return s + it.total; }, 0);
    const diff = Math.round((itemsSum - total) * 100) / 100;
    if (discountsTotal > 0 && itemsSum > 0 && Math.abs(diff - discountsTotal) < 0.05) {
      let remaining = diff;
      items.forEach(function (it, idx) {
        const share = idx === items.length - 1 ? remaining : Math.round(diff * (it.total / itemsSum) * 100) / 100;
        it.total = Math.round((it.total - share) * 100) / 100;
        it.discount = Math.round((it.discount + share) * 100) / 100;
        remaining = Math.round((remaining - share) * 100) / 100;
      });
    }

    const payer = txt_(r.payer);
    const account = txt_(r.account);
    const category = hasCat_(r.category) ? r.category : dominantCategory_(items);

    const store = txt_(r.store);
    sh.appendRow([txt_(id), dateObj, txt_(r.time), month, store, txt_(r.cui),
      txt_(r.city), total, num_(r.vat_total, ''), discountsTotal || '', txt_(r.payment_method),
      payer, account, category, items.length, txt_(r.source || 'scanare'), txt_(r.confidence),
      txt_(r.note), txt_(r.receipt_number), new Date(), txt_(r.added_by)]);

    const rows = items.map(function (it) {
      return [txt_(id), dateObj, month, store, it.raw, it.name, it.qty, it.unit, it.unitPrice,
        it.discount || '', it.total, it.category, it.subcategory, payer, account];
    });
    itemsSh.getRange(itemsSh.getLastRow() + 1, 1, rows.length, ITEM_HEADERS.length).setValues(rows);

    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

// ───────────────────────── Citire / ștergere ─────────────────────────

function recent_(limit) {
  const sh = sheet_(SHEET_RECEIPTS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const n = Math.min(limit, last - 1);
  const rows = sh.getRange(last - n + 1, 1, n, RECEIPT_HEADERS.length).getValues();
  return rows.reverse().map(receiptFromRow_);
}

function receiptFromRow_(row) {
  return { id: String(row[0]), date: fmtDate_(row[1]), time: String(row[2]), store: String(row[4]),
    cui: String(row[5]), total: Number(row[7]) || 0, payment_method: String(row[10]), payer: String(row[11]),
    account: String(row[12]), category: String(row[13]), itemsCount: Number(row[14]) || 0,
    source: String(row[15]), note: String(row[17]), added_by: String(row[20]) };
}

function getReceipt_(id) {
  if (!id) throw new Error('Lipsește ID-ul.');
  const sh = sheet_(SHEET_RECEIPTS);
  const last = sh.getLastRow();
  const rows = last > 1 ? sh.getRange(2, 1, last - 1, RECEIPT_HEADERS.length).getValues() : [];
  const row = rows.filter(function (r) { return String(r[0]) === String(id); })[0];
  if (!row) throw new Error('Bonul nu mai există.');
  const itemsSh = sheet_(SHEET_ITEMS);
  const lastI = itemsSh.getLastRow();
  const itemRows = lastI > 1 ? itemsSh.getRange(2, 1, lastI - 1, ITEM_HEADERS.length).getValues() : [];
  const items = itemRows.filter(function (r) { return String(r[0]) === String(id); }).map(function (r) {
    return { name_raw: String(r[4]), name_clean: String(r[5]), quantity: Number(r[6]) || 1, unit: String(r[7]),
      unit_price: r[8] === '' ? null : Number(r[8]), discount: Number(r[9]) || 0, total: Number(r[10]) || 0,
      category: String(r[11]), subcategory: String(r[12]) };
  });
  return { receipt: receiptFromRow_(row), items: items };
}

function delete_(id) {
  if (!id) throw new Error('Lipsește ID-ul.');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    let removed = 0;
    [SHEET_ITEMS, SHEET_RECEIPTS].forEach(function (name) {
      const sh = sheet_(name);
      const last = sh.getLastRow();
      if (last < 2) return;
      const ids = sh.getRange(2, 1, last - 1, 1).getValues();
      for (let i = ids.length - 1; i >= 0; i--) {
        if (String(ids[i][0]) === String(id)) { sh.deleteRow(i + 2); removed++; }
      }
    });
    return { ok: true, removed: removed };
  } finally {
    lock.releaseLock();
  }
}

// ───────────────────────── Rezumat lunar ─────────────────────────

function summary_(month) {
  month = /^\d{4}-\d{2}$/.test(month || '') ? month : fmtDate_(new Date()).slice(0, 7);
  const itemsSh = sheet_(SHEET_ITEMS);
  const lastI = itemsSh.getLastRow();
  const rows = lastI > 1 ? itemsSh.getRange(2, 1, lastI - 1, ITEM_HEADERS.length).getValues() : [];

  const byCat = {}, bySub = {}, byPayer = {}, byStore = {}, receiptIds = {};
  let total = 0;
  rows.forEach(function (r) {
    if (fmtDate_(r[1]).slice(0, 7) !== month) return;
    const v = Number(r[10]) || 0;
    total += v;
    receiptIds[r[0]] = true;
    add_(byCat, r[11] || 'Altele', v);
    add_(bySub, (r[11] || 'Altele') + ' › ' + (r[12] || 'Diverse'), v);
    add_(byPayer, r[13] || '—', v);
    add_(byStore, r[3] || '—', v);
  });
  return {
    month: month,
    total: round2_(total),
    receipts: Object.keys(receiptIds).length,
    byCategory: toList_(byCat),
    bySubcategory: toList_(bySub).slice(0, 15),
    byPayer: toList_(byPayer),
    byStore: toList_(byStore).slice(0, 10)
  };
}

function add_(obj, k, v) { obj[k] = (obj[k] || 0) + v; }
function toList_(obj) {
  return Object.keys(obj).map(function (k) { return { name: k, total: round2_(obj[k]) }; })
    .sort(function (a, b) { return b.total - a.total; });
}

// ───────────────────────── Setup (rulați o dată din editor) ─────────────────────────

function setup() {
  const ss = ss_();
  ss.setSpreadsheetTimeZone('Europe/Bucharest');

  const receipts = ensureSheet_(SHEET_RECEIPTS, RECEIPT_HEADERS);
  receipts.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  receipts.getRange('C:D').setNumberFormat('@');
  receipts.getRange('H:J').setNumberFormat('0.00');
  receipts.getRange('T:T').setNumberFormat('yyyy-mm-dd hh:mm');

  const items = ensureSheet_(SHEET_ITEMS, ITEM_HEADERS);
  items.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  items.getRange('C:C').setNumberFormat('@');
  items.getRange('I:K').setNumberFormat('0.00');

  // Lista de categorii, pentru referință
  const cats = ensureSheet_(SHEET_CATEGORIES, ['Categorie', 'Subcategorie']);
  if (cats.getLastRow() > 1) cats.getRange(2, 1, cats.getLastRow() - 1, 2).clearContent();
  const catRows = [];
  Object.keys(CATEGORIES).forEach(function (c) { CATEGORIES[c].forEach(function (s) { catRows.push([c, s]); }); });
  cats.getRange(2, 1, catRows.length, 2).setValues(catRows);

  // Rezumat cu formule (pe lună)
  let sum = ss.getSheetByName(SHEET_SUMMARY);
  if (!sum) sum = ss.insertSheet(SHEET_SUMMARY);
  sum.clear();
  sum.getRange('A1').setValue('Cheltuieli pe categorie și lună (lei)').setFontWeight('bold');
  sum.getRange('A2').setFormula('=IFERROR(QUERY(Produse!A:O,"select L, sum(K) where L is not null group by L pivot C label sum(K) \'\'",1),"Încă nu sunt date")');
  sum.getRange('A18').setValue('Cine a plătit').setFontWeight('bold');
  sum.getRange('A19').setFormula('=IFERROR(QUERY(Produse!A:O,"select N, sum(K) where N is not null group by N pivot C label sum(K) \'\'",1),"")');
  sum.getRange('A24').setValue('Pe subcategorii').setFontWeight('bold');
  sum.getRange('A25').setFormula('=IFERROR(QUERY(Produse!A:O,"select L, M, sum(K) where M is not null group by L, M pivot C label sum(K) \'\'",1),"")');

  const def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Foaie1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);

  Logger.log('Setup gata.');
}

function ensureSheet_(name, headers) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e6f2f0');
  sh.setFrozenRows(1);
  return sh;
}

/** Test rapid din editor: verifică dacă cheia Gemini și modelele funcționează. */
function testGemini() {
  const key = prop_('GEMINI_API_KEY');
  [prop_('GEMINI_MODEL', DEFAULT_MODEL), prop_('GEMINI_FALLBACK_MODEL', DEFAULT_FALLBACK_MODEL)].forEach(function (model) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ parts: [{ text: 'Răspunde doar cu: OK' }] }] })
    });
    Logger.log(model + ' → ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
  });
}

// ───────────────────────── Utilitare ─────────────────────────

// ───────────────────────── Securitate ─────────────────────────

/** Verifică PIN-ul; după PIN_MAX_FAILS încercări greșite blochează accesul PIN_LOCK_SECONDS. */
function checkPin_(pin) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pin_fails') || 0);
  if (fails >= PIN_MAX_FAILS) {
    return { ok: false, error: 'Prea multe încercări cu PIN greșit. Acces blocat temporar (15 minute).' };
  }
  if (pin && String(pin) === prop_('APP_PIN')) {
    if (fails) cache.remove('pin_fails');
    return { ok: true };
  }
  cache.put('pin_fails', String(fails + 1), PIN_LOCK_SECONDS);
  Utilities.sleep(1000); // încetinește încercările repetate
  return { ok: false, error: 'PIN greșit.' };
}

/** Numără citirile Gemini pe zi și refuză peste limită. */
function countScan_() {
  const max = Number(prop_('MAX_SCANS_PER_DAY', String(DEFAULT_MAX_SCANS_PER_DAY))) || DEFAULT_MAX_SCANS_PER_DAY;
  const key = 'scans_' + Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const n = Number(props.getProperty(key) || 0);
    if (n >= max) throw new Error('Limita zilnică de ' + max + ' citiri a fost atinsă. Poți introduce bonul manual sau mâine.');
    props.setProperty(key, String(n + 1));
    // curăță contoarele zilelor trecute
    Object.keys(props.getProperties()).forEach(function (k) {
      if (k.indexOf('scans_') === 0 && k !== key) props.deleteProperty(k);
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Text sigur pentru Sheet: scurtat și neinterpretat ca formulă.
 * Textele care încep cu = + - @ (sau tab / enter) primesc un apostrof în față –
 * Sheets le afișează ca text simplu, fără apostrof.
 */
function txt_(v) {
  let s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_TEXT_LEN);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

/** Deblocare manuală din editor, dacă v-ați blocat singuri. */
function unlockPin() {
  CacheService.getScriptCache().remove('pin_fails');
  Logger.log('PIN deblocat.');
}

// ───────────────────────── Utilitare (continuare) ─────────────────────────

function prop_(k, def) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  if (v && String(v).trim()) return String(v).trim();
  if (def !== undefined) return def;
  throw new Error('Lipsește setarea ' + k + ' (Project Settings → Script properties).');
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Lipsește foaia "' + name + '". Rulați funcția setup() din editor.');
  return sh;
}

function num_(v, def, decimals) {
  if (v === null || v === undefined || v === '') return def === undefined ? 0 : def;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  if (!isFinite(n)) return def === undefined ? 0 : def;
  const f = Math.pow(10, decimals === undefined ? 2 : decimals);
  return Math.round(n * f) / f;
}

function round2_(n) { return Math.round(n * 100) / 100; }

function tz_() { return ss_().getSpreadsheetTimeZone() || 'Europe/Bucharest'; }

function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  return String(v || '').slice(0, 10);
}

function parseDate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0); // ora 12 evită decalaje de fus orar
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
}

function normDate_(s) {
  s = String(s || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/.exec(s); // DD.MM.YYYY
  if (!m) return '';
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
}

function shortError_(text) {
  try { const j = JSON.parse(text); return (j.error && j.error.message) || text.slice(0, 200); }
  catch (e) { return String(text).slice(0, 200); }
}
