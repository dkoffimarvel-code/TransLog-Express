'use strict';
// Achats & stock (§6) : demandes d'achat, commandes, circuit de validation, réceptions, sorties, inventaires, réapprovisionnement.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const L = require('../services/ledger');
const { UserError, r2 } = C;

// ───────── Demandes d'achat ─────────
function prTotal(id) { db.update('purchase_requests', id, { total: r2(db.val('SELECT COALESCE(SUM(qty*COALESCE(price,0)),0) FROM purchase_request_lines WHERE request_id=?', id)) }); }
E.register('purchase_request_lines', {
  beforeSave(rec) { const it = db.get('items', rec.item_id); if (it) { if (rec.price == null) rec.price = it.price; if (!rec.supplier_id) rec.supplier_id = it.supplier_id; } },
  afterSave(rec) { prTotal(rec.request_id); },
});
E.register('purchase_requests', {
  locked: r => ['commandee'].includes(r.status),
  beforeSave(rec, old, ctx) { if (!rec.date) rec.date = C.today(); if (!rec.requester && ctx.user) rec.requester = ctx.user.name; },
  actions: {
    submit: { label: 'Soumettre', primary: 1, when: r => r.status === 'brouillon', run(r) {
      if (!db.val('SELECT COUNT(*) FROM purchase_request_lines WHERE request_id=?', r.id)) throw new UserError('Ajouter au moins une ligne.');
      db.update('purchase_requests', r.id, { status: 'soumise' }); return { message: 'Demande soumise au valideur' }; } },
    validate: { label: 'Valider', primary: 1, when: r => r.status === 'soumise', run(r) { db.update('purchase_requests', r.id, { status: 'validee' }); return { message: 'Demande validée' }; } },
    refuse: { label: 'Refuser', danger: 1, when: r => r.status === 'soumise', run(r) { db.update('purchase_requests', r.id, { status: 'refusee' }); return { message: 'Demande refusée' }; } },
    to_orders: { label: 'Transformer en commande(s)', primary: 1, when: r => r.status === 'validee', run(r, ctx) {
      const lines = db.all('SELECT * FROM purchase_request_lines WHERE request_id=?', r.id);
      const bySup = {};
      for (const l of lines) { const it = db.get('items', l.item_id); const sup = l.supplier_id || it.supplier_id; if (!sup) throw new UserError(`Pas de fournisseur pour ${it.ref}`); (bySup[sup] = bySup[sup] || []).push({ ...l, price: l.price ?? it.price }); }
      const wh = r.warehouse_id || (require('./fleet').workshopWarehouse() || {}).id;
      const refs = [];
      for (const [sup, ls] of Object.entries(bySup)) {
        const poId = E.create(E.sys(ctx), 'purchase_orders', { supplier_id: Number(sup), date: C.today(), warehouse_id: wh, cost_center_id: r.cost_center_id }, { silent: true });
        db.update('purchase_orders', poId, { request_id: r.id });
        for (const l of ls) E.create(E.sys(ctx), 'purchase_order_lines', { order_id: poId, item_id: l.item_id, qty: l.qty, price: l.price }, { silent: true });
        const po = db.get('purchase_orders', poId); refs.push(po.ref);
        C.activity('purchase_orders', poId, `Créée depuis la demande d'achat ${r.ref}`, ctx);
      }
      db.update('purchase_requests', r.id, { status: 'commandee' });
      return { message: `${refs.length} commande(s) brouillon créée(s) : ${refs.join(', ')}` };
    } },
  },
});

