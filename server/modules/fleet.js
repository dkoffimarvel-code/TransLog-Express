'use strict';
// Parc automobile (§5) : véhicules, conducteurs, maintenance, tournées, planification, carburant, documents, télématique.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const L = require('../services/ledger');
const G = require('../lib/geo');
const { UserError, r2 } = C;

// ───────── Utilitaires ─────────
function ccOfSite(siteId) { const s = siteId && db.get('sites', siteId); return s ? s.cost_center_id : null; }
function licenseOk(driver, vehicle) {
  const cats = String(driver.license_categories || '').toUpperCase().split(/[,; ]+/).filter(Boolean);
  const req = (vehicle.license_required || 'B').toUpperCase();
  const covers = { CE: ['CE', 'C', 'C1', 'B'], C: ['C', 'C1', 'B'], C1: ['C1', 'B'], B: ['B'] };
  return cats.some(c => (covers[c] || [c]).includes(req));
}
function driverOnLeave(driverId, date) {
  const d = db.get('drivers', driverId);
  if (!d || !d.employee_id) return false;
  return !!db.one("SELECT id FROM leaves WHERE employee_id=? AND status='validee' AND date_start<=? AND date_end>=?", d.employee_id, date, date);
}
function workshopWarehouse() { return db.one('SELECT * FROM warehouses WHERE is_workshop=1 ORDER BY id LIMIT 1'); }
function depotOf(site) { return site ? { lat: site.lat, lng: site.lng } : { lat: C.settings().map_lat, lng: C.settings().map_lng }; }
function docState(expiry) {
  if (!expiry) return 'valide';
  const t = C.today();
  if (expiry < t) return 'expire';
  if (expiry <= C.addDays(t, Number(C.settings().doc_reminder_days) || 30)) return 'a_renouveler';
  return 'valide';
}
function refreshStates() {
  const t = C.today(), lim = C.addDays(t, Number(C.settings().doc_reminder_days) || 30);
  db.run("UPDATE documents SET state = CASE WHEN expiry_date IS NULL THEN 'valide' WHEN expiry_date < ? THEN 'expire' WHEN expiry_date <= ? THEN 'a_renouveler' ELSE 'valide' END", t, lim);
  for (const p of db.all('SELECT id FROM maintenance_plans')) computePlan(p.id);
  const l30 = C.addDays(t, 30);
  db.run("UPDATE equipment SET control_state = CASE WHEN next_control IS NULL THEN 'ok' WHEN next_control < ? THEN 'depasse' WHEN next_control <= ? THEN 'sous_30' ELSE 'ok' END", t, l30);
}
function computePlan(id) {
  const p = db.get('maintenance_plans', id); if (!p) return;
  const v = db.get('vehicles', p.vehicle_id) || { odometer: 0 };
  const next_km = p.interval_km ? (p.last_km || 0) + p.interval_km : null;
  const next_date = p.interval_days && p.last_date ? C.addDays(p.last_date, p.interval_days) : null;
  let state = 'ok';
  const t = C.today();
  if ((next_km && v.odometer >= next_km) || (next_date && next_date < t)) state = 'depassee';
  else if ((next_km && v.odometer >= next_km - (p.alert_km || 1500)) || (next_date && next_date <= C.addDays(t, p.alert_days || 15))) state = 'proche';
  db.update('maintenance_plans', id, { next_km, next_date, state });
}

// ───────── Véhicules ─────────
E.register('vehicles', {
  beforeSave(rec, old) {
    if (!rec.cost_center_id || (old && old.site_id !== rec.site_id && old.cost_center_id === ccOfSite(old.site_id))) rec.cost_center_id = ccOfSite(rec.site_id);
  },
  afterSave(rec, old, ctx) {
    if (!old && rec.acquisition_value && !rec.asset_id) {
      const assetId = E.create(E.sys(ctx), 'assets', { name: `Véhicule ${rec.plate}`, category: 'vehicules', value: rec.acquisition_value, acquisition_date: rec.acquisition_date || C.today(), years: 5, method: 'lineaire', cost_center_id: rec.cost_center_id }, { silent: true });
      db.update('assets', assetId, { vehicle_id: rec.id });
      db.update('vehicles', rec.id, { asset_id: assetId });
      C.activity('vehicles', rec.id, `Fiche d'immobilisation créée : Véhicule ${rec.plate}`, ctx);
    }
    if (old && rec.status === 'inactif' && old.status !== 'inactif') C.activity('vehicles', rec.id, 'Véhicule sorti de la flotte', ctx);
  },
});

// ───────── Conducteurs ↔ dossier RH ─────────
E.register('drivers', {
  beforeSave(rec) { if (!rec.cost_center_id) rec.cost_center_id = ccOfSite(rec.site_id); },
  afterSave(rec, old, ctx) {
    const sys = E.sys(ctx);
    if (!old) {
      const parts = String(rec.name).trim().split(/\s+/);
      const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
      const last = parts.length > 1 ? parts[parts.length - 1] : parts[0];
      let empId = rec.employee_id;
      if (!empId) {
        empId = E.create(sys, 'employees', { first_name: first, last_name: last, job: 'Conducteur', department: 'Exploitation', site_id: rec.site_id, cost_center_id: rec.cost_center_id, phone: rec.phone, email: rec.email, hire_date: C.today(), contract_type: 'CDI', salary_base: 2150 }, { silent: true });
        db.update('employees', empId, { driver_id: rec.id });
        db.update('drivers', rec.id, { employee_id: empId });
        C.activity('drivers', rec.id, 'Dossier RH créé et lié', ctx);
      }
      const expiry = rec.license_expiry || C.addDays(C.today(), 365 * 10);
      E.create(sys, 'documents', { model: 'drivers', record_id: rec.id, kind: 'permis', number: rec.license_number, issue_date: C.today(), expiry_date: expiry }, { silent: true });
      E.create(sys, 'documents', { model: 'employees', record_id: empId, kind: 'permis', number: rec.license_number, issue_date: C.today(), expiry_date: expiry }, { silent: true });
    } else if (rec.employee_id && (rec.name !== old.name || rec.phone !== old.phone || rec.site_id !== old.site_id || rec.email !== old.email)) {
      const parts = String(rec.name).trim().split(/\s+/);
      const upd = { phone: rec.phone, email: rec.email, site_id: rec.site_id, cost_center_id: rec.cost_center_id };
      if (rec.name !== old.name) { upd.first_name = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0]; upd.last_name = parts[parts.length - 1]; }
      E.update(sys, 'employees', rec.employee_id, upd, { silent: true });
      C.activity('employees', rec.employee_id, 'Mise à jour reportée depuis la fiche conducteur', ctx);
    }
  },
});

