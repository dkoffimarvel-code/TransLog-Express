'use strict';
// CRM et ventes : pistes → client + opportunité, devis → commande → ordre de transport → facture, droits du profil commercial.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const svc = code => T.db.one('SELECT * FROM services WHERE code=?', code);

test('piste : score calculé, qualification puis conversion en client, contact et opportunité', async () => {
  const c = await T.as('commercial');
  const lead = await c.post('/api/m/crm_leads', { company: 'Test Conversion SAS', contact_name: 'Anne Test', email: 'anne@test-conv.fr', city: 'Lyon', need: 'entreposage', est_monthly: 10000, source: 'recommandation' });
  assert.match(lead.ref, /^PI/);
  assert.ok(lead.score > 0);
  assert.equal(lead.owner, T.db.val("SELECT name FROM users WHERE login='commercial'"));
  await c.act('crm_leads', lead.id, 'qualify');
  assert.equal(T.db.get('crm_leads', lead.id).status, 'qualifie');
  const r = await c.act('crm_leads', lead.id, 'convert');
  const l = T.db.get('crm_leads', lead.id);
  assert.equal(l.status, 'converti');
  const client = T.db.get('clients', l.client_id);
  assert.equal(client.name, 'Test Conversion SAS');
  assert.match(client.code, /^C\d+/);
  assert.equal(T.db.one('SELECT * FROM crm_contacts WHERE client_id=?', client.id).is_main, 1);
  const opp = T.db.one('SELECT * FROM crm_opportunities WHERE lead_id=?', lead.id);
  assert.equal(r.open, `#/m/crm_opportunities/${opp.id}`);
  assert.equal(opp.amount, 120000);
  assert.equal(opp.probability, 20);
  assert.equal(opp.weighted, 24000);
  // Piste convertie : verrouillée
  const upd = await c.raw('PUT', `/api/m/crm_leads/${lead.id}`, { city: 'Paris' });
  assert.ok(upd.status >= 400);
});

test('devis : lignes valorisées depuis le catalogue, remise, totaux et verrouillage après envoi', async () => {
  const c = await T.as('commercial');
  const client = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1');
  const opp = await c.post('/api/m/crm_opportunities', { name: 'Opp test devis', client_id: client.id, amount: 50000 });
  const r = await c.act('crm_opportunities', opp.id, 'create_quote');
  const qid = Number(r.open.split('/').pop());
  assert.equal(T.db.get('crm_opportunities', opp.id).stage, 'proposition');
  const s = svc('TR-TOUR');
  const line = await c.post('/api/m/sales_quote_lines', { quote_id: qid, service_id: s.id, qty: 10, discount: 10 });
  assert.equal(line.label, s.name);
  assert.equal(line.amount, Math.round(10 * s.price * 0.9 * 100) / 100);
  const line2 = await c.post('/api/m/sales_quote_lines', { quote_id: qid, label: 'Frais de mise en place', qty: 1, unit_price: 300 });
  let q = T.db.get('sales_quotes', qid);
  assert.equal(q.total_ht, Math.round((line.amount + 300) * 100) / 100);
  assert.equal(q.total_ttc, Math.round(q.total_ht * 1.2 * 100) / 100);
  await c.raw('DELETE', `/api/m/sales_quote_lines/${line2.id}`);
  assert.equal(T.db.get('sales_quotes', qid).total_ht, line.amount);
  await c.act('sales_quotes', qid, 'send');
  q = T.db.get('sales_quotes', qid);
  assert.equal(q.status, 'envoye');
  assert.equal(T.db.get('crm_opportunities', opp.id).stage, 'negociation');
  assert.match(T.db.one('SELECT * FROM outbox ORDER BY id DESC LIMIT 1').subject, new RegExp(q.ref));
  const locked = await c.raw('POST', '/api/m/sales_quote_lines', { quote_id: qid, label: 'Ajout tardif', qty: 1, unit_price: 10 });
  assert.equal(locked.status, 400);
});

