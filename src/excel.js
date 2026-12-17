'use strict';

const ExcelJS = require('exceljs');
const db = require('./db');
const { normalizeCode } = require('./codes');

const EURO = '"€" #,##0.00';
const round2 = (n) => Math.round(n * 100) / 100;

const SOURCE_LABELS = {
  handmatig: 'Handmatig', import: 'Artikellijst', easycb: 'Easy CB (TitelBank)', 'prijs: easycb': 'prijs: Easy CB (TitelBank)', kb: 'Koninklijke Bibliotheek', 'open-library': 'Open Library',
  'google-books': 'Google Books', 'open-food-facts': 'Open Food Facts', 'open-products-facts': 'Open Products Facts',
  upcitemdb: 'UPCitemdb', 'niet gevonden': 'Niet gevonden', 'prijs: google-books': 'prijs: Google Books',
};
const sourceLabel = (s) => (s ? s.split(', ').map((p) => SOURCE_LABELS[p] || p).join(', ') : '');

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F5D50' } };
  row.alignment = { vertical: 'middle' };
}

const NO_CATEGORY = '(geen categorie)';

// Totaal per artikel per categorie (hetzelfde artikel kan in twee categorieën geteld zijn).
function summaryRows(countId) {
  return db.prepare(`
    SELECT e.category_id, COALESCE(c.name, '${NO_CATEGORY}') AS category, COALESCE(c.sort_order, 999999) AS category_order,
           e.code, SUM(e.quantity) AS quantity, COUNT(*) AS registrations,
           p.title, p.author, p.publisher, p.price, p.source
    FROM count_entries e
    LEFT JOIN products p ON p.code = e.code
    LEFT JOIN categories c ON c.id = e.category_id
    WHERE e.count_id = ?
    GROUP BY e.category_id, e.code
    ORDER BY category_order, category, COALESCE(p.title, 'zzz') COLLATE NOCASE, e.code
  `).all(countId);
}

// Totalen per categorie.
function categoryTotals(countId) {
  return db.prepare(`
    SELECT e.category_id, COALESCE(c.name, '${NO_CATEGORY}') AS category, COALESCE(c.sort_order, 999999) AS category_order,
           COUNT(DISTINCT e.code) AS articles, SUM(e.quantity) AS quantity,
           ROUND(COALESCE(SUM(e.quantity * p.price), 0), 2) AS value,
           COUNT(DISTINCT CASE WHEN p.price IS NULL THEN e.code END) AS missing_price
    FROM count_entries e
    LEFT JOIN products p ON p.code = e.code
    LEFT JOIN categories c ON c.id = e.category_id
    WHERE e.count_id = ?
    GROUP BY e.category_id
    ORDER BY category_order, category
  `).all(countId);
}

