'use strict';

/* ───────────── Configurare implicită (se actualizează din backend la „Testează conexiunea”) ───────────── */
const DEFAULT_CONFIG = {
  categories: {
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
  },
  payers: ['Arpi', 'Adina'],
  accounts: ['BT Arpi', 'BT card credit Arpi', 'Salt', 'Revolut Arpi', 'BT Adina', 'BT card credit Adina',
    'Revolut Adina', 'Space Mașini', 'Space Concediu', 'Space Manuale', 'Numerar', 'Altul'],
  paymentMethods: ['card', 'numerar', 'mixt', 'necunoscut']
};

/* ───────────── Utilitare ───────────── */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Memoria telefonului e plină.'); } }
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
const lei = (n) => (Number(n) || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' lei';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
const opts = (list, sel) => list.map((v) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');

let toastTimer;
function toast(msg, ms = 3000) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function busy(on, text) { $('#overlay').hidden = !on; if (text) $('#overlayText').textContent = text; }

/* ───────────── Stare ───────────── */
const state = {
  settings: LS.get('settings', { url: '', pin: '', user: '', account: '' }),
  config: LS.get('config', DEFAULT_CONFIG),
  photos: [],          // [{mimeType, data(base64), preview(objectURL)}] – doar în memorie
  draft: null,         // bonul citit, în curs de verificare
  catTouched: false
};
const cfg = () => state.config || DEFAULT_CONFIG;
const catNames = () => Object.keys(cfg().categories);
const subsOf = (c) => cfg().categories[c] || ['Diverse'];

/* ───────────── API ───────────── */
class NetError extends Error {}
async function api(action, payload = {}) {
  const { url, pin } = state.settings;
  if (!url || !pin) { showView('settings'); throw new Error('Completează mai întâi adresa backend-ului și PIN-ul.'); }
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // fără preflight CORS
      body: JSON.stringify(Object.assign({ action, pin }, payload))
    });
  } catch (e) { throw new NetError('Fără conexiune la internet.'); }
  if (!res.ok) throw new NetError('Serverul a răspuns ' + res.status);
  let data;
  try { data = await res.json(); } catch (e) { throw new Error('Răspuns invalid. Verifică adresa /exec și publicarea ca „Anyone”.'); }
  if (!data.ok) { const err = new Error(data.error || 'Eroare'); err.data = data; throw err; }
  return data;
}

/* ───────────── Navigare ───────────── */
function showView(name) {
  $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + name; });
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'history') loadHistory();
  if (name === 'summary') loadSummary();
  if (name === 'settings') renderSettings();
  if (name === 'manual') renderManual();
  window.scrollTo(0, 0);
}

/* ───────────── Poze ───────────── */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Nu pot deschide poza.')); };
    img.src = url;
  });
}

async function resizeToJpeg(file) {
  const { img, url } = await loadImage(file);
  const MAX = 2400; // latura lungă – suficient pentru text, mic pentru trimis
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return { mimeType: 'image/jpeg', data: dataUrl.split(',')[1], preview: url };
}

async function addFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  busy(true, 'Pregătesc poza…');
  try {
    for (const f of list) {
      if (state.photos.length >= 4) { toast('Maximum 4 poze pentru un bon.'); break; }
      state.photos.push(await resizeToJpeg(f));
    }
  } catch (e) { toast(e.message); }
  busy(false);
  renderThumbs();
}

function clearPhotos() {
  state.photos.forEach((p) => p.preview && URL.revokeObjectURL(p.preview));
  state.photos = [];
  renderThumbs();
}

function renderThumbs() {
  const box = $('#thumbs');
  box.innerHTML = state.photos.map((p, i) =>
    `<div class="thumb"><img src="${p.preview}" alt="poza ${i + 1}"><button type="button" data-rm="${i}" aria-label="Șterge">×</button></div>`).join('');
  const has = state.photos.length > 0;
  $('#btnRead').hidden = !has;
  $('#btnLater').hidden = !has || navigator.onLine;
  $('label.btn.big:first-child').firstChild.textContent = has ? '📷 Încă o poză ' : '📷 Fă poză ';
}