// ───────── Documents ─────────
E.register('documents', {
  beforeSave(rec) {
    rec.state = docState(rec.expiry_date);
    if (rec.model && rec.record_id) rec.record_name = E.nameOf(rec.model, rec.record_id);
  },
  afterSave(rec, old, ctx) { if (!old && rec.state !== 'valide') C.activity(rec.model, rec.record_id, `Document ${E.groupLabel(require('../schema').documents.fieldMap.kind, rec.kind)} : ${rec.state === 'expire' ? 'expiré' : 'à renouveler'} (${rec.expiry_date})`, ctx); },
});

// ───────── Plans d'entretien ─────────
E.register('maintenance_plans', {
  beforeSave(rec) { if (!rec.last_date) rec.last_date = C.today(); },
  afterSave(rec) { computePlan(rec.id); },
});

// ───────── Ordres de travail ─────────
function woWarehouse(wo) {
  const ws = workshopWarehouse();
  if (wo.provider !== 'externe' || !wo.vehicle_id) return ws;
  const v = db.get('vehicles', wo.vehicle_id);
  const depot = v && db.one('SELECT * FROM warehouses WHERE site_id=? AND COALESCE(is_workshop,0)=0', v.site_id);
  if (!depot) return ws;
  const lines = db.all('SELECT * FROM work_order_lines WHERE work_order_id=? AND item_id IS NOT NULL', wo.id);
  return lines.every(l => L.available(l.item_id, depot.id) >= l.qty) ? depot : ws;
}
function recomputeWo(id) {
  const wo = db.get('work_orders', id); if (!wo) return;
  if (wo.status !== 'terminee') {
    for (const l of db.all('SELECT * FROM work_order_lines WHERE work_order_id=?', id)) {
      const it = l.item_id && db.get('items', l.item_id);
      const uc = it ? (it.avg_cost || it.price || 0) : (l.unit_cost || 0);
      db.update('work_order_lines', l.id, { unit_cost: uc, amount: r2(uc * (l.qty || 0)) });
    }
  }
  const parts = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM work_order_lines WHERE work_order_id=?', id));
  db.update('work_orders', id, { parts_cost: parts, total_cost: r2(parts + (wo.labor_hours || 0) * (wo.labor_rate || 0) + (wo.external_cost || 0)) });
}
E.register('work_order_lines', {
  beforeSave(rec) { if (!rec.description && rec.item_id) { const it = db.get('items', rec.item_id); rec.description = it ? it.name : ''; } },
  afterSave(rec) { recomputeWo(rec.work_order_id); },
});
E.register('work_orders', {
  locked: rec => rec.status === 'terminee',
  beforeSave(rec) {
    if (!rec.vehicle_id && !rec.equipment_id) throw new UserError('Indiquer un véhicule ou un engin.');
    if (!rec.cost_center_id) {
      const v = rec.vehicle_id ? db.get('vehicles', rec.vehicle_id) : db.get('equipment', rec.equipment_id);
      rec.cost_center_id = v ? v.cost_center_id : null;
    }
    if (!rec.date_planned) rec.date_planned = C.today();
    if (rec.kind === 'vgp' && !rec.operation) rec.operation = 'Contrôle réglementaire (VGP)';
  },
  afterSave(rec) { recomputeWo(rec.id); },
  actions: {
    check_parts: {
      label: 'Vérifier / commander les pièces', when: r => ['planifiee', 'en_cours'].includes(r.status),
      run(wo, ctx) {
        const wh = woWarehouse(wo);
        if (!wh) throw new UserError('Aucun magasin d\'atelier paramétré.');
        db.update('work_orders', wo.id, { warehouse_id: wh.id });
        const lines = db.all('SELECT * FROM work_order_lines WHERE work_order_id=?', wo.id);
        const noItem = lines.filter(l => !l.item_id);
        const missing = [];
        for (const l of lines.filter(x => x.item_id)) { const av = L.available(l.item_id, wh.id); if (av < l.qty) missing.push({ item_id: l.item_id, qty: r2(l.qty - av) }); }
        const warn = noItem.length ? ` ${noItem.length} ligne(s) sans article ne sont pas contrôlées.` : '';
        if (!missing.length) return { message: `Magasin contrôlé : ${wh.name}. Toutes les pièces sont disponibles.${warn}` };
        if (wo.purchase_request_id) {
          const pr = db.get('purchase_requests', wo.purchase_request_id);
          if (pr && !['refusee'].includes(pr.status)) return { message: `Magasin contrôlé : ${wh.name}. Demande d'achat ${pr.ref} déjà en cours.${warn}`, open: `#/m/purchase_requests/${pr.id}` };
        }
        const sys = E.sys(ctx);
        const prId = E.create(sys, 'purchase_requests', { requester: `Atelier — ${wo.ref}`, cost_center_id: wo.cost_center_id, warehouse_id: wh.id, urgent: 1, date: C.today(), notes: `Pièces manquantes pour l'intervention ${wo.ref}` });
        for (const m of missing) { const it = db.get('items', m.item_id); E.create(sys, 'purchase_request_lines', { request_id: prId, item_id: m.item_id, qty: m.qty, price: it.price, supplier_id: it.supplier_id }, { silent: true }); }
        db.update('purchase_requests', prId, { work_order_id: wo.id, status: 'soumise', total: r2(db.val('SELECT SUM(qty*price) FROM purchase_request_lines WHERE request_id=?', prId)) });
        db.update('work_orders', wo.id, { purchase_request_id: prId });
        const pr = db.get('purchase_requests', prId);
        C.activity('purchase_requests', prId, `Demande urgente créée depuis l'intervention ${wo.ref}`, ctx);
        return { message: `Magasin contrôlé : ${wh.name}. Pièces manquantes : demande d'achat urgente ${pr.ref} créée.${warn}`, open: `#/m/purchase_requests/${prId}` };
      },
    },
    start: {
      label: 'Démarrer', primary: 1, when: r => r.status === 'planifiee',
      run(wo, ctx) {
        db.update('work_orders', wo.id, { status: 'en_cours', date_start: C.nowIso() });
        if (wo.vehicle_id) { db.update('vehicles', wo.vehicle_id, { status: 'en_maintenance' }); C.activity('vehicles', wo.vehicle_id, `En maintenance (${wo.ref})`, ctx); }
        if (wo.equipment_id) db.update('equipment', wo.equipment_id, { status: 'panne' });
        return { message: 'Intervention démarrée' };
      },
    },
    close: {
      label: 'Clôturer (sortie des pièces)', primary: 1, when: r => ['planifiee', 'en_cours'].includes(r.status),
      run(wo, ctx) { return closeWorkOrder(wo, ctx); },
    },
    cancel: { label: 'Annuler', danger: 1, when: r => ['planifiee', 'en_cours'].includes(r.status), run(wo) { db.update('work_orders', wo.id, { status: 'annulee' }); if (wo.vehicle_id) db.update('vehicles', wo.vehicle_id, { status: 'disponible' }); return { message: 'Intervention annulée' }; } },
  },
});

