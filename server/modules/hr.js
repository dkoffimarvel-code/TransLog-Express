'use strict';
// RH (§10), paie (§11) et notes de frais (§12).
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const L = require('../services/ledger');
const { UserError, r2 } = C;
const frNum = n => String(r2(n)).replace('.', ',');

// ───────── Salariés ─────────
E.register('employees', {
  beforeSave(rec, old) {
    if (!rec.matricule) rec.matricule = 'M' + C.nextRef('MAT').slice(-5);
    rec.full_name = `${rec.first_name || ''} ${String(rec.last_name || '').toUpperCase()}`.trim();
    if (!rec.cost_center_id || (old && old.site_id !== rec.site_id && old.cost_center_id === require('./fleet').ccOfSite(old.site_id))) rec.cost_center_id = require('./fleet').ccOfSite(rec.site_id);
  },
  afterSave(rec, old, ctx) {
    if (old && rec.driver_id && (rec.full_name !== old.full_name || rec.phone !== old.phone)) {
      const d = db.get('drivers', rec.driver_id);
      if (d) db.update('drivers', d.id, { name: `${rec.first_name} ${rec.last_name}`, phone: rec.phone });
    }
  },
});

// ───────── Congés & absences ─────────
E.register('leaves', {
  beforeSave(rec, old) {
    if (rec.date_end < rec.date_start) throw new UserError('La date de fin précède la date de début.');
    rec.days = C.workingDays(rec.date_start, rec.date_end);
    if (!['refusee'].includes(rec.status)) {
      const ov = db.one("SELECT * FROM leaves WHERE employee_id=? AND id<>? AND status NOT IN ('refusee') AND date_start<=? AND date_end>=?", rec.employee_id, rec.id || 0, rec.date_end, rec.date_start);
      if (ov) throw new UserError(`Chevauchement avec une absence existante (du ${ov.date_start} au ${ov.date_end}).`);
    }
  },
  actions: {
    submit: { label: 'Soumettre', primary: 1, when: r => r.status === 'brouillon', run(r) { db.update('leaves', r.id, { status: 'soumise' }); return { message: 'Demande envoyée au valideur' }; } },
    validate: { label: 'Valider', primary: 1, right: 'validate_leave', when: r => r.status === 'soumise', allowed: (r, ctx) => r.employee_id !== ctx.user.employee_id, run(r, ctx) {
      const emp = db.get('employees', r.employee_id);
      if (r.type === 'CP' || r.type === 'RTT') {
        const f = r.type === 'CP' ? 'cp_balance' : 'rtt_balance';
        if ((emp[f] || 0) < r.days) throw new UserError(`Solde ${r.type} insuffisant (${emp[f] || 0} j disponibles pour ${r.days} j demandés).`);
        db.update('employees', emp.id, { [f]: r2(emp[f] - r.days) });
      }
      db.update('leaves', r.id, { status: 'validee', validated_by: `${ctx.user.name} le ${C.nowIso()}` });
      C.activity('employees', emp.id, `Absence ${r.type} du ${r.date_start} au ${r.date_end} validée (${r.days} j)`, ctx);
      return { message: `Absence validée (${r.days} jour(s) ouvré(s))` };
    } },
    refuse: { label: 'Refuser', danger: 1, right: 'validate_leave', when: r => r.status === 'soumise', allowed: (r, ctx) => r.employee_id !== ctx.user.employee_id, run(r, ctx) { db.update('leaves', r.id, { status: 'refusee', validated_by: `${ctx.user.name} le ${C.nowIso()}` }); return { message: 'Absence refusée' }; } },
    cancel: { label: 'Annuler (recréditer)', danger: 1, right: 'validate_leave', when: r => r.status === 'validee', run(r) {
      if (r.type === 'CP' || r.type === 'RTT') { const f = r.type === 'CP' ? 'cp_balance' : 'rtt_balance'; db.run(`UPDATE employees SET ${f}=${f}+? WHERE id=?`, r.days, r.employee_id); }
      db.update('leaves', r.id, { status: 'refusee' }); return { message: 'Absence annulée, solde recrédité' };
    } },
  },
});