/* ───────────── Citire bon ───────────── */
async function readReceipt() {
  if (!state.photos.length) return;
  if (!navigator.onLine) { toast('Ești offline. Păstrează bonul pe telefon și citește-l mai târziu.'); renderThumbs(); return; }
  busy(true, 'Citesc bonul… (5–20 secunde)');
  try {
    const images = state.photos.map((p) => ({ mimeType: p.mimeType, data: p.data }));
    const { data } = await api('scan', { images });
    busy(false);
    if (!data.is_receipt) { toast('Nu pare a fi un bon. Încearcă o poză mai clară.', 4000); return; }
    clearPhotos(); // pozele dispar din memorie imediat după citire
    if (state.pendingScanId) { await idbDelete(state.pendingScanId); state.pendingScanId = null; refreshQueueBanner(); }
    openReview(data);
  } catch (e) {
    busy(false);
    if (e instanceof NetError) toast('Fără internet. Poți păstra bonul pe telefon.', 4000);
    else toast(e.message, 5000);
    renderThumbs();
  }
}

/* ───────────── Verificare bon (review) ───────────── */
function openReview(data) {
  state.draft = {
    id: uuid(),
    store: data.store_name || '', cui: data.cui || '', city: data.city || '',
    date: data.date || today(), time: data.time || '', receipt_number: data.receipt_number || '',
    total: data.total || 0, vat_total: data.vat_total || 0, discounts_total: data.discounts_total || 0,
    payment_method: data.payment_method || 'necunoscut',
    payer: state.settings.user || cfg().payers[0], account: state.settings.account || '',
    category: data.category || 'Altele', confidence: data.confidence || '', notes: data.notes || '', model: data.model || '',
    note: '', source: 'scanare',
    items: (data.items || []).map((it) => Object.assign({}, it))
  };
  state.catTouched = false;
  $('#scanStart').hidden = true;
  $('#review').hidden = false;
  renderReview();
}

function renderReview() {
  const d = state.draft;
  const c = cfg();
  const conf = d.confidence ? `<span class="badge ${d.confidence === 'ridicată' ? 'ok' : d.confidence === 'medie' ? 'mid' : 'low'}">încredere ${esc(d.confidence)}</span>` : '';
  $('#review').innerHTML = `
    <div class="card">
      <div class="row-between"><h2>Verifică bonul</h2>${conf}</div>
      ${d.notes ? `<p class="hint warn">${esc(d.notes)}</p>` : ''}
      <label>Magazin<input data-f="store" value="${esc(d.store)}"></label>
      <div class="grid2">
        <label>Data<input data-f="date" type="date" value="${esc(d.date)}"></label>
        <label>Ora<input data-f="time" value="${esc(d.time)}" placeholder="hh:mm"></label>
      </div>
      <div class="grid2">
        <label>Total (lei)<input data-f="total" inputmode="decimal" value="${esc(d.total)}"></label>
        <label>Plată<select data-f="payment_method">${opts(c.paymentMethods, d.payment_method)}</select></label>
      </div>
      <div class="grid2">
        <label>Plătit de<select data-f="payer">${opts(c.payers, d.payer)}</select></label>
        <label>Cont<select data-f="account"><option value="">—</option>${opts(c.accounts, d.account)}</select></label>
      </div>
      <label>Categorie bon<select data-f="category">${opts(catNames(), d.category)}</select></label>
      <label>Notă<input data-f="note" value="${esc(d.note)}" placeholder="opțional"></label>
    </div>

    <div class="card">
      <div class="row-between"><h2>Produse (${d.items.length})</h2><button type="button" class="btn small secondary" id="btnAddItem">+ Produs</button></div>
      <div id="itemsBox">${d.items.map(itemHtml).join('')}</div>
      <div id="sumCheck" class="sumcheck"></div>
    </div>

    <div class="btn-row sticky-actions">
      <button type="button" class="btn secondary" id="btnCancelReview">Renunță</button>
      <button type="submit" class="btn primary">Salvează</button>
    </div>`;
  updateSumCheck();
}

function itemHtml(it, i) {
  return `<div class="item" data-i="${i}">
    <div class="item-top">
      <input data-it="name_clean" value="${esc(it.name_clean)}" aria-label="Produs">
      <button type="button" class="icon-btn rm" data-rmitem="${i}" aria-label="Șterge produsul">🗑️</button>
    </div>
    ${it.name_raw && it.name_raw !== it.name_clean ? `<div class="raw">${esc(it.name_raw)}</div>` : ''}
    <div class="grid3">
      <label>Cant.<input data-it="quantity" inputmode="decimal" value="${esc(it.quantity)}"></label>
      <label>Discount<input data-it="discount" inputmode="decimal" value="${esc(it.discount || 0)}"></label>
      <label>Total<input data-it="total" inputmode="decimal" value="${esc(it.total)}"></label>
    </div>
    <div class="grid2">
      <select data-it="category" aria-label="Categorie">${opts(catNames(), it.category)}</select>
      <select data-it="subcategory" aria-label="Subcategorie">${opts(subsOf(it.category), it.subcategory)}</select>
    </div>
  </div>`;
}

