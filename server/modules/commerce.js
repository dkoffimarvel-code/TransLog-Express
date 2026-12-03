'use strict';
// CRM et Ventes : pistes, opportunités, activités, contacts, catalogue des prestations, devis, commandes clients.
// Flux : piste → client + opportunité → devis → commande → ordre de transport / expédition → facture client (comptabilité).
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const { UserError, r2 } = C;

const vatRate = () => (Number(C.settings().vat_rate) || 20) / 100;
const STAGE_PROBA = { decouverte: 20, proposition: 40, negociation: 70, gagnee: 100, perdue: 0 };

// ───────── Pistes ─────────
function leadScore(r) {
  const pot = Number(r.est_monthly) || 0;
  let s = pot >= 20000 ? 40 : pot >= 5000 ? 25 : pot > 0 ? 10 : 0;
  s += { mixte: 25, logistique: 20, entreposage: 15, transport: 10 }[r.need] || 0;
  s += { recommandation: 20, appel_entrant: 20, salon: 10, site_web: 10, linkedin: 5, prospection: 5 }[r.source] || 0;
  if (r.email || r.phone) s += 10;
  if (r.status === 'contacte') s += 5;
  if (r.status === 'qualifie') s += 10;
  return Math.min(100, s);
}
function nextClientCode() {
  const last = db.all("SELECT code FROM clients WHERE code ~ '^C[0-9]+$'").map(x => Number(x.code.slice(1))).reduce((a, b) => Math.max(a, b), 0);
  return 'C' + String(last + 1).padStart(3, '0');
}
E.register('crm_leads', {
  locked: r => r.status === 'converti',
  beforeSave(rec, old, ctx) { if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name; rec.score = leadScore(rec); },
  actions: {
    contact: { label: 'Marquer contacté', when: r => r.status === 'nouveau', run(r) { db.update('crm_leads', r.id, { status: 'contacte', score: leadScore({ ...r, status: 'contacte' }) }); return { message: 'Piste contactée' }; } },
    qualify: { label: 'Qualifier', primary: 1, when: r => ['nouveau', 'contacte'].includes(r.status), run(r) {
      if (!r.contact_name && !r.email && !r.phone) throw new UserError('Renseigner au moins un contact (nom, e-mail ou téléphone) avant de qualifier la piste.');
      db.update('crm_leads', r.id, { status: 'qualifie', score: leadScore({ ...r, status: 'qualifie' }) }); return { message: 'Piste qualifiée' };
    } },
    convert: { label: 'Convertir en client', primary: 1, when: r => ['contacte', 'qualifie'].includes(r.status),
      confirm: 'Créer le client, son contact et une opportunité à partir de cette piste ?',
      run(r, ctx) {
        const sys = E.sys(ctx);
        let clientId = db.val('SELECT id FROM clients WHERE LOWER(name)=LOWER(?)', r.company);
        if (!clientId) clientId = E.create(sys, 'clients', { code: nextClientCode(), name: r.company, city: r.city, email: r.email, phone: r.phone, payment_days: 30 }, { silent: true });
        if (r.contact_name) E.create(sys, 'crm_contacts', { client_id: clientId, name: r.contact_name, job: r.job, email: r.email, phone: r.phone, is_main: 1 }, { silent: true });
        const oppId = E.create(sys, 'crm_opportunities', { name: `${r.company} — ${E.groupLabel(require('../schema').crm_leads.fieldMap.need, r.need)}`, client_id: clientId, need: r.need, amount: r2((Number(r.est_monthly) || 0) * 12), owner: r.owner, expected_close: C.addDays(C.today(), 45) }, { silent: true });
        db.update('crm_opportunities', oppId, { lead_id: r.id });
        db.update('crm_leads', r.id, { status: 'converti', client_id: clientId });
        db.run('UPDATE crm_activities SET client_id=? WHERE lead_id=? AND client_id IS NULL', clientId, r.id);
        C.activity('clients', clientId, `Client créé depuis la piste ${r.ref}`, ctx);
        const opp = db.get('crm_opportunities', oppId);
        return { message: `Client « ${r.company} » et opportunité ${opp.ref} créés`, open: `#/m/crm_opportunities/${oppId}` };
      } },
    lose: { label: 'Marquer perdue', danger: 1, when: r => !['converti', 'perdu'].includes(r.status),
      params: [{ name: 'reason', label: 'Motif', type: 'sel', req: 1, options: [['prix', 'Prix'], ['concurrent', 'Concurrent retenu'], ['pas_de_besoin', 'Pas de besoin'], ['injoignable', 'Injoignable'], ['autre', 'Autre']] }],
      run(r, ctx, p) { db.update('crm_leads', r.id, { status: 'perdu', lost_reason: p.reason || 'autre' }); return { message: 'Piste perdue' }; } },
  },
});

