'use strict';
// Démarre une instance isolée (base temporaire + jeu de démonstration) et fournit un client HTTP par profil.
const fs = require('fs');
const os = require('os');
const path = require('path');

async function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'translog-test-'));
  process.env.KODE_DATA_DIR = dir;
  delete process.env.KODE_DB;
  const { init } = require('../server/index');
  const app = init();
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
    const c = {
      raw: call,
      get: async url => { const r2 = await call('GET', url); if (r2.status >= 400) throw Object.assign(new Error(`GET ${url} → ${r2.status} ${JSON.stringify(r2.data)}`), { status: r2.status, data: r2.data }); return r2.data; },
      post: async (url, b = {}) => { const r2 = await call('POST', url, b); if (r2.status >= 400) throw Object.assign(new Error(`POST ${url} → ${r2.status} ${JSON.stringify(r2.data)}`), { status: r2.status, data: r2.data }); return r2.data; },
      put: async (url, b = {}) => { const r2 = await call('PUT', url, b); if (r2.status >= 400) throw Object.assign(new Error(`PUT ${url} → ${r2.status} ${JSON.stringify(r2.data)}`), { status: r2.status, data: r2.data }); return r2.data; },
      act: async (model, id, action, params = {}) => c.post(`/api/m/${model}/${id}/action/${action}`, params),
    };
    clients[login] = c;
    return c;
  }
  const db = require('../server/lib/db');
  return { base, raw, as, db, stop: () => new Promise(r => server.close(() => { try { db.close(); } catch (e) { /* */ } fs.rmSync(dir, { recursive: true, force: true }); r(); })) };
}
const PASSWORDS = { admin: 'admin1234', direction: 'direction123', exploitation: 'exploitation123', atelier: 'atelier123', achats: 'achats123', compta: 'compta123', rh: 'rh123', controle: 'controle123', conducteur: 'conducteur123', employe: 'employe123' };

module.exports = { start, PASSWORDS };
