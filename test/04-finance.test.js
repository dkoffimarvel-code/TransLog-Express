'use strict';
// R-CPT / R-IMM / R-CDG : facturation, règlements, TVA, FEC, états financiers, amortissements, budgets.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const balanced = id => { const s = T.db.one('SELECT SUM(debit) d, SUM(credit) c FROM journal_lines WHERE entry_id=?', id); return Math.abs(s.d - s.c) < 0.005; };

test('facturation des tournées, émission (VT) et règlement partiel puis total', async () => {
  const c = await T.as('compta');
  const b = await c.get('/api/s/billing');
  assert.ok(b.tours.length > 0 && b.groups.length > 0);
  const g = b.groups[0];
  await c.post('/api/s/billing/generate', { clients: [g.client_id] });
  const inv = T.db.one("SELECT * FROM customer_invoices WHERE client_id=? AND status='brouillon' ORDER BY id DESC", g.client_id);
  assert.ok(inv && inv.total_ht > 0);
  await c.act('customer_invoices', inv.id, 'issue');
  const e = T.db.one("SELECT * FROM journal_entries WHERE journal='VT' AND origin_model='customer_invoices' AND origin_id=?", inv.id);
  assert.ok(balanced(e.id));
  const accts = T.db.all('SELECT account FROM journal_lines WHERE entry_id=?', e.id).map(x => x.account);
  for (const a of ['411', '706', '44571']) assert.ok(accts.includes(a), a);
  const full = T.db.get('customer_invoices', inv.id);
  await c.act('customer_invoices', inv.id, 'pay', { amount: '100,00', date: '2026-12-01', method: 'virement' });
  assert.equal(T.db.get('customer_invoices', inv.id).status, 'partielle');
  await c.act('customer_invoices', inv.id, 'pay', { date: '2026-12-01', method: 'virement' });
  const paid = T.db.get('customer_invoices', inv.id);
  assert.equal(paid.status, 'payee');
  assert.equal(paid.paid, full.total_ttc);
  const pdf = await c.raw('GET', `/api/m/customer_invoices/${inv.id}/pdf`);
  assert.equal(pdf.data.slice(0, 5).toString(), '%PDF-');
});

test('balance générale et bilan équilibrés, FEC à 18 colonnes', async () => {
  const c = await T.as('compta');
  const tb = await c.get('/api/s/ledger');
  assert.equal(tb.balanced, true);
  const st = await c.get('/api/s/statements');
  assert.equal(st.balanced, true);
  const gl = await c.get('/api/s/ledger?account=411');
  assert.ok(gl.rows.length > 0);
  const fec = await c.raw('GET', '/api/accounting/fec?year=' + new Date().getFullYear());
  const lines = fec.data.toString('utf8').trim().split(/\r?\n/);
  assert.equal(lines[0].split('|').length, 18);
  assert.match(lines[0], /^JournalCode\|JournalLib\|EcritureNum/);
  assert.ok(lines.slice(1).every(l => l.split('|').length === 18));
});

test('déclaration de TVA comptabilisée une seule fois', async () => {
  const c = await T.as('compta');
  const f = await c.get('/api/s/finance');
  assert.ok(f.vat.collected > 0);
  assert.equal(Math.round((f.vat.collected - f.vat.deductible) * 100), Math.round(f.vat.due * 100));
  await c.post('/api/s/finance/vat', { period: f.vat.period });
  const again = await c.raw('POST', '/api/s/finance/vat', { period: f.vat.period });
  assert.equal(again.status, 400);
});

test('rapprochement bancaire : import de relevé et rapprochement manuel', async () => {
  const c = await T.as('compta');
  const r = await c.post('/api/s/bank/import', { csv: 'date;libellé;montant\n01/12/2026;FRAIS CARTE;-12,50\n' });
  assert.ok(r.message);
  const line = T.db.one("SELECT * FROM bank_lines WHERE label='FRAIS CARTE'");
  await c.post('/api/s/bank/manual', { line: line.id, account: '627' });
  assert.equal(T.db.get('bank_lines', line.id).matched, 1);
});

test('amortissement linéaire prorata temporis : 12 000 € au 01/07/2022 sur 5 ans', async () => {
  const c = await T.as('compta');
  const a = await c.post('/api/m/assets', { name: 'Test linéaire', category: 'informatique', value: 12000, acquisition_date: '2022-07-01', years: 5, method: 'lineaire' });
  const p = await c.get(`/api/s/asset_plan?id=${a.id}`);
  assert.equal(p.plan[0].year, 2022);
  assert.equal(p.plan[0].annuity, 1209.86);
  assert.equal(p.plan[1].annuity, 2400);
  assert.equal(Math.round(p.plan.reduce((s, x) => s + x.annuity, 0) * 100), 1200000);
});

test('clôture des amortissements sans doublon', async () => {
  const c = await T.as('compta');
  const y = new Date().getFullYear() - 1;
  const prev = await c.get(`/api/s/closing?year=${y}`);
  assert.ok(prev.total > 0);
  await c.post('/api/s/closing/post', { year: y });
  const after2 = await c.get(`/api/s/closing?year=${y}`);
  assert.equal(after2.total, 0);
});

test('cession d\'une immobilisation : plus ou moins-value comptabilisée', async () => {
  const c = await T.as('compta');
  const a = T.db.one("SELECT * FROM assets WHERE status='actif' AND vehicle_id IS NOT NULL LIMIT 1");
  const r = await c.act('assets', a.id, 'dispose', { price: 20000, date: '2026-12-01' });
  assert.match(r.message, /value|cession|Cession/i);
  const rec = T.db.get('assets', a.id);
  assert.equal(rec.status, 'cede');
  assert.equal(T.db.get('vehicles', a.vehicle_id).status, 'inactif');
});

test('suivi budgétaire : un centre dépassé, un en alerte', async () => {
  const cg = await T.as('controle');
  const b = await cg.get('/api/s/budget');
  const states = b.rows.map(r => r.state);
  assert.ok(states.includes('depasse'), states.join());
  assert.ok(states.includes('alerte'), states.join());
  const pr = await cg.get('/api/s/profitability?by=client');
  assert.ok(pr.rows.length > 0 && pr.rows.every(r => typeof r.margin === 'number'));
});

test('clé de répartition des frais de siège : somme nulle', async () => {
  const cg = await T.as('controle');
  const k = T.db.one('SELECT * FROM allocation_keys LIMIT 1');
  await cg.act('allocation_keys', k.id, 'run', { period: '2026-11' });
  const s = T.db.val("SELECT ROUND(SUM(amount)::numeric, 2) FROM analytic_lines WHERE label LIKE 'Répartition%' AND date LIKE '2026-11%'");
  assert.equal(Math.abs(s || 0) < 0.01, true);
});
