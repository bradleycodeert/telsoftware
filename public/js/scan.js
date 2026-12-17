'use strict';

// Telpagina voor telefoons: scannen met camera of USB/Bluetooth-scanner, aantal invullen, opslaan.

const $ = (id) => document.getElementById(id);
const els = {
  settings: $('settings'), settingsToggle: $('settingsToggle'), settingsDone: $('settingsDone'),
  countSelect: $('countSelect'), categorySelect: $('categorySelect'), categorySelectSettings: $('categorySelectSettings'),
  counterName: $('counterName'), location: $('location'), whoLabel: $('whoLabel'),
  noCount: $('noCount'), scanner: $('scanner'), queueBanner: $('queueBanner'),
  codeForm: $('codeForm'), codeInput: $('codeInput'), cameraBtn: $('cameraBtn'), cameraWrap: $('cameraWrap'),
  fastMode: $('fastMode'),
  productCard: $('productCard'), pCode: $('pCode'), pTitle: $('pTitle'), pMeta: $('pMeta'), pAlready: $('pAlready'),
  qtyForm: $('qtyForm'), qtyInput: $('qtyInput'), qtyMinus: $('qtyMinus'), qtyPlus: $('qtyPlus'), saveBtn: $('saveBtn'),
  editToggle: $('editToggle'), cancelBtn: $('cancelBtn'), editForm: $('editForm'),
  removeItemBtn: $('removeItemBtn'),
  eTitle: $('eTitle'), eAuthor: $('eAuthor'), ePrice: $('ePrice'),
  recentList: $('recentList'), recentInfo: $('recentInfo'),
};

const store = {
  get: (k, d = '') => localStorage.getItem(`tel.${k}`) ?? d,
  set: (k, v) => localStorage.setItem(`tel.${k}`, v),
};

const state = {
  countId: null,
  counts: [],
  categories: [],
  categoryId: null,
  pending: null,     // { code, product, total, lookupDone }
  shown: null,       // artikel dat nu op de kaart staat: { code, title, total }
  recent: [],
  scanner: null,     // Html5Qrcode-instantie
  cameraOn: false,
  lastScan: { code: '', at: 0 },
};

// ---------------- Telling & instellingen ----------------

async function loadCounts() {
  try {
    [state.counts, state.categories] = await Promise.all([api('/api/counts?status=open'), api('/api/categories')]);
  } catch (err) {
    toast('Kan tellingen niet laden: ' + err.message, 'error');
    return;
  }
  renderCategorySelects();
  const saved = Number(store.get('countId'));
  els.countSelect.innerHTML = state.counts
    .map((c) => `<option value="${c.id}">${esc(c.name)} (${fmtDate(c.created_at)})</option>`).join('');
  const has = state.counts.some((c) => c.id === saved);
  if (has) els.countSelect.value = String(saved);
  state.countId = state.counts.length ? Number(els.countSelect.value) : null;

  const none = state.counts.length === 0;
  els.noCount.classList.toggle('hidden', !none);
  const ready = has && !!store.get('name') && (state.categoryId != null || !state.categories.length);
  els.settings.classList.toggle('hidden', none ? true : ready);
  els.scanner.classList.toggle('hidden', none || !els.settings.classList.contains('hidden'));
  updateWho();
  if (!none && els.settings.classList.contains('hidden')) {
    loadRecent();
    focusCode();
  }
}

// ---------------- Categorie ----------------

function renderCategorySelects() {
  const saved = Number(store.get('categoryId'));
  state.categoryId = state.categories.some((c) => c.id === saved) ? saved : null;
  const options = state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  els.categorySelectSettings.innerHTML = '<option value="">— kies een categorie —</option>' + options;
  els.categorySelect.innerHTML = options;
  els.categorySelectSettings.value = state.categoryId ?? '';
  if (state.categoryId != null) els.categorySelect.value = String(state.categoryId);
}

function currentCategoryName() {
  const c = state.categories.find((x) => x.id === state.categoryId);
  return c ? c.name : 'geen categorie';
}

