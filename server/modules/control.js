'use strict';
// Contrôle de gestion (§13), tableaux de bord, alertes, rapports (§5.8) et rapports programmés.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const L = require('../services/ledger');
const S = require('../schema');
const { UserError, r2 } = C;

// ───────── Budgets ─────────
function budgetFollowUp(year) {
  year = Number(year) || Number(C.today().slice(0, 4));
  const alertPct = Number(C.settings().budget_alert_pct) || 90;
  const t = C.today();
  const elapsed = Number(t.slice(0, 4)) === year ? (C.daysBetween(`${year}-01-01`, t) + 1) / 365 : Number(t.slice(0, 4)) > year ? 1 : 0.0001;
  const rows = [];
  for (const cc of db.all('SELECT * FROM cost_centers ORDER BY code')) {
    const budget = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM budgets WHERE cost_center_id=? AND year=?', cc.id, year));
    const actual = r2(db.val("SELECT COALESCE(SUM(amount),0) FROM analytic_lines WHERE cost_center_id=? AND kind='charge' AND date LIKE ?", cc.id, year + '%'));
    if (!budget && !actual) continue;
    const pct = budget ? r2((actual / budget) * 100) : null;
    const landing = r2(actual / Math.min(1, elapsed));
    const state = !budget ? 'sans_budget' : actual > budget ? 'depasse' : pct >= alertPct ? 'alerte' : 'ok';
    const cats = db.all("SELECT category, SUM(amount) a FROM analytic_lines WHERE cost_center_id=? AND kind='charge' AND date LIKE ? GROUP BY category", cc.id, year + '%');
    const bcats = db.all('SELECT category, SUM(amount) b FROM budgets WHERE cost_center_id=? AND year=? GROUP BY category', cc.id, year);
    const keys = new Set([...cats.map(c => c.category), ...bcats.map(c => c.category)]);
    const detail = [...keys].map(k => { const a = r2((cats.find(c => c.category === k) || {}).a || 0); const b = r2((bcats.find(c => c.category === k) || {}).b || 0); return { category: k, label: E.groupLabel(S.analytic_lines.fieldMap.category, k), budget: b, actual: a, gap: r2(b - a), pct: b ? r2((a / b) * 100) : null, landing: r2(a / Math.min(1, elapsed)) }; }).sort((a, b) => b.actual - a.actual);
    rows.push({ cost_center_id: cc.id, code: cc.code, name: cc.name, budget, actual, gap: r2(budget - actual), pct, landing, state, detail });
  }
  const monthly = db.all("SELECT substr(date,1,7) m, SUM(CASE WHEN kind='charge' THEN amount ELSE 0 END) charges, SUM(CASE WHEN kind='produit' THEN amount ELSE 0 END) produits FROM analytic_lines WHERE date LIKE ? GROUP BY m ORDER BY m", year + '%').map(x => ({ ...x, charges: r2(x.charges), produits: r2(x.produits) }));
  return { year, alertPct, rows, monthly, totals: { budget: r2(rows.reduce((a, r) => a + r.budget, 0)), actual: r2(rows.reduce((a, r) => a + r.actual, 0)) } };
}