// ───────── Opportunités ─────────
E.register('crm_opportunities', {
  beforeSave(rec, old, ctx) {
    if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name;
    if (!old || rec.stage !== old.stage || rec.probability == null || rec.probability === '') rec.probability = STAGE_PROBA[rec.stage] ?? rec.probability ?? 20;
    rec.weighted = r2((Number(rec.amount) || 0) * (Number(rec.probability) || 0) / 100);
    if (['gagnee', 'perdue'].includes(rec.stage) && !rec.closed_at) rec.closed_at = C.today();
    if (!['gagnee', 'perdue'].includes(rec.stage)) rec.closed_at = null;
  },
  actions: {
    create_quote: { label: 'Créer un devis', primary: 1, when: r => !['gagnee', 'perdue'].includes(r.stage), run(r, ctx) {
      if (!r.client_id) throw new UserError('Associer un client à l\'opportunité avant de créer un devis.');
      const id = E.create(E.sys(ctx), 'sales_quotes', { client_id: r.client_id, opportunity_id: r.id, owner: r.owner }, { silent: true });
      if (r.stage === 'decouverte') E.update(E.sys(ctx), 'crm_opportunities', r.id, { stage: 'proposition' }, { silent: true });
      return { message: `Devis ${db.get('sales_quotes', id).ref} créé`, open: `#/m/sales_quotes/${id}` };
    } },
    win: { label: 'Marquer gagnée', when: r => !['gagnee', 'perdue'].includes(r.stage), run(r, ctx) {
      if (!r.client_id) throw new UserError('Associer un client à l\'opportunité.');
      E.update(E.sys(ctx), 'crm_opportunities', r.id, { stage: 'gagnee' }, { silent: true }); return { message: 'Opportunité gagnée' };
    } },
    lose: { label: 'Marquer perdue', danger: 1, when: r => !['gagnee', 'perdue'].includes(r.stage),
      params: [{ name: 'reason', label: 'Motif', type: 'sel', req: 1, options: [['prix', 'Prix'], ['concurrent', 'Concurrent retenu'], ['delai', 'Délais'], ['abandon', 'Projet abandonné'], ['autre', 'Autre']] }],
      run(r, ctx, p) { E.update(E.sys(ctx), 'crm_opportunities', r.id, { stage: 'perdue' }, { silent: true }); db.update('crm_opportunities', r.id, { lost_reason: p.reason || 'autre' }); return { message: 'Opportunité perdue' }; } },
    reopen: { label: 'Rouvrir', when: r => ['gagnee', 'perdue'].includes(r.stage), run(r, ctx) { E.update(E.sys(ctx), 'crm_opportunities', r.id, { stage: 'negociation' }, { silent: true }); db.update('crm_opportunities', r.id, { lost_reason: null }); return { message: 'Opportunité rouverte' }; } },
  },
});

// ───────── Activités & contacts ─────────
E.register('crm_activities', {
  beforeSave(rec, old, ctx) {
    if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name;
    if (rec.done && !rec.done_at) rec.done_at = C.nowIso();
    if (!rec.done) rec.done_at = null;
    if (!rec.client_id && rec.opportunity_id) { const o = db.get('crm_opportunities', rec.opportunity_id); if (o) rec.client_id = o.client_id; }
  },
  actions: {
    mark_done: { label: 'Marquer comme fait', primary: 1, when: r => !r.done, params: [{ name: 'notes', label: 'Compte rendu', type: 'longtext' }],
      run(r, ctx, p) { db.update('crm_activities', r.id, { done: 1, done_at: C.nowIso(), notes: p.notes ? [r.notes, p.notes].filter(Boolean).join('\n') : r.notes }); return { message: 'Activité terminée' }; } },
  },
});
E.register('crm_contacts', {
  afterSave(rec) { if (rec.is_main) db.run('UPDATE crm_contacts SET is_main=0 WHERE client_id=? AND id<>?', rec.client_id, rec.id); },
});