// ───────── Commandes ─────────
function poTotal(id) { db.update('purchase_orders', id, { total_ht: r2(db.val('SELECT COALESCE(SUM(qty*price),0) FROM purchase_order_lines WHERE order_id=?', id)) }); }
E.register('purchase_order_lines', {
  beforeSave(rec) { const it = db.get('items', rec.item_id); if (rec.price == null && it) rec.price = it.price; rec.amount = r2((rec.qty || 0) * (rec.price || 0)); if (rec.qty_received == null) rec.qty_received = 0; },
  afterSave(rec) { poTotal(rec.order_id); },
});
E.register('purchase_orders', {
  locked: r => ['envoyee', 'partielle', 'recue', 'annulee'].includes(r.status),
  beforeSave(rec) { if (!rec.date) rec.date = C.today(); if (!rec.expected_date) rec.expected_date = C.addDays(rec.date, 7); },
  decorate(o) { o.threshold = C.settings().po_threshold; },
  actions: {
    submit: { label: 'Soumettre / confirmer', primary: 1, when: r => r.status === 'brouillon', run(r) {
      poTotal(r.id); const po = db.get('purchase_orders', r.id);
      if (!po.total_ht) throw new UserError('Commande sans ligne.');
      const th = Number(C.settings().po_threshold) || 5000;
      if (po.total_ht > th) {
        const msg = `Montant de ${C.eur(po.total_ht)} HT supérieur au seuil de validation de ${C.eur(th)} HT : validation hiérarchique requise${po.total_ht > (C.settings().po_direction_threshold || 25000) ? ' (au-delà de ' + C.eur(C.settings().po_direction_threshold) + ' : direction seule)' : ''}.`;
        db.update('purchase_orders', r.id, { status: 'a_valider', message: msg });
        return { message: msg };
      }
      db.update('purchase_orders', r.id, { status: 'validee', validated_by: 'Validation automatique (sous le seuil)', message: null });
      return { message: `Commande validée automatiquement (montant inférieur à ${C.eur(th)} HT)` };
    } },
    validate: { label: 'Valider', primary: 1, right: 'validate_po', when: r => r.status === 'a_valider',
      allowed: (r, ctx) => !(r.total_ht > (C.settings().po_direction_threshold || 25000)) || ctx.user.role === 'direction',
      run(r, ctx) { db.update('purchase_orders', r.id, { status: 'validee', validated_by: `${ctx.user.name} le ${C.nowIso()}`, message: null }); return { message: 'Commande validée' }; } },
    refuse: { label: 'Refuser', danger: 1, right: 'validate_po', when: r => r.status === 'a_valider', run(r) { db.update('purchase_orders', r.id, { status: 'annulee' }); return { message: 'Commande refusée' }; } },
    send: { label: 'Envoyer au fournisseur', primary: 1, when: r => r.status === 'validee', run(r) {
      const sup = db.get('suppliers', r.supplier_id);
      C.sendMail({ to: sup.email, subject: `Bon de commande ${r.ref} — ${C.settings().company_name}`, body: `Bonjour,\n\nVeuillez trouver notre commande ${r.ref} d'un montant de ${C.eur(r.total_ht)} HT.\n\nCordialement.`, attachmentName: `${r.ref}.pdf` });
      db.update('purchase_orders', r.id, { status: 'envoyee' }); return { message: `Commande envoyée à ${sup.name}` }; } },
    create_reception: { label: 'Créer une réception', when: r => ['validee', 'envoyee', 'partielle'].includes(r.status), run(r, ctx) {
      const id = E.create(E.sys(ctx), 'receptions', { order_id: r.id, date: C.today() }, { silent: true });
      for (const l of db.all('SELECT * FROM purchase_order_lines WHERE order_id=?', r.id)) {
        const rest = r2(l.qty - (l.qty_received || 0));
        if (rest > 0) db.insert('reception_lines', { reception_id: id, order_line_id: l.id, item_id: l.item_id, qty_ordered: rest, qty: rest, state: 'conforme', created_at: C.nowIso() });
      }
      return { message: 'Réception créée : ajuster les quantités reçues puis valider', open: `#/m/receptions/${id}` };
    } },
    cancel: { label: 'Annuler', danger: 1, when: r => ['brouillon', 'validee', 'envoyee'].includes(r.status) && !db.val('SELECT SUM(qty_received) FROM purchase_order_lines WHERE order_id=?', r.id), run(r) { db.update('purchase_orders', r.id, { status: 'annulee' }); return { message: 'Commande annulée' }; } },
  },
});

