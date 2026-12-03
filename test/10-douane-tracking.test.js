'use strict';
// Douane (calcul des droits et taxes, dépôt, circuits, mainlevée, blocage des départs, facturation des débours)
// et tracking (API transporteurs à jeton, notifications client, page publique, synchronisation flotte, tour de contrôle).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

const hs = code => T.db.one('SELECT * FROM hs_codes WHERE code=?', code);
const client = (i = 0) => T.db.one("SELECT * FROM clients WHERE eori IS NOT NULL ORDER BY id LIMIT 1 OFFSET ?", i);

test('nomenclature : code invalide refusé', async () => {
  const d = await T.as('declarant');
  const r = await d.raw('POST', '/api/m/hs_codes', { code: '12AB', label: 'Test' });
  assert.equal(r.status, 400);
  const ok = await d.post('/api/m/hs_codes', { code: '8471 30 00', label: 'Ordinateurs portables', duty_rate: 0 });
  assert.equal(ok.code, '84713000');
});

test('import : valeur en douane CIF, droits (hors origine préférentielle) et TVA à l\'import', async () => {
  const d = await T.as('declarant');
  const decl = await d.post('/api/m/customs_declarations', { type: 'import', client_id: client(0).id, country_origin: 'CN', country_dest: 'FR', invoice_number: 'INV-T-1', freight_cost: 900, insurance: 100 });
  assert.equal(decl.regime, 'IM-A');
  const tshirt = hs('61091000'); // 12 %
  const shoes = hs('64039993'); // 8 %
  await d.post('/api/m/customs_declaration_lines', { declaration_id: decl.id, hs_code_id: tshirt.id, origin_country: 'CN', value: 6000, qty: 1000 });
  await d.post('/api/m/customs_declaration_lines', { declaration_id: decl.id, hs_code_id: shoes.id, origin_country: 'TR', preference: 1, value: 4000, qty: 200 });
  const x = T.db.get('customs_declarations', decl.id);
  assert.equal(x.goods_value, 10000);
  assert.equal(x.customs_value, 11000);
  // T-shirts : (6000 + 600 de fret et assurance) × 12 % = 792 ; chaussures sous préférence : 0
  assert.equal(x.duties, 792);
  // TVA : (6600 + 792) × 20 % + 4400 × 20 % = 1478,40 + 880
  assert.equal(x.vat, 2358.4);
  assert.equal(x.total_taxes, 3150.4);
});

test('dépôt refusé sans EORI, sans document exigé, ou pour un export vers l\'UE', async () => {
  const d = await T.as('declarant');
  const noEori = T.db.one('SELECT * FROM clients WHERE eori IS NULL LIMIT 1');
  const a = await d.post('/api/m/customs_declarations', { type: 'export', client_id: noEori.id, country_origin: 'FR', country_dest: 'CH', invoice_number: 'INV-T-2' });
  await d.post('/api/m/customs_declaration_lines', { declaration_id: a.id, hs_code_id: hs('94036090').id, value: 1000 });
  let r = await d.raw('POST', `/api/m/customs_declarations/${a.id}/action/deposit`, {});
  assert.equal(r.status, 400);
  assert.match(r.data.error, /EORI/);
  const b = await d.post('/api/m/customs_declarations', { type: 'export', client_id: client(1).id, country_origin: 'FR', country_dest: 'DE', invoice_number: 'INV-T-3' });
  await d.post('/api/m/customs_declaration_lines', { declaration_id: b.id, hs_code_id: hs('22042109').id, value: 1000 });
  r = await d.raw('POST', `/api/m/customs_declarations/${b.id}/action/deposit`, {});
  assert.match(r.data.error, /Union européenne/);
  assert.match(r.data.error, /documents exigés/);
});

