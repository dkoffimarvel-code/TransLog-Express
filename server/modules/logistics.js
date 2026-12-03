'use strict';
// Entrepôt (WMS) et Logistique : emplacements, réceptions avec rangement dirigé, stock par emplacement et par lot,
// préparation FIFO, expéditions (flotte TransLog ou affrètement), suivi, facturation logistique mensuelle.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const { UserError, r2 } = C;

const PICK_ZONES = "('stockage','froid','preparation')";
const palletsOf = (p, qty) => (qty > 0 ? Math.ceil(qty / Math.max(1, Number(p.units_per_pallet) || 1)) : 0);
const nowTs = () => C.nowIso().replace('T', ' ').slice(0, 19);

// ───────── Stock ─────────
function locationLoad(locId) {
  return db.all('SELECT s.qty, p.units_per_pallet FROM wms_stock s JOIN wms_products p ON p.id=s.product_id WHERE s.location_id=? AND s.qty>0', locId).reduce((a, x) => a + palletsOf(x, x.qty), 0);
}
function move(o) { db.insert('wms_moves', { ts: nowTs(), created_at: C.nowIso(), ...o }); }
function addStock({ product, location, lot, qty, ref, origin, date }) {
  if (!(qty > 0)) return;
  const loc = db.get('wms_locations', location);
  const row = db.one('SELECT * FROM wms_stock WHERE product_id=? AND location_id=? AND COALESCE(lot,\'\')=COALESCE(?,\'\')', product.id, location, lot || null);
  if (row) db.update('wms_stock', row.id, { qty: r2(row.qty + qty) });
  else db.insert('wms_stock', { product_id: product.id, client_id: product.client_id, warehouse_id: loc.warehouse_id, location_id: location, lot: lot || null, qty: r2(qty), received_date: date || C.today(), created_at: C.nowIso() });
  move({ ref, product_id: product.id, client_id: product.client_id, warehouse_id: loc.warehouse_id, location_id: location, type: 'entree', qty: r2(qty), lot: lot || null, origin_model: origin && origin.model, origin_id: origin && origin.id });
}
function takeStock({ product, location, lot, qty, ref, origin, type = 'sortie' }) {
  const row = db.one('SELECT * FROM wms_stock WHERE product_id=? AND location_id=? AND COALESCE(lot,\'\')=COALESCE(?,\'\')', product.id, location, lot || null);
  const loc = db.get('wms_locations', location);
  if (!row || row.qty < qty - 1e-9) throw new UserError(`Stock insuffisant : ${product.sku} en ${loc ? loc.code : '?'}${lot ? ' lot ' + lot : ''} (disponible ${row ? row.qty : 0}, demandé ${qty}).`);
  const rest = r2(row.qty - qty);
  if (rest <= 0) db.run('DELETE FROM wms_stock WHERE id=?', row.id); else db.update('wms_stock', row.id, { qty: rest });
  move({ ref, product_id: product.id, client_id: product.client_id, warehouse_id: loc.warehouse_id, location_id: location, type, qty: -r2(qty), lot: lot || null, origin_model: origin && origin.model, origin_id: origin && origin.id });
}
// Rangement dirigé : emplacement déjà occupé par l'article avec de la place, sinon emplacement libre de la bonne zone.
function suggestLocation(warehouseId, product, pallets, plan = {}) {
  const zone = ['frais', 'surgele'].includes(product.temperature) ? 'froid' : 'stockage';
  const locs = db.all('SELECT * FROM wms_locations WHERE warehouse_id=? AND zone=? AND COALESCE(active,1)=1 ORDER BY code', warehouseId, zone);
  const free = l => (Number(l.capacity) || 1) - locationLoad(l.id) - (plan[l.id] || 0);
  const same = new Set(db.all('SELECT DISTINCT location_id FROM wms_stock WHERE product_id=? AND warehouse_id=? AND qty>0', product.id, warehouseId).map(x => x.location_id));
  const pick = locs.find(l => same.has(l.id) && free(l) >= pallets) || locs.find(l => free(l) >= pallets) || locs.filter(l => free(l) > 0).sort((a, b) => free(b) - free(a))[0];
  if (!pick) throw new UserError(`Plus d'emplacement libre en zone « ${zone} » pour ${product.sku}.`);
  plan[pick.id] = (plan[pick.id] || 0) + pallets;
  return pick.id;
}
function quarantineLocation(warehouseId) { const l = db.one("SELECT id FROM wms_locations WHERE warehouse_id=? AND zone='quarantaine' ORDER BY id LIMIT 1", warehouseId); return l && l.id; }

