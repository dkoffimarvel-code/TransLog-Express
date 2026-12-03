'use strict';
// Jeu de démonstration : CRM, Ventes, Entrepôt et Logistique.
// Les flux passent par les mêmes actions que l'interface (conversion, devis, commandes, réceptions, préparations, expéditions),
// puis sont antidatés pour donner un historique de trois mois.
const db = require('../server/lib/db');
const C = require('../server/core');

module.exports = function seedCommerce({ E, ins, clients, depots, rnd, ri, pick, T }) {
  const sys = E.SYSTEM;
  const act = (model, id, name, params) => E.action(sys, model, id, name, params || {});
  const mk = (model, data) => E.create(sys, model, data, { silent: true });
  const owners = ['Claire Moreau', 'Julien Petit', 'Sonia Haddad'];
  const backdate = (origin, id, ts) => db.run('UPDATE wms_moves SET ts=? WHERE origin_model=? AND origin_id=?', ts, origin, id);

  // ── Catalogue des prestations
  const svcDefs = [
    ['TR-KM', 'Transport routier — au km', 'transport', 'km', 1.95], ['TR-TOUR', 'Tournée de distribution', 'transport', 'tournee', 480], ['TR-FRIGO', 'Tournée frigorifique', 'transport', 'tournee', 620],
    ['TR-EXPRESS', 'Livraison express J+0', 'transport', 'forfait', 145], ['AFF-FTL', 'Affrètement camion complet', 'affretement', 'km', 1.75],
    ['STOCK-PAL-J', 'Entreposage — palette par jour', 'entreposage', 'palette_jour', 0.45], ['STOCK-FROID', 'Entreposage froid — palette par jour', 'entreposage', 'palette_jour', 0.85],
    ['RECEP-PAL', 'Réception et mise en stock — palette', 'manutention', 'palette', 4.5], ['PREP-CMD', 'Préparation — par commande', 'preparation', 'commande', 3.5],
    ['PREP-LIGNE', 'Préparation — par ligne', 'preparation', 'ligne', 0.6], ['EXP-FORFAIT', 'Expédition — forfait de base', 'transport', 'forfait', 45],
    ['EXP-100KG', 'Expédition — par tranche de 100 kg', 'transport', 'forfait', 6], ['MANUT-H', 'Manutention — heure', 'manutention', 'heure', 38], ['LOG-PROJET', 'Mise en place logistique (projet)', 'autre', 'forfait', 2500],
  ];
  const svc = {};
  for (const [code, name, category, unit, price] of svcDefs) svc[code] = ins('services', { code, name, category, unit, price, active: 1 });

  // ── CRM : contacts, pistes, opportunités, activités
  const firstNames = ['Nadia', 'Thomas', 'Élodie', 'Karim', 'Sophie', 'Marc', 'Inès', 'Paul', 'Camille', 'Yann', 'Laure', 'Hugo'];
  const lastNames = ['Bernard', 'Lefèvre', 'Dupuis', 'Benali', 'Morel', 'Girard', 'Fontaine', 'Roux', 'Faure', 'Mercier', 'Blanc', 'Guérin'];
  const jobs = ['Directeur supply chain', 'Responsable transport', 'Acheteur logistique', 'Responsable entrepôt', 'Directrice des opérations'];
  const person = () => `${pick(firstNames)} ${pick(lastNames)}`;
  clients.slice(0, 24).forEach((c, i) => {
    for (let k = 0; k < 1 + (i % 2); k++) { const n = person(); ins('crm_contacts', { client_id: c.id, name: n, job: pick(jobs), email: `${n.split(' ')[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@${c.name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 14)}.fr`, phone: `04 ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)}`, is_main: k === 0 ? 1 : 0 }); }
  });
  const prospects = ['Biocoop Distribution', 'Maison du Monde Logistique', 'Leroy Merlin Rhône', 'Fromagerie Savoyarde', 'Pharmavie Grossiste', 'Cdiscount Marketplace', 'Brasserie du Vercors', 'Seb Électroménager',
    'Vinci Matériaux', 'Lactalis Frais', 'Boulanger Sud-Est', 'Decathlon Entrepôt', 'Petit Bateau Retail', 'Danone Produits Frais', 'Boiron Laboratoires', 'Manitou Pièces', 'Rossignol Sports', 'Bonduelle Surgelés',
    'Tefal Distribution', 'Ninkasi Brasseries', 'Hermès Maroquinerie', 'Bricomarché Sud', 'Nature & Découvertes Web', 'Grand Frais Approvisionnement', 'Feu Vert Pièces', 'Weldom Est', 'Panzani Pâtes',
    'Aldi Plateforme', 'Ikea Click&Collect', 'Sanofi Vaccins', 'Michelin Pneus', 'Système U Frais', 'Alinéa Mobilier', 'Le Slip Français', 'Botanic Jardin', 'Gerflor Sols'];
  const sectors = ['distribution', 'industrie', 'agro', 'ecommerce', 'sante', 'btp', 'autre'];
  const cities = ['Lyon', 'Marseille', 'Toulouse', 'Grenoble', 'Saint-Étienne', 'Avignon', 'Valence', 'Nîmes'];
  const leadIds = [];
  prospects.forEach((company, i) => {
    const contact = person();
    const status = i < 8 ? 'nouveau' : i < 15 ? 'contacte' : i < 21 ? 'qualifie' : i < 30 ? 'qualifie' : 'perdu';
    const id = mk('crm_leads', { company, contact_name: contact, job: pick(jobs), email: `contact@${company.toLowerCase().replace(/[^a-z]/g, '').slice(0, 16)}.fr`, phone: `0${ri(1, 5)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)}`, city: pick(cities),
      sector: pick(sectors), source: pick(['site_web', 'salon', 'recommandation', 'appel_entrant', 'prospection', 'linkedin']), need: pick(['transport', 'transport', 'entreposage', 'logistique', 'mixte']),
      est_monthly: pick([2500, 4000, 6500, 9000, 12000, 18000, 25000, 40000]), status: status === 'perdu' ? 'contacte' : status, owner: owners[i % 3] });
    db.run('UPDATE crm_leads SET created_at=? WHERE id=?', `${C.addDays(T, -ri(2, 120))}T09:00:00`, id);
    if (status === 'perdu') act('crm_leads', id, 'lose', { reason: pick(['prix', 'concurrent', 'pas_de_besoin']) });
    leadIds.push({ id, status, i });
  });
  // Conversion de six pistes qualifiées (clients + opportunités)
  const converted = [];
  for (const l of leadIds.filter(x => x.i >= 21 && x.i < 27)) { act('crm_leads', l.id, 'convert'); converted.push(db.get('crm_leads', l.id)); }
  const opps = [];
  for (const l of converted) opps.push(db.one('SELECT * FROM crm_opportunities WHERE lead_id=?', l.id));
  // Opportunités sur clients existants (extension de contrat, entreposage…)
  const oppNames = ['Extension tournées frigo', 'Entreposage saisonnier', 'Logistique e-commerce', 'Navettes inter-sites', 'Plateforme régionale', 'Distribution urbaine ZFE', 'Stock avancé pièces détachées', 'Transport express pharma'];
  for (let i = 0; i < 18; i++) {
    const c = clients[(i * 3) % clients.length];
    const stage = ['decouverte', 'decouverte', 'proposition', 'proposition', 'negociation', 'negociation', 'gagnee', 'perdue'][i % 8];
    const id = mk('crm_opportunities', { name: `${c.name.split(' ')[0]} — ${oppNames[i % oppNames.length]}`, client_id: c.id, need: pick(['transport', 'entreposage', 'logistique', 'mixte']), stage: 'decouverte',
      amount: pick([24000, 36000, 48000, 60000, 85000, 120000, 150000]), expected_close: C.addDays(T, ri(-20, 90)), owner: owners[i % 3] });
    if (stage !== 'decouverte') E.update(sys, 'crm_opportunities', id, { stage }, { silent: true });
    if (stage === 'perdue') db.update('crm_opportunities', id, { lost_reason: pick(['prix', 'concurrent', 'delai']), closed_at: C.addDays(T, -ri(5, 60)) });
    if (stage === 'gagnee') db.update('crm_opportunities', id, { closed_at: C.addDays(T, -ri(5, 60)) });
    opps.push(db.get('crm_opportunities', id));
  }
  // Activités
  const subjects = { appel: ['Appel de découverte', 'Point sur les volumes', 'Relance proposition'], rdv: ['Visite de l\'entrepôt', 'Rendez-vous direction logistique', 'Présentation de l\'offre'], email: ['Envoi plaquette', 'Envoi grille tarifaire'], tache: ['Préparer la proposition', 'Calculer le prix au km'], relance: ['Relance devis', 'Relance décision'] };
  for (let i = 0; i < 70; i++) {
    const type = pick(Object.keys(subjects));
    const lead = i % 3 === 0 ? pick(leadIds.filter(x => x.status !== 'perdu')) : null;
    const opp = !lead ? pick(opps) : null;
    const date = C.addDays(T, ri(-25, 20));
    const done = date < T && rnd() < 0.75 ? 1 : 0;
    mk('crm_activities', { type, subject: pick(subjects[type]), date, done, lead_id: lead ? lead.id : null, opportunity_id: opp ? opp.id : null, client_id: opp ? opp.client_id : null, owner: owners[i % 3], notes: done ? 'Échange positif, à suivre.' : null });
  }

  // ── Ventes : devis et commandes
  const lineSet = () => pick([
    [['TR-TOUR', ri(10, 40)], ['TR-EXPRESS', ri(1, 6)]], [['TR-KM', ri(800, 4000)]], [['STOCK-PAL-J', ri(600, 3000)], ['PREP-CMD', ri(40, 200)], ['PREP-LIGNE', ri(200, 900)]],
    [['TR-FRIGO', ri(8, 25)]], [['AFF-FTL', ri(400, 1500)], ['MANUT-H', ri(4, 16)]], [['LOG-PROJET', 1], ['STOCK-PAL-J', ri(900, 2400)]]]);
  const addLines = (model, fk, id, set) => { for (const [code, qty] of set) mk(model, { [fk]: id, service_id: svc[code], qty, discount: rnd() < 0.3 ? pick([3, 5, 8]) : 0 }); };
  const openOpps = opps.filter(o => o.client_id && ['proposition', 'negociation', 'gagnee'].includes(db.get('crm_opportunities', o.id).stage));
  let qn = 0;
  for (const o of openOpps) {
    const st = db.get('crm_opportunities', o.id).stage;
    const qid = mk('sales_quotes', { client_id: o.client_id, opportunity_id: o.id, owner: o.owner, date: C.addDays(T, -ri(3, 50)) });
    addLines('sales_quote_lines', 'quote_id', qid, lineSet());
    if (st !== 'proposition' || qn % 2) act('sales_quotes', qid, 'send');
    const q = db.get('sales_quotes', qid);
    if (q.status === 'envoye' && st === 'gagnee') act('sales_quotes', qid, 'accept');
    if (q.status === 'envoye' && qn % 5 === 0) db.update('sales_quotes', qid, { valid_until: C.addDays(T, -ri(1, 6)) });
    qn++;
  }
  for (let i = 0; i < 10; i++) {
    const c = clients[(i * 5 + 2) % clients.length];
    const qid = mk('sales_quotes', { client_id: c.id, owner: owners[i % 3], date: C.addDays(T, -ri(1, 80)) });
    addLines('sales_quote_lines', 'quote_id', qid, lineSet());
    if (i < 8) act('sales_quotes', qid, 'send');
    if (i < 3) act('sales_quotes', qid, 'refuse', { reason: pick(['prix', 'concurrent']) });
    else if (i < 6) act('sales_quotes', qid, 'accept');
  }
  // Commandes : historique facturé, commandes en cours (dont transport vers l'exploitation), brouillons
  const histDates = Array.from({ length: 14 }, (_, k) => C.addDays(T, -ri(8, 95)));
  histDates.forEach((d, k) => {
    const c = clients[(k * 7 + 1) % clients.length];
    const oid = mk('sales_orders', { client_id: c.id, date: d, delivery_date: C.addDays(d, 2), owner: owners[k % 3] });
    addLines('sales_order_lines', 'order_id', oid, pick([[['STOCK-PAL-J', ri(300, 1500)], ['PREP-CMD', ri(20, 90)]], [['MANUT-H', ri(4, 20)]], [['LOG-PROJET', 1]], [['PREP-LIGNE', ri(100, 600)]]]));
    act('sales_orders', oid, 'confirm');
    act('sales_orders', oid, 'deliver');
    const r = act('sales_orders', oid, 'invoice');
    const inv = db.get('sales_orders', oid).invoice_id;
    db.update('customer_invoices', inv, { date: C.addDays(d, 3) });
    E.update(sys, 'customer_invoices', inv, { date: C.addDays(d, 3) }, { silent: true });
    act('customer_invoices', inv, 'issue');
    void r;
  });
  for (const o of db.all("SELECT * FROM sales_orders WHERE status='brouillon' ORDER BY id")) {
    const c = clients.find(x => x.id === o.client_id) || clients[0];
    E.update(sys, 'sales_orders', o.id, { consignee: `Magasin ${c.name.split(' ')[0]} ${ri(1, 40)}`, address: `${ri(1, 120)} rue du Commerce, ${c.site.name.split(' ')[0]}`, delivery_date: C.addDays(T, ri(1, 6)), weight_kg: ri(300, 2500), site_id: c.site.id }, { silent: true });
    if (o.id % 3 !== 0) act('sales_orders', o.id, 'confirm');
  }

  // ── Entrepôt : sites, emplacements, articles, réceptions, préparations
  const whDefs = [['ENT-LYO', 'Entrepôt Lyon Corbas', depots[0], 'multi', 12000, 4, 12, 3, 24], ['ENT-MAR', 'Entrepôt Marseille Vitrolles', depots[1] || depots[0], 'ambiant', 6500, 3, 10, 3, 0]];
  const whs = [];
  for (const [code, name, site, temperature, surface, aisles, cols, levels, cold] of whDefs) {
    const wid = ins('wms_warehouses', { code, name, site_id: site.id, city: site.name.split(' ')[0], surface_m2: surface, temperature, active: 1 });
    ins('wms_locations', { warehouse_id: wid, code: 'QUAI-REC', zone: 'reception', capacity: 40, active: 1 });
    ins('wms_locations', { warehouse_id: wid, code: 'QUAI-EXP', zone: 'expedition', capacity: 40, active: 1 });
    ins('wms_locations', { warehouse_id: wid, code: 'QUAR-01', zone: 'quarantaine', capacity: 10, active: 1 });
    ins('wms_locations', { warehouse_id: wid, code: 'PREP-01', zone: 'preparation', capacity: 20, active: 1 });
    for (let a = 0; a < aisles; a++) for (let c = 1; c <= cols; c++) for (let l = 1; l <= levels; l++) ins('wms_locations', { warehouse_id: wid, code: `${String.fromCharCode(65 + a)}-${String(c).padStart(2, '0')}-${l}`, zone: 'stockage', capacity: 1, active: 1 });
    for (let k = 1; k <= cold; k++) ins('wms_locations', { warehouse_id: wid, code: `F-${String(k).padStart(2, '0')}`, zone: 'froid', capacity: 2, active: 1 });
    whs.push({ id: wid, site });
  }
  const depositors = [
    [clients[0], whs[0], [['Pack eau minérale 6×1,5 L', 'ambiant', 80, 9.5], ['Café grains 1 kg', 'ambiant', 120, 1.1], ['Biscuits assortis', 'ambiant', 150, 0.8], ['Lessive 3 L', 'ambiant', 90, 3.2]]],
    [clients.find(c => c.refrigerated) || clients[1], whs[0], [['Glaces vanille 2 L', 'surgele', 160, 1.3], ['Légumes surgelés 1 kg', 'surgele', 200, 1.05], ['Pizzas surgelées ×4', 'surgele', 140, 1.6]]],
    [clients[2], whs[0], [['Carton e-commerce S', 'ambiant', 200, 1.2], ['Carton e-commerce M', 'ambiant', 120, 2.5], ['Carton e-commerce L', 'ambiant', 60, 6], ['Sachet accessoires', 'ambiant', 400, 0.3]]],
    [clients[3], whs[1], [['Plaque de plâtre BA13', 'ambiant', 50, 22], ['Sac de ciment 35 kg', 'ambiant', 40, 35], ['Carrelage 60×60 (carton)', 'ambiant', 48, 24]]],
    [clients[4], whs[1], [['Pneus 315/80 R22.5', 'ambiant', 12, 62], ['Batterie poids lourd', 'ambiant', 24, 48], ['Huile moteur 20 L', 'ambiant', 32, 18]]],
  ];
  const prods = [];
  depositors.forEach(([c, wh, items], di) => items.forEach(([name, temperature, upp, w], k) => {
    const id = mk('wms_products', { sku: `${c.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()}-${String(di + 1)}${String(k + 1).padStart(2, '0')}`, name, client_id: c.id, unit: 'colis', units_per_pallet: upp, weight_kg: w, temperature, min_qty: k === 0 ? upp * 6 : 0, barcode: `376${ri(100000000, 999999999)}` });
    prods.push({ id, client: c, wh, upp });
  }));
  // Réceptions sur trois mois, préparations et expéditions
  const carrierDefs = [['GEO', 'Geodis Affrètement', 'affreteur', 1.62, 4.2], ['HEPPNER', 'Heppner Messagerie', 'messagerie', 1.4, 3.9], ['DHL', 'DHL Freight', 'express', 2.1, 4.5], ['TLR', 'Transports Rhodaniens', 'affreteur', 1.55, 3.6], ['SCH', 'Schenker France', 'messagerie', 1.45, 4.0]];
  const carriers = carrierDefs.map(([code, name, type, ppk, rating]) => ins('carriers', { code, name, type, email: `exploitation@${name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12)}.fr`, phone: `04 ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)}`, price_per_km: ppk, rating, active: 1 }));
  const byDepositor = depositors.map(([c, wh]) => ({ c, wh, items: prods.filter(p => p.client.id === c.id) }));
  for (let w = 13; w >= 0; w--) {
    const day = C.addDays(T, -w * 7 - 3);
    for (const d of byDepositor) {
      if (w % 2 && d.c.id !== byDepositor[0].c.id) continue;
      const rid = mk('wms_receipts', { client_id: d.c.id, warehouse_id: d.wh.id, expected_date: day, carrier: pick(carrierDefs)[1], delivery_note: `BL${ri(100000, 999999)}` });
      for (const p of d.items) mk('wms_receipt_lines', { receipt_id: rid, product_id: p.id, qty_expected: p.upp * ri(1, 3), lot: `L${day.replace(/-/g, '').slice(2)}` });
      if (rnd() < 0.15) { const l = db.one('SELECT * FROM wms_receipt_lines WHERE receipt_id=? ORDER BY id LIMIT 1', rid); db.update('wms_receipt_lines', l.id, { qty_received: l.qty_expected - ri(1, 5) }); }
      act('wms_receipts', rid, 'validate');
      db.update('wms_receipts', rid, { received_date: day }); backdate('wms_receipts', rid, `${day} 07:30:00`);
      // Préparations des jours suivants
      for (let k = 0; k < 2; k++) {
        const pday = C.addDays(day, 2 + k * 2);
        if (pday >= T) continue;
        const oid = mk('wms_orders', { client_id: d.c.id, warehouse_id: d.wh.id, customer_ref: `CMD-${ri(10000, 99999)}`, date: pday, ship_date: pday, consignee: `Point de vente ${d.c.name.split(' ')[0]} ${ri(1, 60)}`, address: `${ri(1, 150)} avenue ${pick(['Jean Jaurès', 'de la Gare', 'du Port', 'Victor Hugo'])}, ${pick(cities)}` });
        for (const p of d.items.slice(0, ri(1, d.items.length))) mk('wms_order_lines', { order_id: oid, product_id: p.id, qty: ri(Math.max(1, Math.floor(p.upp / 4)), p.upp) });
        try { act('wms_orders', oid, 'start_picking'); } catch (e) { db.update('wms_orders', oid, { status: 'annulee' }); continue; }
        act('wms_orders', oid, 'validate_picking', {});
        backdate('wms_orders', oid, `${pday} 10:15:00`);
        const ship = act('wms_orders', oid, 'ship');
        const sid = db.get('wms_orders', oid).shipment_id; void ship;
        db.update('shipments', sid, { ship_date: pday, expected_date: C.addDays(pday, 1) });
        if (rnd() < 0.55) act('shipments', sid, 'charter', { carrier_id: pick(carriers), cost: String(Math.round(60 + rnd() * 140)) });
        else { db.update('shipments', sid, { mode: 'messagerie', carrier_id: pick(carriers), cost: Math.round(30 + rnd() * 60), status: 'planifiee', tracking: `MSG-${sid}` }); }
        act('shipments', sid, 'in_transit');
        if (rnd() < 0.08) { act('shipments', sid, 'incident', { reason: pick(['retard', 'absent', 'avarie']) }); if (pday < C.addDays(T, -10)) act('shipments', sid, 'deliver', { receiver: person() }); }
        else act('shipments', sid, 'deliver', { receiver: person() });
        const late = rnd() < 0.1 ? 2 : rnd() < 0.5 ? 1 : 0;
        db.run('UPDATE shipments SET delivered_at=? WHERE id=? AND status=\'livree\'', `${C.addDays(pday, late)} ${String(ri(8, 17)).padStart(2, '0')}:${String(ri(0, 59)).padStart(2, '0')}:00`, sid);
        db.run('UPDATE shipment_events SET ts=? WHERE shipment_id=?', `${pday} 11:00:00`, sid);
      }
    }
  }
  // Flux du jour : réceptions attendues, préparations à faire, expéditions à planifier
  for (const d of byDepositor.slice(0, 3)) {
    const rid = mk('wms_receipts', { client_id: d.c.id, warehouse_id: d.wh.id, expected_date: T, carrier: pick(carrierDefs)[1], delivery_note: `BL${ri(100000, 999999)}` });
    for (const p of d.items) mk('wms_receipt_lines', { receipt_id: rid, product_id: p.id, qty_expected: p.upp * ri(1, 2), lot: `L${T.replace(/-/g, '').slice(2)}` });
    const oid = mk('wms_orders', { client_id: d.c.id, warehouse_id: d.wh.id, customer_ref: `CMD-${ri(10000, 99999)}`, date: T, ship_date: T, priority: d === byDepositor[0] ? 'urgente' : 'normale', consignee: `Magasin ${d.c.name.split(' ')[0]} ${ri(1, 60)}`, address: `${ri(1, 150)} rue de la Paix, ${pick(cities)}` });
    for (const p of d.items.slice(0, 2)) mk('wms_order_lines', { order_id: oid, product_id: p.id, qty: Math.max(1, Math.floor(p.upp / 5)) });
  }
  const lateRec = mk('wms_receipts', { client_id: byDepositor[3].c.id, warehouse_id: byDepositor[3].wh.id, expected_date: C.addDays(T, -2), carrier: 'Transports Rhodaniens', delivery_note: `BL${ri(100000, 999999)}` });
  for (const p of byDepositor[3].items) mk('wms_receipt_lines', { receipt_id: lateRec, product_id: p.id, qty_expected: p.upp });
  for (let k = 0; k < 3; k++) { const c = clients[10 + k]; mk('shipments', { client_id: c.id, consignee: `Client final ${ri(1, 99)}`, address: `${ri(1, 90)} boulevard ${pick(['Gambetta', 'Pasteur', 'Carnot'])}, ${pick(cities)}`, ship_date: T, packages: ri(2, 30), weight_kg: ri(50, 900), price: ri(60, 240) }); }
  return { services: Object.keys(svc).length, leads: leadIds.length, products: prods.length };
};