function attendance(month, siteId) {
  const from = `${month}-01`, to = C.periodEnd(month);
  const emps = db.all(`SELECT id, full_name, site_id, job FROM employees WHERE active=1 ${siteId ? 'AND site_id=?' : ''} ORDER BY full_name`, ...(siteId ? [siteId] : []));
  const leaves = db.all("SELECT * FROM leaves WHERE status IN ('validee','soumise') AND date_start<=? AND date_end>=?", to, from);
  const days = []; for (let d = from; d <= to; d = C.addDays(d, 1)) days.push({ date: d, weekend: [0, 6].includes(new Date(d + 'T12:00:00').getDay()), holiday: C.holidays(Number(d.slice(0, 4))).has(d) });
  const byEmp = {}; for (const l of leaves) (byEmp[l.employee_id] = byEmp[l.employee_id] || []).push(l);
  return { days, rows: emps.filter(e => byEmp[e.id] || !siteId || true).slice(0, 400).map(e => ({ ...e, leaves: (byEmp[e.id] || []).map(l => ({ type: l.type, status: l.status, from: l.date_start, to: l.date_end, id: l.id })) })) };
}

function orgChart() {
  const emps = db.all('SELECT id, full_name, job, department, manager_id, site_id FROM employees WHERE active=1');
  const sites = Object.fromEntries(db.all('SELECT id, name FROM sites').map(s => [s.id, s.name]));
  const byDept = {};
  for (const e of emps) { const k = `${sites[e.site_id] || '—'} › ${e.department || 'Autres'}`; (byDept[k] = byDept[k] || { name: k, managers: [], count: 0, jobs: {} }); byDept[k].count++; byDept[k].jobs[e.job] = (byDept[k].jobs[e.job] || 0) + 1; if (!e.manager_id || /responsable|directeur|chef/i.test(e.job)) byDept[k].managers.push(e.full_name + ' — ' + e.job); }
  return Object.values(byDept).sort((a, b) => a.name.localeCompare(b.name));
}

// ───────── Formation & recrutement ─────────
E.register('trainings', {
  actions: {
    done: { label: 'Marquer réalisée', primary: 1, when: r => r.status === 'planifiee', run(t, ctx) {
      const parts = db.all('SELECT * FROM training_participants WHERE training_id=?', t.id);
      const sys = E.sys(ctx);
      const exp = C.addDays(t.date, Math.round(365.25 * (t.validity_years || 5)));
      let n = 0;
      if (t.kind !== 'autre') for (const p of parts.filter(x => x.passed)) {
        const emp = db.get('employees', p.employee_id);
        for (const [model, id] of [['employees', emp.id], ...(emp.driver_id ? [['drivers', emp.driver_id]] : [])]) {
          const d = db.one('SELECT * FROM documents WHERE model=? AND record_id=? AND kind=?', model, id, t.kind);
          if (d) E.update(sys, 'documents', d.id, { issue_date: t.date, expiry_date: exp, number: t.name }, { silent: true });
          else E.create(sys, 'documents', { model, record_id: id, kind: t.kind, number: t.name, issue_date: t.date, expiry_date: exp }, { silent: true });
        }
        C.activity('employees', emp.id, `Habilitation ${t.kind.toUpperCase()} obtenue (formation « ${t.name} »), valable jusqu'au ${exp}`, ctx);
        n++;
      }
      db.update('trainings', t.id, { status: 'realisee' });
      if (t.cost) L.analytic({ date: t.date, cc: t.cost_center_id || (parts[0] && db.get('employees', parts[0].employee_id).cost_center_id), category: 'formation', module: 'rh', amount: t.cost, label: `Formation ${t.name}`, origin: { model: 'trainings', id: t.id } });
      return { message: `Formation réalisée : ${n} habilitation(s) mise(s) à jour, valable(s) jusqu'au ${exp}` };
    } },
  },
});
E.register('candidates', {
  actions: {
    hire: { label: 'Embaucher (créer le dossier)', primary: 1, when: r => r.stage === 'proposition', run(c, ctx) {
      const rec = db.get('recruitments', c.recruitment_id);
      const parts = String(c.name).trim().split(/\s+/);
      const empId = E.create(E.sys(ctx), 'employees', { first_name: parts.slice(0, -1).join(' ') || parts[0], last_name: parts[parts.length - 1], job: rec.title, site_id: rec.site_id || db.val('SELECT id FROM sites LIMIT 1'), cost_center_id: rec.cost_center_id, contract_type: rec.contract_type, salary_base: rec.salary || 2100, email: c.email, phone: c.phone, hire_date: C.today() });
      db.update('candidates', c.id, { stage: 'embauche', employee_id: empId });
      const hired = (rec.hired || 0) + 1;
      db.update('recruitments', rec.id, { hired, status: hired >= (rec.positions || 1) ? 'pourvu' : rec.status });
      return { message: `Dossier du personnel créé${hired >= (rec.positions || 1) ? ' ; recrutement pourvu' : ''}`, open: `#/m/employees/${empId}` };
    } },
  },
});

