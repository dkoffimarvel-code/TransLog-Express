'use strict';
// Démarre une instance isolée et fournit un client HTTP par profil.
// Chaque fichier de test travaille sur sa propre base PostgreSQL, copiée d'un modèle contenant le jeu de
// démonstration (le modèle est construit une seule fois, puis réutilisé tant que le schéma ne change pas).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

process.env.KODE_SECRET_KEY = process.env.KODE_SECRET_KEY || 'a'.repeat(64);
const BASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/translog';
const withDb = (u, name) => { const x = new URL(u); x.pathname = '/' + name; return x.toString(); };

function templateName() {
  const h = crypto.createHash('sha1');
  // Le jeu de démonstration passe par les règles métier : toute modification du serveur ou du script régénère le modèle
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  for (const f of [...walk(path.join(__dirname, '..', 'server')), ...walk(path.join(__dirname, '..', 'scripts'))]) h.update(fs.readFileSync(f));
  // Les dates du jeu de démonstration sont relatives au jour : un modèle par jour
  h.update(new Date().toISOString().slice(0, 10) + process.env.KODE_SECRET_KEY);
  return 'translog_tpl_' + h.digest('hex').slice(0, 12);
}

function prepareDatabase() {
  const db = require('../server/lib/db');
  const tpl = templateName();
  const admin = db.connect(db.adminUrl(BASE_URL));
  admin.call({ op: 'init' });
  try {
    const exists = admin.call({ text: 'SELECT 1 FROM pg_database WHERE datname=$1', values: [tpl] }).rows.length;
    if (!exists) {
      // Anciens modèles devenus inutiles
      for (const r of admin.call({ text: "SELECT datname FROM pg_database WHERE datname LIKE 'translog_tpl_%'" }).rows) admin.call({ text: `DROP DATABASE IF EXISTS "${r.datname}"` });
      admin.call({ text: `CREATE DATABASE "${tpl}_tmp"` });
      db.open(withDb(BASE_URL, tpl + '_tmp'));
      require('../scripts/seed').seed({ fresh: true });
      db.close();
      admin.call({ text: `ALTER DATABASE "${tpl}_tmp" RENAME TO "${tpl}"` });
    }
    const name = `translog_test_${process.pid}_${Date.now().toString(36)}`;
    admin.call({ text: `CREATE DATABASE "${name}" TEMPLATE "${tpl}"` });
    return name;
  } finally { admin.end(); }
}

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'translog-test-'));
  process.env.KODE_DATA_DIR = dir;
  const name = prepareDatabase();
  process.env.DATABASE_URL = withDb(BASE_URL, name);
  const db = require('../server/lib/db');
  const C = require('../server/core');
  const { init } = require('../server/index');
  const app = init();
  C.resetCaches();
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const clients = {};
  const raw = async (method, url, { body, cookie, headers = {} } = {}) => {
    const r = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  };
  async function as(login, password) {
    if (clients[login]) return clients[login];
    const r = await raw('POST', '/api/login', { body: { login, password: password || PASSWORDS[login] } });
    if (r.status !== 200) throw new Error(`Connexion ${login} impossible : ${JSON.stringify(r.data)}`);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const call = async (method, url, body) => raw(method, url, { body, cookie });
    const check = (m, url) => r2 => { if (r2.status >= 400) throw Object.assign(new Error(`${m} ${url} → ${r2.status} ${JSON.stringify(r2.data)}`), { status: r2.status, data: r2.data }); return r2.data; };
    const c = {
      raw: call,
      get: async url => check('GET', url)(await call('GET', url)),
      post: async (url, b = {}) => check('POST', url)(await call('POST', url, b)),
      put: async (url, b = {}) => check('PUT', url)(await call('PUT', url, b)),
      act: async (model, id, action, params = {}) => c.post(`/api/m/${model}/${id}/action/${action}`, params),
    };
    clients[login] = c;
    return c;
  }
  return {
    base, raw, as, db,
    stop: () => new Promise(r => server.close(() => {
      try { db.close(); } catch (e) { /* */ }
      try { db.adminExec(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`, BASE_URL); } catch (e) { /* */ }
      fs.rmSync(dir, { recursive: true, force: true });
      r();
    })),
  };
}
const PASSWORDS = { admin: 'admin1234', direction: 'direction123', exploitation: 'exploitation123', atelier: 'atelier123', achats: 'achats123', compta: 'compta123', rh: 'rh123', controle: 'controle123', conducteur: 'conducteur123', employe: 'employe123', commercial: 'commercial123', logisticien: 'logisticien123', declarant: 'declarant123' };

module.exports = { start, PASSWORDS };