async function setCategory(id) {
  if (id === state.categoryId) return;
  // Een nog niet opgeslagen artikel hoort bij de categorie waarin het gescand is.
  if (state.pending) await savePending(true);
  state.pending = null;
  state.categoryId = id;
  store.set('categoryId', id ?? '');
  els.categorySelect.value = id ?? '';
  els.categorySelectSettings.value = id ?? '';
  els.productCard.classList.add('hidden');
  state.shown = null;
  updateWho();
  toast(`Je telt nu in: ${currentCategoryName()}`, 'ok');
  focusCode();
}

els.categorySelect.addEventListener('change', () => setCategory(Number(els.categorySelect.value)));

function updateWho() {
  const count = state.counts.find((c) => c.id === state.countId);
  els.whoLabel.textContent = [store.get('name'), count && count.name].filter(Boolean).join(' · ');
}

els.counterName.value = store.get('name');
els.location.value = store.get('location');
els.fastMode.checked = store.get('fast') === '1';

els.settingsToggle.addEventListener('click', () => {
  const show = els.settings.classList.contains('hidden');
  els.settings.classList.toggle('hidden', !show);
  if (state.counts.length) els.scanner.classList.toggle('hidden', show);
  if (show) stopCamera();
});

els.settingsDone.addEventListener('click', () => {
  const name = els.counterName.value.trim();
  if (!name) { toast('Vul je naam in', 'error'); els.counterName.focus(); return; }
  const catValue = els.categorySelectSettings.value;
  if (state.categories.length && !catValue) { toast('Kies een categorie', 'error'); els.categorySelectSettings.focus(); return; }
  state.categoryId = catValue ? Number(catValue) : null;
  store.set('categoryId', catValue);
  if (catValue) els.categorySelect.value = catValue;
  store.set('name', name);
  store.set('location', els.location.value.trim());
  state.countId = Number(els.countSelect.value);
  store.set('countId', state.countId);
  els.settings.classList.add('hidden');
  els.scanner.classList.remove('hidden');
  updateWho();
  loadRecent();
  focusCode();
});

els.fastMode.addEventListener('change', () => {
  store.set('fast', els.fastMode.checked ? '1' : '0');
  if (els.fastMode.checked && state.pending) savePending();
  focusCode();
});

function focusCode() {
  // Op telefoons niet automatisch het toetsenbord openen als de camera aan staat.
  if (!state.cameraOn) els.codeInput.focus({ preventScroll: true });
}

// ---------------- Code verwerken ----------------

async function handleCode(raw) {
  const code = String(raw || '').replace(/[\s-]/g, '');
  if (!code) return;
  if (!state.countId) { toast('Kies eerst een telling', 'error'); return; }

  if (els.fastMode.checked) {
    beep();
    await saveEntry(code, 1);
    showProduct(code, true);
    return;
  }

  if (state.pending && state.pending.code !== code) {
    await savePending(true); // vorige artikel automatisch opslaan
  } else if (state.pending && state.pending.code === code) {
    // Zelfde code nog eens gescand: aantal ophogen.
    els.qtyInput.value = (Number(els.qtyInput.value) || 0) + 1;
    updateAlready();
    beep();
    return;
  }
  beep();
  els.qtyInput.value = 1;
  showProduct(code, false);
  els.qtyInput.focus();
  els.qtyInput.select();
}