// ───────── Lignes de vente (devis et commandes) ─────────
function lineBeforeSave(rec) {
  const sv = rec.service_id ? db.get('services', rec.service_id) : null;
  if (sv) {
    if (!rec.label) rec.label = sv.name;
    if (rec.unit_price == null || rec.unit_price === '') rec.unit_price = sv.price;
    rec.unit = E.groupLabel(require('../schema').services.fieldMap.unit, sv.unit);
  }
  if (!rec.label) throw new UserError('Choisir une prestation ou saisir une désignation.');
  const d = Math.min(100, Math.max(0, Number(rec.discount) || 0));
  rec.discount = d;
  rec.amount = r2((Number(rec.qty ?? 1) || 0) * (Number(rec.unit_price) || 0) * (1 - d / 100));
}
function docTotals(table, linesTable, fk, id) {
  const ht = r2(db.val(`SELECT COALESCE(SUM(amount),0) FROM ${linesTable} WHERE ${fk}=?`, id));
  const tva = r2(ht * vatRate());
  db.update(table, id, { total_ht: ht, tva, total_ttc: r2(ht + tva) });
}
const lockedParent = (table, statusOk) => rec => { const p = db.get(table, rec.quote_id || rec.order_id); if (p && !statusOk.includes(p.status)) throw new UserError('Document confirmé : les lignes ne sont plus modifiables.'); };
E.register('sales_quote_lines', {
  beforeSave(rec) { lockedParent('sales_quotes', ['brouillon'])(rec); lineBeforeSave(rec); },
  afterSave(rec) { docTotals('sales_quotes', 'sales_quote_lines', 'quote_id', rec.quote_id); },
  beforeDelete(rec) { lockedParent('sales_quotes', ['brouillon'])(rec); },
  afterDelete(rec) { docTotals('sales_quotes', 'sales_quote_lines', 'quote_id', rec.quote_id); },
});
E.register('sales_order_lines', {
  beforeSave(rec) { lockedParent('sales_orders', ['brouillon'])(rec); lineBeforeSave(rec); },
  afterSave(rec) { docTotals('sales_orders', 'sales_order_lines', 'order_id', rec.order_id); },
  beforeDelete(rec) { lockedParent('sales_orders', ['brouillon'])(rec); },
  afterDelete(rec) { docTotals('sales_orders', 'sales_order_lines', 'order_id', rec.order_id); },
});

