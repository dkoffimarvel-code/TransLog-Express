'use strict';
// Comptabilité & finance (§7) : facturation des tournées, factures clients et fournisseurs, contrôle à 3 voies,
// règlements, relances, rapprochement bancaire, TVA, grand livre, balance, états financiers, FEC.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const L = require('../services/ledger');
const { UserError, r2 } = C;
const vatRate = () => (Number(C.settings().vat_rate) || 20) / 100;

// ───────── Factures clients ─────────
function invTotals(id) {
  const ht = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM customer_invoice_lines WHERE invoice_id=?', id));
  // Les débours (droits et taxes avancés pour le compte du client) ne supportent pas la TVA
  const disb = r2(db.val('SELECT COALESCE(SUM(amount),0) FROM customer_invoice_lines WHERE invoice_id=? AND COALESCE(disbursement,0)=1', id));
  const tva = r2((ht - disb) * vatRate());
  db.update('customer_invoices', id, { total_ht: ht, tva, total_ttc: r2(ht + tva) });
}
E.register('customer_invoice_lines', {
  beforeSave(rec) { rec.amount = r2((rec.qty ?? 1) * (rec.unit_price || 0)); },
  afterSave(rec) { invTotals(rec.invoice_id); },
  beforeDelete(rec) { const inv = db.get('customer_invoices', rec.invoice_id); if (inv && inv.status !== 'brouillon') throw new UserError('Facture émise : modification impossible.'); if (rec.tour_id) db.update('tours', rec.tour_id, { invoice_id: null }); setImmediate(() => invTotals(rec.invoice_id)); },
});
E.register('customer_invoices', {
  locked: r => r.status !== 'brouillon',
  beforeSave(rec) {
    if (!rec.date) rec.date = C.today();
    const cl = db.get('clients', rec.client_id);
    rec.due_date = C.addDays(rec.date, (cl && cl.payment_days) || C.settings().customer_payment_days || 30);
  },
  decorate(o) { o.remaining = r2((o.total_ttc || 0) - (o.paid || 0)); },
  beforeDelete(rec) { db.run('UPDATE tours SET invoice_id=NULL, revenue=NULL WHERE invoice_id=?', rec.id); },
  actions: {
    issue: { label: 'Émettre (comptabiliser)', primary: 1, when: r => r.status === 'brouillon', run(r, ctx) { return issueInvoice(r, ctx); } },
    pay: { label: 'Enregistrer un règlement', primary: 1, when: r => ['emise', 'partielle'].includes(r.status),
      params: [{ name: 'amount', label: 'Montant', type: 'money', default: 'remaining' }, { name: 'date', label: 'Date', type: 'date', default: 'today' }, { name: 'method', label: 'Mode', type: 'sel', options: [['virement', 'Virement'], ['cheque', 'Chèque'], ['prelevement', 'Prélèvement']] }],
      run(r, ctx, p) { return customerPayment(r, ctx, p); } },
    remind: { label: 'Relancer le client', when: r => ['emise', 'partielle'].includes(r.status) && r.due_date < C.today(), run(r, ctx) { return remind(r, ctx); } },
    credit_note: { label: 'Annuler (avoir)', danger: 1, confirm: 'Annuler cette facture par un avoir (contre-passation) ?', when: r => r.status === 'emise' && !r.paid, run(r, ctx) {
      const e = db.one("SELECT * FROM journal_entries WHERE origin_model='customer_invoices' AND origin_id=? AND journal='VT' ORDER BY id LIMIT 1", r.id);
      if (e) L.post('VT', C.today(), `Avoir sur ${r.ref}`, db.all('SELECT * FROM journal_lines WHERE entry_id=?', e.id).map(l => ({ account: l.account, debit: l.credit, credit: l.debit, cc: l.cost_center_id, partner: l.partner })), { model: 'customer_invoices', id: r.id });
      for (const a of db.all("SELECT * FROM analytic_lines WHERE origin_model='customer_invoices' AND origin_id=?", r.id)) L.analytic({ ...a, cc: a.cost_center_id, amount: -a.amount, origin: { model: 'customer_invoices', id: r.id }, label: 'Avoir ' + r.ref });
      db.run('UPDATE tours SET invoice_id=NULL, revenue=NULL WHERE invoice_id=?', r.id);
      db.update('customer_invoices', r.id, { status: 'annulee' });
      return { message: 'Facture annulée par avoir ; tournées de nouveau facturables' };
    } },
  },
});