let showSeq = 0;
async function showProduct(code, fast) {
  const seq = ++showSeq;
  state.pending = fast ? null : { code, product: null, total: null };
  els.productCard.classList.remove('hidden');
  els.qtyForm.classList.toggle('hidden', fast);
  els.editForm.classList.add('hidden');
  els.pCode.textContent = code;
  els.pTitle.textContent = 'Opzoeken…';
  els.pMeta.textContent = '';
  els.pAlready.classList.add('hidden');
  els.removeItemBtn.classList.add('hidden');
  state.shown = null;

  let data;
  try {
    data = await api(`/api/lookup/${encodeURIComponent(code)}?count=${state.countId}&category=${state.categoryId ?? 'none'}`);
  } catch (err) {
    if (seq !== showSeq) return;
    if (err.status === 422) {
      els.pTitle.textContent = 'Ongeldige code';
      els.pMeta.textContent = 'Dit is geen geldige ISBN/EAN. Scan opnieuw of controleer de cijfers.';
      state.pending = null;
      els.qtyForm.classList.add('hidden');
      errorBuzz();
      focusCode();
    } else {
      els.pTitle.innerHTML = '<span class="unknown">Gegevens niet beschikbaar (geen verbinding)</span>';
    }
    return;
  }
  // Titel ook in de lijst "Laatst geteld" bijwerken.
  if (data.product && data.product.title) {
    let changed = false;
    for (const r of state.recent) if (r.code === data.code && !r.title) { r.title = data.product.title; changed = true; }
    if (changed) renderRecent();
  }
  // Ondertussen alweer iets anders gescand of al opgeslagen? Dan de kaart niet meer bijwerken.
  if (seq !== showSeq || (!fast && !state.pending)) return;

  els.pCode.textContent = data.code + (data.isBook ? ' · boek' : '');
  renderProductInfo(data.product);
  state.shown = { code: data.code, title: data.product && data.product.title, total: data.total, categoryTotal: data.categoryTotal };
  els.removeItemBtn.classList.toggle('hidden', !data.categoryTotal);
  els.removeItemBtn.textContent = `🗑 Uit ${currentCategoryName()} verwijderen (${data.categoryTotal} st.)`;
  if (state.pending) {
    state.pending.code = data.code;
    state.pending.product = data.product;
    state.pending.total = data.total;
    state.pending.categoryTotal = data.categoryTotal;
    updateAlready();
  } else if (fast) {
    els.pAlready.textContent = `${data.categoryTotal} in ${currentCategoryName()}` +
      (data.total !== data.categoryTotal ? ` · ${data.total} in hele telling` : '');
    els.pAlready.classList.remove('hidden');
  }
}

function renderProductInfo(p) {
  if (p && p.title) {
    els.pTitle.textContent = p.title;
    els.pMeta.textContent = [p.author, p.publisher, p.price != null ? fmtPrice(p.price) : 'geen prijs bekend'].filter(Boolean).join(' · ');
  } else {
    els.pTitle.innerHTML = '<span class="unknown">Onbekend artikel</span>';
    els.pMeta.textContent = 'Niet gevonden in de artikellijst of publieke databases. Je kunt de naam en prijs zelf invullen.';
  }
}

els.removeItemBtn.addEventListener('click', async () => {
  const s = state.shown;
  if (!s || !s.categoryTotal) return;
  if (!confirm(`${s.title || s.code} verwijderen uit categorie ${currentCategoryName()}?\n\nAlle ${s.categoryTotal} getelde stuks in deze categorie worden verwijderd (ook die van andere tellers).`)) return;
  try {
    await api(`/api/counts/${state.countId}/items/${encodeURIComponent(s.code)}?category=${state.categoryId ?? 'none'}`, { method: 'DELETE' });
    toast(`Verwijderd uit ${currentCategoryName()}`, 'ok');
    state.recent = state.recent.filter((r) => r.code !== s.code || r.queued || (r.category_id ?? null) !== state.categoryId);
    renderRecent();
    state.pending = null;
    state.shown = null;
    els.productCard.classList.add('hidden');
    resumeCamera();
    focusCode();
  } catch (err) {
    toast(err.message, 'error');
  }
});

function updateAlready() {
  const p = state.pending;
  if (!p || p.total == null) return;
  const qty = Number(els.qtyInput.value) || 0;
  const inCat = p.categoryTotal || 0;
  const elsewhere = p.total - inCat;
  els.pAlready.textContent = (inCat
    ? `Al ${inCat} geteld in ${currentCategoryName()} → na opslaan ${inCat + qty}`
    : `Nog niet geteld in ${currentCategoryName()}`) +
    (elsewhere ? ` · ${elsewhere} in andere categorieën` : '');
  els.pAlready.classList.remove('hidden');
}

async function savePending(auto = false) {
  const p = state.pending;
  if (!p) return;
  const qty = Number(els.qtyInput.value);
  if (!Number.isInteger(qty) || qty === 0) {
    if (!auto) toast('Vul een aantal in', 'error');
    return;
  }
  state.pending = null;
  els.productCard.classList.add('hidden');
  const ok = await saveEntry(p.code, qty);
  if (ok && auto) toast(`Vorig artikel opgeslagen (${qty}×)`, 'ok');
  resumeCamera();
  focusCode();
}

