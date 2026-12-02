'use strict';

// Beheerpagina: tellingen starten, live bekijken, afsluiten en exporteren; artikellijst beheren.

const $ = (id) => document.getElementById(id);
let current = null;        // geopende telling (detail)
let refreshTimer = null;
let subTab = 'items';

// ---------------- Navigatie ----------------

function route() {
  const hash = location.hash.replace('#', '') || 'tellingen';
  const [view, id] = hash.split('/');
  clearInterval(refreshTimer);
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (view === 'telling' ? 'tellingen' : view)));

  if (view === 'telling' && id) {
    $('view-telling').classList.remove('hidden');
    openCount(Number(id));
    refreshTimer = setInterval(() => { if (document.visibilityState === 'visible' && current && current.status === 'open') openCount(current.id, true); }, 5000);
  } else if (view === 'artikelen') {
    $('view-artikelen').classList.remove('hidden');
    loadProducts();
  } else {
    $('view-tellingen').classList.remove('hidden');
    loadCounts();
    refreshTimer = setInterval(() => { if (document.visibilityState === 'visible') loadCounts(); }, 10000);
  }
}
window.addEventListener('hashchange', route);

// ---------------- Tellingen ----------------

async function loadCounts() {
  const counts = await api('/api/counts');
  const body = $('countsBody');
  if (!counts.length) {
    setHtml(body, '<tr><td colspan="7" class="empty">Nog geen tellingen. Start hierboven je eerste telling.</td></tr>');
    return;
  }
  setHtml(body, counts.map((c) => `
    <tr class="clickable" data-id="${c.id}">
      <td><b>${esc(c.name)}</b>${c.notes ? `<div class="muted small">${esc(c.notes)}</div>` : ''}</td>
      <td>${statusBadge(c.status)}</td>
      <td class="hide-mobile">${fmtDate(c.created_at)}</td>
      <td class="num">${fmtNum(c.articles)}</td>
      <td class="num">${fmtNum(c.total_quantity)}</td>
      <td class="num">${fmtPrice(c.total_value)}</td>
      <td class="actions">
        <a class="btn btn-sm" href="/api/counts/${c.id}/export.xlsx" data-stop>⬇ Excel</a>
        <button class="btn btn-sm btn-danger" data-del="${c.id}" data-stop>Verwijderen</button>
      </td>
    </tr>`).join(''));
}

function statusBadge(status) {
  return status === 'open' ? '<span class="badge">open</span>' : '<span class="badge closed">afgesloten</span>';
}

$('countsBody').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const name = del.closest('tr').querySelector('b').textContent;
    if (!confirm(`Telling "${name}" en alle registraties definitief verwijderen? Dit kan niet ongedaan worden gemaakt.`)) return;
    await api(`/api/counts/${del.dataset.del}`, { method: 'DELETE' }).catch((err) => toast(err.message, 'error'));
    loadCounts();
    return;
  }
  if (e.target.closest('[data-stop]')) return;
  const row = e.target.closest('tr[data-id]');
  if (row) location.hash = `telling/${row.dataset.id}`;
});

$('newCountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const c = await api('/api/counts', { method: 'POST', body: { name: $('ncName').value, notes: $('ncNotes').value } });
    $('ncName').value = '';
    $('ncNotes').value = '';
    toast(`Telling "${c.name}" gestart`, 'ok');
    location.hash = `telling/${c.id}`;
  } catch (err) {
    toast(err.message, 'error');
  }
});

async function loadPhoneLinks() {
  const info = await api('/api/info');
  const urls = info.phoneUrls || [];
  $('phoneLinks').innerHTML = urls.length
    ? urls.map((u) => `
        <div class="phone-link">
          <img src="/api/qr.svg?text=${encodeURIComponent(u)}" alt="QR-code naar ${esc(u)}">
          <div>
            <div>Scan deze QR-code met de telefoon of open:</div>
            <div class="mono" style="font-size:1.05rem;margin:.25rem 0"><a href="${esc(u)}" target="_blank">${esc(u)}</a></div>
            <div class="muted small">De telefoon moet op hetzelfde (wifi-)netwerk zitten. De eerste keer verschijnt een
            beveiligingswaarschuwing over het certificaat: kies <i>Geavanceerd → Toch doorgaan</i>. Dat is nodig zodat de camera mag worden gebruikt.</div>
          </div>
        </div>`).join('')
    : '<div class="muted">Geen netwerkadres gevonden. Controleer of deze computer met het netwerk is verbonden.</div>';
}