// ───────── Référentiel ─────────
E.register('wms_warehouses', {
  decorate(o) {
    o.capacity = Number(db.val(`SELECT COALESCE(SUM(capacity),0) FROM wms_locations WHERE warehouse_id=? AND zone IN ${PICK_ZONES} AND COALESCE(active,1)=1`, o.id));
    o.occupied = db.all('SELECT s.qty, p.units_per_pallet FROM wms_stock s JOIN wms_products p ON p.id=s.product_id WHERE s.warehouse_id=? AND s.qty>0', o.id).reduce((a, x) => a + palletsOf(x, x.qty), 0);
    o.occupancy = o.capacity ? Math.round(o.occupied / o.capacity * 1000) / 10 : null;
  },
});
E.register('wms_locations', {
  beforeSave(rec, old) {
    const dup = db.val('SELECT id FROM wms_locations WHERE warehouse_id=? AND code=? AND id<>?', rec.warehouse_id, rec.code, old ? old.id : 0);
    if (dup) throw new UserError(`L'emplacement ${rec.code} existe déjà dans cet entrepôt.`);
    if (!(Number(rec.capacity) > 0)) rec.capacity = 1;
  },
  beforeDelete(rec) { if (db.val('SELECT COUNT(*) FROM wms_stock WHERE location_id=? AND qty>0', rec.id)) throw new UserError('Emplacement occupé : vider le stock avant de le supprimer.'); },
  decorate(o) { o.occupied = locationLoad(o.id); },
});
E.register('wms_products', {
  decorate(o) { o.qty_total = r2(db.val('SELECT COALESCE(SUM(qty),0) FROM wms_stock WHERE product_id=?', o.id)); },
  beforeDelete(rec) { if (db.val('SELECT COUNT(*) FROM wms_stock WHERE product_id=? AND qty>0', rec.id)) throw new UserError('Article en stock : suppression impossible.'); },
});
E.register('wms_stock', {
  decorate(o) { const p = db.get('wms_products', o.product_id); o.pallets = p ? palletsOf(p, o.qty) : null; },
  actions: {
    transfer: { label: 'Transférer', roles: ['admin', 'logisticien'], when: r => r.qty > 0,
      params: [{ name: 'location_id', label: 'Vers l\'emplacement', type: 'ref', ref: 'wms_locations', req: 1 }, { name: 'qty', label: 'Quantité (vide = tout)', type: 'num' }],
      run(r, ctx, p) {
        const qty = p.qty === undefined || p.qty === '' ? r.qty : Number(String(p.qty).replace(',', '.'));
        if (!(qty > 0) || qty > r.qty) throw new UserError(`Quantité à transférer invalide (0 à ${r.qty}).`);
        const to = db.get('wms_locations', Number(p.location_id));
        if (!to) throw new UserError('Choisir l\'emplacement de destination.');
        if (to.warehouse_id !== r.warehouse_id) throw new UserError('Le transfert se fait à l\'intérieur d\'un même entrepôt.');
        if (to.id === r.location_id) throw new UserError('Emplacement de destination identique.');
        const product = db.get('wms_products', r.product_id);
        const ref = `TRF-${r.id}`;
        takeStock({ product, location: r.location_id, lot: r.lot, qty, ref, type: 'transfert' });
        addStock({ product, location: to.id, lot: r.lot, qty, ref, date: r.received_date });
        db.run("UPDATE wms_moves SET type='transfert' WHERE ref=? AND type='entree'", ref);
        return { message: `${qty} ${product.sku} transférés vers ${to.code}`, open: '#/m/wms_stock' };
      } },
    adjust: { label: 'Ajuster (inventaire)', roles: ['admin', 'logisticien'],
      params: [{ name: 'qty', label: 'Quantité comptée', type: 'num', req: 1 }, { name: 'reason', label: 'Motif', type: 'text' }],
      run(r, ctx, p) {
        const counted = Number(String(p.qty).replace(',', '.'));
        if (!(counted >= 0)) throw new UserError('Quantité comptée invalide.');
        const diff = r2(counted - r.qty);
        if (!diff) return { message: 'Aucun écart' };
        const product = db.get('wms_products', r.product_id);
        if (counted === 0) db.run('DELETE FROM wms_stock WHERE id=?', r.id); else db.update('wms_stock', r.id, { qty: counted });
        move({ ref: `INV-${C.today()}`, product_id: r.product_id, client_id: r.client_id, warehouse_id: r.warehouse_id, location_id: r.location_id, type: 'ajustement', qty: diff, lot: r.lot, origin_model: 'wms_stock', origin_id: r.id });
        C.audit(ctx, 'ajustement de stock', 'wms_stock', r.id, `${product.sku} : ${r.qty} → ${counted}${p.reason ? ' (' + p.reason + ')' : ''}`);
        return { message: `Stock ajusté (${diff > 0 ? '+' : ''}${diff})`, open: counted === 0 ? '#/m/wms_stock' : undefined };
      } },
  },
});

