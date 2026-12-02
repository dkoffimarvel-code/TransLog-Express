'use strict';
// R-RH / R-PAI / R-NDF : congés, paie, notes de frais.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

test('congés : 3 jours ouvrés, validation par le RH, chevauchement refusé', async () => {
  const e = await T.as('employe'); const rh = await T.as('rh');
  const me = await e.get('/api/me');
  const l = await e.post('/api/m/leaves', { employee_id: me.user.employee_id, type: 'CP', date_start: '2027-03-03', date_end: '2027-03-05' });
  assert.equal(l.days, 3);
  await e.act('leaves', l.id, 'submit');
  const own = await e.raw('POST', `/api/m/leaves/${l.id}/action/validate`, {});
  assert.equal(own.status, 403);
  await rh.act('leaves', l.id, 'validate');
  assert.equal(T.db.get('leaves', l.id).status, 'validee');
  const dup = await e.raw('POST', '/api/m/leaves', { body: undefined });
  void dup;
  const r = await e.raw('POST', '/api/m/leaves', { employee_id: me.user.employee_id, type: 'RTT', date_start: '2027-03-04', date_end: '2027-03-04' });
  assert.equal(r.status, 400);
});

test('paie du mois : calcul, validation (journal PA, déclarations), paiement', async () => {
  const rh = await T.as('rh');
  const p = new Date().toISOString().slice(0, 7);
  const r1 = await rh.post('/api/s/payroll/calculate', { period: p });
  assert.ok(r1.message);
  const n = T.db.val('SELECT COUNT(*) FROM payslips WHERE period=?', p);
  assert.equal(n, T.db.val('SELECT COUNT(*) FROM employees WHERE active=1'));
  const s = T.db.one('SELECT * FROM payslips WHERE period=? LIMIT 1', p);
  assert.ok(s.gross > 0 && s.net_pay > 0 && s.net_pay < s.gross && s.employer_cost > s.gross);
  await rh.post('/api/s/payroll/validate', { period: p });
  const pa = T.db.all("SELECT id FROM journal_entries WHERE journal='PA' AND date LIKE ?", p + '%');
  assert.ok(pa.length > 0);
  for (const e of pa) { const x = T.db.one('SELECT SUM(debit) d, SUM(credit) c FROM journal_lines WHERE entry_id=?', e.id); assert.ok(Math.abs(x.d - x.c) < 0.01); }
  assert.ok(T.db.val('SELECT COUNT(*) FROM social_declarations WHERE period=?', p) >= 2);
  await rh.post('/api/s/payroll/pay', { period: p });
  assert.equal(T.db.val("SELECT COUNT(*) FROM payslips WHERE period=? AND status<>'paye'", p), 0);
  const dsn = await rh.raw('GET', '/api/payroll/dsn?period=' + p);
  assert.equal(dsn.status, 200);
  assert.match(dsn.data.toString(), /S10\.G00/);
});

test('note de frais hors barème signalée, validée puis versée en paie', async () => {
  const e = await T.as('employe'); const rh = await T.as('rh');
  const me = await e.get('/api/me');
  const x = await e.post('/api/m/expenses', { employee_id: me.user.employee_id, date: '2026-12-01', category: 'restauration', amount: 32, reimbursement: 'paie' });
  assert.match(x.scale_check, /Dépasse le barème \(21,1/);
  await e.act('expenses', x.id, 'submit');
  await rh.act('expenses', x.id, 'validate');
  const v = T.db.get('expenses', x.id);
  assert.equal(v.status, 'validee');
  assert.ok(T.db.one('SELECT * FROM payroll_variables WHERE expense_id=?', x.id));
});

test('masse salariale et simulation', async () => {
  const rh = await T.as('rh');
  const m = await rh.get('/api/s/payroll_mass?raise_pct=2&hires=5');
  assert.equal(m.simulation.headcount, m.current.headcount + 5);
  assert.ok(m.simulation.gap_annual > 0);
});