async function saveEntry(code, quantity) {
  const body = {
    code, quantity,
    counted_by: store.get('name'),
    location: store.get('location'),
    category_id: state.categoryId,
  };
  try {
    const res = await api(`/api/counts/${state.countId}/entries`, { method: 'POST', body });
    addRecent({ ...res.entry, title: res.product && res.product.title });
    if (!els.fastMode.checked) toast(`Opgeslagen: ${quantity}× ${res.product && res.product.title ? res.product.title : code}`, 'ok');
    return true;
  } catch (err) {
    if (err.status === 409) {
      toast('Deze telling is afgesloten. Kies een andere telling.', 'error');
      loadCounts();
    } else if (err.status) {
      toast(err.message, 'error');
      errorBuzz();
    } else {
      // Geen verbinding: in de wachtrij zetten en later versturen.
      enqueue({ countId: state.countId, ...body, at: Date.now() });
      addRecent({ id: `q${Date.now()}`, code, quantity, created_at: null, queued: true, category: currentCategoryName() });
      toast('Geen verbinding – opgeslagen op telefoon, wordt later verstuurd', 'error');
      return true;
    }
    return false;
  }
}

els.codeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = els.codeInput.value;
  els.codeInput.value = '';
  handleCode(v);
});

els.qtyForm.addEventListener('submit', (e) => {
  e.preventDefault();
  // Heeft een scanner een code in het aantal-veld getypt? (bijv. "3" + "9789023414339")
  const v = els.qtyInput.value.replace(/\D/g, '');
  if (v.length >= 8) {
    for (const len of [13, 12, 8]) {
      const code = v.slice(-len);
      const rest = v.slice(0, -len);
      if (v.length >= len && isValidGtin(code) && rest.length <= 5) {
        els.qtyInput.value = rest || '1';
        handleCode(code);
        return;
      }
    }
    toast('Dit aantal is te groot. Was dit een streepjescode? Scan opnieuw in het codeveld.', 'error');
    return;
  }
  savePending();
});
els.qtyInput.addEventListener('input', updateAlready);
els.qtyMinus.addEventListener('click', () => { els.qtyInput.value = (Number(els.qtyInput.value) || 0) - 1; updateAlready(); });
els.qtyPlus.addEventListener('click', () => { els.qtyInput.value = (Number(els.qtyInput.value) || 0) + 1; updateAlready(); });
els.cancelBtn.addEventListener('click', () => {
  state.pending = null;
  els.productCard.classList.add('hidden');
  resumeCamera();
  focusCode();
});

// Artikelgegevens aanvullen (naam/prijs) vanaf de telefoon.
els.editToggle.addEventListener('click', () => {
  const p = (state.pending && state.pending.product) || {};
  els.eTitle.value = p.title || '';
  els.eAuthor.value = p.author || '';
  els.ePrice.value = p.price != null ? String(p.price).replace('.', ',') : '';
  els.editForm.classList.toggle('hidden');
  if (!els.editForm.classList.contains('hidden')) els.eTitle.focus();
});