// ───────── Réceptions ─────────
function checkProductClient(productId, clientId) {
  const p = db.get('wms_products', productId);
  if (p && clientId && p.client_id !== clientId) throw new UserError(`L'article ${p.sku} appartient à un autre déposant.`);
}
E.register('wms_receipt_lines', {
  beforeSave(rec) {
    const r = db.get('wms_receipts', rec.receipt_id);
    if (r && !['attendue', 'en_cours'].includes(r.status)) throw new UserError('Réception validée : lignes non modifiables.');
    if (r) checkProductClient(rec.product_id, r.client_id);
    if (rec.location_id && r) { const l = db.get('wms_locations', rec.location_id); if (l && l.warehouse_id !== r.warehouse_id) throw new UserError('Emplacement d\'un autre entrepôt.'); }
    // Marchandise avariée : toujours rangée en quarantaine ; redevenue conforme : nouvel emplacement proposé
    if (r) {
      const zone = rec.location_id ? (db.get('wms_locations', rec.location_id) || {}).zone : null;
      if (rec.state === 'avarie' && zone !== 'quarantaine') { const q = quarantineLocation(r.warehouse_id); if (q) rec.location_id = q; }
      else if (rec.state !== 'avarie' && zone === 'quarantaine') rec.location_id = null;
    }
  },
  beforeDelete(rec) { const r = db.get('wms_receipts', rec.receipt_id); if (r && !['attendue', 'en_cours'].includes(r.status)) throw new UserError('Réception validée : lignes non modifiables.'); },
});
function proposeLocations(r) {
  const plan = {};
  let n = 0;
  for (const l of db.all('SELECT * FROM wms_receipt_lines WHERE receipt_id=? ORDER BY id', r.id)) {
    const p = db.get('wms_products', l.product_id);
    const qty = l.qty_received ?? l.qty_expected;
    const upd = {};
    if (l.qty_received == null) upd.qty_received = l.qty_expected;
    if (!l.location_id && l.state !== 'manquant' && qty > 0) { upd.location_id = l.state === 'avarie' ? (quarantineLocation(r.warehouse_id) || suggestLocation(r.warehouse_id, p, palletsOf(p, qty), plan)) : suggestLocation(r.warehouse_id, p, palletsOf(p, qty), plan); n++; }
    if (Object.keys(upd).length) db.update('wms_receipt_lines', l.id, upd);
  }
  return n;
}
E.register('wms_receipts', {
  locked: r => !['attendue', 'en_cours'].includes(r.status),
  actions: {
    start: { label: 'Commencer le déchargement', primary: 1, when: r => r.status === 'attendue', run(r) {
      if (!db.val('SELECT COUNT(*) FROM wms_receipt_lines WHERE receipt_id=?', r.id)) throw new UserError('Ajouter les lignes attendues (avis d\'expédition du client).');
      const n = proposeLocations(r);
      db.update('wms_receipts', r.id, { status: 'en_cours' });
      return { message: `Déchargement commencé : ${n} emplacement(s) de rangement proposé(s). Saisir les quantités reçues puis valider.` };
    } },
    validate: { label: 'Valider la réception', primary: 1, when: r => ['attendue', 'en_cours'].includes(r.status), run(r, ctx) {
      const lines = db.all('SELECT * FROM wms_receipt_lines WHERE receipt_id=? ORDER BY id', r.id);
      if (!lines.length) throw new UserError('Réception sans ligne.');
      proposeLocations(r);
      const gaps = []; let pallets = 0, units = 0;
      for (const l0 of lines) {
        const l = db.get('wms_receipt_lines', l0.id);
        const p = db.get('wms_products', l.product_id);
        const qty = l.state === 'manquant' ? 0 : Number(l.qty_received ?? l.qty_expected) || 0;
        if (l.state === 'manquant' && l.qty_received) db.update('wms_receipt_lines', l.id, { qty_received: 0 });
        if (qty !== Number(l.qty_expected)) gaps.push(`${p.sku} : ${qty} reçu(s) / ${l.qty_expected} attendu(s)`);
        if (l.state === 'avarie') gaps.push(`${p.sku} : avarie (${qty} en quarantaine)`);
        if (qty > 0) { addStock({ product: p, location: l.location_id, lot: l.lot, qty, ref: r.ref, origin: { model: 'wms_receipts', id: r.id } }); pallets += palletsOf(p, qty); units += qty; }
      }
      db.update('wms_receipts', r.id, { status: 'receptionnee', received_date: C.today(), pallets, discrepancies: gaps.length ? gaps.join(' ; ') : null });
      if (gaps.length) {
        const cl = db.get('clients', r.client_id);
        C.sendMail({ to: cl && cl.email, subject: `Réserves sur la réception ${r.ref}`, body: `Bonjour,\n\nLa réception ${r.ref} présente les écarts suivants :\n- ${gaps.join('\n- ')}\n\nCordialement.` });
      }
      return { message: `Réception validée : ${units} unité(s), ${pallets} palette(s) rangée(s)${gaps.length ? ` — ${gaps.length} écart(s) signalé(s) au client` : ''}` };
    } },
    cancel: { label: 'Annuler', danger: 1, confirm: 'Annuler cette réception ?', when: r => ['attendue', 'en_cours'].includes(r.status), run(r) { db.update('wms_receipts', r.id, { status: 'annulee' }); return { message: 'Réception annulée' }; } },
  },
});