// ───────── Réceptions ─────────
E.register('receptions', {
  locked: r => r.status === 'validee',
  actions: {
    validate: { label: 'Valider la réception', primary: 1, when: r => r.status === 'brouillon', run(r, ctx) {
      const po = db.get('purchase_orders', r.order_id);
      let received = 0, refused = 0;
      for (const l of db.all('SELECT * FROM reception_lines WHERE reception_id=?', r.id)) {
        if (!l.qty || l.qty <= 0) continue;
        if (l.state === 'non_conforme') { refused++; continue; }
        const ol = l.order_line_id ? db.get('purchase_order_lines', l.order_line_id) : db.one('SELECT * FROM purchase_order_lines WHERE order_id=? AND item_id=?', po.id, l.item_id);
        const price = ol ? ol.price : db.get('items', l.item_id).price;
        L.stockIn(l.item_id, po.warehouse_id, l.qty, price, { ref: r.ref, type: 'entree', cc: po.cost_center_id, origin: { model: 'receptions', id: r.id } });
        if (ol) db.update('purchase_order_lines', ol.id, { qty_received: r2((ol.qty_received || 0) + l.qty) });
        received += l.qty;
      }
      db.update('receptions', r.id, { status: 'validee' });
      const lines = db.all('SELECT * FROM purchase_order_lines WHERE order_id=?', po.id);
      const full = lines.every(l => (l.qty_received || 0) >= l.qty - 1e-9);
      const any = lines.some(l => (l.qty_received || 0) > 0);
      const status = full ? 'recue' : any ? 'partielle' : po.status;
      db.update('purchase_orders', po.id, { status });
      C.activity('purchase_orders', po.id, `Réception ${r.ref} validée — ${full ? 'commande reçue' : any ? 'partiellement reçue' : 'aucune entrée en stock'}`, ctx);
      // suivi fournisseur : livraison à l'heure ?
      if (full) {
        const exists = db.one("SELECT id FROM supplier_invoices WHERE order_id=?", po.id);
        if (!exists) {
          const total = r2(lines.reduce((a, l) => a + l.qty_received * l.price, 0));
          const invId = E.create(E.sys(ctx), 'supplier_invoices', { supplier_id: po.supplier_id, order_id: po.id, date: C.today(), total_ht: total, cost_center_id: po.cost_center_id, account: '6063', number: `À recevoir — ${po.ref}` }, { silent: true });
          C.activity('supplier_invoices', invId, `Facture pré-générée à la réception complète de ${po.ref}`, ctx);
        }
      }
      return { message: `Réception validée : ${received} unité(s) entrée(s) en stock${refused ? `, ${refused} ligne(s) non conforme(s) refusée(s)` : ''}. Commande « ${E.groupLabel(require('../schema').purchase_orders.fieldMap.status, status)} ».` };
    } },
  },
});

// ───────── Sorties de stock ─────────
E.register('stock_outputs', {
  locked: r => r.status === 'validee',
  beforeSave(rec) { if (!rec.date) rec.date = C.today(); if (rec.type === 'transfert' && !rec.dest_warehouse_id) throw new UserError('Indiquer le dépôt de destination.'); if (rec.type === 'transfert' && rec.dest_warehouse_id === rec.warehouse_id) throw new UserError('Dépôt source et destination identiques.'); },
  actions: {
    validate: { label: 'Valider la sortie', primary: 1, when: r => r.status === 'brouillon', run(r) {
      let total = 0;
      const lines = db.all('SELECT * FROM stock_output_lines WHERE output_id=?', r.id);
      if (!lines.length) throw new UserError('Ajouter au moins une ligne.');
      for (const l of lines) {
        const res = L.stockOut(l.item_id, r.warehouse_id, l.qty, { ref: r.ref, type: r.type === 'transfert' ? 'transfert' : 'sortie', cc: r.cost_center_id, origin: { model: 'stock_outputs', id: r.id } });
        if (r.type === 'transfert') L.stockIn(l.item_id, r.dest_warehouse_id, l.qty, res.unit_cost, { ref: r.ref, type: 'transfert', origin: { model: 'stock_outputs', id: r.id } });
        db.update('stock_output_lines', l.id, { unit_cost: res.unit_cost, value: res.value });
        total += res.value;
      }
      db.update('stock_outputs', r.id, { status: 'validee', total: r2(total) });
      if (r.type !== 'transfert') L.analytic({ date: r.date, cc: r.cost_center_id, category: 'stock', module: 'stock', amount: total, label: `${r.ref} ${r.type === 'perte' ? 'perte / casse' : 'consommation'}`, vehicle_id: r.vehicle_id, origin: { model: 'stock_outputs', id: r.id } });
      return { message: `Sortie validée — valeur ${C.eur(total)}` };
    } },
  },
});