function closeWorkOrder(wo, ctx) {
  const sys = E.sys(ctx);
  const wh = wo.warehouse_id ? db.get('warehouses', wo.warehouse_id) : woWarehouse(wo);
  const lines = db.all('SELECT * FROM work_order_lines WHERE work_order_id=? AND item_id IS NOT NULL', wo.id);
  let partsCost = 0;
  if (lines.length) {
    const outId = E.create(sys, 'stock_outputs', { type: 'consommation', date: C.today(), warehouse_id: wh.id, cost_center_id: wo.cost_center_id, vehicle_id: wo.vehicle_id }, { silent: true });
    db.update('stock_outputs', outId, { work_order_id: wo.id });
    const out = db.get('stock_outputs', outId);
    for (const l of lines) {
      const r = L.stockOut(l.item_id, wh.id, l.qty, { ref: out.ref, cc: wo.cost_center_id, origin: { model: 'work_orders', id: wo.id } });
      db.insert('stock_output_lines', { output_id: outId, item_id: l.item_id, qty: l.qty, unit_cost: r.unit_cost, value: r.value, created_at: C.nowIso() });
      db.update('work_order_lines', l.id, { unit_cost: r.unit_cost, amount: r.value });
      partsCost += r.value;
    }
    db.update('stock_outputs', outId, { status: 'validee', total: r2(partsCost) });
    C.activity('stock_outputs', outId, `Bon de sortie validé (consommation ${wo.ref})`, ctx);
  }
  partsCost = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM work_order_lines WHERE work_order_id=?', wo.id));
  const total = r2(partsCost + (wo.labor_hours || 0) * (wo.labor_rate || 0) + (wo.external_cost || 0));
  db.update('work_orders', wo.id, { status: 'terminee', date_end: C.nowIso(), date_start: wo.date_start || C.nowIso(), parts_cost: partsCost, total_cost: total, warehouse_id: wh && wh.id });
  const isEquip = !!wo.equipment_id;
  L.analytic({ date: C.today(), cc: wo.cost_center_id, category: isEquip ? 'maintenance_engins' : 'maintenance', module: isEquip ? 'engins' : 'maintenance', amount: total, label: `${wo.ref} ${wo.operation || ''}`.trim(), vehicle_id: wo.vehicle_id, equipment_id: wo.equipment_id, origin: { model: 'work_orders', id: wo.id } });
  if (wo.vehicle_id) {
    const v = db.get('vehicles', wo.vehicle_id);
    const other = db.one("SELECT id FROM work_orders WHERE vehicle_id=? AND status='en_cours' AND id<>?", wo.vehicle_id, wo.id);
    const upd = {};
    if (!other && v.status === 'en_maintenance') upd.status = 'disponible';
    if (wo.odometer && wo.odometer > (v.odometer || 0)) upd.odometer = wo.odometer;
    db.update('vehicles', v.id, upd);
    C.activity('vehicles', v.id, `Intervention ${wo.ref} clôturée — coût ${C.eur(total)}`, ctx);
    if (wo.plan_id) { db.update('maintenance_plans', wo.plan_id, { last_date: C.today(), last_km: wo.odometer || v.odometer || 0 }); computePlan(wo.plan_id); }
    if (wo.kind === 'ct') {
      const d = db.one("SELECT * FROM documents WHERE model='vehicles' AND record_id=? AND kind='ct' ORDER BY expiry_date DESC LIMIT 1", v.id);
      const exp = C.addDays(C.today(), 365);
      if (d) E.update(sys, 'documents', d.id, { expiry_date: exp, issue_date: C.today() }, { silent: true });
      else E.create(sys, 'documents', { model: 'vehicles', record_id: v.id, kind: 'ct', issue_date: C.today(), expiry_date: exp }, { silent: true });
    }
  }
  if (isEquip) {
    const eq = db.get('equipment', wo.equipment_id);
    const upd = { last_intervention: C.today(), status: 'service' };
    if (wo.kind === 'vgp') {
      upd.last_control = C.today();
      upd.next_control = C.addMonths(C.today(), eq.control_months || 6);
      E.create(sys, 'documents', { model: 'equipment', record_id: eq.id, kind: 'vgp', number: wo.ref, issue_date: C.today(), expiry_date: upd.next_control }, { silent: true });
    }
    db.update('equipment', eq.id, upd);
    refreshStates();
    C.activity('equipment', eq.id, `Intervention ${wo.ref} clôturée${wo.kind === 'vgp' ? ` — prochain contrôle le ${upd.next_control}` : ''}`, ctx);
  }
  return { message: `Intervention clôturée — pièces ${C.eur(partsCost)}, coût total ${C.eur(total)}` };
}