// ───────── Préparations ─────────
E.register('wms_order_lines', {
  beforeSave(rec, old) {
    const o = db.get('wms_orders', rec.order_id);
    if (o && o.status !== 'a_preparer' && !(old && rec.qty === old.qty && rec.product_id === old.product_id)) throw new UserError('Préparation lancée : lignes non modifiables.');
    if (o) checkProductClient(rec.product_id, o.client_id);
    if (!(Number(rec.qty) > 0)) throw new UserError('Quantité à préparer invalide.');
  },
  beforeDelete(rec) { const o = db.get('wms_orders', rec.order_id); if (o && o.status !== 'a_preparer') throw new UserError('Préparation lancée : lignes non modifiables.'); },
});
function available(productId, warehouseId) {
  return r2(db.val(`SELECT COALESCE(SUM(s.qty),0) FROM wms_stock s JOIN wms_locations l ON l.id=s.location_id WHERE s.product_id=? AND s.warehouse_id=? AND l.zone IN ${PICK_ZONES}`, productId, warehouseId)
    - db.val("SELECT COALESCE(SUM(ol.qty),0) FROM wms_order_lines ol JOIN wms_orders o ON o.id=ol.order_id WHERE ol.product_id=? AND o.warehouse_id=? AND o.status='en_preparation'", productId, warehouseId));
}
function allocate(o) {
  const lines = db.all('SELECT * FROM wms_order_lines WHERE order_id=? ORDER BY id', o.id);
  if (!lines.length) throw new UserError('Préparation sans ligne.');
  const short = [];
  const need = {};
  for (const l of lines) need[l.product_id] = (need[l.product_id] || 0) + Number(l.qty);
  for (const [pid, q] of Object.entries(need)) { const a = available(Number(pid), o.warehouse_id); if (a < q) { const p = db.get('wms_products', Number(pid)); short.push(`${p.sku} (disponible ${Math.max(0, a)}, demandé ${q})`); } }
  if (short.length) throw new UserError('Stock insuffisant : ' + short.join(' ; '));
  // Réservations déjà faites par d'autres préparations en cours, par emplacement et lot
  const reserved = {};
  for (const x of db.all("SELECT ol.product_id, ol.location_id, COALESCE(ol.lot,'') lot, SUM(ol.qty) q FROM wms_order_lines ol JOIN wms_orders oo ON oo.id=ol.order_id WHERE oo.status='en_preparation' AND oo.warehouse_id=? GROUP BY ol.product_id, ol.location_id, COALESCE(ol.lot,'')", o.warehouse_id)) reserved[`${x.product_id}|${x.location_id}|${x.lot}`] = Number(x.q);
  for (const l of lines) {
    let rest = Number(l.qty); let first = true;
    const rows = db.all(`SELECT s.* FROM wms_stock s JOIN wms_locations loc ON loc.id=s.location_id WHERE s.product_id=? AND s.warehouse_id=? AND loc.zone IN ${PICK_ZONES} AND s.qty>0 ORDER BY s.received_date, s.id`, l.product_id, o.warehouse_id);
    for (const s of rows) {
      if (rest <= 0) break;
      const k = `${s.product_id}|${s.location_id}|${s.lot || ''}`;
      const free = r2(s.qty - (reserved[k] || 0));
      if (free <= 0) continue;
      const q = Math.min(free, rest);
      reserved[k] = (reserved[k] || 0) + q;
      if (first) { db.update('wms_order_lines', l.id, { qty: q, location_id: s.location_id, lot: s.lot }); first = false; }
      else db.insert('wms_order_lines', { order_id: o.id, product_id: l.product_id, qty: q, location_id: s.location_id, lot: s.lot, created_at: C.nowIso() });
      rest = r2(rest - q);
    }
    if (rest > 0) throw new UserError('Allocation impossible : stock modifié entre-temps, relancer.');
  }
}
E.register('wms_orders', {
  locked: r => r.status !== 'a_preparer',
  beforeSave(rec) { if (!rec.date) rec.date = C.today(); if (!rec.ship_date) rec.ship_date = rec.date; },
  actions: {
    start_picking: { label: 'Lancer la préparation', primary: 1, when: r => r.status === 'a_preparer', run(r) {
      allocate(r);
      db.update('wms_orders', r.id, { status: 'en_preparation' });
      const n = db.val('SELECT COUNT(*) FROM wms_order_lines WHERE order_id=?', r.id);
      return { message: `Préparation lancée : ${n} ligne(s) de prélèvement attribuées (premier entré, premier sorti)` };
    } },
    validate_picking: { label: 'Valider la préparation', primary: 1, when: r => r.status === 'en_preparation',
      params: [{ name: 'packages', label: 'Nombre de colis (vide = calcul automatique)', type: 'int' }],
      run(r, ctx, p) {
        let weight = 0, units = 0;
        for (const l of db.all('SELECT * FROM wms_order_lines WHERE order_id=? ORDER BY id', r.id)) {
          const prod = db.get('wms_products', l.product_id);
          takeStock({ product: prod, location: l.location_id, lot: l.lot, qty: Number(l.qty), ref: r.ref, origin: { model: 'wms_orders', id: r.id } });
          db.update('wms_order_lines', l.id, { qty_picked: l.qty });
          weight += Number(l.qty) * (Number(prod.weight_kg) || 0); units += Number(l.qty);
        }
        const packages = Number(p.packages) > 0 ? Number(p.packages) : Math.max(1, Math.round(units));
        db.update('wms_orders', r.id, { status: 'preparee', weight_kg: r2(weight), packages, picked_by: ctx.user.name });
        return { message: `Préparation validée : ${packages} colis, ${r2(weight)} kg` };
      } },
    ship: { label: 'Expédier', primary: 1, when: r => r.status === 'preparee', run(r, ctx) {
      const id = E.create(E.sys(ctx), 'shipments', { client_id: r.client_id, consignee: r.consignee, address: r.address, ship_date: C.today(), packages: r.packages, weight_kg: r.weight_kg, price: shipmentPrice(r.weight_kg) }, { silent: true });
      db.update('shipments', id, { wms_order_id: r.id });
      addEvent(id, 'Créée', E.nameOf('wms_warehouses', r.warehouse_id), `Depuis la préparation ${r.ref}`);
      db.update('wms_orders', r.id, { status: 'expediee', shipment_id: id });
      return { message: `Expédition ${db.get('shipments', id).ref} créée : choisir la flotte ou un affréteur`, open: `#/m/shipments/${id}` };
    } },
    cancel: { label: 'Annuler', danger: 1, confirm: 'Annuler cette préparation ? Les emplacements réservés sont libérés.', when: r => ['a_preparer', 'en_preparation'].includes(r.status), run(r) {
      db.run('UPDATE wms_order_lines SET location_id=NULL, lot=NULL WHERE order_id=?', r.id);
      db.update('wms_orders', r.id, { status: 'annulee' }); return { message: 'Préparation annulée' };
    } },
  },
});

