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
`);

module.exports = db;