els.editForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.pending) return;
  const old = state.pending.product || {};
  try {
    const product = await api(`/api/products/${state.pending.code}`, {
      method: 'PUT',
      body: { title: els.eTitle.value, author: els.eAuthor.value, publisher: old.publisher, price: els.ePrice.value },
    });
    state.pending.product = product;
    renderProductInfo(product);
    els.editForm.classList.add('hidden');
    toast('Artikelgegevens opgeslagen', 'ok');
    els.qtyInput.focus();
    els.qtyInput.select();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------------- Laatste registraties ----------------

async function loadRecent() {
  if (!state.countId) return;
  const name = store.get('name');
  try {
    state.recent = await api(`/api/counts/${state.countId}/entries?limit=25${name ? `&counted_by=${encodeURIComponent(name)}` : ''}`);
  } catch (_) { state.recent = []; }
  const queued = getQueue().filter((q) => q.countId === state.countId)
    .map((q) => ({ id: `q${q.at}`, code: q.code, quantity: q.quantity, queued: true,
      category: (state.categories.find((c) => c.id === q.category_id) || {}).name }));
  state.recent = [...queued.reverse(), ...state.recent];
  renderRecent();
}

function addRecent(entry) {
  state.recent.unshift(entry);
  state.recent = state.recent.slice(0, 25);
  renderRecent();
}

function renderRecent() {
  els.recentInfo.textContent = store.get('name') ? `door ${store.get('name')}` : '';
  if (!state.recent.length) {
    els.recentList.innerHTML = '<li class="empty" style="display:block">Nog niets geteld. Scan een streepjescode om te beginnen.</li>';
    return;
  }
  els.recentList.innerHTML = state.recent.map((e) => `
    <li data-id="${e.id}">
      <div class="q">${e.quantity}×</div>
      <div class="t">
        <div>${e.title ? esc(e.title) : `<span class="mono">${esc(e.code)}</span>`}</div>
        <div class="muted small">${e.category ? `<span class="cat">${esc(e.category)}</span> · ` : ''}${e.title ? `<span class="mono">${esc(e.code)}</span> · ` : ''}${e.queued ? '<span class="pending">wacht op verbinding</span>' : fmtTime(e.created_at)}</div>
      </div>
      <div>${e.queued ? '' : `
        <button class="btn btn-sm" data-act="edit" aria-label="Aantal wijzigen">✎</button>
        <button class="btn btn-sm btn-danger" data-act="del" aria-label="Verwijderen">✕</button>`}
      </div>
    </li>`).join('');
}

els.recentList.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('li').dataset.id;
  const entry = state.recent.find((r) => String(r.id) === id);
  if (!entry) return;
  try {
    if (btn.dataset.act === 'del') {
      if (!confirm(`Registratie ${entry.quantity}× ${entry.title || entry.code} verwijderen?`)) return;
      await api(`/api/entries/${id}`, { method: 'DELETE' });
      state.recent = state.recent.filter((r) => r !== entry);
      toast('Verwijderd');
    } else {
      const v = prompt(`Nieuw aantal voor ${entry.title || entry.code}:`, entry.quantity);
      if (v == null) return;
      const quantity = Number(v);
      if (!Number.isInteger(quantity) || quantity === 0) { toast('Ongeldig aantal', 'error'); return; }
      await api(`/api/entries/${id}`, { method: 'PATCH', body: { quantity } });
      entry.quantity = quantity;
      toast('Aantal aangepast', 'ok');
    }
    renderRecent();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------------- Offline wachtrij ----------------

function getQueue() {
  try { return JSON.parse(store.get('queue', '[]')); } catch (_) { return []; }
}
function setQueue(q) {
  store.set('queue', JSON.stringify(q));
  els.queueBanner.classList.toggle('hidden', q.length === 0);
  els.queueBanner.textContent = `${q.length} registratie(s) wachten op verbinding…`;
}
function enqueue(item) { setQueue([...getQueue(), item]); }

let flushing = false;
async function flushQueue() {
  if (flushing) return;
  let queue = getQueue();
  if (!queue.length) return;
  flushing = true;
  try {
    while (queue.length) {
      const item = queue[0];
      try {
        await api(`/api/counts/${item.countId}/entries`, { method: 'POST', body: item });
      } catch (err) {
        if (!err.status) break; // nog steeds offline
        toast(`Kon wachtende registratie ${item.code} niet opslaan: ${err.message}`, 'error');
      }
      queue = queue.slice(1);
      setQueue(queue);
    }
    if (!queue.length) { toast('Alle wachtende registraties zijn verstuurd', 'ok'); loadRecent(); }
  } finally {
    flushing = false;
  }
}
setQueue(getQueue());
setInterval(flushQueue, 15000);
window.addEventListener('online', flushQueue);

// ---------------- Camera ----------------

async function startCamera() {
  if (!window.isSecureContext) {
    toast('De camera werkt alleen via https://. Open de https-link van de beheerpagina.', 'error');
    return;
  }
  if (!window.Html5Qrcode) { toast('Scanbibliotheek niet geladen', 'error'); return; }
  const F = Html5QrcodeSupportedFormats;
  state.scanner = state.scanner || new Html5Qrcode('reader', {
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
    verbose: false,
  });
  els.cameraWrap.classList.remove('hidden');
  try {
    await state.scanner.start(
      { facingMode: 'environment' },
      {
        fps: 12,
        qrbox: (w, h) => ({ width: Math.floor(Math.min(w * 0.9, 420)), height: Math.floor(Math.min(h * 0.45, 170)) }),
        aspectRatio: 1.6,
      },
      onCameraScan,
    );
    state.cameraOn = true;
    els.cameraBtn.classList.add('btn-primary');
    els.codeInput.blur();
  } catch (err) {
    els.cameraWrap.classList.add('hidden');
    const msg = String(err && err.message ? err.message : err);
    toast(/NotAllowed|Permission/i.test(msg)
      ? 'Geen toestemming voor de camera. Sta cameratoegang toe voor deze website in de browserinstellingen.'
      : /NotFound|Requested device/i.test(msg) ? 'Geen camera gevonden op dit apparaat.' : 'Camera starten mislukt: ' + msg, 'error');
  }
}

async function stopCamera() {
  if (!state.cameraOn) return;
  try { await state.scanner.stop(); } catch (_) { /* al gestopt */ }
  state.cameraOn = false;
  els.cameraWrap.classList.add('hidden');
  els.cameraBtn.classList.remove('btn-primary');
}

function pauseCamera() {
  try { if (state.cameraOn) state.scanner.pause(true); } catch (_) { /* negeren */ }
}
function resumeCamera() {
  try { if (state.cameraOn) state.scanner.resume(); } catch (_) { /* negeren */ }
}

function onCameraScan(text) {
  const now = Date.now();
  // Dezelfde code niet meerdere keren per seconde registreren.
  const sameCooldown = els.fastMode.checked ? 1800 : 2500;
  if (text === state.lastScan.code && now - state.lastScan.at < sameCooldown) return;
  if (now - state.lastScan.at < 700) return;
  state.lastScan = { code: text, at: now };
  if (navigator.vibrate) navigator.vibrate(60);
  if (!els.fastMode.checked) pauseCamera();
  handleCode(text);
}

els.cameraBtn.addEventListener('click', () => (state.cameraOn ? stopCamera() : startCamera()));

// ---------------- USB/Bluetooth-scanner ----------------
// Een handscanner gedraagt zich als toetsenbord: hij "typt" de cijfers heel snel en drukt op Enter.
// Als de scanner typt terwijl het aantal-veld actief is, herkennen we dat aan de snelheid
// en behandelen we het als een nieuwe code (in plaats van het als aantal in te vullen).

let burst = { chars: '', last: 0, target: null, before: null };
function isEditable(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}
document.addEventListener('keydown', (e) => {
  const now = performance.now();
  if (e.key && e.key.length === 1 && /[0-9Xx]/.test(e.key)) {
    if (now - burst.last > 60) {
      const t = document.activeElement;
      burst = { chars: '', last: now, target: t, before: isEditable(t) ? t.value : null };
      if (!isEditable(t) && !els.scanner.classList.contains('hidden')) els.codeInput.focus();
    }
    burst.chars += e.key;
    burst.last = now;
  } else if (e.key === 'Enter') {
    const isScan = burst.chars.length >= 8 && now - burst.last < 100;
    if (isScan && burst.target && burst.target !== els.codeInput && isEditable(burst.target)) {
      e.preventDefault();
      e.stopPropagation();
      burst.target.value = burst.before ?? '';
      const code = burst.chars;
      burst.chars = '';
      handleCode(code);
    }
  }
}, true);

// ---------------- Geluid ----------------

let audioCtx;
function tone(freq, ms) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.value = 0.08;
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + ms / 1000);
  } catch (_) { /* geen geluid beschikbaar */ }
}
function beep() { tone(1400, 90); }
function errorBuzz() { tone(220, 250); if (navigator.vibrate) navigator.vibrate([80, 60, 80]); }

// ---------------- Start ----------------

els.countSelect.addEventListener('change', () => {
  state.countId = Number(els.countSelect.value);
  store.set('countId', state.countId);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { flushQueue(); if (!state.counts.length) loadCounts(); }
});

loadCounts();