// ───────── Paie ─────────
const SUBJECT = ['prime', 'heures_sup', 'heures_nuit', 'absence'];
E.register('payroll_variables', {
  beforeSave(rec) {
    const s = C.settings();
    const emp = db.get('employees', rec.employee_id);
    if (!rec.cost_center_id && emp) rec.cost_center_id = emp.cost_center_id;
    rec.subject = SUBJECT.includes(rec.kind) ? 1 : 0;
    if ((rec.amount == null || rec.amount === '') && emp) {
      const hourly = (emp.salary_base || 0) / (emp.hours || s.monthly_hours || 151.67);
      if (rec.kind === 'heures_sup') rec.amount = r2((rec.qty || 0) * hourly * (1 + (s.overtime_rate_pct || 25) / 100));
      else if (rec.kind === 'heures_nuit') rec.amount = r2((rec.qty || 0) * hourly * 0.2);
      else if (rec.kind === 'ik') rec.amount = r2((rec.qty || 0) * (s.km_allowance || 0.636));
      else if (rec.kind === 'panier') rec.amount = r2((rec.qty || 1) * 7.3);
      else if (rec.kind === 'absence') rec.amount = r2(-(rec.qty || 0) * hourly * 7);
    }
    if (rec.kind === 'absence' && rec.amount > 0) rec.amount = -rec.amount;
    if (!rec.label) rec.label = E.groupLabel(require('../schema').payroll_variables.fieldMap.kind, rec.kind);
    const run = db.one('SELECT * FROM payroll_runs WHERE period=?', rec.period);
    if (run && run.status !== 'brouillon' && !rec.expense_id) throw new UserError(`La paie de ${rec.period} est validée : saisir l'élément sur le mois suivant.`);
  },
});

