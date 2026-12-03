'use strict';
// Accès base de données PostgreSQL.
// Les règles métier sont écrites de façon synchrone : les requêtes partent vers un fil d'exécution dédié
// (pg-worker.js) qui détient une connexion unique, et le fil principal attend la réponse (Atomics).
// Connexion : DATABASE_URL (par défaut postgresql://postgres:postgres@localhost:5432/translog).
require('./env');
const fs = require('fs');
const path = require('path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');

const DEFAULT_URL = 'postgresql://postgres:postgres@localhost:5432/translog';
let dbUrl = null;

function dataDir() {
  const d = process.env.KODE_DATA_DIR || path.join(__dirname, '..', '..', 'data');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function url() { return dbUrl || process.env.DATABASE_URL || DEFAULT_URL; }
/** URL sans mot de passe, pour affichage */
function getPath() { return url().replace(/\/\/([^:/@]+):[^@]*@/, '//$1:••••@'); }

function connect(u) {
  const ch = new MessageChannel();
  const sig = new Int32Array(new SharedArrayBuffer(4));
  const w = new Worker(path.join(__dirname, 'pg-worker.js'), { workerData: { url: u, port: ch.port2, signal: sig }, transferList: [ch.port2] });
  w.unref(); ch.port1.unref();
  const conn = {
    call(msg, timeout = Number(process.env.KODE_DB_TIMEOUT_MS) || 120000) {
      Atomics.store(sig, 0, 0);
      ch.port1.postMessage(msg);
      if (Atomics.wait(sig, 0, 0, timeout) === 'timed-out') throw new Error('Délai dépassé pour la requête SQL');
      const r = receiveMessageOnPort(ch.port1);
      if (!r) throw new Error('Réponse de la base absente');
      const m = r.message;
      if (!m.ok) { const e = new Error(m.error.message); e.code = m.error.code; e.detail = m.error.detail; e.sql = msg.text; throw e; }
      return m;
    },
    end() { try { conn.call({ op: 'end' }, 5000); } catch (e) { /* déjà fermée */ } w.terminate(); },
  };
  return conn;
}

/** Crée la base si elle n'existe pas encore (droit CREATEDB requis) */
function ensureDatabase(u = process.env.DATABASE_URL || DEFAULT_URL) {
  const name = dbName(u);
  const admin = connect(adminUrl(u));
  try {
    admin.call({ op: 'init' });
    const exists = admin.call({ text: 'SELECT 1 FROM pg_database WHERE datname = $1', values: [name] }).rows.length;
    if (!exists) admin.call({ text: `CREATE DATABASE "${name.replace(/"/g, '""')}"` });
    return !exists;
  } finally { admin.end(); }
}
function adminExec(sql, u = url()) { const a = connect(adminUrl(u)); try { a.call({ op: 'init' }); return a.call({ text: sql }); } finally { a.end(); } }

let conn = null;
function open(u) {
  if (conn) return;
  dbUrl = u || process.env.DATABASE_URL || DEFAULT_URL;
  conn = connect(dbUrl);
  try { conn.call({ op: 'init' }); }
  catch (e) { conn.end(); conn = null; throw new Error(`Connexion PostgreSQL impossible (${getPath()}) : ${e.message}`); }
}
function close() {
  if (!conn) return;
  conn.end(); conn = null; colCache.clear();
}
function call(msg, timeout) { if (!conn) open(); return conn.call(msg, timeout); }

// Paramètres « ? » → « $1, $2… » (hors chaînes et identifiants entre guillemets)
const sqlCache = new Map();
function toPg(sql) {
  let out = sqlCache.get(sql);
  if (out) return out;
  out = ''; let n = 0, q = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (q) { out += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; out += c; continue; }
    out += c === '?' ? '$' + (++n) : c;
  }
  if (sqlCache.size > 5000) sqlCache.clear();
  sqlCache.set(sql, out);
  return out;
}