function issueInvoice(r, ctx) {
  invTotals(r.id);
  const inv = db.get('customer_invoices', r.id);
  if (!inv.total_ht) throw new UserError('Facture sans montant.');
  const cl = db.get('clients', inv.client_id);
  const allLines = db.all('SELECT * FROM customer_invoice_lines WHERE invoice_id=?', r.id);
  const lines = allLines.filter(l => !l.disbursement);
  const disb = r2(allLines.filter(l => l.disbursement).reduce((a, l) => a + l.amount, 0));
  const prodHt = r2(inv.total_ht - disb);
  const tourIds = [...new Set(lines.filter(l => l.tour_id).map(l => l.tour_id))];
  // Répartition du produit par tournée (les lignes sans tournée — forfait — sont réparties au prorata)
  const free = r2(lines.filter(l => !l.tour_id).reduce((a, l) => a + l.amount, 0));
  const share = {};
  for (const l of lines.filter(x => x.tour_id)) share[l.tour_id] = r2((share[l.tour_id] || 0) + l.amount);
  if (free && tourIds.length) tourIds.forEach(t => { share[t] = r2(share[t] + free / tourIds.length); });
  const credit = [];
  if (tourIds.length) {
    const byCc = {};
    for (const t of tourIds) { const tr = db.get('tours', t); byCc[tr.cost_center_id || inv.cost_center_id || 0] = r2((byCc[tr.cost_center_id || inv.cost_center_id || 0] || 0) + share[t]); }
    for (const [cc, amt] of Object.entries(byCc)) credit.push({ account: '706', credit: amt, cc: Number(cc) || null, label: `${inv.ref} ${cl.name}` });
  } else credit.push({ account: '706', credit: prodHt, cc: inv.cost_center_id, label: `${inv.ref} ${cl.name}` });
  const sumC = r2(credit.reduce((a, c) => a + c.credit, 0));
  if (Math.abs(sumC - prodHt) > 0) credit[credit.length - 1].credit = r2(credit[credit.length - 1].credit + prodHt - sumC);
  if (disb) credit.push({ account: '4672', credit: disb, partner: cl.code, label: `Débours ${inv.ref} ${cl.name}` });
  L.post('VT', inv.date, `Facture ${inv.ref} — ${cl.name}`, [
    { account: '411', debit: inv.total_ttc, partner: cl.code, label: `${inv.ref} ${cl.name}` },
    ...credit,
    { account: '44571', credit: inv.tva, label: `TVA ${inv.ref}` },
  ], { model: 'customer_invoices', id: inv.id }, inv.ref);
  for (const t of tourIds) {
    const tr = db.get('tours', t);
    db.update('tours', t, { revenue: share[t], invoice_id: inv.id });
    L.analytic({ date: inv.date, cc: tr.cost_center_id, category: 'ventes', kind: 'produit', module: 'ventes', amount: share[t], label: `${inv.ref} — ${tr.ref}`, vehicle_id: tr.vehicle_id, driver_id: tr.driver_id, tour_id: t, origin: { model: 'customer_invoices', id: inv.id } });
  }
  if (!tourIds.length) L.analytic({ date: inv.date, cc: inv.cost_center_id, category: 'ventes', kind: 'produit', module: 'ventes', amount: inv.total_ht, label: inv.ref, origin: { model: 'customer_invoices', id: inv.id } });
  db.update('customer_invoices', inv.id, { status: 'emise' });
  C.sendMail({ to: cl.email, subject: `Facture ${inv.ref} — ${C.settings().company_name}`, body: `Bonjour,\n\nVeuillez trouver ci-joint notre facture ${inv.ref} d'un montant de ${C.eur(inv.total_ttc)} TTC, payable au plus tard le ${inv.due_date}.\n\nCordialement,\n${C.settings().company_name}`, attachmentName: `${inv.ref}.pdf` });
  return { message: `Facture émise et comptabilisée (journal VT) — ${C.eur(inv.total_ttc)} TTC ; e-mail placé dans la boîte d'envoi` };
}