function computePayslip(emp, p) {
  const s = C.settings();
  const vars = db.all('SELECT * FROM payroll_variables WHERE employee_id=? AND period=?', emp.id, p);
  const base = r2(emp.salary_base || 0);
  const lines = [{ code: 'BASE', label: 'Salaire de base', amount: base, type: 'gain' }];
  let gross = base;
  for (const v of vars.filter(x => x.subject)) { lines.push({ code: v.kind.toUpperCase(), label: v.label || v.kind, qty: v.qty, amount: r2(v.amount), type: 'gain' }); gross += v.amount || 0; }
  gross = r2(gross);
  const pmss = Number(s.pmss) || 3925;
  const bases = { brut: gross, plafonne: Math.min(gross, pmss), csg: r2(gross * 0.9825) };
  let ee = 0, er = 0, nonDed = 0; const byOrg = {};
  for (const rb of db.all('SELECT * FROM payroll_rubrics WHERE active=1 ORDER BY id')) {
    const b = bases[rb.base] ?? gross;
    const se = r2(b * (rb.rate_employee || 0) / 100), sr = r2(b * (rb.rate_employer || 0) / 100);
    if (!se && !sr) continue;
    lines.push({ code: rb.code, label: rb.name, base: r2(b), rate_employee: rb.rate_employee, employee: se, rate_employer: rb.rate_employer, employer: sr, type: 'cotisation', organism: rb.organism });
    ee += se; er += sr; if (!rb.deductible) nonDed += se;
    const o = byOrg[rb.organism] || (byOrg[rb.organism] = { employee: 0, employer: 0 }); o.employee = r2(o.employee + se); o.employer = r2(o.employer + sr);
  }
  ee = r2(ee); er = r2(er);
  const netSocial = r2(gross - ee);
  const netTaxable = r2(netSocial + nonDed);
  const pas = r2(netTaxable * (Number(s.pas_rate) || 0) / 100);
  const nonSubject = vars.filter(x => !x.subject && x.kind !== 'acompte');
  const ns = r2(nonSubject.reduce((a, v) => a + (v.amount || 0), 0));
  for (const v of nonSubject) lines.push({ code: v.kind.toUpperCase(), label: `${v.label || v.kind} (non soumis)`, amount: r2(v.amount), type: 'non_soumis' });
  const acompte = r2(vars.filter(x => x.kind === 'acompte').reduce((a, v) => a + (v.amount || 0), 0));
  if (acompte) lines.push({ code: 'ACOMPTE', label: 'Acompte versé', amount: -acompte, type: 'retenue' });
  const net = r2(netSocial - pas + ns - acompte);
  const frais = r2(nonSubject.filter(v => v.kind === 'frais').reduce((a, v) => a + v.amount, 0));
  return { base, gross, employee_contrib: ee, employer_contrib: er, net_taxable: netTaxable, pas, non_subject: ns, net_pay: net, employer_cost: r2(gross + er), lines: JSON.stringify({ lines, byOrg, frais, acompte, ikPanier: r2(ns - frais) }) };
}

function calculate(p, ctx) {
  const run = db.one('SELECT * FROM payroll_runs WHERE period=?', p);
  if (run && run.status !== 'brouillon') throw new UserError(`La paie de ${p} est déjà validée.`);
  if (!run) db.run("INSERT INTO payroll_runs (period, status) VALUES (?, 'brouillon')", p);
  let n = 0;
  for (const emp of db.all('SELECT * FROM employees WHERE active=1 AND (hire_date IS NULL OR hire_date <= ?)', C.periodEnd(p))) {
    const res = computePayslip(emp, p);
    const ex = db.one('SELECT id FROM payslips WHERE employee_id=? AND period=?', emp.id, p);
    if (ex) db.update('payslips', ex.id, { ...res, cost_center_id: emp.cost_center_id, status: 'brouillon', updated_at: C.nowIso() });
    else db.insert('payslips', { employee_id: emp.id, period: p, cost_center_id: emp.cost_center_id, status: 'brouillon', ...res, created_at: C.nowIso() });
    n++;
  }
  C.audit(ctx, 'action', 'payslips', null, `Calcul de la paie ${p} : ${n} bulletin(s)`);
  return { message: `${n} bulletin(s) calculé(s) pour ${p}` };
}
E.register('payslips', {
  actions: {
    recalc: { label: 'Recalculer', when: r => r.status === 'brouillon', roles: ['admin', 'rh'], run(ps) { const emp = db.get('employees', ps.employee_id); db.update('payslips', ps.id, computePayslip(emp, ps.period)); return { message: 'Bulletin recalculé avec les rubriques et éléments variables actuels' }; } },
  },
});