// ───────── Carburant ─────────
E.register('fuel_logs', {
  beforeSave(rec, old) {
    const v = db.get('vehicles', rec.vehicle_id);
    if (!v) throw new UserError('Véhicule introuvable');
    if (!rec.cost_center_id) rec.cost_center_id = v.cost_center_id;
    if (!rec.driver_id) rec.driver_id = v.driver_id;
    const anomalies = [];
    if (v.tank_capacity && rec.liters > v.tank_capacity) anomalies.push('Quantité > réservoir');
    const prev = db.one('SELECT * FROM fuel_logs WHERE vehicle_id=? AND id<>? AND (date<? OR (date=? AND id<?)) AND odometer IS NOT NULL ORDER BY date DESC, id DESC LIMIT 1', rec.vehicle_id, rec.id || 0, rec.date, rec.date, rec.id || 1e12);
    rec.consumption = null;
    if (prev && rec.odometer) {
      const dist = rec.odometer - prev.odometer;
      if (dist <= 0) anomalies.push('Kilométrage incohérent');
      else {
        if (dist < 60) anomalies.push('Pleins trop rapprochés');
        rec.consumption = r2((rec.liters / dist) * 100);
        const avg = db.val('SELECT AVG(f.consumption) FROM fuel_logs f JOIN vehicles v ON v.id=f.vehicle_id WHERE v.type=? AND f.consumption IS NOT NULL AND f.consumption < 80 AND f.vehicle_id<>?', v.type, v.id);
        if (avg && rec.consumption > avg * (1 + (Number(C.settings().overconsumption_pct) || 25) / 100) && dist >= 60) anomalies.push('Surconsommation');
      }
    } else if (rec.odometer && v.odometer && rec.odometer < v.odometer - 5000) anomalies.push('Kilométrage incohérent');
    const ppl = rec.liters ? rec.amount / rec.liters : 0;
    if (ppl && (ppl < 1 || ppl > 3)) anomalies.push('Prix au litre anormal');
    rec.anomaly = anomalies.join(', ') || null;
  },
  afterSave(rec, old, ctx) {
    if (!old) {
      L.analytic({ date: rec.date, cc: rec.cost_center_id, category: 'carburant', module: 'carburant', amount: r2(rec.amount / 1.2), label: `Plein ${rec.liters} L`, vehicle_id: rec.vehicle_id, driver_id: rec.driver_id, origin: { model: 'fuel_logs', id: rec.id } });
      const v = db.get('vehicles', rec.vehicle_id);
      if (rec.odometer && rec.odometer > (v.odometer || 0)) { db.update('vehicles', v.id, { odometer: rec.odometer }); for (const p of db.all('SELECT id FROM maintenance_plans WHERE vehicle_id=?', v.id)) computePlan(p.id); }
    }
    if (rec.anomaly && (!old || old.anomaly !== rec.anomaly)) C.activity('vehicles', rec.vehicle_id, `Anomalie carburant (${rec.date}, ${rec.liters} L) : ${rec.anomaly}`, ctx);
  },
});

// ───────── Incidents ─────────
E.register('incidents', {
  beforeSave(rec) {
    if (!rec.cost_center_id) { const v = rec.vehicle_id && db.get('vehicles', rec.vehicle_id); const d = rec.driver_id && db.get('drivers', rec.driver_id); rec.cost_center_id = (v && v.cost_center_id) || (d && d.cost_center_id) || null; }
  },
  afterSave(rec, old, ctx) {
    if (!old) {
      const msg = `Incident ${rec.ref} déclaré : ${rec.type}${rec.cost ? ' — coût ' + C.eur(rec.cost) : ''}`;
      if (rec.driver_id) C.activity('drivers', rec.driver_id, msg, ctx);
      if (rec.vehicle_id) C.activity('vehicles', rec.vehicle_id, msg, ctx);
    }
    const prevCost = old ? old.cost || 0 : 0;
    if ((rec.cost || 0) !== prevCost) L.analytic({ date: rec.date, cc: rec.cost_center_id, category: 'incidents', module: 'incidents', amount: r2((rec.cost || 0) - prevCost), label: `${rec.ref} ${rec.type}`, vehicle_id: rec.vehicle_id, driver_id: rec.driver_id, origin: { model: 'incidents', id: rec.id } });
  },
});

// ───────── Temps de conduite (règlement 561/2006) ─────────
E.register('driving_logs', {
  beforeSave(rec) {
    const inf = [];
    if (rec.driving_min > 600) inf.push('Conduite journalière > 10 h');
    else if (rec.driving_min > 540) {
      const ws = (() => { const d = new Date(rec.date + 'T12:00:00'); const wd = (d.getDay() + 6) % 7; return C.addDays(rec.date, -wd); })();
      const n = db.val('SELECT COUNT(*) FROM driving_logs WHERE driver_id=? AND date>=? AND date<? AND driving_min>540 AND id<>?', rec.driver_id, ws, rec.date, rec.id || 0);
      if (n >= 2) inf.push('Conduite > 9 h plus de deux fois dans la semaine');
    }
    if ((rec.max_continuous_min || 0) > 270 && (rec.break_min || 0) < 45) inf.push('Pause < 45 min après 4 h 30');
    if (rec.rest_min != null && rec.rest_min < 540) inf.push('Repos journalier < 9 h');
    else if (rec.rest_min != null && rec.rest_min < 660) inf.push('Repos journalier réduit (< 11 h)');
    if ((rec.amplitude_min || 0) > 780) inf.push('Amplitude > 13 h');
    rec.infractions = inf.join(', ') || null;
  },
});

// ───────── Messagerie ─────────
E.register('driver_messages', {
  beforeSave(rec, old, ctx) { if (!old) { rec.ts = C.nowIso(); rec.author = ctx.user.name || ctx.user.login; if (!rec.direction) rec.direction = 'to_driver'; } },
  afterSave(rec, old, ctx) { if (!old) C.activity('drivers', rec.driver_id, `${rec.direction === 'to_driver' ? 'Message envoyé' : 'Message reçu'} : « ${rec.body} »`, ctx); },
});