// ---------------- Detail van een telling ----------------

async function openCount(id, silent = false) {
  let data;
  try {
    data = await api(`/api/counts/${id}`);
  } catch (err) {
    if (!silent) { toast(err.message, 'error'); location.hash = 'tellingen'; }
    return;
  }
  current = data;
  $('dName').textContent = data.name;
  setHtml($('dStatus'), statusBadge(data.status));
  $('dMeta').textContent = [
    `Gestart ${fmtDate(data.created_at)}`,
    data.closed_at ? `afgesloten ${fmtDate(data.closed_at)}` : null,
    data.last_entry_at ? `laatste registratie ${fmtDate(data.last_entry_at)}` : 'nog geen registraties',
    data.notes,
  ].filter(Boolean).join(' · ');
  $('dToggle').textContent = data.status === 'open' ? '🔒 Telling afsluiten' : '🔓 Heropenen';
  $('dExport').href = `/api/counts/${id}/export.xlsx`;
  $('sArticles').textContent = fmtNum(data.articles);
  $('sQty').textContent = fmtNum(data.total_quantity);
  $('sValue').textContent = fmtPrice(data.total_value);
  $('sUnknown').textContent = fmtNum(data.items.filter((i) => !i.title || i.price == null).length);
  renderItems();
  if (subTab === 'entries') loadEntries();
}

// Alleen de DOM vervangen als de inhoud echt veranderd is (de pagina ververst elke 5 seconden;
// anders verdwijnen knoppen onder de muis en gaan klikken verloren).
function setHtml(el, html) {
  if (el._html !== html) { el.innerHTML = html; el._html = html; }
}

function renderItems() {
  if (!current) return;
  const q = $('itemFilter').value.trim().toLowerCase();
  const onlyMissing = $('onlyMissing').checked;
  const items = current.items.filter((i) =>
    (!onlyMissing || !i.title || i.price == null) &&
    (!q || [i.code, i.title, i.author, i.publisher].some((v) => v && String(v).toLowerCase().includes(q))));
  setHtml($('itemsBody'), items.length ? items.map((i) => `
    <tr>
      <td class="mono">${esc(i.code)}</td>
      <td>${i.title ? esc(i.title) : '<span class="unknown-text">onbekend</span>'}</td>
      <td class="hide-mobile">${esc(i.author || '')}</td>
      <td class="hide-mobile">${esc(i.publisher || '')}</td>
      <td class="num"><b>${fmtNum(i.quantity)}</b></td>
      <td class="num">${i.price != null ? fmtPrice(i.price) : '<span class="unknown-text">–</span>'}</td>
      <td class="num">${i.price != null ? fmtPrice(i.price * i.quantity) : ''}</td>
      <td class="hide-mobile muted small">${esc(sourceLabel(i.source))}</td>
      <td class="actions"><button class="btn btn-sm" data-edit="${esc(i.code)}">Bewerken</button>${current.status === 'open'
        ? `<button class="btn btn-sm btn-danger" data-idel="${esc(i.code)}" title="Artikel uit deze telling verwijderen">✕</button>` : ''}</td>
    </tr>`).join('')
    : `<tr><td colspan="9" class="empty">${current.items.length ? 'Geen artikelen gevonden met dit filter.' : 'Nog niets geteld. Open de telpagina op een telefoon om te beginnen.'}</td></tr>`);
}