test('circuit orange : contrôle, rejet, rectification puis mainlevée ; articles verrouillés après dépôt', async () => {
  const d = await T.as('declarant');
  const decl = await d.post('/api/m/customs_declarations', { type: 'export', client_id: client(2).id, country_origin: 'FR', country_dest: 'CH', invoice_number: 'INV-T-4', documents_ok: 1 });
  await d.post('/api/m/customs_declaration_lines', { declaration_id: decl.id, hs_code_id: hs('30049000').id, value: 5000 });
  const r = await d.act('customs_declarations', decl.id, 'deposit');
  let x = T.db.get('customs_declarations', decl.id);
  assert.equal(x.circuit, 'orange');
  assert.equal(x.status, 'controle');
  assert.match(x.mrn, /^\d{2}FR[0-9A-Z]{14}$/);
  assert.match(r.message, /contrôle documentaire/);
  assert.equal((await d.raw('POST', '/api/m/customs_declaration_lines', { declaration_id: decl.id, hs_code_id: hs('94036090').id, value: 10 })).status, 400);
  await d.act('customs_declarations', decl.id, 'inspect', { result: 'non_conforme', comment: 'Facture illisible' });
  assert.equal(T.db.get('customs_declarations', decl.id).status, 'rejetee');
  await d.act('customs_declarations', decl.id, 'rectify');
  x = T.db.get('customs_declarations', decl.id);
  assert.equal(x.status, 'brouillon');
  assert.equal(x.mrn, null);
  await d.act('customs_declarations', decl.id, 'deposit');
  await d.act('customs_declarations', decl.id, 'inspect', { result: 'conforme' });
  x = T.db.get('customs_declarations', decl.id);
  assert.equal(x.status, 'mainlevee');
  assert.ok(x.released_at);
});

test('expédition hors UE : départ bloqué sans mainlevée, déclaration créée depuis l\'expédition, apurée à la livraison', async () => {
  const l = await T.as('logisticien');
  const c = client(0);
  const s = await l.post('/api/m/shipments', { client_id: c.id, consignee: 'Coop Bâle', address: 'Hafenstrasse 1, 4057 Bâle', country_dest: 'ch', weight_kg: 800, price: 600 });
  assert.equal(s.country_dest, 'CH');
  assert.equal(s.customs_required, 1);
  assert.match(s.public_code, /^TL[A-Z0-9]{8}$/);
  const carrier = T.db.one("SELECT * FROM carriers WHERE type='affreteur' LIMIT 1");
  const blocked = await l.raw('POST', `/api/m/shipments/${s.id}/action/charter`, { carrier_id: carrier.id, cost: 400 });
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /Dédouanement requis/);
  const r = await l.act('shipments', s.id, 'create_customs');
  const did = Number(r.open.split('/').pop());
  const decl = T.db.get('customs_declarations', did);
  assert.equal(decl.type, 'export');
  assert.equal(decl.shipment_id, s.id);
  assert.equal(T.db.get('shipments', s.id).customs_declaration_id, did);
  const d = await T.as('declarant');
  await d.put(`/api/m/customs_declarations/${did}`, { invoice_number: 'INV-T-5' });
  await d.post('/api/m/customs_declaration_lines', { declaration_id: did, hs_code_id: hs('48191000').id, value: 2000 });
  await d.act('customs_declarations', did, 'deposit');
  if (T.db.get('customs_declarations', did).status === 'controle') await d.act('customs_declarations', did, 'inspect', { result: 'conforme' });
  assert.equal(T.db.get('customs_declarations', did).status, 'mainlevee');
  assert.ok(T.db.one("SELECT * FROM shipment_events WHERE shipment_id=? AND status='Dédouanée' AND source='douane'", s.id));
  await l.act('shipments', s.id, 'charter', { carrier_id: carrier.id, cost: 400 });
  await l.act('shipments', s.id, 'in_transit');
  await l.act('shipments', s.id, 'deliver', { receiver: 'H. Keller' });
  assert.equal(T.db.get('customs_declarations', did).status, 'apuree');
});

test('facturation : honoraires soumis à TVA, droits et TVA import en débours (compte 4672)', async () => {
  const d = await T.as('declarant');
  const decl = T.db.one("SELECT * FROM customs_declarations WHERE type='import' AND status='brouillon' AND invoice_number='INV-T-1'");
  await d.put(`/api/m/customs_declarations/${decl.id}`, { documents_ok: 1 });
  await d.act('customs_declarations', decl.id, 'deposit');
  let x = T.db.get('customs_declarations', decl.id);
  if (x.status === 'controle') await d.act('customs_declarations', decl.id, 'inspect', { result: 'conforme' });
  x = T.db.get('customs_declarations', decl.id);
  assert.equal(x.status, 'mainlevee');
  const com = await T.as('commercial');
  assert.equal((await com.raw('POST', `/api/m/customs_declarations/${decl.id}/action/invoice`, {})).status, 403);
  await d.act('customs_declarations', decl.id, 'invoice');
  const inv = T.db.get('customer_invoices', T.db.get('customs_declarations', decl.id).invoice_id);
  assert.equal(inv.total_ht, 65 + 3150.4);
  assert.equal(inv.tva, 13);
  const c = await T.as('compta');
  await c.act('customer_invoices', inv.id, 'issue');
  const lines = T.db.all("SELECT account, debit, credit FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.origin_model='customer_invoices' AND je.origin_id=?", inv.id);
  const acc = a => lines.filter(l => l.account === a).reduce((s, l) => s + Number(l.credit) - Number(l.debit), 0);
  assert.equal(Math.round(acc('706') * 100) / 100, 65);
  assert.equal(Math.round(acc('4672') * 100) / 100, 3150.4);
  assert.equal(Math.round(acc('44571') * 100) / 100, 13);
});

