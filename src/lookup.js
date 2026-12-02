'use strict';

// Opzoeken van artikelgegevens in publieke databases.
//
// Boeken (ISBN 978/979):
//   - Easy CB API (TitelBank / Centraal Boekhuis)           – titel, auteur, uitgever, winkelprijs incl. btw
//   - Koninklijke Bibliotheek (KB, Nederlandse catalogus)   – titel, auteur, uitgever
//   - Open Library                                          – titel, auteur, uitgever
//   - Google Books (alleen met GOOGLE_BOOKS_API_KEY)        – titel, auteur, soms prijs
// Overige artikelen (EAN):
//   - Open Food Facts / Open Products Facts                 – naam, merk
//   - UPCitemdb (gratis proefversie, max. ~100 per dag)     – naam, merk
//
// Let op: behalve Easy CB API (boeken) geven publieke databases geen Nederlandse verkoopprijs.
// Voor overige artikelen komen prijzen uit een geïmporteerde artikellijst (kassasysteem)
// of worden ze handmatig ingevuld.

const db = require('./db');

const TIMEOUT_MS = Number(process.env.LOOKUP_TIMEOUT_MS || 6000);
const NOT_FOUND_RETRY_DAYS = 7;
const UA = 'telsoftware-voorraadtelling/1.0';