// ───────── Devis ─────────
E.register('sales_quotes', {
  locked: r => r.status !== 'brouillon',
  beforeSave(rec, old, ctx) {
    if (!rec.date) rec.date = C.today();
    if (!rec.valid_until) rec.valid_until = C.addDays(rec.date, 30);
    if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name;
    if (!rec.cost_center_id) { const c = db.one("SELECT id FROM cost_centers WHERE type='exploitation' ORDER BY id LIMIT 1"); if (c) rec.cost_center_id = c.id; }
  },
  actions: {
    send: { label: 'Envoyer au client', primary: 1, when: r => r.status === 'brouillon', run(r) {
      docTotals('sales_quotes', 'sales_quote_lines', 'quote_id', r.id);
      const q = db.get('sales_quotes', r.id);
      if (!q.total_ht) throw new UserError('Devis sans ligne.');
      const cl = db.get('clients', q.client_id);
      const to = (db.one('SELECT email FROM crm_contacts WHERE client_id=? AND email IS NOT NULL ORDER BY is_main DESC, id LIMIT 1', q.client_id) || {}).email || cl.email;
      C.sendMail({ to, subject: `Devis ${q.ref} — ${C.settings().company_name}`, body: `Bonjour,\n\nVeuillez trouver notre proposition ${q.ref} d'un montant de ${C.eur(q.total_ht)} HT, valable jusqu'au ${q.valid_until}.\n\nCordialement.`, attachmentName: `${q.ref}.pdf` });
      db.update('sales_quotes', r.id, { status: 'envoye' });
      if (q.opportunity_id) { const o = db.get('crm_opportunities', q.opportunity_id); if (o && ['decouverte', 'proposition'].includes(o.stage)) E.update(E.SYSTEM, 'crm_opportunities', o.id, { stage: 'negociation' }, { silent: true }); }
      return { message: `Devis envoyé${to ? ' à ' + to : ''}` };
    } },
    accept: { label: 'Accepté par le client', primary: 1, when: r => r.status === 'envoye', run(r, ctx) {
      const sys = E.sys(ctx);
      const oid = E.create(sys, 'sales_orders', { client_id: r.client_id, date: C.today(), delivery_date: C.nextWorkingDay(), cost_center_id: r.cost_center_id, owner: r.owner, notes: r.notes }, { silent: true });
      db.update('sales_orders', oid, { quote_id: r.id });
      for (const l of db.all('SELECT * FROM sales_quote_lines WHERE quote_id=? ORDER BY id', r.id)) E.create(sys, 'sales_order_lines', { order_id: oid, service_id: l.service_id, label: l.label, qty: l.qty, unit_price: l.unit_price, discount: l.discount }, { silent: true });
      db.update('sales_quotes', r.id, { status: 'accepte', order_id: oid });
      if (r.opportunity_id) { const o = db.get('crm_opportunities', r.opportunity_id); if (o && o.stage !== 'gagnee') E.update(sys, 'crm_opportunities', o.id, { stage: 'gagnee', amount: o.amount || r.total_ht }, { silent: true }); }
      const o = db.get('sales_orders', oid);
      C.activity('sales_orders', oid, `Créée depuis le devis ${r.ref}`, ctx);
      return { message: `Commande ${o.ref} créée : compléter la livraison puis confirmer`, open: `#/m/sales_orders/${oid}` };
    } },
    refuse: { label: 'Refusé par le client', danger: 1, when: r => r.status === 'envoye',
      params: [{ name: 'reason', label: 'Motif', type: 'sel', req: 1, options: [['prix', 'Prix'], ['concurrent', 'Concurrent retenu'], ['delai', 'Délais'], ['autre', 'Autre']] }],
      run(r, ctx, p) {
        db.update('sales_quotes', r.id, { status: 'refuse', refusal_reason: p.reason || 'autre' });
        if (r.opportunity_id) {
          const open = db.val("SELECT COUNT(*) FROM sales_quotes WHERE opportunity_id=? AND status IN ('brouillon','envoye','accepte') AND id<>?", r.opportunity_id, r.id);
          if (!open) { E.update(E.sys(ctx), 'crm_opportunities', r.opportunity_id, { stage: 'perdue' }, { silent: true }); db.update('crm_opportunities', r.opportunity_id, { lost_reason: p.reason || 'autre' }); }
        }
        return { message: 'Devis refusé' };
      } },
    redraft: { label: 'Repasser en brouillon', when: r => r.status === 'envoye', run(r) { db.update('sales_quotes', r.id, { status: 'brouillon' }); return { message: 'Devis modifiable' }; } },
  },
});