function dominantCategory(items) {
  const sums = {};
  items.forEach((it) => { sums[it.category] = (sums[it.category] || 0) + parseNum(it.total); });
  return Object.keys(sums).sort((a, b) => sums[b] - sums[a])[0] || 'Altele';
}

function updateSumCheck() {
  const d = state.draft;
  const sum = r2(d.items.reduce((s, it) => s + parseNum(it.total), 0));
  const total = parseNum(d.total);
  const disc = parseNum(d.discounts_total);
  const diff = r2(sum - disc - total);
  const ok = Math.abs(diff) < 0.06;
  $('#sumCheck').className = 'sumcheck ' + (ok ? 'ok' : 'bad');
  $('#sumCheck').innerHTML = `Suma produselor: <b>${lei(sum)}</b>${disc ? ` − discount bon ${lei(disc)}` : ''} · Total bon: <b>${lei(total)}</b>` +
    (ok ? ' ✓' : `<br>Diferență ${lei(diff)} – verifică prețurile.`);
  if (!state.catTouched && d.items.length) {
    d.category = dominantCategory(d.items);
    const sel = $('#review [data-f="category"]'); if (sel) sel.value = d.category;
  }
}

function onReviewInput(e) {
  const t = e.target;
  const d = state.draft; if (!d) return;
  if (t.dataset.f) {
    d[t.dataset.f] = t.value;
    if (t.dataset.f === 'category') state.catTouched = true;
    if (t.dataset.f === 'total') updateSumCheck();
    return;
  }
  if (t.dataset.it) {
    const row = t.closest('.item'); const i = Number(row.dataset.i); const it = d.items[i];
    it[t.dataset.it] = t.value;
    if (t.dataset.it === 'category') {
      const subSel = $('[data-it="subcategory"]', row);
      subSel.innerHTML = opts(subsOf(t.value), subsOf(t.value)[0]);
      it.subcategory = subSel.value;
    }
    if (['total', 'category'].includes(t.dataset.it)) updateSumCheck();
  }
}

function onReviewClick(e) {
  const t = e.target.closest('button'); if (!t) return;
  const d = state.draft;
  if (t.id === 'btnAddItem') {
    d.items.push({ name_raw: '', name_clean: '', quantity: 1, discount: 0, total: 0, category: d.category || 'Alimente', subcategory: subsOf(d.category || 'Alimente')[0] });
    renderReview();
    const items = $$('#itemsBox .item'); const last = items[items.length - 1];
    if (last) { last.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('[data-it="name_clean"]', last).focus(); }
  } else if (t.dataset.rmitem !== undefined) {
    d.items.splice(Number(t.dataset.rmitem), 1); renderReview();
  } else if (t.id === 'btnCancelReview') {
    if (confirm('Renunți la acest bon? Datele citite se pierd.')) closeReview();
  }
}

function closeReview() {
  state.draft = null;
  $('#review').hidden = true; $('#review').innerHTML = '';
  $('#scanStart').hidden = false;
  renderThumbs();
}

function draftToPayload(d) {
  return {
    id: d.id, store: d.store.trim(), cui: d.cui, city: d.city, date: d.date, time: d.time,
    receipt_number: d.receipt_number, total: parseNum(d.total), vat_total: parseNum(d.vat_total),
    discounts_total: parseNum(d.discounts_total), payment_method: d.payment_method, payer: d.payer,
    account: d.account, category: d.category, source: d.source, confidence: d.confidence,
    note: (d.note || '').trim(), added_by: state.settings.user || '',
    items: d.items.filter((it) => (it.name_clean || '').trim() || parseNum(it.total)).map((it) => ({
      name_raw: it.name_raw || it.name_clean, name_clean: (it.name_clean || it.name_raw || '').trim(),
      quantity: parseNum(it.quantity) || 1, unit: it.unit || '', unit_price: it.unit_price == null ? '' : it.unit_price,
      discount: parseNum(it.discount), total: parseNum(it.total), category: it.category, subcategory: it.subcategory
    }))
  };
}