function customerPayment(r, ctx, p) {
  const inv = db.get('customer_invoices', r.id);
  const remaining = r2(inv.total_ttc - (inv.paid || 0));
  const amount = p.amount != null && p.amount !== '' ? r2(E.parseNum(p.amount)) : remaining;
  if (amount <= 0) throw new UserError('Montant invalide.');
  if (amount > remaining + 0.01) throw new UserError(`Le montant dépasse le reste dû (${C.eur(remaining)}).`);
  const date = p.date ? E.parseDate(p.date) : C.today();
  const cl = db.get('clients', inv.client_id);
  const eid = L.post('BQ', date, `Règlement ${inv.ref} — ${cl.name}`, [{ account: '512', debit: amount }, { account: '411', credit: amount, partner: cl.code }], { model: 'customer_invoices', id: inv.id });
  const pid = db.insert('payments', { ref: C.nextRef('RG'), kind: 'client', invoice_id: inv.id, partner: cl.name, date, amount, method: p.method || 'virement', reconciled: p.reconciled ? 1 : 0, created_at: C.nowIso() });
  const paid = r2((inv.paid || 0) + amount);
  db.update('customer_invoices', inv.id, { paid, status: paid >= inv.total_ttc - 0.009 ? 'payee' : 'partielle' });
  return { message: `Règlement de ${C.eur(amount)} enregistré (écriture BQ 512 / 411) — ${paid >= inv.total_ttc - 0.009 ? 'facture payée' : 'reste dû ' + C.eur(inv.total_ttc - paid)}`, data: { payment_id: pid, entry_id: eid } };
}

function remind(r, ctx) {
  const inv = db.get('customer_invoices', r.id);
  const cl = db.get('clients', inv.client_id);
  const lvl = (inv.reminder_level || 0) + 1;
  db.update('customer_invoices', inv.id, { reminder_level: lvl });
  C.sendMail({ to: cl.email, subject: `Relance n°${lvl} — facture ${inv.ref}`, body: `Bonjour,\n\nSauf erreur de notre part, la facture ${inv.ref} échue le ${inv.due_date} reste due pour ${C.eur(inv.total_ttc - (inv.paid || 0))}.\nMerci de procéder à son règlement.\n\n${C.settings().company_name}` });
  return { message: `Relance de niveau ${lvl} envoyée à ${cl.name}` };
}

// ───────── Facturation des tournées ─────────
function tourPrice(t, ct) {
  const stops = db.val('SELECT COUNT(*) FROM tour_stops WHERE tour_id=?', t.id);
  const supp = (ct.stop_price || 0) * stops;
  if (ct.mode === 'km') return { amount: r2((ct.price || 0) * (t.km_actual || t.km_planned || 0) + supp), stops, label: `Tournée ${t.ref} du ${t.date} — ${t.km_actual || t.km_planned || 0} km × ${ct.price} €${stops ? ` + ${stops} points` : ''}` };
  if (ct.mode === 'tournee') return { amount: r2((ct.price || 0) + supp), stops, label: `Tournée ${t.ref} du ${t.date}${stops && ct.stop_price ? ` + ${stops} points × ${ct.stop_price} €` : ''}` };
  return { amount: r2(supp), stops, label: `Tournée ${t.ref} du ${t.date} — supplément ${stops} points` };
}
function billableTours(upTo) {
  const rows = db.all("SELECT t.* FROM tours t WHERE t.status='terminee' AND t.invoice_id IS NULL AND t.date<=? AND t.contract_id IS NOT NULL ORDER BY t.client_id, t.date", upTo);
  return rows.map(t => {
    const ct = db.get('contracts', t.contract_id);
    const p = tourPrice(t, ct);
    return { id: t.id, ref: t.ref, date: t.date, client_id: t.client_id, client: E.nameOf('clients', t.client_id), contract_id: ct.id, contract: ct.ref, mode: ct.mode, km: t.km_actual || t.km_planned, stops: p.stops, amount: p.amount };
  });
}
function billingSummary(upTo) {
  const tours = billableTours(upTo);
  const groups = {};
  for (const t of tours) {
    const k = `${t.client_id}|${t.contract_id}`;
    const g = groups[k] || (groups[k] = { client_id: t.client_id, client: t.client, contract_id: t.contract_id, contract: t.contract, mode: t.mode, tours: 0, amount: 0, months: new Set() });
    g.tours++; g.amount = r2(g.amount + t.amount); g.months.add(t.date.slice(0, 7));
  }
  return { tours, groups: Object.values(groups).map(g => { const ct = db.get('contracts', g.contract_id); if (g.mode === 'forfait') g.amount = r2(g.amount + g.months.size * (ct.price || 0)); return { ...g, months: [...g.months] }; }) };
}
function generateInvoices(upTo, ctx, clientIds) {
  const { tours } = billingSummary(upTo);
  const sel = tours.filter(t => !clientIds || clientIds.map(Number).includes(t.client_id));
  const groups = {};
  for (const t of sel) (groups[`${t.client_id}|${t.contract_id}`] = groups[`${t.client_id}|${t.contract_id}`] || []).push(t);
  const refs = [];
  for (const list of Object.values(groups)) {
    const ct = db.get('contracts', list[0].contract_id);
    const dates = list.map(t => t.date).sort();
    const firstTour = db.get('tours', list[0].id);
    const invId = E.create(E.sys(ctx), 'customer_invoices', { client_id: ct.client_id, contract_id: ct.id, date: C.today(), period_start: dates[0], period_end: dates[dates.length - 1], cost_center_id: firstTour.cost_center_id }, { silent: true });
    if (ct.mode === 'forfait') for (const m of [...new Set(dates.map(d => d.slice(0, 7)))]) db.insert('customer_invoice_lines', { invoice_id: invId, label: `Forfait mensuel ${m} — ${ct.name || ct.ref}`, qty: 1, unit_price: ct.price, amount: r2(ct.price), created_at: C.nowIso() });
    for (const t of list) {
      const tr = db.get('tours', t.id);
      const p = tourPrice(tr, ct);
      db.insert('customer_invoice_lines', { invoice_id: invId, label: p.label, qty: 1, unit_price: p.amount, amount: p.amount, tour_id: t.id, created_at: C.nowIso() });
      db.update('tours', t.id, { invoice_id: invId });
    }
    invTotals(invId);
    const inv = db.get('customer_invoices', invId);
    C.activity('customer_invoices', invId, `Générée par la facturation des tournées (${list.length} tournée(s))`, ctx);
    refs.push(inv.ref);
  }
  C.audit(ctx, 'action', 'customer_invoices', null, `Facturation des tournées jusqu'au ${upTo} : ${refs.join(', ')}`);
  return { message: `${refs.length} facture(s) brouillon créée(s)${refs.length ? ' : ' + refs.join(', ') : ''}`, refs };
}