// ───────── Tournées ─────────
function recomputeTour(id, { reorder = false } = {}) {
  const t = db.get('tours', id); if (!t) return null;
  const site = db.get('sites', t.site_id);
  let stops = db.all('SELECT * FROM tour_stops WHERE tour_id=? ORDER BY seq, id', id);
  const pending = stops.filter(s => s.status === 'a_livrer');
  const done = stops.filter(s => s.status !== 'a_livrer');
  if (reorder) stops = done.concat(G.optimize(depotOf(site), pending, t.start_time));
  const sim = G.simulate(depotOf(site), stops, t.start_time || '07:00');
  sim.stops.forEach((s, i) => db.update('tour_stops', s.id, { seq: i + 1, eta: s.eta }));
  const v = db.get('vehicles', t.vehicle_id);
  const load = r2(stops.reduce((a, s) => a + (s.weight_kg || 0), 0));
  const warn = [];
  if (v && v.payload_kg && load > v.payload_kg) warn.push(`Surcharge : ${load} kg pour ${v.payload_kg} kg de charge utile`);
  for (const s of sim.stops) if (s.late) warn.push(`Créneau non respecté : ${s.name} (arrivée ${s.eta}, fin de créneau ${s.window_end})`);
  const zones = db.all("SELECT * FROM geofences WHERE type IN ('restreinte','interdite')");
  for (const s of stops) for (const z of zones) if (G.haversine(s, z) <= (z.radius_km || 1)) warn.push(`Zone ${z.type === 'interdite' ? 'interdite' : 'à accès restreint'} : ${s.name} (${z.name}${z.restriction ? ' — ' + z.restriction : ''})`);
  if (sim.drivingMin > 540) warn.push(`Conduite estimée ${Math.floor(sim.drivingMin / 60)} h ${sim.drivingMin % 60} au-delà des 9 h`);
  if (sim.durationMin > 720) warn.push(`Amplitude estimée ${Math.floor(sim.durationMin / 60)} h ${sim.durationMin % 60} au-delà de 12 h`);
  const d = db.get('drivers', t.driver_id);
  if (d && v && !licenseOk(d, v)) warn.push(`Permis du conducteur (${d.license_categories}) incompatible avec le véhicule (${v.license_required})`);
  db.update('tours', id, { km_planned: sim.km, duration_min: sim.durationMin, driving_min: sim.drivingMin, eta_end: sim.end, load_kg: load, warnings: warn.join('\n') || null });
  return { ...sim, warnings: warn };
}

E.register('tours', {
  beforeSave(rec, old) {
    const v = db.get('vehicles', rec.vehicle_id);
    if (!rec.site_id && v) rec.site_id = v.site_id;
    if (!rec.cost_center_id) rec.cost_center_id = ccOfSite(rec.site_id) || (v && v.cost_center_id);
    if ((!old || old.driver_id !== rec.driver_id || old.date !== rec.date) && rec.driver_id && rec.date && driverOnLeave(rec.driver_id, rec.date)) throw new UserError('Le conducteur est en congé à cette date.');
    if (rec.contract_id && !rec.client_id) rec.client_id = db.get('contracts', rec.contract_id).client_id;
  },
  afterSave(rec, old) { if (!old || old.start_time !== rec.start_time || old.vehicle_id !== rec.vehicle_id || old.site_id !== rec.site_id) recomputeTour(rec.id); },
  locked: rec => !!rec.invoice_id,
  actions: {
    optimize: { label: 'Optimiser l\'itinéraire', when: r => ['planifiee', 'en_cours'].includes(r.status), run(t) { const s = recomputeTour(t.id, { reorder: true }); return { message: `Itinéraire optimisé : ${s.km} km, durée estimée ${Math.floor(s.durationMin / 60)} h ${String(s.durationMin % 60).padStart(2, '0')}${s.warnings.length ? ' — ' + s.warnings.join(' ; ') : ''}` }; } },
    start: { label: 'Démarrer la tournée', primary: 1, when: r => r.status === 'planifiee', run(t, ctx) { startTour(t, ctx); return { message: 'Tournée démarrée' }; } },
    finish: { label: 'Terminer la tournée', primary: 1, when: r => r.status === 'en_cours', params: [{ name: 'km_actual', label: 'Km réalisés', type: 'num' }], run(t, ctx, p) { finishTour(t, ctx, p.km_actual); return { message: 'Tournée terminée : elle devient facturable' }; } },
    breakdown: { label: 'Déclarer une panne (réaffectation)', danger: 1, confirm: 'Déclarer une panne sur le véhicule de cette tournée ? Un véhicule de remplacement sera affecté.', when: r => r.status === 'en_cours' || r.status === 'planifiee', run(t, ctx) { return breakdown(t, ctx); } },
    cancel: { label: 'Annuler la tournée', danger: 1, when: r => r.status === 'planifiee', run(t) { db.update('tours', t.id, { status: 'annulee' }); db.run("UPDATE transport_orders SET status='a_planifier', tour_id=NULL WHERE tour_id=?", t.id); return { message: 'Tournée annulée, ordres remis à planifier' }; } },
  },
});
E.register('tour_stops', {
  beforeSave(rec) { if (rec.seq == null) rec.seq = (db.val('SELECT MAX(seq) FROM tour_stops WHERE tour_id=?', rec.tour_id) || 0) + 1; },
  afterSave(rec, old) { if (!old || old.lat !== rec.lat || old.lng !== rec.lng || old.seq !== rec.seq || old.weight_kg !== rec.weight_kg) recomputeTour(rec.tour_id); },
  beforeDelete(rec) { if (rec.transport_order_id) db.update('transport_orders', rec.transport_order_id, { status: 'a_planifier', tour_id: null }); setImmediate(() => { try { recomputeTour(rec.tour_id); } catch { /* */ } }); },
});