test('devis accepté → commande → ordre de transport → livraison → facture', async () => {
  const c = await T.as('commercial');
  const client = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1 OFFSET 2');
  const opp = await c.post('/api/m/crm_opportunities', { name: 'Opp test commande', client_id: client.id, amount: 20000 });
  const qid = Number((await c.act('crm_opportunities', opp.id, 'create_quote')).open.split('/').pop());
  await c.post('/api/m/sales_quote_lines', { quote_id: qid, service_id: svc('TR-EXPRESS').id, qty: 2 });
  await c.act('sales_quotes', qid, 'send');
  const a = await c.act('sales_quotes', qid, 'accept');
  const oid = Number(a.open.split('/').pop());
  assert.equal(T.db.get('crm_opportunities', opp.id).stage, 'gagnee');
  assert.equal(T.db.get('crm_opportunities', opp.id).probability, 100);
  assert.equal(T.db.get('sales_quotes', qid).order_id, oid);
  assert.equal(T.db.val('SELECT COUNT(*) FROM sales_order_lines WHERE order_id=?', oid), 1);
  // Transport : destinataire et adresse obligatoires
  const miss = await c.raw('POST', `/api/m/sales_orders/${oid}/action/confirm`, {});
  assert.equal(miss.status, 400);
  assert.match(miss.data.error, /destinataire/);
  await c.put(`/api/m/sales_orders/${oid}`, { consignee: 'Magasin Test', address: '1 rue du Test, 69007 Lyon', weight_kg: 800 });
  await c.act('sales_orders', oid, 'confirm');
  let o = T.db.get('sales_orders', oid);
  assert.equal(o.status, 'en_cours');
  const odt = T.db.get('transport_orders', o.transport_order_id);
  assert.equal(odt.status, 'a_planifier');
  assert.equal(odt.client_id, client.id);
  assert.equal(odt.weight_kg, 800);
  // Livraison non confirmée : pas encore exécutée
  assert.equal((await c.raw('POST', `/api/m/sales_orders/${oid}/action/deliver`, {})).status, 400);
  // L'exploitation livre l'ordre de transport : la commande suit
  T.db.update('transport_orders', odt.id, { status: 'livre' });
  require('../server/modules/logistics').onTransportStatus(odt.id, 'livre');
  assert.equal(T.db.get('sales_orders', oid).status, 'livree');
  await c.act('sales_orders', oid, 'invoice');
  o = T.db.get('sales_orders', oid);
  assert.equal(o.status, 'facturee');
  const inv = T.db.get('customer_invoices', o.invoice_id);
  assert.equal(inv.status, 'brouillon');
  assert.equal(inv.sales_order_id, oid);
  assert.equal(inv.total_ht, o.total_ht);
});

test('commande sans transport confirmée directement, annulation bloquée une fois facturée', async () => {
  const c = await T.as('commercial');
  const client = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1 OFFSET 3');
  const o = await c.post('/api/m/sales_orders', { client_id: client.id });
  await c.post('/api/m/sales_order_lines', { order_id: o.id, service_id: svc('LOG-PROJET').id, qty: 1 });
  await c.act('sales_orders', o.id, 'confirm');
  assert.equal(T.db.get('sales_orders', o.id).status, 'confirmee');
  assert.equal(T.db.get('sales_orders', o.id).transport_order_id, null);
  await c.act('sales_orders', o.id, 'invoice');
  const cancel = await c.raw('POST', `/api/m/sales_orders/${o.id}/action/cancel`, {});
  assert.ok(cancel.status >= 400);
});

test('tableaux de bord pipeline et ventes, alertes', async () => {
  const c = await T.as('commercial');
  const p = await c.get('/api/s/crm_pipeline');
  assert.ok(p.stages.length >= 3);
  assert.ok(p.open.n > 0 && p.open.weighted > 0);
  const s = await c.get('/api/s/sales_dashboard');
  assert.ok(s.months.length >= 6);
  assert.ok(s.conversion > 0);
});

test('droits : commercial sur CRM/ventes, lecture seule ailleurs, refus RH ; logisticien en lecture sur le CRM', async () => {
  const c = await T.as('commercial');
  assert.equal((await c.raw('GET', '/api/m/employees')).status, 403);
  assert.equal((await c.raw('GET', '/api/m/shipments')).status, 200);
  assert.equal((await c.raw('POST', '/api/m/carriers', { code: 'XX', name: 'Interdit' })).status, 403);
  const l = await T.as('logisticien');
  assert.equal((await l.raw('GET', '/api/m/crm_leads')).status, 200);
  assert.equal((await l.raw('POST', '/api/m/crm_leads', { company: 'Interdit' })).status, 403);
  const rh = await T.as('rh');
  assert.equal((await rh.raw('GET', '/api/m/sales_orders')).status, 403);
  assert.equal((await rh.raw('GET', '/api/s/crm_pipeline')).status, 403);
  const me = await c.get('/api/me');
  const apps = JSON.stringify(me.menu || me);
  assert.match(apps, /crm_pipeline/);
  assert.doesNotMatch(apps, /payroll/);
});