// ───────── Inventaires ─────────
E.register('inventory_lines', {
  beforeSave(rec) {
    const inv = db.get('inventories', rec.inventory_id);
    if (rec.qty_theoretical == null) rec.qty_theoretical = L.available(rec.item_id, inv.warehouse_id);
    rec.gap = r2((rec.qty_counted ?? rec.qty_theoretical) - rec.qty_theoretical);
    const lv = db.one('SELECT * FROM stock_levels WHERE item_id=? AND warehouse_id=?', rec.item_id, inv.warehouse_id);
    const uc = lv && lv.qty ? lv.value / lv.qty : (db.get('items', rec.item_id).avg_cost || db.get('items', rec.item_id).price || 0);
    rec.gap_value = r2(rec.gap * uc);
  },
  afterSave(rec) { db.update('inventories', rec.inventory_id, { gap_value: r2(db.val('SELECT COALESCE(SUM(gap_value),0) FROM inventory_lines WHERE inventory_id=?', rec.inventory_id)) }); },
});
E.register('inventories', {
  locked: r => r.status === 'validee',
  beforeSave(rec) { if (!rec.date) rec.date = C.today(); },
  actions: {
    load: { label: 'Charger le stock théorique', primary: 1, when: r => r.status === 'brouillon', run(r, ctx) {
      db.run('DELETE FROM inventory_lines WHERE inventory_id=?', r.id);
      const levels = db.all('SELECT * FROM stock_levels WHERE warehouse_id=? AND qty<>0', r.warehouse_id);
      for (const l of levels) E.create(E.sys(ctx), 'inventory_lines', { inventory_id: r.id, item_id: l.item_id, qty_counted: l.qty }, { silent: true });
      db.update('inventories', r.id, { status: 'en_cours' });
      return { message: `${levels.length} article(s) chargé(s) : saisir les quantités comptées` };
    } },
    validate: { label: 'Valider (ajustements)', primary: 1, when: r => r.status === 'en_cours', run(r) {
      let n = 0, val = 0;
      for (const l of db.all('SELECT * FROM inventory_lines WHERE inventory_id=? AND gap<>0', r.id)) {
        if (l.gap > 0) { const uc = l.gap_value / l.gap; L.stockIn(l.item_id, r.warehouse_id, l.gap, uc, { ref: r.ref, type: 'ajustement', origin: { model: 'inventories', id: r.id } }); }
        else L.stockOut(l.item_id, r.warehouse_id, -l.gap, { ref: r.ref, type: 'ajustement', origin: { model: 'inventories', id: r.id } });
        n++; val += l.gap_value;
      }
      db.update('inventories', r.id, { status: 'validee', gap_value: r2(val) });
      return { message: `${n} ajustement(s) de stock créé(s) ; écart valorisé ${C.eur(val)}` };
    } },
  },
});

// ───────── Articles, fournisseurs, contrats-cadres ─────────
E.register('items', { decorate(o) { o.qty_total = r2(db.val('SELECT COALESCE(SUM(qty),0) FROM stock_levels WHERE item_id=?', o.id)); } });
E.register('framework_contracts', {
  decorate(o) {
    o.consumed = r2(db.val("SELECT COALESCE(SUM(total_ht),0) FROM purchase_orders WHERE supplier_id=? AND status NOT IN ('brouillon','annulee') AND date>=COALESCE(?, '0000') AND date<=COALESCE(?, '9999')", o.supplier_id, o.date_start, o.date_end));
    o.consumed_pct = o.ceiling ? Math.round((o.consumed / o.ceiling) * 100) : null;
    o.expiring = o.date_end && o.date_end <= C.addDays(C.today(), 60);
  },
});
E.register('suppliers', {
  decorate(o) {
    const y = C.today().slice(0, 4);
    o.purchases_year = r2(db.val("SELECT COALESCE(SUM(total_ht),0) FROM purchase_orders WHERE supplier_id=? AND status NOT IN ('brouillon','annulee','a_valider') AND date>=?", o.id, `${y}-01-01`));
    const rc = db.one("SELECT COUNT(*) n, SUM(CASE WHEN r.date <= COALESCE(p.expected_date, r.date) THEN 1 ELSE 0 END) ok FROM receptions r JOIN purchase_orders p ON p.id=r.order_id WHERE p.supplier_id=? AND r.status='validee'", o.id);
    o.on_time_rate = rc.n ? Math.round((rc.ok / rc.n) * 100) : null;
  },
});