// ───────── Factures fournisseurs & contrôle à 3 voies ─────────
function threeWay(inv) {
  if (!inv.order_id) return { status: 'na', detail: 'Facture sans commande : pas de contrôle à 3 voies (frais généraux).' };
  const lines = db.all('SELECT * FROM purchase_order_lines WHERE order_id=?', inv.order_id);
  const ordered = r2(lines.reduce((a, l) => a + l.qty * l.price, 0));
  const received = r2(lines.reduce((a, l) => a + (l.qty_received || 0) * l.price, 0));
  const others = r2(db.val("SELECT COALESCE(SUM(total_ht),0) FROM supplier_invoices WHERE order_id=? AND id<>? AND status<>'brouillon'", inv.order_id, inv.id || 0));
  const invoiced = r2(others + (inv.total_ht || 0));
  const tol = (Number(C.settings().three_way_tolerance_pct) || 1) / 100;
  const gap = r2(invoiced - received);
  const ok = received > 0 && Math.abs(gap) <= received * tol + 0.005;
  const pct = received ? r2((gap / received) * 100) : 100;
  const detail = `Commandé : ${C.eur(ordered)} HT — Reçu : ${C.eur(received)} HT — Facturé : ${C.eur(invoiced)} HT${others ? ` (dont ${C.eur(others)} déjà facturés)` : ''} — Écart : ${C.eur(gap)} (${pct} %) ; tolérance ${tol * 100} %.${ok ? ' Conforme.' : received ? ' Écart détecté.' : ' Aucune réception validée.'}`;
  return { status: ok ? 'conforme' : 'ecart', detail };
}
E.register('supplier_invoices', {
  locked: r => ['validee', 'payee'].includes(r.status),
  beforeSave(rec, old) {
    if (!rec.date) rec.date = C.today();
    const sup = db.get('suppliers', rec.supplier_id);
    rec.due_date = C.addDays(rec.date, (sup && sup.payment_days) || 45);
    rec.tva = r2((rec.total_ht || 0) * vatRate());
    rec.total_ttc = r2((rec.total_ht || 0) + rec.tva);
    if (rec.order_id) { const po = db.get('purchase_orders', rec.order_id); if (po && !rec.cost_center_id) rec.cost_center_id = po.cost_center_id; if (po && po.supplier_id !== rec.supplier_id) throw new UserError('La commande rattachée appartient à un autre fournisseur.'); }
    if (!['validee', 'payee'].includes(rec.status)) {
      const tw = threeWay(rec);
      rec.three_way = tw.status; rec.three_way_detail = tw.detail;
      rec.status = tw.status === 'ecart' ? 'bloquee' : 'a_valider';
    }
  },
  actions: {
    check: { label: 'Contrôle commande / réception / facture', when: r => ['a_valider', 'bloquee'].includes(r.status), run(r) {
      const tw = threeWay(r); db.update('supplier_invoices', r.id, { three_way: tw.status, three_way_detail: tw.detail, status: tw.status === 'ecart' ? 'bloquee' : 'a_valider' });
      return { message: tw.detail };
    } },
    validate: { label: 'Valider (comptabiliser)', primary: 1, right: 'validate_supplier_invoice', when: r => ['a_valider', 'bloquee'].includes(r.status), run(r, ctx) {
      const sup = db.get('suppliers', r.supplier_id);
      L.post('AC', r.date, `Facture ${r.number || r.ref} — ${sup.name}`, [
        { account: r.account || '6063', debit: r.total_ht, cc: r.cost_center_id },
        { account: r.is_asset ? '44562' : '44566', debit: r.tva },
        { account: r.is_asset ? '404' : '401', credit: r.total_ttc, partner: sup.code },
      ], { model: 'supplier_invoices', id: r.id });
      if (!r.is_asset) L.analytic({ date: r.date, cc: r.cost_center_id, category: 'achats', module: 'achats', amount: r.total_ht, label: `${r.ref} ${sup.name}`, origin: { model: 'supplier_invoices', id: r.id } });
      db.update('supplier_invoices', r.id, { status: 'validee', validated_by: `${ctx.user.name} le ${C.nowIso()}` });
      return { message: `Facture validée et comptabilisée (journal AC)${r.status === 'bloquee' ? ' malgré l\'écart, en connaissance de cause' : ''}` };
    } },
    pay: { label: 'Enregistrer le paiement', primary: 1, right: 'validate_supplier_invoice', when: r => r.status === 'validee', params: [{ name: 'date', label: 'Date', type: 'date', default: 'today' }], run(r, ctx, p) {
      const sup = db.get('suppliers', r.supplier_id);
      const date = p.date ? E.parseDate(p.date) : C.today();
      L.post('BQ', date, `Paiement ${r.ref} — ${sup.name}`, [{ account: r.is_asset ? '404' : '401', debit: r.total_ttc, partner: sup.code }, { account: '512', credit: r.total_ttc }], { model: 'supplier_invoices', id: r.id });
      db.insert('payments', { ref: C.nextRef('RG'), kind: 'supplier', invoice_id: r.id, partner: sup.name, date, amount: -r.total_ttc, method: 'virement', reconciled: 0, created_at: C.nowIso() });
      db.update('supplier_invoices', r.id, { status: 'payee', paid: r.total_ttc });
      return { message: `Paiement de ${C.eur(r.total_ttc)} enregistré (écriture BQ 401 / 512)` };
    } },
  },
});

