'use strict';
// API de l'application mobile conducteur (§5.9) : missions, preuves de livraison, échecs, pleins, frais, incidents,
// messagerie, profil ; synchronisation des actions saisies hors connexion.
const express = require('express');
const crypto = require('crypto');
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const S = require('../schema');
const F = require('./fleet');
const { UserError } = C;

const router = express.Router();
const wrap = fn => (req, res) => { try { res.json(fn(req, res)); } catch (e) { res.status(e.status || (e.user ? 400 : 500)).json({ error: e.message }); if (!e.user) console.error(e); } };

function driverOf(ctx) {
  const u = ctx.user;
  let d = u.driver_id ? db.get('drivers', u.driver_id) : null;
  if (!d && u.employee_id) d = db.one('SELECT * FROM drivers WHERE employee_id=?', u.employee_id);
  if (!d) throw new UserError('Aucune fiche conducteur n\'est liée à ce compte.', 403);
  return d;
}
function weekStart(d = C.today()) { const x = new Date(d + 'T12:00:00'); const wd = (x.getDay() + 6) % 7; return C.addDays(d, -wd); }
function tourView(t) {
  return { ...t, vehicle: E.nameOf('vehicles', t.vehicle_id), client: E.nameOf('clients', t.client_id), stops: db.all('SELECT id, seq, name, address, lat, lng, weight_kg, window_start, window_end, eta, status, delivered_at, receiver, fail_reason, proof_code FROM tour_stops WHERE tour_id=? ORDER BY seq', t.id) };
}
function driverCanSee(ctx, a) {
  const d = driverOf(ctx);
  if (a.model === 'tour_stops') { const s = db.get('tour_stops', a.record_id); return s && db.get('tours', s.tour_id).driver_id === d.id; }
  if (['fuel_logs', 'incidents'].includes(a.model)) { const r = db.get(a.model, a.record_id); return r && r.driver_id === d.id; }
  if (a.model === 'expenses') { const r = db.get('expenses', a.record_id); return r && r.employee_id === d.employee_id; }
  if (a.model === 'documents') { const r = db.get('documents', a.record_id); return r && ((r.model === 'drivers' && r.record_id === d.id) || (r.model === 'vehicles' && r.record_id === d.vehicle_id)); }
  return false;
}

router.use((req, res, next) => { if (!['conducteur', 'admin', 'exploitation'].includes(req.ctx.user.role) && !req.ctx.user.driver_id) return res.status(403).json({ error: 'Application réservée aux conducteurs.' }); next(); });

router.get('/me', wrap(req => {
  const d = driverOf(req.ctx);
  const t = C.today(), y = C.addDays(t, -1);
  const tours = db.all("SELECT * FROM tours WHERE driver_id=? AND date IN (?, ?) AND status<>'annulee' ORDER BY date DESC, id", d.id, t, y).map(tourView);
  const ws = weekStart();
  const logs = db.val('SELECT COALESCE(SUM(driving_min),0) FROM driving_logs WHERE driver_id=? AND date>=?', d.id, ws);
  const est = db.val("SELECT COALESCE(SUM(driving_min),0) FROM tours WHERE driver_id=? AND date>=? AND status IN ('terminee','en_cours') AND NOT EXISTS (SELECT 1 FROM driving_logs l WHERE l.driver_id=tours.driver_id AND l.date=tours.date)", d.id, ws);
  const veh = d.vehicle_id ? db.get('vehicles', d.vehicle_id) : null;
  return { driver: { id: d.id, name: d.name, phone: d.phone }, vehicle: veh && { id: veh.id, plate: veh.plate, brand: veh.brand, model: veh.model, odometer: veh.odometer, tank_capacity: veh.tank_capacity }, tours, driving_week_min: logs + est, unread: db.val("SELECT COUNT(*) FROM driver_messages WHERE driver_id=? AND direction='to_driver' AND COALESCE(read,0)=0", d.id), fail_reasons: ['Destinataire absent', 'Adresse introuvable', 'Accès impossible', 'Refus de livraison', 'Marchandise endommagée', 'Hors créneau', 'Autre'] };
}));
router.get('/messages', wrap(req => {
  const d = driverOf(req.ctx);
  const rows = db.all('SELECT id, direction, body, ts, read, author FROM driver_messages WHERE driver_id=? ORDER BY id', d.id);
  db.run("UPDATE driver_messages SET read=1 WHERE driver_id=? AND direction='to_driver'", d.id);
  return rows;
}));
router.get('/profile', wrap(req => {
  const d = driverOf(req.ctx);
  const docs = db.all("SELECT id, model, kind, number, expiry_date, state, record_name FROM documents WHERE (model='drivers' AND record_id=?) OR (model='vehicles' AND record_id=?) OR (model='employees' AND record_id=?) ORDER BY expiry_date", d.id, d.vehicle_id || -1, d.employee_id || -1);
  for (const x of docs) { x.state = F.docState(x.expiry_date); x.label = E.groupLabel(S.documents.fieldMap.kind, x.kind); }
  return { driver: { name: d.name, license_categories: d.license_categories, score_safety: d.score_safety, score_eco: d.score_eco, score_punctuality: d.score_punctuality }, documents: docs };
}));