// ───────── Clés de répartition ─────────
E.register('allocation_keys', {
  actions: {
    run: { label: 'Répartir sur une période', primary: 1, params: [{ name: 'period', label: 'Période (AAAA-MM)', type: 'text', default: 'prevPeriod' }], run(k, ctx, p) { return allocate(k, p.period || C.prevPeriod(), ctx); } },
  },
});
function allocate(k, period, ctx) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new UserError('Période au format AAAA-MM.');
  if (db.one("SELECT id FROM analytic_lines WHERE origin_model='allocation_keys' AND origin_id=? AND date LIKE ?", k.id, period + '%')) throw new UserError(`Clé déjà répartie sur ${period}.`);
  const amount = r2(db.val("SELECT COALESCE(SUM(amount),0) FROM analytic_lines WHERE cost_center_id=? AND kind='charge' AND module<>'repartition' AND date LIKE ?", k.source_cc_id, period + '%'));
  if (amount <= 0) throw new UserError('Aucune charge à répartir sur le centre source pour cette période.');
  const codes = String(k.targets || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
  let weights = [];
  if (k.method === 'manuel') {
    for (const c of codes) { const [code, pct] = c.split('='); const cc = db.one('SELECT * FROM cost_centers WHERE code=?', code.trim()); if (cc) weights.push({ cc, w: E.parseNum(pct) || 0 }); }
  } else {
    let ccs = codes.length ? codes.map(c => db.one('SELECT * FROM cost_centers WHERE code=?', c.split('=')[0].trim())).filter(Boolean) : db.all("SELECT * FROM cost_centers WHERE type IN ('exploitation','atelier') AND id<>?", k.source_cc_id);
    for (const cc of ccs) {
      let w = 0;
      if (k.method === 'vehicules') w = db.val("SELECT COUNT(*) FROM vehicles WHERE cost_center_id=? AND status<>'inactif'", cc.id);
      else if (k.method === 'effectif') w = db.val('SELECT COUNT(*) FROM employees WHERE cost_center_id=? AND active=1', cc.id);
      else if (k.method === 'ca') w = db.val("SELECT COALESCE(SUM(amount),0) FROM analytic_lines WHERE cost_center_id=? AND kind='produit' AND date LIKE ?", cc.id, period + '%');
      if (w > 0) weights.push({ cc, w });
    }
  }
  const tw = weights.reduce((a, x) => a + x.w, 0);
  if (!tw) throw new UserError('Aucun centre cible avec une base de répartition.');
  const date = C.periodEnd(period);
  const origin = { model: 'allocation_keys', id: k.id };
  L.analytic({ date, cc: k.source_cc_id, category: 'frais_siege', module: 'repartition', amount: -amount, label: `${k.name} ${period} — sortie`, origin });
  let done = 0;
  weights.forEach((x, i) => {
    const part = i === weights.length - 1 ? r2(amount - done) : r2(amount * x.w / tw);
    done = r2(done + part);
    L.analytic({ date, cc: x.cc.id, category: 'frais_siege', module: 'repartition', amount: part, label: `${k.name} ${period} — quote-part (${r2((x.w / tw) * 100)} %)`, origin });
  });
  db.update('allocation_keys', k.id, { last_period: period });
  return { message: `${C.eur(amount)} répartis sur ${weights.length} centres de coût (${period})` };
}

// ───────── Rentabilité ─────────
function tourCost(t) {
  const s = C.settings();
  const v = db.get('vehicles', t.vehicle_id) || {};
  const d = db.get('drivers', t.driver_id) || {};
  const emp = d.employee_id ? db.get('employees', d.employee_id) : null;
  const asset = v.asset_id ? db.get('assets', v.asset_id) : null;
  const vehDay = r2(((asset ? asset.value / (asset.years || 5) : 15000) + (v.insurance_annual || 0)) / 250);
  const drvDay = r2(((emp ? emp.salary_base : 2200) * (Number(s.driver_cost_coef) || 1.45)) / 21.67);
  const km = t.km_actual || t.km_planned || 0;
  const fr = db.one('SELECT SUM(amount) a, MAX(odometer) - MIN(odometer) km, COUNT(*) n FROM fuel_logs WHERE vehicle_id=? AND date >= ?', v.id, C.addDays(C.today(), -365));
  const fuelPerKm = fr && fr.n > 2 && fr.km > 500 ? fr.a / 1.2 / fr.km : (['vul', 'vl'].includes(v.type) ? 0.14 : 0.38);
  const fuel = r2(km * fuelPerKm);
  const tolls = r2(km * (['vul', 'vl'].includes(v.type) ? 0.03 : 0.09));
  return { vehicle: vehDay, driver: drvDay, fuel, tolls, total: r2(vehDay + drvDay + fuel + tolls), km };
}
function profitability(by = 'client', from, to) {
  to = to || C.today(); from = from || C.addDays(to, -60);
  const tours = db.all("SELECT * FROM tours WHERE status='terminee' AND date BETWEEN ? AND ? ORDER BY date", from, to);
  const unbilled = [];
  const rows = {};
  for (const t of tours) {
    const cost = tourCost(t);
    if (!t.invoice_id) { unbilled.push({ id: t.id, ref: t.ref, date: t.date, client: E.nameOf('clients', t.client_id), km: cost.km, cost: cost.total }); if (by !== 'tour') continue; }
    const rev = r2(t.revenue || 0);
    const key = by === 'client' ? t.client_id : by === 'contract' ? t.contract_id : t.id;
    const label = by === 'client' ? E.nameOf('clients', t.client_id) : by === 'contract' ? `${E.nameOf('contracts', t.contract_id)} — ${E.nameOf('clients', t.client_id)}` : `${t.ref} (${t.date}) — ${E.nameOf('clients', t.client_id)}`;
    const r = rows[key] || (rows[key] = { key, label, tours: 0, km: 0, revenue: 0, cost: 0, id: by === 'tour' ? t.id : null, invoiced: !!t.invoice_id });
    r.tours++; r.km = r2(r.km + cost.km); r.revenue = r2(r.revenue + rev); r.cost = r2(r.cost + cost.total);
  }
  const out = Object.values(rows).map(r => ({ ...r, margin: r2(r.revenue - r.cost), rate: r.revenue ? r2(((r.revenue - r.cost) / r.revenue) * 100) : null })).sort((a, b) => (a.rate ?? -999) - (b.rate ?? -999));
  return { by, from, to, rows: out, unbilled, totals: { revenue: r2(out.reduce((a, r) => a + r.revenue, 0)), cost: r2(out.reduce((a, r) => a + r.cost, 0)) } };
}

