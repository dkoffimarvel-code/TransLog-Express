'use strict';
// R-ADM / R-SEC : connexion, verrouillage, droits par profil, masquage des données sensibles, audit, API.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

test('connexion refusée avec un mauvais mot de passe, acceptée avec le bon', async () => {
  const ko = await T.raw('POST', '/api/login', { body: { login: 'admin', password: 'faux' } });
  assert.equal(ko.status, 401);
  assert.match(ko.data.error, /Identifiant ou mot de passe incorrect/);
  const ok = await T.raw('POST', '/api/login', { body: { login: 'admin', password: 'admin1234' } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /kode_sid=.*HttpOnly/);
});

test('verrouillage après 10 échecs depuis la même adresse', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await T.raw('POST', '/api/login', { body: { login: 'achats', password: 'x' + i }, headers: { 'X-Forwarded-For': '10.9.9.9' } });
  assert.equal(last.status, 429);
  assert.match(last.data.error, /Trop de tentatives/);
});

test('API sans session : 401', async () => {
  const r = await T.raw('GET', '/api/m/vehicles');
  assert.equal(r.status, 401);
});

test('un exploitant ne peut pas ouvrir les bulletins de paie', async () => {
  const ex = await T.as('exploitation');
  const r = await ex.raw('GET', '/api/m/payslips');
  assert.equal(r.status, 403);
  assert.match(r.data.error, /Accès non autorisé à ce module/);
});

test('n° de sécurité sociale et IBAN : en clair pour les RH, masqués pour l\'exploitation', async () => {
  const rh = await T.as('rh'); const ex = await T.as('exploitation');
  const a = await rh.get('/api/m/employees/1');
  const b = await ex.get('/api/m/employees/1');
  assert.match(a.ssn, /^\d{15}$/);
  assert.match(a.iban, /^FR76/);
  assert.match(b.ssn, /^••••\d{4}$/);
  assert.match(b.iban, /^••••/);
  // Chiffrement au repos
  const raw = T.db.one('SELECT ssn, iban FROM employees WHERE id=1');
  assert.match(raw.ssn, /^enc:/);
});

test('le conducteur est limité à l\'application mobile', async () => {
  const c = await T.as('conducteur');
  const r = await c.raw('GET', '/api/m/vehicles');
  assert.equal(r.status, 403);
  assert.equal(r.data.redirect, '/mobile');
  const me = await c.get('/api/mobile/me');
  assert.ok(me.tours.length >= 1);
});

test('libre-service : le salarié ne voit que ses propres congés', async () => {
  const e = await T.as('employe');
  const me = await e.get('/api/me');
  const created = await e.post('/api/m/leaves', { employee_id: me.user.employee_id, type: 'CP', date_start: '2027-02-01', date_end: '2027-02-03' });
  assert.equal(created.days, 3);
  const list = await e.get('/api/m/leaves');
  assert.ok(list.rows.every(r => r.employee_id === me.user.employee_id));
  const other = T.db.one('SELECT id FROM leaves WHERE employee_id<>? LIMIT 1', me.user.employee_id);
  const r = await e.raw('GET', `/api/m/leaves/${other.id}`);
  assert.equal(r.status, 403);
});

test('journal d\'audit : connexions et opérations tracées avec l\'adresse IP', async () => {
  const adm = await T.as('admin');
  const log = await adm.get('/api/s/audit_log?kind=tout');
  assert.ok(log.some(a => /connexion/.test(a.action) && a.ip));
  assert.ok(log.some(a => a.action === 'creation' || a.action === 'création' || /cr[ée]ation/.test(a.action)));
});

test('jeton d\'API : accès Bearer avec les droits de l\'utilisateur', async () => {
  const adm = await T.as('admin');
  const u = T.db.one("SELECT id FROM users WHERE login='achats'");
  const r = await adm.act('users', u.id, 'api_token');
  const token = r.data.token;
  assert.ok(token && token.length > 20);
  const ok = await T.raw('GET', '/api/m/items?limit=1', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(ok.status, 200);
  const ko = await T.raw('GET', '/api/m/payslips', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(ko.status, 403);
  const spec = await T.raw('GET', '/api/openapi.json');
  assert.equal(spec.status, 200);
  assert.ok(spec.data.paths['/api/m/vehicles']);
});

test('préférences du tableau de bord propres à chaque utilisateur', async () => {
  const d = await T.as('direction');
  await d.put('/api/me/prefs', { dashboard: { order: ['finance', 'fleet_kpis'], hidden: ['stock'] } });
  const me = await d.get('/api/me');
  assert.deepEqual(me.user.prefs.dashboard.hidden, ['stock']);
  const other = await (await T.as('controle')).get('/api/me');
  assert.equal(other.user.prefs.dashboard, undefined);
});
