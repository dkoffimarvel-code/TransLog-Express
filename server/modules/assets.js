'use strict';
// Immobilisations (§8) et engins de manutention (§9).
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const L = require('../services/ledger');
const { UserError, r2 } = C;

const ACC = { vehicules: ['2182', '28182'], engins: ['2154', '28154'], materiel: ['2154', '28154'], informatique: ['2183', '28183'], batiments: ['2131', '28131'] };
const accOf = a => ACC[a.category] || ACC.materiel;
const daysInYear = y => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);

function degressiveCoef(years) { return years <= 2 ? 1 : years <= 4 ? 1.25 : years <= 6 ? 1.75 : 2.25; }

// Plan d'amortissement complet : [{year, annuity, cumul, nbv}]
function plan(a, untilDate) {
  const value = Number(a.value) || 0, N = Number(a.years) || 1;
  const acq = a.acquisition_date; const y0 = Number(acq.slice(0, 4));
  const rows = []; let cumul = 0;
  if (a.method === 'degressif' && N > 2) {
    const rate = (1 / N) * degressiveCoef(N);
    const months = 12 - Number(acq.slice(5, 7)) + 1;
    for (let k = 0; k < N; k++) {
      const nbv = value - cumul; let ann, mode = 'dégressif';
      if (k === N - 1) { ann = nbv; mode = 'linéaire (solde)'; }
      else {
        const dec = k === 0 ? value * rate * (months / 12) : nbv * rate;
        const lin = k === 0 ? dec : nbv / (N - k);
        if (lin > dec) mode = 'linéaire';
        ann = Math.max(dec, lin);
      }
      ann = r2(Math.min(ann, value - cumul)); cumul = r2(cumul + ann);
      rows.push({ year: y0 + k, annuity: ann, cumul, nbv: r2(value - cumul), mode, rate: r2(rate * 100) });
    }
  } else {
    const annual = value / N;
    const firstDays = C.daysBetween(acq, `${y0}-12-31`) + 1;
    let y = y0;
    while (cumul < value - 0.005 && y < y0 + N + 2) {
      let ann = y === y0 ? annual * firstDays / daysInYear(y0) : annual;
      ann = r2(Math.min(ann, value - cumul));
      if (y === y0 + N && firstDays) ann = r2(value - cumul); // dernière annuité = solde
      cumul = r2(cumul + ann);
      rows.push({ year: y, annuity: ann, cumul, nbv: r2(value - cumul), mode: 'linéaire' });
      y++;
    }
  }
  if (untilDate) {
    // Plan arrêté à une date (cession) : annuité de l'année au prorata
    const yU = Number(untilDate.slice(0, 4));
    const out = rows.filter(r => r.year < yU);
    const cur = rows.find(r => r.year === yU);
    if (cur) {
      const start = yU === y0 ? acq : `${yU}-01-01`;
      const span = C.daysBetween(start, `${yU}-12-31`) + 1;
      const used = C.daysBetween(start, untilDate) + 1;
      const ann = r2(cur.annuity * Math.min(1, used / span));
      const cumul2 = r2((out.length ? out[out.length - 1].cumul : 0) + ann);
      out.push({ year: yU, annuity: ann, cumul: cumul2, nbv: r2(value - cumul2), mode: 'prorata cession' });
    }
    return out;
  }
  return rows;
}
const posted = (assetId, year) => r2(db.val(`SELECT COALESCE(SUM(amount),0) FROM asset_postings WHERE asset_id=? ${year ? 'AND year=?' : ''}`, assetId, ...(year ? [year] : [])));

E.register('assets', {
  beforeSave(rec) {
    if (rec.vehicle_id && !rec.category) rec.category = 'vehicules';
    if (!rec.cost_center_id && rec.vehicle_id) rec.cost_center_id = (db.get('vehicles', rec.vehicle_id) || {}).cost_center_id;
  },
  decorate(o) { o.accumulated = posted(o.id); o.nbv = r2((o.value || 0) - o.accumulated); },
  locked: r => r.status === 'cede',
  actions: {
    dispose: { label: 'Céder / mettre au rebut', danger: 1, when: r => r.status === 'actif', params: [{ name: 'price', label: 'Prix de cession HT (0 = mise au rebut)', type: 'money' }, { name: 'date', label: 'Date de cession', type: 'date', default: 'today' }],
      run(a, ctx, p) { return dispose(a, ctx, p); } },
  },
});

function closeYear(year, preview, ctx) {
  year = Number(year);
  const lines = [];
  for (const a of db.all("SELECT * FROM assets WHERE acquisition_date <= ? AND (status='actif' OR (disposal_date IS NOT NULL AND disposal_date > ?))", `${year}-12-31`, `${year}-12-31`)) {
    const row = plan(a).find(r => r.year === year);
    if (!row) continue;
    const already = posted(a.id, year);
    const amount = r2(row.annuity - already);
    if (amount <= 0.004) continue;
    lines.push({ asset_id: a.id, ref: a.ref, name: a.name, category: a.category, cost_center_id: a.cost_center_id, cost_center: E.nameOf('cost_centers', a.cost_center_id), amount, already });
  }
  const total = r2(lines.reduce((s, l) => s + l.amount, 0));
  if (preview) return { year, lines, total };
  if (!lines.length) return { year, lines, total: 0, message: `Aucune dotation à comptabiliser pour ${year} (déjà comptabilisées).` };
  const date = `${year}-12-31`;
  for (const l of lines) {
    const a = db.get('assets', l.asset_id);
    const eid = L.post('IM', date, `Dotation ${year} — ${a.name}`, [{ account: '6811', debit: l.amount, cc: a.cost_center_id }, { account: accOf(a)[1], credit: l.amount }], { model: 'assets', id: a.id });
    db.insert('asset_postings', { asset_id: a.id, year, amount: l.amount, kind: 'dotation', entry_id: eid, ts: C.nowIso() });
    L.analytic({ date, cc: a.cost_center_id, category: 'amortissements', module: 'immobilisations', amount: l.amount, label: `Dotation ${year} ${a.name}`, vehicle_id: a.vehicle_id, equipment_id: a.equipment_id, origin: { model: 'assets', id: a.id } });
  }
  C.audit(ctx, 'action', 'assets', null, `Clôture des amortissements ${year} : ${lines.length} dotation(s), ${C.eur(total)}`);
  return { year, lines, total, message: `${lines.length} dotation(s) comptabilisée(s) pour ${C.eur(total)}` };
}