async function saveReceipt(payload, onDone) {
  if (!payload.items.length) { toast('Adaugă cel puțin un produs.'); return; }
  if (!payload.store) { toast('Completează magazinul.'); return; }
  busy(true, 'Salvez…');
  try {
    let res;
    try { res = await api('save', { receipt: payload }); }
    catch (e) {
      if (e.data && e.data.duplicate) {
        busy(false);
        if (!confirm(e.message + '\n\nSalvezi oricum?')) return;
        busy(true, 'Salvez…');
        res = await api('save', { receipt: payload, force: true });
      } else throw e;
    }
    busy(false);
    toast(res.already ? 'Bonul era deja salvat.' : 'Salvat ✓');
    onDone && onDone();
  } catch (e) {
    busy(false);
    if (e instanceof NetError) {
      const q = LS.get('saveQueue', []); q.push(payload); LS.set('saveQueue', q);
      toast('Fără internet: salvat pe telefon, se trimite automat mai târziu.', 4000);
      refreshQueueBanner();
      onDone && onDone();
    } else toast(e.message, 5000);
  }
}

/* ───────────── Coadă offline ───────────── */
// Bonuri citite dar nesalvate (fără internet la salvare) → localStorage (doar text).
// Poze necitite (fără internet la scanare) → IndexedDB, DOAR pe telefon, șterse după citire.
const DB_NAME = 'bonuri', STORE = 'pendingScans';
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbTx(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode); const st = tx.objectStore(STORE);
    const out = fn(st);
    tx.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
    tx.onerror = () => reject(tx.error);
  });
}
const idbPut = (v) => idbTx('readwrite', (s) => { s.put(v); });
const idbDelete = (id) => idbTx('readwrite', (s) => { s.delete(id); });
const idbAll = () => idbTx('readonly', (s) => s.getAll());

async function keepForLater() {
  if (!state.photos.length) return;
  await idbPut({ id: uuid(), created: Date.now(), images: state.photos.map((p) => ({ mimeType: p.mimeType, data: p.data })) });
  clearPhotos();
  toast('Păstrat pe telefon. Îl citești când ai internet.');
  refreshQueueBanner();
}

async function refreshQueueBanner() {
  let scans = [];
  try { scans = await idbAll(); } catch (e) { /* IndexedDB indisponibil */ }
  const saves = LS.get('saveQueue', []);
  const b = $('#queueBanner');
  if (!scans.length && !saves.length) { b.hidden = true; b.innerHTML = ''; }
  else {
    b.hidden = false;
    b.innerHTML = [
      saves.length ? `<div>📤 ${saves.length} bon(uri) salvate pe telefon, netrimise. <button type="button" class="btn small" data-q="flush">Trimite</button></div>` : '',
      scans.length ? `<div>📷 ${scans.length} bon(uri) de citit. <button type="button" class="btn small" data-q="scan">Citește următorul</button></div>` : ''
    ].join('');
  }
  const info = $('#queueInfo');
  if (info) info.textContent = `${saves.length} bonuri netrimise · ${scans.length} poze de citit`;
}

async function flushQueue(silent) {
  const q = LS.get('saveQueue', []);
  if (!q.length || !navigator.onLine) { if (!silent) toast(q.length ? 'Încă ești offline.' : 'Nimic de trimis.'); return; }
  const left = [];
  let sent = 0;
  for (const p of q) {
    try { await api('save', { receipt: p, force: false }); sent++; }
    catch (e) { if (e.data && e.data.duplicate) { sent++; } else left.push(p); }
  }
  LS.set('saveQueue', left);
  refreshQueueBanner();
  if (sent) toast(`Trimis: ${sent}` + (left.length ? ` · rămase: ${left.length}` : ' ✓'));
  else if (!silent && left.length) toast('Nu am putut trimite. Încearcă mai târziu.');
}

async function loadNextPendingScan() {
  const scans = await idbAll();
  if (!scans.length) return;
  const s = scans.sort((a, b) => a.created - b.created)[0];
  clearPhotos();
  state.photos = s.images.map((im) => ({ mimeType: im.mimeType, data: im.data, preview: 'data:' + im.mimeType + ';base64,' + im.data }));
  state.pendingScanId = s.id;
  renderThumbs();
  readReceipt();
}