function ensureOpsTable() { db.exec('CREATE TABLE IF NOT EXISTS mobile_ops (client_id TEXT PRIMARY KEY, user_id INTEGER, ts TEXT, result TEXT)'); }
function ownStop(d, stopId) {
  const s = db.get('tour_stops', Number(stopId)); if (!s) throw new UserError('Point introuvable');
  const t = db.get('tours', s.tour_id); if (t.driver_id !== d.id) throw new UserError('Ce point n\'appartient pas à vos tournées', 403);
  return { s, t };
}
function ownTour(d, id) { const t = db.get('tours', Number(id)); if (!t || t.driver_id !== d.id) throw new UserError('Tournée introuvable', 403); return t; }

function apply(ctx, op) {
  const d = driverOf(ctx);
  const sys = E.sys(ctx);
  const p = op.payload || {};
  const at = p.ts || C.nowIso();
  switch (op.type) {
    case 'start_tour': { const t = ownTour(d, p.tour_id); if (t.status === 'planifiee') { F.startTour(t, ctx); C.activity('tours', t.id, 'Tournée démarrée depuis le mobile', ctx); } return { message: 'Tournée démarrée' }; }
    case 'deliver': {
      const { s, t } = ownStop(d, p.stop_id);
      if (t.status === 'planifiee') F.startTour(t, ctx);
      const code = String(crypto.randomInt(100000, 999999));
      db.update('tour_stops', s.id, { status: 'livre', delivered_at: at, receiver: p.receiver || null, signature: p.signature || null, proof_code: code, fail_reason: null });
      if (p.photo) C.addAttachment('tour_stops', s.id, { name: `livraison-${s.id}.jpg`, data: p.photo }, ctx);
      if (s.transport_order_id) { db.update('transport_orders', s.transport_order_id, { status: 'livre' }); require('./logistics').onTransportStatus(s.transport_order_id, 'livre'); }
      C.activity('tours', t.id, `Point ${s.seq} « ${s.name} » livré à ${at.slice(11, 16)} — réceptionnaire : ${p.receiver || '—'}${p.signature ? ' (signature)' : ''}`, ctx);
      return { message: 'Livraison enregistrée', code };
    }
    case 'fail': {
      const { s, t } = ownStop(d, p.stop_id);
      if (t.status === 'planifiee') F.startTour(t, ctx);
      db.update('tour_stops', s.id, { status: 'echec', delivered_at: at, fail_reason: p.reason || 'Autre' });
      if (s.transport_order_id) { db.update('transport_orders', s.transport_order_id, { status: 'echec' }); require('./logistics').onTransportStatus(s.transport_order_id, 'echec'); }
      C.activity('tours', t.id, `Échec de livraison au point ${s.seq} « ${s.name} » : ${p.reason || 'Autre'}`, ctx);
      E.create(sys, 'driver_messages', { driver_id: d.id, direction: 'from_driver', body: `Échec de livraison — ${s.name} (${t.ref}) : ${p.reason || 'Autre'}` }, { silent: true });
      return { message: 'Échec enregistré : l\'exploitation est prévenue' };
    }
    case 'finish_tour': { const t = ownTour(d, p.tour_id); if (t.status === 'en_cours') F.finishTour(t, ctx, p.km); C.activity('tours', t.id, `Tournée terminée depuis le mobile${p.km ? ` (${p.km} km)` : ''}`, ctx); return { message: 'Tournée terminée' }; }
    case 'fuel': {
      const vid = p.vehicle_id || d.vehicle_id || (db.one("SELECT vehicle_id FROM tours WHERE driver_id=? AND date=? ORDER BY id DESC", d.id, C.today()) || {}).vehicle_id;
      if (!vid) throw new UserError('Aucun véhicule associé');
      const id = E.create(sys, 'fuel_logs', { vehicle_id: vid, driver_id: d.id, date: at.slice(0, 10), liters: p.liters, amount: p.amount, odometer: p.odometer, station: p.station });
      if (p.photo) C.addAttachment('fuel_logs', id, { name: `ticket-${id}.jpg`, data: p.photo }, ctx);
      const f = db.get('fuel_logs', id);
      return { message: `Plein enregistré${f.anomaly ? ' — anomalie : ' + f.anomaly : ''}`, id };
    }
    case 'expense': {
      if (!d.employee_id) throw new UserError('Aucun dossier salarié lié');
      const id = E.create(sys, 'expenses', { employee_id: d.employee_id, date: p.date || at.slice(0, 10), category: p.category, amount: p.amount, description: p.description, reimbursement: p.reimbursement || 'paie' });
      if (p.photo) C.addAttachment('expenses', id, { name: `justificatif-${id}.jpg`, data: p.photo }, ctx);
      db.update('expenses', id, { status: 'soumise' });
      C.activity('expenses', id, 'Note soumise depuis l\'application mobile', ctx);
      return { message: `Note de frais soumise — ${db.get('expenses', id).scale_check}`, id };
    }
    case 'incident': {
      if (!p.description) throw new UserError('La description est obligatoire.');
      const t = db.one("SELECT * FROM tours WHERE driver_id=? AND date=? ORDER BY status='en_cours' DESC, id DESC LIMIT 1", d.id, C.today());
      const id = E.create(sys, 'incidents', { date: at.slice(0, 10), vehicle_id: (t && t.vehicle_id) || d.vehicle_id, driver_id: d.id, type: p.type || 'risque', severity: p.severity || 'moyenne', location: p.location, description: p.description });
      if (p.photo) C.addAttachment('incidents', id, { name: `incident-${id}.jpg`, data: p.photo }, ctx);
      return { message: `Incident ${db.get('incidents', id).ref} déclaré`, id };
    }
    case 'message': { E.create(sys, 'driver_messages', { driver_id: d.id, direction: 'from_driver', body: p.body }); return { message: 'Message envoyé' }; }
    case 'position': { const v = d.vehicle_id ? db.get('vehicles', d.vehicle_id) : null; if (v) F.ingest([{ vehicle_id: v.id, lat: p.lat, lng: p.lng, speed: p.speed || 0, ts: at }], ctx); return { message: 'ok' }; }
    default: throw new UserError('Action inconnue : ' + op.type);
  }
}
router.post('/sync', wrap(req => {
  ensureOpsTable();
  const ops = Array.isArray(req.body.actions) ? req.body.actions : [req.body];
  const results = [];
  for (const op of ops) {
    if (op.id) { const done = db.one('SELECT result FROM mobile_ops WHERE client_id=?', String(op.id)); if (done) { results.push({ id: op.id, ok: true, duplicate: true, ...JSON.parse(done.result) }); continue; } }
    try {
      const r = db.tx(() => apply(req.ctx, op));
      if (op.id) db.run('INSERT INTO mobile_ops (client_id, user_id, ts, result) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', String(op.id), req.ctx.user.id, C.nowIso(), JSON.stringify(r));
      results.push({ id: op.id, ok: true, ...r });
    } catch (e) { results.push({ id: op.id, ok: false, error: e.message }); }
  }
  return { results };
}));

module.exports = { router, driverCanSee, apply };
