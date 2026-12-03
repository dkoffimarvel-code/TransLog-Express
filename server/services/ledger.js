'use strict';
// Écritures comptables, analytique et mouvements de stock valorisés (CMUP / FIFO).
const db = require('../lib/db');
const C = require('../core');
const { UserError, r2 } = C;

const ACCOUNTS = [
  ['101', 'Capital'], ['110', 'Report à nouveau'], ['106', 'Réserves'], ['120', 'Résultat de l\'exercice'], ['164', 'Emprunts auprès des établissements de crédit'],
  ['2154', 'Matériel industriel (engins)'], ['2182', 'Matériel de transport'], ['2183', 'Matériel informatique'], ['2131', 'Bâtiments'], ['2154M', 'Matériel & outillage'],
  ['28154', 'Amortissements matériel industriel'], ['28182', 'Amortissements matériel de transport'], ['28183', 'Amortissements matériel informatique'], ['28131', 'Amortissements bâtiments'],
  ['31', 'Stocks de pièces et fournitures'],
  ['401', 'Fournisseurs'], ['404', 'Fournisseurs d\'immobilisations'], ['411', 'Clients'], ['421', 'Personnel — rémunérations dues'], ['425', 'Personnel — avances et acomptes'],
  ['431', 'Sécurité sociale (URSSAF)'], ['437', 'Autres organismes sociaux (retraite, prévoyance)'], ['442', 'État — prélèvement à la source'],
  ['44551', 'TVA à décaisser'], ['44562', 'TVA déductible sur immobilisations'], ['44566', 'TVA déductible sur biens et services'], ['44567', 'Crédit de TVA à reporter'], ['44571', 'TVA collectée'],
  ['462', 'Créances sur cessions d\'immobilisations'], ['4672', 'Débours douane (droits et taxes avancés pour les clients)'], ['512', 'Banque'], ['530', 'Caisse'],
  ['6061', 'Carburants'], ['6063', 'Fournitures d\'entretien et petit équipement'], ['6068', 'Autres matières et fournitures'], ['611', 'Sous-traitance'],
  ['6155', 'Entretien et réparations — matériel de transport'], ['616', 'Primes d\'assurance'], ['6181', 'Documentation'], ['6184', 'Formation'],
  ['6251', 'Voyages et déplacements'], ['6256', 'Missions — repas et hébergement'], ['6257', 'Réceptions'], ['6227', 'Frais d\'actes'], ['6251P', 'Péages'],
  ['641', 'Rémunérations du personnel'], ['645', 'Charges de sécurité sociale et de prévoyance'], ['671', 'Charges exceptionnelles sur opérations de gestion'],
  ['675', 'Valeurs comptables des éléments d\'actif cédés'], ['6811', 'Dotations aux amortissements des immobilisations'],
  ['706', 'Prestations de services (transport)'], ['775', 'Produits des cessions d\'éléments d\'actif'], ['791', 'Transferts de charges'],
];

function ensureAccounts() {
  for (const [code, name] of ACCOUNTS) if (!db.one('SELECT id FROM accounts WHERE code=?', code)) db.insert('accounts', { code, name, class: Number(code[0]), created_at: C.nowIso() });
}

// Passe une écriture équilibrée. lines : [{account, debit, credit, label, cc, partner}]
function post(journal, date, label, lines, origin = {}, ref) {
  const L = lines.filter(l => r2(l.debit) || r2(l.credit)).map(l => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }));
  const d = r2(L.reduce((s, l) => s + l.debit, 0)), c = r2(L.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(d - c) > 0.005) {
    // écart d'arrondi éventuel : affecté à la dernière ligne
    const diff = r2(d - c);
    if (Math.abs(diff) <= 0.05) { const last = L[L.length - 1]; if (diff > 0) last.credit = r2(last.credit + diff); else last.debit = r2(last.debit - diff); }
    else throw new UserError(`Écriture déséquilibrée (débit ${d} / crédit ${c})`);
  }
  const entryRef = ref || C.nextRef(journal, Number(date.slice(0, 4)));
  const id = db.insert('journal_entries', { journal, ref: entryRef, date, label, total: r2(L.reduce((s, l) => s + l.debit, 0)), origin_model: origin.model || null, origin_id: origin.id || null, created_at: C.nowIso() });
  for (const l of L) db.insert('journal_lines', { entry_id: id, journal, date, account: l.account, label: l.label || label, debit: l.debit, credit: l.credit, cost_center_id: l.cc || null, partner: l.partner || null, created_at: C.nowIso() });
  return id;
}