/* ───────────── Manual ───────────── */
function renderManual() {
  const f = $('#manualForm');
  const c = cfg();
  if (!f.dataset.ready) {
    f.category.innerHTML = opts(catNames(), 'Altele');
    f.subcategory.innerHTML = opts(subsOf('Altele'), 'Diverse');
    f.date.value = today();
    f.dataset.ready = '1';
  }
  f.payer.innerHTML = opts(c.payers, state.settings.user || c.payers[0]);
  f.account.innerHTML = '<option value="">—</option>' + opts(c.accounts, state.settings.account);
}

function resetManual() {
  const f = $('#manualForm');
  f.reset(); delete f.dataset.ready; renderManual();
}

/* ───────────── Istoric ───────────── */
async function loadHistory() {
  const box = $('#historyList');
  box.innerHTML = '<p class="hint">Se încarcă…</p>';
  try {
    const { items } = await api('recent', { limit: 60 });
    if (!items.length) { box.innerHTML = '<p class="hint">Încă nu ai salvat niciun bon.</p>'; return; }
    box.innerHTML = items.map((r) => `
      <div class="hist" data-id="${esc(r.id)}">
        <div class="hist-main">
          <div><b>${esc(r.store)}</b><br><small>${esc(r.date)} ${esc(r.time)} · ${esc(r.category)} · ${esc(r.payer)}${r.source === 'manual' ? ' · manual' : ''}</small></div>
          <div class="amount">${lei(r.total)}</div>
        </div>
        <div class="hist-detail" hidden></div>
      </div>`).join('');
  } catch (e) {
    box.innerHTML = `<p class="hint warn">${esc(e.message)}</p>`;
  }
}

async function toggleHistory(el) {
  const det = $('.hist-detail', el);
  if (!det.hidden) { det.hidden = true; return; }
  det.hidden = false;
  det.innerHTML = '<p class="hint">Se încarcă…</p>';
  try {
    const { receipt, items } = await api('receipt', { id: el.dataset.id });
    det.innerHTML = `<table class="items">${items.map((it) => `
      <tr><td>${esc(it.name_clean)}<br><small>${esc(it.category)} › ${esc(it.subcategory)}${it.quantity !== 1 ? ' · ' + esc(it.quantity) + ' ' + esc(it.unit || '') : ''}</small></td>
      <td class="num">${lei(it.total)}</td></tr>`).join('')}</table>
      <p class="hint">${esc(receipt.payment_method)} · ${esc(receipt.account || '—')} ${receipt.note ? '· ' + esc(receipt.note) : ''}</p>
      <button type="button" class="btn small danger" data-del="${esc(receipt.id)}">Șterge bonul</button>`;
  } catch (e) { det.innerHTML = `<p class="hint warn">${esc(e.message)}</p>`; }
}

async function deleteReceipt(id) {
  if (!confirm('Ștergi definitiv bonul și produsele lui din Sheet?')) return;
  busy(true, 'Șterg…');
  try { await api('delete', { id }); busy(false); toast('Șters.'); loadHistory(); }
  catch (e) { busy(false); toast(e.message); }
}

/* ───────────── Rezumat ───────────── */
async function loadSummary() {
  const inp = $('#summaryMonth');
  if (!inp.value) inp.value = today().slice(0, 7);
  const box = $('#summaryBody');
  box.innerHTML = '<p class="hint">Se încarcă…</p>';
  try {
    const { data } = await api('summary', { month: inp.value });
    if (!data.receipts) { box.innerHTML = '<p class="hint">Nicio cheltuială în luna aceasta.</p>'; return; }
    const bars = (list) => {
      const max = Math.max(...list.map((x) => x.total), 1);
      return list.map((x) => `<div class="bar"><div class="bar-label"><span>${esc(x.name)}</span><span>${lei(x.total)}</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, (x.total / max) * 100)}%"></div></div></div>`).join('');
    };
    box.innerHTML = `
      <div class="card total-card"><div class="big-num">${lei(data.total)}</div><div class="hint">${data.receipts} bonuri / cheltuieli</div></div>
      <div class="card"><h3>Pe categorii</h3>${bars(data.byCategory)}</div>
      <div class="card"><h3>Cine a plătit</h3>${bars(data.byPayer)}</div>
      <div class="card"><h3>Top subcategorii</h3>${bars(data.bySubcategory)}</div>
      <div class="card"><h3>Top magazine</h3>${bars(data.byStore)}</div>`;
  } catch (e) { box.innerHTML = `<p class="hint warn">${esc(e.message)}</p>`; }
}