function validatePayroll(p, ctx) {
  const run = db.one('SELECT * FROM payroll_runs WHERE period=?', p);
  if (!run) throw new UserError('Calculer d\'abord la paie du mois.');
  if (run.status !== 'brouillon') return { message: `Paie de ${p} déjà validée : aucune écriture supplémentaire.` };
  const slips = db.all("SELECT * FROM payslips WHERE period=? AND status='brouillon'", p);
  if (!slips.length) throw new UserError('Aucun bulletin à valider.');
  const date = C.periodEnd(p);
  const byCc = {};
  const tot = { URSSAF: 0, Retraite: 0, 'Prévoyance': 0, pas: 0 };
  for (const s of slips) {
    const d = JSON.parse(s.lines || '{}');
    const c = byCc[s.cost_center_id || 0] || (byCc[s.cost_center_id || 0] = { gross: 0, er: 0, urssaf: 0, ret: 0, pas: 0, net: 0, ikp: 0, acompte: 0, cost: 0 });
    c.gross += s.gross; c.er += s.employer_contrib; c.pas += s.pas; c.net += s.net_pay - (d.frais || 0); c.ikp += d.ikPanier || 0; c.acompte += d.acompte || 0; c.cost += s.employer_cost;
    for (const [org, v] of Object.entries(d.byOrg || {})) { if (org === 'URSSAF') c.urssaf += v.employee + v.employer; else c.ret += v.employee + v.employer; tot[org] = r2((tot[org] || 0) + v.employee + v.employer); }
    tot.pas = r2(tot.pas + s.pas);
  }
  let first = null;
  for (const [cc, c] of Object.entries(byCc)) {
    const ccId = Number(cc) || null;
    const eid = L.post('PA', date, `Paie ${p} — ${E.nameOf('cost_centers', ccId) || 'sans centre'}`, [
      { account: '641', debit: c.gross, cc: ccId }, { account: '645', debit: c.er, cc: ccId }, { account: '6251', debit: c.ikp, cc: ccId },
      { account: '431', credit: c.urssaf }, { account: '437', credit: c.ret }, { account: '442', credit: c.pas }, { account: '425', credit: c.acompte }, { account: '421', credit: c.net },
    ], { model: 'payroll_runs', id: null });
    first = first || eid;
    L.analytic({ date, cc: ccId, category: 'salaires', module: 'paie', amount: r2(c.cost + c.ikp), label: `Paie ${p}`, origin: { model: 'payroll_runs', id: null } });
  }
  db.run("UPDATE payslips SET status='valide' WHERE period=? AND status='brouillon'", p);
  db.run("UPDATE payroll_runs SET status='valide', entry_id=?, validated_at=? WHERE period=?", first, C.nowIso(), p);
  const [y, m] = p.split('-').map(Number);
  const next = (d) => `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-${d}`;
  for (const [org, day, amt] of [['URSSAF', '15', tot.URSSAF], ['Retraite', '25', r2((tot.Retraite || 0) + (tot['Prévoyance'] || 0))], ['DGFiP — PAS', '15', tot.pas]]) if (amt) db.insert('social_declarations', { organism: org, period: p, due_date: next(day), amount: r2(amt), status: 'a_payer', created_at: C.nowIso() });
  // Notes de frais remboursées via cette paie
  const ndf = db.all("SELECT v.expense_id FROM payroll_variables v WHERE v.period=? AND v.expense_id IS NOT NULL", p);
  for (const n of ndf) db.run("UPDATE expenses SET status='remboursee' WHERE id=? AND status='validee'", n.expense_id);
  C.audit(ctx, 'action', 'payslips', null, `Paie ${p} validée et comptabilisée`);
  return { message: `Paie de ${p} validée : ${slips.length} bulletin(s), écritures PA par centre de coût, échéances URSSAF (le 15) et retraite (le 25) créées${ndf.length ? `, ${ndf.length} note(s) de frais remboursée(s)` : ''}.` };
}
function payPayroll(p, ctx) {
  const run = db.one('SELECT * FROM payroll_runs WHERE period=?', p);
  if (!run || run.status !== 'valide') throw new UserError(run && run.status === 'paye' ? 'Salaires déjà payés.' : 'Valider d\'abord la paie.');
  const slips = db.all("SELECT * FROM payslips WHERE period=? AND status='valide'", p);
  const total = r2(slips.reduce((a, s) => a + s.net_pay, 0));
  const eid = L.post('BQ', C.today() < C.periodEnd(p) ? C.periodEnd(p) : C.today(), `Virement des salaires ${p}`, [{ account: '421', debit: total }, { account: '512', credit: total }], { model: 'payroll_runs', id: null });
  db.run("UPDATE payslips SET status='paye' WHERE period=? AND status='valide'", p);
  db.run("UPDATE payroll_runs SET status='paye', payment_entry_id=?, paid_at=? WHERE period=?", eid, C.nowIso(), p);
  return { message: `Virement groupé de ${C.eur(total)} enregistré (421 / 512) ; ${slips.length} bulletin(s) payé(s)` };
}
E.register('social_declarations', {
  actions: { mark_paid: { label: 'Marquer payé', primary: 1, roles: ['admin', 'rh'], when: r => r.status === 'a_payer', run(d) {
    const acc = d.organism === 'URSSAF' ? '431' : d.organism.startsWith('DGFiP') ? '442' : '437';
    L.post('BQ', C.today(), `Règlement ${d.organism} ${d.period}`, [{ account: acc, debit: d.amount }, { account: '512', credit: d.amount }], { model: 'social_declarations', id: d.id });
    db.update('social_declarations', d.id, { status: 'paye' }); return { message: `Règlement ${d.organism} comptabilisé (${acc} / 512)` };
  } } },
});