function analytic(a) {
  if (!a.amount) return null;
  return db.insert('analytic_lines', {
    date: a.date || C.today(), cost_center_id: a.cc || null, category: a.category, kind: a.kind || 'charge', amount: r2(a.amount), module: a.module,
    label: a.label, vehicle_id: a.vehicle_id || null, driver_id: a.driver_id || null, tour_id: a.tour_id || null, equipment_id: a.equipment_id || null,
    origin_model: a.origin && a.origin.model, origin_id: a.origin && a.origin.id, created_at: C.nowIso(),
  });
}

function balance(account, upTo) {
  const r = db.one(`SELECT COALESCE(SUM(debit),0) d, COALESCE(SUM(credit),0) c FROM journal_lines WHERE account LIKE ? ${upTo ? 'AND date <= ?' : ''}`, account + '%', ...(upTo ? [upTo] : []));
  return r2(r.d - r.c);
}

// ───────── Stock ─────────
function level(item, wh) {
  let l = db.one('SELECT * FROM stock_levels WHERE item_id=? AND warehouse_id=?', item, wh);
  if (!l) { const id = db.insert('stock_levels', { item_id: item, warehouse_id: wh, qty: 0, value: 0, unit_cost: 0, created_at: C.nowIso() }); l = db.get('stock_levels', id); }
  return l;
}
function available(item, wh) { const l = db.one('SELECT qty FROM stock_levels WHERE item_id=? AND warehouse_id=?', item, wh); return l ? l.qty : 0; }
function refreshItemAvg(item) {
  const r = db.one('SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM(value),0) v FROM stock_levels WHERE item_id=?', item);
  if (r.q > 0) db.update('items', item, { avg_cost: r2(r.v / r.q) });
}
function move(o) {
  db.insert('stock_moves', { ts: o.ts || C.nowIso(), ref: o.ref, item_id: o.item, warehouse_id: o.wh, type: o.type, qty: o.qty, unit_cost: r2(o.unit_cost), value: r2(o.qty * o.unit_cost), cost_center_id: o.cc || null, origin_model: o.origin && o.origin.model, origin_id: o.origin && o.origin.id, created_at: C.nowIso() });
}
function stockIn(item, wh, qty, unitCost, o = {}) {
  if (qty <= 0) return;
  const l = level(item, wh);
  const nq = l.qty + qty, nv = r2(l.value + qty * unitCost);
  db.update('stock_levels', l.id, { qty: nq, value: nv, unit_cost: nq ? r2(nv / nq) : unitCost });
  db.insert('stock_layers', { item_id: item, warehouse_id: wh, qty, unit_cost: unitCost, ts: C.nowIso() });
  move({ ...o, item, wh, qty, unit_cost: unitCost, type: o.type || 'entree' });
  refreshItemAvg(item);
}
// Sortie valorisée au CMUP ou en FIFO ; renvoie {value, unit_cost}
function stockOut(item, wh, qty, o = {}) {
  if (qty <= 0) return { value: 0, unit_cost: 0 };
  const l = level(item, wh);
  if (l.qty + 1e-9 < qty) {
    const it = db.get('items', item), w = db.get('warehouses', wh);
    throw new UserError(`Stock insuffisant : ${it ? it.ref + ' ' + it.name : 'article'} — disponible ${l.qty} dans ${w ? w.name : 'le magasin'}, demandé ${qty}.`);
  }
  const method = C.settings().stock_valuation;
  let value;
  const layers = db.all('SELECT * FROM stock_layers WHERE item_id=? AND warehouse_id=? AND qty>0 ORDER BY id', item, wh);
  if (method === 'fifo') {
    let rest = qty; value = 0;
    for (const ly of layers) { if (rest <= 0) break; const take = Math.min(rest, ly.qty); value += take * ly.unit_cost; rest -= take; }
    if (rest > 0) value += rest * (l.unit_cost || 0);
  } else value = qty * (l.qty ? l.value / l.qty : 0);
  // consommation des couches (FIFO) dans tous les cas, pour garder des couches cohérentes
  let rest = qty;
  for (const ly of layers) { if (rest <= 0) break; const take = Math.min(rest, ly.qty); db.run('UPDATE stock_layers SET qty=qty-? WHERE id=?', take, ly.id); rest -= take; }
  value = r2(value);
  const nq = l.qty - qty;
  const nv = nq <= 1e-9 ? 0 : r2(l.value - value);
  db.update('stock_levels', l.id, { qty: nq, value: nv, unit_cost: nq > 0 ? r2(nv / nq) : l.unit_cost });
  const unit = r2(value / qty);
  move({ ...o, item, wh, qty: -qty, unit_cost: unit, type: o.type || 'sortie' });
  refreshItemAvg(item);
  return { value, unit_cost: unit };
}

module.exports = { ACCOUNTS, ensureAccounts, post, analytic, balance, stockIn, stockOut, available, level };