function dispose(a, ctx, p) {
  const date = p.date ? E.parseDate(p.date) : C.today();
  const price = r2(E.parseNum(p.price) || 0);
  const y = Number(date.slice(0, 4));
  const pl = plan(a, date);
  const target = pl.length ? pl[pl.length - 1].cumul : 0;
  const complement = r2(target - posted(a.id));
  const [immo, amort] = accOf(a);
  if (complement > 0.004) {
    const eid = L.post('IM', date, `Dotation complémentaire (cession) — ${a.name}`, [{ account: '6811', debit: complement, cc: a.cost_center_id }, { account: amort, credit: complement }], { model: 'assets', id: a.id });
    db.insert('asset_postings', { asset_id: a.id, year: y, amount: complement, kind: 'complement', entry_id: eid, ts: C.nowIso() });
    L.analytic({ date, cc: a.cost_center_id, category: 'amortissements', module: 'immobilisations', amount: complement, label: `Dotation complémentaire ${a.name}`, vehicle_id: a.vehicle_id, origin: { model: 'assets', id: a.id } });
  }
  const accumulated = posted(a.id);
  const nbv = r2(a.value - accumulated);
  L.post('IM', date, `Sortie d'actif — ${a.name}`, [{ account: amort, debit: accumulated }, { account: '675', debit: nbv, cc: a.cost_center_id }, { account: immo, credit: a.value }], { model: 'assets', id: a.id });
  if (price > 0) L.post('IM', date, `Produit de cession — ${a.name}`, [{ account: '462', debit: price }, { account: '775', credit: price, cc: a.cost_center_id }], { model: 'assets', id: a.id });
  const result = r2(price - nbv);
  db.update('assets', a.id, { status: 'cede', disposal_date: date, disposal_price: price, disposal_result: result });
  if (a.vehicle_id) { db.update('vehicles', a.vehicle_id, { status: 'inactif' }); C.activity('vehicles', a.vehicle_id, `Véhicule cédé le ${date} (${C.eur(price)}) : sorti de la flotte`, ctx); }
  if (a.equipment_id) db.update('equipment', a.equipment_id, { status: 'reforme' });
  return { message: `Cession comptabilisée : dotation complémentaire ${C.eur(complement)}, VNC ${C.eur(nbv)}, prix ${C.eur(price)} — ${result >= 0 ? 'plus-value' : 'moins-value'} de ${C.eur(Math.abs(result))}` };
}

function register() {
  const rows = db.all('SELECT * FROM assets ORDER BY category, ref').map(a => { const acc = posted(a.id); return { ...a, accumulated: acc, nbv: r2(a.value - acc), vehicle: a.vehicle_id ? E.nameOf('vehicles', a.vehicle_id) : '' }; });
  const groups = {};
  for (const r of rows) { const g = groups[r.category] || (groups[r.category] = { category: r.category, count: 0, value: 0, accumulated: 0, nbv: 0 }); g.count++; g.value = r2(g.value + r.value); g.accumulated = r2(g.accumulated + r.accumulated); g.nbv = r2(g.nbv + r.nbv); }
  const tot = Object.values(groups).reduce((t, g) => ({ value: r2(t.value + g.value), accumulated: r2(t.accumulated + g.accumulated), nbv: r2(t.nbv + g.nbv) }), { value: 0, accumulated: 0, nbv: 0 });
  return { rows, groups: Object.values(groups), totals: tot };
}

// ───────── Engins ─────────
E.register('equipment', {
  beforeSave(rec, old) {
    if (!rec.cost_center_id) rec.cost_center_id = require('./fleet').ccOfSite(rec.site_id);
    if (rec.last_control) rec.next_control = C.addMonths(rec.last_control, rec.control_months || 6);
    const t = C.today();
    rec.control_state = !rec.next_control ? 'ok' : rec.next_control < t ? 'depasse' : rec.next_control <= C.addDays(t, 30) ? 'sous_30' : 'ok';
  },
  afterSave(rec, old, ctx) {
    if (!old && rec.acquisition_value) {
      const id = E.create(E.sys(ctx), 'assets', { name: `Engin ${rec.ref} ${rec.name}`, category: 'engins', value: rec.acquisition_value, acquisition_date: C.today(), years: 5, cost_center_id: rec.cost_center_id, equipment_id: rec.id }, { silent: true });
      C.activity('equipment', rec.id, `Immobilisation ${db.get('assets', id).ref} créée`, ctx);
    }
  },
  decorate(o) {
    const m = C.period();
    o.cost_month = r2(db.val("SELECT COALESCE(SUM(amount),0) FROM analytic_lines WHERE equipment_id=? AND kind='charge' AND date LIKE ?", o.id, m + '%'));
    o.cost_total = r2(db.val("SELECT COALESCE(SUM(amount),0) FROM analytic_lines WHERE equipment_id=? AND kind='charge'", o.id));
  },
});

module.exports = { plan, closeYear, dispose, register, posted, accOf };