// ───────── Expéditions ─────────
function svcPrice(code, def) { const s = db.one('SELECT price FROM services WHERE code=? AND COALESCE(active,1)=1', code); return s ? Number(s.price) : def; }
function shipmentPrice(weight) { return r2(svcPrice('EXP-FORFAIT', 45) + (Number(weight) || 0) / 100 * svcPrice('EXP-100KG', 6)); }
// Événement de suivi : alimente la chronologie, le dernier statut connu et les notifications client
function addEvent(shipmentId, status, location, comment, opts = {}) {
  const ts = opts.ts || nowTs();
  db.insert('shipment_events', { shipment_id: shipmentId, ts, status, location: location || null, comment: comment || null, source: opts.source || 'interne', carrier_id: opts.carrier_id || null, lat: opts.lat ?? null, lng: opts.lng ?? null, created_at: C.nowIso() });
  db.update('shipments', shipmentId, { last_event: `${status}${location ? ' — ' + location : ''}`, last_event_at: ts });
  require('./tracking').notify(shipmentId, status, comment);
}
function geoNear(addr) {
  const site = db.one("SELECT * FROM sites WHERE type='depot' ORDER BY id LIMIT 1");
  if (!site || site.lat == null) return {};
  const h = [...String(addr || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100000, 11);
  return { site_id: site.id, lat: r2(site.lat + ((h % 100) - 50) / 400), lng: r2(site.lng + ((Math.floor(h / 100) % 100) - 50) / 300) };
}
const OPEN = ['a_planifier', 'planifiee', 'en_transit', 'incident'];
const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
// Code de suivi public : aléatoire et non séquentiel (aucune énumération possible)
function publicCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c; do { c = 'TL' + Array.from(require('crypto').randomBytes(8), b => A[b % A.length]).join(''); } while (db.val('SELECT COUNT(*) FROM shipments WHERE public_code=?', c)); return c; }
E.register('shipments', {
  locked: r => ['livree', 'annulee'].includes(r.status),
  beforeSave(rec, old) {
    if (!rec.ship_date) rec.ship_date = C.today();
    if (!rec.expected_date) rec.expected_date = C.addDays(rec.ship_date, 1);
    if (!rec.public_code) rec.public_code = publicCode();
    rec.country_dest = String(rec.country_dest || 'FR').toUpperCase().slice(0, 2);
    // Hors Union européenne : formalités de douane obligatoires
    if (!EU.includes(rec.country_dest) && (!old || old.country_dest !== rec.country_dest)) rec.customs_required = 1;
  },
  decorate(o) { o.margin = o.price != null && o.cost != null ? r2(o.price - o.cost) : null; o.tracking_url = o.public_code ? `/suivi?code=${o.public_code}` : null; },
  actions: {
    create_customs: { label: 'Créer la déclaration en douane', when: r => r.customs_required && !r.customs_declaration_id && !['livree', 'annulee'].includes(r.status), run(r, ctx) {
      const exp = !EU.includes(r.country_dest || 'FR');
      const id = E.create(E.sys(ctx), 'customs_declarations', { type: exp ? 'export' : 'transit', regime: exp ? 'EX-A' : 'T1', client_id: r.client_id, shipment_id: r.id, country_origin: 'FR', country_dest: r.country_dest, owner: ctx.user.name }, { silent: true });
      db.update('shipments', r.id, { customs_declaration_id: id });
      return { message: `Déclaration ${db.get('customs_declarations', id).ref} créée : saisir les articles puis la déposer`, open: `#/m/customs_declarations/${id}` };
    } },
    assign_fleet: { label: 'Confier à la flotte TransLog', primary: 1, when: r => r.status === 'a_planifier', run(r, ctx) {
      customsGate(r);
      const tid = E.create(E.sys(ctx), 'transport_orders', { client_id: r.client_id, consignee: r.consignee, address: r.address, date: r.ship_date < C.today() ? C.today() : r.ship_date, weight_kg: r.weight_kg || 100, priority: 'normale', ...geoNear(r.address) }, { silent: true });
      db.update('shipments', r.id, { mode: 'flotte', carrier_id: null, transport_order_id: tid, status: 'planifiee', tracking: r.ref });
      addEvent(r.id, 'Planifiée', null, `Ordre de transport ${db.get('transport_orders', tid).ref}`);
      return { message: `Ordre de transport ${db.get('transport_orders', tid).ref} créé pour l'exploitation` };
    } },
    charter: { label: 'Affréter', when: r => r.status === 'a_planifier',
      params: [{ name: 'carrier_id', label: 'Transporteur', type: 'ref', ref: 'carriers', req: 1 }, { name: 'cost', label: 'Coût d\'achat (€ HT)', type: 'money', req: 1 }],
      run(r, ctx, p) {
        customsGate(r);
        const c = db.get('carriers', Number(p.carrier_id));
        if (!c) throw new UserError('Choisir un transporteur.');
        const cost = E.parseNum(p.cost);
        if (!(cost > 0)) throw new UserError('Saisir le coût d\'achat de l\'affrètement.');
        const tracking = `${c.code}-${String(r.ref).replace(/\D/g, '')}`;
        db.update('shipments', r.id, { mode: c.type === 'affreteur' ? 'affretement' : 'messagerie', carrier_id: c.id, cost, tracking, status: 'planifiee' });
        C.sendMail({ to: c.email, subject: `Ordre d'affrètement ${r.ref}`, body: `Bonjour,\n\nMerci d'enlever l'expédition ${r.ref} (${r.packages || '?'} colis, ${r.weight_kg || '?'} kg) le ${r.ship_date} pour ${r.consignee}, ${r.address}.\nPrix convenu : ${C.eur(cost)} HT.\n\nCordialement.` });
        addEvent(r.id, 'Planifiée', null, `Affrétée à ${c.name} — suivi ${tracking}`);
        return { message: `Expédition confiée à ${c.name} (suivi ${tracking})` };
      } },
    in_transit: { label: 'Prise en charge', when: r => r.status === 'planifiee', run(r) { customsGate(r); db.update('shipments', r.id, { status: 'en_transit' }); addEvent(r.id, 'En transit', null, 'Prise en charge par le transporteur'); return { message: 'Expédition en transit' }; } },
    deliver: { label: 'Confirmer la livraison', primary: 1, when: r => ['planifiee', 'en_transit', 'incident'].includes(r.status),
      params: [{ name: 'receiver', label: 'Réceptionnaire', type: 'text', req: 1 }],
      run(r, ctx, p) {
        if (!p.receiver) throw new UserError('Indiquer le nom du réceptionnaire.');
        markDelivered(r, p.receiver);
        return { message: 'Livraison confirmée' };
      } },
    incident: { label: 'Déclarer un incident', danger: 1, when: r => ['planifiee', 'en_transit'].includes(r.status),
      params: [{ name: 'reason', label: 'Nature', type: 'sel', req: 1, options: [['retard', 'Retard'], ['avarie', 'Avarie'], ['absent', 'Destinataire absent'], ['refus', 'Refus de livraison'], ['autre', 'Autre']] }, { name: 'comment', label: 'Commentaire', type: 'text' }],
      run(r, ctx, p) {
        const label = { retard: 'Retard', avarie: 'Avarie', absent: 'Destinataire absent', refus: 'Refus de livraison' }[p.reason] || 'Autre';
        db.update('shipments', r.id, { status: 'incident', incident: `${label}${p.comment ? ' — ' + p.comment : ''}` });
        addEvent(r.id, 'Incident', null, `${label}${p.comment ? ' — ' + p.comment : ''}`);
        return { message: 'Incident enregistré' };
      } },
    resume: { label: 'Reprendre l\'acheminement', when: r => r.status === 'incident', run(r) { db.update('shipments', r.id, { status: 'en_transit' }); addEvent(r.id, 'En transit', null, 'Acheminement repris'); return { message: 'Acheminement repris' }; } },
    cancel: { label: 'Annuler', danger: 1, confirm: 'Annuler cette expédition ?', when: r => ['a_planifier', 'planifiee'].includes(r.status), run(r) {
      if (r.transport_order_id) { const t = db.get('transport_orders', r.transport_order_id); if (t && t.status !== 'a_planifier') throw new UserError(`L'ordre de transport ${t.ref} est déjà planifié dans une tournée.`); if (t) db.update('transport_orders', t.id, { status: 'annule' }); }
      db.update('shipments', r.id, { status: 'annulee' }); addEvent(r.id, 'Annulée'); return { message: 'Expédition annulée' };
    } },
  },
});
function markDelivered(r, receiver, at, opts = {}) {
  db.update('shipments', r.id, { status: 'livree', delivered_at: at || nowTs(), receiver: receiver || null, cur_lat: null, cur_lng: null });
  addEvent(r.id, 'Livrée', r.address, receiver ? `Réceptionnée par ${receiver}` : null, opts);
  if (r.sales_order_id) db.run("UPDATE sales_orders SET status='livree' WHERE id=? AND status IN ('confirmee','en_cours')", r.sales_order_id);
  if (r.customs_declaration_id) require('./customs').onShipmentDelivered(r.customs_declaration_id);
}
// Une expédition soumise à la douane ne part pas sans mainlevée
function customsGate(r) {
  if (!r.customs_required) return;
  const d = r.customs_declaration_id && db.get('customs_declarations', r.customs_declaration_id);
  if (!d) throw new UserError(`Dédouanement requis (destination ${r.country_dest}) : créer et déposer la déclaration en douane avant le départ.`);
  if (!['mainlevee', 'apuree'].includes(d.status)) throw new UserError(`Déclaration ${d.ref} sans mainlevée (statut « ${E.groupLabel(require('../schema').customs_declarations.fieldMap.status, d.status)} ») : départ bloqué.`);
}
// Statut d'un ordre de transport mis à jour par l'exploitation, la tournée ou l'application mobile
function onTransportStatus(odtId, status) {
  const src = { source: 'flotte' };
  for (const s of db.all("SELECT * FROM shipments WHERE transport_order_id=? AND status IN ('planifiee','en_transit','incident')", odtId)) {
    if (status === 'planifie') { const t = db.one('SELECT t.ref, v.plate FROM transport_orders o JOIN tours t ON t.id=o.tour_id LEFT JOIN vehicles v ON v.id=t.vehicle_id WHERE o.id=?', odtId); if (t) addEvent(s.id, 'Planifiée', null, `Tournée ${t.ref}${t.plate ? ' — véhicule ' + t.plate : ''}`, src); }
    if (status === 'en_route' && s.status === 'planifiee') { db.update('shipments', s.id, { status: 'en_transit' }); addEvent(s.id, 'En cours de livraison', null, 'Le véhicule a quitté le dépôt', src); }
    if (status === 'livre') { const stop = db.one('SELECT * FROM tour_stops WHERE transport_order_id=? ORDER BY id DESC LIMIT 1', odtId); markDelivered(s, stop && stop.receiver, stop && stop.delivered_at, src); }
    if (status === 'echec') { db.update('shipments', s.id, { status: 'incident', incident: 'Échec de livraison (flotte)' }); addEvent(s.id, 'Incident', null, 'Échec de livraison déclaré par le conducteur', src); }
  }
  require('./commerce').onTransportStatus(odtId, status);
}
E.register('carriers', {
  decorate(o) {
    const s = db.one("SELECT COUNT(*) n, SUM(CASE WHEN substr(delivered_at,1,10) <= expected_date THEN 1 ELSE 0 END) ok FROM shipments WHERE carrier_id=? AND status='livree'", o.id);
    o.on_time_rate = Number(s.n) ? Math.round(Number(s.ok) / Number(s.n) * 1000) / 10 : null;
  },
});