async function loadEntries() {
  if (!current) return;
  const entries = await api(`/api/counts/${current.id}/entries?limit=5000`);
  setHtml($('entriesBody'), entries.length ? entries.map((e) => `
    <tr data-id="${e.id}">
      <td>${fmtDate(e.created_at)}</td>
      <td class="mono">${esc(e.code)}</td>
      <td>${e.title ? esc(e.title) : '<span class="unknown-text">onbekend</span>'}</td>
      <td class="num"><b>${e.quantity}</b></td>
      <td>${esc(e.counted_by || '')}</td>
      <td>${esc(e.location || '')}</td>
      <td class="actions">${current.status === 'open' ? `
        <button class="btn btn-sm" data-eedit="${e.id}" data-q="${e.quantity}">Aantal</button>
        <button class="btn btn-sm btn-danger" data-edel="${e.id}">✕</button>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="7" class="empty">Nog geen registraties.</td></tr>');
}

$('itemFilter').addEventListener('input', renderItems);
$('onlyMissing').addEventListener('change', renderItems);

document.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => {
  subTab = b.dataset.sub;
  document.querySelectorAll('[data-sub]').forEach((x) => x.classList.toggle('active', x === b));
  $('sub-items').classList.toggle('hidden', subTab !== 'items');
  $('sub-entries').classList.toggle('hidden', subTab !== 'entries');
  if (subTab === 'entries') loadEntries();
}));

$('itemsBody').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-edit]');
  if (b) editProduct(b.dataset.edit);
  const del = e.target.closest('[data-idel]');
  if (del) {
    const item = current.items.find((i) => i.code === del.dataset.idel);
    const label = item && item.title ? `"${item.title}" (${item.code})` : del.dataset.idel;
    if (!confirm(`${label} uit deze telling verwijderen?\n\nAlle ${item ? item.quantity : ''} getelde stuks (${item ? item.registrations : ''} registraties) worden verwijderd.`)) return;
    try {
      await api(`/api/counts/${current.id}/items/${encodeURIComponent(del.dataset.idel)}`, { method: 'DELETE' });
      toast('Artikel uit de telling verwijderd', 'ok');
      openCount(current.id);
    } catch (err) {
      toast(err.message, 'error');
    }
  }
});

