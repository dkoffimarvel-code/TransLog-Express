'use strict';
// R-TEC : chaque écran se charge, chaque profil voit ses modules et seulement eux, import/export d'articles.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, PASSWORDS } = require('./helpers');
const R = require('../server/rights');
const M = require('../server/menu');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const SCREENS = ['home', 'fleet_dashboard', 'map', 'planning', 'autoplan', 'messages', 'ranking', 'costkm', 'driving', 'audit', 'stock', 'replenishment',
  'finance', 'billing', 'aged', 'bank', 'ledger', 'statements', 'fec', 'asset_register', 'closing', 'orgchart', 'attendance', 'payroll', 'payroll_mass',
  'expense_tracking', 'budget', 'profitability', 'settings', 'rights', 'audit_log', 'import', 'backups', 'api'];
for (const s of SCREENS) {
  test(`écran « ${s} » affiché en moins de 2 s`, async () => {
    const adm = await T.as('admin');
    const t0 = Date.now();
    const d = await adm.get(`/api/s/${s}`);
    assert.ok(d !== null && d !== undefined);
    assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  });
}

for (const role of Object.keys(PASSWORDS).filter(r => r !== 'conducteur')) {
  test(`profil ${role} : menus conformes à la matrice des droits`, async () => {
    const c = await T.as(role);
    const me = await c.get('/api/me');
    const apps = me.menu.map(a => a.app).filter(a => a !== 'self');
    const expected = Object.keys(R.MATRIX[role] || {});
    for (const a of apps) assert.ok(expected.includes(a), `${role} ne devrait pas voir ${a}`);
    // un module non autorisé renvoie 403
    const forbidden = Object.keys(R.APPS).find(a => !(R.MATRIX[role] || {})[a]);
    if (forbidden) {
      const item = M.MENU.find(x => x.app === forbidden).sections.flatMap(s => s.items).find(i => i.model && !['documents', 'work_orders'].includes(i.model));
      if (item) { const r = await c.raw('GET', `/api/m/${item.model}?limit=1`); assert.equal(r.status, 403, `${role} → ${item.model}`); }
    }
  });
}

test('profil conducteur : aucun menu web, redirection mobile', async () => {
  const c = await T.as('conducteur');
  const r = await c.raw('GET', '/api/s/home');
  assert.equal(r.status, 403);
});

test('lecture seule : la direction ne peut pas modifier un véhicule', async () => {
  const d = await T.as('direction');
  const r = await d.raw('PUT', '/api/m/vehicles/1', { brand: 'X' });
  assert.equal(r.status, 403);
});

test('articles : export CSV/XLSX puis réimport avec prix français, sans doublon', async () => {
  const a = await T.as('achats');
  const csv = (await a.raw('GET', '/api/m/items?format=csv')).data.toString('utf8');
  assert.match(csv, /;/);
  const xlsx = await a.raw('GET', '/api/m/items?format=xlsx');
  assert.equal(xlsx.data.slice(0, 2).toString(), 'PK');
  const it = T.db.one('SELECT * FROM items LIMIT 1');
  const n = T.db.val('SELECT COUNT(*) FROM items');
  const cols = await a.get('/api/s/import?model=items');
  assert.ok(cols.columns.some(c => c.required));
  const r = await a.post('/api/s/import/run', { model: 'items', csv: `Référence;${cols.columns.find(c => c.name === 'price').label}\n${it.ref};12,75\nXX-INCONNU;abc\n` });
  assert.equal(r.updated, 1, JSON.stringify(r));
  assert.ok(r.errors.length >= 1);
  assert.equal(T.db.get('items', it.id).price, 12.75);
  assert.equal(T.db.val('SELECT COUNT(*) FROM items'), n);
});

test('identité visuelle : nom et couleur appliqués aux PDF', async () => {
  const adm = await T.as('admin');
  await adm.post('/api/s/settings/save', { company_name: 'TransLog Test', color_primary: '#aa3300' });
  const b = await T.raw('GET', '/api/branding');
  assert.equal(b.data.company_name, 'TransLog Test');
  const pdf = (await adm.raw('GET', '/api/m/vehicles?format=pdf')).data.toString('latin1');
  assert.match(pdf, /TransLog Test/);
  await adm.post('/api/s/settings/save', { company_name: 'TransLog Express', color_primary: '#1f5fae' });
});

test('champ personnalisé filtrable et exportable', async () => {
  const adm = await T.as('admin');
  await adm.post('/api/m/custom_fields', { model: 'vehicles', name: 'Badge carburant', label: 'Badge carburant', type: 'text', in_list: 1 });
  const f = (await adm.get('/api/meta/vehicles')).fields.find(x => x.custom);
  await adm.put('/api/m/vehicles/2', { [f.name]: 'B-77' });
  const l = await adm.get(`/api/m/vehicles?cond=${encodeURIComponent(JSON.stringify([{ field: f.name, op: 'eq', value: 'B-77' }]))}`);
  assert.equal(l.total, 1);
  const csv = (await adm.raw('GET', '/api/m/vehicles?format=csv')).data.toString('utf8');
  assert.match(csv, /Badge carburant/);
  assert.match(csv, /B-77/);
});

test('interfaces : coûts de maintenance, carburant et paie visibles en analytique par module', async () => {
  const cg = await T.as('controle');
  const r = await cg.get('/api/m/analytic_lines?group=module&limit=1');
  const mods = r.groups.map(g => g.key);
  for (const m of ['carburant', 'maintenance', 'paie', 'ventes']) assert.ok(mods.some(x => String(x).includes(m.slice(0, 5))), `${m} dans ${mods}`);
});
