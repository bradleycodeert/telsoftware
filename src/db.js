'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'voorraad.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS counts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'open',   -- open | gesloten
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  closed_at   TEXT
);

-- Elke registratie op een telefoon is één regel. Per code wordt alles opgeteld,
-- zodat meerdere mensen tegelijk (bijv. op verschillende plekken) kunnen tellen.
CREATE TABLE IF NOT EXISTS count_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  count_id    INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  quantity    INTEGER NOT NULL,
  counted_by  TEXT,
  location    TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_entries_count ON count_entries(count_id, code);

-- Artikelgegevens: handmatig ingevoerd, geïmporteerd of opgezocht in een publieke database.
CREATE TABLE IF NOT EXISTS products (
  code        TEXT PRIMARY KEY,
  title       TEXT,
  author      TEXT,
  publisher   TEXT,
  price       REAL,
  source      TEXT,          -- handmatig | import | google-books | open-library | ...
  found       INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Categorieën / productgroepen waarin geteld wordt (beheerbaar op de beheerpagina).
CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1
);
`);

// Bestaande databases bijwerken: categorie per registratie.
const entryColumns = db.prepare('PRAGMA table_info(count_entries)').all().map((c) => c.name);
if (!entryColumns.includes('category_id')) {
  db.exec('ALTER TABLE count_entries ADD COLUMN category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_entries_category ON count_entries(count_id, category_id, code)');

// Standaardcategorieën bij de eerste start. Daarna zijn ze aan te passen op de beheerpagina.
const DEFAULT_CATEGORIES = [
  'Boeken Nederlands',
  'Boeken Engels',
  'Boeken overige talen',
  'Kinderboeken',
  'Tweedehands boeken',
  'Tijdschriften',
  'Kantoorartikelen',
  'Wenskaarten',
  "Agenda's & kalenders",
  'Hobby & creatief',
  'Speelgoed',
  'Cadeauartikelen',
  'Servicebalie',
  'Overig',
];
if (db.prepare('SELECT COUNT(*) AS n FROM categories').get().n === 0) {
  const insert = db.prepare('INSERT INTO categories (name, sort_order) VALUES (?, ?)');
  DEFAULT_CATEGORIES.forEach((name, i) => insert.run(name, (i + 1) * 10));
}

module.exports = db;