function startTour(t, ctx) {
  db.update('tours', t.id, { status: 'en_cours' });
  db.update('vehicles', t.vehicle_id, { status: 'en_circulation', driver_id: t.driver_id });
  for (const s of db.all("SELECT transport_order_id FROM tour_stops WHERE tour_id=? AND transport_order_id IS NOT NULL AND COALESCE(status,'') NOT IN ('livre','echec')", t.id)) require('./logistics').onTransportStatus(s.transport_order_id, 'en_route');
  const vp = db.get('vehicles', t.vehicle_id);
  if (vp && vp.lat != null) require('./geoloc').afterVehiclePosition(vp.id, { lat: vp.lat, lng: vp.lng, ts: vp.last_pos_at || C.nowIso() });
  C.activity('vehicles', t.vehicle_id, `En circulation — tournée ${t.ref}`, ctx);
}
function finishTour(t, ctx, km) {
  const km_actual = km ? E.parseNum(km) : (t.km_actual || t.km_planned);
  db.update('tours', t.id, { status: 'terminee', km_actual });
  const v = db.get('vehicles', t.vehicle_id);
  db.update('vehicles', t.vehicle_id, { status: v.status === 'en_circulation' ? 'disponible' : v.status, odometer: Math.round((v.odometer || 0) + (km_actual || 0)) });
  for (const s of db.all('SELECT * FROM tour_stops WHERE tour_id=? AND transport_order_id IS NOT NULL', t.id)) { const st = s.status === 'echec' ? 'echec' : 'livre'; db.update('transport_orders', s.transport_order_id, { status: st }); require('./logistics').onTransportStatus(s.transport_order_id, st); }
  for (const p of db.all('SELECT id FROM maintenance_plans WHERE vehicle_id=?', t.vehicle_id)) computePlan(p.id);
}

function findReplacement(t, broken) {
  const d = db.get('drivers', t.driver_id);
  const load = t.load_kg || 0;
  const busy = db.all("SELECT vehicle_id FROM tours WHERE date=? AND status IN ('planifiee','en_cours') AND id<>?", t.date, t.id).map(x => x.vehicle_id);
  const cands = db.all("SELECT * FROM vehicles WHERE status='disponible' AND id<>?", broken.id)
    .filter(v => !busy.includes(v.id) && licenseOk(d, v) && (!broken.refrigerated || v.refrigerated) && (v.payload_kg || 0) >= load);
  const pos = broken.lat != null ? broken : depotOf(db.get('sites', broken.site_id));
  cands.sort((a, b) => (a.type === broken.type ? 0 : 1) - (b.type === broken.type ? 0 : 1) || G.haversine(pos, a.lat != null ? a : depotOf(db.get('sites', a.site_id))) - G.haversine(pos, b.lat != null ? b : depotOf(db.get('sites', b.site_id))));
  return cands[0] || null;
}
function breakdown(t, ctx) {
  const sys = E.sys(ctx);
  const broken = db.get('vehicles', t.vehicle_id);
  const repl = findReplacement(t, broken);
  const woId = E.create(sys, 'work_orders', { vehicle_id: broken.id, kind: 'corrective', operation: `Panne déclarée en tournée ${t.ref}`, provider: 'interne', date_planned: C.today(), description: 'Créée automatiquement par « Déclarer une panne »' });
  const wo = db.get('work_orders', woId);
  db.update('work_orders', woId, { status: 'en_cours', date_start: C.nowIso() });
  db.update('vehicles', broken.id, { status: 'en_maintenance' });
  const incId = E.create(sys, 'incidents', { date: C.today(), vehicle_id: broken.id, driver_id: t.driver_id, type: 'panne', severity: 'moyenne', description: `Panne en tournée ${t.ref}` });
  const inc = db.get('incidents', incId);
  if (!repl) {
    C.activity('tours', t.id, `Panne déclarée : aucun véhicule de remplacement compatible — répartir les arrêts à la main. ${wo.ref}, ${inc.ref} créés.`, ctx);
    return { message: `Aucun véhicule de remplacement compatible disponible : répartir les arrêts à la main. Intervention ${wo.ref} et incident ${inc.ref} créés.` };
  }
  db.update('tours', t.id, { vehicle_id: repl.id });
  if (t.status === 'en_cours') db.update('vehicles', repl.id, { status: 'en_circulation', driver_id: t.driver_id });
  const sim = recomputeTour(t.id, { reorder: true });
  E.create(sys, 'driver_messages', { driver_id: t.driver_id, direction: 'to_driver', body: `Panne déclarée sur ${broken.plate}. Véhicule de remplacement : ${repl.plate}. Itinéraire réoptimisé (${sim.km} km).` }, { silent: true });
  C.activity('vehicles', broken.id, `Panne en tournée ${t.ref} — ${wo.ref}`, ctx);
  return { message: `Véhicule de remplacement ${repl.plate} affecté ; intervention ${wo.ref} et incident ${inc.ref} créés ; conducteur prévenu ; itinéraire réoptimisé (${sim.km} km).` };
}