test('API transporteurs : jeton par transporteur, événements, doublons, rejets, livraison et notification unique', async () => {
  const l = await T.as('logisticien');
  const carrier = T.db.one("SELECT * FROM carriers ORDER BY id LIMIT 1");
  const other = T.db.one("SELECT * FROM carriers ORDER BY id LIMIT 1 OFFSET 1");
  const com = await T.as('commercial');
  assert.equal((await com.raw('POST', `/api/m/carriers/${carrier.id}/action/api_token`, {})).status, 403);
  const g = await l.act('carriers', carrier.id, 'api_token');
  const token = g.data.token;
  assert.match(token, /^trk_[0-9a-f]{48}$/);
  const shown = await l.get(`/api/m/carriers/${carrier.id}`);
  assert.equal(shown.api_token_hash, undefined);
  assert.equal(shown.api_token_hint, `trk_…${token.slice(-4)}`);
  // Expédition confiée à ce transporteur, client notifié
  const c = T.db.one('SELECT * FROM clients WHERE tracking_notify=1 AND email IS NOT NULL ORDER BY id LIMIT 1');
  const s = await l.post('/api/m/shipments', { client_id: c.id, consignee: 'Dépôt Test', address: '3 rue du Test, 69100 Villeurbanne', weight_kg: 120, price: 80 });
  await l.act('shipments', s.id, 'charter', { carrier_id: carrier.id, cost: 50 });
  const trk = T.db.get('shipments', s.id).tracking;
  const s2 = await l.post('/api/m/shipments', { client_id: c.id, consignee: 'Autre', address: '4 rue du Test, 69100 Villeurbanne', weight_kg: 50, price: 50 });
  await l.act('shipments', s2.id, 'charter', { carrier_id: other.id, cost: 30 });
  const send = body => T.raw('POST', '/api/tracking/events', { body, headers: { 'X-Carrier-Token': token } });
  assert.equal((await T.raw('POST', '/api/tracking/events', { body: { tracking: trk, status: 'IN_TRANSIT' }, headers: { 'X-Carrier-Token': 'trk_' + 'f'.repeat(48) } })).status, 401);
  let r = await send({ events: [
    { tracking: trk, status: 'PICKED_UP', ts: '2026-12-03T08:00:00', location: 'Quai TransLog' },
    { tracking: trk, status: 'OUT_FOR_DELIVERY', ts: '2026-12-03T09:30:00', location: 'Agence Vénissieux', eta: '2026-12-03T14:00' },
    { tracking: trk, status: 'OUT_FOR_DELIVERY', ts: '2026-12-03T09:30:00' },
    { tracking: 'INCONNU-1', status: 'IN_TRANSIT' },
    { tracking: T.db.get('shipments', s2.id).tracking, status: 'IN_TRANSIT' },
    { tracking: trk, status: 'TELEPORTED' }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.accepted, 2);
  assert.equal(r.data.duplicates, 1);
  assert.equal(r.data.rejected.length, 3);
  let x = T.db.get('shipments', s.id);
  assert.equal(x.status, 'en_transit');
  assert.equal(x.eta, '2026-12-03 14:00');
  assert.match(x.last_event, /En cours de livraison/);
  assert.equal(T.db.val("SELECT COUNT(*) FROM shipment_events WHERE shipment_id=? AND source='transporteur' AND carrier_id=?", s.id, carrier.id), 2);
  r = await send({ tracking: trk, status: 'DELIVERED', ts: '2026-12-03T11:05:00', receiver: 'Mme Durand' });
  assert.equal(r.data.accepted, 1);
  x = T.db.get('shipments', s.id);
  assert.equal(x.status, 'livree');
  assert.equal(x.receiver, 'Mme Durand');
  const notes = T.db.all('SELECT * FROM tracking_notifications WHERE shipment_id=? ORDER BY id', s.id);
  assert.deepEqual(notes.map(n => n.event), ['Prise en charge', 'En cours de livraison', 'Livrée']);
  assert.match(T.db.one('SELECT * FROM outbox ORDER BY id DESC LIMIT 1').body, new RegExp(`/suivi\\?code=${x.public_code}`));
  r = await send({ tracking: trk, status: 'DELIVERED', ts: '2026-12-03T11:06:00' });
  assert.match(r.data.rejected[0].error, /clôturée/);
  assert.equal(T.db.val('SELECT COUNT(*) FROM tracking_notifications WHERE shipment_id=?', s.id), 3);
  // Client sans notification
  const mutedClient = T.db.one('SELECT * FROM clients WHERE tracking_notify=0 LIMIT 1');
  const s3 = await l.post('/api/m/shipments', { client_id: mutedClient.id, consignee: 'X', address: '1 rue X, 69001 Lyon', price: 10 });
  await l.act('shipments', s3.id, 'charter', { carrier_id: carrier.id, cost: 5 });
  await l.act('shipments', s3.id, 'in_transit');
  assert.equal(T.db.val('SELECT COUNT(*) FROM tracking_notifications WHERE shipment_id=?', s3.id), 0);
  // Révocation
  await l.act('carriers', carrier.id, 'revoke_token');
  assert.equal((await send({ tracking: trk, status: 'IN_TRANSIT' })).status, 401);
});

test('page publique : acheminement seulement, code invalide, limitation des recherches', async () => {
  const s = T.db.one("SELECT * FROM shipments WHERE status='livree' AND price IS NOT NULL AND public_code IS NOT NULL ORDER BY id DESC LIMIT 1");
  const r = await T.raw('GET', `/api/public/tracking/${s.public_code.toLowerCase()}`, { headers: { 'X-Forwarded-For': '10.0.0.1' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.status, 'livree');
  assert.ok(r.data.steps.every(x => x.done));
  const json = JSON.stringify(r.data);
  for (const secret of [s.consignee, s.address, String(s.price), s.ref]) assert.ok(!json.includes(secret), `donnée exposée : ${secret}`);
  assert.equal((await T.raw('GET', '/api/public/tracking/123', { headers: { 'X-Forwarded-For': '10.0.0.1' } })).status, 400);
  assert.equal((await T.raw('GET', '/api/public/tracking/TLZZZZZZZZ', { headers: { 'X-Forwarded-For': '10.0.0.1' } })).status, 404);
  let last;
  for (let i = 0; i < 31; i++) last = await T.raw('GET', '/api/public/tracking/TLZZZZZZZZ', { headers: { 'X-Forwarded-For': '10.0.0.2' } });
  assert.equal(last.status, 429);
  const page = await T.raw('GET', '/suivi');
  assert.equal(page.status, 200);
});

test('flotte : planification et départ de tournée reportés dans le suivi', async () => {
  const l = await T.as('logisticien');
  const c = T.db.one('SELECT * FROM clients ORDER BY id LIMIT 1');
  const s = await l.post('/api/m/shipments', { client_id: c.id, consignee: 'Flotte test', address: '9 rue de la Flotte, 69002 Lyon', weight_kg: 200, price: 70 });
  await l.act('shipments', s.id, 'assign_fleet');
  const odt = T.db.get('shipments', s.id).transport_order_id;
  const L = require('../server/modules/logistics');
  L.onTransportStatus(odt, 'en_route');
  const x = T.db.get('shipments', s.id);
  assert.equal(x.status, 'en_transit');
  assert.ok(T.db.one("SELECT * FROM shipment_events WHERE shipment_id=? AND source='flotte' AND status='En cours de livraison'", s.id));
});

test('tour de contrôle et tableau de bord douane ; droits des profils', async () => {
  const l = await T.as('logisticien');
  const b = await l.get('/api/s/tracking_board');
  assert.ok(b.kpis.open > 0);
  assert.ok(b.kpis.silent >= 1);
  assert.ok(b.rows.some(r => r.country === 'NO' && r.customs === 'mainlevee'));
  const late = await l.get('/api/s/tracking_board?filter=late');
  assert.ok(late.rows.every(r => r.late));
  const d = await T.as('declarant');
  const cd = await d.get('/api/s/customs_dashboard');
  assert.ok(cd.blocked.length >= 1);
  assert.ok(cd.byStatus.apuree > 0);
  assert.equal((await d.raw('POST', '/api/m/shipments', { client_id: 1, consignee: 'x', address: 'y' })).status, 403);
  const rh = await T.as('rh');
  assert.equal((await rh.raw('GET', '/api/s/tracking_board')).status, 403);
  assert.equal((await rh.raw('GET', '/api/m/customs_declarations')).status, 403);
  const ex = await T.as('exploitation');
  assert.equal((await ex.raw('POST', '/api/m/customs_declarations', { type: 'export', client_id: 1 })).status, 403);
  const alerts = await l.get('/api/alerts');
  assert.ok(alerts.some(a => a.app === 'douane') && alerts.some(a => a.app === 'tracking'));
});
