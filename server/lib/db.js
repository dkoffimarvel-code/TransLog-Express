'use strict';
// Accès base de données : SQLite intégré à Node (node:sqlite), aucune dépendance native.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

let db = null;
let dbPath = null;

function dataDir() {
  const d = process.env.KODE_DATA_DIR || path.join(__dirname, '..', '..', 'data');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function open(file) {
  if (db) return db;
  dbPath = file || process.env.KODE_DB || path.join(dataDir(), 'translog.db');
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000;');
  return db;
}

function close() { if (db) { db.close(); db = null; } }
function getPath() { return dbPath; }
function raw() { return open(); }

function clean(v) {
  if (v === undefined) return null;
  if (v === true) return 1;
  if (v === false) return 0;
  if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v;
}
const cleanAll = (params) => params.map(clean);

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) { s = open().prepare(sql); cache.set(sql, s); if (cache.size > 2000) cache.clear(); }
  return s;
}

function all(sql, ...p) { return stmt(sql).all(...cleanAll(p)).map(r => ({ ...r })); }
function one(sql, ...p) { const r = stmt(sql).get(...cleanAll(p)); return r ? { ...r } : null; }
function run(sql, ...p) { return stmt(sql).run(...cleanAll(p)); }
function exec(sql) { open().exec(sql); cache.clear(); }
function val(sql, ...p) { const r = stmt(sql).get(...cleanAll(p)); if (!r) return null; return Object.values(r)[0]; }

function insert(table, obj) {
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
  const sql = `INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  const r = run(sql, ...keys.map(k => obj[k]));
  return Number(r.lastInsertRowid);
}

function update(table, id, obj) {
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined && k !== 'id');
  if (!keys.length) return;
  run(`UPDATE "${table}" SET ${keys.map(k => `"${k}" = ?`).join(',')} WHERE id = ?`, ...keys.map(k => obj[k]), id);
}

function get(table, id) { return one(`SELECT * FROM "${table}" WHERE id = ?`, id); }

let txDepth = 0;
function tx(fn) {
  if (txDepth > 0) {
    const sp = 'sp' + txDepth;
    txDepth++;
    open().exec(`SAVEPOINT ${sp}`);
    try { const r = fn(); open().exec(`RELEASE ${sp}`); return r; }
    catch (e) { open().exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`); throw e; }
    finally { txDepth--; }
  }
  txDepth++;
  open().exec('BEGIN');
  try { const r = fn(); open().exec('COMMIT'); return r; }
  catch (e) { try { open().exec('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
  finally { txDepth--; }
}

function columns(table) { return all(`PRAGMA table_info("${table}")`).map(c => c.name); }
function tableExists(t) { return !!one(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, t); }

module.exports = { open, close, raw, all, one, run, exec, val, insert, update, get, tx, columns, tableExists, dataDir, getPath };