async function fetchWithTimeout(url, asText = false, extraHeaders = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const headers = { 'User-Agent': UA, Accept: asText ? '*/*' : 'application/json', ...extraHeaders };
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return asText ? await res.text() : await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function xmlValues(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g');
  const out = [];
  let m;
  while ((m = re.exec(xml))) out.push(decodeXml(m[1]).trim());
  return out;
}

// "Wieringa, Tommy" -> "Tommy Wieringa"
function flipName(name) {
  const m = /^([^,]+),\s*(.+)$/.exec(name);
  return m ? `${m[2]} ${m[1]}` : name;
}

// "Bezige Bij b.v., Uitgeverij De" -> "Uitgeverij De Bezige Bij b.v."
function tidyPublisher(name) {
  const m = /^(.+?),\s*((?:Uitgeverij|Uitgevers|Uitgeversmaatschappij)\b.*)$/i.exec(name || '');
  return m ? `${m[2]} ${m[1]}` : name || null;
}

// Easy CB API: gratis, onofficiële toegang tot de TitelBank van het Centraal Boekhuis.
// Antwoord is platte tekst met regels "sleutel:waarde"; vóór "mutationlog:" staan de vereenvoudigde velden.
// De site vraagt bij geautomatiseerd gebruik een contact-e-mailadres mee te sturen (EASYCB_CONTACT).
async function fromEasyCB(isbn) {
  if (process.env.EASYCB_DISABLED === '1') return null;
  const contact = process.env.EASYCB_CONTACT;
  const text = await fetchWithTimeout(`https://easycbapi.nl/isbn/${isbn}`, true, contact ? { contact } : {});
  if (!text) return null;
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('mutationlog:')) break;
    const i = line.indexOf(':');
    if (i > 0) fields[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (fields.isbn !== isbn || !fields.title) return null; // lege of onvolledige records negeren
  const price = Number(fields.price);
  return {
    title: fields.title,
    author: fields.author || null,
    publisher: tidyPublisher(fields.publisher),
    price: Number.isFinite(price) && price > 0 ? price : null,
    source: 'easycb',
  };
}

async function fromKB(isbn) {
  const url = `https://jsru.kb.nl/sru/sru?version=1.2&operation=searchRetrieve&x-collection=GGC&recordSchema=dc&maximumRecords=1&query=${isbn}`;
  const xml = await fetchWithTimeout(url, true);
  if (!xml) return null;
  const titles = xmlValues(xml, 'dc:title');
  if (!titles.length) return null;
  const ids = xmlValues(xml, 'dc:identifier');
  if (!ids.some((id) => id.replace(/-/g, '') === isbn)) return null; // zeker weten dat het om dit ISBN gaat
  const publisher = xmlValues(xml, 'dc:publisher')[0];
  return {
    title: titles.length > 1 ? `${titles[0]} : ${titles.slice(1).join(' : ')}` : titles[0],
    author: xmlValues(xml, 'dc:creator').map(flipName).join(', ') || null,
    publisher: publisher ? publisher.replace(/^.*?:\s*/, '') : null,
    source: 'kb',
  };
}

async function fromOpenLibrary(isbn) {
  const data = await fetchWithTimeout(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const book = data && data[`ISBN:${isbn}`];
  if (!book || !book.title) return null;
  return {
    title: book.subtitle ? `${book.title} : ${book.subtitle}` : book.title,
    author: (book.authors || []).map((a) => a.name).join(', ') || null,
    publisher: (book.publishers || []).map((p) => p.name).join(', ') || null,
    source: 'open-library',
  };
}

async function fromGoogleBooks(isbn) {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  if (!key) return null;
  const data = await fetchWithTimeout(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&country=NL&key=${encodeURIComponent(key)}`);
  const item = data && data.items && data.items[0];
  if (!item) return null;
  const info = item.volumeInfo || {};
  const sale = item.saleInfo || {};
  const priceObj = sale.listPrice || sale.retailPrice;
  return {
    title: info.subtitle ? `${info.title} : ${info.subtitle}` : info.title,
    author: (info.authors || []).join(', ') || null,
    publisher: info.publisher || null,
    price: priceObj && priceObj.currencyCode === 'EUR' ? priceObj.amount : null,
    source: 'google-books',
  };
}

async function fromOpenFacts(ean) {
  for (const host of ['world.openfoodfacts.org', 'world.openproductsfacts.org']) {
    try {
      const data = await fetchWithTimeout(`https://${host}/api/v2/product/${ean}.json?fields=product_name,product_name_nl,brands,quantity`);
      const p = data && data.status === 1 && data.product;
      const name = p && (p.product_name_nl || p.product_name);
      if (name) {
        return {
          title: [name, p.quantity].filter(Boolean).join(' '),
          publisher: p.brands || null,
          source: host.includes('food') ? 'open-food-facts' : 'open-products-facts',
        };
      }
    } catch (_) { /* volgende bron proberen */ }
  }
  return null;
}

async function fromUpcItemDb(ean) {
  const data = await fetchWithTimeout(`https://api.upcitemdb.com/prod/trial/lookup?upc=${ean}`);
  const item = data && data.items && data.items[0];
  if (!item || !item.title) return null;
  return { title: item.title, publisher: item.brand || null, source: 'upcitemdb' };
}

function settledValue(r) {
  return r.status === 'fulfilled' ? r.value : null;
}

async function lookupOnline(code, isBook) {
  if (isBook) {
    // Easy CB (TitelBank) heeft voor Nederlandse/Vlaamse boeken titel én prijs: als die iets vindt, klaar.
    // Anders de KB (snel) en Open Library (traag) als reserve voor de titel.
    const cbP = fromEasyCB(code).catch((err) => { console.warn(`Easy CB API (${code}):`, err.message); return null; });
    const kbP = fromKB(code).catch(() => null);
    const cb = await cbP;
    if (cb) return cb;
    const olP = fromOpenLibrary(code).catch(() => null);
    const gbP = fromGoogleBooks(code).catch(() => null);
    const kbFirst = await kbP;
    if (kbFirst && !process.env.GOOGLE_BOOKS_API_KEY) return { ...kbFirst, price: null };
    const [kb, ol, gb] = (await Promise.allSettled([kbP, olP, gbP])).map(settledValue);
    const best = kb || ol || gb;
    if (!best) return null;
    return {
      title: best.title,
      author: best.author || (ol && ol.author) || (gb && gb.author) || null,
      publisher: best.publisher || (ol && ol.publisher) || (gb && gb.publisher) || null,
      price: gb && gb.price != null ? gb.price : null,
      source: [best.source, gb && gb.price != null && best !== gb ? 'prijs: google-books' : null].filter(Boolean).join(', '),
    };
  }
  const [off, upc] = (await Promise.allSettled([fromOpenFacts(code), fromUpcItemDb(code)])).map(settledValue);
  const best = off || upc;
  return best ? { title: best.title, author: null, publisher: best.publisher, price: null, source: best.source } : null;
}

const getProduct = db.prepare('SELECT * FROM products WHERE code = ?');
const saveProduct = db.prepare(`
  INSERT INTO products (code, title, author, publisher, price, source, found, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
  ON CONFLICT(code) DO UPDATE SET
    title = excluded.title, author = excluded.author, publisher = excluded.publisher, price = excluded.price,
    source = excluded.source, found = excluded.found, updated_at = excluded.updated_at
`);

const PROTECTED_SOURCES = ['handmatig', 'import'];
const isProtected = (p) => PROTECTED_SOURCES.some((s) => (p.source || '').startsWith(s));

// Lopende zoekopdrachten delen, zodat twee telefoons die tegelijk hetzelfde boek scannen
// niet twee keer dezelfde externe aanvraag doen.
const inflight = new Map();
// Boeken waarvoor al (zonder succes) een prijs is gezocht sinds de server draait.
const priceTried = new Set();

function isStaleNotFound(p) {
  if (p.found) return false;
  const age = Date.now() - new Date(p.updated_at.replace(' ', 'T')).getTime();
  return age > NOT_FOUND_RETRY_DAYS * 86400000;
}

// Eerder opgezocht boek zonder prijs (bijv. van vóór Easy CB): één keer opnieuw proberen.
function needsPrice(p, isBook) {
  return isBook && p.found && p.price == null && !(p.source || '').includes('easycb') && !priceTried.has(p.code);
}

/** Combineert bestaande gegevens met een nieuw online resultaat en slaat het op. */
function store(code, existing, r) {
  if (!r) {
    if (!existing || !existing.found) saveProduct.run(code, null, null, null, null, 'niet gevonden', 0);
    return;
  }
  if (!existing || !existing.found) {
    saveProduct.run(code, r.title, r.author, r.publisher, r.price, r.source, 1);
  } else if (isProtected(existing)) {
    // Handmatige/geïmporteerde gegevens nooit overschrijven, alleen lege velden aanvullen.
    const addsPrice = existing.price == null && r.price != null;
    saveProduct.run(code, existing.title ?? r.title, existing.author ?? r.author, existing.publisher ?? r.publisher,
      existing.price ?? r.price, addsPrice ? `${existing.source}, prijs: ${r.source}` : existing.source, 1);
  } else {
    saveProduct.run(code, r.title, r.author ?? existing.author, r.publisher ?? existing.publisher,
      r.price ?? existing.price, r.source, 1);
  }
}

/**
 * Geeft artikelgegevens terug: eerst uit de eigen database, anders online opzoeken
 * (resultaat wordt opgeslagen). Handmatige en geïmporteerde gegevens worden nooit overschreven.
 */
async function lookup(code, isBook, { force = false } = {}) {
  const existing = getProduct.get(code);
  if (existing && !force && !isStaleNotFound(existing) && !needsPrice(existing, isBook)) return existing;

  if (!inflight.has(code)) {
    inflight.set(code, (async () => {
      try {
        const r = await lookupOnline(code, isBook);
        if (isBook && (!r || r.price == null)) priceTried.add(code);
        store(code, existing, r);
      } catch (err) {
        console.warn(`Opzoeken van ${code} mislukt:`, err.message);
      }
      return getProduct.get(code) || null;
    })().finally(() => inflight.delete(code)));
  }
  return inflight.get(code);
}

module.exports = { lookup, lookupOnline };
