'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const express = require('express');

const db = require('./src/db');
const { normalizeCode } = require('./src/codes');
const { lookup, lookupOnline } = require('./src/lookup');
const { buildCountWorkbook, importProducts, summaryRows } = require('./src/excel');

const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

const app = express();
app.use(express.json());

// ---------------- Beveiliging beheer (optioneel) ----------------
// Stel ADMIN_PASSWORD in om de beheerpagina en beheerfuncties met een wachtwoord te beveiligen.
function requireAdmin(req, res, next) {
  if (!ADMIN_PASSWORD) return next();
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const pass = Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':');
    const a = Buffer.from(pass), b = Buffer.from(ADMIN_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Voorraadtelling beheer", charset="UTF-8"');
  res.status(401).send('Inloggen vereist');
}

app.get(['/admin', '/admin.html'], requireAdmin, (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/html5-qrcode.min.js', (req, res) => res.sendFile(require.resolve('html5-qrcode/html5-qrcode.min.js')));

// Hulpfunctie voor async routes: fouten netjes als JSON teruggeven.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function getCount(id) {
  const count = db.prepare('SELECT * FROM counts WHERE id = ?').get(Number(id));
  if (!count) throw httpError(404, 'Telling niet gevonden');
  return count;
}

const countStatsSql = `
  SELECT c.*,
    (SELECT COUNT(*) FROM count_entries e WHERE e.count_id = c.id) AS registrations,
    (SELECT COUNT(DISTINCT code) FROM count_entries e WHERE e.count_id = c.id) AS articles,
    (SELECT COALESCE(SUM(quantity), 0) FROM count_entries e WHERE e.count_id = c.id) AS total_quantity,
    (SELECT COALESCE(SUM(e.quantity * p.price), 0) FROM count_entries e JOIN products p ON p.code = e.code WHERE e.count_id = c.id) AS total_value,
    (SELECT MAX(created_at) FROM count_entries e WHERE e.count_id = c.id) AS last_entry_at
  FROM counts c`;

// ---------------- Tellingen ----------------

app.get('/api/counts', (req, res) => {
  const where = req.query.status ? 'WHERE c.status = ?' : '';
  const params = req.query.status ? [req.query.status] : [];
  res.json(db.prepare(`${countStatsSql} ${where} ORDER BY c.id DESC`).all(...params));
});

app.post('/api/counts', requireAdmin, (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) throw httpError(400, 'Geef de telling een naam');
  const { lastInsertRowid } = db.prepare('INSERT INTO counts (name, notes) VALUES (?, ?)').run(name, req.body.notes || null);
  res.status(201).json(db.prepare(`${countStatsSql} WHERE c.id = ?`).get(lastInsertRowid));
});

app.get('/api/counts/:id', (req, res) => {
  getCount(req.params.id);
  const count = db.prepare(`${countStatsSql} WHERE c.id = ?`).get(Number(req.params.id));
  res.json({ ...count, items: summaryRows(count.id) });
});

app.patch('/api/counts/:id', requireAdmin, (req, res) => {
  const count = getCount(req.params.id);
  const name = req.body.name != null ? String(req.body.name).trim() || count.name : count.name;
  const notes = req.body.notes !== undefined ? req.body.notes : count.notes;
  let status = count.status, closedAt = count.closed_at;
  if (req.body.status && req.body.status !== count.status) {
    if (!['open', 'gesloten'].includes(req.body.status)) throw httpError(400, 'Ongeldige status');
    status = req.body.status;
    closedAt = status === 'gesloten' ? new Date().toLocaleString('sv-SE').slice(0, 19) : null;
  }
  db.prepare('UPDATE counts SET name = ?, notes = ?, status = ?, closed_at = ? WHERE id = ?').run(name, notes, status, closedAt, count.id);
  res.json(db.prepare(`${countStatsSql} WHERE c.id = ?`).get(count.id));
});

app.delete('/api/counts/:id', requireAdmin, (req, res) => {
  const count = getCount(req.params.id);
  db.prepare('DELETE FROM counts WHERE id = ?').run(count.id);
  res.status(204).end();
});