$('entriesBody').addEventListener('click', async (e) => {
  try {
    const edit = e.target.closest('[data-eedit]');
    const del = e.target.closest('[data-edel]');
    if (edit) {
      const v = prompt('Nieuw aantal:', edit.dataset.q);
      if (v == null) return;
      await api(`/api/entries/${edit.dataset.eedit}`, { method: 'PATCH', body: { quantity: Number(v) } });
    } else if (del) {
      if (!confirm('Deze registratie verwijderen?')) return;
      await api(`/api/entries/${del.dataset.edel}`, { method: 'DELETE' });
    } else return;
    await openCount(current.id);
    loadEntries();
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('dToggle').addEventListener('click', async () => {
  const closing = current.status === 'open';
  if (closing && !confirm('Telling afsluiten? Telefoons kunnen daarna niets meer toevoegen aan deze telling.')) return;
  await api(`/api/counts/${current.id}`, { method: 'PATCH', body: { status: closing ? 'gesloten' : 'open' } });
  toast(closing ? 'Telling afgesloten' : 'Telling heropend', 'ok');
  openCount(current.id);
});

$('dLookup').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '🔎 Bezig met opzoeken…';
  try {
    const r = await api(`/api/counts/${current.id}/lookup-missing`, { method: 'POST' });
    toast(r.checked
      ? `${r.checked} artikelen gecontroleerd: ${r.titles} namen en ${r.prices} prijzen aangevuld`
      : 'Alle artikelen hebben al een naam en prijs', 'ok');
    openCount(current.id);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔎 Ontbrekende gegevens opzoeken';
  }
});

// ---------------- Artikelen ----------------

let searchTimer;
async function loadProducts() {
  const q = $('prodSearch').value.trim();
  const { total, rows } = await api(`/api/products?limit=500${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  $('prodTotal').textContent = `(${fmtNum(total)} in totaal${rows.length < total ? `, ${rows.length} getoond` : ''})`;
  $('prodBody').innerHTML = rows.length ? rows.map((p) => `
    <tr>
      <td class="mono">${esc(p.code)}</td>
      <td>${p.title ? esc(p.title) : '<span class="unknown-text">niet gevonden</span>'}</td>
      <td class="hide-mobile">${esc(p.author || '')}</td>
      <td class="hide-mobile">${esc(p.publisher || '')}</td>
      <td class="num">${fmtPrice(p.price)}</td>
      <td class="hide-mobile muted small">${esc(sourceLabel(p.source))}</td>
      <td class="actions">
        <button class="btn btn-sm" data-edit="${esc(p.code)}">Bewerken</button>
        <button class="btn btn-sm btn-danger" data-pdel="${esc(p.code)}">✕</button>
      </td>
    </tr>`).join('') : '<tr><td colspan="7" class="empty">Geen artikelen. Importeer een artikellijst of begin met tellen: opgezochte artikelen verschijnen hier automatisch.</td></tr>';
}

$('prodSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadProducts, 250); });
$('prodAdd').addEventListener('click', () => editProduct(null));
$('prodBody').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-pdel]');
  if (edit) editProduct(edit.dataset.edit);
  if (del && confirm(`Artikel ${del.dataset.pdel} uit de artikellijst verwijderen? (Tellingen blijven bestaan.)`)) {
    await api(`/api/products/${del.dataset.pdel}`, { method: 'DELETE' });
    loadProducts();
  }
});

$('importForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = $('importFile').files[0];
  if (!file) return;
  const btn = e.submitter;
  btn.disabled = true;
  try {
    const r = await api(`/api/products/import?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' },
    });
    toast(`${r.imported} artikelen geïmporteerd${r.skipped ? `, ${r.skipped} regels overgeslagen (geen geldige code)` : ''}`, 'ok');
    $('importFile').value = '';
    loadProducts();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// ---------------- Artikel-dialoog ----------------

const dlg = $('productDialog');

async function editProduct(code) {
  $('pdHeading').textContent = code ? 'Artikel bewerken' : 'Artikel toevoegen';
  $('pdCode').value = code || '';
  $('pdCode').readOnly = !!code;
  ['pdTitle', 'pdAuthor', 'pdPublisher', 'pdPrice'].forEach((id) => { $(id).value = ''; });
  $('pdRefresh').classList.toggle('hidden', !code);
  if (code) {
    const { rows } = await api(`/api/products?q=${encodeURIComponent(code)}&limit=5`);
    fillDialog(rows.find((r) => r.code === code));
  }
  dlg.showModal();
}

function fillDialog(p) {
  if (!p) return;
  $('pdTitle').value = p.title || '';
  $('pdAuthor').value = p.author || '';
  $('pdPublisher').value = p.publisher || '';
  $('pdPrice').value = p.price != null ? String(p.price).replace('.', ',') : '';
}

$('pdCancel').addEventListener('click', () => dlg.close());

$('pdRefresh').addEventListener('click', async () => {
  try {
    const r = await api(`/api/lookup/${encodeURIComponent($('pdCode').value)}?online=1`);
    if (r.product && r.product.found) {
      // Titel/auteur/uitgever overnemen; een ingevulde prijs blijft staan.
      $('pdTitle').value = r.product.title || $('pdTitle').value;
      $('pdAuthor').value = r.product.author || $('pdAuthor').value;
      $('pdPublisher').value = r.product.publisher || $('pdPublisher').value;
      if (!$('pdPrice').value && r.product.price != null) $('pdPrice').value = String(r.product.price).replace('.', ',');
      toast(`Gevonden via ${sourceLabel(r.product.source)} – klik Opslaan om over te nemen`, 'ok');
    } else {
      toast('Niet gevonden in publieke databases', 'error');
    }
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('productForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api(`/api/products/${encodeURIComponent($('pdCode').value.trim())}`, {
      method: 'PUT',
      body: { title: $('pdTitle').value, author: $('pdAuthor').value, publisher: $('pdPublisher').value, price: $('pdPrice').value },
    });
    dlg.close();
    toast('Artikel opgeslagen', 'ok');
    if (current && !$('view-telling').classList.contains('hidden')) openCount(current.id);
    if (!$('view-artikelen').classList.contains('hidden')) loadProducts();
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------------- Start ----------------
loadPhoneLinks().catch(() => {});
route();