// ───────── Ordres de transport ─────────
E.register('transport_orders', {
  beforeSave(rec) {
    if (!rec.site_id) {
      const sites = db.all("SELECT * FROM sites WHERE type='depot'");
      if (rec.lat != null && sites.length) rec.site_id = sites.sort((a, b) => G.haversine(rec, a) - G.haversine(rec, b))[0].id;
    }
    if (!rec.contract_id && rec.client_id) { const c = db.one('SELECT id FROM contracts WHERE client_id=? AND active=1 ORDER BY id LIMIT 1', rec.client_id); if (c) rec.contract_id = c.id; }
  },
  actions: {
    insert_best: {
      label: 'Insérer dans une tournée (réoptimisation)', primary: 1, when: r => r.status === 'a_planifier', right: 'plan_tours',
      run(o, ctx) { return insertBest(o, ctx); },
    },
  },
});
function insertBest(o, ctx) {
  const tours = db.all("SELECT * FROM tours WHERE date=? AND status IN ('planifiee','en_cours')", o.date);
  let best = null;
  for (const t of tours) {
    const v = db.get('vehicles', t.vehicle_id);
    if (o.refrigerated && !v.refrigerated) continue;
    if ((t.load_kg || 0) + (o.weight_kg || 0) > (v.payload_kg || 0)) continue;
    const n = db.val('SELECT COUNT(*) FROM tour_stops WHERE tour_id=?', t.id);
    if (n >= 12) continue;
    const site = db.get('sites', t.site_id);
    const stops = db.all("SELECT * FROM tour_stops WHERE tour_id=? ORDER BY seq", t.id);
    const pts = [depotOf(site), ...stops, depotOf(site)];
    let bestDetour = Infinity, pos = stops.length;
    for (let i = 0; i < pts.length - 1; i++) {
      if (i < stops.length && stops[i] && stops[i].status !== 'a_livrer' && i < stops.length) continue;
      const det = G.road(pts[i], o) + G.road(o, pts[i + 1]) - G.road(pts[i], pts[i + 1]);
      if (det < bestDetour) { bestDetour = det; pos = i; }
    }
    if (!best || bestDetour < best.detour) best = { tour: t, detour: bestDetour, pos };
  }
  if (!best) throw new UserError('Aucune tournée du jour ne peut absorber cet arrêt (capacité, froid ou nombre d\'arrêts).');
  const t = best.tour;
  db.run('UPDATE tour_stops SET seq = seq + 1 WHERE tour_id=? AND seq > ?', t.id, best.pos);
  db.insert('tour_stops', { tour_id: t.id, seq: best.pos + 1, transport_order_id: o.id, name: o.consignee, address: o.address, lat: o.lat, lng: o.lng, weight_kg: o.weight_kg, window_start: o.window_start, window_end: o.window_end, status: 'a_livrer', created_at: C.nowIso() });
  db.update('transport_orders', o.id, { status: 'planifie', tour_id: t.id });
  require('./logistics').onTransportStatus(o.id, 'planifie');
  const sim = recomputeTour(t.id);
  C.activity('tours', t.id, `Commande urgente ${o.ref} insérée (détour ${r2(best.detour)} km)`, ctx);
  const drv = db.get('drivers', t.driver_id);
  if (t.status === 'en_cours' && drv) E.create(E.sys(ctx), 'driver_messages', { driver_id: drv.id, direction: 'to_driver', body: `Commande urgente ajoutée : ${o.consignee}, ${o.address}.` }, { silent: true });
  return { message: `Insérée dans ${t.ref} (détour ${r2(best.detour)} km ; ${sim.km} km au total, retour prévu ${sim.end})`, open: `#/m/tours/${t.id}` };
}

// ───────── Planification automatique ─────────
function autoPlan(date, siteId, ctx) {
  const sys = E.sys(ctx);
  let orders = db.all("SELECT * FROM transport_orders WHERE status='a_planifier' AND date=?" + (siteId ? ' AND site_id=?' : ''), date, ...(siteId ? [siteId] : []));
  if (!orders.length) return { tours: [], message: 'Aucun ordre à planifier pour cette date.' };
  const created = []; const unplanned = [];
  const usedV = new Set(db.all("SELECT vehicle_id FROM tours WHERE date=? AND status<>'annulee'", date).map(x => x.vehicle_id));
  const usedD = new Set(db.all("SELECT driver_id FROM tours WHERE date=? AND status<>'annulee'", date).map(x => x.driver_id));
  const bySite = {};
  for (const o of orders) (bySite[o.site_id || 0] = bySite[o.site_id || 0] || []).push(o);
  for (const [sid, list] of Object.entries(bySite)) {
    const site = db.get('sites', Number(sid)) || db.one("SELECT * FROM sites WHERE type='depot' LIMIT 1");
    const depot = depotOf(site);
    // regroupement par donneur d'ordre puis par secteur (angle autour du dépôt)
    const angle = o => Math.atan2((o.lat || depot.lat) - depot.lat, (o.lng || depot.lng) - depot.lng);
    list.sort((a, b) => a.client_id - b.client_id || angle(a) - angle(b));
    const groups = [];
    let cur = null;
    for (const o of list) {
      const key = `${o.client_id}|${o.refrigerated ? 1 : 0}`;
      if (!cur || cur.key !== key || cur.orders.length >= 10) { cur = { key, client_id: o.client_id, refrigerated: !!o.refrigerated, orders: [] }; groups.push(cur); }
      cur.orders.push(o);
    }
    const drivers = db.all("SELECT * FROM drivers WHERE status='actif' AND site_id=?", site.id).filter(d => !usedD.has(d.id) && !driverOnLeave(d.id, date));
    const vehicles = db.all("SELECT * FROM vehicles WHERE status='disponible' AND site_id=? ORDER BY CASE type WHEN 'porteur' THEN 0 WHEN 'vul' THEN 1 WHEN 'porteur_frigo' THEN 2 ELSE 3 END, payload_kg", site.id).filter(v => !usedV.has(v.id));
    for (const g of groups) {
      // scinder pour respecter capacité et durées
      const chunks = [];
      let ch = [];
      for (const o of g.orders) {
        const trial = ch.concat(o);
        const sim = G.simulate(depot, G.optimize(depot, trial.map(x => ({ ...x, name: x.consignee })), '07:00'), '07:00');
        if (ch.length && (sim.drivingMin > 540 || sim.durationMin > 720)) { chunks.push(ch); ch = [o]; } else ch = trial;
      }
      if (ch.length) chunks.push(ch);
      for (const chunk of chunks) {
        const weight = chunk.reduce((a, o) => a + (o.weight_kg || 0), 0);
        let veh = null, drv = null;
        for (const v of vehicles) {
          if (usedV.has(v.id) || (v.payload_kg || 0) < weight || (g.refrigerated && !v.refrigerated) || ['tracteur', 'semi'].includes(v.type)) continue;
          const d = drivers.find(x => !usedD.has(x.id) && licenseOk(x, v));
          if (d) { veh = v; drv = d; break; }
        }
        if (!veh) { unplanned.push(...chunk); continue; }
        usedV.add(veh.id); usedD.add(drv.id);
        const contract = db.one('SELECT id FROM contracts WHERE client_id=? AND active=1 ORDER BY id LIMIT 1', g.client_id);
        const tid = E.create(sys, 'tours', { date, driver_id: drv.id, vehicle_id: veh.id, site_id: site.id, client_id: g.client_id, contract_id: contract && contract.id, start_time: '07:00' }, { silent: true });
        const ordered = G.optimize(depot, chunk.map(o => ({ ...o, name: o.consignee })), '07:00');
        ordered.forEach((o, i) => db.insert('tour_stops', { tour_id: tid, seq: i + 1, transport_order_id: o.id, name: o.consignee, address: o.address, lat: o.lat, lng: o.lng, weight_kg: o.weight_kg, window_start: o.window_start, window_end: o.window_end, status: 'a_livrer', created_at: C.nowIso() }));
        for (const o of chunk) { db.update('transport_orders', o.id, { status: 'planifie', tour_id: tid }); require('./logistics').onTransportStatus(o.id, 'planifie'); }
        recomputeTour(tid);
        C.activity('tours', tid, 'Tournée créée par la planification automatique', ctx);
        created.push(tid);
      }
    }
  }
  const tours = created.map(id => { const t = db.get('tours', id); return { id, ref: t.ref, driver: E.nameOf('drivers', t.driver_id), vehicle: E.nameOf('vehicles', t.vehicle_id), stops: db.val('SELECT COUNT(*) FROM tour_stops WHERE tour_id=?', id), km: t.km_planned, duration_min: t.duration_min, driving_min: t.driving_min, warnings: t.warnings }; });
  C.audit(ctx, 'action', 'tours', null, `Planification automatique du ${date} : ${created.length} tournée(s)`);
  return { tours, unplanned: unplanned.map(o => ({ id: o.id, ref: o.ref, consignee: o.consignee })), message: `${created.length} tournée(s) créée(s)${unplanned.length ? `, ${unplanned.length} ordre(s) non planifié(s) faute de véhicule ou de conducteur` : ''}.` };
}

