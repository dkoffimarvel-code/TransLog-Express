'use strict';
// Douane : déclarations d'export, d'import et de transit, calcul des droits et de la TVA à l'import,
// dépôt (MRN), circuit de contrôle, mainlevée, apurement, facturation des honoraires et des débours.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const { UserError, r2 } = C;

const OPEN = ['brouillon', 'deposee', 'controle'];
const statusLabel = s => E.groupLabel(require('../schema').customs_declarations.fieldMap.status, s);
const ISO2 = /^[A-Z]{2}$/;
const EU = () => require('./logistics').EU;

// ───────── Nomenclature ─────────
E.register('hs_codes', {
  beforeSave(rec) {
    rec.code = String(rec.code || '').replace(/[\s.]/g, '');
    if (!/^\d{6,10}$/.test(rec.code)) throw new UserError('Code de nomenclature invalide : 6 à 10 chiffres (NC à 8 chiffres, TARIC à 10).');
    for (const k of ['duty_rate', 'vat_rate']) { const v = Number(rec[k] ?? 0); if (!(v >= 0 && v <= 100)) throw new UserError('Taux compris entre 0 et 100 %.'); }
  },
});

// ───────── Calculs ─────────
function computeTotals(id) {
  const d = db.get('customs_declarations', id);
  if (!d) return;
  const lines = db.all('SELECT * FROM customs_declaration_lines WHERE declaration_id=? ORDER BY id', id);
  const goods = r2(lines.reduce((a, l) => a + (Number(l.value) || 0), 0));
  const imp = d.type === 'import';
  // Valeur en douane à l'import : valeur transactionnelle + fret et assurance jusqu'à l'entrée dans l'UE (base CIF)
  const extra = imp ? r2((Number(d.freight_cost) || 0) + (Number(d.insurance) || 0)) : 0;
  let duties = 0, vat = 0;
  for (const l of lines) {
    const hs = db.get('hs_codes', l.hs_code_id) || {};
    const share = goods ? (Number(l.value) || 0) / goods * extra : 0;
    const base = r2((Number(l.value) || 0) + share);
    const rate = Number(hs.duty_rate) || 0;
    const du = imp && !l.preference ? r2(base * rate / 100) : 0;
    const va = imp ? r2((base + du) * (hs.vat_rate == null ? 20 : Number(hs.vat_rate)) / 100) : 0;
    db.update('customs_declaration_lines', l.id, { duty_rate: rate, duties: du });
    duties += du; vat += va;
  }
  db.update('customs_declarations', id, {
    goods_value: goods, customs_value: r2(goods + extra), duties: r2(duties), vat: r2(vat), total_taxes: r2(duties + vat),
    gross_weight: r2(lines.reduce((a, l) => a + (Number(l.gross_weight) || Number(l.net_weight) || 0), 0)),
  });
}

// ───────── Articles ─────────
const lockedDecl = rec => { const d = db.get('customs_declarations', rec.declaration_id); if (d && d.status !== 'brouillon') throw new UserError('Déclaration déposée : les articles ne sont plus modifiables (rectifier la déclaration).'); return d; };
E.register('customs_declaration_lines', {
  beforeSave(rec) {
    lockedDecl(rec);
    const hs = db.get('hs_codes', rec.hs_code_id);
    if (!hs) throw new UserError('Choisir le code de nomenclature.');
    if (!rec.description) rec.description = hs.label;
    if (rec.origin_country) { rec.origin_country = String(rec.origin_country).toUpperCase(); if (!ISO2.test(rec.origin_country)) throw new UserError('Pays d\'origine : code ISO à 2 lettres (ex. CN, US, MA).'); }
    if (!(Number(rec.value) >= 0)) throw new UserError('Valeur invalide.');
    rec.duty_rate = Number(hs.duty_rate) || 0;
  },
  afterSave(rec) { computeTotals(rec.declaration_id); },
  beforeDelete(rec) { lockedDecl(rec); },
  afterDelete(rec) { computeTotals(rec.declaration_id); },
});