function dsn(p) {
  const s = C.settings();
  const siren = String(s.siret).replace(/\s/g, '').slice(0, 9), nic = String(s.siret).replace(/\s/g, '').slice(9);
  const q = v => `'${String(v ?? '').replace(/'/g, ' ')}'`;
  const out = [];
  const w = (k, v) => out.push(`${k},${q(v)}`);
  w('S10.G00.00.001', 'TransLog Express ERP'); w('S10.G00.00.002', 'KODE'); w('S10.G00.00.003', '1.0'); w('S10.G00.00.005', '01'); w('S10.G00.00.006', 'P26V01'); w('S10.G00.00.008', '01');
  w('S10.G00.01.001', siren); w('S10.G00.01.002', nic); w('S10.G00.01.003', s.company_name); w('S10.G00.01.004', s.address);
  w('S20.G00.05.001', '01'); w('S20.G00.05.002', '01'); w('S20.G00.05.003', '11'); w('S20.G00.05.004', '1'); w('S20.G00.05.005', `01${p.slice(5, 7)}${p.slice(0, 4)}`); w('S20.G00.05.007', C.today().replace(/-/g, '').replace(/(\d{4})(\d{2})(\d{2})/, '$3$2$1'));
  w('S21.G00.06.001', siren); w('S21.G00.06.002', nic); w('S21.G00.06.003', '4941A');
  w('S21.G00.11.001', nic); w('S21.G00.11.002', '4941A');
  const slips = db.all("SELECT ps.*, e.last_name, e.first_name, e.ssn, e.matricule, e.birth_date FROM payslips ps JOIN employees e ON e.id=ps.employee_id WHERE ps.period=? AND ps.status IN ('valide','paye')", p);
  for (const sl of slips) {
    const nir = String(C.decrypt(sl.ssn) || '').replace(/\s/g, '');
    w('S21.G00.30.001', nir); w('S21.G00.30.002', sl.last_name); w('S21.G00.30.004', sl.first_name); w('S21.G00.30.019', sl.matricule);
    w('S21.G00.50.001', `${C.periodEnd(p).replace(/(\d{4})-(\d{2})-(\d{2})/, '$3$2$1')}`); w('S21.G00.50.002', sl.net_pay.toFixed(2)); w('S21.G00.50.004', sl.net_taxable.toFixed(2)); w('S21.G00.50.009', sl.pas.toFixed(2));
    w('S21.G00.51.001', `01${p.slice(5, 7)}${p.slice(0, 4)}`); w('S21.G00.51.011', '001'); w('S21.G00.51.013', sl.gross.toFixed(2));
  }
  w('S90.G00.90.001', String(out.length + 2)); w('S90.G00.90.002', '1');
  return out.join('\n') + '\n';
}