// ───────── Commandes clients ─────────
function geoFor(order) {
  const site = order.site_id ? db.get('sites', order.site_id) : db.one("SELECT * FROM sites WHERE type='depot' ORDER BY id LIMIT 1");
  if (!site || site.lat == null) return { site_id: site && site.id };
  const h = [...String(order.address || order.ref)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100000, 7);
  return { site_id: site.id, lat: r2(site.lat + ((h % 100) - 50) / 400), lng: r2(site.lng + ((Math.floor(h / 100) % 100) - 50) / 300) };
}
function needsTransport(orderId) {
  return !!db.val("SELECT COUNT(*) FROM sales_order_lines l JOIN services s ON s.id=l.service_id WHERE l.order_id=? AND s.category IN ('transport','affretement')", orderId);
}
E.register('sales_orders', {
  locked: r => !['brouillon'].includes(r.status),
  beforeSave(rec, old, ctx) {
    if (!rec.date) rec.date = C.today();
    if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name;
    if (!rec.cost_center_id) { const c = db.one("SELECT id FROM cost_centers WHERE type='exploitation' ORDER BY id LIMIT 1"); if (c) rec.cost_center_id = c.id; }
  },
  decorate(o) {
    if (o.transport_order_id) { const t = db.get('transport_orders', o.transport_order_id); if (t) o.transport_status = t.status; }
  },
  actions: {
    confirm: { label: 'Confirmer la commande', primary: 1, when: r => r.status === 'brouillon', run(r, ctx) {
      docTotals('sales_orders', 'sales_order_lines', 'order_id', r.id);
      const o = db.get('sales_orders', r.id);
      if (!o.total_ht) throw new UserError('Commande sans ligne.');
      let msg = 'Commande confirmée';
      if (needsTransport(r.id)) {
        if (!o.consignee || !o.address || !o.delivery_date) throw new UserError('Prestation de transport : renseigner le destinataire, l\'adresse et la date d\'exécution.');
        const g = geoFor(o);
        const tid = E.create(E.sys(ctx), 'transport_orders', { client_id: o.client_id, consignee: o.consignee, address: o.address, date: o.delivery_date, weight_kg: o.weight_kg || 500, refrigerated: o.refrigerated ? 1 : 0, priority: 'normale', ...g }, { silent: true });
        db.update('sales_orders', r.id, { transport_order_id: tid, status: 'en_cours' });
        C.activity('transport_orders', tid, `Créé depuis la commande client ${o.ref}`, ctx);
        msg = `Commande confirmée — ordre de transport ${db.get('transport_orders', tid).ref} transmis à l'exploitation`;
      } else db.update('sales_orders', r.id, { status: 'confirmee' });
      return { message: msg };
    } },
    deliver: { label: 'Marquer exécutée', when: r => ['confirmee', 'en_cours'].includes(r.status), run(r) {
      if (r.transport_order_id) { const t = db.get('transport_orders', r.transport_order_id); if (t && t.status !== 'livre') throw new UserError(`L'ordre de transport ${t.ref} n'est pas encore livré.`); }
      db.update('sales_orders', r.id, { status: 'livree' }); return { message: 'Commande exécutée' };
    } },
    invoice: { label: 'Facturer', primary: 1, when: r => ['confirmee', 'en_cours', 'livree'].includes(r.status) && !r.invoice_id, run(r, ctx) { return invoiceOrder(r, ctx); } },
    cancel: { label: 'Annuler la commande', danger: 1, confirm: 'Annuler cette commande ?', when: r => ['brouillon', 'confirmee', 'en_cours'].includes(r.status) && !r.invoice_id, run(r) {
      if (r.transport_order_id) {
        const t = db.get('transport_orders', r.transport_order_id);
        if (t && t.status !== 'a_planifier' && t.status !== 'annule') throw new UserError(`L'ordre de transport ${t.ref} est déjà planifié : l'annuler d'abord côté exploitation.`);
        if (t) db.update('transport_orders', t.id, { status: 'annule' });
      }
      db.update('sales_orders', r.id, { status: 'annulee' }); return { message: 'Commande annulée' };
    } },
  },
});
function invoiceOrder(r, ctx) {
  const sys = E.sys(ctx);
  const o = db.get('sales_orders', r.id);
  const invId = E.create(sys, 'customer_invoices', { client_id: o.client_id, date: C.today(), period_start: o.delivery_date || o.date, period_end: o.delivery_date || o.date, cost_center_id: o.cost_center_id }, { silent: true });
  db.update('customer_invoices', invId, { sales_order_id: o.id });
  for (const l of db.all('SELECT * FROM sales_order_lines WHERE order_id=? ORDER BY id', o.id)) {
    const label = `${l.label}${l.discount ? ` (remise ${l.discount} %)` : ''} — commande ${o.ref}`;
    E.create(sys, 'customer_invoice_lines', { invoice_id: invId, label, qty: l.qty, unit_price: r2((l.unit_price || 0) * (1 - (l.discount || 0) / 100)), tour_id: null }, { silent: true });
  }
  db.update('sales_orders', o.id, { invoice_id: invId, status: 'facturee' });
  const inv = db.get('customer_invoices', invId);
  C.activity('customer_invoices', invId, `Créée depuis la commande client ${o.ref}`, ctx);
  return { message: `Facture brouillon ${inv.ref} créée (${C.eur(inv.total_ht)} HT) : la comptabilité l'émet`, open: `#/m/customer_invoices/${invId}` };
}

