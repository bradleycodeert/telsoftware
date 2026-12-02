'use strict';

// Gedeelde hulpfuncties voor de tel- en beheerpagina.

async function api(path, options = {}) {
  const opts = { ...options, headers: { ...(options.headers || {}) } };
  if (opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) && !(opts.body instanceof ArrayBuffer)) {
    opts.body = JSON.stringify(opts.body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, opts);
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Fout ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function isValidGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return false;
  const d = code.split('').map(Number);
  const check = d.pop();
  let sum = 0;
  for (let i = d.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += d[i] * w;
  return (10 - (sum % 10)) % 10 === check;
}

const euro =new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
function fmtPrice(v) { return v == null ? '' : euro.format(v); }
function fmtNum(v) { return new Intl.NumberFormat('nl-NL').format(v || 0); }
function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s.replace(' ', 'T'));
  return d.toLocaleString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtTime(s) {
  if (!s) return '';
  return new Date(s.replace(' ', 'T')).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
}

let toastTimer;
function toast(message, type = '') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), type === 'error' ? 4500 : 2500);
}

const SOURCE_LABELS = {
  handmatig: 'Handmatig',
  import: 'Artikellijst',
  easycb: 'Easy CB (TitelBank)', 'prijs: easycb': 'prijs: Easy CB (TitelBank)', kb: 'Koninklijke Bibliotheek',
  'open-library': 'Open Library',
  'google-books': 'Google Books',
  'open-food-facts': 'Open Food Facts',
  'open-products-facts': 'Open Products Facts',
  upcitemdb: 'UPCitemdb',
  'niet gevonden': 'Niet gevonden',
};
function sourceLabel(s) {
  if (!s) return '';
  return s.split(', ').map((part) => SOURCE_LABELS[part] || part).join(', ');
}
