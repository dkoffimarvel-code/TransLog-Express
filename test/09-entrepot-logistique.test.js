'use strict';
// Entrepôt et logistique : réception et rangement dirigé, quarantaine, préparation FIFO, expédition, affrètement,
// synchronisation avec la flotte, facturation logistique mensuelle et droits du profil logisticien.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const wh = () => T.db.one("SELECT * FROM wms_warehouses WHERE code='ENT-LYO'");
const stockOf = (pid, extra = '') => Number(T.db.val(`SELECT COALESCE(SUM(qty),0) FROM wms_stock WHERE product_id=? ${extra}`, pid));
let product;

test('réception : emplacements proposés, stock rangé, avarie en quarantaine, écart signalé au client', async () => {
  const l = await T.as('logisticien');
  const client = T.db.one('SELECT c.* FROM clients c WHERE EXISTS (SELECT 1 FROM wms_products p WHERE p.client_id=c.id) ORDER BY c.id LIMIT 1');
  product = await l.post('/api/m/wms_products', { sku: 'TST-AMB-1', name: 'Article test ambiant', client_id: client.id, units_per_pallet: 20, weight_kg: 5, temperature: 'ambiant' });
  const frais = await l.post('/api/m/wms_products', { sku: 'TST-FRS-1', name: 'Article test frais', client_id: client.id, units_per_pallet: 30, weight_kg: 2, temperature: 'frais' });
  const rec = await l.post('/api/m/wms_receipts', { client_id: client.id, warehouse_id: wh().id, expected_date: '2026-12-01', carrier: 'Test' });
  assert.match(rec.ref, /^REC/);
  // Article d'un autre déposant refusé
  const other = T.db.one('SELECT * FROM wms_products WHERE client_id<>? LIMIT 1', client.id);
  assert.equal((await l.raw('POST', '/api/m/wms_receipt_lines', { receipt_id: rec.id, product_id: other.id, qty_expected: 5 })).status, 400);
  const a = await l.post('/api/m/wms_receipt_lines', { receipt_id: rec.id, product_id: product.id, qty_expected: 40, lot: 'L1' });
  const b = await l.post('/api/m/wms_receipt_lines', { receipt_id: rec.id, product_id: frais.id, qty_expected: 30, lot: 'F1' });
  const d = await l.post('/api/m/wms_receipt_lines', { receipt_id: rec.id, product_id: product.id, qty_expected: 10, lot: 'L2' });
  await l.act('wms_receipts', rec.id, 'start');
  const la = T.db.get('wms_receipt_lines', a.id), lb = T.db.get('wms_receipt_lines', b.id);
  assert.equal(T.db.get('wms_locations', la.location_id).zone, 'stockage');
  assert.equal(T.db.get('wms_locations', lb.location_id).zone, 'froid');
  await l.put(`/api/m/wms_receipt_lines/${b.id}`, { qty_received: 28 });
  await l.put(`/api/m/wms_receipt_lines/${d.id}`, { state: 'avarie' });
  const n0 = T.db.val('SELECT COUNT(*) FROM outbox');
  const r = await l.act('wms_receipts', rec.id, 'validate');
  assert.match(r.message, /2 écart/);
  const rr = T.db.get('wms_receipts', rec.id);
  assert.equal(rr.status, 'receptionnee');
  assert.match(rr.discrepancies, /TST-FRS-1 : 28 reçu/);
  assert.equal(rr.pallets, 2 + 1 + 1);
  assert.equal(T.db.val('SELECT COUNT(*) FROM outbox'), n0 + 1);
  assert.equal(stockOf(product.id), 50);
  assert.equal(stockOf(frais.id), 28);
  assert.equal(stockOf(product.id, "AND location_id IN (SELECT id FROM wms_locations WHERE zone='quarantaine')"), 10);
  assert.equal(T.db.val("SELECT COUNT(*) FROM wms_moves WHERE origin_model='wms_receipts' AND origin_id=? AND type='entree'", rec.id), 3);
  assert.equal((await l.raw('PUT', `/api/m/wms_receipt_lines/${a.id}`, { qty_received: 1 })).status, 400);
});