/* ───────────── Setări ───────────── */
function renderSettings() {
  const f = $('#settingsForm'); const s = state.settings; const c = cfg();
  f.url.value = s.url || ''; f.pin.value = s.pin || '';
  f.user.innerHTML = opts(c.payers, s.user || c.payers[0]);
  f.account.innerHTML = '<option value="">—</option>' + opts(c.accounts, s.account);
  refreshQueueBanner();
}

async function saveSettings(e) {
  e.preventDefault();
  const f = e.target;
  state.settings = { url: f.url.value.trim(), pin: f.pin.value.trim(), user: f.user.value, account: f.account.value };
  LS.set('settings', state.settings);
  $('#settingsStatus').textContent = 'Testez…';
  try {
    const { config } = await api('ping');
    if (config) { state.config = config; LS.set('config', config); }
    $('#settingsStatus').textContent = 'Conexiune OK ✓';
    renderSettings();
    toast('Gata! Poți scana bonuri.');
  } catch (err) {
    $('#settingsStatus').textContent = 'Eroare: ' + err.message;
  }
}

/* ───────────── Pornire ───────────── */
function updateNet() {
  $('#netStatus').hidden = navigator.onLine;
  if (navigator.onLine) flushQueue(true);
  renderThumbs();
}

function init() {
  $$('.tabbar button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  $('#btnSettings').addEventListener('click', () => showView('settings'));

  $('#inCamera').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#inGallery').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#thumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    const p = state.photos.splice(Number(b.dataset.rm), 1)[0];
    if (p && p.preview && p.preview.startsWith('blob:')) URL.revokeObjectURL(p.preview);
    if (!state.photos.length) state.pendingScanId = null;
    renderThumbs();
  });
  $('#btnRead').addEventListener('click', readReceipt);
  $('#btnLater').addEventListener('click', keepForLater);
  $('#queueBanner').addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    if (b.dataset.q === 'flush') flushQueue(false); else loadNextPendingScan();
  });

  const review = $('#review');
  review.addEventListener('input', onReviewInput);
  review.addEventListener('change', onReviewInput);
  review.addEventListener('click', onReviewClick);
  review.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); } });
  review.addEventListener('submit', (e) => {
    e.preventDefault();
    saveReceipt(draftToPayload(state.draft), closeReview);
  });

  const mf = $('#manualForm');
  mf.category.addEventListener('change', () => { mf.subcategory.innerHTML = opts(subsOf(mf.category.value), subsOf(mf.category.value)[0]); });
  mf.addEventListener('submit', (e) => {
    e.preventDefault();
    const total = parseNum(mf.total.value);
    if (!total) { toast('Completează suma.'); return; }
    const payload = {
      id: uuid(), store: mf.store.value.trim(), cui: '', city: '', date: mf.date.value || today(), time: '',
      receipt_number: '', total, vat_total: 0, discounts_total: 0, payment_method: mf.payment_method.value,
      payer: mf.payer.value, account: mf.account.value, category: mf.category.value, source: 'manual',
      confidence: '', note: mf.note.value.trim(), added_by: state.settings.user || '',
      items: [{ name_raw: mf.store.value.trim(), name_clean: mf.store.value.trim(), quantity: 1, unit: '', unit_price: total,
        discount: 0, total, category: mf.category.value, subcategory: mf.subcategory.value }]
    };
    saveReceipt(payload, resetManual);
  });

  $('#historyList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) { deleteReceipt(del.dataset.del); return; }
    const h = e.target.closest('.hist'); if (h && !e.target.closest('.hist-detail')) toggleHistory(h);
  });
  $('#btnRefreshHistory').addEventListener('click', loadHistory);
  $('#summaryMonth').addEventListener('change', loadSummary);
  $('#settingsForm').addEventListener('submit', saveSettings);
  $('#btnFlush').addEventListener('click', () => flushQueue(false));

  window.addEventListener('online', updateNet);
  window.addEventListener('offline', updateNet);
  updateNet();
  refreshQueueBanner();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!state.settings.url || !state.settings.pin) showView('settings');
}

document.addEventListener('DOMContentLoaded', init);