// ───────── Télématique ─────────
const minus10 = s => { const d = new Date(String(s).replace(' ', 'T')); if (Number.isNaN(d.getTime())) return s; d.setMinutes(d.getMinutes() - 10); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
function ingest(payload, ctx) {
  const items = Array.isArray(payload) ? payload : payload.positions || [payload];
  let n = 0; const events = [];
  for (const p of items) {
    const box = p.box || p.device || p.gps_box;
    // Balise d'engin (chariot, nacelle…) : traitement propre aux engins
    const eqp = (p.equipment_id || p.equipment_ref || (box && !db.one('SELECT id FROM vehicles WHERE gps_box=?', box))) && require('./geoloc').findEquipment(p);
    if (eqp) { const r = require('./geoloc').ingestEquipment(eqp, p); if (r) { n++; events.push(...r.events); } continue; }
    const v = box ? db.one('SELECT * FROM vehicles WHERE gps_box=?', box) : p.vehicle_id ? db.get('vehicles', p.vehicle_id) : p.plate ? db.one('SELECT * FROM vehicles WHERE plate=?', String(p.plate).toUpperCase()) : null;
    if (!v) continue;
    const ts = p.ts || C.nowIso();
    const lat = Number(p.lat), lng = Number(p.lng), speed = Number(p.speed || 0);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    db.insert('positions', { vehicle_id: v.id, ts, lat, lng, speed });
    db.update('vehicles', v.id, { lat, lng, speed, last_pos_at: ts });
    require('./geoloc').afterVehiclePosition(v.id, { lat, lng, ts });
    n++;
    const ev = (type, details) => { const id = db.insert('telematics_events', { ts, vehicle_id: v.id, driver_id: v.driver_id, type, speed, lat, lng, details, treated: 0, created_at: C.nowIso() }); events.push({ id, type, plate: v.plate }); };
    const zone = v.zone_id && db.get('geofences', v.zone_id);
    const limit = (zone && zone.speed_limit) || 90;
    if (speed > limit) ev('survitesse', `${speed} km/h pour ${limit} km/h autorisés`);
    if (zone && G.haversine({ lat, lng }, zone) > (zone.radius_km || 30)) {
      const recent = db.one("SELECT id FROM telematics_events WHERE vehicle_id=? AND type='sortie_zone' AND ts >= ?", v.id, minus10(ts));
      if (!recent) ev('sortie_zone', `Hors de la zone « ${zone.name} »`);
    }
    for (const z of db.all("SELECT * FROM geofences WHERE type='interdite'")) if (G.haversine({ lat, lng }, z) <= (z.radius_km || 1)) ev('zone_interdite', `Entrée dans « ${z.name} »`);
    if (p.event === 'harsh_brake' || p.event === 'freinage') ev('freinage', 'Freinage brusque');
    if (p.event === 'idle' || p.event === 'ralenti') ev('ralenti', 'Ralenti prolongé');
  }
  return { positions: n, events };
}

function refreshScores() {
  const since = C.addDays(C.today(), -30);
  for (const d of db.all("SELECT id FROM drivers WHERE status='actif'")) {
    const ev = Object.fromEntries(db.all('SELECT type, COUNT(*) n FROM telematics_events WHERE driver_id=? AND ts>=? GROUP BY type', d.id, since).map(x => [x.type, x.n]));
    const safety = Math.max(0, 100 - 4 * (ev.survitesse || 0) - 3 * (ev.freinage || 0) - 5 * ((ev.sortie_zone || 0) + (ev.zone_interdite || 0)));
    const fuelAnom = db.val("SELECT COUNT(*) FROM fuel_logs WHERE driver_id=? AND date>=? AND anomaly LIKE '%Surconsommation%'", d.id, since) || 0;
    const eco = Math.max(0, 100 - 3 * (ev.ralenti || 0) - 2 * (ev.freinage || 0) - 5 * fuelAnom);
    const st = db.one("SELECT COUNT(*) n, SUM(CASE WHEN s.status='livre' AND (s.window_end IS NULL OR substr(s.delivered_at,12,5) <= s.window_end) THEN 1 ELSE 0 END) ok FROM tour_stops s JOIN tours t ON t.id=s.tour_id WHERE t.driver_id=? AND t.date>=? AND s.status<>'a_livrer'", d.id, since);
    const punct = st.n ? Math.round((st.ok / st.n) * 100) : 90;
    db.update('drivers', d.id, { score_safety: safety, score_eco: eco, score_punctuality: punct });
  }
}

module.exports = { licenseOk, driverOnLeave, refreshStates, computePlan, recomputeTour, autoPlan, ingest, refreshScores, startTour, finishTour, closeWorkOrder, docState, ccOfSite, depotOf, workshopWarehouse, insertBest };