app.get('/api/counts/:id/export.xlsx', requireAdmin, wrap(async (req, res) => {
  const result = await buildCountWorkbook(Number(req.params.id));
  if (!result) throw httpError(404, 'Telling niet gevonden');
  const safeName = result.count.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'telling';
  const fileName = `Telling_${safeName}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  await result.workbook.xlsx.write(res);
  res.end();
}));

// ---------------- Registraties (tellen) ----------------

app.get('/api/counts/:id/entries', (req, res) => {
  const count = getCount(req.params.id);
  const limit = Math.min(Number(req.query.limit) || 50, 5000);
  const filters = ['e.count_id = ?'];
  const params = [count.id];
  if (req.query.code) { filters.push('e.code = ?'); params.push(req.query.code); }
  if (req.query.counted_by) { filters.push('e.counted_by = ?'); params.push(req.query.counted_by); }
  res.json(db.prepare(`
    SELECT e.*, p.title, p.price FROM count_entries e LEFT JOIN products p ON p.code = e.code
    WHERE ${filters.join(' AND ')} ORDER BY e.id DESC LIMIT ?`).all(...params, limit));
});

function totalForCode(countId, code) {
  return db.prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM count_entries WHERE count_id = ? AND code = ?').get(countId, code).total;
}

app.post('/api/counts/:id/entries', wrap(async (req, res) => {
  const count = getCount(req.params.id);
  if (count.status !== 'open') throw httpError(409, 'Deze telling is afgesloten');
  const { code, valid } = normalizeCode(req.body.code);
  if (!code) throw httpError(400, 'Geen code opgegeven');
  if (!valid && !req.body.allowInvalid) throw httpError(422, `Ongeldige EAN/ISBN-code: ${code}`);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > 100000) throw httpError(400, 'Ongeldig aantal');

  const { lastInsertRowid } = db.prepare(
    'INSERT INTO count_entries (count_id, code, quantity, counted_by, location) VALUES (?, ?, ?, ?, ?)'
  ).run(count.id, code, quantity, (req.body.counted_by || '').trim() || null, (req.body.location || '').trim() || null);
  const entry = db.prepare('SELECT * FROM count_entries WHERE id = ?').get(lastInsertRowid);
  const product = db.prepare('SELECT * FROM products WHERE code = ?').get(code) || null;
  res.status(201).json({ entry, product, total: totalForCode(count.id, code) });
}));

app.patch('/api/entries/:id', (req, res) => {
  const entry = db.prepare('SELECT e.*, c.status FROM count_entries e JOIN counts c ON c.id = e.count_id WHERE e.id = ?').get(Number(req.params.id));
  if (!entry) throw httpError(404, 'Registratie niet gevonden');
  if (entry.status !== 'open') throw httpError(409, 'Deze telling is afgesloten');
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > 100000) throw httpError(400, 'Ongeldig aantal');
  db.prepare('UPDATE count_entries SET quantity = ? WHERE id = ?').run(quantity, entry.id);
  res.json({ ...entry, quantity, total: totalForCode(entry.count_id, entry.code) });
});

app.delete('/api/entries/:id', (req, res) => {
  const entry = db.prepare('SELECT e.*, c.status FROM count_entries e JOIN counts c ON c.id = e.count_id WHERE e.id = ?').get(Number(req.params.id));
  if (!entry) throw httpError(404, 'Registratie niet gevonden');
  if (entry.status !== 'open') throw httpError(409, 'Deze telling is afgesloten');
  db.prepare('DELETE FROM count_entries WHERE id = ?').run(entry.id);
  res.json({ deleted: entry.id, code: entry.code, total: totalForCode(entry.count_id, entry.code) });
});

// Een artikel (alle registraties van één code) in zijn geheel uit een telling verwijderen.
app.delete('/api/counts/:id/items/:code', (req, res) => {
  const count = getCount(req.params.id);
  if (count.status !== 'open') throw httpError(409, 'Deze telling is afgesloten. Heropen de telling om iets te verwijderen.');
  const { code } = normalizeCode(req.params.code);
  const { changes } = db.prepare('DELETE FROM count_entries WHERE count_id = ? AND code = ?').run(count.id, code);
  if (!changes) throw httpError(404, 'Dit artikel staat niet in de telling');
  res.json({ code, deletedEntries: changes });
});

// ---------------- Artikelen / opzoeken ----------------

app.get('/api/lookup/:code', wrap(async (req, res) => {
  const { code, valid, isBook } = normalizeCode(req.params.code);
  if (!valid) return res.status(422).json({ code, valid, error: `Ongeldige EAN/ISBN-code: ${code || req.params.code}` });
  if (req.query.online === '1') {
    // Alleen online opzoeken, zonder op te slaan (voor het bewerkvenster in beheer).
    const online = await lookupOnline(code, isBook);
    return res.json({ code, valid, isBook, product: online ? { code, ...online, found: 1 } : null });
  }
  const product = await lookup(code, isBook, { force: req.query.refresh === '1' });
  const countId = Number(req.query.count);
  res.json({ code, valid, isBook, product, total: countId ? totalForCode(countId, code) : undefined });
}));

app.get('/api/products', (req, res) => {
  const q = String(req.query.q || '').trim();
  const limit = Math.min(Number(req.query.limit) || 200, 5000);
  const rows = q
    ? db.prepare(`SELECT * FROM products WHERE code LIKE ? OR title LIKE ? OR author LIKE ? OR publisher LIKE ?
                  ORDER BY updated_at DESC LIMIT ?`).all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, limit)
    : db.prepare('SELECT * FROM products ORDER BY updated_at DESC LIMIT ?').all(limit);
  const total = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  res.json({ total, rows });
});

app.put('/api/products/:code', (req, res) => {
  const { code, valid } = normalizeCode(req.params.code);
  if (!valid) throw httpError(422, 'Ongeldige EAN/ISBN-code');
  const clean = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
  let price = req.body.price;
  if (price === '' || price == null) price = null;
  else {
    price = Number(String(price).replace(',', '.'));
    if (!Number.isFinite(price) || price < 0) throw httpError(400, 'Ongeldige prijs');
  }
  db.prepare(`
    INSERT INTO products (code, title, author, publisher, price, source, found, updated_at)
    VALUES (?, ?, ?, ?, ?, 'handmatig', 1, datetime('now','localtime'))
    ON CONFLICT(code) DO UPDATE SET title = excluded.title, author = excluded.author,
      publisher = excluded.publisher, price = excluded.price, source = 'handmatig', found = 1,
      updated_at = excluded.updated_at
  `).run(code, clean(req.body.title), clean(req.body.author), clean(req.body.publisher), price);
  res.json(db.prepare('SELECT * FROM products WHERE code = ?').get(code));
});

app.delete('/api/products/:code', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM products WHERE code = ?').run(req.params.code);
  res.status(204).end();
});

app.post('/api/products/import', requireAdmin, express.raw({ type: '*/*', limit: '50mb' }), wrap(async (req, res) => {
  const fileName = String(req.query.filename || 'import.xlsx');
  if (!req.body || !req.body.length) throw httpError(400, 'Leeg bestand');
  res.json(await importProducts(req.body, fileName));
}));

// Artikelen in een telling zonder naam of prijs (opnieuw) online opzoeken.
app.post('/api/counts/:id/lookup-missing', requireAdmin, wrap(async (req, res) => {
  const count = getCount(req.params.id);
  const codes = db.prepare(`
    SELECT DISTINCT e.code FROM count_entries e LEFT JOIN products p ON p.code = e.code
    WHERE e.count_id = ? AND (p.code IS NULL OR p.title IS NULL OR p.price IS NULL)`).all(count.id).map((r) => r.code);
  let titles = 0, prices = 0;
  for (const code of codes) {
    const { isBook } = normalizeCode(code);
    const before = db.prepare('SELECT title, price FROM products WHERE code = ?').get(code) || {};
    const p = await lookup(code, isBook, { force: true });
    if (p && p.title && !before.title) titles++;
    if (p && p.price != null && before.price == null) prices++;
  }
  res.json({ checked: codes.length, titles, prices });
}));

app.get('/api/info', (req, res) => {
  const phoneUrls = process.env.PUBLIC_URL
    ? [process.env.PUBLIC_URL.replace(/\/$/, '') + '/']
    : lanAddresses().map((ip) => `https://${ip}:${HTTPS_PORT}/`);
  res.json({ adminProtected: Boolean(ADMIN_PASSWORD), googleBooks: Boolean(process.env.GOOGLE_BOOKS_API_KEY), phoneUrls });
});

// QR-code zodat telefoons de telpagina snel kunnen openen.
app.get('/api/qr.svg', wrap(async (req, res) => {
  const text = String(req.query.text || '').slice(0, 500);
  if (!/^https?:\/\//.test(text)) throw httpError(400, 'Ongeldige link');
  const svg = await require('qrcode').toString(text, { type: 'svg', margin: 1, width: 220 });
  res.type('image/svg+xml').send(svg);
}));

// Foutafhandeling
app.use('/api', (req, res) => res.status(404).json({ error: 'Niet gevonden' }));
app.use((err, req, res, next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Er ging iets mis op de server' });
});

// ---------------- Starten (HTTP + HTTPS) ----------------
// Een telefooncamera werkt in de browser alleen via HTTPS (of op localhost).
// Daarom start de server ook een HTTPS-versie met een zelfondertekend certificaat.

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}

async function loadOrCreateCert() {
  const certFile = process.env.TLS_CERT || path.join(DATA_DIR, 'cert.pem');
  const keyFile = process.env.TLS_KEY || path.join(DATA_DIR, 'key.pem');
  const ips = lanAddresses();
  const ipsFile = path.join(DATA_DIR, 'cert-ips.txt');
  const custom = Boolean(process.env.TLS_CERT);
  const ipsChanged = !custom && (!fs.existsSync(ipsFile) || fs.readFileSync(ipsFile, 'utf8') !== ips.join(','));
  if (fs.existsSync(certFile) && fs.existsSync(keyFile) && !ipsChanged) {
    return { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) };
  }
  if (custom) throw new Error(`Certificaat niet gevonden: ${certFile}`);
  const selfsigned = require('selfsigned');
  const altNames = [{ type: 2, value: 'localhost' }, { type: 2, value: os.hostname() }, { type: 7, ip: '127.0.0.1' }, ...ips.map((ip) => ({ type: 7, ip }))];
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'voorraadtelling.local' }], {
    keySize: 2048, algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 5 * 365 * 86400000),
    extensions: [{ name: 'subjectAltName', altNames }],
  });
  fs.writeFileSync(certFile, pems.cert);
  fs.writeFileSync(keyFile, pems.private);
  fs.writeFileSync(ipsFile, ips.join(','));
  return { cert: pems.cert, key: pems.private };
}

(async () => {
  http.createServer(app).listen(PORT, () => {
    console.log(`\nVoorraadtelling draait.`);
    console.log(`  Beheer (op deze computer):  http://localhost:${PORT}/admin.html`);
  });
  if (process.env.DISABLE_HTTPS === '1') return;
  try {
    const tls = await loadOrCreateCert();
    https.createServer(tls, app).listen(HTTPS_PORT, () => {
      for (const ip of lanAddresses()) {
        console.log(`  Tellen op telefoon:         https://${ip}:${HTTPS_PORT}/`);
        console.log(`  Beheer via netwerk:         https://${ip}:${HTTPS_PORT}/admin.html`);
      }
      console.log('  (Telefoon geeft eenmalig een certificaatwaarschuwing: kies "Toch doorgaan".)\n');
      if (!process.env.EASYCB_CONTACT && process.env.EASYCB_DISABLED !== '1') {
        console.log('  Tip: vul EASYCB_CONTACT (je e-mailadres) in het bestand .env in voor het opzoeken van boekprijzen.\n');
      }
    });
  } catch (err) {
    console.warn('HTTPS kon niet worden gestart:', err.message);
  }
})();
