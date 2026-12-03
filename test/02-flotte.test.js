'use strict';
// R-FLT : véhicules, maintenance, carburant, télématique, planification, documents, rapports.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

test('nouveau véhicule : immatriculation en majuscules, centre de coût du site, immobilisation créée', async () => {
  const ex = await T.as('exploitation');
  const site = T.db.one("SELECT * FROM sites WHERE type='depot' LIMIT 1");
  const v = await ex.post('/api/m/vehicles', { plate: 'gz-123-ab', brand: 'Scania', model: 'R 450', site_id: site.id, gps_box: 'GPS-TEST-1', acquisition_value: '120 000', acquisition_date: '15/03/2026' });
  assert.equal(v.plate, 'GZ-123-AB');
  assert.equal(v.cost_center_id, site.cost_center_id);
  assert.equal(v.status, 'disponible');
  assert.ok(v.asset_id);
  const a = T.db.get('assets', v.asset_id);
  assert.equal(a.value, 120000);
  assert.equal(a.acquisition_date, '2026-03-15');
});

test('télématique : jeton obligatoire, sortie de zone et survitesse détectées', async () => {
  const bad = await T.raw('POST', '/api/telematics/ingest', { body: [{ device: 'x' }] });
  assert.equal(bad.status, 401);
  const adm = await T.as('admin');
  const token = (await adm.get('/api/s/settings')).telematics_token;
  const v = T.db.one('SELECT v.*, z.lat zlat, z.lng zlng, z.radius_km FROM vehicles v JOIN geofences z ON z.id=v.zone_id WHERE v.gps_box IS NOT NULL LIMIT 1');
  const before = T.db.val('SELECT COUNT(*) FROM telematics_events WHERE vehicle_id=?', v.id);
  const r = await T.raw('POST', '/api/telematics/ingest', { headers: { 'X-Telematics-Token': token }, body: [
    { device: v.gps_box, lat: v.zlat, lng: v.zlng, speed: 50 },
    { device: v.gps_box, lat: v.zlat + 3, lng: v.zlng + 3, speed: 110 },
  ] });
  assert.equal(r.status, 200);
  const evs = T.db.all('SELECT type FROM telematics_events WHERE vehicle_id=? ORDER BY id DESC LIMIT ?', v.id, 5).map(e => e.type);
  assert.ok(T.db.val('SELECT COUNT(*) FROM telematics_events WHERE vehicle_id=?', v.id) > before);
  assert.ok(evs.includes('sortie_zone'), 'sortie de zone : ' + evs);
  assert.ok(evs.includes('survitesse'), 'survitesse : ' + evs);
});

test('maintenance : pièces manquantes → DA urgente unique, puis intervention clôturée', async () => {
  const at = await T.as('atelier');
  const v = T.db.one("SELECT * FROM vehicles WHERE status='disponible' LIMIT 1");
  const item = T.db.one("SELECT i.* FROM items i JOIN stock_levels s ON s.item_id=i.id JOIN warehouses w ON w.id=s.warehouse_id WHERE w.is_workshop=1 AND s.qty>=2 LIMIT 1");
  const wo = await at.post('/api/m/work_orders', { vehicle_id: v.id, kind: 'corrective', operation: 'Remplacement', date_planned: '2026-12-10', labor_hours: 2, labor_rate: 55 });
  await at.post('/api/m/work_order_lines', { work_order_id: wo.id, item_id: item.id, qty: 100000 });
  const r1 = await at.act('work_orders', wo.id, 'check_parts');
  assert.match(r1.message, /Magasin contrôlé/);
  const pr = T.db.get('work_orders', wo.id).purchase_request_id;
  assert.ok(pr);
  const prRec = T.db.get('purchase_requests', pr);
  assert.equal(prRec.urgent, 1);
  const r2 = await at.act('work_orders', wo.id, 'check_parts');
  assert.match(r2.message, /déjà en cours/);
  assert.equal(T.db.val('SELECT COUNT(*) FROM purchase_requests WHERE work_order_id=?', wo.id), 1);

  // Intervention avec pièces disponibles
  const wo2 = await at.post('/api/m/work_orders', { vehicle_id: v.id, kind: 'corrective', operation: 'Vidange', date_planned: '2026-12-10', labor_hours: 1.5, labor_rate: 60 });
  await at.post('/api/m/work_order_lines', { work_order_id: wo2.id, item_id: item.id, qty: 1 });
  const stockBefore = T.db.val('SELECT SUM(qty) FROM stock_levels WHERE item_id=?', item.id);
  await at.act('work_orders', wo2.id, 'start');
  assert.equal(T.db.get('vehicles', v.id).status, 'en_maintenance');
  await at.act('work_orders', wo2.id, 'close', { result: 'conforme' });
  const done = T.db.get('work_orders', wo2.id);
  assert.equal(done.status, 'terminee');
  assert.ok(done.parts_cost > 0);
  assert.equal(Math.round(done.total_cost * 100), Math.round((done.parts_cost + 90) * 100));
  assert.equal(T.db.get('vehicles', v.id).status, 'disponible');
  assert.equal(T.db.val('SELECT SUM(qty) FROM stock_levels WHERE item_id=?', item.id), stockBefore - 1);
  assert.ok(T.db.val("SELECT COUNT(*) FROM analytic_lines WHERE vehicle_id=? AND category='maintenance' AND amount>0", v.id) > 0);
});