// ───────── Coûts au kilomètre ─────────
function costPerKm(months = 12, vehicleId) {
  const from = C.addMonths(C.today(), -months);
  const out = [];
  const vs = vehicleId ? [db.get('vehicles', vehicleId)] : db.all("SELECT * FROM vehicles WHERE status<>'inactif' ORDER BY plate");
  const agg = db.all("SELECT vehicle_id, category, SUM(amount) a FROM analytic_lines WHERE vehicle_id IS NOT NULL AND kind='charge' AND date>=? GROUP BY vehicle_id, category", from);
  const map = {}; for (const a of agg) (map[a.vehicle_id] = map[a.vehicle_id] || {})[a.category] = a.a;
  const kmRows = Object.fromEntries(db.all("SELECT vehicle_id, SUM(COALESCE(km_actual, km_planned)) km FROM tours WHERE status='terminee' AND date>=? GROUP BY vehicle_id", from).map(x => [x.vehicle_id, x.km]));
  const fuelKm = Object.fromEntries(db.all('SELECT vehicle_id, MAX(odometer)-MIN(odometer) km FROM fuel_logs WHERE date>=? GROUP BY vehicle_id', from).map(x => [x.vehicle_id, x.km]));
  for (const v of vs) {
    const m = map[v.id] || {};
    const asset = v.asset_id && db.get('assets', v.asset_id);
    const amort = r2(m.amortissements || (asset && asset.status === 'actif' ? (asset.value / (asset.years || 5)) * months / 12 : 0));
    const row = { id: v.id, plate: v.plate, type: v.type, site: E.nameOf('sites', v.site_id), fuel: r2(m.carburant || 0), maintenance: r2((m.maintenance || 0) + (m.stock || 0)), insurance: r2((v.insurance_annual || 0) * months / 12), tolls: r2(m.peages || 0), incidents: r2(m.incidents || 0), depreciation: amort };
    row.total = r2(row.fuel + row.maintenance + row.insurance + row.tolls + row.incidents + row.depreciation);
    row.km = Math.round(Math.max(kmRows[v.id] || 0, fuelKm[v.id] || 0));
    row.per_km = row.km ? r2(row.total / row.km) : null;
    out.push(row);
  }
  const byType = {};
  for (const r of out) { const t = byType[r.type] || (byType[r.type] = { type: E.groupLabel(S.vehicles.fieldMap.type, r.type), count: 0, total: 0, km: 0 }); t.count++; t.total = r2(t.total + r.total); t.km += r.km; }
  return { months, rows: out, byType: Object.values(byType).map(t => ({ ...t, per_km: t.km ? r2(t.total / t.km) : null })) };
}