// Mise à jour des commandes à partir de l'exploitation (ordre de transport livré)
function onTransportStatus(odtId, status) {
  if (status !== 'livre') return;
  db.run("UPDATE sales_orders SET status='livree' WHERE transport_order_id=? AND status IN ('confirmee','en_cours')", odtId);
}

// ───────── Écrans ─────────
function pipeline() {
  const T = C.today();
  const stages = ['decouverte', 'proposition', 'negociation', 'gagnee', 'perdue'].map(s => ({ stage: s, ...db.one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) amount, COALESCE(SUM(weighted),0) weighted FROM crm_opportunities WHERE stage=?', s) }));
  const year = T.slice(0, 4);
  const closed = db.one("SELECT SUM(CASE WHEN stage='gagnee' THEN 1 ELSE 0 END) won, SUM(CASE WHEN stage='perdue' THEN 1 ELSE 0 END) lost, COALESCE(SUM(CASE WHEN stage='gagnee' THEN amount ELSE 0 END),0) won_amount FROM crm_opportunities WHERE closed_at >= ?", `${year}-01-01`);
  const leads = db.all('SELECT status, COUNT(*) n FROM crm_leads GROUP BY status');
  const bySource = db.all("SELECT source, COUNT(*) n, SUM(CASE WHEN status='converti' THEN 1 ELSE 0 END) converted FROM crm_leads GROUP BY source ORDER BY n DESC");
  const owners = db.all("SELECT COALESCE(owner,'—') owner, COUNT(*) n, COALESCE(SUM(weighted),0) weighted FROM crm_opportunities WHERE stage IN ('decouverte','proposition','negociation') GROUP BY owner ORDER BY weighted DESC");
  const closing = db.all("SELECT * FROM crm_opportunities WHERE stage IN ('decouverte','proposition','negociation') ORDER BY expected_close NULLS LAST, amount DESC LIMIT 12").map(o => ({ ...o, client: E.nameOf('clients', o.client_id) }));
  const overdue = db.all("SELECT * FROM crm_activities WHERE COALESCE(done,0)=0 AND date <= ? ORDER BY date LIMIT 15", T).map(a => ({ ...a, about: a.client_id ? E.nameOf('clients', a.client_id) : a.lead_id ? E.nameOf('crm_leads', a.lead_id) : '' }));
  const won = Number(closed.won) || 0, lost = Number(closed.lost) || 0;
  return { stages, open: stages.filter(s => !['gagnee', 'perdue'].includes(s.stage)).reduce((a, s) => ({ n: a.n + Number(s.n), amount: a.amount + Number(s.amount), weighted: a.weighted + Number(s.weighted) }), { n: 0, amount: 0, weighted: 0 }),
    winRate: won + lost ? Math.round(won / (won + lost) * 1000) / 10 : null, won, lost, wonAmount: Number(closed.won_amount) || 0, leads, bySource, owners, closing, overdue };
}
function salesDashboard() {
  const T = C.today(); const Y = T.slice(0, 4);
  const months = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(T + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() - i); months.push(C.today(d).slice(0, 7)); }
  const ordered = Object.fromEntries(db.all("SELECT substr(date,1,7) p, SUM(total_ht) v FROM sales_orders WHERE status<>'annulee' AND date >= ? GROUP BY p", months[0] + '-01').map(x => [x.p, x.v]));
  const quoted = Object.fromEntries(db.all("SELECT substr(date,1,7) p, SUM(total_ht) v FROM sales_quotes WHERE status<>'brouillon' AND date >= ? GROUP BY p", months[0] + '-01').map(x => [x.p, x.v]));
  const q = db.one("SELECT SUM(CASE WHEN status='accepte' THEN 1 ELSE 0 END) acc, SUM(CASE WHEN status='refuse' THEN 1 ELSE 0 END) ref, SUM(CASE WHEN status='envoye' THEN 1 ELSE 0 END) pend, COALESCE(SUM(CASE WHEN status='envoye' THEN total_ht ELSE 0 END),0) pend_amount FROM sales_quotes WHERE date >= ?", `${Y}-01-01`);
  const toInvoice = db.one("SELECT COUNT(*) n, COALESCE(SUM(total_ht),0) v FROM sales_orders WHERE status IN ('confirmee','en_cours','livree') AND invoice_id IS NULL");
  const ytd = db.val("SELECT COALESCE(SUM(total_ht),0) FROM sales_orders WHERE status<>'annulee' AND date >= ?", `${Y}-01-01`);
  const topClients = db.all("SELECT client_id, COUNT(*) n, SUM(total_ht) v FROM sales_orders WHERE status<>'annulee' AND date >= ? GROUP BY client_id ORDER BY v DESC LIMIT 8", `${Y}-01-01`).map(x => ({ ...x, client: E.nameOf('clients', x.client_id) }));
  const byFamily = db.all("SELECT COALESCE(s.category,'autre') family, SUM(l.amount) v FROM sales_order_lines l JOIN sales_orders o ON o.id=l.order_id LEFT JOIN services s ON s.id=l.service_id WHERE o.status<>'annulee' AND o.date >= ? GROUP BY family ORDER BY v DESC", `${Y}-01-01`);
  const acc = Number(q.acc) || 0, ref = Number(q.ref) || 0;
  return { months: months.map(p => ({ period: p, ordered: r2(ordered[p] || 0), quoted: r2(quoted[p] || 0) })), ytd: r2(ytd), conversion: acc + ref ? Math.round(acc / (acc + ref) * 1000) / 10 : null,
    pending: { n: Number(q.pend) || 0, amount: r2(q.pend_amount) }, toInvoice: { n: Number(toInvoice.n), amount: r2(toInvoice.v) }, topClients, byFamily,
    expiring: db.all("SELECT * FROM sales_quotes WHERE status='envoye' AND valid_until <= ? ORDER BY valid_until LIMIT 10", C.addDays(T, 7)).map(x => ({ ...x, client: E.nameOf('clients', x.client_id) })) };
}

function alerts(ctx) {
  const role = ctx.user.role; const out = [];
  const push = (app, level, label, link) => out.push({ app, level, label, link });
  if (R.can(role, 'crm', 'w')) {
    const late = db.val("SELECT COUNT(*) FROM crm_activities WHERE COALESCE(done,0)=0 AND date < ?", C.today());
    if (late) push('crm', 'warning', `${late} activité(s) commerciale(s) en retard`, '#/m/crm_activities?filters=en_retard');
    const fresh = db.val("SELECT COUNT(*) FROM crm_leads WHERE status='nouveau'");
    if (fresh) push('crm', 'info', `${fresh} nouvelle(s) piste(s) à contacter`, '#/m/crm_leads?filters=a_traiter');
  }
  if (R.can(role, 'vente', 'r')) {
    for (const q of db.all("SELECT * FROM sales_quotes WHERE status='envoye' AND valid_until < ? ORDER BY valid_until LIMIT 10", C.today())) push('vente', 'warning', `Devis expiré sans réponse : ${q.ref} — ${E.nameOf('clients', q.client_id)}`, `#/m/sales_quotes/${q.id}`);
    const n = db.val("SELECT COUNT(*) FROM sales_orders WHERE status='livree' AND invoice_id IS NULL");
    if (n) push('vente', 'info', `${n} commande(s) exécutée(s) à facturer`, '#/m/sales_orders?filters=a_facturer');
  }
  return out;
}

const screens = { crm_pipeline: () => pipeline(), sales_dashboard: () => salesDashboard() };
module.exports = { screens, actions: {}, actionMode: {}, alerts, onTransportStatus, leadScore, pipeline, salesDashboard, invoiceOrder };
