'use strict';
// Jeu de démonstration : douane (nomenclature, déclarations d'export, d'import et de transit) et tracking
// (événements reçus des transporteurs, expéditions internationales en cours).
// Les déclarations passent par les mêmes actions que l'interface (dépôt, contrôle, mainlevée, facturation).
const db = require('../server/lib/db');
const C = require('../server/core');

module.exports = function seedCustoms({ E, ins, clients, rnd, ri, pick, T }) {
  const sys = E.SYSTEM;
  const act = (model, id, name, params) => E.action(sys, model, id, name, params || {});
  const mk = (model, data) => E.create(sys, model, data, { silent: true });

  // ── Nomenclature combinée (extraits ; taux de droit indicatifs)
  const hsDefs = [
    ['84295100', 'Chargeuses à chargement frontal', 0, 0], ['84271010', 'Chariots élévateurs électriques', 4.5, 0], ['87089997', 'Parties et accessoires de véhicules automobiles', 3, 0],
    ['40112000', 'Pneumatiques neufs pour autobus ou camions', 4.5, 0], ['94036090', 'Meubles en bois', 0, 0], ['61091000', 'T-shirts en coton', 12, 0], ['64039993', 'Chaussures à semelles en caoutchouc', 8, 0],
    ['85171300', 'Téléphones intelligents', 0, 0], ['85076000', 'Accumulateurs lithium-ion', 2.7, 1, 'Fiche de données de sécurité (ADR)'], ['30049000', 'Médicaments conditionnés', 0, 1, 'Certificat BPD / autorisation ANSM'],
    ['22042109', 'Vins de raisins frais en bouteilles', 0, 1, 'Document d\'accompagnement électronique (DAE)'], ['04069099', 'Fromages', 0, 1, 'Certificat sanitaire'], ['08051020', 'Oranges fraîches', 3.2, 1, 'Certificat phytosanitaire'],
    ['39232100', 'Sacs en polymères d\'éthylène', 6.5, 0], ['73181595', 'Vis et boulons en acier', 3.7, 0], ['95030075', 'Jouets en matière plastique', 4.7, 0], ['19053119', 'Biscuits', 9, 0], ['48191000', 'Cartons en papier ondulé', 0, 0],
  ];
  const hs = {};
  for (const [code, label, duty, controlled, doc] of hsDefs) hs[code] = ins('hs_codes', { code, label, duty_rate: duty, vat_rate: code === '30049000' ? 2.1 : 20, controlled, document: doc || null, active: 1 });

  // ── Clients : EORI et adresse de notification de suivi
  clients.forEach((c, i) => {
    const siren = String(400000000 + ((c.id * 7919) % 99999999)).slice(0, 9);
    db.update('clients', c.id, { eori: i % 6 === 5 ? null : `FR${siren}00017`, tracking_notify: i % 4 === 3 ? 0 : 1, tracking_email: i % 3 === 0 ? `suivi@${c.name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 14)}.fr` : null });
  });
  const withEori = clients.filter((c, i) => i % 6 !== 5);
  const carriers = db.all('SELECT * FROM carriers ORDER BY id');
  const dests = [['CH', 'Genève', '1201'], ['CH', 'Lausanne', '1003'], ['GB', 'Londres', 'EC1A'], ['NO', 'Oslo', '0150'], ['MA', 'Casablanca', '20000'], ['US', 'New York', '10001'], ['TR', 'Istanbul', '34000']];
  const origins = ['CN', 'TR', 'US', 'MA', 'VN', 'IN'];
  const exportCodes = ['84295100', '87089997', '94036090', '22042109', '04069099', '30049000', '48191000', '73181595'];
  const importCodes = ['61091000', '64039993', '85171300', '85076000', '39232100', '95030075', '40112000', '08051020', '19053119'];
  const stamp = (id, depositDay, hours) => {
    const dep = `${depositDay}T${String(ri(8, 15)).padStart(2, '0')}:${String(ri(0, 59)).padStart(2, '0')}:00.000Z`;
    const rel = new Date(new Date(dep).getTime() + hours * 3600000).toISOString();
    db.update('customs_declarations', id, { deposited_at: dep, released_at: db.get('customs_declarations', id).released_at ? rel : null });
    db.run("UPDATE shipment_events SET ts=? WHERE source='douane' AND shipment_id=(SELECT shipment_id FROM customs_declarations WHERE id=?)", rel.replace('T', ' ').slice(0, 19), id);
  };
  let n = 0;
  // ── Historique : 12 semaines de déclarations, liées à des expéditions internationales
  for (let w = 12; w >= 1; w--) {
    for (let k = 0; k < 2; k++) {
      n++;
      const day = C.addDays(T, -w * 7 + k * 3);
      const c = withEori[(w * 2 + k) % 5];
      const type = n % 5 === 0 ? 'import' : n % 7 === 0 ? 'transit' : 'export';
      const [cc, city, zip] = pick(dests);
      let sid = null;
      if (type !== 'import') {
        sid = mk('shipments', { client_id: c.id, consignee: `${pick(['Migros', 'Coop', 'Tesco', 'Marjane', 'Rema 1000', 'Walmart', 'Migros Ticaret'])} — plateforme ${city}`, address: `${ri(1, 120)} ${pick(['Industriestrasse', 'Dock Road', 'Zone logistique', 'Harbor Street'])}, ${zip} ${city}`, country_dest: cc, ship_date: day, packages: ri(4, 40), weight_kg: ri(300, 9000), price: ri(450, 2400) });
        db.update('shipments', sid, { ship_date: day, expected_date: C.addDays(day, cc === 'US' ? 6 : 2) });
      }
      const did = mk('customs_declarations', { type, regime: type === 'export' ? 'EX-A' : type === 'import' ? 'IM-A' : 'T1', client_id: c.id, shipment_id: sid, country_origin: type === 'import' ? pick(origins) : 'FR', country_dest: type === 'import' ? 'FR' : cc,
        incoterm: pick(['DAP', 'FCA', 'EXW', 'CIF', 'DDP']), customs_office: pick(['Lyon Saint-Exupéry (FR001960)', 'Marseille Port (FR002730)', 'Le Havre Port (FR000690)']), invoice_number: `INV-${day.slice(0, 4)}-${ri(1000, 9999)}`,
        transport_doc: type === 'import' ? `MSCU${ri(1000000, 9999999)}` : `CMR ${ri(100000, 999999)}`, freight_cost: type === 'import' ? ri(600, 2800) : 0, insurance: type === 'import' ? ri(40, 200) : 0, documents_ok: 1, fees: type === 'transit' ? 45 : 65, owner: 'Déclarante en douane' });
      const codes = type === 'import' ? importCodes : exportCodes;
      for (let l = 0; l < ri(1, 4); l++) {
        const code = pick(codes);
        const value = ri(800, n % 9 === 0 ? 60000 : 14000);
        mk('customs_declaration_lines', { declaration_id: did, hs_code_id: hs[code], origin_country: type === 'import' ? db.get('customs_declarations', did).country_origin : 'FR', preference: type === 'import' && rnd() < 0.2 ? 1 : 0,
          qty: ri(10, 800), net_weight: ri(50, 2000), gross_weight: ri(60, 2300), value });
      }
      act('customs_declarations', did, 'deposit');
      let d = db.get('customs_declarations', did);
      if (d.status === 'controle') {
        if (n === 9) { act('customs_declarations', did, 'inspect', { result: 'non_conforme', comment: 'Valeur déclarée inférieure à la facture présentée' }); act('customs_declarations', did, 'rectify'); act('customs_declarations', did, 'deposit'); d = db.get('customs_declarations', did); }
        if (d.status === 'controle') act('customs_declarations', did, 'inspect', { result: 'conforme', comment: d.circuit === 'rouge' ? 'Visite physique conforme' : 'Documents conformes' });
      }
      stamp(did, day, d.circuit === 'vert' ? 0.2 : d.circuit === 'rouge' ? ri(20, 40) : ri(2, 8));
      if (sid) {
        const car = pick(carriers);
        act('shipments', sid, 'charter', { carrier_id: car.id, cost: String(ri(300, 1600)) });
        act('shipments', sid, 'in_transit');
        act('shipments', sid, 'deliver', { receiver: pick(['J. Meier', 'S. Brown', 'K. Hansen', 'Y. Alaoui', 'P. Rossi']) });
        const s = db.get('shipments', sid);
        const dl = `${C.addDays(day, cc === 'US' ? 6 : ri(1, 3))} ${String(ri(8, 17)).padStart(2, '0')}:${String(ri(0, 59)).padStart(2, '0')}:00`;
        db.update('shipments', sid, { delivered_at: dl, last_event: 'Livrée', last_event_at: dl });
        // Chronologie reçue du transporteur
        db.run("UPDATE shipment_events SET ts=? WHERE shipment_id=? AND source<>'douane'", `${day} 09:00:00`, sid);
        db.run("UPDATE shipment_events SET ts=?, source='transporteur', carrier_id=? WHERE shipment_id=? AND status='Livrée'", dl, car.id, sid);
        ins('shipment_events', { shipment_id: sid, ts: `${day} 17:40:00`, status: 'Prise en charge', location: 'Quai TransLog', source: 'transporteur', carrier_id: car.id });
        ins('shipment_events', { shipment_id: sid, ts: `${C.addDays(day, 1)} 06:10:00`, status: 'En transit', location: cc === 'CH' ? 'Bureau frontière de Bardonnex' : cc === 'GB' ? 'Calais — tunnel sous la Manche' : 'Plateforme de groupage', source: 'transporteur', carrier_id: car.id });
        void s;
      }
      if (w > 2) { try { act('customs_declarations', did, 'invoice'); const inv = db.get('customs_declarations', did).invoice_id; if (w > 4) E.action(sys, 'customer_invoices', inv, 'issue'); } catch (e) { /* facture déjà émise */ } }
      if (type === 'import' && db.get('customs_declarations', did).status === 'mainlevee' && w > 1) act('customs_declarations', did, 'discharge');
    }
  }
  // ── En cours aujourd'hui
  const today = (data, lines) => { const id = mk('customs_declarations', data); for (const l of lines) mk('customs_declaration_lines', { declaration_id: id, ...l }); return id; };
  // Expédition vers la Suisse sans déclaration (départ bloqué)
  const s1 = mk('shipments', { client_id: withEori[0].id, consignee: 'Migros — centrale de Genève', address: '12 rue de Lausanne, 1201 Genève', country_dest: 'CH', ship_date: T, packages: 18, weight_kg: 2400, price: 980 });
  // Expédition vers le Royaume-Uni avec une déclaration en brouillon
  const s2 = mk('shipments', { client_id: withEori[1].id, consignee: 'Tesco Distribution — Daventry', address: 'Royal Oak Way, NN11 8NU Daventry', country_dest: 'GB', ship_date: C.addDays(T, 1), packages: 26, weight_kg: 5200, price: 1850 });
  const d2 = today({ type: 'export', client_id: withEori[1].id, shipment_id: s2, country_origin: 'FR', country_dest: 'GB', incoterm: 'DAP', customs_office: 'Lyon Saint-Exupéry (FR001960)', transport_doc: 'CMR 448812' },
    [{ hs_code_id: hs['04069099'], origin_country: 'FR', qty: 640, net_weight: 3900, gross_weight: 4300, value: 28600 }, { hs_code_id: hs['22042109'], origin_country: 'FR', qty: 1200, net_weight: 900, gross_weight: 1250, value: 9400 }]);
  void d2;
  // Import de Chine en contrôle documentaire, import de Turquie en visite physique
  const d3 = today({ type: 'import', client_id: withEori[2].id, country_origin: 'CN', country_dest: 'FR', incoterm: 'FOB', customs_office: 'Marseille Port (FR002730)', invoice_number: `INV-${T.slice(0, 4)}-8812`, transport_doc: 'MSCU7781204', freight_cost: 2850, insurance: 120, documents_ok: 1 },
    [{ hs_code_id: hs['85076000'], origin_country: 'CN', qty: 400, net_weight: 1800, gross_weight: 2100, value: 21500 }, { hs_code_id: hs['95030075'], origin_country: 'CN', qty: 3000, net_weight: 900, gross_weight: 1100, value: 7400 }]);
  act('customs_declarations', d3, 'deposit');
  db.update('customs_declarations', d3, { deposited_at: new Date(Date.now() - 30 * 3600000).toISOString() });
  const d4 = today({ type: 'import', client_id: withEori[3].id, country_origin: 'TR', country_dest: 'FR', incoterm: 'CIF', customs_office: 'Marseille Port (FR002730)', invoice_number: `INV-${T.slice(0, 4)}-9120`, transport_doc: 'TIR 77120', freight_cost: 0, insurance: 0, documents_ok: 1 },
    [{ hs_code_id: hs['61091000'], origin_country: 'TR', preference: 1, qty: 12000, net_weight: 2400, gross_weight: 2700, value: 98000 }, { hs_code_id: hs['64039993'], origin_country: 'TR', qty: 2400, net_weight: 1900, gross_weight: 2300, value: 61000 }]);
  act('customs_declarations', d4, 'deposit');
  db.update('customs_declarations', d4, { deposited_at: new Date(Date.now() - 4 * 3600000).toISOString() });
  // Export vers la Norvège : circuit vert, en route avec un affréteur
  const s5 = mk('shipments', { client_id: withEori[4].id, consignee: 'Rema 1000 — lager Oslo', address: 'Alnabru terminal, 0668 Oslo', country_dest: 'NO', ship_date: C.addDays(T, -1), packages: 22, weight_kg: 6100, price: 2650 });
  const d5 = db.get('shipments', s5).customs_declaration_id || mk('customs_declarations', { type: 'export', client_id: withEori[4].id, shipment_id: s5, country_origin: 'FR', country_dest: 'NO', incoterm: 'DAP', customs_office: 'Lyon Saint-Exupéry (FR001960)', invoice_number: `INV-${T.slice(0, 4)}-7741`, transport_doc: 'CMR 448790', fees: 65 });
  mk('customs_declaration_lines', { declaration_id: d5, hs_code_id: hs['94036090'], origin_country: 'FR', qty: 180, net_weight: 5200, gross_weight: 6100, value: 12800 });
  act('customs_declarations', d5, 'deposit');
  if (db.get('customs_declarations', d5).status === 'controle') act('customs_declarations', d5, 'inspect', { result: 'conforme' });
  const car = carriers[0];
  db.update('shipments', s5, { ship_date: C.addDays(T, -1), expected_date: C.addDays(T, 2) });
  act('shipments', s5, 'charter', { carrier_id: car.id, cost: '1890' });
  act('shipments', s5, 'in_transit');
  db.run("UPDATE shipment_events SET ts=? WHERE shipment_id=? AND status='Dédouanée'", `${C.addDays(T, -1)} 11:40:00`, s5);
  db.run("UPDATE shipment_events SET ts=? WHERE shipment_id=? AND status='Planifiée'", `${C.addDays(T, -1)} 14:05:00`, s5);
  db.run("UPDATE shipment_events SET ts=? WHERE shipment_id=? AND status='En transit'", `${C.addDays(T, -1)} 17:30:00`, s5);
  ins('shipment_events', { shipment_id: s5, ts: `${T} 05:20:00`, status: 'En transit', location: 'Puttgarden — ferry vers Rødby', source: 'transporteur', carrier_id: car.id });
  db.update('shipments', s5, { last_event: 'En transit — Puttgarden — ferry vers Rødby', last_event_at: `${T} 05:20:00`, eta: `${C.addDays(T, 2)} 10:00` });
  // Expédition nationale en transit sans nouvelle depuis 2 jours (alerte « silence »)
  const silent = db.one("SELECT * FROM shipments WHERE status='livree' AND mode<>'flotte' ORDER BY id DESC LIMIT 1");
  void silent;
  const s6 = mk('shipments', { client_id: clients[5].id, consignee: 'Magasin Lyon Part-Dieu', address: '17 rue du Docteur Bouchut, 69003 Lyon', ship_date: C.addDays(T, -3), packages: 6, weight_kg: 320, price: 95 });
  db.update('shipments', s6, { ship_date: C.addDays(T, -3), expected_date: C.addDays(T, -2) });
  act('shipments', s6, 'charter', { carrier_id: carriers[1].id, cost: '70' });
  act('shipments', s6, 'in_transit');
  db.run('UPDATE shipment_events SET ts=? WHERE shipment_id=?', `${C.addDays(T, -3)} 15:00:00`, s6);
  db.update('shipments', s6, { last_event_at: `${C.addDays(T, -3)} 15:00:00` });
  // Position transmise par le transporteur (API) pour l'expédition vers la Norvège
  db.update('shipments', s5, { cur_lat: 54.5016, cur_lng: 11.2237, pos_at: `${T} 05:20:00`, pos_source: 'transporteur' });
  db.run("UPDATE shipment_events SET lat=54.5016, lng=11.2237 WHERE shipment_id=? AND source='transporteur'", s5);

  // ── Géolocalisation des engins : balises, historique de la journée, un engin hors site, une balise muette
  const G = require('../server/lib/geo');
  const engins = db.all("SELECT e.*, s.lat slat, s.lng slng FROM equipment e JOIN sites s ON s.id=e.site_id WHERE e.status='service' AND s.lat IS NOT NULL ORDER BY e.id");
  const nowMs = Date.now();
  const GEO = require('../server/modules/geoloc');
  engins.forEach((e, i) => {
    db.update('equipment', e.id, { gps_box: `BAL-${String(e.id).padStart(4, '0')}`, geofence_m: e.kind === 'nacelle' ? 600 : 400 });
    let lat = e.slat + (rnd() - 0.5) * 0.002, lng = e.slng + (rnd() - 0.5) * 0.003;
    const pts = [];
    for (let m = 8 * 60; m >= 0; m -= 15) {
      const ts = new Date(nowMs - m * 60000);
      const h = ts.getHours();
      const moving = h >= 6 && h < 20 && rnd() < 0.55;
      if (moving) { lat += (rnd() - 0.5) * 0.0005; lng += (rnd() - 0.5) * 0.0007; lat = e.slat + Math.max(-0.0018, Math.min(0.0018, lat - e.slat)); lng = e.slng + Math.max(-0.0026, Math.min(0.0026, lng - e.slng)); }
      pts.push({ ts: ts.getTime(), lat, lng, speed: moving ? ri(3, 12) : 0 });
    }
    if (i === 2) { // engin sorti de son site (vol ou prêt non déclaré)
      while (pts.length && pts[pts.length - 1].ts > nowMs - 30 * 60000) pts.pop();
      const far = { lat: e.slat + 0.021, lng: e.slng + 0.012 };
      pts.push({ ts: nowMs - 25 * 60000, lat: (lat + far.lat) / 2, lng: (lng + far.lng) / 2, speed: 14 }, { ts: nowMs - 3 * 60000, ...far, speed: 0 });
    }
    const list = i === 5 ? pts.filter(p => p.ts < nowMs - 3 * 3600000) : pts; // balise muette depuis 3 h
    let used = 0; let prev = null;
    for (const p of list) { p.ts = GEO.stamp(p.ts); db.insert('positions', { equipment_id: e.id, ts: p.ts, lat: p.lat, lng: p.lng, speed: p.speed }); if (prev && p.speed > 0 && p.ts.slice(0, 10) === T) used += 15; prev = p; }
    const last = list[list.length - 1];
    const dist = Math.round(G.haversine(last, { lat: e.slat, lng: e.slng }) * 1000);
    db.update('equipment', e.id, { lat: last.lat, lng: last.lng, speed: last.speed, last_pos_at: last.ts, distance_site_m: dist, moving_min_today: used,
      geo_state: i === 5 ? 'sans_signal' : dist > (e.kind === 'nacelle' ? 600 : 400) ? 'hors_site' : last.speed > 0 ? 'en_mouvement' : 'a_l_arret' });
    if (i === 2) ins('telematics_events', { ts: last.ts, equipment_id: e.id, type: 'sortie_site', speed: 0, lat: last.lat, lng: last.lng, details: `${e.ref} à ${dist} m de son site (rayon autorisé 400 m)`, treated: 0 });
    if (i === 7) ins('telematics_events', { ts: `${C.addDays(T, -1)} 22:40:00`, equipment_id: e.id, type: 'hors_horaires', speed: 6, lat: e.slat, lng: e.slng, details: `${e.ref} en mouvement à 22 h`, treated: 0 });
  });

  // ── Une expédition livrée par la flotte, suivie en direct par le GPS du véhicule
  const tour = db.one("SELECT t.* FROM tours t JOIN vehicles v ON v.id=t.vehicle_id WHERE t.date=? AND t.status='en_cours' AND v.lat IS NOT NULL ORDER BY t.id LIMIT 1", T);
  if (tour) {
    const L = require('../server/modules/logistics');
    const site = db.get('sites', tour.site_id);
    const sf = mk('shipments', { client_id: clients[2].id, consignee: 'Magasin Villefranche', address: '45 rue Nationale, 69400 Villefranche-sur-Saône', ship_date: T, packages: 9, weight_kg: 640, price: 140 });
    act('shipments', sf, 'assign_fleet');
    const odt = db.get('shipments', sf).transport_order_id;
    const seq = (db.val('SELECT MAX(seq) FROM tour_stops WHERE tour_id=?', tour.id) || 0) + 1;
    const o = db.get('transport_orders', odt);
    ins('tour_stops', { tour_id: tour.id, seq, transport_order_id: odt, name: o.consignee, address: o.address, lat: o.lat || (site && site.lat), lng: o.lng || (site && site.lng), weight_kg: o.weight_kg, status: 'a_livrer', eta: '15:40' });
    db.update('transport_orders', odt, { status: 'planifie', tour_id: tour.id });
    L.onTransportStatus(odt, 'planifie');
    L.onTransportStatus(odt, 'en_route');
    const v = db.get('vehicles', tour.vehicle_id);
    require('../server/modules/geoloc').afterVehiclePosition(v.id, { lat: v.lat, lng: v.lng, ts: v.last_pos_at || C.nowIso() });
  }

  // Rattrapage des dates de dernier événement des expéditions historiques
  db.run("UPDATE shipments SET last_event_at = COALESCE(delivered_at, (SELECT MAX(ts) FROM shipment_events e WHERE e.shipment_id=shipments.id)) WHERE status='livree'");
  void s1;
  return { hs: hsDefs.length, declarations: db.val('SELECT COUNT(*) FROM customs_declarations') };
};