// ───────── Déclarations ─────────
const REGIME = { export: 'EX-A', import: 'IM-A', transit: 'T1' };
function mrn(d) {
  // Format MRN : AA + pays + 13 caractères + clé de contrôle (ISO 6346 simplifiée)
  const A = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const body = `${C.today().slice(2, 4)}FR${Array.from(require('crypto').randomBytes(13), b => A[b % A.length]).join('')}`;
  const key = A[[...body].reduce((s, c, i) => s + A.indexOf(c) * (2 ** (i % 10)), 0) % 11];
  return body + key;
}
// Ciblage : circuit selon la valeur, les marchandises soumises à document et l'historique du client
function circuit(d) {
  const lines = db.all('SELECT l.*, h.controlled FROM customs_declaration_lines l JOIN hs_codes h ON h.id=l.hs_code_id WHERE l.declaration_id=?', d.id);
  const reasons = [];
  if (Number(d.customs_value) > 150000) { reasons.push('valeur supérieure à 150 000 €'); return { circuit: 'rouge', reasons }; }
  if (lines.some(l => l.controlled)) reasons.push('marchandise soumise à document');
  if (Number(d.customs_value) > 30000) reasons.push('valeur supérieure à 30 000 €');
  if (!db.val("SELECT COUNT(*) FROM customs_declarations WHERE client_id=? AND id<>? AND status IN ('mainlevee','apuree')", d.client_id, d.id)) reasons.push('premier dédouanement du client');
  return { circuit: reasons.length ? 'orange' : 'vert', reasons };
}
function release(d, ctx, note) {
  db.update('customs_declarations', d.id, { status: 'mainlevee', released_at: C.nowIso() });
  C.activity('customs_declarations', d.id, `Mainlevée${note ? ' — ' + note : ''}`, ctx);
  if (d.shipment_id) {
    const L = require('./logistics');
    L.addEvent(d.shipment_id, 'Dédouanée', d.customs_office || null, `Mainlevée accordée (MRN ${d.mrn})`, { source: 'douane' });
  }
}
E.register('customs_declarations', {
  locked: r => r.status !== 'brouillon',
  beforeSave(rec, old, ctx) {
    if (!rec.regime) rec.regime = REGIME[rec.type] || 'EX-A';
    if (!rec.owner && ctx && ctx.user && !ctx.system) rec.owner = ctx.user.name;
    for (const k of ['country_origin', 'country_dest']) if (rec[k]) { rec[k] = String(rec[k]).toUpperCase(); if (!ISO2.test(rec[k])) throw new UserError('Pays : code ISO à 2 lettres (ex. FR, CH, US).'); }
    if (rec.shipment_id) {
      const other = db.one("SELECT ref FROM customs_declarations WHERE shipment_id=? AND id<>? AND status NOT IN ('annulee','rejetee')", rec.shipment_id, rec.id || 0);
      if (other) throw new UserError(`L'expédition a déjà la déclaration ${other.ref}.`);
    }
  },
  afterSave(rec) {
    computeTotals(rec.id);
    if (rec.shipment_id) db.run('UPDATE shipments SET customs_declaration_id=?, customs_required=1 WHERE id=? AND (customs_declaration_id IS NULL OR customs_declaration_id=?)', rec.id, rec.shipment_id, rec.id);
  },
  actions: {
    deposit: { label: 'Déposer en douane', primary: 1, when: r => r.status === 'brouillon', run(r, ctx) {
      computeTotals(r.id);
      const d = db.get('customs_declarations', r.id);
      const lines = db.all('SELECT l.*, h.code, h.controlled, h.document FROM customs_declaration_lines l JOIN hs_codes h ON h.id=l.hs_code_id WHERE l.declaration_id=?', d.id);
      const errs = [];
      const cl = db.get('clients', d.client_id);
      if (!lines.length) errs.push('aucun article déclaré');
      if (!cl.eori || !/^[A-Z]{2}[A-Z0-9]{1,15}$/.test(cl.eori)) errs.push(`n° EORI du client ${cl.name} absent ou invalide`);
      if (!d.invoice_number) errs.push('n° de facture commerciale manquant');
      if (!d.country_origin || !d.country_dest) errs.push('pays d\'expédition et de destination obligatoires');
      if (d.type === 'export' && d.country_dest && EU().includes(d.country_dest)) errs.push(`destination ${d.country_dest} dans l'Union européenne : pas de déclaration d'export`);
      if (d.type === 'import' && d.country_origin && EU().includes(d.country_origin)) errs.push(`provenance ${d.country_origin} dans l'Union européenne : pas de déclaration d'import`);
      if (d.type === 'import') for (const l of lines) if (!l.origin_country) errs.push(`origine manquante pour ${l.code}`);
      const ctrl = lines.filter(l => l.controlled);
      if (ctrl.length && !d.documents_ok) errs.push(`documents exigés non présentés (${[...new Set(ctrl.map(l => l.document || l.code))].join(', ')})`);
      if (errs.length) throw new UserError('Dépôt impossible : ' + errs.join(' ; ') + '.');
      const c = circuit(d);
      const m = mrn(d);
      db.update('customs_declarations', d.id, { status: 'deposee', mrn: m, circuit: c.circuit, deposited_at: C.nowIso(), control_result: c.reasons.length ? 'Ciblage : ' + c.reasons.join(', ') : null });
      if (c.circuit === 'vert') { release(db.get('customs_declarations', d.id), ctx, 'circuit vert'); return { message: `Déclaration déposée (MRN ${m}) : circuit vert, mainlevée immédiate` }; }
      db.update('customs_declarations', d.id, { status: 'controle' });
      return { message: `Déclaration déposée (MRN ${m}) : circuit ${c.circuit} — ${c.circuit === 'rouge' ? 'visite physique' : 'contrôle documentaire'} (${c.reasons.join(', ')})` };
    } },
    inspect: { label: 'Résultat du contrôle', primary: 1, when: r => r.status === 'controle',
      params: [{ name: 'result', label: 'Résultat', type: 'sel', req: 1, options: [['conforme', 'Conforme : mainlevée'], ['non_conforme', 'Non conforme : rejet']] }, { name: 'comment', label: 'Observations', type: 'text' }],
      run(r, ctx, p) {
        if (!['conforme', 'non_conforme'].includes(p.result)) throw new UserError('Indiquer le résultat du contrôle.');
        const note = `Contrôle ${r.circuit === 'rouge' ? 'physique' : 'documentaire'} ${p.result === 'conforme' ? 'conforme' : 'non conforme'}${p.comment ? ' — ' + p.comment : ''}`;
        db.update('customs_declarations', r.id, { control_result: note });
        if (p.result === 'conforme') { release(db.get('customs_declarations', r.id), ctx, note); return { message: 'Mainlevée accordée' }; }
        db.update('customs_declarations', r.id, { status: 'rejetee' });
        if (r.shipment_id) require('./logistics').addEvent(r.shipment_id, 'Retenue en douane', r.customs_office || null, 'Déclaration rejetée : rectification en cours', { source: 'douane' });
        return { message: 'Déclaration rejetée : la rectifier puis la redéposer' };
      } },
    rectify: { label: 'Rectifier (nouveau brouillon)', when: r => r.status === 'rejetee', run(r) {
      db.update('customs_declarations', r.id, { status: 'brouillon', mrn: null, circuit: null, deposited_at: null });
      return { message: 'Déclaration modifiable : corriger puis redéposer' };
    } },
    discharge: { label: 'Apurer (sortie / fin de transit confirmée)', when: r => r.status === 'mainlevee', run(r, ctx) {
      db.update('customs_declarations', r.id, { status: 'apuree' });
      C.activity('customs_declarations', r.id, 'Déclaration apurée', ctx);
      return { message: 'Déclaration apurée' };
    } },
    invoice: { label: 'Facturer', when: r => ['mainlevee', 'apuree'].includes(r.status) && !r.invoice_id, right: 'bill_customs', run(r, ctx) { return invoiceDeclaration(r, ctx); } },
    cancel: { label: 'Annuler', danger: 1, confirm: 'Annuler cette déclaration ?', when: r => OPEN.includes(r.status), run(r) {
      db.update('customs_declarations', r.id, { status: 'annulee' });
      if (r.shipment_id) db.run('UPDATE shipments SET customs_declaration_id=NULL WHERE id=? AND customs_declaration_id=?', r.shipment_id, r.id);
      return { message: 'Déclaration annulée' };
    } },
  },
});
function invoiceDeclaration(r, ctx) {
  if (!R.has(ctx.user.role, 'bill_customs')) throw new UserError('Action non autorisée pour votre profil.', 403);
  const d = db.get('customs_declarations', r.id);
  const sys = E.sys(ctx);
  const cc = (db.one("SELECT id FROM cost_centers WHERE type='exploitation' ORDER BY id LIMIT 1") || {}).id;
  const invId = E.create(sys, 'customer_invoices', { client_id: d.client_id, date: C.today(), period_start: (d.released_at || C.today()).slice(0, 10), period_end: (d.released_at || C.today()).slice(0, 10), cost_center_id: cc }, { silent: true });
  const L = (label, amount, disbursement) => { if (amount > 0) E.create(sys, 'customer_invoice_lines', { invoice_id: invId, label, qty: 1, unit_price: r2(amount), disbursement: disbursement ? 1 : 0 }, { silent: true }); };
  L(`Honoraires de dédouanement ${d.ref} — MRN ${d.mrn}`, Number(d.fees) || 0);
  L(`Débours — droits de douane ${d.ref}`, Number(d.duties) || 0, true);
  L(`Débours — TVA à l'importation ${d.ref}`, Number(d.vat) || 0, true);
  db.update('customs_declarations', d.id, { invoice_id: invId });
  const inv = db.get('customer_invoices', invId);
  return { message: `Facture brouillon ${inv.ref} créée (${C.eur(inv.total_ttc)} TTC, dont ${C.eur(r2((Number(d.duties) || 0) + (Number(d.vat) || 0)))} de débours hors TVA)`, open: `#/m/customer_invoices/${invId}` };
}
// L'expédition est livrée : l'export ou le transit est apuré
function onShipmentDelivered(declId) {
  const d = db.get('customs_declarations', declId);
  if (d && d.status === 'mainlevee' && ['export', 'transit'].includes(d.type)) { db.update('customs_declarations', d.id, { status: 'apuree' }); C.activity('customs_declarations', d.id, 'Apurée automatiquement : livraison confirmée', E.SYSTEM); }
}