function payrollMass(sim = {}) {
  const lastP = db.val("SELECT MAX(period) FROM payslips") || C.period();
  const rows = db.all('SELECT ps.*, e.site_id FROM payslips ps JOIN employees e ON e.id=ps.employee_id WHERE ps.period=?', lastP);
  const bySite = {}, byCc = {};
  for (const r of rows) {
    const s = bySite[r.site_id] || (bySite[r.site_id] = { name: E.nameOf('sites', r.site_id), headcount: 0, gross: 0, cost: 0 });
    s.headcount++; s.gross = r2(s.gross + r.gross); s.cost = r2(s.cost + r.employer_cost);
    const c = byCc[r.cost_center_id] || (byCc[r.cost_center_id] = { name: E.nameOf('cost_centers', r.cost_center_id), headcount: 0, gross: 0, cost: 0 });
    c.headcount++; c.gross = r2(c.gross + r.gross); c.cost = r2(c.cost + r.employer_cost);
  }
  const current = { headcount: rows.length, gross: r2(rows.reduce((a, r) => a + r.gross, 0)), cost: r2(rows.reduce((a, r) => a + r.employer_cost, 0)) };
  const avg = current.headcount ? current.cost / current.headcount : 0;
  const raise = (Number(sim.raise_pct) || 0) / 100, hires = Number(sim.hires) || 0, departures = Number(sim.departures) || 0;
  const projected = r2(current.cost * (1 + raise) + (hires - departures) * avg * (1 + raise));
  const history = db.all('SELECT period, SUM(gross) gross, SUM(employer_contrib) charges, SUM(employer_cost) cost, COUNT(*) n FROM payslips GROUP BY period ORDER BY period DESC LIMIT 12').reverse();
  return { period: lastP, current, bySite: Object.values(bySite), byCc: Object.values(byCc), simulation: { raise_pct: raise * 100, hires, departures, headcount: current.headcount + hires - departures, monthly: projected, annual: r2(projected * 12), gap_monthly: r2(projected - current.cost), gap_annual: r2((projected - current.cost) * 12) }, history };
}