// ───────── Balance âgée ─────────
function agedBalance() {
  const t = C.today();
  const rows = db.all("SELECT * FROM customer_invoices WHERE status IN ('emise','partielle') ORDER BY due_date").map(i => {
    const rest = r2(i.total_ttc - (i.paid || 0)); const late = C.daysBetween(i.due_date, t);
    const bucket = late <= 0 ? 'non_echu' : late <= 30 ? 'b30' : late <= 60 ? 'b60' : late <= 90 ? 'b90' : 'b90p';
    return { id: i.id, ref: i.ref, client_id: i.client_id, client: E.nameOf('clients', i.client_id), date: i.date, due_date: i.due_date, remaining: rest, late: Math.max(0, late), bucket, reminder_level: i.reminder_level || 0 };
  });
  const byClient = {};
  for (const r of rows) { const c = byClient[r.client_id] || (byClient[r.client_id] = { client: r.client, non_echu: 0, b30: 0, b60: 0, b90: 0, b90p: 0, total: 0 }); c[r.bucket] = r2(c[r.bucket] + r.remaining); c.total = r2(c.total + r.remaining); }
  const totals = { non_echu: 0, b30: 0, b60: 0, b90: 0, b90p: 0, total: 0 };
  for (const c of Object.values(byClient)) for (const k of Object.keys(totals)) totals[k] = r2(totals[k] + c[k]);
  return { invoices: rows, clients: Object.values(byClient), totals };
}