async function buildCountWorkbook(countId) {
  const count = db.prepare('SELECT * FROM counts WHERE id = ?').get(countId);
  if (!count) return null;
  const rows = summaryRows(countId);
  const cats = categoryTotals(countId);
  const entries = db.prepare(`
    SELECT e.*, p.title, COALESCE(c.name, '${NO_CATEGORY}') AS category
    FROM count_entries e LEFT JOIN products p ON p.code = e.code LEFT JOIN categories c ON c.id = e.category_id
    WHERE e.count_id = ? ORDER BY e.id`).all(countId);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Voorraadtelling';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true; // Excel rekent formules opnieuw uit bij openen

  // --- Tabblad 1: totalen per categorie (formules verwijzen naar tabblad "Telling") ---
  const wsCat = wb.addWorksheet('Per categorie', { views: [{ state: 'frozen', ySplit: 1 }] });
  wsCat.columns = [
    { header: 'Categorie', key: 'category', width: 28 },
    { header: 'Artikelen', key: 'articles', width: 11 },
    { header: 'Stuks', key: 'quantity', width: 10 },
    { header: 'Waarde', key: 'value', width: 15, style: { numFmt: EURO } },
    { header: 'Artikelen zonder prijs', key: 'missing', width: 22 },
  ];
  styleHeader(wsCat.getRow(1));
  const rowsPerCat = (cat) => rows.filter((r) => r.category === cat.category);
  cats.forEach((c, i) => {
    const n = i + 2;
    const own = rowsPerCat(c);
    wsCat.addRow({
      category: c.category,
      articles: { formula: `COUNTIFS(Telling!$A:$A,A${n})`, result: own.length },
      quantity: { formula: `SUMIFS(Telling!$F:$F,Telling!$A:$A,A${n})`, result: c.quantity },
      value: { formula: `SUMIFS(Telling!$H:$H,Telling!$A:$A,A${n})`, result: c.value },
      missing: { formula: `COUNTIFS(Telling!$A:$A,A${n},Telling!$G:$G,"")`, result: own.filter((r) => r.price == null).length },
    });
  });
  const lastCat = cats.length + 1;
  const catTotal = wsCat.addRow({
    category: 'Totaal',
    articles: { formula: `SUM(B2:B${lastCat})`, result: rows.length },
    quantity: { formula: `SUM(C2:C${lastCat})`, result: cats.reduce((s, c) => s + c.quantity, 0) },
    value: { formula: `SUM(D2:D${lastCat})`, result: round2(cats.reduce((s, c) => s + c.value, 0)) },
    missing: { formula: `SUM(E2:E${lastCat})`, result: rows.filter((r) => r.price == null).length },
  });
  catTotal.font = { bold: true };
  catTotal.getCell('value').numFmt = EURO;
  catTotal.border = { top: { style: 'thin' } };

  // --- Tabblad 2: totaal per artikel, per categorie ---
  const ws = wb.addWorksheet('Telling', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Categorie', key: 'category', width: 24 },
    { header: 'EAN / ISBN', key: 'code', width: 17 },
    { header: 'Titel / omschrijving', key: 'title', width: 50 },
    { header: 'Auteur', key: 'author', width: 28 },
    { header: 'Uitgever / merk', key: 'publisher', width: 24 },
    { header: 'Aantal', key: 'quantity', width: 9 },
    { header: 'Prijs', key: 'price', width: 11, style: { numFmt: EURO } },
    { header: 'Waarde', key: 'value', width: 13, style: { numFmt: EURO } },
    { header: 'Bron gegevens', key: 'source', width: 22 },
  ];
  styleHeader(ws.getRow(1));
  rows.forEach((r, i) => {
    const n = i + 2;
    ws.addRow({
      category: r.category,
      code: r.code,
      title: r.title || '(onbekend)',
      author: r.author || '',
      publisher: r.publisher || '',
      quantity: r.quantity,
      price: r.price ?? null,
      value: { formula: `IF(G${n}="","",F${n}*G${n})`, result: r.price != null ? round2(r.price * r.quantity) : undefined },
      source: sourceLabel(r.source),
    });
    ws.getCell(`B${n}`).numFmt = '@'; // code als tekst (geen 9,78E+12)
  });
  const last = rows.length + 1;
  const totalRow = ws.addRow({
    category: 'Totaal',
    title: `${rows.length} artikelregels`,
    quantity: { formula: `SUM(F2:F${last})`, result: rows.reduce((s, r) => s + r.quantity, 0) },
    value: { formula: `SUM(H2:H${last})`, result: round2(rows.reduce((s, r) => s + (r.price != null ? r.price * r.quantity : 0), 0)) },
  });
  totalRow.font = { bold: true };
  totalRow.getCell('value').numFmt = EURO;
  ws.autoFilter = { from: 'A1', to: `I${last}` }; // filteren en sorteren per categorie in Excel

  // --- Tabblad 3: alle losse registraties ---
  const ws2 = wb.addWorksheet('Registraties', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws2.columns = [
    { header: 'Tijdstip', key: 'created_at', width: 20 },
    { header: 'Categorie', key: 'category', width: 24 },
    { header: 'EAN / ISBN', key: 'code', width: 17 },
    { header: 'Titel / omschrijving', key: 'title', width: 45 },
    { header: 'Aantal', key: 'quantity', width: 9 },
    { header: 'Geteld door', key: 'counted_by', width: 18 },
    { header: 'Locatie', key: 'location', width: 18 },
  ];
  styleHeader(ws2.getRow(1));
  entries.forEach((e) => ws2.addRow(e));
  ws2.getColumn('code').numFmt = '@';
  if (entries.length) ws2.autoFilter = { from: 'A1', to: `G${entries.length + 1}` };

  // --- Tabblad 4: gegevens van de telling ---
  const ws3 = wb.addWorksheet('Info');
  ws3.columns = [{ width: 22 }, { width: 50 }];
  [
    ['Telling', count.name],
    ['Opmerkingen', count.notes || ''],
    ['Status', count.status],
    ['Gestart', count.created_at],
    ['Afgesloten', count.closed_at || ''],
    ['Geëxporteerd', new Date().toLocaleString('nl-NL')],
  ].forEach((r) => ws3.addRow(r).getCell(1).font = { bold: true });

  return { workbook: wb, count };
}

// ---------------- Import van een artikellijst (bijv. export uit het kassasysteem) ----------------

const HEADER_MAP = {
  code: ['ean', 'isbn', 'code', 'barcode', 'ean13', 'ean/isbn', 'ean / isbn', 'gtin', 'streepjescode'],
  title: ['titel', 'title', 'naam', 'name', 'omschrijving', 'artikel', 'artikelnaam', 'description', 'titel / omschrijving'],
  author: ['auteur', 'author', 'schrijver'],
  publisher: ['uitgever', 'publisher', 'merk', 'brand', 'leverancier', 'uitgever / merk'],
  price: ['prijs', 'price', 'verkoopprijs', 'adviesprijs', 'prijs incl', 'prijs incl. btw', 'verkoopprijs incl. btw'],
};

function parsePrice(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  let s = String(v).replace(/[€\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,50 -> 1234.50
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text != null) return String(v.text);
    if (v.result != null) return String(v.result);
  }
  return String(v);
}

function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = [';', ',', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

async function readTable(buffer, filename) {
  if (/\.csv$|\.txt$/i.test(filename)) {
    return parseCsv(buffer.toString('utf8').replace(/^﻿/, ''));
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values = [];
    for (let c = 1; c <= row.cellCount; c++) values.push(cellText(row.getCell(c).value));
    rows.push(values);
  });
  return rows;
}

async function importProducts(buffer, filename) {
  const rows = await readTable(buffer, filename);
  if (rows.length < 2) throw new Error('Het bestand bevat geen gegevens.');
  const headers = rows[0].map((h) => String(h).trim().toLowerCase());
  const col = {};
  for (const [key, names] of Object.entries(HEADER_MAP)) {
    const idx = headers.findIndex((h) => names.includes(h));
    if (idx >= 0) col[key] = idx;
  }
  if (col.code == null) {
    throw new Error('Geen kolom met EAN/ISBN gevonden. Gebruik een kolomkop zoals "EAN", "ISBN" of "Barcode".');
  }

  const upsert = db.prepare(`
    INSERT INTO products (code, title, author, publisher, price, source, found, updated_at)
    VALUES (?, ?, ?, ?, ?, 'import', 1, datetime('now','localtime'))
    ON CONFLICT(code) DO UPDATE SET
      title = COALESCE(excluded.title, products.title),
      author = COALESCE(excluded.author, products.author),
      publisher = COALESCE(excluded.publisher, products.publisher),
      price = COALESCE(excluded.price, products.price),
      source = 'import', found = 1, updated_at = excluded.updated_at
  `);

  let imported = 0, skipped = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows.slice(1)) {
      const { code, valid } = normalizeCode(r[col.code]);
      if (!valid) { skipped++; continue; }
      const get = (k) => (col[k] != null && String(r[col[k]] ?? '').trim()) || null;
      upsert.run(code, get('title'), get('author'), get('publisher'), parsePrice(col.price != null ? r[col.price] : null));
      imported++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { imported, skipped, columns: Object.keys(col) };
}

module.exports = { buildCountWorkbook, importProducts, summaryRows, categoryTotals };