// ───────── Notes de frais ─────────
const EXP_ACC = { peage: '6251P', restauration: '6256', hebergement: '6256', carburant: '6061', autre: '6251' };
E.register('expenses', {
  beforeSave(rec) {
    const s = C.settings();
    const max = Number(s['scale_' + rec.category]);
    rec.scale_check = max && rec.amount > max ? `Dépasse le barème (${frNum(max)} € max)` : 'Conforme';
    if (!rec.cost_center_id) { const emp = db.get('employees', rec.employee_id); rec.cost_center_id = emp && emp.cost_center_id; }
  },
  locked: r => !['brouillon'].includes(r.status),
  actions: {
    submit: { label: 'Soumettre', primary: 1, when: r => r.status === 'brouillon', run(r) { db.update('expenses', r.id, { status: 'soumise' }); return { message: `Note soumise — ${r.scale_check}` }; } },
    validate: { label: 'Valider', primary: 1, right: 'validate_expense', when: r => r.status === 'soumise',
      allowed: (r, ctx) => r.employee_id !== ctx.user.employee_id && (!/^Dépasse/.test(r.scale_check || '') || R.has(ctx.user.role, 'validate_expense_over')),
      run(r, ctx) { return validateExpense(r, ctx); } },
    refuse: { label: 'Refuser', danger: 1, right: 'validate_expense', when: r => r.status === 'soumise', allowed: (r, ctx) => r.employee_id !== ctx.user.employee_id,
      run(r, ctx) { db.update('expenses', r.id, { status: 'refusee', validated_by: ctx.user.name, validated_at: C.nowIso() }); return { message: 'Note refusée' }; } },
    reimburse: { label: 'Rembourser par virement', primary: 1, right: 'reimburse', when: r => r.status === 'validee' && r.reimbursement === 'virement', run(r) {
      const emp = db.get('employees', r.employee_id);
      L.post('BQ', C.today(), `Remboursement ${r.ref} — ${emp.full_name}`, [{ account: '421', debit: r.amount, partner: emp.matricule }, { account: '512', credit: r.amount }], { model: 'expenses', id: r.id });
      db.insert('payments', { ref: C.nextRef('RG'), kind: 'supplier', invoice_id: null, partner: emp.full_name, date: C.today(), amount: -r.amount, method: 'virement', reconciled: 0, created_at: C.nowIso() });
      db.update('expenses', r.id, { status: 'remboursee' }); return { message: `Virement de ${C.eur(r.amount)} enregistré ; note remboursée` };
    } },
  },
});
function validateExpense(r, ctx) {
  // Contrôles serveur (y compris appel direct à l'API)
  if (r.employee_id === ctx.user.employee_id) throw new UserError('Un valideur ne peut pas valider sa propre note.', 403);
  if (/^Dépasse/.test(r.scale_check || '') && !R.has(ctx.user.role, 'validate_expense_over')) throw new UserError('Note hors barème : validation réservée à la direction, aux RH ou à la comptabilité.', 403);
  const emp = db.get('employees', r.employee_id);
  L.post('OD', r.date, `Note de frais ${r.ref} — ${emp.full_name}`, [{ account: EXP_ACC[r.category] || '6251', debit: r.amount, cc: r.cost_center_id }, { account: '421', credit: r.amount, partner: emp.matricule }], { model: 'expenses', id: r.id });
  L.analytic({ date: r.date, cc: r.cost_center_id, category: 'notes_frais', module: 'notes_frais', amount: r.amount, label: `${r.ref} ${emp.full_name}`, origin: { model: 'expenses', id: r.id } });
  db.update('expenses', r.id, { status: 'validee', validated_by: ctx.user.name, validated_at: C.nowIso() });
  let extra = '';
  if (r.reimbursement === 'paie') {
    let p = C.period();
    const run = db.one('SELECT status FROM payroll_runs WHERE period=?', p);
    if (run && run.status !== 'brouillon') p = C.period(C.addMonths(`${p}-15`, 1));
    db.insert('payroll_variables', { employee_id: r.employee_id, period: p, kind: 'frais', qty: 1, amount: r.amount, subject: 0, cost_center_id: r.cost_center_id, expense_id: r.id, label: `Remboursement de frais ${r.ref}`, created_at: C.nowIso() });
    extra = ` ; remboursement ajouté à la paie de ${p}`;
  }
  return { message: `Note validée par ${ctx.user.name} (écriture OD, analytique « notes de frais »)${extra}` };
}
function expenseTracking(year) {
  const y = year || C.today().slice(0, 4);
  const rows = db.all("SELECT * FROM expenses WHERE date LIKE ? AND status IN ('validee','remboursee','soumise')", y + '%');
  const agg = key => { const m = {}; for (const r of rows) { const k = key(r); m[k] = r2((m[k] || 0) + r.amount); } return Object.entries(m).map(([k, v]) => ({ key: k, amount: v })).sort((a, b) => b.amount - a.amount); };
  const cat = require('../schema').expenses.fieldMap.category;
  return { byCc: agg(r => E.nameOf('cost_centers', r.cost_center_id)), byCategory: agg(r => E.groupLabel(cat, r.category)), byEmployee: agg(r => E.nameOf('employees', r.employee_id)).slice(0, 30), total: r2(rows.reduce((a, r) => a + r.amount, 0)) };
}

module.exports = { attendance, orgChart, calculate, computePayslip, validatePayroll, payPayroll, dsn, payrollMass, expenseTracking, validateExpense };