function clean(v) {
  if (v === undefined) return null;
  if (v === true) return 1;
  if (v === false) return 0;
  if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v;
}
function query(sql, params) { return call({ text: toPg(sql), values: params.map(clean) }); }

function all(sql, ...p) { return query(sql, p).rows; }
function one(sql, ...p) { return query(sql, p).rows[0] || null; }
function run(sql, ...p) { return { changes: query(sql, p).rowCount }; }
function exec(sql) { call({ text: sql }); if (/\b(ALTER|CREATE|DROP)\b/i.test(sql)) colCache.clear(); }
function val(sql, ...p) { const r = one(sql, ...p); if (!r) return null; return Object.values(r)[0]; }

// Types des colonnes : conversion des saisies avant écriture (PostgreSQL est strict)
const colCache = new Map();
const NUMERIC = new Set(['bigint', 'integer', 'smallint', 'double precision', 'real', 'numeric']);
function colTypes(table) {
  let t = colCache.get(table);
  if (!t) {
    t = Object.fromEntries(all("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?", table).map(c => [c.column_name, c.data_type]));
    colCache.set(table, t);
  }
  return t;
}
function coerce(table, key, v) {
  const type = colTypes(table)[key];
  if (v === undefined || v === null) return null;
  if (NUMERIC.has(type)) {
    if (v === true) return 1;
    if (v === false) return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? (/int/.test(type) ? Math.round(v) : v) : null;
    const s = String(v).replace(/[\s  ]/g, '').replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    if (Number.isNaN(n)) { const e = new Error(`Valeur numérique invalide pour « ${key} » : ${v}`); e.user = true; e.status = 400; throw e; }
    return /int/.test(type) ? Math.round(n) : n;
  }
  if (type === 'bytea') return v;
  if (typeof v === 'number') return String(v);
  return v;
}

function insert(table, obj) {
  const types = colTypes(table);
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined && k in types);
  const sql = `INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})${'id' in types ? ' RETURNING id' : ''}`;
  const r = query(keys.length ? sql : `INSERT INTO "${table}" DEFAULT VALUES${'id' in types ? ' RETURNING id' : ''}`, keys.map(k => coerce(table, k, obj[k])));
  return r.rows[0] ? Number(r.rows[0].id) : null;
}

function update(table, id, obj) {
  const types = colTypes(table);
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined && k !== 'id' && k in types);
  if (!keys.length) return;
  run(`UPDATE "${table}" SET ${keys.map(k => `"${k}" = ?`).join(',')} WHERE id = ?`, ...keys.map(k => coerce(table, k, obj[k])), id);
}

function get(table, id) {
  if (id === null || id === undefined || id === '' || Number.isNaN(Number(id))) return null;
  return one(`SELECT * FROM "${table}" WHERE id = ?`, Number(id));
}

let txDepth = 0;
function tx(fn) {
  if (txDepth > 0) {
    const sp = 'sp' + txDepth;
    txDepth++;
    exec(`SAVEPOINT ${sp}`);
    try { const r = fn(); exec(`RELEASE SAVEPOINT ${sp}`); return r; }
    catch (e) { exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}`); throw e; }
    finally { txDepth--; }
  }
  txDepth++;
  exec('BEGIN');
  try { const r = fn(); exec('COMMIT'); return r; }
  catch (e) { try { exec('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
  finally { txDepth--; }
}

function columns(table) { return Object.keys(colTypes(table)); }
function tableExists(t) { return !!val('SELECT to_regclass(?) IS NOT NULL', `"${t}"`); }

/** Exécute une requête sur une autre base (création/suppression de bases de test, etc.) */
function adminUrl(u = url()) { const x = new URL(u); x.pathname = '/postgres'; return x.toString(); }
function dbName(u = url()) { return decodeURIComponent(new URL(u).pathname.slice(1)); }

module.exports = { connect, ensureDatabase, adminExec, open, close, all, one, run, exec, val, insert, update, get, tx, columns, tableExists, dataDir, getPath, url, adminUrl, dbName, toPg };