// ───────── Facturation logistique mensuelle ─────────
function periodBounds(p) { return { start: `${p}-01`, end: C.periodEnd(p) }; }
function billingRates() { return { storage: svcPrice('STOCK-PAL-J', 0.45), receipt: svcPrice('RECEP-PAL', 4.5), order: svcPrice('PREP-CMD', 3.5), line: svcPrice('PREP-LIGNE', 0.6) }; }
function palletDays(clientId, start, end) {
  const prods = Object.fromEntries(db.all('SELECT id, units_per_pallet FROM wms_products WHERE client_id=?', clientId).map(p => [p.id, p]));
  const moves = db.all("SELECT product_id, substr(ts,1,10) d, qty FROM wms_moves WHERE client_id=? AND substr(ts,1,10) <= ? ORDER BY ts, id", clientId, end);
  const qty = {}; let i = 0, total = 0;
  for (let d = start; d <= end; d = C.addDays(d, 1)) {
    while (i < moves.length && moves[i].d <= d) { qty[moves[i].product_id] = (qty[moves[i].product_id] || 0) + Number(moves[i].qty); i++; }
    for (const [pid, q] of Object.entries(qty)) if (prods[pid]) total += palletsOf(prods[pid], q);
  }
  return total;
}
function logisticsBilling(period) {
  const p = period || C.prevPeriod();
  const { start, end } = periodBounds(p);
  const rates = billingRates();
  const clientIds = new Set([
    ...db.all('SELECT DISTINCT client_id FROM wms_products').map(x => x.client_id),
    ...db.all("SELECT DISTINCT client_id FROM shipments WHERE status='livree' AND invoice_id IS NULL AND substr(delivered_at,1,10) BETWEEN ? AND ? AND price IS NOT NULL", start, end).map(x => x.client_id)]);
  const rows = [];
  for (const cid of clientIds) {
    const pd = palletDays(cid, start, end);
    const recPal = Number(db.val("SELECT COALESCE(SUM(pallets),0) FROM wms_receipts WHERE client_id=? AND status='receptionnee' AND received_date BETWEEN ? AND ?", cid, start, end));
    const prep = db.one("SELECT COUNT(DISTINCT origin_id) orders, COUNT(*) lines FROM wms_moves WHERE client_id=? AND origin_model='wms_orders' AND type='sortie' AND substr(ts,1,10) BETWEEN ? AND ?", cid, start, end);
    const ship = db.one("SELECT COUNT(*) n, COALESCE(SUM(price),0) v FROM shipments WHERE client_id=? AND status='livree' AND invoice_id IS NULL AND price IS NOT NULL AND substr(delivered_at,1,10) BETWEEN ? AND ?", cid, start, end);
    const inv = db.one('SELECT id, ref FROM customer_invoices WHERE client_id=? AND logistics_period=? AND status<>\'annulee\' ORDER BY id DESC LIMIT 1', cid, p);
    const row = { client_id: cid, client: E.nameOf('clients', cid), pallet_days: pd, storage: r2(pd * rates.storage), receipt_pallets: recPal, receipts: r2(recPal * rates.receipt),
      orders: Number(prep.orders) || 0, lines: Number(prep.lines) || 0, shipments: Number(ship.n) || 0, shipments_amount: r2(ship.v), invoice: inv || null };
    row.preparation = r2(row.orders * rates.order + row.lines * rates.line);
    row.total = r2(row.storage + row.receipts + row.preparation + row.shipments_amount);
    if (row.total > 0 || row.invoice) rows.push(row);
  }
  rows.sort((a, b) => b.total - a.total);
  return { period: p, start, end, rates, rows, total: r2(rows.filter(r => !r.invoice).reduce((a, r) => a + r.total, 0)) };
}
function generateLogisticsInvoices(b, ctx) {
  if (!R.has(ctx.user.role, 'bill_logistics')) throw new UserError('Action non autorisée pour votre profil.', 403);
  const d = logisticsBilling(b.period);
  const only = Array.isArray(b.clients) && b.clients.length ? new Set(b.clients.map(Number)) : null;
  const sys = E.sys(ctx); const refs = [];
  const cc = (db.one("SELECT id FROM cost_centers WHERE type='exploitation' ORDER BY id LIMIT 1") || {}).id;
  for (const r of d.rows) {
    if (r.invoice || !(r.total > 0) || (only && !only.has(r.client_id))) continue;
    const invId = E.create(sys, 'customer_invoices', { client_id: r.client_id, date: C.today(), period_start: d.start, period_end: d.end, cost_center_id: cc }, { silent: true });
    const L = (label, qty, price) => { if (qty > 0 && price > 0) E.create(sys, 'customer_invoice_lines', { invoice_id: invId, label, qty: r2(qty), unit_price: price }, { silent: true }); };
    L(`Entreposage ${d.period} — palettes × jours`, r.pallet_days, d.rates.storage);
    L(`Réception et mise en stock ${d.period} — palettes`, r.receipt_pallets, d.rates.receipt);
    L(`Préparation de commandes ${d.period} — commandes`, r.orders, d.rates.order);
    L(`Préparation de commandes ${d.period} — lignes`, r.lines, d.rates.line);
    for (const s of db.all("SELECT * FROM shipments WHERE client_id=? AND status='livree' AND invoice_id IS NULL AND price IS NOT NULL AND substr(delivered_at,1,10) BETWEEN ? AND ? ORDER BY id", r.client_id, d.start, d.end)) {
      L(`Expédition ${s.ref} — ${s.consignee}`, 1, s.price); db.update('shipments', s.id, { invoice_id: invId });
    }
    db.update('customer_invoices', invId, { logistics_period: d.period });
    refs.push(db.get('customer_invoices', invId).ref);
  }
  return { message: refs.length ? `${refs.length} facture(s) brouillon créée(s) : ${refs.join(', ')}` : 'Rien à facturer pour cette période', refs };
}