// ───────── Sécurité & conformité ─────────
function driverRanking() {
  require('./fleet').refreshScores();
  const rows = db.all("SELECT id, name, site_id, score_safety, score_eco, score_punctuality FROM drivers WHERE status='actif'").map(d => ({ ...d, site: E.nameOf('sites', d.site_id), global: r2((d.score_safety + d.score_eco + d.score_punctuality) / 3) }));
  rows.sort((a, b) => b.global - a.global); rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
function driverEvents30(driverId) {
  const since = C.addDays(C.today(), -30);
  const days = []; for (let d = since; d <= C.today(); d = C.addDays(d, 1)) days.push(d);
  const ev = db.all('SELECT substr(ts,1,10) d, type, COUNT(*) n FROM telematics_events WHERE driver_id=? AND ts>=? GROUP BY d, type', driverId, since);
  return days.map(d => ({ date: d, count: ev.filter(e => e.d === d).reduce((a, e) => a + e.n, 0) }));
}
function drivingCompliance(from, to) {
  to = to || C.today(); from = from || C.addDays(to, -30);
  const rows = db.all('SELECT driver_id, COUNT(*) days, SUM(CASE WHEN infractions IS NOT NULL AND infractions<>\'\' THEN 1 ELSE 0 END) inf, SUM(driving_min) drive FROM driving_logs WHERE date BETWEEN ? AND ? GROUP BY driver_id', from, to);
  const out = rows.map(r => ({ driver_id: r.driver_id, driver: E.nameOf('drivers', r.driver_id), days: r.days, infractions: r.inf, hours: r2(r.drive / 60), rate: r2(((r.days - r.inf) / r.days) * 100), compliant: r.inf === 0, details: db.all("SELECT date, driving_min, infractions FROM driving_logs WHERE driver_id=? AND date BETWEEN ? AND ? AND infractions IS NOT NULL AND infractions<>'' ORDER BY date DESC", r.driver_id, from, to) }));
  const total = out.reduce((a, r) => a + r.days, 0), totInf = out.reduce((a, r) => a + r.infractions, 0);
  return { from, to, rows: out.sort((a, b) => b.infractions - a.infractions), rate: total ? r2(((total - totInf) / total) * 100) : 100, drivers_ok: out.filter(r => r.compliant).length, drivers_ko: out.filter(r => !r.compliant).length };
}
function auditReport(from, to) {
  require('./fleet').refreshStates();
  to = to || C.today(); from = from || C.addDays(to, -90);
  const kinds = S.documents.fieldMap.kind.options;
  const byKind = db.all("SELECT kind, COUNT(*) n, SUM(CASE WHEN state='valide' THEN 1 ELSE 0 END) ok, SUM(CASE WHEN state='a_renouveler' THEN 1 ELSE 0 END) soon, SUM(CASE WHEN state='expire' THEN 1 ELSE 0 END) ko FROM documents GROUP BY kind").map(k => ({ ...k, label: (kinds.find(o => o[0] === k.kind) || [k.kind, k.kind])[1], rate: r2(((k.n - k.ko) / k.n) * 100) }));
  const noCt = db.all("SELECT id, plate FROM vehicles v WHERE status<>'inactif' AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.model='vehicles' AND d.record_id=v.id AND d.kind='ct' AND d.state<>'expire')");
  const expired = db.all("SELECT * FROM documents WHERE state='expire' ORDER BY expiry_date").map(d => ({ ...d, kindLabel: (kinds.find(o => o[0] === d.kind) || [d.kind, d.kind])[1] }));
  const infractions = db.all("SELECT * FROM driving_logs WHERE date BETWEEN ? AND ? AND infractions IS NOT NULL AND infractions<>'' ORDER BY date DESC", from, to).map(r => ({ ...r, driver: E.nameOf('drivers', r.driver_id) }));
  const equipment = db.all("SELECT * FROM equipment WHERE control_state='depasse' AND status<>'reforme'");
  const total = byKind.reduce((a, k) => a + k.n, 0), ko = byKind.reduce((a, k) => a + k.ko, 0);
  return { from, to, rate: total ? r2(((total - ko) / total) * 100) : 100, byKind, noCt, expired, infractions, equipment };
}

// ───────── Tableau de bord flotte ─────────
function fleetDashboard() {
  const t = C.today();
  const byStatus = db.all('SELECT status, COUNT(*) n FROM vehicles GROUP BY status').map(x => ({ ...x, label: E.groupLabel(S.vehicles.fieldMap.status, x.status) }));
  const byType = db.all("SELECT type, COUNT(*) n FROM vehicles WHERE status<>'inactif' GROUP BY type").map(x => ({ ...x, label: E.groupLabel(S.vehicles.fieldMap.type, x.type) }));
  const active = db.val("SELECT COUNT(*) FROM vehicles WHERE status<>'inactif'");
  const avail = db.val("SELECT COUNT(*) FROM vehicles WHERE status IN ('disponible','en_circulation')");
  const tours = db.all('SELECT status, COUNT(*) n FROM tours WHERE date=? GROUP BY status', t);
  const toursToday = db.all("SELECT * FROM tours WHERE date=? ORDER BY start_time LIMIT 12", t).map(x => ({ id: x.id, ref: x.ref, status: x.status, driver: E.nameOf('drivers', x.driver_id), vehicle: E.nameOf('vehicles', x.vehicle_id), km: x.km_planned, stops: db.val('SELECT COUNT(*) FROM tour_stops WHERE tour_id=?', x.id), done: db.val("SELECT COUNT(*) FROM tour_stops WHERE tour_id=? AND status<>'a_livrer'", x.id) }));
  const m = C.period();
  const fuelMonth = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM fuel_logs WHERE date LIKE ?', m + '%'));
  const maintMonth = r2(db.val("SELECT COALESCE(SUM(total_cost),0) FROM work_orders WHERE status='terminee' AND date_end LIKE ?", m + '%'));
  const drivers = db.val("SELECT COUNT(*) FROM drivers WHERE status='actif'");
  const absent = db.val("SELECT COUNT(DISTINCT d.id) FROM drivers d JOIN leaves l ON l.employee_id=d.employee_id WHERE l.status='validee' AND l.date_start<=? AND l.date_end>=?", t, t);
  const ordersToPlan = db.val("SELECT COUNT(*) FROM transport_orders WHERE status='a_planifier'");
  const kmMonth = r2(db.val("SELECT COALESCE(SUM(COALESCE(km_actual,km_planned)),0) FROM tours WHERE status='terminee' AND date LIKE ?", m + '%'));
  const events = db.val("SELECT COUNT(*) FROM telematics_events WHERE COALESCE(treated,0)=0");
  return { kpis: { vehicles: active, availability: active ? r2((avail / active) * 100) : 0, in_maintenance: db.val("SELECT COUNT(*) FROM vehicles WHERE status='en_maintenance'"), drivers, absent, tours_today: tours.reduce((a, x) => a + x.n, 0), orders_to_plan: ordersToPlan, fuel_month: fuelMonth, maintenance_month: maintMonth, km_month: kmMonth, events_open: events }, byStatus, byType, tours, toursToday };
}

// ───────── Alertes ─────────
function alerts(ctx) {
  const role = ctx.user.role;
  const out = [];
  const can = app => R.can(role, app, 'r');
  const push = (app, level, label, link, n) => out.push({ app, level, label, link, count: n });
  if (can('flotte')) {
    for (const d of db.all("SELECT * FROM documents WHERE state IN ('expire','a_renouveler') ORDER BY state DESC, expiry_date LIMIT 40")) push('flotte', d.state === 'expire' ? 'danger' : 'warning', `Document ${E.groupLabel(S.documents.fieldMap.kind, d.kind)} ${d.state === 'expire' ? 'expiré' : 'à renouveler'} : ${d.record_name} (${d.expiry_date})`, `#/m/documents/${d.id}`);
    for (const p of db.all("SELECT * FROM maintenance_plans WHERE state IN ('depassee','proche') ORDER BY state DESC LIMIT 40")) push('flotte', p.state === 'depassee' ? 'danger' : 'warning', `Entretien ${p.state === 'depassee' ? 'dépassé' : 'proche'} : ${p.operation} — ${E.nameOf('vehicles', p.vehicle_id)}`, `#/m/maintenance_plans/${p.id}`);
    const ev = db.val("SELECT COUNT(*) FROM telematics_events WHERE COALESCE(treated,0)=0 AND ts >= ?", C.addDays(C.today(), -2));
    if (ev) push('flotte', 'warning', `${ev} événement(s) télématique(s) non traité(s) (48 h)`, '#/m/telematics_events?filters=non_traites');
    for (const f of db.all("SELECT * FROM fuel_logs WHERE anomaly IS NOT NULL AND anomaly<>'' AND date >= ? ORDER BY date DESC LIMIT 15", C.addDays(C.today(), -7))) push('flotte', 'warning', `Anomalie carburant : ${E.nameOf('vehicles', f.vehicle_id)} — ${f.anomaly}`, `#/m/fuel_logs/${f.id}`);
  }
  if (can('engins')) for (const e of db.all("SELECT * FROM equipment WHERE control_state IN ('depasse','sous_30') AND status<>'reforme'")) push('engins', e.control_state === 'depasse' ? 'danger' : 'warning', `Contrôle réglementaire ${e.control_state === 'depasse' ? 'dépassé' : 'sous 30 jours'} : ${e.ref} ${e.name} (${e.next_control})`, `#/m/equipment/${e.id}`);
  if (can('achats')) {
    for (const p of require('./purchase').replenishment().slice(0, 20)) push('achats', 'warning', `Stock sous le minimum : ${p.ref} ${p.name} (${p.stock} / ${p.min_stock})`, '#/s/replenishment');
    const pr = db.val("SELECT COUNT(*) FROM purchase_requests WHERE status='soumise'");
    if (pr && R.can(role, 'achats', 'w')) push('achats', 'info', `${pr} demande(s) d'achat à valider`, '#/m/purchase_requests?filters=a_valider');
    for (const f of db.all('SELECT * FROM framework_contracts WHERE date_end BETWEEN ? AND ?', C.today(), C.addDays(C.today(), 60))) push('achats', 'warning', `Contrat-cadre à échéance : ${f.ref} ${f.name} (${f.date_end})`, `#/m/framework_contracts/${f.id}`);
  }
  if (R.has(role, 'validate_po')) { const n = db.val("SELECT COUNT(*) FROM purchase_orders WHERE status='a_valider'"); if (n) push('achats', 'info', `${n} commande(s) à valider (seuil de ${C.eur(C.settings().po_threshold)} HT)`, '#/m/purchase_orders?filters=a_valider'); }
  if (can('compta')) {
    const late = db.all("SELECT * FROM customer_invoices WHERE status IN ('emise','partielle') AND due_date < ? ORDER BY due_date LIMIT 20", C.today());
    for (const i of late) push('compta', 'warning', `Facture en retard : ${i.ref} — ${E.nameOf('clients', i.client_id)} (échéance ${i.due_date})`, `#/m/customer_invoices/${i.id}`);
    const b = db.val("SELECT COUNT(*) FROM supplier_invoices WHERE status='bloquee'"); if (b) push('compta', 'danger', `${b} facture(s) fournisseur bloquée(s) (contrôle à 3 voies)`, '#/m/supplier_invoices?filters=bloquees');
  }
  if (can('cdg')) for (const r of budgetFollowUp().rows.filter(x => x.state === 'depasse' || x.state === 'alerte')) push('cdg', r.state === 'depasse' ? 'danger' : 'warning', `Budget ${r.state === 'depasse' ? 'dépassé' : 'en alerte'} : ${r.code} ${r.name} (${r.pct} %)`, '#/s/budget');
  if (can('rh')) {
    for (const e of db.all("SELECT * FROM employees WHERE active=1 AND contract_type IN ('CDD','Intérim') AND contract_end BETWEEN ? AND ?", C.today(), C.addDays(C.today(), 30))) push('rh', 'warning', `Contrat à échéance : ${e.full_name} (${e.contract_type}, fin ${e.contract_end})`, `#/m/employees/${e.id}`);
    for (const d of db.all("SELECT * FROM documents WHERE model='employees' AND state IN ('expire','a_renouveler') AND kind IN ('fco','fimo','caces','visite_medicale','adr') LIMIT 20")) if (!can('flotte')) push('rh', d.state === 'expire' ? 'danger' : 'warning', `Habilitation ${E.groupLabel(S.documents.fieldMap.kind, d.kind)} ${d.state === 'expire' ? 'expirée' : 'à renouveler'} : ${d.record_name}`, `#/m/documents/${d.id}`);
  }
  if (R.has(role, 'validate_leave')) { const n = db.val("SELECT COUNT(*) FROM leaves WHERE status='soumise'"); if (n) push('rh', 'info', `${n} demande(s) d'absence à valider`, '#/m/leaves?filters=a_valider'); }
  if (R.has(role, 'validate_expense')) { const n = db.val("SELECT COUNT(*) FROM expenses WHERE status='soumise'"); if (n) push('ndf', 'info', `${n} note(s) de frais à valider`, '#/m/expenses?filters=a_valider'); }
  return out;
}

// ───────── Rapports (PDF / Excel / CSV) ─────────
function reportData(report) {
  const s = C.settings();
  switch (report) {
    case 'fleet_summary': { const d = fleetDashboard(); return { title: 'Synthèse flotte quotidienne', headers: ['Indicateur', 'Valeur'], rows: [['Véhicules actifs', d.kpis.vehicles], ['Taux de disponibilité', d.kpis.availability + ' %'], ['En maintenance', d.kpis.in_maintenance], ['Conducteurs actifs', d.kpis.drivers], ['Conducteurs absents', d.kpis.absent], ['Tournées du jour', d.kpis.tours_today], ['Ordres à planifier', d.kpis.orders_to_plan], ['Carburant du mois', C.eur(d.kpis.fuel_month)], ['Maintenance du mois', C.eur(d.kpis.maintenance_month)], ['Km du mois', d.kpis.km_month], ['Événements non traités', d.kpis.events_open], ...d.byStatus.map(x => ['Statut — ' + x.label, x.n])] }; }
    case 'vehicle_costs': { const d = costPerKm(12); return { title: 'Coûts par véhicule (12 mois)', headers: ['Véhicule', 'Type', 'Site', 'Carburant', 'Maintenance', 'Assurance', 'Péages', 'Incidents', 'Amortissement', 'Total', 'Km', '€/km'], rows: d.rows.map(r => [r.plate, E.groupLabel(S.vehicles.fieldMap.type, r.type), r.site, r.fuel, r.maintenance, r.insurance, r.tolls, r.incidents, r.depreciation, r.total, r.km, r.per_km]) }; }
    case 'fuel': return { title: 'Carburant et anomalies (30 jours)', headers: ['Date', 'Véhicule', 'Litres', 'Montant', 'Km', 'L/100', 'Anomalie'], rows: db.all('SELECT * FROM fuel_logs WHERE date>=? ORDER BY date DESC', C.addDays(C.today(), -30)).map(f => [f.date, E.nameOf('vehicles', f.vehicle_id), f.liters, f.amount, f.odometer, f.consumption, f.anomaly || '']) };
    case 'maintenance': return { title: 'Maintenance et échéances', headers: ['Véhicule', 'Opération', 'Prochaine échéance (km)', 'Prochaine échéance (date)', 'État'], rows: db.all("SELECT * FROM maintenance_plans WHERE state IN ('proche','depassee') ORDER BY state DESC").map(p => [E.nameOf('vehicles', p.vehicle_id), p.operation, p.next_km, p.next_date, p.state === 'depassee' ? 'Dépassée' : 'Proche']) };
    case 'driver_ranking': return { title: 'Classement conducteurs', headers: ['Rang', 'Conducteur', 'Site', 'Sécurité', 'Éco-conduite', 'Ponctualité', 'Global'], rows: driverRanking().map(r => [r.rank, r.name, r.site, r.score_safety, r.score_eco, r.score_punctuality, r.global]) };
    case 'compliance': { const a = auditReport(); return { title: 'Alertes et conformité', headers: ['Document', 'Total', 'Valides', 'À renouveler', 'Expirés', 'Taux'], rows: a.byKind.map(k => [k.label, k.n, k.ok, k.soon, k.ko, k.rate + ' %']) }; }
    case 'budget': { const b = budgetFollowUp(); return { title: `Suivi budgétaire ${b.year}`, headers: ['Centre de coût', 'Budget', 'Réalisé', 'Écart', '% consommé', 'Atterrissage', 'État'], rows: b.rows.map(r => [`${r.code} ${r.name}`, r.budget, r.actual, r.gap, r.pct, r.landing, { ok: 'OK', alerte: 'Alerte', depasse: 'Dépassé', sans_budget: 'Sans budget' }[r.state]]) }; }
    case 'tours': return { title: 'Tournées réalisées (7 jours)', headers: ['Tournée', 'Date', 'Conducteur', 'Véhicule', 'Client', 'Km', 'Facture'], rows: db.all("SELECT * FROM tours WHERE status='terminee' AND date>=? ORDER BY date DESC", C.addDays(C.today(), -7)).map(t => [t.ref, t.date, E.nameOf('drivers', t.driver_id), E.nameOf('vehicles', t.vehicle_id), E.nameOf('clients', t.client_id), t.km_actual || t.km_planned, t.invoice_id ? E.nameOf('customer_invoices', t.invoice_id) : '']) };
    default: throw new UserError('Rapport inconnu');
  }
}
function nextRun(freq, from = new Date()) {
  const d = new Date(from); d.setHours(6, 0, 0, 0);
  if (freq === 'weekly') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); }
  else if (freq === 'monthly') { d.setMonth(d.getMonth() + 1, 1); }
  else d.setDate(d.getDate() + 1);
  return `${C.today(d)} 06:00:00`;
}
E.register('scheduled_reports', {
  beforeSave(rec, old) { if (!old || old.frequency !== rec.frequency || !rec.next_run) rec.next_run = nextRun(rec.frequency); },
  actions: { run_now: { label: 'Exécuter maintenant', primary: 1, run(r, ctx) { return runScheduled(r, ctx); } } },
});
function runScheduled(r, ctx) {
  const { render } = require('../services/render');
  const data = reportData(r.report);
  const file = render(data, r.format || 'pdf');
  const name = `${data.title.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_')}_${C.today()}.${r.format || 'pdf'}`;
  const attId = C.addAttachment('scheduled_reports', r.id, { name, mime: file.mime, data: file.buffer }, ctx);
  const mailId = C.sendMail({ to: r.recipients || C.settings().email, subject: `[${C.settings().company_name}] ${r.name}`, body: `Rapport « ${r.name} » généré le ${C.nowIso()}.\n${data.rows.length} ligne(s).`, attachmentName: name });
  const next = nextRun(r.frequency);
  db.update('scheduled_reports', r.id, { last_run: C.nowIso(), next_run: next });
  const st = db.get('outbox', mailId).status;
  return { message: `Rapport généré (${name}) ; e-mail ${st === 'envoye' ? 'envoyé' : 'simulé (SMTP non configuré)'} ; prochaine exécution ${next}`, data: { attachment_id: attId } };
}
function runDueReports() {
  for (const r of db.all('SELECT * FROM scheduled_reports WHERE active=1 AND next_run <= ?', C.nowIso())) { try { runScheduled(r, E.SYSTEM); } catch (e) { console.error('Rapport programmé', r.name, e.message); } }
}

module.exports = { budgetFollowUp, allocate, profitability, costPerKm, driverRanking, driverEvents30, drivingCompliance, auditReport, fleetDashboard, alerts, reportData, runScheduled, runDueReports, nextRun, tourCost };