test('préparation : stock insuffisant refusé, prélèvement premier entré premier sorti, expédition créée', async () => {
  const l = await T.as('logisticien');
  // Un second lot plus récent du même article
  const rec = await l.post('/api/m/wms_receipts', { client_id: product.client_id, warehouse_id: wh().id, expected_date: '2026-12-02' });
  await l.post('/api/m/wms_receipt_lines', { receipt_id: rec.id, product_id: product.id, qty_expected: 20, lot: 'L3' });
  await l.act('wms_receipts', rec.id, 'validate');
  T.db.run("UPDATE wms_stock SET received_date='2026-11-01' WHERE product_id=? AND lot='L1'", product.id);
  const big = await l.post('/api/m/wms_orders', { client_id: product.client_id, warehouse_id: wh().id, consignee: 'Client final', address: '5 avenue Test, 13001 Marseille' });
  await l.post('/api/m/wms_order_lines', { order_id: big.id, product_id: product.id, qty: 500 });
  const ko = await l.raw('POST', `/api/m/wms_orders/${big.id}/action/start_picking`, {});
  assert.equal(ko.status, 400);
  assert.match(ko.data.error, /Stock insuffisant/);
  const o = await l.post('/api/m/wms_orders', { client_id: product.client_id, warehouse_id: wh().id, consignee: 'Client final', address: '5 avenue Test, 13001 Marseille' });
  await l.post('/api/m/wms_order_lines', { order_id: o.id, product_id: product.id, qty: 45 });
  await l.act('wms_orders', o.id, 'start_picking');
  const lines = T.db.all('SELECT * FROM wms_order_lines WHERE order_id=? ORDER BY id', o.id);
  // 40 du lot le plus ancien (L1), puis 5 du lot L3 ; le lot en quarantaine n'est jamais prélevé
  assert.deepEqual(lines.map(x => [x.lot, Number(x.qty)]), [['L1', 40], ['L3', 5]]);
  await l.act('wms_orders', o.id, 'validate_picking', {});
  const op = T.db.get('wms_orders', o.id);
  assert.equal(op.status, 'preparee');
  assert.equal(op.weight_kg, 225);
  assert.equal(stockOf(product.id, "AND lot='L1'"), 0);
  assert.equal(T.db.val("SELECT COUNT(*) FROM wms_stock WHERE product_id=? AND lot='L1'", product.id), 0);
  assert.equal(stockOf(product.id, "AND lot='L3'"), 15);
  const s = await l.act('wms_orders', o.id, 'ship');
  const sid = Number(s.open.split('/').pop());
  const sh = T.db.get('shipments', sid);
  assert.equal(sh.status, 'a_planifier');
  assert.equal(sh.wms_order_id, o.id);
  assert.ok(sh.price > 45);
  assert.equal(T.db.get('wms_orders', o.id).status, 'expediee');
});

test('expéditions : affrètement avec suivi, incident puis livraison ; flotte synchronisée avec l\'ordre de transport', async () => {
  const l = await T.as('logisticien');
  const client = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1');
  const carrier = T.db.one("SELECT * FROM carriers WHERE type='affreteur' LIMIT 1");
  const s1 = await l.post('/api/m/shipments', { client_id: client.id, consignee: 'Dest A', address: '10 rue A, Lyon', weight_kg: 300, packages: 4, price: 150 });
  assert.equal((await l.raw('POST', `/api/m/shipments/${s1.id}/action/charter`, { carrier_id: carrier.id })).status, 400);
  await l.act('shipments', s1.id, 'charter', { carrier_id: carrier.id, cost: 110 });
  let x = T.db.get('shipments', s1.id);
  assert.equal(x.status, 'planifiee');
  assert.equal(x.mode, 'affretement');
  assert.ok(x.tracking.startsWith(carrier.code));
  await l.act('shipments', s1.id, 'in_transit');
  await l.act('shipments', s1.id, 'incident', { reason: 'retard', comment: 'Bouchons A7' });
  assert.equal(T.db.get('shipments', s1.id).status, 'incident');
  await l.act('shipments', s1.id, 'deliver', { receiver: 'M. Durand' });
  x = (await l.get(`/api/m/shipments/${s1.id}`));
  assert.equal(x.status, 'livree');
  assert.equal(x.margin, 40);
  assert.ok(T.db.val('SELECT COUNT(*) FROM shipment_events WHERE shipment_id=?', s1.id) >= 4);
  // Flotte : un ordre de transport est créé, sa livraison livre l'expédition
  const s2 = await l.post('/api/m/shipments', { client_id: client.id, consignee: 'Dest B', address: '20 rue B, Villeurbanne', weight_kg: 200, price: 90 });
  await l.act('shipments', s2.id, 'assign_fleet');
  const odtId = T.db.get('shipments', s2.id).transport_order_id;
  assert.equal(T.db.get('transport_orders', odtId).status, 'a_planifier');
  T.db.update('transport_orders', odtId, { status: 'livre' });
  require('../server/modules/logistics').onTransportStatus(odtId, 'livre');
  assert.equal(T.db.get('shipments', s2.id).status, 'livree');
});