// ───────── Tableaux de bord ─────────
function wmsDashboard() {
  const T = C.today();
  const warehouses = E.present(E.SYSTEM, 'wms_warehouses', db.all('SELECT * FROM wms_warehouses WHERE COALESCE(active,1)=1 ORDER BY code'));
  const receipts = db.all("SELECT * FROM wms_receipts WHERE status IN ('attendue','en_cours') AND expected_date <= ? ORDER BY expected_date LIMIT 20", C.addDays(T, 1)).map(r => ({ ...r, client: E.nameOf('clients', r.client_id), late: r.expected_date < T }));
  const orders = db.one("SELECT SUM(CASE WHEN status='a_preparer' THEN 1 ELSE 0 END) todo, SUM(CASE WHEN status='en_preparation' THEN 1 ELSE 0 END) doing, SUM(CASE WHEN status='preparee' THEN 1 ELSE 0 END) ready, SUM(CASE WHEN status IN ('a_preparer','en_preparation') AND priority='urgente' THEN 1 ELSE 0 END) urgent FROM wms_orders");
  const byClient = {};
  for (const s of db.all('SELECT s.client_id, s.product_id, s.qty, p.units_per_pallet FROM wms_stock s JOIN wms_products p ON p.id=s.product_id WHERE s.qty>0')) {
    const b = byClient[s.client_id] || (byClient[s.client_id] = { client_id: s.client_id, client: E.nameOf('clients', s.client_id), pallets: 0, units: 0, refs: new Set() });
    b.pallets += palletsOf(s, s.qty); b.units += Number(s.qty); b.refs.add(s.product_id);
  }
  const since = C.addDays(T, -6);
  const flows = db.all("SELECT substr(ts,1,10) d, SUM(CASE WHEN type='entree' THEN qty ELSE 0 END) inq, SUM(CASE WHEN type='sortie' THEN -qty ELSE 0 END) outq FROM wms_moves WHERE substr(ts,1,10) >= ? GROUP BY d ORDER BY d", since);
  const low = db.all('SELECT p.*, (SELECT COALESCE(SUM(qty),0) FROM wms_stock s WHERE s.product_id=p.id) stock FROM wms_products p WHERE p.min_qty > 0').filter(p => Number(p.stock) < Number(p.min_qty)).map(p => ({ id: p.id, sku: p.sku, name: p.name, client: E.nameOf('clients', p.client_id), stock: Number(p.stock), min_qty: p.min_qty }));
  return { warehouses: warehouses.map(w => ({ id: w.id, code: w.code, name: w.name, capacity: w.capacity, occupied: w.occupied, occupancy: w.occupancy })), receipts,
    orders: { todo: Number(orders.todo) || 0, doing: Number(orders.doing) || 0, ready: Number(orders.ready) || 0, urgent: Number(orders.urgent) || 0 },
    byClient: Object.values(byClient).map(b => ({ ...b, refs: b.refs.size })).sort((a, b) => b.pallets - a.pallets), flows: flows.map(f => ({ date: f.d, in: Number(f.inq) || 0, out: Number(f.outq) || 0 })), low };
}
function logisticsDashboard() {
  const T = C.today(); const since = C.addDays(T, -30);
  const byStatus = Object.fromEntries(db.all('SELECT status, COUNT(*) n FROM shipments GROUP BY status').map(x => [x.status, Number(x.n)]));
  const otif = db.one("SELECT COUNT(*) n, SUM(CASE WHEN substr(delivered_at,1,10) <= expected_date THEN 1 ELSE 0 END) ok FROM shipments WHERE status='livree' AND substr(delivered_at,1,10) >= ?", since);
  const byMode = db.all("SELECT mode, COUNT(*) n, COALESCE(SUM(price),0) price, COALESCE(SUM(cost),0) cost FROM shipments WHERE ship_date >= ? AND status<>'annulee' GROUP BY mode", since).map(x => ({ ...x, n: Number(x.n), margin: r2(x.price - x.cost) }));
  const carriers = E.present(E.SYSTEM, 'carriers', db.all('SELECT * FROM carriers WHERE COALESCE(active,1)=1 ORDER BY name')).map(c => ({ id: c.id, name: c.name, type: c.type, on_time_rate: c.on_time_rate, n: Number(db.val("SELECT COUNT(*) FROM shipments WHERE carrier_id=? AND ship_date >= ?", c.id, since)) }));
  const incidents = db.all("SELECT * FROM shipments WHERE status='incident' ORDER BY id DESC LIMIT 15").map(s => ({ ...s, client: E.nameOf('clients', s.client_id) }));
  const late = db.all("SELECT * FROM shipments WHERE status IN ('planifiee','en_transit') AND expected_date < ? ORDER BY expected_date LIMIT 15", T).map(s => ({ ...s, client: E.nameOf('clients', s.client_id) }));
  return { byStatus, otif: Number(otif.n) ? Math.round(Number(otif.ok) / Number(otif.n) * 1000) / 10 : null, delivered30: Number(otif.n) || 0, byMode, carriers, incidents, late };
}