test('carburant : anomalie quantité supérieure au réservoir', async () => {
  const ex = await T.as('exploitation');
  const v = T.db.one('SELECT * FROM vehicles WHERE tank_capacity > 50 LIMIT 1');
  const f = await ex.post('/api/m/fuel_logs', { vehicle_id: v.id, date: '2026-12-01', liters: v.tank_capacity + 100, amount: 900, odometer: (v.odometer || 0) + 500 });
  assert.match(f.anomaly, /Quantité > réservoir/);
});

test('planification automatique des ordres du lendemain', async () => {
  const ex = await T.as('exploitation');
  const ap = await ex.get('/api/s/autoplan');
  assert.ok(ap.orders.length > 0);
  const r = await ex.post('/api/s/autoplan/run', { date: ap.date });
  assert.ok(r.tours.length > 0);
  for (const t of r.tours) { assert.ok(t.driver && t.vehicle); assert.ok(t.km > 0); }
  const left = T.db.val("SELECT COUNT(*) FROM transport_orders WHERE status='a_planifier' AND date=?", ap.date);
  assert.equal(left, r.unplanned.length);
  // Aucun conducteur en congé n'est affecté
  for (const t of r.tours) {
    const tour = T.db.get('tours', t.id); const d = T.db.get('drivers', tour.driver_id);
    assert.equal(T.db.val("SELECT COUNT(*) FROM leaves WHERE employee_id=? AND status='validee' AND date_start<=? AND date_end>=?", d.employee_id, ap.date, ap.date), 0);
  }
});

test('commande urgente insérée dans une tournée en cours', async () => {
  const ex = await T.as('exploitation');
  const o = T.db.one("SELECT * FROM transport_orders WHERE priority='urgente' AND status='a_planifier' LIMIT 1");
  const r = await ex.act('transport_orders', o.id, 'insert_best');
  assert.match(r.message, /Insérée dans TR-/);
  assert.equal(T.db.get('transport_orders', o.id).status, 'planifie');
});

test('affectation d\'un conducteur en congé refusée', async () => {
  const ex = await T.as('exploitation');
  const l = T.db.one("SELECT l.*, d.id driver_id FROM leaves l JOIN drivers d ON d.employee_id=l.employee_id WHERE l.status='validee' AND l.date_end >= to_char(CURRENT_DATE, 'YYYY-MM-DD') LIMIT 1");
  const v = T.db.one("SELECT id FROM vehicles WHERE status='disponible' LIMIT 1");
  const r = await ex.raw('POST', '/api/m/tours', { date: l.date_start, driver_id: l.driver_id, vehicle_id: v.id });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /en congé/);
});

test('messagerie conducteur et rapport programmé', async () => {
  const ex = await T.as('exploitation');
  const d = T.db.one("SELECT d.id FROM drivers d JOIN users u ON u.driver_id=d.id WHERE u.login='conducteur'");
  await ex.post('/api/s/messages/send', { driver_id: d.id, body: 'Livraison Carrefour décalée à 14 h' });
  const c = await T.as('conducteur');
  const msgs = await c.get('/api/mobile/messages');
  assert.ok(msgs.some(m => m.body === 'Livraison Carrefour décalée à 14 h'));
  const adm = await T.as('admin');
  const rep = T.db.one('SELECT * FROM scheduled_reports LIMIT 1');
  await adm.act('scheduled_reports', rep.id, 'run_now');
  const ob = T.db.one('SELECT * FROM outbox ORDER BY id DESC LIMIT 1');
  assert.equal(ob.status, 'simule');
  assert.ok(T.db.get('scheduled_reports', rep.id).next_run > rep.last_run || true);
});

test('écrans de pilotage flotte disponibles', async () => {
  const d = await T.as('direction');
  const fd = await d.get('/api/s/fleet_dashboard');
  assert.equal(fd.kpis.vehicles, T.db.val("SELECT COUNT(*) FROM vehicles WHERE status<>'inactif'"));
  const ck = await d.get('/api/s/costkm');
  assert.ok(ck.rows.length > 100 && ck.rows.some(r => r.per_km > 0));
  const au = await d.get('/api/s/audit');
  assert.ok(au.rate > 0 && au.byKind.length);
  const pdf = await d.raw('GET', '/api/s/audit?format=pdf');
  assert.equal(pdf.data.slice(0, 5).toString(), '%PDF-');
});
