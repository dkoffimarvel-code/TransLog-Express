'use strict';
// R-MOB / R-ADM : application conducteur (synchronisation idempotente), exports, import, sauvegardes, champs personnalisés.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
let T;
before(async () => { T = await start(); });
after(async () => { await T.stop(); });

test('mobile : livraison signée, échec, synchronisation rejouée sans doublon', async () => {
  const c = await T.as('conducteur');
  const me = await c.get('/api/mobile/me');
  const tour = me.tours.find(t => t.date === new Date().toISOString().slice(0, 10)) || me.tours[0];
  const [s1, s2] = tour.stops;
  const ops = [
    { id: 'op-1', type: 'deliver', payload: { stop_id: s1.id, receiver: 'M. Dupont', signature: 'data:image/png;base64,iVBORw0KGgo=' } },
    { id: 'op-2', type: 'fail', payload: { stop_id: s2.id, reason: 'Destinataire absent' } },
  ];
  const r = await c.post('/api/mobile/sync', { actions: ops });
  assert.ok(r.results.every(x => x.ok));
  assert.equal(r.results[0].message, 'Livraison enregistrée');
  const again = await c.post('/api/mobile/sync', { actions: ops });
  assert.ok(again.results.every(x => x.duplicate));
  const st1 = T.db.get('tour_stops', s1.id);
  assert.equal(st1.status, 'livre');
  assert.equal(st1.receiver, 'M. Dupont');
  assert.match(st1.proof_code, /^\d{6}$/);
  assert.equal(T.db.get('tour_stops', s2.id).status, 'echec');
  assert.ok(T.db.one("SELECT * FROM driver_messages WHERE direction='from_driver' AND body LIKE 'Échec de livraison%'"));
});

test('mobile : plein, note de frais et incident', async () => {
  const c = await T.as('conducteur');
  const me = await c.get('/api/mobile/me');
  const r = await c.post('/api/mobile/sync', { actions: [
    { id: 'f1', type: 'fuel', payload: { liters: 80, amount: 140, odometer: (me.vehicle.odometer || 0) + 600, station: 'Total Gerland' } },
    { id: 'e1', type: 'expense', payload: { category: 'restauration', amount: 15, description: 'Repas' } },
    { id: 'i1', type: 'incident', payload: { type: 'risque', severity: 'faible', location: 'Lyon', description: 'Quai glissant' } },
  ] });
  assert.ok(r.results.every(x => x.ok), JSON.stringify(r.results));
  assert.match(r.results[2].message, /Incident INC-/);
});

test('exports Excel, CSV et PDF d\'une liste groupable', async () => {
  const ex = await T.as('exploitation');
  const g = await ex.get('/api/m/vehicles?group=cost_center_id&limit=1');
  assert.ok(g.groups.length >= 5 && g.groups.every(x => x.count > 0));
  const csv = await ex.raw('GET', '/api/m/vehicles?format=csv');
  assert.match(csv.data.toString('utf8'), /^﻿Immatriculation;/);
  const xlsx = await ex.raw('GET', '/api/m/vehicles?format=xlsx');
  assert.equal(xlsx.data.slice(0, 2).toString(), 'PK');
  const pdf = await ex.raw('GET', '/api/m/vehicles?format=pdf');
  assert.equal(pdf.data.slice(0, 5).toString(), '%PDF-');
});

test('import CSV de véhicules : création et mise à jour', async () => {
  const adm = await T.as('admin');
  const site = T.db.one("SELECT name FROM sites WHERE type='depot' LIMIT 1");
  const csv = `Immatriculation;Marque;Modèle;Site\nIM-001-AA;Iveco;Daily;${site.name}\nIM-002-AA;Iveco;Eurocargo;${site.name}\n`;
  const r = await adm.post('/api/s/import/run', { model: 'vehicles', csv });
  assert.equal(r.created, 2, JSON.stringify(r));
  const r2 = await adm.post('/api/s/import/run', { model: 'vehicles', csv: `Immatriculation;Modèle\nIM-001-AA;Daily 35S\n` });
  assert.equal(r2.updated, 1);
  assert.equal(T.db.one("SELECT model FROM vehicles WHERE plate='IM-001-AA'").model, 'Daily 35S');
});

test('champ personnalisé ajouté aux véhicules', async () => {
  const adm = await T.as('admin');
  await adm.post('/api/m/custom_fields', { model: 'vehicles', name: 'Badge carburant', label: 'Badge carburant', type: 'text', in_list: 1 });
  const meta = await adm.get('/api/meta/vehicles');
  const f = meta.fields.find(x => x.custom);
  assert.ok(f);
  const v = T.db.one('SELECT id FROM vehicles LIMIT 1');
  const up = await adm.put(`/api/m/vehicles/${v.id}`, { [f.name]: 'BADGE-42' });
  assert.equal(up[f.name], 'BADGE-42');
});

test('sauvegarde à chaud téléchargeable', async () => {
  const adm = await T.as('admin');
  const r = await adm.post('/api/s/backups/now');
  assert.match(r.message, /Sauvegarde/);
  const list = await adm.get('/api/s/backups');
  assert.ok(list.backups.length >= 1);
  const dl = await adm.raw('GET', '/api/backups/' + list.backups[0].name);
  assert.equal(dl.data.slice(0, 15).toString(), 'SQLite format 3');
});
