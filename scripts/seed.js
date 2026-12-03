'use strict';
// Jeu de démonstration « TransLog Express » : 5 dépôts + 1 atelier, 245 véhicules, 242 conducteurs, ~320 salariés,
// 19 clients, 22 fournisseurs, 9 centres de coût, historique depuis le 1er janvier. Dates relatives au jour du chargement.
const fs = require('fs');
const path = require('path');
const db = require('../server/lib/db');
const C = require('../server/core');
const L = require('../server/services/ledger');

let seedVal = 20260928;
const rnd = () => { seedVal = (seedVal * 1103515245 + 12345) % 2147483648; return seedVal / 2147483648; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = arr => arr[Math.floor(rnd() * arr.length)];
const r2 = C.r2;

function reset() {
  db.open();
  const u = db.url();
  db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  db.close();
  db.open(u);
  C.resetCaches();
  C.migrate();
  L.ensureAccounts();
}

function seed({ fresh = false, light = false } = {}) {
  const t0 = Date.now();
  db.open();
  if (fresh) reset(); else { C.migrate(); L.ensureAccounts(); }
  db.exec('SET synchronous_commit TO off');
  const E = require('../server/engine');
  require('../server/app');
  const F = require('../server/modules/fleet');
  const AS = require('../server/modules/assets');
  const HR = require('../server/modules/hr');
  const A = require('../server/auth');
  const sys = E.SYSTEM;
  const now = C.nowIso();
  const T = C.today();
  const Y = Number(T.slice(0, 4));
  const jan1 = `${Y}-01-01`;
  const ins = (t, o) => db.insert(t, { created_at: now, ...o });
  const scale = light ? 0.2 : 1;

  db.tx(() => {
    C.setSettings({ company_name: 'TransLog Express', gps_simulator: true });
    // ── Centres de coût & sites
    const ccDefs = [['CC-SIEGE', 'Siège — frais de structure', 'structure'], ['CC-LYO', 'Exploitation Lyon', 'exploitation'], ['CC-MAR', 'Exploitation Marseille', 'exploitation'], ['CC-TLS', 'Exploitation Toulouse', 'exploitation'], ['CC-BDX', 'Exploitation Bordeaux', 'exploitation'], ['CC-LIL', 'Exploitation Lille', 'exploitation'], ['CC-ATL', 'Atelier central', 'atelier'], ['CC-INFO', 'Informatique', 'structure'], ['CC-COM', 'Commercial', 'structure']];
    const cc = {}; for (const [code, name, type] of ccDefs) cc[code] = ins('cost_centers', { code, name, type, active: 1 });
    const siteDefs = [['LYO', 'Lyon Gerland', 'depot', 'Port Edouard Herriot', 'Lyon', 45.725, 4.83, 'CC-LYO', 70], ['MAR', 'Marseille Vitrolles', 'depot', 'ZI Les Estroublans', 'Vitrolles', 43.445, 5.25, 'CC-MAR', 50], ['TLS', 'Toulouse Fenouillet', 'depot', 'ZA Fenouillet', 'Fenouillet', 43.68, 1.40, 'CC-TLS', 45], ['BDX', 'Bordeaux Mérignac', 'depot', 'Parc Cadera', 'Mérignac', 44.83, -0.66, 'CC-BDX', 40], ['LIL', 'Lille Lesquin', 'depot', 'CRT Lesquin', 'Lesquin', 50.585, 3.11, 'CC-LIL', 40], ['ATL', 'Atelier central Corbas', 'atelier', 'ZI Corbas Montmartin', 'Corbas', 45.67, 4.90, 'CC-ATL', 0]];
    const sites = {}; const siteList = [];
    for (const [code, name, type, address, city, lat, lng, c, nveh] of siteDefs) { const id = ins('sites', { code, name, type, address, city, lat, lng, cost_center_id: cc[c] }); sites[code] = { id, lat, lng, cc: cc[c], nveh, name, code }; siteList.push(sites[code]); }
    const depots = siteList.filter(s => s.nveh);
    const zones = {};
    for (const s of depots) zones[s.code] = ins('geofences', { name: `Zone ${s.name}`, type: 'autorisee', lat: s.lat, lng: s.lng, radius_km: 150, speed_limit: 90 });
    ins('geofences', { name: 'ZFE Lyon centre', type: 'restreinte', lat: 45.764, lng: 4.8357, radius_km: 2.5, speed_limit: 50, restriction: 'PL > 3,5 t interdits 7 h – 10 h' });
    ins('geofences', { name: 'Site Seveso Feyzin', type: 'interdite', lat: 45.67, lng: 4.86, radius_km: 1, speed_limit: 30, restriction: 'Accès interdit sans habilitation ADR' });
    for (const s of depots) ins('geofences', { name: `Dépôt ${s.name}`, type: 'depot', lat: s.lat, lng: s.lng, radius_km: 0.5, speed_limit: 20 });

    // ── Fournisseurs, articles, magasins
    const supDefs = ['Total Energies Cartes', 'Michelin Solutions', 'Euromaster', 'Renault Trucks Lyon', 'Volvo Trucks France', 'Mercedes-Benz Trucks', 'Iveco France', 'DAF Trucks', 'Scania France', 'Bosch Car Service', 'Norauto Pro', 'Würth France', 'Facom Pro', 'Castrol Lubrifiants', 'Total Lubrifiants', 'Valeo Service', 'Knorr-Bremse', 'Carrier Transicold', 'Thermo King', 'Kärcher Pro', 'Manutan', 'Linde Material Handling'];
    const sup = supDefs.map((name, i) => ins('suppliers', { code: `F${String(i + 1).padStart(3, '0')}`, name, category: i === 0 ? 'Carburant' : i < 3 ? 'Pneumatiques' : i < 9 ? 'Constructeur' : i < 17 ? 'Pièces' : 'Équipements', email: `contact@${name.toLowerCase().replace(/[^a-z]/g, '')}.fr`, city: pick(['Lyon', 'Paris', 'Marseille', 'Lille', 'Toulouse']), payment_days: pick([30, 45, 45, 60]), rating: r2(3 + rnd() * 2) }));
    const itemDefs = [['FH-001', 'Filtre à huile PL', 'Pièces', 18.5, 10, 30], ['FA-002', 'Filtre à air PL', 'Pièces', 42, 6, 20], ['FG-003', 'Filtre à gazole PL', 'Pièces', 26, 8, 24], ['HM-010', 'Huile moteur 10W40 (fût 20 L)', 'Lubrifiants', 96, 6, 12], ['HB-011', 'Huile de boîte 75W90 (bidon 5 L)', 'Lubrifiants', 38, 4, 10], ['LR-012', 'Liquide de refroidissement 20 L', 'Lubrifiants', 44, 4, 10], ['AD-013', 'AdBlue (cubi 210 L)', 'Consommables', 120, 4, 8],
      ['PN-030', 'Pneu 315/80 R22.5 directeur', 'Pneumatiques', 385, 8, 16], ['PN-031', 'Pneu 315/70 R22.5 moteur', 'Pneumatiques', 410, 8, 16], ['PN-032', 'Pneu 385/65 R22.5 remorque', 'Pneumatiques', 360, 8, 16], ['PN-033', 'Pneu 215/75 R17.5 VUL', 'Pneumatiques', 165, 6, 12],
      ['PF-020', 'Jeu de plaquettes de frein AV PL', 'Pièces', 145, 6, 12], ['PF-021', 'Jeu de plaquettes de frein AR PL', 'Pièces', 132, 6, 12], ['DF-022', 'Disque de frein PL', 'Pièces', 210, 4, 8], ['KE-023', 'Kit d\'embrayage PL', 'Pièces', 980, 1, 2], ['BA-024', 'Batterie 12V 180Ah', 'Pièces', 235, 4, 8], ['AL-025', 'Alternateur PL', 'Pièces', 640, 1, 2], ['DE-026', 'Démarreur PL', 'Pièces', 590, 1, 2],
      ['AM-027', 'Amortisseur PL', 'Pièces', 180, 4, 8], ['CO-028', 'Courroie d\'accessoires', 'Pièces', 58, 6, 12], ['ES-029', 'Balai d\'essuie-glace PL', 'Consommables', 22, 10, 30], ['AM-040', 'Ampoule H7 24V', 'Consommables', 6.5, 20, 50], ['GR-041', 'Graisse multi-usage (cartouche)', 'Consommables', 7.2, 20, 40],
      ['GF-050', 'Kit d\'entretien groupe froid', 'Pièces', 260, 2, 6], ['SA-051', 'Sangle d\'arrimage 50 mm', 'Équipements', 19, 20, 60], ['EX-052', 'Extincteur 2 kg', 'Équipements', 38, 6, 12], ['GI-053', 'Gilet haute visibilité', 'Équipements', 4.5, 30, 60], ['TP-054', 'Transpalette manuel', 'Équipements', 290, 1, 2], ['CH-055', 'Chaîne à neige PL', 'Équipements', 340, 2, 4]];
    const items = {};
    itemDefs.forEach(([ref, name, category, price, min, reorder], i) => { items[ref] = ins('items', { ref, name, category, unit: 'u', supplier_id: sup[category === 'Pneumatiques' ? 1 + (i % 2) : category === 'Lubrifiants' ? 13 + (i % 2) : 9 + (i % 8)], price, min_stock: min, reorder_qty: reorder, avg_cost: price }); });
    const wh = {};
    wh.ATL = ins('warehouses', { code: 'MAG-ATL', name: 'Magasin Atelier central Corbas', site_id: sites.ATL.id, is_workshop: 1 });
    for (const s of depots) wh[s.code] = ins('warehouses', { code: `MAG-${s.code}`, name: `Magasin ${s.name}`, site_id: s.id, is_workshop: 0 });
    for (const [ref, id] of Object.entries(items)) {
      const it = db.get('items', id);
      const q = ref === 'KE-023' ? 1 : Math.max(0, Math.round(it.min_stock * (0.6 + rnd() * 2.2)));
      if (q) L.stockIn(id, wh.ATL, q, it.price, { ref: 'STOCK-INITIAL', type: 'initial' });
      for (const s of depots) if (['FH-001', 'HM-010', 'AD-013', 'ES-029', 'AM-040', 'GI-053', 'SA-051'].includes(ref)) L.stockIn(id, wh[s.code], ri(2, 10), it.price, { ref: 'STOCK-INITIAL', type: 'initial' });
    }
    // Deux articles sous le seuil pour le réapprovisionnement
    for (const ref of ['PN-033', 'BA-024', 'CO-028']) { const it = db.get('items', items[ref]); const lv = L.available(items[ref], wh.ATL); if (lv > 1) L.stockOut(items[ref], wh.ATL, lv - 1, { ref: 'CONSO-ATELIER', cc: cc['CC-ATL'] }); void it; }

    // ── Clients & contrats
    const clientDefs = [['Carrefour Supply Chain', 'forfait', 18500, 4], ['Auchan Retail Logistique', 'tournee', 420, 6], ['Leroy Merlin France', 'km', 1.85, 5], ['Decathlon Logistique', 'tournee', 390, 5], ['Intermarché Base Sud', 'forfait', 14200, 3], ['Système U Centrale', 'km', 1.75, 4], ['Boulanger Distribution', 'tournee', 360, 7], ['Darty Logistique', 'tournee', 350, 6], ['Fnac Logistique', 'km', 1.9, 5], ['Castorama Plateforme', 'tournee', 410, 5], ['Metro Cash & Carry', 'forfait', 9800, 4], ['Lidl Plateforme', 'km', 1.7, 3], ['Biocoop Logistique', 'tournee', 330, 8], ['Leclerc Scamark', 'forfait', 12600, 4], ['Conforama Logistique', 'tournee', 370, 6], ['But International', 'tournee', 365, 6], ['Picard Surgelés', 'km', 2.1, 6], ['Grand Frais Gestion', 'tournee', 340, 7], ['Nature & Découvertes', 'km', 1.95, 5]];
    const clients = []; const contracts = {};
    clientDefs.forEach(([name, mode, price, stop], i) => {
      const s = depots[i % depots.length];
      const id = ins('clients', { code: `C${String(i + 1).padStart(3, '0')}`, name, address: `${ri(1, 200)} avenue de la Logistique`, city: s.name.split(' ')[0], email: `factures@${name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 18)}.fr`, payment_days: pick([30, 30, 45, 60]), lat: s.lat + (rnd() - 0.5) * 0.3, lng: s.lng + (rnd() - 0.5) * 0.4, vat_number: `FR${ri(10, 99)}${ri(100000000, 999999999)}` });
      clients.push({ id, site: s, name, refrigerated: name.startsWith('Picard') });
      contracts[id] = ins('contracts', { ref: C.nextRef('CTR'), client_id: id, name: `Distribution ${s.name.split(' ')[0]}`, mode, price, stop_price: stop, date_start: `${Y - 1}-01-01`, date_end: `${Y + 1}-12-31`, active: 1 });
    });

    // ── Salariés et conducteurs
    const first = ['Lucas', 'Hugo', 'Louis', 'Nathan', 'Gabriel', 'Jules', 'Arthur', 'Léo', 'Raphaël', 'Adam', 'Thomas', 'Maxime', 'Antoine', 'Nicolas', 'Julien', 'Kevin', 'Mehdi', 'Karim', 'Yanis', 'Mathieu', 'Sophie', 'Julie', 'Camille', 'Sarah', 'Laura', 'Emma', 'Léa', 'Manon', 'Inès', 'Chloé', 'Pierre', 'Paul', 'Jean', 'Marc', 'Olivier', 'David', 'Sébastien', 'Romain', 'Florian', 'Damien'];
    const last = ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefebvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier', 'Morel', 'Girard', 'André', 'Lefèvre', 'Mercier', 'Dupont', 'Lambert', 'Bonnet', 'François', 'Martinez', 'Legrand', 'Garnier', 'Faure', 'Rousseau', 'Blanc', 'Guerin', 'Muller', 'Henry', 'Roussel', 'Nicolas', 'Perrin', 'Morin', 'Mathieu', 'Clement', 'Gauthier', 'Dumont', 'Lopez', 'Fontaine', 'Chevalier', 'Robin'];
    let mat = 0;
    const emp = (o) => { mat++; const full = `${o.first_name} ${o.last_name.toUpperCase()}`; return ins('employees', { matricule: `M${String(mat).padStart(5, '0')}`, full_name: full, active: 1, contract_type: 'CDI', hours: 151.67, cp_balance: r2(10 + rnd() * 18), rtt_balance: ri(0, 8), birth_date: `${ri(1965, 2002)}-${String(ri(1, 12)).padStart(2, '0')}-${String(ri(1, 28)).padStart(2, '0')}`, ssn: C.encrypt(`${ri(1, 2)}${ri(60, 99)}${String(ri(1, 12)).padStart(2, '0')}69${ri(100, 999)}${ri(100, 999)}${ri(10, 97)}`), iban: C.encrypt(`FR76 3000 ${ri(1000, 9999)} ${ri(1000, 9999)} ${ri(1000, 9999)} ${ri(1000, 9999)} ${ri(100, 999)}`), ...o }); };
    db.run("INSERT INTO sequences (key, n) VALUES (?, 400) ON CONFLICT (key) DO UPDATE SET n = EXCLUDED.n", 'MAT-' + Y);
    const nDrivers = Math.round(242 * scale);
    const drivers = [];
    const perDepot = depots.map(s => Math.round(nDrivers * s.nveh / 245));
    let di = 0;
    depots.forEach((s, si) => {
      for (let k = 0; k < perDepot[si] && di < nDrivers; k++, di++) {
        const fn = first[di % first.length], ln = last[(di * 7 + si) % last.length];
        const lic = di % 9 === 0 ? 'B,C,CE' : di % 4 === 0 ? 'B' : 'B,C';
        const cdd = di % 23 === 0;
        const eid = emp({ first_name: fn, last_name: ln, job: 'Conducteur', department: 'Exploitation', site_id: s.id, cost_center_id: s.cc, hire_date: `${ri(2012, Y - 1)}-${String(ri(1, 12)).padStart(2, '0')}-01`, salary_base: ri(2050, 2450), phone: `06 ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)}`, contract_type: cdd ? 'CDD' : 'CDI', contract_end: cdd ? C.addDays(T, ri(5, 120)) : null });
        const did = ins('drivers', { name: `${fn} ${ln}`, phone: db.get('employees', eid).phone, license_number: `${ri(10, 99)}${String(ri(1, 12)).padStart(2, '0')}${ri(10000, 99999)}${ri(10, 99)}`, license_categories: lic, license_expiry: C.addDays(T, ri(200, 3000)), site_id: s.id, cost_center_id: s.cc, employee_id: eid, status: 'actif', score_safety: ri(70, 99), score_eco: ri(65, 98), score_punctuality: ri(75, 99) });
        db.update('employees', eid, { driver_id: did });
        drivers.push({ id: did, eid, site: s, lic, name: `${fn} ${ln}` });
      }
    });
    const others = [['Responsable d\'exploitation', 'Exploitation', 5], ['Exploitant / dispatcheur', 'Exploitation', 15], ['Chef de dépôt', 'Exploitation', 5], ['Mécanicien PL', 'Atelier', 16], ['Chef d\'atelier', 'Atelier', 1], ['Magasinier', 'Achats', 4], ['Acheteur', 'Achats', 2], ['Comptable', 'Finance', 4], ['Responsable administratif et financier', 'Finance', 1], ['Gestionnaire RH et paie', 'RH', 3], ['Responsable RH', 'RH', 1], ['Contrôleur de gestion', 'Finance', 1], ['Commercial', 'Commercial', 6], ['Technicien informatique', 'Informatique', 3], ['Assistant(e) de direction', 'Direction', 2], ['Directeur général', 'Direction', 1], ['Cariste', 'Exploitation', 8]];
    const staff = [];
    let oi = 0;
    for (const [job, dept, n] of others) for (let k = 0; k < Math.max(1, Math.round(n * (light ? 0.5 : 1))); k++, oi++) {
      const s = dept === 'Atelier' ? sites.ATL : ['Finance', 'RH', 'Direction', 'Informatique', 'Commercial'].includes(dept) ? sites.LYO : depots[oi % depots.length];
      const ccId = dept === 'Atelier' ? cc['CC-ATL'] : ['Finance', 'RH', 'Direction'].includes(dept) ? cc['CC-SIEGE'] : dept === 'Informatique' ? cc['CC-INFO'] : dept === 'Commercial' ? cc['CC-COM'] : s.cc;
      const interim = job === 'Cariste' && k % 3 === 0;
      const id = emp({ first_name: first[(oi * 3) % first.length], last_name: last[(oi * 11 + 5) % last.length], job, department: dept, site_id: s.id, cost_center_id: ccId, hire_date: `${ri(2010, Y - 1)}-${String(ri(1, 12)).padStart(2, '0')}-01`, salary_base: job.startsWith('Directeur') ? 7800 : /Responsable|Chef|Contrôleur/.test(job) ? ri(3600, 4800) : ri(2100, 3100), contract_type: interim ? 'Intérim' : 'CDI', contract_end: interim ? C.addDays(T, ri(3, 40)) : null, phone: `06 ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)} ${ri(10, 99)}`, email: `${first[(oi * 3) % first.length].toLowerCase()}.${last[(oi * 11 + 5) % last.length].toLowerCase()}@translog-express.fr`.normalize('NFD').replace(/[̀-ͯ]/g, '') });
      staff.push({ id, job, s });
    }

    // ── Véhicules
    const nVeh = Math.round(245 * scale);
    const vehicles = [];
    const brands = [['Renault Trucks', 'D Wide', 'porteur', 'C', 9000, 300, 95000], ['Renault Trucks', 'T 480', 'tracteur', 'CE', 25000, 600, 118000], ['Volvo', 'FL 250', 'porteur', 'C', 8000, 250, 89000], ['Volvo', 'FH 500', 'tracteur', 'CE', 25000, 700, 125000], ['Mercedes-Benz', 'Sprinter 316', 'vul', 'B', 1100, 75, 42000], ['Renault', 'Master 3T5', 'vul', 'B', 1200, 80, 38000], ['Iveco', 'Daily 35S', 'vul', 'B', 1300, 90, 41000], ['DAF', 'LF 260', 'porteur_frigo', 'C', 7000, 250, 112000], ['Scania', 'P 280', 'porteur', 'C', 10000, 300, 99000], ['Krone', 'Profi Liner', 'semi', 'CE', 27000, 0, 38000]];
    const letters = 'ABCDEFGHJKLMNPQRSTVWXYZ';
    let vi = 0;
    depots.forEach((s, si) => {
      const n = Math.round(nVeh * s.nveh / 245);
      for (let k = 0; k < n && vi < nVeh; k++, vi++) {
        const b = brands[(k * 3 + si) % brands.length];
        const plate = `${pick(['F', 'G', 'H'])}${letters[ri(0, 22)]}-${ri(100, 999)}-${letters[ri(0, 22)]}${letters[ri(0, 22)]}`;
        const acqY = ri(Y - 6, Y), acq = `${acqY}-${String(acqY === Y ? ri(1, Math.max(1, Number(T.slice(5, 7)) - 1)) : ri(1, 12)).padStart(2, '0')}-${String(ri(1, 28)).padStart(2, '0')}`;
        const odo = ri(5000, 60000) + (Y - acqY) * ri(60000, 95000);
        const id = ins('vehicles', { plate, brand: b[0], model: b[1], type: b[2], license_required: b[3], payload_kg: b[4], tank_capacity: b[5] || 1, refrigerated: b[2] === 'porteur_frigo' ? 1 : 0, status: 'disponible', site_id: s.id, cost_center_id: s.cc, gps_box: `GPS-${String(10000 + vi)}`, odometer: odo, acquisition_value: b[6], acquisition_date: acq, insurance_annual: b[2] === 'vul' ? 1400 : 3600, zone_id: zones[s.code], fuel_type: 'Gazole', lat: s.lat + (rnd() - 0.5) * 0.02, lng: s.lng + (rnd() - 0.5) * 0.02, speed: 0, last_pos_at: now });
        const assetId = ins('assets', { ref: C.nextRef('IMM'), name: `Véhicule ${plate}`, category: 'vehicules', value: b[6], acquisition_date: acq, years: 5, method: 'lineaire', cost_center_id: s.cc, vehicle_id: id, status: 'actif' });
        db.update('vehicles', id, { asset_id: assetId });
        L.post('IM', acq, `Acquisition véhicule ${plate}`, [{ account: '2182', debit: b[6] }, { account: '44562', debit: r2(b[6] * 0.2) }, { account: '404', credit: r2(b[6] * 1.2) }], { model: 'assets', id: assetId });
        L.post('BQ', acq, `Règlement acquisition ${plate}`, [{ account: '404', debit: r2(b[6] * 1.2) }, { account: '512', credit: r2(b[6] * 1.2) }], { model: 'assets', id: assetId });
        vehicles.push({ id, site: s, type: b[2], lic: b[3], plate, odo, tank: b[5], refr: b[2] === 'porteur_frigo' });
      }
    });
    // Conducteur attitré
    const usable = vehicles.filter(v => v.type !== 'semi');
    drivers.forEach((d, i) => { const v = usable.filter(x => x.site.id === d.site.id && !x.taken && F.licenseOk({ license_categories: d.lic }, { license_required: x.lic }))[0]; if (v) { v.taken = d.id; db.update('drivers', d.id, { vehicle_id: v.id }); db.update('vehicles', v.id, { driver_id: d.id }); d.vehicle = v; } void i; });

    // Capital et financement
    L.post('OD', `${Y - 7}-01-02`, 'Apport en capital', [{ account: '512', debit: 12000000 }, { account: '101', credit: 12000000 }]);
    L.post('OD', `${Y - 3}-03-01`, 'Emprunt bancaire flotte', [{ account: '512', debit: 10000000 }, { account: '164', credit: 10000000 }]);
    L.post('OD', `${Y - 1}-12-31`, 'Report à nouveau (résultats des exercices antérieurs)', [{ account: '512', debit: 4500000 }, { account: '110', credit: 4500000 }]);

    // ── Amortissements des exercices antérieurs
    for (let y = Y - 6; y < Y - 1; y++) AS.closeYear(y, false, sys); // l'exercice N-1 reste à clôturer (cas R-IMM-04)

    // ── Plans d'entretien & documents
    for (const v of vehicles) {
      const vid = v.id;
      const p1 = ins('maintenance_plans', { vehicle_id: vid, operation: 'Vidange & filtres', interval_km: v.type === 'vul' ? 20000 : 30000, interval_days: 365, last_km: v.odo - ri(2000, 27500), last_date: C.addDays(T, -ri(30, 345)), alert_km: 1500, alert_days: 15 });
      const p2 = ins('maintenance_plans', { vehicle_id: vid, operation: 'Révision freinage', interval_km: 60000, interval_days: 730, last_km: v.odo - ri(5000, 57000), last_date: C.addDays(T, -ri(60, 700)), alert_km: 1500, alert_days: 15 });
      if (v.refr) ins('maintenance_plans', { vehicle_id: vid, operation: 'Entretien groupe froid', interval_days: 180, last_date: C.addDays(T, -ri(20, 200)), alert_km: 0, alert_days: 15 });
      F.computePlan(p1); F.computePlan(p2);
      const plate = v.plate;
      ins('documents', { model: 'vehicles', record_id: vid, record_name: plate, kind: 'carte_grise', number: plate, issue_date: `${Y - 3}-01-01`, expiry_date: null, state: 'valide' });
      const ins_exp = C.addDays(T, ri(5, 360)); ins('documents', { model: 'vehicles', record_id: vid, record_name: plate, kind: 'assurance', number: `POL-${ri(100000, 999999)}`, issue_date: C.addDays(ins_exp, -365), expiry_date: ins_exp, state: F.docState(ins_exp) });
      if (v.type !== 'semi' || true) { const ct = C.addDays(T, ri(-20, 360)); if (rnd() > 0.02) ins('documents', { model: 'vehicles', record_id: vid, record_name: plate, kind: 'ct', number: `CT-${ri(100000, 999999)}`, issue_date: C.addDays(ct, -365), expiry_date: ct, state: F.docState(ct) }); }
      if (!['vul', 'semi'].includes(v.type)) { const ch = C.addDays(T, ri(10, 700)); ins('documents', { model: 'vehicles', record_id: vid, record_name: plate, kind: 'chrono', number: `CHR-${ri(1000, 9999)}`, issue_date: C.addDays(ch, -730), expiry_date: ch, state: F.docState(ch) }); }
      if (rnd() < 0.4) ins('warranties', { vehicle_id: vid, kind: pick(['garantie', 'entretien', 'location']), provider: pick(['Renault Trucks', 'Volvo Trucks', 'Fraikin', 'Petit Forestier']), date_start: C.addDays(T, -ri(100, 900)), date_end: C.addDays(T, ri(-30, 700)) });
    }
    for (const d of drivers) {
      const docs = [['permis', ri(300, 3000)], ['fimo', null], ['fco', ri(-15, 1800)], ['carte_conducteur', ri(-10, 1500)], ['visite_medicale', ri(-5, 900)]];
      for (const [kind, days] of docs) {
        if (kind === 'fimo') { ins('documents', { model: 'drivers', record_id: d.id, record_name: d.name, kind, number: `FIMO-${ri(1000, 9999)}`, issue_date: `${ri(2005, 2020)}-06-01`, expiry_date: null, state: 'valide' }); continue; }
        const exp = C.addDays(T, days);
        for (const [m, rid, rn] of [['drivers', d.id, d.name], ...(kind === 'permis' || kind === 'fco' || kind === 'visite_medicale' ? [['employees', d.eid, d.name]] : [])]) ins('documents', { model: m, record_id: rid, record_name: rn, kind, number: `${kind.toUpperCase()}-${ri(10000, 99999)}`, issue_date: C.addDays(exp, -1825), expiry_date: exp, state: F.docState(exp) });
      }
    }

    // ── Engins
    const engKinds = [['chariot', 'Chariot élévateur Linde H25', 6], ['nacelle', 'Nacelle Haulotte HA16', 6], ['transpalette', 'Transpalette électrique Jungheinrich', 12], ['gerbeur', 'Gerbeur Still EXV', 6]];
    let ei = 0;
    for (const s of siteList) for (let k = 0; k < 4; k++, ei++) {
      const [kind, name, months] = engKinds[(k + ei) % engKinds.length];
      const last = C.addDays(T, -ri(10, 200));
      const id = ins('equipment', { ref: `ENG-${String(ei + 1).padStart(3, '0')}`, name, kind, site_id: s.id, cost_center_id: s.cc, serial: `SN${ri(100000, 999999)}`, control_months: months, last_control: last, next_control: C.addMonths(last, months), status: 'service', acquisition_value: ri(8000, 42000), last_intervention: last });
      ins('documents', { model: 'equipment', record_id: id, record_name: `ENG-${String(ei + 1).padStart(3, '0')}`, kind: 'vgp', number: `VGP-${ri(1000, 9999)}`, issue_date: last, expiry_date: C.addMonths(last, months), state: F.docState(C.addMonths(last, months)) });
    }

    // ── Pleins de carburant depuis le 1er janvier (une semaine sur deux pour les VUL)
    const fuelMonth = {};
    for (const v of vehicles) {
      if (v.type === 'semi') continue;
      let odo = v.odo - ri(40000, 70000) * (C.daysBetween(jan1, T) / 365);
      const step = v.type === 'vul' ? 10 : 6;
      const drv = drivers.find(d => d.vehicle && d.vehicle.id === v.id);
      for (let d = C.addDays(jan1, ri(0, 5)); d < T; d = C.addDays(d, step + ri(-1, 2))) {
        const km = v.type === 'vul' ? ri(700, 1100) : ri(900, 1500);
        odo += km;
        const cons = v.type === 'vul' ? 10 + rnd() * 2 : v.type === 'tracteur' ? 30 + rnd() * 4 : 24 + rnd() * 4;
        let liters = r2((km * cons) / 100);
        if (liters > v.tank) liters = v.tank - ri(5, 30);
        const ppl = 1.62 + rnd() * 0.18;
        const anomaly = rnd() < 0.008 ? 'Surconsommation' : null;
        ins('fuel_logs', { vehicle_id: v.id, driver_id: drv ? drv.id : null, date: d, liters, amount: r2(liters * ppl), odometer: Math.round(odo), station: pick(['Total Access', 'AS24', 'Esso Express', 'BP', 'Shell']), cost_center_id: v.site.cc, consumption: r2(cons), anomaly });
        const m = d.slice(0, 7); const key = `${m}|${v.site.cc}`; fuelMonth[key] = r2((fuelMonth[key] || 0) + liters * ppl);
        ins('analytic_lines', { date: d, cost_center_id: v.site.cc, category: 'carburant', kind: 'charge', amount: r2(liters * ppl / 1.2), module: 'carburant', label: `Plein ${liters} L`, vehicle_id: v.id, driver_id: drv ? drv.id : null, origin_model: 'fuel_logs' });
      }
      db.update('vehicles', v.id, { odometer: Math.max(Math.round(odo), v.odo) });
    }
    for (const [key, ttc] of Object.entries(fuelMonth)) {
      const [m, ccId] = key.split('|'); const ht = r2(ttc / 1.2);
      const date = m === C.period() ? T : C.periodEnd(m);
      L.post('AC', date, `Relevé cartes carburant ${m}`, [{ account: '6061', debit: ht, cc: Number(ccId) }, { account: '44566', debit: r2(ttc - ht) }, { account: '401', credit: r2(ttc), partner: 'F001' }]);
      if (m !== C.period()) L.post('BQ', date, `Prélèvement cartes carburant ${m}`, [{ account: '401', debit: r2(ttc), partner: 'F001' }, { account: '512', credit: r2(ttc) }]);
    }
    for (const v of vehicles) for (const p of db.all('SELECT id FROM maintenance_plans WHERE vehicle_id=?', v.id)) F.computePlan(p.id);
    // Assurance & péages (analytique + comptable mensuel)
    for (let m = 1; m <= Number(T.slice(5, 7)); m++) {
      const p = `${Y}-${String(m).padStart(2, '0')}`; const date = p === C.period() ? T : C.periodEnd(p);
      for (const s of depots) {
        const vs = vehicles.filter(v => v.site.id === s.id);
        const insur = r2(vs.reduce((a, v) => a + (v.type === 'vul' ? 1400 : 3600), 0) / 12);
        const tolls = r2(vs.length * ri(120, 260));
        L.post('AC', date, `Assurance flotte ${p} — ${s.name}`, [{ account: '616', debit: insur, cc: s.cc }, { account: '401', credit: insur, partner: 'ASSUR' }]);
        L.post('BQ', date, `Prélèvement assurance ${p}`, [{ account: '401', debit: insur, partner: 'ASSUR' }, { account: '512', credit: insur }]);
        L.post('AC', date, `Péages ${p} — ${s.name}`, [{ account: '6251P', debit: tolls, cc: s.cc }, { account: '44566', debit: r2(tolls * 0.2) }, { account: '512', credit: r2(tolls * 1.2) }]);
        ins('analytic_lines', { date, cost_center_id: s.cc, category: 'assurance', kind: 'charge', amount: insur, module: 'achats', label: `Assurance flotte ${p}` });
        for (const v of vs) ins('analytic_lines', { date, cost_center_id: s.cc, category: 'peages', kind: 'charge', amount: r2(tolls / vs.length), module: 'achats', label: `Péages ${p}`, vehicle_id: v.id });
      }
      // Frais de siège (loyer, informatique, honoraires)
      L.post('AC', date, `Frais de structure ${p}`, [{ account: '6068', debit: 42000, cc: cc['CC-SIEGE'] }, { account: '6181', debit: 6500, cc: cc['CC-INFO'] }, { account: '44566', debit: 9700 }, { account: '512', credit: 58200 }]);
      ins('analytic_lines', { date, cost_center_id: cc['CC-SIEGE'], category: 'achats', kind: 'charge', amount: 42000, module: 'achats', label: `Frais de structure ${p}` });
      ins('analytic_lines', { date, cost_center_id: cc['CC-INFO'], category: 'achats', kind: 'charge', amount: 6500, module: 'achats', label: `Licences et matériel ${p}` });
    }

    // ── Interventions (historique)
    const itemIds = Object.values(items);
    const nWo = Math.round(320 * scale);
    for (let k = 0; k < nWo; k++) {
      const v = pick(vehicles); const date = C.addDays(jan1, ri(0, C.daysBetween(jan1, T) - 3));
      const kind = pick(['preventive', 'preventive', 'corrective', 'ct']);
      const ref = C.nextRef('OT');
      const labor = ri(1, 8); const parts = [];
      for (let j = 0; j < ri(1, 3); j++) { const it = db.get('items', pick(itemIds.slice(0, 24))); parts.push({ it, qty: ri(1, 2) }); }
      const partsCost = r2(parts.reduce((a, p) => a + p.it.price * p.qty, 0));
      const total = r2(partsCost + labor * 55);
      const id = ins('work_orders', { ref, vehicle_id: v.id, kind, operation: kind === 'ct' ? 'Contrôle technique' : kind === 'preventive' ? pick(['Vidange & filtres', 'Révision freinage', 'Révision annuelle']) : pick(['Remplacement embrayage', 'Crevaison', 'Batterie HS', 'Fuite circuit de refroidissement', 'Remplacement alternateur']), provider: 'interne', status: 'terminee', date_planned: date, date_start: `${date} 08:00:00`, date_end: `${date} ${String(8 + labor).padStart(2, '0')}:00:00`, labor_hours: labor, labor_rate: 55, parts_cost: partsCost, total_cost: total, cost_center_id: v.site.cc, warehouse_id: wh.ATL, odometer: v.odo });
      for (const p of parts) ins('work_order_lines', { work_order_id: id, item_id: p.it.id, description: p.it.name, qty: p.qty, unit_cost: p.it.price, amount: r2(p.it.price * p.qty) });
      ins('analytic_lines', { date, cost_center_id: v.site.cc, category: 'maintenance', kind: 'charge', amount: total, module: 'maintenance', label: `${ref}`, vehicle_id: v.id, origin_model: 'work_orders', origin_id: id });
    }
    // Interventions ouvertes
    const wOpen = [];
    for (let k = 0; k < 14; k++) {
      const v = vehicles[k * 13 % vehicles.length];
      const st = k < 6 ? 'en_cours' : 'planifiee';
      const id = E.create(sys, 'work_orders', { vehicle_id: v.id, kind: k % 3 ? 'corrective' : 'preventive', operation: k % 3 ? pick(['Bruit train avant', 'Voyant moteur', 'Remplacement pneus', 'Fuite hydraulique hayon']) : 'Vidange & filtres', provider: 'interne', date_planned: C.addDays(T, k < 6 ? -1 : ri(0, 6)), labor_hours: ri(2, 6), description: 'Intervention de démonstration' }, { silent: true });
      E.create(sys, 'work_order_lines', { work_order_id: id, item_id: items['FH-001'], qty: 1 }, { silent: true });
      E.create(sys, 'work_order_lines', { work_order_id: id, item_id: items['HM-010'], qty: 2 }, { silent: true });
      if (st === 'en_cours') { db.update('work_orders', id, { status: 'en_cours', date_start: `${C.addDays(T, -1)} 08:00:00` }); db.update('vehicles', v.id, { status: 'en_maintenance' }); v.maint = true; }
      wOpen.push(id);
    }

    // ── Paie depuis janvier (calcul, validation, paiement)
    const rub = [['MAL', 'Maladie, maternité, invalidité, décès', 'URSSAF', 'brut', 0, 7], ['VIEP', 'Assurance vieillesse plafonnée', 'URSSAF', 'plafonne', 6.9, 8.55], ['VIED', 'Assurance vieillesse déplafonnée', 'URSSAF', 'brut', 0.4, 2.02], ['AF', 'Allocations familiales', 'URSSAF', 'brut', 0, 3.45], ['AT', 'Accidents du travail', 'URSSAF', 'brut', 0, 2.6], ['CHO', 'Assurance chômage', 'URSSAF', 'brut', 0, 4.05], ['AGS', 'AGS', 'URSSAF', 'brut', 0, 0.25], ['FNAL', 'FNAL', 'URSSAF', 'plafonne', 0, 0.1], ['CSA', 'Contribution solidarité autonomie', 'URSSAF', 'brut', 0, 0.3], ['CSGD', 'CSG déductible', 'URSSAF', 'csg', 6.8, 0], ['CSGN', 'CSG / CRDS non déductible', 'URSSAF', 'csg', 2.9, 0], ['RET1', 'Retraite complémentaire AGIRC-ARRCO T1', 'Retraite', 'plafonne', 3.15, 4.72], ['CEG1', 'Contribution d\'équilibre général T1', 'Retraite', 'plafonne', 0.86, 1.29], ['PREV', 'Prévoyance', 'Prévoyance', 'brut', 0.5, 1.0]];
    for (const [code, name, organism, base, ee, er] of rub) ins('payroll_rubrics', { code, name, organism, base, rate_employee: ee, rate_employer: er, deductible: code === 'CSGN' ? 0 : 1, active: 1 });
    const curM = Number(T.slice(5, 7));
    for (let m = 1; m < curM; m++) {
      const p = `${Y}-${String(m).padStart(2, '0')}`;
      for (let k = 0; k < Math.round(40 * scale); k++) { const d = pick(drivers); ins('payroll_variables', { employee_id: d.eid, period: p, kind: pick(['heures_sup', 'prime', 'panier', 'heures_nuit']), qty: ri(2, 12), amount: null, subject: 1, cost_center_id: d.site.cc, label: null }); }
      for (const v of db.all('SELECT * FROM payroll_variables WHERE period=? AND amount IS NULL', p)) { const e = db.get('employees', v.employee_id); const hourly = e.salary_base / 151.67; const amt = v.kind === 'heures_sup' ? r2(v.qty * hourly * 1.25) : v.kind === 'heures_nuit' ? r2(v.qty * hourly * 0.2) : v.kind === 'panier' ? r2(v.qty * 7.3) : 150; db.update('payroll_variables', v.id, { amount: amt, subject: v.kind === 'panier' ? 0 : 1, label: { heures_sup: 'Heures supplémentaires', heures_nuit: 'Heures de nuit', panier: 'Panier repas', prime: 'Prime' }[v.kind] }); }
      HR.calculate(p, sys); HR.validatePayroll(p, sys); HR.payPayroll(p, sys);
      for (const d of db.all("SELECT * FROM social_declarations WHERE period=? AND status='a_payer' AND due_date < ?", p, T)) { const acc = d.organism === 'URSSAF' ? '431' : d.organism.startsWith('DGFiP') ? '442' : '437'; L.post('BQ', d.due_date, `Règlement ${d.organism} ${p}`, [{ account: acc, debit: d.amount }, { account: '512', credit: d.amount }]); db.update('social_declarations', d.id, { status: 'paye' }); }
    }
    // Éléments variables du mois en cours
    for (let k = 0; k < 25; k++) { const d = drivers[k * 7 % drivers.length]; E.create(sys, 'payroll_variables', { employee_id: d.eid, period: C.period(), kind: pick(['heures_sup', 'panier', 'prime']), qty: ri(2, 10), amount: k % 3 === 2 ? 150 : null }, { silent: true }); }

    // ── Facturation mensuelle depuis janvier (hors détail des tournées) et règlements
    for (let m = 1; m < curM - 1; m++) {
      const p = `${Y}-${String(m).padStart(2, '0')}`;
      for (const c of clients) {
        const ct = db.get('contracts', contracts[c.id]);
        const amount = r2(ri(105000, 175000));
        const id = ins('customer_invoices', { ref: C.nextRef('FA'), client_id: c.id, contract_id: ct.id, date: C.addDays(C.periodEnd(p), 1), period_start: `${p}-01`, period_end: C.periodEnd(p), status: 'brouillon', cost_center_id: c.site.cc, paid: 0, reminder_level: 0 });
        ins('customer_invoice_lines', { invoice_id: id, label: `Prestations de transport ${p} — ${ct.name}`, qty: 1, unit_price: amount, amount });
        const inv = db.get('customer_invoices', id);
        db.update('customer_invoices', id, { total_ht: amount, tva: r2(amount * 0.2), total_ttc: r2(amount * 1.2), due_date: C.addDays(inv.date, db.get('clients', c.id).payment_days) });
        L.post('VT', inv.date, `Facture ${inv.ref} — ${c.name}`, [{ account: '411', debit: r2(amount * 1.2), partner: db.get('clients', c.id).code }, { account: '706', credit: amount, cc: c.site.cc }, { account: '44571', credit: r2(amount * 0.2) }], { model: 'customer_invoices', id }, inv.ref);
        ins('analytic_lines', { date: inv.date, cost_center_id: c.site.cc, category: 'ventes', kind: 'produit', amount, module: 'ventes', label: inv.ref, origin_model: 'customer_invoices', origin_id: id });
        const due = C.addDays(inv.date, db.get('clients', c.id).payment_days);
        const late = m >= curM - 4 && rnd() < 0.35;
        if (due < T && !late) {
          const pd = C.addDays(due, ri(-5, 10)) < T ? C.addDays(due, ri(-5, 10)) : T;
          L.post('BQ', pd, `Règlement ${inv.ref}`, [{ account: '512', debit: r2(amount * 1.2) }, { account: '411', credit: r2(amount * 1.2), partner: db.get('clients', c.id).code }], { model: 'customer_invoices', id });
          ins('payments', { ref: C.nextRef('RG'), kind: 'client', invoice_id: id, partner: c.name, date: pd, amount: r2(amount * 1.2), method: 'virement', reconciled: 1 });
          db.update('customer_invoices', id, { status: 'payee', paid: r2(amount * 1.2) });
        } else db.update('customer_invoices', id, { status: 'emise', reminder_level: due < T ? ri(0, 2) : 0 });
      }
    }

    // ── Tournées : 30 derniers jours (terminées), aujourd'hui (en cours / planifiées), ordres de demain
    const tourDays = []; for (let d = C.addDays(T, -30); d < T; d = C.addDays(d, 1)) if (C.isWorkingDay(d)) tourDays.push(d);
    const stopName = ['Magasin', 'Hyper', 'Plateforme', 'Entrepôt', 'Point de vente', 'Drive'];
    const mkStops = (c, n, tid, date, done) => {
      const center = c.site;
      for (let j = 0; j < n; j++) {
        const lat = center.lat + (rnd() - 0.5) * 0.6, lng = center.lng + (rnd() - 0.5) * 0.8;
        const ws = 7 + j; const wsS = `${String(ws).padStart(2, '0')}:00`, weS = `${String(ws + 3).padStart(2, '0')}:00`;
        const toId = ins('transport_orders', { ref: C.nextRef('ODT'), client_id: c.id, contract_id: contracts[c.id], consignee: `${pick(stopName)} ${c.name.split(' ')[0]} ${ri(1, 99)}`, address: `${ri(1, 150)} rue ${pick(['de la République', 'Jean Jaurès', 'Victor Hugo', 'des Entrepreneurs', 'du Commerce'])}, ${center.name.split(' ')[0]}`, lat, lng, date, window_start: wsS, window_end: weS, weight_kg: ri(150, 900), priority: 'normale', site_id: center.id, status: done ? (rnd() < 0.03 ? 'echec' : 'livre') : 'planifie', tour_id: tid });
        const st = db.get('transport_orders', toId);
        ins('tour_stops', { tour_id: tid, seq: j + 1, transport_order_id: toId, name: st.consignee, address: st.address, lat, lng, weight_kg: st.weight_kg, window_start: wsS, window_end: weS, status: done ? (st.status === 'echec' ? 'echec' : 'livre') : 'a_livrer', delivered_at: done ? `${date} ${String(ws + 1).padStart(2, '0')}:${String(ri(0, 59)).padStart(2, '0')}:00` : null, receiver: done && st.status !== 'echec' ? pick(['M. Durand', 'Mme Petit', 'Accueil', 'Chef de quai', 'M. Garcia']) : null, fail_reason: st.status === 'echec' ? 'Destinataire absent' : null, proof_code: done ? String(ri(100000, 999999)) : null });
      }
    };
    const perDay = Math.round(26 * scale);
    for (const date of tourDays) {
      const usedD = new Set();
      for (let k = 0; k < perDay; k++) {
        const c = clients[(k + date.length) % clients.length];
        const d = drivers.filter(x => x.site.id === c.site.id && x.vehicle && !usedD.has(x.id) && (!c.refrigerated || x.vehicle.refr))[0] || drivers.find(x => x.site.id === c.site.id && x.vehicle && !usedD.has(x.id));
        if (!d) continue; usedD.add(d.id);
        const tid = ins('tours', { ref: C.nextRef('TR'), date, driver_id: d.id, vehicle_id: d.vehicle.id, site_id: d.site.id, client_id: c.id, contract_id: contracts[c.id], status: 'terminee', start_time: '07:00', cost_center_id: d.site.cc, zone_id: zones[d.site.code] });
        mkStops(c, ri(5, 9), tid, date, true);
        const sim = F.recomputeTour(tid);
        db.update('tours', tid, { km_actual: r2(sim.km * (0.95 + rnd() * 0.12)) });
        const drive = sim.drivingMin + ri(-20, 60);
        ins('driving_logs', { driver_id: d.id, date, driving_min: drive, amplitude_min: sim.durationMin + ri(0, 40), break_min: drive > 270 ? 45 : 20, max_continuous_min: Math.min(drive, ri(180, 268)), rest_min: rnd() < 0.04 ? 600 : pick([660, 690, 720]), infractions: null });
      }
    }
    for (const l of db.all('SELECT * FROM driving_logs')) { const rec = { ...l }; E.H('driving_logs').beforeSave(rec); db.update('driving_logs', l.id, { infractions: rec.infractions }); }
    // Quelques journées en infraction
    for (let k = 0; k < 12; k++) { const d = drivers[k * 17 % drivers.length]; ins('driving_logs', { driver_id: d.id, date: C.addDays(T, -ri(1, 25)), driving_min: ri(605, 650), amplitude_min: ri(720, 800), break_min: 45, max_continuous_min: 280, rest_min: 600, infractions: 'Conduite journalière > 10 h, Repos journalier réduit (< 11 h)' }); }
    // Facturation des tournées des mois précédents (émises) : les tournées du mois en cours restent à facturer
    const AC = require('../server/modules/accounting');
    AC.generateInvoices(C.addDays(`${C.period()}-01`, -1), sys);
    for (const inv of db.all("SELECT * FROM customer_invoices WHERE status='brouillon'")) AC.issueInvoice(inv, sys);
    // Tournées du jour
    const usedToday = new Set();
    const vMaint = new Set(vehicles.filter(v => v.maint).map(v => v.id));
    const todayCount = Math.round(40 * scale);
    let demoTour = null;
    for (let k = 0; k < todayCount; k++) {
      const c = clients[k % clients.length];
      const ok = x => x.site.id === c.site.id && x.vehicle && !usedToday.has(x.id) && !vMaint.has(x.vehicle.id);
      const d = drivers.find(x => ok(x) && x.vehicle.type === 'porteur') || (k === 0 ? null : drivers.find(x => ok(x) && x.vehicle.type !== 'vul') || drivers.find(ok));
      if (!d) continue; usedToday.add(d.id);
      const status = k < todayCount * 0.7 ? 'en_cours' : 'planifiee';
      const tid = ins('tours', { ref: C.nextRef('TR'), date: T, driver_id: d.id, vehicle_id: d.vehicle.id, site_id: d.site.id, client_id: c.id, contract_id: contracts[c.id], status, start_time: '07:00', cost_center_id: d.site.cc, zone_id: zones[d.site.code] });
      const n = k === 0 ? 12 : ri(5, 9);
      mkStops(c, n, tid, T, false);
      if (status === 'en_cours') {
        const done = k === 0 ? 0 : ri(1, n - 2);
        db.run("UPDATE tour_stops SET status='livre', delivered_at=?, receiver='Accueil', proof_code='482913' WHERE tour_id=? AND seq<=?", `${T} 09:15:00`, tid, done);
        db.run("UPDATE transport_orders SET status='livre' WHERE tour_id=? AND id IN (SELECT transport_order_id FROM tour_stops WHERE tour_id=? AND status='livre')", tid, tid);
        db.update('vehicles', d.vehicle.id, { status: 'en_circulation', speed: ri(30, 85) });
        const nextStop = db.one("SELECT * FROM tour_stops WHERE tour_id=? AND status='a_livrer' ORDER BY seq LIMIT 1", tid);
        const prev = db.one("SELECT * FROM tour_stops WHERE tour_id=? AND status='livre' ORDER BY seq DESC LIMIT 1", tid) || { lat: d.site.lat, lng: d.site.lng };
        if (nextStop) {
          const lat = (prev.lat + nextStop.lat) / 2, lng = (prev.lng + nextStop.lng) / 2;
          db.update('vehicles', d.vehicle.id, { lat, lng, last_pos_at: now });
          for (let j = 0; j < 8; j++) db.insert('positions', { vehicle_id: d.vehicle.id, ts: `${T} ${String(7 + Math.floor(j / 2)).padStart(2, '0')}:${j % 2 ? '30' : '00'}:00`, lat: d.site.lat + (lat - d.site.lat) * (j / 8), lng: d.site.lng + (lng - d.site.lng) * (j / 8), speed: ri(40, 80) });
        }
      }
      F.recomputeTour(tid);
      if (k === 0) demoTour = { tid, d };
    }
    // Ordres de transport à planifier (prochain jour ouvré) + commande urgente du jour
    const nextDay = C.nextWorkingDay(T);
    for (let k = 0; k < Math.round(45 * scale); k++) {
      const c = clients[k % 8];
      ins('transport_orders', { ref: C.nextRef('ODT'), client_id: c.id, contract_id: contracts[c.id], consignee: `${pick(stopName)} ${c.name.split(' ')[0]} ${ri(1, 99)}`, address: `${ri(1, 150)} avenue ${pick(['Foch', 'de Lyon', 'du Général de Gaulle', 'de la Gare'])}, ${c.site.name.split(' ')[0]}`, lat: c.site.lat + (rnd() - 0.5) * 0.5, lng: c.site.lng + (rnd() - 0.5) * 0.7, date: nextDay, window_start: `${String(7 + (k % 6)).padStart(2, '0')}:00`, window_end: `${String(11 + (k % 6)).padStart(2, '0')}:00`, weight_kg: ri(200, 800), priority: 'normale', site_id: c.site.id, status: 'a_planifier', refrigerated: c.refrigerated ? 1 : 0 });
    }
    for (let k = 0; k < 3; k++) { const c = clients[k]; ins('transport_orders', { ref: C.nextRef('ODT'), client_id: c.id, contract_id: contracts[c.id], consignee: `Commande urgente ${c.name.split(' ')[0]}`, address: `${ri(1, 50)} quai ${pick(['Rambaud', 'Perrache', 'Saint-Vincent'])}, ${c.site.name.split(' ')[0]}`, lat: c.site.lat + (rnd() - 0.5) * 0.2, lng: c.site.lng + (rnd() - 0.5) * 0.2, date: T, window_start: '13:00', window_end: '17:00', weight_kg: 250, priority: 'urgente', site_id: c.site.id, status: 'a_planifier' }); }

    // ── Événements télématiques (30 jours)
    for (let k = 0; k < Math.round(400 * scale); k++) {
      const d = pick(drivers); if (!d.vehicle) continue;
      const type = pick(['survitesse', 'survitesse', 'freinage', 'freinage', 'ralenti', 'sortie_zone']);
      ins('telematics_events', { ts: `${C.addDays(T, -ri(0, 29))} ${String(ri(6, 18)).padStart(2, '0')}:${String(ri(0, 59)).padStart(2, '0')}:00`, vehicle_id: d.vehicle.id, driver_id: d.id, type, speed: type === 'survitesse' ? ri(95, 118) : ri(20, 80), lat: d.site.lat + (rnd() - 0.5) * 0.5, lng: d.site.lng + (rnd() - 0.5) * 0.5, details: type === 'survitesse' ? 'Vitesse > 90 km/h' : type === 'sortie_zone' ? 'Hors zone autorisée' : '', treated: rnd() < 0.6 ? 1 : 0 });
    }
    F.refreshScores();

    // ── Incidents
    for (let k = 0; k < Math.round(40 * scale); k++) {
      const d = pick(drivers); if (!d.vehicle) continue;
      const cost = pick([0, 0, 350, 800, 1200, 2600, 4800]); const date = C.addDays(jan1, ri(0, C.daysBetween(jan1, T) - 1));
      const id = ins('incidents', { ref: C.nextRef('INC'), date, vehicle_id: d.vehicle.id, driver_id: d.id, type: pick(['accident', 'panne', 'litige', 'risque', 'vol']), severity: pick(['faible', 'moyenne', 'grave']), location: d.site.name, description: 'Incident de démonstration', cost, cost_center_id: d.site.cc, status: rnd() < 0.8 ? 'clos' : 'ouvert' });
      if (cost) ins('analytic_lines', { date, cost_center_id: d.site.cc, category: 'incidents', kind: 'charge', amount: cost, module: 'incidents', label: 'Incident', vehicle_id: d.vehicle.id, driver_id: d.id, origin_model: 'incidents', origin_id: id });
    }

    // ── Achats : demandes, commandes à divers stades, factures
    const atlCc = cc['CC-ATL'];
    const mkPo = (supIdx, lines, status, date) => {
      const id = ins('purchase_orders', { ref: C.nextRef('BC'), supplier_id: sup[supIdx], date, warehouse_id: wh.ATL, cost_center_id: atlCc, status: 'brouillon', expected_date: C.addDays(date, 7) });
      for (const [ref, q] of lines) { const it = db.get('items', items[ref]); ins('purchase_order_lines', { order_id: id, item_id: it.id, qty: q, price: it.price, amount: r2(q * it.price), qty_received: 0 }); }
      db.update('purchase_orders', id, { total_ht: r2(db.val('SELECT SUM(amount) FROM purchase_order_lines WHERE order_id=?', id)), status });
      return id;
    };
    for (let k = 0; k < Math.round(30 * scale); k++) {
      const date = C.addDays(jan1, ri(0, C.daysBetween(jan1, T) - 20));
      const id = mkPo(9 + (k % 8), [[pick(['FH-001', 'FA-002', 'PF-020', 'PF-021', 'BA-024', 'AM-027']), ri(2, 8)], [pick(['HM-010', 'LR-012', 'ES-029', 'AM-040']), ri(2, 10)]], 'envoyee', date);
      const lines = db.all('SELECT * FROM purchase_order_lines WHERE order_id=?', id);
      const rid = ins('receptions', { ref: C.nextRef('BR'), order_id: id, date: C.addDays(date, ri(3, 10)), status: 'validee' });
      for (const l of lines) { ins('reception_lines', { reception_id: rid, order_line_id: l.id, item_id: l.item_id, qty_ordered: l.qty, qty: l.qty, state: 'conforme' }); L.stockIn(l.item_id, wh.ATL, l.qty, l.price, { ref: db.get('receptions', rid).ref, type: 'entree', origin: { model: 'receptions', id: rid } }); db.update('purchase_order_lines', l.id, { qty_received: l.qty }); }
      db.update('purchase_orders', id, { status: 'recue', validated_by: 'Validation automatique (sous le seuil)' });
      const po = db.get('purchase_orders', id);
      const s = db.get('suppliers', po.supplier_id);
      const fid = ins('supplier_invoices', { ref: C.nextRef('FF'), supplier_id: po.supplier_id, number: `F${ri(10000, 99999)}`, order_id: id, date: C.addDays(date, 12), due_date: C.addDays(date, 12 + s.payment_days), total_ht: po.total_ht, tva: r2(po.total_ht * 0.2), total_ttc: r2(po.total_ht * 1.2), account: '6063', cost_center_id: atlCc, status: 'validee', three_way: 'conforme', three_way_detail: 'Conforme.', validated_by: 'Comptabilité' });
      L.post('AC', C.addDays(date, 12), `Facture ${s.name}`, [{ account: '6063', debit: po.total_ht, cc: atlCc }, { account: '44566', debit: r2(po.total_ht * 0.2) }, { account: '401', credit: r2(po.total_ht * 1.2), partner: s.code }], { model: 'supplier_invoices', id: fid });
      ins('analytic_lines', { date: C.addDays(date, 12), cost_center_id: atlCc, category: 'achats', kind: 'charge', amount: po.total_ht, module: 'achats', label: `Facture ${s.name}`, origin_model: 'supplier_invoices', origin_id: fid });
      if (C.addDays(date, 12 + s.payment_days) < T) { L.post('BQ', C.addDays(date, 12 + s.payment_days), `Paiement ${s.name}`, [{ account: '401', debit: r2(po.total_ht * 1.2), partner: s.code }, { account: '512', credit: r2(po.total_ht * 1.2) }], { model: 'supplier_invoices', id: fid }); db.update('supplier_invoices', fid, { status: 'payee', paid: r2(po.total_ht * 1.2) }); ins('payments', { ref: C.nextRef('RG'), kind: 'supplier', invoice_id: fid, partner: s.name, date: C.addDays(date, 12 + s.payment_days), amount: -r2(po.total_ht * 1.2), method: 'virement', reconciled: 1 }); }
    }
    mkPo(3, [['KE-023', 2], ['AL-025', 1]], 'envoyee', C.addDays(T, -4));
    mkPo(1, [['PN-030', 16], ['PN-031', 8]], 'a_valider', C.addDays(T, -1));
    db.run("UPDATE purchase_orders SET message='Montant supérieur au seuil de validation de 5 000,00 € HT : validation hiérarchique requise.' WHERE status='a_valider'");
    mkPo(10, [['ES-029', 20], ['AM-040', 40]], 'brouillon', T);
    // Commande partiellement reçue + facture bloquée (écart)
    const pp = mkPo(2, [['KE-023', 2], ['PF-020', 4]], 'envoyee', C.addDays(T, -9));
    { const l = db.one('SELECT * FROM purchase_order_lines WHERE order_id=? AND item_id=?', pp, items['KE-023']); const rid = ins('receptions', { ref: C.nextRef('BR'), order_id: pp, date: C.addDays(T, -3), status: 'validee' }); ins('reception_lines', { reception_id: rid, order_line_id: l.id, item_id: l.item_id, qty_ordered: 2, qty: 1, state: 'conforme' }); L.stockIn(l.item_id, wh.ATL, 1, l.price, { ref: db.get('receptions', rid).ref, origin: { model: 'receptions', id: rid } }); db.update('purchase_order_lines', l.id, { qty_received: 1 }); db.update('purchase_orders', pp, { status: 'partielle' }); }
    E.create(sys, 'supplier_invoices', { supplier_id: sup[2], number: `EU-${ri(10000, 99999)}`, order_id: pp, date: C.addDays(T, -1), total_ht: r2(db.val('SELECT SUM(amount) FROM purchase_order_lines WHERE order_id=?', pp)), account: '6063' }, { silent: true });
    // Demandes d'achat
    const pr1 = E.create(sys, 'purchase_requests', { requester: 'Chef d\'atelier', cost_center_id: atlCc, warehouse_id: wh.ATL, date: T, notes: 'Réassort atelier' }, { silent: true });
    E.create(sys, 'purchase_request_lines', { request_id: pr1, item_id: items['PN-030'], qty: 4 }, { silent: true });
    E.create(sys, 'purchase_request_lines', { request_id: pr1, item_id: items['PF-020'], qty: 2 }, { silent: true });
    db.update('purchase_requests', pr1, { status: 'soumise' });
    ins('framework_contracts', { ref: C.nextRef('CC'), supplier_id: sup[1], name: 'Pneumatiques poids lourds', ceiling: 180000, discount: 12, date_start: jan1, date_end: `${Y}-12-31` });
    ins('framework_contracts', { ref: C.nextRef('CC'), supplier_id: sup[13], name: 'Lubrifiants flotte', ceiling: 45000, discount: 8, date_start: `${Y - 1}-03-01`, date_end: C.addDays(T, 45) });
    ins('framework_contracts', { ref: C.nextRef('CC'), supplier_id: sup[3], name: 'Pièces Renault Trucks', ceiling: 120000, discount: 10, date_start: jan1, date_end: `${Y + 1}-06-30` });

    // ── Congés, notes de frais, formation, recrutement
    const allEmp = db.all('SELECT id, cost_center_id FROM employees');
    for (let k = 0; k < Math.round(160 * scale); k++) {
      const e = pick(allEmp); const start = C.addDays(T, ri(-200, 60)); const len = ri(1, 9);
      const end = C.addDays(start, len);
      if (db.one("SELECT id FROM leaves WHERE employee_id=? AND date_start<=? AND date_end>=?", e.id, end, start)) continue;
      ins('leaves', { employee_id: e.id, type: pick(['CP', 'CP', 'CP', 'RTT', 'maladie']), date_start: start, date_end: end, days: C.workingDays(start, end), status: start > T && rnd() < 0.3 ? 'soumise' : 'validee', validated_by: 'RH' });
    }
    // Conducteurs en congé le prochain jour ouvré
    for (let k = 0; k < 6; k++) { const d = drivers[k * 11 % drivers.length]; if (!db.one('SELECT id FROM leaves WHERE employee_id=? AND date_start<=? AND date_end>=?', d.eid, nextDay, nextDay)) ins('leaves', { employee_id: d.eid, type: 'CP', date_start: nextDay, date_end: C.addDays(nextDay, 4), days: C.workingDays(nextDay, C.addDays(nextDay, 4)), status: 'validee', validated_by: 'RH' }); }
    const cats = [['restauration', 15, 34], ['peage', 8, 60], ['hebergement', 60, 120], ['carburant', 20, 90], ['autre', 10, 40]];
    for (let k = 0; k < Math.round(150 * scale); k++) {
      const e = pick(allEmp); const [cat, a, b] = pick(cats); const date = C.addDays(jan1, ri(0, C.daysBetween(jan1, T)));
      const amount = r2(a + rnd() * (b - a)); const max = C.settings()['scale_' + cat];
      const st = date < C.addDays(T, -30) ? 'remboursee' : pick(['soumise', 'validee', 'brouillon']);
      const id = ins('expenses', { ref: C.nextRef('NDF'), employee_id: e.id, date, category: cat, amount, description: `Déplacement ${cat}`, reimbursement: pick(['paie', 'virement']), cost_center_id: e.cost_center_id, scale_check: amount > max ? `Dépasse le barème (${String(max).replace('.', ',')} € max)` : 'Conforme', status: st, validated_by: st === 'remboursee' || st === 'validee' ? 'RH' : null });
      if (st === 'remboursee' || st === 'validee') ins('analytic_lines', { date, cost_center_id: e.cost_center_id, category: 'notes_frais', kind: 'charge', amount, module: 'notes_frais', label: 'Note de frais', origin_model: 'expenses', origin_id: id });
    }
    const tr = ins('trainings', { name: 'FCO — Formation continue obligatoire', kind: 'fco', date: C.addDays(T, 5), provider: 'AFTRAL Lyon', cost: 1900, validity_years: 5, cost_center_id: cc['CC-LYO'], status: 'planifiee' });
    for (const d of drivers.slice(0, 3)) ins('training_participants', { training_id: tr, employee_id: d.eid, passed: 1 });
    ins('trainings', { name: 'CACES R489 cat. 3', kind: 'caces', date: C.addDays(T, -40), provider: 'Promotrans', cost: 2400, validity_years: 5, cost_center_id: cc['CC-MAR'], status: 'realisee' });
    const rec = ins('recruitments', { title: 'Conducteur PL', site_id: sites.LYO.id, cost_center_id: cc['CC-LYO'], positions: 2, hired: 0, contract_type: 'CDI', salary: 2250, status: 'ouvert' });
    const rec2 = ins('recruitments', { title: 'Mécanicien PL', site_id: sites.ATL.id, cost_center_id: cc['CC-ATL'], positions: 1, hired: 0, contract_type: 'CDI', salary: 2500, status: 'ouvert' });
    for (const [name, r, stage] of [['Yannick Bertin', rec, 'proposition'], ['Samir Haddad', rec, 'entretien'], ['Lucie Caron', rec, 'nouveau'], ['Bruno Lemaire', rec2, 'proposition'], ['Alexis Marchand', rec2, 'entretien']]) ins('candidates', { name, recruitment_id: r, stage, email: `${name.split(' ')[0].toLowerCase()}@exemple.fr` });

    // ── Budgets & clés de répartition
    for (const [code, id] of Object.entries(cc)) {
      const act = db.all("SELECT category, SUM(amount) a FROM analytic_lines WHERE cost_center_id=? AND kind='charge' AND date LIKE ? GROUP BY category", id, Y + '%');
      const elapsed = (C.daysBetween(jan1, T) + 1) / 365;
      for (const r of act) {
        let factor = 1.15 + rnd() * 0.2;
        if (code === 'CC-MAR' && r.category === 'carburant') factor = 0.85;
        if (code === 'CC-TLS' && r.category === 'maintenance') factor = 1.02;
        if (code === 'CC-BDX') factor = 1.0 + rnd() * 0.05;
        const proj = r.a / elapsed;
        ins('budgets', { cost_center_id: id, year: Y, category: r.category, amount: Math.round(code === 'CC-MAR' ? r.a * (r.category === 'carburant' ? 0.88 : 0.98) : code === 'CC-BDX' ? r.a / 0.93 : proj * factor) });
      }
    }
    ins('allocation_keys', { name: 'Frais de siège → exploitations', source_cc_id: cc['CC-SIEGE'], method: 'vehicules', targets: 'CC-LYO;CC-MAR;CC-TLS;CC-BDX;CC-LIL' });
    ins('allocation_keys', { name: 'Informatique → effectif', source_cc_id: cc['CC-INFO'], method: 'effectif', targets: '' });

    // ── Messages, relevé bancaire, TVA, rapports programmés
    for (const d of drivers.slice(0, 15)) { ins('driver_messages', { driver_id: d.id, direction: 'to_driver', body: 'Bonne route ! Pensez à vérifier la pression des pneus.', ts: `${C.addDays(T, -1)} 06:45:00`, read: 1, author: 'Exploitation' }); ins('driver_messages', { driver_id: d.id, direction: 'from_driver', body: 'Bien reçu.', ts: `${C.addDays(T, -1)} 06:50:00`, read: rnd() < 0.5 ? 1 : 0, author: d.name }); }
    for (let m = 1; m < curM - 1; m++) {
      const p = `${Y}-${String(m).padStart(2, '0')}`;
      const v = AC.vatPreview(p);
      if (!v.declared) AC.postVat(p, sys);
    }
    ins('bank_lines', { date: C.addDays(T, -3), label: 'PRLV SEPA ORANGE BUSINESS', amount: -1250.4, matched: 0 });
    ins('bank_lines', { date: C.addDays(T, -2), label: 'FRAIS TENUE DE COMPTE', amount: -48, matched: 0 });
    ins('scheduled_reports', { name: 'Synthèse flotte quotidienne', report: 'fleet_summary', frequency: 'daily', format: 'pdf', recipients: 'direction@translog-express.fr', active: 1, next_run: `${C.addDays(T, 1)} 06:00:00` });
    ins('scheduled_reports', { name: 'Coûts par véhicule — mensuel', report: 'vehicle_costs', frequency: 'monthly', format: 'xlsx', recipients: 'controle@translog-express.fr', active: 1, next_run: `${C.addMonths(T, 1).slice(0, 8)}01 06:00:00` });

    // ── CRM, ventes, entrepôt et logistique
    require('../server/modules/tracking').mute(true);
    require('./seed-commerce')({ E, ins, clients, depots, rnd, ri, pick, T });
    // ── Douane et tracking
    require('./seed-customs')({ E, ins, clients, rnd, ri, pick, T });
    require('../server/modules/tracking').mute(false);

    // ── Comptes de démonstration
    const empFor = job => (staff.find(s => s.job === job) || staff[0]).id;
    const demoDriver = demoTour ? demoTour.d : drivers[0];
    const users = [['admin', 'admin1234', 'Administrateur KODE', 'admin', empFor('Technicien informatique')], ['direction', 'direction123', 'Direction générale', 'direction', empFor('Directeur général')], ['exploitation', 'exploitation123', 'Responsable d\'exploitation', 'exploitation', empFor('Responsable d\'exploitation')], ['atelier', 'atelier123', 'Chef d\'atelier', 'atelier', empFor('Chef d\'atelier')], ['achats', 'achats123', 'Magasinier acheteur', 'achats', empFor('Magasinier')], ['compta', 'compta123', 'Comptable', 'compta', empFor('Comptable')], ['rh', 'rh123', 'Responsable RH', 'rh', empFor('Responsable RH')], ['controle', 'controle123', 'Contrôleur de gestion', 'controle', empFor('Contrôleur de gestion')], ['conducteur', 'conducteur123', demoDriver.name, 'conducteur', demoDriver.eid], ['employe', 'employe123', 'Employé (libre-service)', 'employe', empFor('Assistant(e) de direction')], ['commercial', 'commercial123', 'Claire Moreau (commerciale)', 'commercial', empFor('Commercial')], ['logisticien', 'logisticien123', 'Responsable logistique', 'logisticien', empFor('Responsable logistique')], ['declarant', 'declarant123', 'Déclarante en douane', 'declarant', empFor('Responsable logistique')]];
    for (const [login, pw, name, role, eid] of users) ins('users', { login, name: role === 'conducteur' ? name : `${name}`, email: `${login}@translog-express.fr`, role, employee_id: eid, driver_id: role === 'conducteur' ? demoDriver.id : null, active: 1, password_hash: A.hash(pw), prefs: '{}' });
    // Messages de démonstration pour le conducteur
    ins('driver_messages', { driver_id: demoDriver.id, direction: 'to_driver', body: 'Livraison Carrefour décalée à 14 h', ts: `${T} 08:05:00`, read: 0, author: 'Responsable d\'exploitation' });
    F.refreshStates();
  });
  console.log(`Jeu de démonstration chargé en ${((Date.now() - t0) / 1000).toFixed(1)} s : ${db.val('SELECT COUNT(*) FROM vehicles')} véhicules, ${db.val('SELECT COUNT(*) FROM drivers')} conducteurs, ${db.val('SELECT COUNT(*) FROM employees')} salariés, ${db.val('SELECT COUNT(*) FROM clients')} clients, ${db.val('SELECT COUNT(*) FROM suppliers')} fournisseurs, ${db.val('SELECT COUNT(*) FROM tours')} tournées.`);
}

if (require.main === module) {
  db.ensureDatabase();
  db.open();
  seed({ fresh: true });
  db.close();
}

module.exports = { seed, reset };