// ───────── Rapprochement bancaire ─────────
function importStatement(csv, ctx) {
  const lines = String(csv).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let n = 0; const errors = [];
  for (const [i, l] of lines.entries()) {
    const parts = l.split(';');
    if (parts.length < 3) { errors.push(`Ligne ${i + 1} : format attendu date;libellé;montant`); continue; }
    if (i === 0 && /date/i.test(parts[0])) continue;
    try {
      const date = E.parseDate(parts[0]); const amount = E.parseNum(parts.slice(2).join(';'));
      db.insert('bank_lines', { date, label: parts[1], amount, matched: 0, created_at: C.nowIso() }); n++;
    } catch (e) { errors.push(`Ligne ${i + 1} : ${e.message}`); }
  }
  C.audit(ctx, 'import', 'bank_lines', null, `Relevé importé : ${n} ligne(s)`);
  return { message: `${n} ligne(s) importée(s)${errors.length ? ` ; ${errors.length} en erreur` : ''}`, errors };
}
function autoReconcile(ctx) {
  let n = 0, inv = 0;
  for (const b of db.all('SELECT * FROM bank_lines WHERE COALESCE(matched,0)=0')) {
    const p = db.one('SELECT * FROM payments WHERE COALESCE(reconciled,0)=0 AND ABS(amount - ?) < 0.005 AND date BETWEEN ? AND ? ORDER BY ABS(date::date - ?::date) LIMIT 1', b.amount, C.addDays(b.date, -7), C.addDays(b.date, 7), b.date);
    if (p) { db.update('payments', p.id, { reconciled: 1 }); db.update('bank_lines', b.id, { matched: 1, payment_id: p.id, note: `Rapproché de ${p.ref} (${p.partner})` }); n++; continue; }
    if (b.amount > 0) {
      const i = db.one("SELECT * FROM customer_invoices WHERE status IN ('emise','partielle') AND ABS((total_ttc - COALESCE(paid,0)) - ?) < 0.005 ORDER BY due_date LIMIT 1", b.amount);
      if (i) { const r = customerPayment(i, ctx, { amount: b.amount, date: b.date, method: 'virement', reconciled: 1 }); db.update('bank_lines', b.id, { matched: 1, payment_id: r.data.payment_id, note: `Encaissement rattaché à ${i.ref}` }); inv++; }
    }
  }
  const rest = db.one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM bank_lines WHERE COALESCE(matched,0)=0');
  return { message: `${n} ligne(s) rapprochée(s) de règlements, ${inv} encaissement(s) rattaché(s) à des factures ; ${rest.n} ligne(s) restent à rapprocher (${C.eur(rest.s)}).` };
}
function manualReconcile(bankId, target, ctx) {
  const b = db.get('bank_lines', bankId); if (!b || b.matched) throw new UserError('Ligne déjà rapprochée ou introuvable.');
  if (target.payment_id) { const p = db.get('payments', target.payment_id); db.update('payments', p.id, { reconciled: 1 }); db.update('bank_lines', b.id, { matched: 1, payment_id: p.id, note: `Rapproché manuellement de ${p.ref}` }); }
  else if (target.invoice_id) { const i = db.get('customer_invoices', target.invoice_id); const r = customerPayment(i, ctx, { amount: b.amount, date: b.date, reconciled: 1 }); db.update('bank_lines', b.id, { matched: 1, payment_id: r.data.payment_id, note: `Rattaché manuellement à ${i.ref}` }); }
  else if (target.account) { L.post('BQ', b.date, b.label, b.amount > 0 ? [{ account: '512', debit: b.amount }, { account: target.account, credit: b.amount }] : [{ account: target.account, debit: -b.amount }, { account: '512', credit: -b.amount }], { model: 'bank_lines', id: b.id }); db.update('bank_lines', b.id, { matched: 1, note: `Comptabilisé en ${target.account}` }); }
  else throw new UserError('Choisir un règlement, une facture ou un compte.');
  C.audit(ctx, 'action', 'bank_lines', bankId, 'Rapprochement manuel');
  return { message: 'Ligne rapprochée' };
}

