'use strict';
// R-ACH : demandes, commandes et seuils, réceptions partielles, contrôle à 3 voies, stock, inventaire.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const workshop = () => T.db.one('SELECT * FROM warehouses WHERE is_workshop=1 LIMIT 1');

test('demande d\'achat validée puis transformée en commande fournisseur', async () => {
  const a = await T.as('achats'); const adm = await T.as('admin');
  const item = T.db.one("SELECT * FROM items WHERE ref='FH-001'") || T.db.one('SELECT * FROM items LIMIT 1');
  const pr = await a.post('/api/m/purchase_requests', { requester: 'Atelier', warehouse_id: workshop().id, cost_center_id: workshop().cost_center_id || T.db.val("SELECT id FROM cost_centers WHERE code='CC-ATL'") });
  await a.post('/api/m/purchase_request_lines', { request_id: pr.id, item_id: item.id, qty: 4 });
  await a.act('purchase_requests', pr.id, 'submit');
  await adm.act('purchase_requests', pr.id, 'validate');
  const r = await a.act('purchase_requests', pr.id, 'to_orders');
  assert.match(r.message, /commande/i);
  const po = T.db.one('SELECT * FROM purchase_orders WHERE request_id=?', pr.id);
  assert.ok(po);
  assert.equal(po.supplier_id, item.supplier_id);
});

test('commande > 5 000 € HT : « À valider » avec message, validée par la direction', async () => {
  const a = await T.as('achats');
  const item = T.db.one('SELECT * FROM items WHERE price >= 100 LIMIT 1');
  const po = await a.post('/api/m/purchase_orders', { supplier_id: item.supplier_id, warehouse_id: workshop().id });
  await a.post('/api/m/purchase_order_lines', { order_id: po.id, item_id: item.id, qty: Math.ceil(6000 / item.price), price: item.price });
  const r = await a.act('purchase_orders', po.id, 'submit');
  assert.match(r.message, /seuil de validation de 5\s000,00\s€ HT/);
  assert.equal(T.db.get('purchase_orders', po.id).status, 'a_valider');
  const forbidden = await a.raw('POST', `/api/m/purchase_orders/${po.id}/action/validate`, {});
  assert.equal(forbidden.status, 403);
  const d = await T.as('direction');
  await d.act('purchase_orders', po.id, 'validate');
  assert.equal(T.db.get('purchase_orders', po.id).status, 'validee');
});

test('réception partielle, puis facture bloquée par le contrôle à 3 voies', async () => {
  const a = await T.as('achats'); const c = await T.as('compta');
  const item = T.db.one("SELECT * FROM items WHERE price BETWEEN 200 AND 2000 LIMIT 1");
  const po = await a.post('/api/m/purchase_orders', { supplier_id: item.supplier_id, warehouse_id: workshop().id });
  await a.post('/api/m/purchase_order_lines', { order_id: po.id, item_id: item.id, qty: 2, price: item.price });
  await a.act('purchase_orders', po.id, 'submit');
  const stock0 = T.db.val('SELECT COALESCE(SUM(qty),0) FROM stock_levels WHERE item_id=? AND warehouse_id=?', item.id, workshop().id);
  const r = await a.act('purchase_orders', po.id, 'create_reception');
  const recId = Number(r.open.split('/').pop());
  const line = T.db.one('SELECT * FROM reception_lines WHERE reception_id=?', recId);
  await a.put(`/api/m/reception_lines/${line.id}`, { qty: 1 });
  await a.act('receptions', recId, 'validate');
  assert.equal(T.db.get('purchase_orders', po.id).status, 'partielle');
  assert.equal(T.db.val('SELECT SUM(qty) FROM stock_levels WHERE item_id=? AND warehouse_id=?', item.id, workshop().id), stock0 + 1);
  // Facture pour 2 unités alors qu'une seule est reçue
  const inv = await c.post('/api/m/supplier_invoices', { supplier_id: item.supplier_id, order_id: po.id, number: 'F-TEST-1', total_ht: item.price * 2 });
  assert.equal(inv.status, 'bloquee');
  assert.equal(inv.three_way, 'ecart');
  assert.match(inv.three_way_detail, /reçu/i);
});

test('facture conforme validée : écriture AC équilibrée et paiement BQ', async () => {
  const c = await T.as('compta');
  const sup = T.db.one('SELECT * FROM suppliers LIMIT 1');
  const inv = await c.post('/api/m/supplier_invoices', { supplier_id: sup.id, number: 'F-FG-1', total_ht: 1000, account: '6226' });
  assert.equal(inv.status, 'a_valider');
  await c.act('supplier_invoices', inv.id, 'validate');
  const e = T.db.one("SELECT * FROM journal_entries WHERE origin_model='supplier_invoices' AND origin_id=? AND journal='AC'", inv.id);
  const sums = T.db.one('SELECT SUM(debit) d, SUM(credit) c FROM journal_lines WHERE entry_id=?', e.id);
  assert.equal(Math.round(sums.d * 100), Math.round(sums.c * 100));
  assert.equal(sums.d, 1200);
  await c.act('supplier_invoices', inv.id, 'pay', { date: '2026-12-01' });
  assert.equal(T.db.get('supplier_invoices', inv.id).status, 'payee');
});

test('réapprovisionnement automatique et inventaire avec écarts', async () => {
  const a = await T.as('achats');
  const prop = await a.get('/api/s/replenishment');
  assert.ok(prop.length > 0);
  assert.ok(prop.every(p => p.qty > 0 && p.amount > 0));
  const r = await a.post('/api/s/replenishment/generate', { items: prop.slice(0, 2).map(p => ({ item_id: p.item_id, qty: p.qty })) });
  assert.ok(r.message);
  const inv = await a.post('/api/m/inventories', { warehouse_id: workshop().id });
  await a.act('inventories', inv.id, 'load');
  const lines = T.db.all('SELECT * FROM inventory_lines WHERE inventory_id=? AND qty_theoretical>=2 LIMIT 2', inv.id);
  await a.put(`/api/m/inventory_lines/${lines[0].id}`, { qty_counted: lines[0].qty_theoretical - 1 });
  await a.put(`/api/m/inventory_lines/${lines[1].id}`, { qty_counted: lines[1].qty_theoretical + 2 });
  await a.act('inventories', inv.id, 'validate');
  assert.equal(T.db.val('SELECT qty FROM stock_levels WHERE item_id=? AND warehouse_id=?', lines[0].item_id, workshop().id), lines[0].qty_theoretical - 1);
  assert.equal(T.db.val('SELECT qty FROM stock_levels WHERE item_id=? AND warehouse_id=?', lines[1].item_id, workshop().id), lines[1].qty_theoretical + 2);
});

test('sortie de stock supérieure au disponible refusée', async () => {
  const a = await T.as('achats');
  const lvl = T.db.one('SELECT * FROM stock_levels WHERE qty > 0 LIMIT 1');
  const out = await a.post('/api/m/stock_outputs', { warehouse_id: lvl.warehouse_id, kind: 'consommation' });
  await a.post('/api/m/stock_output_lines', { output_id: out.id, item_id: lvl.item_id, qty: lvl.qty + 1000 });
  const r = await a.raw('POST', `/api/m/stock_outputs/${out.id}/action/validate`, {});
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Stock insuffisant/);
});
