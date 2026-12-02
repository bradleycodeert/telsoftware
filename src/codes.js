'use strict';

// Hulpfuncties voor het controleren en normaliseren van ISBN/EAN-codes.

function digitsOnly(value) {
  return String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function ean13CheckDigit(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

function isValidGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  // Gewichten 3,1,3,1... gerekend vanaf rechts (zonder controlecijfer).
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += digits[i] * w;
  return (10 - (sum % 10)) % 10 === check;
}

function isValidIsbn10(code) {
  if (!/^\d{9}[\dX]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (code[i] === 'X' ? 10 : Number(code[i])) * (10 - i);
  return sum % 11 === 0;
}

function isbn10To13(isbn10) {
  const base = '978' + isbn10.slice(0, 9);
  return base + ean13CheckDigit(base);
}

/**
 * Normaliseert een gescande/ingetypte code.
 * - ISBN-10 wordt omgezet naar ISBN-13 (zodat dezelfde boeken samen worden geteld)
 * - UPC-A (12 cijfers) wordt EAN-13 met voorloopnul
 * Geeft { code, valid, isBook } terug.
 */
function normalizeCode(raw) {
  let code = digitsOnly(raw);
  if (code.length === 10 && isValidIsbn10(code)) code = isbn10To13(code);
  if (code.length === 12 && isValidGtin(code)) code = '0' + code;
  // Boekenland-supplementen (bijv. 5-cijferige prijscode) negeren als iemand ze mee intypt.
  if ((code.length === 15 || code.length === 18) && isValidGtin(code.slice(0, 13))) code = code.slice(0, 13);
  const valid = isValidGtin(code);
  const isBook = valid && code.length === 13 && (code.startsWith('978') || code.startsWith('979'));
  return { code, valid, isBook };
}

module.exports = { normalizeCode, isValidGtin, isValidIsbn10, isbn10To13 };