function alerts(ctx) {
  const role = ctx.user.role; const out = [];
  const push = (app, level, label, link) => out.push({ app, level, label, link });
  if (R.can(role, 'entrepot', 'r')) {
    const late = db.val("SELECT COUNT(*) FROM wms_receipts WHERE status='attendue' AND expected_date < ?", C.today());
    if (late) push('entrepot', 'warning', `${late} réception(s) attendue(s) en retard`, '#/m/wms_receipts?filters=en_retard');
    const urg = db.val("SELECT COUNT(*) FROM wms_orders WHERE status IN ('a_preparer','en_preparation') AND priority='urgente'");
    if (urg) push('entrepot', 'danger', `${urg} préparation(s) urgente(s) en attente`, '#/m/wms_orders?filters=a_preparer');
    for (const p of wmsDashboard().low.slice(0, 10)) push('entrepot', 'warning', `Stock client sous le seuil : ${p.sku} ${p.name} (${p.stock} / ${p.min_qty})`, `#/m/wms_products/${p.id}`);
  }
  if (R.can(role, 'logistique', 'r')) {
    for (const s of db.all("SELECT * FROM shipments WHERE status='incident' ORDER BY id DESC LIMIT 10")) push('logistique', 'danger', `Incident d'expédition : ${s.ref} — ${s.incident || ''}`, `#/m/shipments/${s.id}`);
    const late = db.val("SELECT COUNT(*) FROM shipments WHERE status IN ('planifiee','en_transit') AND expected_date < ?", C.today());
    if (late) push('logistique', 'warning', `${late} expédition(s) en retard`, '#/m/shipments?filters=en_retard');
  }
  return out;
}

const screens = { wms_dashboard: () => wmsDashboard(), logistics_dashboard: () => logisticsDashboard(), logistics_billing: q => logisticsBilling(q.period) };
const actions = { logistics_billing: { generate: (b, ctx) => generateLogisticsInvoices(b, ctx) } };
module.exports = { screens, actions, actionMode: {}, alerts, onTransportStatus, addEvent, markDelivered, EU, nowTs, addStock, takeStock, suggestLocation, palletsOf, logisticsBilling, generateLogisticsInvoices, wmsDashboard, logisticsDashboard, shipmentPrice };