// ───────── Tableau de bord ─────────
function customsDashboard() {
  const T = C.today(); const since = C.addDays(T, -30); const month = T.slice(0, 7);
  const byStatus = Object.fromEntries(db.all('SELECT status, COUNT(*) n FROM customs_declarations GROUP BY status').map(x => [x.status, Number(x.n)]));
  const byCircuit = db.all("SELECT circuit, COUNT(*) n FROM customs_declarations WHERE circuit IS NOT NULL AND substr(deposited_at,1,10) >= ? GROUP BY circuit", since).map(x => ({ circuit: x.circuit, n: Number(x.n) }));
  const byType = db.all("SELECT type, COUNT(*) n, COALESCE(SUM(customs_value),0) value FROM customs_declarations WHERE status IN ('mainlevee','apuree') AND substr(released_at,1,10) >= ? GROUP BY type", since).map(x => ({ type: x.type, n: Number(x.n), value: Number(x.value) }));
  const rel = db.all("SELECT deposited_at, released_at FROM customs_declarations WHERE released_at IS NOT NULL AND deposited_at IS NOT NULL AND substr(released_at,1,10) >= ?", since);
  const hours = rel.map(x => (new Date(x.released_at) - new Date(x.deposited_at)) / 3600000).filter(h => h >= 0);
  const taxes = db.one("SELECT COALESCE(SUM(duties),0) duties, COALESCE(SUM(vat),0) vat, COUNT(*) n FROM customs_declarations WHERE status IN ('mainlevee','apuree') AND substr(released_at,1,7)=?", month);
  const toInvoice = db.one("SELECT COUNT(*) n, COALESCE(SUM(fees),0) fees, COALESCE(SUM(total_taxes),0) taxes FROM customs_declarations WHERE status IN ('mainlevee','apuree') AND invoice_id IS NULL");
  const control = db.all("SELECT * FROM customs_declarations WHERE status IN ('deposee','controle') ORDER BY deposited_at").map(d => ({ ...d, client: E.nameOf('clients', d.client_id), hours: d.deposited_at ? Math.round((Date.now() - new Date(d.deposited_at)) / 360000) / 10 : null }));
  const blocked = db.all(`SELECT s.* FROM shipments s LEFT JOIN customs_declarations d ON d.id=s.customs_declaration_id
    WHERE s.customs_required=1 AND s.status IN ('a_planifier','planifiee') AND (d.id IS NULL OR d.status NOT IN ('mainlevee','apuree')) ORDER BY s.ship_date LIMIT 20`)
    .map(s => ({ id: s.id, ref: s.ref, client: E.nameOf('clients', s.client_id), country_dest: s.country_dest, ship_date: s.ship_date, declaration: s.customs_declaration_id ? db.get('customs_declarations', s.customs_declaration_id) : null }));
  return { byStatus, byCircuit, byType, avgReleaseHours: hours.length ? Math.round(hours.reduce((a, h) => a + h, 0) / hours.length * 10) / 10 : null,
    taxes: { duties: r2(taxes.duties), vat: r2(taxes.vat), n: Number(taxes.n) }, toInvoice: { n: Number(toInvoice.n), fees: r2(toInvoice.fees), taxes: r2(toInvoice.taxes) }, control, blocked };
}
function alerts(ctx) {
  if (!R.can(ctx.user.role, 'douane', 'r')) return [];
  const out = [];
  const lim = new Date(Date.now() - 24 * 3600000).toISOString();
  for (const d of db.all("SELECT * FROM customs_declarations WHERE status='controle' AND deposited_at < ? LIMIT 20", lim)) out.push({ app: 'douane', level: 'warning', label: `Déclaration ${d.ref} en contrôle depuis plus de 24 h (circuit ${d.circuit})`, link: `#/m/customs_declarations/${d.id}` });
  const n = db.val(`SELECT COUNT(*) FROM shipments s LEFT JOIN customs_declarations d ON d.id=s.customs_declaration_id WHERE s.customs_required=1 AND s.status IN ('a_planifier','planifiee') AND s.ship_date <= ? AND (d.id IS NULL OR d.status NOT IN ('mainlevee','apuree'))`, C.addDays(C.today(), 1));
  if (n) out.push({ app: 'douane', level: 'danger', label: `${n} expédition(s) au départ sans mainlevée douanière`, link: '#/s/customs_dashboard' });
  return out;
}

module.exports = { screens: { customs_dashboard: () => customsDashboard() }, actions: {}, actionMode: {}, alerts, computeTotals, onShipmentDelivered, invoiceDeclaration, customsDashboard, circuit };