// ───────── Grand livre, balance, états ─────────
function trialBalance(from, to) {
  const rows = db.all('SELECT account, SUM(debit) d, SUM(credit) c FROM journal_lines WHERE date BETWEEN ? AND ? GROUP BY account ORDER BY account', from, to);
  const names = Object.fromEntries(db.all('SELECT code, name FROM accounts').map(a => [a.code, a.name]));
  const out = rows.map(r => ({ account: r.account, name: names[r.account] || '', debit: r2(r.d), credit: r2(r.c), balance: r2(r.d - r.c) }));
  const tot = { debit: r2(out.reduce((a, r) => a + r.debit, 0)), credit: r2(out.reduce((a, r) => a + r.credit, 0)) };
  return { rows: out, totals: tot, balanced: Math.abs(tot.debit - tot.credit) < 0.01 };
}
function ledger(account, from, to) {
  const opening = r2(db.val('SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE account=? AND date < ?', account, from));
  let bal = opening;
  const rows = db.all('SELECT l.*, e.ref FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account=? AND l.date BETWEEN ? AND ? ORDER BY l.date, l.id', account, from, to).map(l => { bal = r2(bal + l.debit - l.credit); return { date: l.date, journal: l.journal, ref: l.ref, label: l.label, partner: l.partner, debit: l.debit, credit: l.credit, balance: bal, entry_id: l.entry_id }; });
  const acc = db.one('SELECT * FROM accounts WHERE code=?', account);
  return { account, name: acc ? acc.name : '', opening, rows, closing: bal };
}
function financialStatements(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const bal = Object.fromEntries(db.all('SELECT account, SUM(debit-credit) s FROM journal_lines WHERE date <= ? GROUP BY account', to).map(r => [r.account, r2(r.s)]));
  const pl = db.all("SELECT account, SUM(debit-credit) s FROM journal_lines WHERE date BETWEEN ? AND ? AND (account LIKE '6%' OR account LIKE '7%') GROUP BY account ORDER BY account", from, to);
  const names = Object.fromEntries(db.all('SELECT code, name FROM accounts').map(a => [a.code, a.name]));
  const charges = pl.filter(r => r.account[0] === '6').map(r => ({ account: r.account, name: names[r.account] || '', amount: r2(r.s) }));
  const produits = pl.filter(r => r.account[0] === '7').map(r => ({ account: r.account, name: names[r.account] || '', amount: r2(-r.s) }));
  const totalCharges = r2(charges.reduce((a, c) => a + c.amount, 0)), totalProduits = r2(produits.reduce((a, c) => a + c.amount, 0));
  const result = r2(totalProduits - totalCharges);
  // Résultat des exercices antérieurs (classes 6/7 avant l'exercice) en report à nouveau
  const prior = r2(-(db.val("SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE date < ? AND (account LIKE '6%' OR account LIKE '7%')", from) || 0));
  const actif = [], passif = [];
  const add = (arr, label, amount) => { if (Math.abs(amount) > 0.004) arr.push({ label, amount: r2(amount) }); };
  const sumPrefix = p => r2(Object.entries(bal).filter(([a]) => a.startsWith(p)).reduce((s, [, v]) => s + v, 0));
  add(actif, 'Immobilisations brutes (21)', sumPrefix('21'));
  add(actif, 'Amortissements (28)', sumPrefix('28'));
  add(actif, 'Stocks (3)', sumPrefix('3'));
  for (const [a, v] of Object.entries(bal).filter(([a]) => a[0] === '4')) { if (v > 0) add(actif, `${a} ${names[a] || ''}`.trim(), v); else add(passif, `${a} ${names[a] || ''}`.trim(), -v); }
  for (const [a, v] of Object.entries(bal).filter(([a]) => a[0] === '5')) { if (v >= 0) add(actif, `${a} ${names[a] || ''}`.trim(), v); else add(passif, `${a} ${names[a] || ''} (découvert)`, -v); }
  for (const [a, v] of Object.entries(bal).filter(([a]) => a[0] === '1')) add(passif, `${a} ${names[a] || ''}`.trim(), -v);
  add(passif, 'Report à nouveau', prior);
  add(passif, 'Résultat de l\'exercice', result);
  const totalActif = r2(actif.reduce((a, c) => a + c.amount, 0)), totalPassif = r2(passif.reduce((a, c) => a + c.amount, 0));
  return { year, charges, produits, totalCharges, totalProduits, result, actif, passif, totalActif, totalPassif, balanced: Math.abs(totalActif - totalPassif) < 0.05 };
}
function fec(year) {
  const head = 'JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise';
  const jl = { VT: 'Ventes', AC: 'Achats', BQ: 'Banque', PA: 'Paie', OD: 'Opérations diverses', IM: 'Immobilisations' };
  const names = Object.fromEntries(db.all('SELECT code, name FROM accounts').map(a => [a.code, a.name]));
  const d8 = d => String(d || '').replace(/-/g, '').slice(0, 8);
  const num = n => r2(n).toFixed(2).replace('.', ',');
  const clean = s => String(s ?? '').replace(/[|\r\n]/g, ' ');
  const rows = db.all('SELECT l.*, e.ref, e.created_at ec FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.date BETWEEN ? AND ? ORDER BY l.date, e.id, l.id', `${year}-01-01`, `${year}-12-31`);
  const lines = rows.map(r => [r.journal, jl[r.journal] || r.journal, r.ref, d8(r.date), r.account, clean(names[r.account] || r.account), r.partner && /^(401|411|404)/.test(r.account) ? clean(r.partner) : '', r.partner && /^(401|411|404)/.test(r.account) ? clean(r.partner) : '', r.ref, d8(r.date), clean(r.label), num(r.debit), num(r.credit), '', '', d8(r.ec || r.date), '', 'EUR'].join('|'));
  return [head, ...lines].join('\r\n') + '\r\n';
}

