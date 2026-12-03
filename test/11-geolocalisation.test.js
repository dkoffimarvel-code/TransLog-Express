'use strict';
// Géolocalisation temps réel : balises d'engins (zone du site, horaires, signal), position en direct des expéditions
// (GPS de la flotte, API transporteurs), page publique arrondie, carte temps réel (droits, flux SSE, trajets).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const tok = () => JSON.parse(T.db.val("SELECT value FROM settings WHERE key='telematics_token'"));
const ingest = body => T.raw('POST', '/api/telematics/ingest', { body, headers: { 'X-Telematics-Token': tok() } });
const stamp = v => require('../server/modules/geoloc').stamp(v);
const at = h => { const d = new Date(); d.setHours(h, 0, 0, 0); return d.toISOString(); };

test('balise d\'engin : position, état, sortie du site signalée une fois, usage hors horaires, historique', async () => {
  await (await T.as('admin')).get('/api/s/home'); // initialise le jeton télématique
  const eq = T.db.one("SELECT e.*, s.lat slat, s.lng slng, s.name sname FROM equipment e JOIN sites s ON s.id=e.site_id WHERE e.gps_box IS NOT NULL AND e.geo_state IN ('a_l_arret','en_mouvement') ORDER BY e.id LIMIT 1");
  let r = await ingest({ positions: [{ box: eq.gps_box, lat: eq.slat + 0.0005, lng: eq.slng, speed: 6, ts: at(10) }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.positions, 1);
  let x = T.db.get('equipment', eq.id);
  assert.equal(x.geo_state, 'en_mouvement');
  assert.ok(x.distance_site_m > 40 && x.distance_site_m < 70);
  // 2,3 km du site : hors site, une seule alerte en 10 minutes
  r = await ingest([{ box: eq.gps_box, lat: eq.slat + 0.021, lng: eq.slng, speed: 0, ts: at(10).replace(':00.000Z', ':30.000Z') }, { box: eq.gps_box, lat: eq.slat + 0.0211, lng: eq.slng, speed: 0, ts: new Date(new Date(at(10)).getTime() + 120000).toISOString() }]);
  x = T.db.get('equipment', eq.id);
  assert.equal(x.geo_state, 'hors_site');
  assert.ok(x.distance_site_m > 2000);
  assert.equal(T.db.val("SELECT COUNT(*) FROM telematics_events WHERE equipment_id=? AND type='sortie_site' AND ts >= ?", eq.id, stamp(at(9))), 1);
  // Engin en mouvement à 23 h
  await ingest({ equipment_ref: eq.ref, lat: eq.slat, lng: eq.slng, speed: 5, ts: at(23) });
  assert.equal(T.db.val("SELECT COUNT(*) FROM telematics_events WHERE equipment_id=? AND type='hors_horaires' AND ts=?", eq.id, stamp(at(23))), 1);
  assert.ok(T.db.val('SELECT COUNT(*) FROM positions WHERE equipment_id=? AND ts >= ?', eq.id, stamp(at(9))) >= 4);
  const l = await T.as('atelier');
  const list = await l.get('/api/m/equipment?filters=hors_site');
  assert.ok(list.rows.length >= 1);
});

test('balise muette : « sans signal » et alertes engins', async () => {
  const eq = T.db.one("SELECT * FROM equipment WHERE gps_box IS NOT NULL AND geo_state='a_l_arret' ORDER BY id DESC LIMIT 1");
  // Une position fraîche (horodatage sans fuseau ou ISO) ne doit pas faire passer la balise en « sans signal »
  const fresh = T.db.one("SELECT e.*, s.lat slat, s.lng slng FROM equipment e JOIN sites s ON s.id=e.site_id WHERE e.gps_box IS NOT NULL AND e.geo_state IN ('a_l_arret','en_mouvement') AND e.id<>? ORDER BY e.id DESC LIMIT 1", eq.id);
  assert.equal((await ingest({ positions: [{ box: fresh.gps_box, lat: fresh.slat, lng: fresh.slng, speed: 0 }] })).status, 200);
  const out = T.db.one("SELECT * FROM equipment WHERE geo_state='hors_site' LIMIT 1");
  assert.equal((await ingest({ positions: [{ equipment_id: out.id, lat: out.lat, lng: out.lng, speed: 0, ts: new Date().toISOString() }] })).status, 200);
  T.db.update('equipment', eq.id, { last_pos_at: stamp(Date.now() - 2 * 3600000) });
  const a = await T.as('atelier');
  const alerts = await a.get('/api/alerts');
  assert.notEqual(T.db.get('equipment', fresh.id).geo_state, 'sans_signal');
  assert.equal(T.db.get('equipment', out.id).geo_state, 'hors_site');
  assert.equal(T.db.get('equipment', eq.id).geo_state, 'sans_signal');
  assert.ok(alerts.some(x => /hors de son site/.test(x.label)));
  assert.ok(alerts.some(x => /sans signal/.test(x.label)));
});

test('expédition livrée par la flotte : la position du véhicule de la tournée la suit en direct', async () => {
  const s = T.db.one("SELECT * FROM shipments WHERE status='en_transit' AND pos_source='flotte' LIMIT 1");
  assert.ok(s, 'expédition flotte en transit attendue dans le jeu de démonstration');
  const veh = T.db.one('SELECT v.* FROM transport_orders o JOIN tours t ON t.id=o.tour_id JOIN vehicles v ON v.id=t.vehicle_id WHERE o.id=?', s.transport_order_id);
  const r = await ingest({ vehicle_id: veh.id, lat: 45.9001, lng: 4.7002, speed: 72 });
  assert.equal(r.status, 200);
  const x = T.db.get('shipments', s.id);
  assert.equal(x.cur_lat, 45.9001);
  assert.equal(x.cur_lng, 4.7002);
  // Page publique : position arrondie à ≈ 1 km
  const p = await T.raw('GET', `/api/public/tracking/${x.public_code}`, { headers: { 'X-Forwarded-For': '10.1.0.1' } });
  assert.deepEqual([p.data.position.lat, p.data.position.lng], [45.9, 4.7]);
  assert.ok(!JSON.stringify(p.data).includes('45.9001'));
});

test('API transporteur : coordonnées GPS enregistrées sur l\'expédition et l\'événement, coordonnées invalides refusées', async () => {
  const l = await T.as('logisticien');
  const carrier = T.db.one('SELECT * FROM carriers ORDER BY id LIMIT 1');
  const token = (await l.act('carriers', carrier.id, 'api_token')).data.token;
  const c = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1');
  const s = await l.post('/api/m/shipments', { client_id: c.id, consignee: 'Géo test', address: '1 rue Géo, 38000 Grenoble', weight_kg: 90, price: 60 });
  await l.act('shipments', s.id, 'charter', { carrier_id: carrier.id, cost: 40 });
  const trk = T.db.get('shipments', s.id).tracking;
  const send = body => T.raw('POST', '/api/tracking/events', { body, headers: { 'X-Carrier-Token': token } });
  let r = await send({ events: [{ tracking: trk, status: 'IN_TRANSIT', ts: '2026-12-03T10:00:00', location: 'Voreppe', lat: 45.2950, lng: 5.6360 }, { tracking: trk, status: 'HUB', lat: 123, lng: 5 }] });
  assert.equal(r.data.accepted, 1);
  assert.match(r.data.rejected[0].error, /coordonnées/);
  const x = T.db.get('shipments', s.id);
  assert.equal(x.pos_source, 'transporteur');
  assert.equal(x.cur_lat, 45.295);
  assert.ok(T.db.one("SELECT * FROM shipment_events WHERE shipment_id=? AND lat=45.295", s.id));
  const snap = await l.get('/api/s/live_map');
  assert.ok(snap.shipments.some(z => z.id === s.id && z.source === 'transporteur'));
  const trail = await l.get(`/api/s/live_trail?type=shipment&id=${s.id}&hours=72000`);
  assert.equal(trail.points.length, 1);
  r = await send({ tracking: trk, status: 'DELIVERED', receiver: 'X' });
  assert.equal(T.db.get('shipments', s.id).cur_lat, null);
});

test('carte temps réel : contenu selon les droits, trajets, accès refusé', async () => {
  const lg = await (await T.as('logisticien')).get('/api/s/live_map');
  assert.ok(lg.vehicles.length > 50 && lg.equipment.length > 5 && lg.shipments.length >= 1);
  assert.ok(lg.counts.equipment_out >= 1);
  const at2 = await (await T.as('atelier')).get('/api/s/live_map');
  assert.ok(at2.vehicles.length > 0 && at2.equipment.length > 0);
  assert.equal(at2.shipments.length, 0);
  const dc = await (await T.as('declarant')).get('/api/s/live_map');
  assert.ok(dc.vehicles.length > 0);
  assert.ok(dc.vehicles.every(v => v.driver === null), 'pas de nom de conducteur sans droit flotte');
  const eq = lg.equipment[0];
  const tr = await (await T.as('atelier')).get(`/api/s/live_trail?type=equipment&id=${eq.id}&hours=12`);
  assert.ok(tr.points.length > 3);
  const rh = await T.as('employe');
  assert.equal((await rh.raw('GET', '/api/s/live_map')).status, 403);
  assert.equal((await rh.raw('GET', '/api/tracking/live')).status, 403);
});

test('flux instantané (SSE) : instantané immédiat puis rafraîchissements', async () => {
  const l = await T.as('logisticien');
  const login = await T.raw('POST', '/api/login', { body: { login: 'logisticien', password: 'logisticien123' } });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  void l;
  const ac = new AbortController();
  const res = await fetch(T.base + '/api/tracking/live', { headers: { cookie }, signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader(); let buf = '';
  while (!buf.includes('\n\n')) { const { value, done } = await reader.read(); if (done) break; buf += Buffer.from(value).toString(); }
  ac.abort();
  assert.match(buf, /^event: snapshot\ndata: /);
  const snap = JSON.parse(buf.split('data: ')[1].split('\n')[0]);
  assert.ok(snap.vehicles.length > 0 && snap.counts);
});