// ───────── Réapprovisionnement ─────────
function replenishment() {
  const out = [];
  for (const it of db.all('SELECT * FROM items WHERE min_stock > 0')) {
    const stock = db.val('SELECT COALESCE(SUM(qty),0) FROM stock_levels WHERE item_id=?', it.id);
    const onOrder = db.val("SELECT COALESCE(SUM(l.qty - COALESCE(l.qty_received,0)),0) FROM purchase_order_lines l JOIN purchase_orders p ON p.id=l.order_id WHERE l.item_id=? AND p.status NOT IN ('recue','annulee')", it.id);
    if (stock + onOrder < it.min_stock) {
      const qty = Math.max(it.reorder_qty || 0, it.min_stock - stock - onOrder);
      out.push({ item_id: it.id, ref: it.ref, name: it.name, supplier_id: it.supplier_id, supplier: E.nameOf('suppliers', it.supplier_id), stock: r2(stock), on_order: r2(onOrder), min_stock: it.min_stock, qty: r2(qty), price: it.price, amount: r2(qty * it.price) });
    }
  }
  return out;
}
function generateReplenishment(itemIds, ctx) {
  const props = replenishment().filter(p => !itemIds || itemIds.map(Number).includes(p.item_id));
  const wh = require('./fleet').workshopWarehouse();
  const bySup = {};
  for (const p of props) (bySup[p.supplier_id || 0] = bySup[p.supplier_id || 0] || []).push(p);
  const refs = [];
  for (const [sup, ps] of Object.entries(bySup)) {
    if (sup === '0') continue;
    const poId = E.create(E.sys(ctx), 'purchase_orders', { supplier_id: Number(sup), date: C.today(), warehouse_id: wh.id, cost_center_id: C.settings() && (db.one("SELECT cost_center_id FROM sites WHERE id=?", wh.site_id) || {}).cost_center_id }, { silent: true });
    for (const p of ps) E.create(E.sys(ctx), 'purchase_order_lines', { order_id: poId, item_id: p.item_id, qty: p.qty, price: p.price }, { silent: true });
    refs.push(db.get('purchase_orders', poId).ref);
    C.activity('purchase_orders', poId, 'Créée par le réapprovisionnement automatique', ctx);
  }
  C.audit(ctx, 'action', 'purchase_orders', null, `Réapprovisionnement : ${refs.join(', ')}`);
  return { message: `${refs.length} commande(s) brouillon créée(s) : ${refs.join(', ') || '—'}`, refs };
}

function stockOverview() {
  const byCat = db.all('SELECT i.category, SUM(s.value) value, SUM(s.qty) qty FROM stock_levels s JOIN items i ON i.id=s.item_id GROUP BY i.category ORDER BY value DESC');
  const total = r2(byCat.reduce((a, c) => a + (c.value || 0), 0));
  const below = replenishment();
  const openPo = db.one("SELECT COUNT(*) n, COALESCE(SUM(total_ht),0) v FROM purchase_orders WHERE status IN ('a_valider','validee','envoyee','partielle')");
  const since = C.addDays(C.today(), -30);
  const flows = db.one("SELECT SUM(CASE WHEN qty>0 THEN value ELSE 0 END) inv, SUM(CASE WHEN qty<0 THEN -value ELSE 0 END) outv FROM stock_moves WHERE ts>=?", since);
  const recent = db.all('SELECT * FROM stock_moves ORDER BY id DESC LIMIT 12').map(m => ({ ...m, item: E.nameOf('items', m.item_id), warehouse: E.nameOf('warehouses', m.warehouse_id) }));
  const byWh = db.all('SELECT w.name, SUM(s.value) value FROM stock_levels s JOIN warehouses w ON w.id=s.warehouse_id GROUP BY w.id ORDER BY value DESC');
  return { total, byCat: byCat.map(c => ({ ...c, value: r2(c.value) })), byWh, below, openPo: { count: openPo.n, value: r2(openPo.v) }, flows: { in: r2(flows.inv), out: r2(flows.outv) }, recent, refs: db.val('SELECT COUNT(*) FROM items') };
}

module.exports = { replenishment, generateReplenishment, stockOverview };