// ───────── TVA ─────────
function vatPreview(p) {
  const from = `${p}-01`, to = C.periodEnd(p);
  const s = (acc, sign) => r2(sign * db.val('SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE account=? AND date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.id=journal_lines.entry_id AND e.origin_model=\'vat_returns\')', acc, from, to));
  const collected = s('44571', -1), dedGoods = s('44566', 1), dedAssets = s('44562', 1);
  const deductible = r2(dedGoods + dedAssets);
  const existing = db.one('SELECT * FROM vat_returns WHERE period=?', p);
  return { period: p, collected, deductible_goods: dedGoods, deductible_assets: dedAssets, deductible, due: r2(collected - deductible), declared: !!existing, declaration: existing };
}
function postVat(p, ctx) {
  const v = vatPreview(p);
  if (v.declared) throw new UserError(`La déclaration de TVA de ${p} est déjà comptabilisée.`);
  const date = C.periodEnd(p);
  const id = db.insert('vat_returns', { period: p, collected: v.collected, deductible: v.deductible, due: v.due, posted_at: C.nowIso(), created_at: C.nowIso() });
  const lines = [{ account: '44571', debit: v.collected }, { account: '44566', credit: v.deductible_goods }, { account: '44562', credit: v.deductible_assets }];
  if (v.due >= 0) lines.push({ account: '44551', credit: v.due }); else lines.push({ account: '44567', debit: -v.due });
  L.post('OD', date, `Déclaration de TVA ${p}`, lines, { model: 'vat_returns', id });
  if (v.due > 0) L.post('BQ', C.today() > date ? C.today() : date, `Paiement TVA ${p}`, [{ account: '44551', debit: v.due }, { account: '512', credit: v.due }], { model: 'vat_returns', id });
  C.audit(ctx, 'action', 'vat_returns', id, `Déclaration de TVA ${p} comptabilisée`);
  return { message: `Déclaration de TVA comptabilisée : collectée ${C.eur(v.collected)}, déductible ${C.eur(v.deductible)}, ${v.due >= 0 ? 'à décaisser ' + C.eur(v.due) : 'crédit ' + C.eur(-v.due)}` };
}

function financeDashboard() {
  const y = C.today().slice(0, 4), m = C.period();
  const ca = p => r2(-db.val("SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE account LIKE '706%' AND date LIKE ?", p + '%'));
  const months = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const p = C.period(C.today(d)); months.push({ period: p, produits: r2(-db.val("SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE account LIKE '7%' AND date LIKE ?", p + '%')), charges: r2(db.val("SELECT COALESCE(SUM(debit-credit),0) FROM journal_lines WHERE account LIKE '6%' AND date LIKE ?", p + '%')) }); }
  return { ca_month: ca(m), ca_year: ca(y), treasury: L.balance('512'), receivables: L.balance('411'), payables: r2(-L.balance('401') - L.balance('404')), overdue: r2(db.val("SELECT COALESCE(SUM(total_ttc-COALESCE(paid,0)),0) FROM customer_invoices WHERE status IN ('emise','partielle') AND due_date<?", C.today())), blocked: db.val("SELECT COUNT(*) FROM supplier_invoices WHERE status='bloquee'"), vat: vatPreview(C.prevPeriod()), months };
}

module.exports = { billableTours, billingSummary, generateInvoices, agedBalance, importStatement, autoReconcile, manualReconcile, trialBalance, ledger, financialStatements, fec, vatPreview, postVat, financeDashboard, threeWay, customerPayment, issueInvoice };