test('stock : transfert interne et ajustement d\'inventaire tracés', async () => {
  const l = await T.as('logisticien');
  const row = T.db.one("SELECT * FROM wms_stock WHERE product_id=? AND lot='L3'", product.id);
  const dest = T.db.one("SELECT * FROM wms_locations WHERE warehouse_id=? AND zone='stockage' AND id<>? AND NOT EXISTS (SELECT 1 FROM wms_stock s WHERE s.location_id=wms_locations.id) LIMIT 1", row.warehouse_id, row.location_id);
  await l.act('wms_stock', row.id, 'transfer', { location_id: dest.id, qty: 5 });
  assert.equal(stockOf(product.id, `AND location_id=${dest.id}`), 5);
  const r2 = T.db.one('SELECT * FROM wms_stock WHERE id=?', row.id);
  assert.equal(Number(r2.qty), 10);
  await l.act('wms_stock', row.id, 'adjust', { qty: 8, reason: 'Inventaire tournant' });
  assert.equal(stockOf(product.id, "AND lot='L3'"), 13);
  assert.equal(T.db.val("SELECT COUNT(*) FROM wms_moves WHERE product_id=? AND type IN ('transfert','ajustement')", product.id) >= 2, true);
  // Le commercial consulte le stock mais ne peut pas l'ajuster
  const c = await T.as('commercial');
  assert.equal((await c.raw('POST', `/api/m/wms_stock/${row.id}/action/adjust`, { qty: 1 })).status, 403);
});

test('facturation logistique mensuelle : calcul par client, factures brouillon, pas de double facturation', async () => {
  const l = await T.as('logisticien');
  const period = T.db.val("SELECT to_char(CURRENT_DATE - INTERVAL '1 month', 'YYYY-MM')");
  const b = await l.get(`/api/s/logistics_billing?period=${period}`);
  assert.ok(b.rows.length > 0);
  const row = b.rows.find(r => !r.invoice && r.total > 0);
  assert.ok(row);
  assert.ok(row.pallet_days > 0);
  assert.equal(row.storage, Math.round(row.pallet_days * b.rates.storage * 100) / 100);
  const ex = await T.as('exploitation');
  assert.equal((await ex.raw('POST', '/api/s/logistics_billing/generate', { period })).status, 403);
  const g = await l.post('/api/s/logistics_billing/generate', { period, clients: [row.client_id] });
  assert.match(g.message, /1 facture/);
  const inv = T.db.one('SELECT * FROM customer_invoices WHERE client_id=? AND logistics_period=?', row.client_id, period);
  assert.equal(inv.status, 'brouillon');
  assert.equal(inv.total_ht, row.total);
  const again = await l.post('/api/s/logistics_billing/generate', { period, clients: [row.client_id] });
  assert.match(again.message, /Rien à facturer/);
  const b2 = await l.get(`/api/s/logistics_billing?period=${period}`);
  assert.equal(b2.rows.find(r => r.client_id === row.client_id).invoice.id, inv.id);
});

test('tableaux de bord entrepôt et logistique', async () => {
  const d = await T.as('direction');
  const w = await d.get('/api/s/wms_dashboard');
  assert.ok(w.warehouses.length >= 2 && w.warehouses.every(x => x.occupancy >= 0 && x.occupancy <= 100));
  const g = await d.get('/api/s/logistics_dashboard');
  assert.ok(g.otif > 0 && g.byStatus.livree > 0);
  const rh = await T.as('rh');
  assert.equal((await rh.raw('GET', '/api/s/wms_dashboard')).status, 403);
});
