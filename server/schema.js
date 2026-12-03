'use strict';
// Métadonnées de tous les objets de TransLog Express.
// Chaque champ : [nom, libellé, type, options]. Types : text, longtext, int, num, money, date,
// datetime, bool, sel (liste de choix), ref (lien vers un objet), json, enc (chiffré), sig, color.
// Les listes, fiches, filtres, exports, imports, l'API et l'OpenAPI sont générés à partir de ce fichier.

const S = {};
const sel = (...pairs) => pairs.map(p => (Array.isArray(p) ? p : [p, p]));

function model(name, def) {
  def.name = name;
  def.fields = def.fields.map(([n, label, type, o]) => ({ name: n, label, type, ...(o || {}) }));
  def.fieldMap = Object.fromEntries(def.fields.map(f => [f.name, f]));
  def.list = def.list || def.fields.slice(0, 6).map(f => f.name);
  def.title = def.title || (def.fieldMap.name ? 'name' : def.fieldMap.ref ? 'ref' : def.fields[0].name);
  def.filters = def.filters || {};
  def.children = def.children || [];
  def.search = def.search || [def.title];
  S[name] = def;
}

const STATUS_VEH = sel(['disponible', 'Disponible'], ['en_circulation', 'En circulation'], ['en_maintenance', 'En maintenance'], ['immobilise', 'Immobilisé'], ['inactif', 'Inactif']);
const VEH_TYPES = sel(['vul', 'VUL'], ['porteur', 'Porteur'], ['porteur_frigo', 'Porteur frigorifique'], ['tracteur', 'Tracteur'], ['semi', 'Semi-remorque'], ['vl', 'Véhicule léger']);
const LICENSES = sel('B', 'C', 'CE', 'C1');
const DOC_STATES = sel(['valide', 'Valide'], ['a_renouveler', 'À renouveler'], ['expire', 'Expiré']);

// ───────────────────────────── Référentiels communs ─────────────────────────────
model('cost_centers', {
  label: 'Centre de coût', plural: 'Centres de coût', app: 'cdg', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Nom', 'text', { req: 1 }],
    ['type', 'Type', 'sel', { options: sel(['exploitation', 'Exploitation'], ['atelier', 'Atelier'], ['structure', 'Structure']) }],
    ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['code', 'name', 'type', 'active'], search: ['code', 'name'],
});
model('sites', {
  label: 'Site / dépôt', plural: 'Sites & dépôts', app: 'flotte', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Nom', 'text', { req: 1 }],
    ['type', 'Type', 'sel', { options: sel(['depot', 'Dépôt'], ['atelier', 'Atelier'], ['siege', 'Siège']) }],
    ['address', 'Adresse', 'text'], ['city', 'Ville', 'text'], ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num'],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }]],
  list: ['code', 'name', 'type', 'city', 'cost_center_id'], search: ['code', 'name', 'city'],
});
model('clients', {
  label: 'Client', plural: 'Clients', app: 'compta', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Raison sociale', 'text', { req: 1 }],
    ['siret', 'SIRET', 'text'], ['vat_number', 'N° TVA', 'text'], ['address', 'Adresse', 'text'], ['city', 'Ville', 'text'],
    ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['payment_days', 'Délai de paiement (j)', 'int', { def: 30 }],
    ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num'], ['eori', 'N° EORI', 'text', { upper: 1 }],
    ['tracking_notify', 'Notifications de suivi', 'bool', { def: 1 }], ['tracking_email', 'E-mail de suivi', 'text']],
  list: ['code', 'name', 'city', 'email', 'payment_days'], search: ['code', 'name', 'city'],
  children: [{ model: 'contracts', fk: 'client_id', label: 'Contrats' }, { model: 'customer_invoices', fk: 'client_id', label: 'Factures' }, { model: 'crm_contacts', fk: 'client_id', label: 'Contacts' },
    { model: 'crm_opportunities', fk: 'client_id', label: 'Opportunités' }, { model: 'sales_orders', fk: 'client_id', label: 'Commandes' }, { model: 'crm_activities', fk: 'client_id', label: 'Activités' }, { model: 'customs_declarations', fk: 'client_id', label: 'Douane' }],
});
model('contracts', {
  label: 'Contrat client', plural: 'Contrats clients', app: 'compta', refPrefix: 'CTR', title: 'ref',
  fields: [['ref', 'Référence', 'text'], ['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }], ['name', 'Objet', 'text'],
    ['mode', 'Mode de tarif', 'sel', { req: 1, options: sel(['forfait', 'Forfait mensuel'], ['km', 'Au km'], ['tournee', 'À la tournée']) }],
    ['price', 'Prix (forfait / km / tournée)', 'money', { req: 1 }], ['stop_price', 'Supplément par point', 'money', { def: 0 }],
    ['date_start', 'Début', 'date'], ['date_end', 'Fin', 'date'], ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['ref', 'client_id', 'name', 'mode', 'price', 'stop_price', 'active'], search: ['ref', 'name'],
});
model('suppliers', {
  label: 'Fournisseur', plural: 'Fournisseurs', app: 'achats', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Raison sociale', 'text', { req: 1 }],
    ['category', 'Catégorie', 'text'], ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['city', 'Ville', 'text'],
    ['payment_days', 'Conditions de paiement (j)', 'int', { def: 45 }], ['rating', 'Évaluation (/5)', 'num', { def: 4 }],
    ['iban', 'IBAN', 'enc']],
  list: ['code', 'name', 'category', 'city', 'rating'], search: ['code', 'name'],
  children: [{ model: 'purchase_orders', fk: 'supplier_id', label: 'Commandes' }, { model: 'framework_contracts', fk: 'supplier_id', label: 'Contrats-cadres' }, { model: 'supplier_invoices', fk: 'supplier_id', label: 'Factures' }],
});

// ───────────────────────────── Parc automobile (§5) ─────────────────────────────
model('vehicles', {
  label: 'Véhicule', plural: 'Véhicules', app: 'flotte', title: 'plate', importKey: 'plate', kanban: 'status',
  fields: [['plate', 'Immatriculation', 'text', { req: 1, unique: 1, upper: 1 }], ['brand', 'Marque', 'text', { req: 1 }],
    ['model', 'Modèle', 'text'], ['type', 'Type', 'sel', { options: VEH_TYPES, def: 'porteur' }],
    ['status', 'Statut', 'sel', { options: STATUS_VEH, def: 'disponible' }],
    ['site_id', 'Site', 'ref', { ref: 'sites', req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['driver_id', 'Conducteur attitré', 'ref', { ref: 'drivers' }], ['gps_box', 'N° boîtier GPS', 'text'],
    ['license_required', 'Permis requis', 'sel', { options: LICENSES, def: 'C' }], ['payload_kg', 'Charge utile (kg)', 'int', { def: 3500 }],
    ['tank_capacity', 'Réservoir (L)', 'int', { def: 200 }], ['fuel_type', 'Énergie', 'sel', { options: sel('Gazole', 'Essence', 'GNV', 'Électrique'), def: 'Gazole' }],
    ['refrigerated', 'Frigorifique', 'bool'], ['odometer', 'Compteur (km)', 'int', { def: 0 }],
    ['acquisition_value', 'Valeur d\'acquisition (€)', 'money'], ['acquisition_date', 'Date d\'acquisition', 'date'],
    ['insurance_annual', 'Assurance annuelle (€)', 'money', { def: 0 }], ['zone_id', 'Zone autorisée', 'ref', { ref: 'geofences' }],
    ['asset_id', 'Immobilisation', 'ref', { ref: 'assets', ro: 1 }],
    ['lat', 'Latitude', 'num', { ro: 1 }], ['lng', 'Longitude', 'num', { ro: 1 }], ['speed', 'Vitesse (km/h)', 'num', { ro: 1 }], ['last_pos_at', 'Dernière position', 'datetime', { ro: 1 }]],
  list: ['plate', 'brand', 'model', 'type', 'status', 'site_id', 'cost_center_id', 'driver_id', 'odometer'],
  search: ['plate', 'brand', 'model', 'gps_box'],
  filters: {
    disponible: { label: 'Disponibles', where: "status='disponible'" },
    circulation: { label: 'En circulation', where: "status='en_circulation'" },
    maintenance: { label: 'En maintenance', where: "status='en_maintenance'" },
    actifs: { label: 'Actifs', where: "status<>'inactif'" },
  },
  children: [{ model: 'work_orders', fk: 'vehicle_id', label: 'Maintenance' }, { model: 'fuel_logs', fk: 'vehicle_id', label: 'Pleins' },
    { model: 'documents', fk: 'record_id', where: "model='vehicles'", label: 'Documents', set: { model: 'vehicles' } },
    { model: 'maintenance_plans', fk: 'vehicle_id', label: 'Plans d\'entretien' }, { model: 'tours', fk: 'vehicle_id', label: 'Tournées' },
    { model: 'incidents', fk: 'vehicle_id', label: 'Incidents' }, { model: 'warranties', fk: 'vehicle_id', label: 'Garanties' }],
  tabs: ['costs', 'asset'],
});
model('drivers', {
  label: 'Conducteur', plural: 'Conducteurs', app: 'flotte', importKey: 'license_number',
  fields: [['name', 'Nom complet', 'text', { req: 1 }], ['phone', 'Téléphone', 'text'], ['email', 'E-mail', 'text'],
    ['license_number', 'N° de permis', 'text', { req: 1 }], ['license_categories', 'Catégories de permis', 'text', { def: 'B,C' }],
    ['license_expiry', 'Expiration du permis', 'date'],
    ['site_id', 'Site', 'ref', { ref: 'sites', req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['employee_id', 'Dossier RH', 'ref', { ref: 'employees', ro: 1 }], ['vehicle_id', 'Véhicule attitré', 'ref', { ref: 'vehicles' }],
    ['status', 'Statut', 'sel', { options: sel(['actif', 'Actif'], ['inactif', 'Inactif']), def: 'actif' }],
    ['score_safety', 'Score sécurité', 'num', { ro: 1, def: 85 }], ['score_eco', 'Score éco-conduite', 'num', { ro: 1, def: 80 }],
    ['score_punctuality', 'Score ponctualité', 'num', { ro: 1, def: 90 }]],
  list: ['name', 'phone', 'license_categories', 'site_id', 'cost_center_id', 'vehicle_id', 'score_safety', 'status'],
  search: ['name', 'phone', 'license_number'],
  children: [{ model: 'tours', fk: 'driver_id', label: 'Tournées' }, { model: 'incidents', fk: 'driver_id', label: 'Incidents' },
    { model: 'driving_logs', fk: 'driver_id', label: 'Temps de conduite' }, { model: 'telematics_events', fk: 'driver_id', label: 'Évaluations' },
    { model: 'documents', fk: 'record_id', where: "model='drivers'", label: 'Documents', set: { model: 'drivers' } }],
});
model('geofences', {
  label: 'Zone', plural: 'Zones de géofencing', app: 'flotte',
  fields: [['name', 'Nom', 'text', { req: 1 }], ['type', 'Type', 'sel', { options: sel(['autorisee', 'Zone autorisée'], ['interdite', 'Zone interdite'], ['restreinte', 'Accès restreint'], ['depot', 'Dépôt']), def: 'autorisee' }],
    ['lat', 'Latitude centre', 'num', { req: 1 }], ['lng', 'Longitude centre', 'num', { req: 1 }], ['radius_km', 'Rayon (km)', 'num', { def: 30 }],
    ['speed_limit', 'Vitesse max (km/h)', 'int', { def: 90 }], ['restriction', 'Restriction (ex. PL > 3,5 t interdits 7h-10h)', 'text']],
  list: ['name', 'type', 'radius_km', 'speed_limit', 'restriction'],
});
model('maintenance_plans', {
  label: 'Plan d\'entretien', plural: 'Plans d\'entretien préventif', app: 'flotte', title: 'operation',
  fields: [['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles', req: 1 }], ['operation', 'Opération', 'text', { req: 1 }],
    ['interval_km', 'Périodicité (km)', 'int'], ['interval_days', 'Périodicité (jours)', 'int'],
    ['last_km', 'Dernière réalisation (km)', 'int', { def: 0 }], ['last_date', 'Dernière réalisation (date)', 'date'],
    ['alert_km', 'Seuil d\'alerte (km)', 'int', { def: 1500 }], ['alert_days', 'Seuil d\'alerte (jours)', 'int', { def: 15 }],
    ['next_km', 'Prochaine échéance (km)', 'int', { ro: 1 }], ['next_date', 'Prochaine échéance (date)', 'date', { ro: 1 }],
    ['state', 'Échéance', 'sel', { ro: 1, options: sel(['ok', 'À jour'], ['proche', 'Proche'], ['depassee', 'Dépassée']) }]],
  list: ['vehicle_id', 'operation', 'interval_km', 'interval_days', 'next_km', 'next_date', 'state'],
  filters: { echeance: { label: 'Échéances proches / dépassées', where: "state IN ('proche','depassee')" }, depassee: { label: 'Dépassées', where: "state='depassee'" } },
});
model('work_orders', {
  label: 'Intervention', plural: 'Interventions (OT)', app: 'flotte', refPrefix: 'OT', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles' }], ['equipment_id', 'Engin', 'ref', { ref: 'equipment' }],
    ['kind', 'Nature', 'sel', { options: sel(['preventive', 'Préventive'], ['corrective', 'Corrective'], ['ct', 'Contrôle technique'], ['vgp', 'Contrôle réglementaire (VGP)']), def: 'corrective' }],
    ['operation', 'Opération', 'text'], ['plan_id', 'Plan d\'origine', 'ref', { ref: 'maintenance_plans' }],
    ['provider', 'Réalisée par', 'sel', { options: sel(['interne', 'Atelier interne'], ['externe', 'Prestataire externe']), def: 'interne' }],
    ['supplier_id', 'Prestataire', 'ref', { ref: 'suppliers' }],
    ['status', 'Statut', 'sel', { options: sel(['planifiee', 'Planifiée'], ['en_cours', 'En cours'], ['terminee', 'Terminée'], ['annulee', 'Annulée']), def: 'planifiee' }],
    ['date_planned', 'Date prévue', 'date'], ['date_start', 'Début', 'datetime', { ro: 1 }], ['date_end', 'Fin', 'datetime', { ro: 1 }],
    ['odometer', 'Compteur (km)', 'int'], ['labor_hours', 'Main d\'œuvre (h)', 'num', { def: 0 }], ['labor_rate', 'Taux horaire (€)', 'money', { def: 55 }],
    ['external_cost', 'Coût prestataire (€ HT)', 'money', { def: 0 }],
    ['parts_cost', 'Coût des pièces', 'money', { ro: 1 }], ['total_cost', 'Coût total', 'money', { ro: 1 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['warehouse_id', 'Magasin', 'ref', { ref: 'warehouses', ro: 1 }],
    ['purchase_request_id', 'Demande d\'achat', 'ref', { ref: 'purchase_requests', ro: 1 }], ['result', 'Résultat', 'sel', { options: sel(['conforme', 'Conforme'], ['non_conforme', 'Non conforme']) }],
    ['description', 'Description', 'longtext']],
  list: ['ref', 'vehicle_id', 'equipment_id', 'kind', 'operation', 'status', 'date_planned', 'total_cost', 'cost_center_id'],
  search: ['ref', 'operation'],
  filters: { ouvertes: { label: 'Ouvertes', where: "status IN ('planifiee','en_cours')" }, engins: { label: 'Engins', where: 'equipment_id IS NOT NULL' } },
  children: [{ model: 'work_order_lines', fk: 'work_order_id', label: 'Pièces', inline: 1 }],
});
model('work_order_lines', {
  label: 'Ligne de pièce', plural: 'Pièces', app: 'flotte', title: 'description', parent: 'work_orders',
  fields: [['work_order_id', 'OT', 'ref', { ref: 'work_orders', req: 1 }], ['item_id', 'Article', 'ref', { ref: 'items' }],
    ['description', 'Désignation', 'text'], ['qty', 'Quantité', 'num', { def: 1 }], ['unit_cost', 'Coût unitaire', 'money', { ro: 1 }], ['amount', 'Montant', 'money', { ro: 1 }]],
  list: ['item_id', 'description', 'qty', 'unit_cost', 'amount'],
});
model('fuel_logs', {
  label: 'Plein', plural: 'Pleins de carburant', app: 'flotte', title: 'date',
  fields: [['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles', req: 1 }], ['driver_id', 'Conducteur', 'ref', { ref: 'drivers' }],
    ['date', 'Date', 'date', { req: 1 }], ['liters', 'Litres', 'num', { req: 1 }], ['amount', 'Montant TTC (€)', 'money', { req: 1 }],
    ['odometer', 'Kilométrage', 'int'], ['station', 'Station', 'text'], ['cost_center_id', 'Centre de coût (dossier)', 'ref', { ref: 'cost_centers' }],
    ['consumption', 'Conso. (L/100)', 'num', { ro: 1 }], ['anomaly', 'Anomalie', 'text', { ro: 1 }]],
  list: ['date', 'vehicle_id', 'driver_id', 'liters', 'amount', 'odometer', 'consumption', 'anomaly'],
  filters: { anomalies: { label: 'Anomalies', where: "anomaly IS NOT NULL AND anomaly<>''" } }, defaultSort: 'date DESC',
});
model('documents', {
  label: 'Document', plural: 'Documents & habilitations', app: 'flotte', title: 'kind',
  fields: [['model', 'Objet', 'sel', { options: sel(['vehicles', 'Véhicule'], ['drivers', 'Conducteur'], ['employees', 'Salarié'], ['equipment', 'Engin']), def: 'vehicles' }],
    ['record_id', 'Enregistrement', 'int', { req: 1 }], ['record_name', 'Concerne', 'text', { ro: 1 }],
    ['kind', 'Type', 'sel', { req: 1, options: sel(['carte_grise', 'Carte grise'], ['assurance', 'Assurance'], ['ct', 'Contrôle technique'], ['chrono', 'Chronotachygraphe'], ['permis', 'Permis'], ['fimo', 'FIMO'], ['fco', 'FCO'], ['carte_conducteur', 'Carte conducteur'], ['caces', 'CACES'], ['adr', 'ADR'], ['visite_medicale', 'Visite médicale'], ['vgp', 'VGP']) }],
    ['number', 'Numéro', 'text'], ['issue_date', 'Date de délivrance', 'date'], ['expiry_date', 'Date d\'expiration', 'date'],
    ['state', 'État', 'sel', { ro: 1, options: DOC_STATES }]],
  list: ['kind', 'model', 'record_name', 'number', 'expiry_date', 'state'],
  filters: { renouveler: { label: 'À renouveler / expirés', where: "state IN ('a_renouveler','expire')" }, expires: { label: 'Expirés', where: "state='expire'" } },
  defaultSort: 'expiry_date ASC',
});
model('warranties', {
  label: 'Garantie / contrat', plural: 'Garanties & contrats', app: 'flotte', title: 'kind',
  fields: [['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles', req: 1 }], ['kind', 'Type', 'sel', { options: sel(['garantie', 'Garantie constructeur'], ['entretien', 'Contrat d\'entretien'], ['location', 'Location']) }],
    ['provider', 'Prestataire', 'text'], ['date_start', 'Début', 'date'], ['date_end', 'Fin', 'date'], ['notes', 'Notes', 'longtext']],
  list: ['vehicle_id', 'kind', 'provider', 'date_start', 'date_end'], defaultSort: 'date_end ASC',
});
model('transport_orders', {
  label: 'Ordre de transport', plural: 'Ordres de transport', app: 'flotte', refPrefix: 'ODT', title: 'ref', status: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['client_id', 'Donneur d\'ordre', 'ref', { ref: 'clients', req: 1 }], ['contract_id', 'Contrat', 'ref', { ref: 'contracts' }],
    ['consignee', 'Destinataire', 'text', { req: 1 }], ['address', 'Adresse', 'text', { req: 1 }], ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num'],
    ['date', 'Date de livraison', 'date', { req: 1 }], ['window_start', 'Créneau début', 'text', { def: '08:00' }], ['window_end', 'Créneau fin', 'text', { def: '18:00' }],
    ['weight_kg', 'Poids (kg)', 'num', { def: 500 }], ['refrigerated', 'Frigorifique', 'bool'], ['priority', 'Priorité', 'sel', { options: sel(['normale', 'Normale'], ['urgente', 'Urgente']), def: 'normale' }],
    ['site_id', 'Dépôt', 'ref', { ref: 'sites' }], ['status', 'Statut', 'sel', { options: sel(['a_planifier', 'À planifier'], ['planifie', 'Planifié'], ['livre', 'Livré'], ['echec', 'Échec'], ['annule', 'Annulé']), def: 'a_planifier' }],
    ['tour_id', 'Tournée', 'ref', { ref: 'tours', ro: 1 }]],
  list: ['ref', 'client_id', 'consignee', 'date', 'window_start', 'window_end', 'weight_kg', 'priority', 'status', 'tour_id'],
  search: ['ref', 'consignee', 'address'],
  filters: { a_planifier: { label: 'À planifier', where: "status='a_planifier'" }, aujourdhui: { label: 'Aujourd\'hui', where: "date=to_char(CURRENT_DATE, 'YYYY-MM-DD')" } },
  defaultSort: 'date DESC',
});
model('tours', {
  label: 'Tournée', plural: 'Tournées', app: 'flotte', refPrefix: 'TR', title: 'ref', status: 'status', kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['date', 'Date', 'date', { req: 1 }], ['driver_id', 'Conducteur', 'ref', { ref: 'drivers', req: 1 }],
    ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles', req: 1 }], ['site_id', 'Dépôt', 'ref', { ref: 'sites' }], ['zone_id', 'Zone', 'ref', { ref: 'geofences' }],
    ['client_id', 'Client', 'ref', { ref: 'clients' }], ['contract_id', 'Contrat', 'ref', { ref: 'contracts' }],
    ['status', 'Statut', 'sel', { options: sel(['planifiee', 'Planifiée'], ['en_cours', 'En cours'], ['terminee', 'Terminée'], ['annulee', 'Annulée']), def: 'planifiee' }],
    ['start_time', 'Heure de départ', 'text', { def: '07:00' }], ['km_planned', 'Km prévus', 'num', { ro: 1 }], ['duration_min', 'Durée prévue (min)', 'int', { ro: 1 }],
    ['driving_min', 'Conduite estimée (min)', 'int', { ro: 1 }], ['eta_end', 'Retour prévu', 'text', { ro: 1 }], ['load_kg', 'Charge (kg)', 'num', { ro: 1 }],
    ['km_actual', 'Km réalisés', 'num'], ['warnings', 'Contraintes non respectées', 'longtext', { ro: 1 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['invoice_id', 'Facture', 'ref', { ref: 'customer_invoices', ro: 1 }],
    ['revenue', 'Produit facturé (€)', 'money', { ro: 1 }]],
  list: ['ref', 'date', 'driver_id', 'vehicle_id', 'client_id', 'status', 'km_planned', 'duration_min', 'invoice_id'],
  search: ['ref'],
  filters: { aujourdhui: { label: 'Aujourd\'hui', where: "date=to_char(CURRENT_DATE, 'YYYY-MM-DD')" }, en_cours: { label: 'En cours', where: "status='en_cours'" },
    a_facturer: { label: 'Terminées non facturées', where: "status='terminee' AND invoice_id IS NULL" } },
  children: [{ model: 'tour_stops', fk: 'tour_id', label: 'Points de livraison', inline: 1, sort: 'seq' }],
  tabs: ['tourmap'], defaultSort: 'date DESC',
});
model('tour_stops', {
  label: 'Point de livraison', plural: 'Points de livraison', app: 'flotte', title: 'name', parent: 'tours',
  fields: [['tour_id', 'Tournée', 'ref', { ref: 'tours', req: 1 }], ['seq', 'Ordre', 'int'], ['transport_order_id', 'Ordre de transport', 'ref', { ref: 'transport_orders' }],
    ['name', 'Destinataire', 'text', { req: 1 }], ['address', 'Adresse', 'text'], ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num'],
    ['weight_kg', 'Poids (kg)', 'num', { def: 0 }], ['window_start', 'Créneau début', 'text'], ['window_end', 'Créneau fin', 'text'],
    ['eta', 'Arrivée prévue', 'text', { ro: 1 }], ['status', 'Statut', 'sel', { options: sel(['a_livrer', 'À livrer'], ['livre', 'Livré'], ['echec', 'Échec']), def: 'a_livrer' }],
    ['delivered_at', 'Heure', 'datetime', { ro: 1 }], ['receiver', 'Réceptionnaire', 'text'], ['signature', 'Signature', 'sig', { ro: 1, nolist: 1 }],
    ['proof_code', 'Code de livraison', 'text', { ro: 1 }], ['fail_reason', 'Motif d\'échec', 'text']],
  list: ['seq', 'name', 'address', 'weight_kg', 'window_start', 'window_end', 'eta', 'status', 'delivered_at', 'receiver'],
});
model('incidents', {
  label: 'Incident', plural: 'Incidents & accidents', app: 'flotte', refPrefix: 'INC', title: 'ref',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['date', 'Date', 'date', { req: 1 }], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles' }],
    ['driver_id', 'Conducteur', 'ref', { ref: 'drivers' }], ['type', 'Type', 'sel', { req: 1, options: sel(['accident', 'Accident'], ['panne', 'Panne'], ['vol', 'Vol / effraction'], ['litige', 'Litige marchandise'], ['risque', 'Situation à risque']) }],
    ['severity', 'Gravité', 'sel', { options: sel(['faible', 'Faible'], ['moyenne', 'Moyenne'], ['grave', 'Grave']), def: 'moyenne' }],
    ['location', 'Lieu', 'text'], ['description', 'Description', 'longtext'], ['cost', 'Coût (€)', 'money', { def: 0 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['status', 'Statut', 'sel', { options: sel(['ouvert', 'Ouvert'], ['clos', 'Clos']), def: 'ouvert' }]],
  list: ['ref', 'date', 'vehicle_id', 'driver_id', 'type', 'severity', 'cost', 'status'], defaultSort: 'date DESC',
});
model('telematics_events', {
  label: 'Événement télématique', plural: 'Événements télématiques', app: 'flotte', title: 'type',
  fields: [['ts', 'Date / heure', 'datetime'], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles' }], ['driver_id', 'Conducteur', 'ref', { ref: 'drivers' }], ['equipment_id', 'Engin', 'ref', { ref: 'equipment' }],
    ['type', 'Type', 'sel', { options: sel(['survitesse', 'Survitesse'], ['freinage', 'Freinage brusque'], ['ralenti', 'Ralenti prolongé'], ['sortie_zone', 'Sortie de zone'], ['zone_interdite', 'Entrée zone interdite'], ['sortie_site', 'Engin hors de son site'], ['hors_horaires', 'Engin utilisé hors horaires'], ['survitesse_engin', 'Engin en survitesse']) }],
    ['speed', 'Vitesse (km/h)', 'num'], ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num'], ['details', 'Détails', 'text'], ['treated', 'Traité', 'bool']],
  list: ['ts', 'vehicle_id', 'equipment_id', 'driver_id', 'type', 'speed', 'details', 'treated'],
  filters: { non_traites: { label: 'Non traités', where: 'COALESCE(treated,0)=0' }, engins: { label: 'Engins', where: 'equipment_id IS NOT NULL' } }, defaultSort: 'ts DESC',
});
model('driving_logs', {
  label: 'Relevé quotidien', plural: 'Relevés quotidiens', app: 'flotte', title: 'date',
  fields: [['driver_id', 'Conducteur', 'ref', { ref: 'drivers', req: 1 }], ['date', 'Date', 'date', { req: 1 }],
    ['driving_min', 'Conduite (min)', 'int', { req: 1 }], ['amplitude_min', 'Amplitude (min)', 'int'], ['break_min', 'Pause (min)', 'int', { def: 45 }],
    ['max_continuous_min', 'Conduite continue max (min)', 'int', { def: 270 }], ['rest_min', 'Repos journalier (min)', 'int', { def: 660 }],
    ['infractions', 'Infractions', 'text', { ro: 1 }]],
  list: ['date', 'driver_id', 'driving_min', 'amplitude_min', 'break_min', 'rest_min', 'infractions'], defaultSort: 'date DESC',
  filters: { infractions: { label: 'Avec infraction', where: "infractions IS NOT NULL AND infractions<>''" } },
});
model('driver_messages', {
  label: 'Message', plural: 'Messagerie conducteurs', app: 'flotte', title: 'body',
  fields: [['driver_id', 'Conducteur', 'ref', { ref: 'drivers', req: 1 }], ['direction', 'Sens', 'sel', { options: sel(['to_driver', 'Vers le conducteur'], ['from_driver', 'Du conducteur']), def: 'to_driver' }],
    ['body', 'Message', 'longtext', { req: 1 }], ['ts', 'Date', 'datetime', { ro: 1 }], ['read', 'Lu', 'bool'], ['author', 'Auteur', 'text', { ro: 1 }]],
  list: ['ts', 'driver_id', 'direction', 'body', 'read'], defaultSort: 'ts DESC',
});
model('scheduled_reports', {
  label: 'Rapport programmé', plural: 'Rapports programmés', app: 'flotte',
  fields: [['name', 'Nom', 'text', { req: 1 }], ['report', 'Rapport', 'sel', { req: 1, options: sel(['fleet_summary', 'Synthèse flotte'], ['vehicle_costs', 'Coûts par véhicule'], ['fuel', 'Carburant et anomalies'], ['maintenance', 'Maintenance et échéances'], ['driver_ranking', 'Classement conducteurs'], ['compliance', 'Alertes et conformité'], ['budget', 'Suivi budgétaire'], ['tours', 'Tournées réalisées']) }],
    ['frequency', 'Périodicité', 'sel', { options: sel(['daily', 'Quotidienne'], ['weekly', 'Hebdomadaire'], ['monthly', 'Mensuelle']), def: 'daily' }],
    ['format', 'Format', 'sel', { options: sel(['pdf', 'PDF'], ['xlsx', 'Excel'], ['csv', 'CSV']), def: 'pdf' }],
    ['recipients', 'Destinataires', 'text'], ['active', 'Actif', 'bool', { def: 1 }], ['next_run', 'Prochaine exécution', 'datetime', { ro: 1 }], ['last_run', 'Dernière exécution', 'datetime', { ro: 1 }]],
  list: ['name', 'report', 'frequency', 'format', 'recipients', 'next_run', 'last_run', 'active'],
});

// ───────────────────────────── Achats & stock (§6) ─────────────────────────────
model('warehouses', {
  label: 'Magasin', plural: 'Magasins / dépôts de stock', app: 'achats', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Nom', 'text', { req: 1 }], ['site_id', 'Site', 'ref', { ref: 'sites' }], ['is_workshop', 'Magasin de l\'atelier', 'bool']],
  list: ['code', 'name', 'site_id', 'is_workshop'],
});
model('items', {
  label: 'Article', plural: 'Articles & pièces', app: 'achats', title: 'name', importKey: 'ref',
  fields: [['ref', 'Référence', 'text', { req: 1, unique: 1 }], ['name', 'Désignation', 'text', { req: 1 }],
    ['category', 'Catégorie', 'sel', { options: sel('Pièces', 'Pneumatiques', 'Lubrifiants', 'Consommables', 'Équipements'), def: 'Pièces' }],
    ['unit', 'Unité', 'text', { def: 'u' }], ['supplier_id', 'Fournisseur habituel', 'ref', { ref: 'suppliers' }], ['price', 'Prix d\'achat (€ HT)', 'money', { req: 1 }],
    ['min_stock', 'Stock minimum', 'num', { def: 0 }], ['reorder_qty', 'Quantité de réapprovisionnement', 'num', { def: 0 }],
    ['avg_cost', 'Coût moyen (CMUP)', 'money', { ro: 1 }], ['qty_total', 'Stock total', 'num', { ro: 1, virtual: 1 }]],
  list: ['ref', 'name', 'category', 'supplier_id', 'price', 'min_stock', 'avg_cost', 'qty_total'], search: ['ref', 'name'],
  filters: { sous_seuil: { label: 'Sous le seuil', where: '(SELECT COALESCE(SUM(qty),0) FROM stock_levels s WHERE s.item_id=items.id) < min_stock' } },
});
model('stock_levels', {
  label: 'Stock par dépôt', plural: 'Stock par dépôt', app: 'achats', title: 'item_id', readonly: 1,
  fields: [['item_id', 'Article', 'ref', { ref: 'items' }], ['warehouse_id', 'Magasin', 'ref', { ref: 'warehouses' }], ['qty', 'Quantité', 'num'], ['value', 'Valeur', 'money'], ['unit_cost', 'Coût moyen', 'money']],
  list: ['item_id', 'warehouse_id', 'qty', 'unit_cost', 'value'],
});
model('stock_moves', {
  label: 'Mouvement de stock', plural: 'Mouvements de stock', app: 'achats', title: 'ref', readonly: 1,
  fields: [['ts', 'Date', 'datetime'], ['ref', 'Document', 'text'], ['item_id', 'Article', 'ref', { ref: 'items' }], ['warehouse_id', 'Magasin', 'ref', { ref: 'warehouses' }],
    ['type', 'Type', 'sel', { options: sel(['entree', 'Entrée'], ['sortie', 'Sortie'], ['transfert', 'Transfert'], ['ajustement', 'Ajustement'], ['initial', 'Stock initial']) }],
    ['qty', 'Quantité', 'num'], ['unit_cost', 'Coût unitaire', 'money'], ['value', 'Valeur', 'money'], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['origin_model', 'Origine', 'text'], ['origin_id', 'N° origine', 'int']],
  list: ['ts', 'ref', 'item_id', 'warehouse_id', 'type', 'qty', 'unit_cost', 'value'], defaultSort: 'id DESC',
});
model('purchase_requests', {
  label: 'Demande d\'achat', plural: 'Demandes d\'achat', app: 'achats', refPrefix: 'DA', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['requester', 'Demandeur', 'text', { req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers', req: 1 }],
    ['warehouse_id', 'Magasin de livraison', 'ref', { ref: 'warehouses' }], ['urgent', 'Urgente', 'bool'], ['work_order_id', 'Intervention', 'ref', { ref: 'work_orders', ro: 1 }],
    ['date', 'Date', 'date'], ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['soumise', 'Soumise'], ['validee', 'Validée'], ['commandee', 'Commandée'], ['refusee', 'Refusée']), def: 'brouillon' }],
    ['total', 'Montant estimé (€ HT)', 'money', { ro: 1 }], ['notes', 'Motif', 'longtext']],
  list: ['ref', 'date', 'requester', 'cost_center_id', 'urgent', 'status', 'total'],
  filters: { a_valider: { label: 'À valider', where: "status='soumise'" } }, defaultSort: 'id DESC',
  children: [{ model: 'purchase_request_lines', fk: 'request_id', label: 'Lignes', inline: 1 }, { model: 'purchase_orders', fk: 'request_id', label: 'Commandes' }],
});
model('purchase_request_lines', {
  label: 'Ligne de DA', plural: 'Lignes', app: 'achats', title: 'item_id', parent: 'purchase_requests',
  fields: [['request_id', 'DA', 'ref', { ref: 'purchase_requests', req: 1 }], ['item_id', 'Article', 'ref', { ref: 'items', req: 1 }], ['qty', 'Quantité', 'num', { req: 1 }],
    ['price', 'Prix estimé', 'money'], ['supplier_id', 'Fournisseur', 'ref', { ref: 'suppliers' }]],
  list: ['item_id', 'qty', 'price', 'supplier_id'],
});
model('purchase_orders', {
  label: 'Commande fournisseur', plural: 'Commandes fournisseurs', app: 'achats', refPrefix: 'BC', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['supplier_id', 'Fournisseur', 'ref', { ref: 'suppliers', req: 1 }], ['date', 'Date', 'date'],
    ['warehouse_id', 'Magasin de livraison', 'ref', { ref: 'warehouses', req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['request_id', 'Demande d\'achat', 'ref', { ref: 'purchase_requests', ro: 1 }], ['framework_id', 'Contrat-cadre', 'ref', { ref: 'framework_contracts' }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['a_valider', 'À valider'], ['validee', 'Validée'], ['envoyee', 'Envoyée'], ['partielle', 'Partiellement reçue'], ['recue', 'Reçue'], ['annulee', 'Annulée']), def: 'brouillon' }],
    ['total_ht', 'Total HT', 'money', { ro: 1 }], ['expected_date', 'Livraison prévue', 'date'], ['validated_by', 'Validée par', 'text', { ro: 1 }], ['message', 'Message', 'text', { ro: 1 }]],
  list: ['ref', 'date', 'supplier_id', 'warehouse_id', 'status', 'total_ht'], defaultSort: 'id DESC',
  filters: { a_valider: { label: 'À valider', where: "status='a_valider'" }, en_cours: { label: 'En cours', where: "status IN ('validee','envoyee','partielle')" } },
  children: [{ model: 'purchase_order_lines', fk: 'order_id', label: 'Lignes', inline: 1 }, { model: 'receptions', fk: 'order_id', label: 'Réceptions' }, { model: 'supplier_invoices', fk: 'order_id', label: 'Factures' }],
});
model('purchase_order_lines', {
  label: 'Ligne de commande', plural: 'Lignes', app: 'achats', title: 'item_id', parent: 'purchase_orders',
  fields: [['order_id', 'Commande', 'ref', { ref: 'purchase_orders', req: 1 }], ['item_id', 'Article', 'ref', { ref: 'items', req: 1 }], ['qty', 'Quantité', 'num', { req: 1 }],
    ['price', 'Prix unitaire HT', 'money'], ['amount', 'Montant HT', 'money', { ro: 1 }], ['qty_received', 'Reçu', 'num', { ro: 1, def: 0 }]],
  list: ['item_id', 'qty', 'price', 'amount', 'qty_received'],
});
model('receptions', {
  label: 'Réception', plural: 'Réceptions', app: 'achats', refPrefix: 'BR', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['order_id', 'Commande', 'ref', { ref: 'purchase_orders', req: 1 }], ['date', 'Date', 'date'],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['validee', 'Validée']), def: 'brouillon' }]],
  list: ['ref', 'order_id', 'date', 'status'], defaultSort: 'id DESC',
  children: [{ model: 'reception_lines', fk: 'reception_id', label: 'Lignes', inline: 1 }],
});
model('reception_lines', {
  label: 'Ligne de réception', plural: 'Lignes', app: 'achats', title: 'item_id', parent: 'receptions',
  fields: [['reception_id', 'Réception', 'ref', { ref: 'receptions', req: 1 }], ['order_line_id', 'Ligne de commande', 'ref', { ref: 'purchase_order_lines' }],
    ['item_id', 'Article', 'ref', { ref: 'items', req: 1 }], ['qty_ordered', 'Restant à recevoir', 'num', { ro: 1 }], ['qty', 'Quantité reçue', 'num', { req: 1 }],
    ['state', 'État', 'sel', { options: sel(['conforme', 'Conforme'], ['non_conforme', 'Non conforme']), def: 'conforme' }]],
  list: ['item_id', 'qty_ordered', 'qty', 'state'],
});
model('stock_outputs', {
  label: 'Sortie de stock', plural: 'Sorties de stock', app: 'achats', refPrefix: 'BS', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['type', 'Type', 'sel', { options: sel(['consommation', 'Consommation atelier'], ['transfert', 'Transfert'], ['perte', 'Perte / casse']), def: 'consommation' }],
    ['date', 'Date', 'date'], ['warehouse_id', 'Dépôt source', 'ref', { ref: 'warehouses', req: 1 }], ['dest_warehouse_id', 'Dépôt destination', 'ref', { ref: 'warehouses' }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles' }], ['work_order_id', 'Intervention', 'ref', { ref: 'work_orders', ro: 1 }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['validee', 'Validée']), def: 'brouillon' }], ['total', 'Valeur', 'money', { ro: 1 }]],
  list: ['ref', 'date', 'type', 'warehouse_id', 'dest_warehouse_id', 'cost_center_id', 'status', 'total'], defaultSort: 'id DESC',
  children: [{ model: 'stock_output_lines', fk: 'output_id', label: 'Lignes', inline: 1 }],
});
model('stock_output_lines', {
  label: 'Ligne de sortie', plural: 'Lignes', app: 'achats', title: 'item_id', parent: 'stock_outputs',
  fields: [['output_id', 'Sortie', 'ref', { ref: 'stock_outputs', req: 1 }], ['item_id', 'Article', 'ref', { ref: 'items', req: 1 }], ['qty', 'Quantité', 'num', { req: 1 }],
    ['unit_cost', 'Coût unitaire', 'money', { ro: 1 }], ['value', 'Valeur', 'money', { ro: 1 }]],
  list: ['item_id', 'qty', 'unit_cost', 'value'],
});
model('inventories', {
  label: 'Inventaire', plural: 'Inventaires', app: 'achats', refPrefix: 'INV', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['warehouse_id', 'Magasin', 'ref', { ref: 'warehouses', req: 1 }], ['date', 'Date', 'date'],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['en_cours', 'En cours de comptage'], ['validee', 'Validé']), def: 'brouillon' }], ['gap_value', 'Écart valorisé', 'money', { ro: 1 }]],
  list: ['ref', 'warehouse_id', 'date', 'status', 'gap_value'],
  children: [{ model: 'inventory_lines', fk: 'inventory_id', label: 'Comptages', inline: 1 }],
});
model('inventory_lines', {
  label: 'Ligne d\'inventaire', plural: 'Comptages', app: 'achats', title: 'item_id', parent: 'inventories',
  fields: [['inventory_id', 'Inventaire', 'ref', { ref: 'inventories', req: 1 }], ['item_id', 'Article', 'ref', { ref: 'items', req: 1 }],
    ['qty_theoretical', 'Stock théorique', 'num', { ro: 1 }], ['qty_counted', 'Compté', 'num'], ['gap', 'Écart', 'num', { ro: 1 }], ['gap_value', 'Écart valorisé', 'money', { ro: 1 }]],
  list: ['item_id', 'qty_theoretical', 'qty_counted', 'gap', 'gap_value'],
});
model('framework_contracts', {
  label: 'Contrat-cadre', plural: 'Contrats-cadres', app: 'achats', refPrefix: 'CC', title: 'ref',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['supplier_id', 'Fournisseur', 'ref', { ref: 'suppliers', req: 1 }], ['name', 'Objet', 'text', { req: 1 }],
    ['ceiling', 'Plafond (€ HT)', 'money'], ['discount', 'Remise (%)', 'num'], ['date_start', 'Début', 'date'], ['date_end', 'Échéance', 'date'],
    ['consumed', 'Consommé', 'money', { ro: 1, virtual: 1 }]],
  list: ['ref', 'supplier_id', 'name', 'ceiling', 'consumed', 'date_end'],
});

// ───────────────────────────── Comptabilité & finance (§7) ─────────────────────────────
model('accounts', {
  label: 'Compte', plural: 'Plan comptable', app: 'compta', title: 'code', importKey: 'code',
  fields: [['code', 'Numéro', 'text', { req: 1, unique: 1 }], ['name', 'Intitulé', 'text', { req: 1 }], ['class', 'Classe', 'int', { ro: 1 }]],
  list: ['code', 'name', 'class'], search: ['code', 'name'], defaultSort: 'code ASC',
});
model('journal_entries', {
  label: 'Écriture', plural: 'Écritures comptables', app: 'compta', title: 'ref', readonly: 1,
  fields: [['journal', 'Journal', 'sel', { options: sel(['VT', 'VT — Ventes'], ['AC', 'AC — Achats'], ['BQ', 'BQ — Banque'], ['PA', 'PA — Paie'], ['OD', 'OD — Opérations diverses'], ['IM', 'IM — Immobilisations']) }],
    ['ref', 'Pièce', 'text'], ['date', 'Date', 'date'], ['label', 'Libellé', 'text'], ['total', 'Montant', 'money'],
    ['origin_model', 'Origine', 'text'], ['origin_id', 'N° origine', 'int']],
  list: ['journal', 'ref', 'date', 'label', 'total', 'origin_model'], defaultSort: 'id DESC',
  children: [{ model: 'journal_lines', fk: 'entry_id', label: 'Lignes', inline: 1 }],
});
model('journal_lines', {
  label: 'Ligne d\'écriture', plural: 'Lignes d\'écriture', app: 'compta', title: 'account', readonly: 1, parent: 'journal_entries',
  fields: [['entry_id', 'Écriture', 'ref', { ref: 'journal_entries' }], ['journal', 'Journal', 'text'], ['date', 'Date', 'date'], ['account', 'Compte', 'text'], ['label', 'Libellé', 'text'],
    ['debit', 'Débit', 'money'], ['credit', 'Crédit', 'money'], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['partner', 'Tiers', 'text']],
  list: ['date', 'journal', 'account', 'label', 'debit', 'credit', 'cost_center_id', 'partner'],
});
model('analytic_lines', {
  label: 'Écriture analytique', plural: 'Écritures analytiques', app: 'cdg', title: 'label', readonly: 1,
  fields: [['date', 'Date', 'date'], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['category', 'Catégorie', 'sel', { options: sel(['carburant', 'Carburant'], ['maintenance', 'Maintenance'], ['maintenance_engins', 'Maintenance engins'], ['achats', 'Achats'], ['stock', 'Stock'], ['salaires', 'Salaires'], ['notes_frais', 'Notes de frais'], ['amortissements', 'Amortissements'], ['incidents', 'Incidents'], ['formation', 'Formation'], ['assurance', 'Assurance'], ['peages', 'Péages'], ['frais_siege', 'Frais de siège'], ['ventes', 'Ventes']) }],
    ['kind', 'Nature', 'sel', { options: sel(['charge', 'Charge'], ['produit', 'Produit']) }], ['amount', 'Montant', 'money'], ['module', 'Module source', 'sel', { options: sel(['carburant', 'Carburant'], ['maintenance', 'Maintenance'], ['engins', 'Engins'], ['achats', 'Achats'], ['stock', 'Stock'], ['paie', 'Paie'], ['notes_frais', 'Notes de frais'], ['immobilisations', 'Immobilisations'], ['incidents', 'Incidents'], ['ventes', 'Ventes'], ['rh', 'RH'], ['repartition', 'Répartition']) }],
    ['label', 'Libellé', 'text'], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles' }], ['driver_id', 'Conducteur', 'ref', { ref: 'drivers' }], ['tour_id', 'Tournée', 'ref', { ref: 'tours' }],
    ['equipment_id', 'Engin', 'ref', { ref: 'equipment' }], ['origin_model', 'Document d\'origine', 'text'], ['origin_id', 'N° origine', 'int']],
  list: ['date', 'cost_center_id', 'category', 'kind', 'amount', 'module', 'label', 'vehicle_id'], defaultSort: 'date DESC',
});
model('customer_invoices', {
  label: 'Facture client', plural: 'Factures clients', app: 'compta', refPrefix: 'FA', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Numéro', 'text', { ro: 1 }], ['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }], ['contract_id', 'Contrat', 'ref', { ref: 'contracts' }],
    ['date', 'Date', 'date'], ['due_date', 'Échéance', 'date'], ['period_start', 'Période du', 'date'], ['period_end', 'au', 'date'],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['emise', 'Émise'], ['partielle', 'Partiellement réglée'], ['payee', 'Payée'], ['annulee', 'Annulée']), def: 'brouillon' }],
    ['total_ht', 'Total HT', 'money', { ro: 1 }], ['tva', 'TVA', 'money', { ro: 1 }], ['total_ttc', 'Total TTC', 'money', { ro: 1 }], ['paid', 'Réglé', 'money', { ro: 1, def: 0 }],
    ['remaining', 'Reste dû', 'money', { ro: 1, virtual: 1 }], ['reminder_level', 'Niveau de relance', 'int', { ro: 1, def: 0 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['sales_order_id', 'Commande client', 'ref', { ref: 'sales_orders', ro: 1 }], ['logistics_period', 'Période logistique facturée', 'text', { ro: 1 }]],
  list: ['ref', 'date', 'client_id', 'contract_id', 'status', 'total_ht', 'total_ttc', 'paid', 'due_date'], defaultSort: 'id DESC',
  filters: { echues: { label: 'Échues', where: "status IN ('emise','partielle') AND due_date < to_char(CURRENT_DATE, 'YYYY-MM-DD')" }, brouillons: { label: 'Brouillons', where: "status='brouillon'" } },
  children: [{ model: 'customer_invoice_lines', fk: 'invoice_id', label: 'Lignes', inline: 1 }, { model: 'payments', fk: 'invoice_id', where: "kind='client'", label: 'Règlements' }],
});
model('customer_invoice_lines', {
  label: 'Ligne de facture', plural: 'Lignes', app: 'compta', title: 'label', parent: 'customer_invoices',
  fields: [['invoice_id', 'Facture', 'ref', { ref: 'customer_invoices', req: 1 }], ['label', 'Désignation', 'text', { req: 1 }], ['qty', 'Quantité', 'num', { def: 1 }],
    ['unit_price', 'Prix unitaire HT', 'money'], ['amount', 'Montant HT', 'money', { ro: 1 }], ['tour_id', 'Tournée', 'ref', { ref: 'tours' }],
    ['disbursement', 'Débours (hors TVA)', 'bool']],
  list: ['label', 'qty', 'unit_price', 'amount', 'disbursement', 'tour_id'],
});
model('supplier_invoices', {
  label: 'Facture fournisseur', plural: 'Factures fournisseurs', app: 'compta', refPrefix: 'FF', title: 'ref', status: 'status', lockStatus: 1,
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['supplier_id', 'Fournisseur', 'ref', { ref: 'suppliers', req: 1 }], ['number', 'N° facture fournisseur', 'text'],
    ['order_id', 'Commande', 'ref', { ref: 'purchase_orders' }], ['date', 'Date', 'date'], ['due_date', 'Échéance', 'date', { ro: 1 }],
    ['total_ht', 'Total HT', 'money', { req: 1 }], ['tva', 'TVA', 'money', { ro: 1 }], ['total_ttc', 'Total TTC', 'money', { ro: 1 }],
    ['account', 'Compte de charge', 'text', { def: '6063' }], ['is_asset', 'Achat d\'immobilisation', 'bool'], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['a_valider', 'À valider'], ['bloquee', 'Bloquée (écart)'], ['validee', 'Validée'], ['payee', 'Payée']), def: 'brouillon' }],
    ['three_way', 'Contrôle à 3 voies', 'sel', { ro: 1, options: sel(['na', 'Sans commande'], ['conforme', 'Conforme'], ['ecart', 'Écart détecté']) }],
    ['three_way_detail', 'Détail du contrôle', 'longtext', { ro: 1 }], ['paid', 'Payé', 'money', { ro: 1, def: 0 }], ['validated_by', 'Validée par', 'text', { ro: 1 }]],
  list: ['ref', 'date', 'supplier_id', 'number', 'order_id', 'status', 'three_way', 'total_ht', 'total_ttc', 'due_date'], defaultSort: 'id DESC',
  filters: { bloquees: { label: 'Bloquées', where: "status='bloquee'" }, a_payer: { label: 'À payer', where: "status='validee'" } },
});
model('payments', {
  label: 'Règlement', plural: 'Règlements', app: 'compta', title: 'ref', readonly: 1, refPrefix: 'RG',
  fields: [['ref', 'Référence', 'text'], ['kind', 'Type', 'sel', { options: sel(['client', 'Encaissement client'], ['supplier', 'Paiement fournisseur']) }],
    ['invoice_id', 'Facture', 'int'], ['partner', 'Tiers', 'text'], ['date', 'Date', 'date'], ['amount', 'Montant', 'money'],
    ['method', 'Mode', 'sel', { options: sel(['virement', 'Virement'], ['cheque', 'Chèque'], ['prelevement', 'Prélèvement'], ['especes', 'Espèces']) }], ['reconciled', 'Rapproché', 'bool']],
  list: ['ref', 'date', 'kind', 'partner', 'amount', 'method', 'reconciled'], defaultSort: 'id DESC',
});
model('bank_lines', {
  label: 'Ligne de relevé', plural: 'Relevé bancaire', app: 'compta', title: 'label',
  fields: [['date', 'Date', 'date', { req: 1 }], ['label', 'Libellé', 'text', { req: 1 }], ['amount', 'Montant', 'money', { req: 1 }],
    ['matched', 'Rapprochée', 'bool', { ro: 1 }], ['payment_id', 'Règlement', 'ref', { ref: 'payments', ro: 1 }], ['note', 'Rapprochement', 'text', { ro: 1 }]],
  list: ['date', 'label', 'amount', 'matched', 'note'], filters: { a_rapprocher: { label: 'À rapprocher', where: 'COALESCE(matched,0)=0' } }, defaultSort: 'date DESC',
});
model('vat_returns', {
  label: 'Déclaration de TVA', plural: 'Déclarations de TVA', app: 'compta', title: 'period', readonly: 1,
  fields: [['period', 'Période', 'text'], ['collected', 'TVA collectée', 'money'], ['deductible', 'TVA déductible', 'money'], ['due', 'TVA à décaisser', 'money'], ['posted_at', 'Comptabilisée le', 'datetime']],
  list: ['period', 'collected', 'deductible', 'due', 'posted_at'],
});

// ───────────────────────────── Immobilisations (§8) & Engins (§9) ─────────────────────────────
model('assets', {
  label: 'Immobilisation', plural: 'Registre des immobilisations', app: 'immo', refPrefix: 'IMM', title: 'name', status: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['name', 'Désignation', 'text', { req: 1 }],
    ['category', 'Catégorie', 'sel', { options: sel(['vehicules', 'Véhicules'], ['engins', 'Engins de manutention'], ['materiel', 'Matériel & outillage'], ['informatique', 'Informatique'], ['batiments', 'Bâtiments']), def: 'materiel' }],
    ['value', 'Valeur brute (€)', 'money', { req: 1 }], ['acquisition_date', 'Date d\'acquisition', 'date', { req: 1 }], ['years', 'Durée (ans)', 'int', { req: 1, def: 5 }],
    ['method', 'Méthode', 'sel', { options: sel(['lineaire', 'Linéaire'], ['degressif', 'Dégressif']), def: 'lineaire' }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['vehicle_id', 'Véhicule', 'ref', { ref: 'vehicles', ro: 1 }], ['equipment_id', 'Engin', 'ref', { ref: 'equipment' }],
    ['status', 'Statut', 'sel', { options: sel(['actif', 'En service'], ['cede', 'Cédée / rebut']), def: 'actif' }],
    ['accumulated', 'Amortissements cumulés', 'money', { ro: 1, virtual: 1 }], ['nbv', 'VNC', 'money', { ro: 1, virtual: 1 }],
    ['disposal_date', 'Date de cession', 'date', { ro: 1 }], ['disposal_price', 'Prix de cession', 'money', { ro: 1 }], ['disposal_result', 'Plus / moins-value', 'money', { ro: 1 }]],
  list: ['ref', 'name', 'category', 'acquisition_date', 'value', 'accumulated', 'nbv', 'method', 'status'], search: ['ref', 'name'],
  tabs: ['depreciation'],
});
model('equipment', {
  label: 'Engin', plural: 'Parc d\'engins', app: 'engins', importKey: 'ref', title: 'name',
  fields: [['ref', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Désignation', 'text', { req: 1 }],
    ['kind', 'Type', 'sel', { options: sel(['chariot', 'Chariot élévateur'], ['nacelle', 'Nacelle'], ['transpalette', 'Transpalette électrique'], ['gerbeur', 'Gerbeur']), def: 'chariot' }],
    ['site_id', 'Site', 'ref', { ref: 'sites', req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['serial', 'N° de série', 'text'],
    ['control_months', 'Périodicité contrôle (mois)', 'int', { def: 6 }], ['last_control', 'Dernier contrôle', 'date'], ['next_control', 'Prochaine échéance', 'date', { ro: 1 }],
    ['control_state', 'État du contrôle', 'sel', { ro: 1, options: sel(['ok', 'À jour'], ['sous_30', 'Sous 30 jours'], ['depasse', 'Dépassé']) }],
    ['last_intervention', 'Dernière intervention', 'date', { ro: 1 }], ['status', 'Statut', 'sel', { options: sel(['service', 'En service'], ['panne', 'En panne'], ['reforme', 'Réformé']), def: 'service' }],
    ['acquisition_value', 'Valeur d\'acquisition', 'money'],
    ['gps_box', 'N° balise GPS', 'text'], ['geofence_m', 'Rayon autorisé autour du site (m)', 'int', { def: 400 }],
    ['lat', 'Latitude', 'num', { ro: 1 }], ['lng', 'Longitude', 'num', { ro: 1 }], ['speed', 'Vitesse (km/h)', 'num', { ro: 1 }], ['last_pos_at', 'Dernière position', 'datetime', { ro: 1 }],
    ['geo_state', 'État de géolocalisation', 'sel', { ro: 1, options: sel(['en_mouvement', 'En mouvement'], ['a_l_arret', 'À l\'arrêt'], ['hors_site', 'Hors site'], ['sans_signal', 'Sans signal']) }],
    ['distance_site_m', 'Distance au site (m)', 'int', { ro: 1 }], ['moving_min_today', 'Utilisation du jour (min)', 'int', { ro: 1 }]],
  list: ['ref', 'name', 'kind', 'site_id', 'geo_state', 'last_pos_at', 'next_control', 'control_state', 'status'],
  filters: { controles: { label: 'Contrôles sous 30 j / dépassés', where: "control_state IN ('sous_30','depasse')" }, hors_site: { label: 'Hors site', where: "geo_state='hors_site'" }, sans_signal: { label: 'Sans signal', where: "geo_state='sans_signal' OR (gps_box IS NOT NULL AND last_pos_at IS NULL)" } },
  children: [{ model: 'work_orders', fk: 'equipment_id', label: 'Interventions' }, { model: 'documents', fk: 'record_id', where: "model='equipment'", label: 'Documents', set: { model: 'equipment' } }, { model: 'telematics_events', fk: 'equipment_id', label: 'Alertes de géolocalisation' }],
  tabs: ['equipcosts'],
});

// ───────────────────────────── RH (§10) ─────────────────────────────
model('employees', {
  label: 'Salarié', plural: 'Dossiers du personnel', app: 'rh', title: 'full_name', importKey: 'matricule',
  fields: [['matricule', 'Matricule', 'text', { ro: 1 }], ['last_name', 'Nom', 'text', { req: 1 }], ['first_name', 'Prénom', 'text', { req: 1 }],
    ['full_name', 'Nom complet', 'text', { ro: 1 }], ['job', 'Poste', 'text', { req: 1 }], ['department', 'Service', 'text'],
    ['site_id', 'Site', 'ref', { ref: 'sites', req: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['manager_id', 'Responsable', 'ref', { ref: 'employees' }],
    ['contract_type', 'Contrat', 'sel', { options: sel('CDI', 'CDD', 'Intérim', 'Apprentissage'), def: 'CDI' }], ['hire_date', 'Date d\'entrée', 'date'], ['contract_end', 'Fin de contrat', 'date'],
    ['salary_base', 'Salaire de base mensuel (€)', 'money', { def: 2100 }], ['hours', 'Heures mensuelles', 'num', { def: 151.67 }],
    ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['birth_date', 'Date de naissance', 'date'],
    ['ssn', 'N° de sécurité sociale', 'enc'], ['iban', 'IBAN', 'enc'],
    ['cp_balance', 'Solde CP (j)', 'num', { def: 25 }], ['rtt_balance', 'Solde RTT (j)', 'num', { def: 5 }],
    ['active', 'Actif', 'bool', { def: 1 }], ['driver_id', 'Fiche conducteur', 'ref', { ref: 'drivers', ro: 1 }]],
  list: ['matricule', 'full_name', 'job', 'site_id', 'cost_center_id', 'contract_type', 'contract_end', 'iban', 'active'],
  search: ['full_name', 'matricule', 'job'],
  filters: { echeance: { label: 'Contrats à échéance', where: "contract_type IN ('CDD','Intérim') AND contract_end IS NOT NULL AND contract_end <= to_char(CURRENT_DATE + 30, 'YYYY-MM-DD') AND contract_end >= to_char(CURRENT_DATE, 'YYYY-MM-DD')" },
    actifs: { label: 'Actifs', where: 'active=1' } },
  children: [{ model: 'leaves', fk: 'employee_id', label: 'Absences' }, { model: 'documents', fk: 'record_id', where: "model='employees'", label: 'Habilitations', set: { model: 'employees' } },
    { model: 'payslips', fk: 'employee_id', label: 'Bulletins' }, { model: 'expenses', fk: 'employee_id', label: 'Notes de frais' }],
});
model('leaves', {
  label: 'Absence', plural: 'Congés & absences', app: 'rh', title: 'type', status: 'status', lockStatus: 1, own: 'employee_id',
  fields: [['employee_id', 'Salarié', 'ref', { ref: 'employees', req: 1 }], ['type', 'Type', 'sel', { req: 1, options: sel(['CP', 'Congés payés'], ['RTT', 'RTT'], ['maladie', 'Maladie'], ['sans_solde', 'Sans solde'], ['formation', 'Formation']), def: 'CP' }],
    ['date_start', 'Du', 'date', { req: 1 }], ['date_end', 'Au', 'date', { req: 1 }], ['days', 'Jours ouvrés', 'num', { ro: 1 }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['soumise', 'En attente'], ['validee', 'Validée'], ['refusee', 'Refusée']), def: 'brouillon' }],
    ['validated_by', 'Validée par', 'text', { ro: 1 }], ['comment', 'Commentaire', 'text']],
  list: ['employee_id', 'type', 'date_start', 'date_end', 'days', 'status'], defaultSort: 'date_start DESC',
  filters: { a_valider: { label: 'À valider', where: "status='soumise'" } },
});
model('trainings', {
  label: 'Session de formation', plural: 'Plan de formation', app: 'rh', status: 'status',
  fields: [['name', 'Intitulé', 'text', { req: 1 }], ['kind', 'Habilitation délivrée', 'sel', { options: sel(['fco', 'FCO'], ['fimo', 'FIMO'], ['caces', 'CACES'], ['adr', 'ADR'], ['autre', 'Autre']), def: 'fco' }],
    ['date', 'Date', 'date', { req: 1 }], ['provider', 'Organisme', 'text'], ['cost', 'Coût (€)', 'money', { def: 0 }], ['validity_years', 'Validité (ans)', 'int', { def: 5 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['status', 'Statut', 'sel', { options: sel(['planifiee', 'Planifiée'], ['realisee', 'Réalisée']), def: 'planifiee' }]],
  list: ['name', 'kind', 'date', 'provider', 'cost', 'status'],
  children: [{ model: 'training_participants', fk: 'training_id', label: 'Participants', inline: 1 }],
});
model('training_participants', {
  label: 'Participant', plural: 'Participants', app: 'rh', title: 'employee_id', parent: 'trainings',
  fields: [['training_id', 'Session', 'ref', { ref: 'trainings', req: 1 }], ['employee_id', 'Salarié', 'ref', { ref: 'employees', req: 1 }], ['passed', 'Réussi', 'bool', { def: 1 }]],
  list: ['employee_id', 'passed'],
});
model('recruitments', {
  label: 'Recrutement', plural: 'Recrutements', app: 'rh', title: 'title',
  fields: [['title', 'Poste', 'text', { req: 1 }], ['site_id', 'Site', 'ref', { ref: 'sites' }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['positions', 'Postes à pourvoir', 'int', { def: 1 }], ['hired', 'Embauchés', 'int', { ro: 1, def: 0 }], ['contract_type', 'Contrat', 'sel', { options: sel('CDI', 'CDD', 'Intérim'), def: 'CDI' }],
    ['salary', 'Salaire proposé', 'money'], ['status', 'Statut', 'sel', { options: sel(['ouvert', 'Ouvert'], ['pourvu', 'Pourvu'], ['clos', 'Clos']), def: 'ouvert' }]],
  list: ['title', 'site_id', 'positions', 'hired', 'status'],
  children: [{ model: 'candidates', fk: 'recruitment_id', label: 'Candidats' }],
});
model('candidates', {
  label: 'Candidat', plural: 'Candidats', app: 'rh', kanban: 'stage',
  fields: [['name', 'Nom', 'text', { req: 1 }], ['recruitment_id', 'Recrutement', 'ref', { ref: 'recruitments', req: 1 }], ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'],
    ['stage', 'Étape', 'sel', { options: sel(['nouveau', 'Nouveau'], ['entretien', 'Entretien'], ['proposition', 'Proposition'], ['embauche', 'Embauché'], ['refuse', 'Refusé']), def: 'nouveau' }],
    ['employee_id', 'Dossier créé', 'ref', { ref: 'employees', ro: 1 }]],
  list: ['name', 'recruitment_id', 'stage', 'email'],
});

// ───────────────────────────── Paie (§11) ─────────────────────────────
model('payroll_rubrics', {
  label: 'Rubrique de cotisation', plural: 'Rubriques de cotisations', app: 'paie', title: 'name', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1 }], ['name', 'Libellé', 'text', { req: 1 }], ['organism', 'Organisme', 'sel', { options: sel('URSSAF', 'Retraite', 'Prévoyance'), def: 'URSSAF' }],
    ['base', 'Assiette', 'sel', { options: sel(['brut', 'Brut total'], ['plafonne', 'Brut plafonné (PMSS)'], ['csg', '98,25 % du brut']), def: 'brut' }],
    ['rate_employee', 'Taux salarial (%)', 'num', { def: 0 }], ['rate_employer', 'Taux patronal (%)', 'num', { def: 0 }], ['deductible', 'Déductible du net imposable', 'bool', { def: 1 }], ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['code', 'name', 'organism', 'base', 'rate_employee', 'rate_employer', 'active'],
});
model('payroll_variables', {
  label: 'Élément variable', plural: 'Éléments variables', app: 'paie', title: 'kind',
  fields: [['employee_id', 'Salarié', 'ref', { ref: 'employees', req: 1 }], ['period', 'Période (AAAA-MM)', 'text', { req: 1 }],
    ['kind', 'Type', 'sel', { req: 1, options: sel(['prime', 'Prime'], ['heures_sup', 'Heures supplémentaires'], ['heures_nuit', 'Heures de nuit'], ['ik', 'Indemnité kilométrique'], ['panier', 'Panier repas'], ['acompte', 'Acompte'], ['frais', 'Remboursement de frais'], ['absence', 'Retenue absence']) }],
    ['qty', 'Quantité', 'num', { def: 1 }], ['amount', 'Montant (€)', 'money'], ['subject', 'Soumis à cotisations', 'bool', { ro: 1 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['expense_id', 'Note de frais', 'ref', { ref: 'expenses', ro: 1 }], ['label', 'Libellé', 'text']],
  list: ['period', 'employee_id', 'kind', 'qty', 'amount', 'subject', 'cost_center_id'], defaultSort: 'period DESC',
});
model('payslips', {
  label: 'Bulletin', plural: 'Bulletins de paie', app: 'paie', title: 'period', status: 'status', lockStatus: 1,
  fields: [['employee_id', 'Salarié', 'ref', { ref: 'employees' }], ['period', 'Période', 'text'], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['valide', 'Validé (à payer)'], ['paye', 'Payé']), def: 'brouillon' }],
    ['base', 'Salaire de base', 'money'], ['gross', 'Brut', 'money'], ['employee_contrib', 'Cotisations salariales', 'money'], ['employer_contrib', 'Cotisations patronales', 'money'],
    ['net_taxable', 'Net imposable', 'money'], ['pas', 'Prélèvement à la source', 'money'], ['non_subject', 'Indemnités non soumises', 'money'], ['net_pay', 'Net à payer', 'money'],
    ['employer_cost', 'Coût employeur', 'money'], ['lines', 'Détail', 'json', { nolist: 1 }]],
  list: ['period', 'employee_id', 'gross', 'employee_contrib', 'net_pay', 'employer_cost', 'status'], defaultSort: 'period DESC',
  tabs: ['payslip'], readonly: 1,
});
model('social_declarations', {
  label: 'Échéance sociale', plural: 'Déclarations & échéances', app: 'paie', title: 'organism', status: 'status', readonly: 1,
  fields: [['organism', 'Organisme', 'text'], ['period', 'Période', 'text'], ['due_date', 'Échéance', 'date'], ['amount', 'Montant', 'money'],
    ['status', 'Statut', 'sel', { options: sel(['a_payer', 'À payer'], ['paye', 'Payé']), def: 'a_payer' }]],
  list: ['organism', 'period', 'due_date', 'amount', 'status'], defaultSort: 'due_date DESC',
});

// ───────────────────────────── Notes de frais (§12) ─────────────────────────────
model('expenses', {
  label: 'Note de frais', plural: 'Notes de frais', app: 'ndf', refPrefix: 'NDF', title: 'ref', status: 'status', lockStatus: 1, own: 'employee_id',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['employee_id', 'Salarié', 'ref', { ref: 'employees', req: 1 }], ['date', 'Date', 'date', { req: 1 }],
    ['category', 'Catégorie', 'sel', { req: 1, options: sel(['peage', 'Péage'], ['restauration', 'Restauration'], ['hebergement', 'Hébergement'], ['carburant', 'Carburant hors flotte'], ['autre', 'Autre']) }],
    ['amount', 'Montant TTC (€)', 'money', { req: 1 }], ['description', 'Description', 'text'],
    ['reimbursement', 'Remboursement', 'sel', { options: sel(['paie', 'Via la paie'], ['virement', 'Par virement']), def: 'paie' }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['scale_check', 'Contrôle barème', 'text', { ro: 1 }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['soumise', 'En attente de validation'], ['validee', 'Validée'], ['refusee', 'Refusée'], ['remboursee', 'Remboursée']), def: 'brouillon' }],
    ['validated_by', 'Valideur', 'text', { ro: 1 }], ['validated_at', 'Validée le', 'datetime', { ro: 1 }]],
  list: ['ref', 'date', 'employee_id', 'category', 'amount', 'scale_check', 'reimbursement', 'status'], defaultSort: 'id DESC',
  filters: { a_valider: { label: 'À valider', where: "status='soumise'" }, hors_bareme: { label: 'Hors barème', where: "scale_check LIKE 'Dépasse%'" } },
});

// ───────────────────────────── Contrôle de gestion (§13) ─────────────────────────────
model('budgets', {
  label: 'Budget', plural: 'Budgets', app: 'cdg', title: 'category',
  fields: [['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers', req: 1 }], ['year', 'Exercice', 'int', { req: 1 }],
    ['category', 'Catégorie', 'sel', { req: 1, options: S.analytic_lines.fieldMap.category.options }], ['amount', 'Montant annuel (€)', 'money', { req: 1 }]],
  list: ['year', 'cost_center_id', 'category', 'amount'],
});
model('allocation_keys', {
  label: 'Clé de répartition', plural: 'Clés de répartition', app: 'cdg',
  fields: [['name', 'Nom', 'text', { req: 1 }], ['source_cc_id', 'Centre de coût source', 'ref', { ref: 'cost_centers', req: 1 }],
    ['method', 'Méthode', 'sel', { options: sel(['vehicules', 'Au prorata des véhicules'], ['effectif', 'Au prorata de l\'effectif'], ['ca', 'Au prorata du chiffre d\'affaires'], ['manuel', 'Pourcentages manuels']), def: 'vehicules' }],
    ['targets', 'Centres cibles (codes, et % si manuel : CC-LYO=40;CC-MAR=60)', 'text'], ['last_period', 'Dernière période répartie', 'text', { ro: 1 }]],
  list: ['name', 'source_cc_id', 'method', 'targets', 'last_period'],
});

// ───────────────────────────── Administration ─────────────────────────────
model('users', {
  label: 'Utilisateur', plural: 'Utilisateurs & droits', app: 'admin', title: 'login', importKey: 'login',
  fields: [['login', 'Identifiant', 'text', { req: 1, unique: 1 }], ['name', 'Nom', 'text', { req: 1 }], ['email', 'E-mail', 'text'],
    ['role', 'Profil', 'sel', { req: 1, options: sel(['admin', 'Administrateur'], ['direction', 'Direction'], ['exploitation', 'Exploitant / dispatch'], ['atelier', 'Chef d\'atelier'], ['achats', 'Acheteur / magasinier'], ['compta', 'Comptable'], ['rh', 'RH & paie'], ['controle', 'Contrôleur de gestion'], ['commercial', 'Commercial'], ['logisticien', 'Responsable logistique / entrepôt'], ['declarant', 'Déclarant en douane'], ['conducteur', 'Conducteur (mobile)'], ['employe', 'Employé libre-service']) }],
    ['employee_id', 'Salarié lié', 'ref', { ref: 'employees' }], ['driver_id', 'Conducteur lié', 'ref', { ref: 'drivers' }], ['active', 'Actif', 'bool', { def: 1 }],
    ['password', 'Mot de passe (nouveau)', 'text', { nolist: 1, writeonly: 1 }], ['last_login', 'Dernière connexion', 'datetime', { ro: 1 }],
    ['password_hash', 'Empreinte', 'text', { ro: 1, hidden: 1, nolist: 1 }], ['api_token', 'Jeton d\'API', 'text', { ro: 1, hidden: 1, nolist: 1 }], ['prefs', 'Préférences', 'json', { ro: 1, hidden: 1, nolist: 1 }]],
  list: ['login', 'name', 'email', 'role', 'employee_id', 'active', 'last_login'],
});
model('custom_fields', {
  label: 'Champ personnalisé', plural: 'Champs personnalisés', app: 'admin', title: 'label',
  fields: [['model', 'Objet', 'text', { req: 1 }], ['name', 'Nom technique', 'text', { req: 1 }], ['label', 'Libellé', 'text', { req: 1 }],
    ['type', 'Type', 'sel', { options: sel(['text', 'Texte'], ['int', 'Nombre entier'], ['num', 'Nombre décimal'], ['date', 'Date'], ['bool', 'Case à cocher'], ['sel', 'Liste de choix']), def: 'text' }],
    ['options', 'Choix (séparés par ;)', 'text'], ['in_list', 'Afficher dans les listes', 'bool', { def: 1 }], ['required', 'Obligatoire', 'bool']],
  list: ['model', 'label', 'name', 'type', 'in_list', 'required'],
});
model('outbox', {
  label: 'E-mail', plural: 'Boîte d\'envoi', app: 'admin', title: 'subject', readonly: 1,
  fields: [['ts', 'Date', 'datetime'], ['to_addr', 'Destinataire', 'text'], ['subject', 'Objet', 'text'], ['body', 'Message', 'longtext', { nolist: 1 }],
    ['status', 'Statut', 'sel', { options: sel(['simule', 'Simulé'], ['envoye', 'Envoyé'], ['erreur', 'Erreur']) }], ['attachment_name', 'Pièce jointe', 'text']],
  list: ['ts', 'to_addr', 'subject', 'status', 'attachment_name'], defaultSort: 'id DESC',
});
model('audit_log', {
  label: 'Entrée du journal', plural: 'Journal d\'audit', app: 'admin', title: 'action', readonly: 1,
  fields: [['ts', 'Date', 'datetime'], ['user_login', 'Utilisateur', 'text'], ['ip', 'Adresse IP', 'text'], ['action', 'Action', 'text'],
    ['model', 'Objet', 'text'], ['record_id', 'N°', 'int'], ['details', 'Détails', 'text']],
  list: ['ts', 'user_login', 'ip', 'action', 'model', 'record_id', 'details'], defaultSort: 'id DESC',
});

// ───────────────────────────── CRM ─────────────────────────────
const NEEDS = sel(['transport', 'Transport'], ['entreposage', 'Entreposage'], ['logistique', 'Logistique (stockage + préparation)'], ['mixte', 'Offre complète']);
model('crm_leads', {
  label: 'Piste', plural: 'Pistes & prospects', app: 'crm', refPrefix: 'PI', title: 'company', status: 'status', kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['company', 'Société', 'text', { req: 1 }], ['contact_name', 'Contact', 'text'], ['job', 'Fonction', 'text'],
    ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['city', 'Ville', 'text'],
    ['sector', 'Secteur', 'sel', { options: sel(['distribution', 'Grande distribution'], ['industrie', 'Industrie'], ['agro', 'Agroalimentaire'], ['ecommerce', 'E-commerce'], ['sante', 'Santé / pharma'], ['btp', 'BTP'], ['autre', 'Autre']) }],
    ['source', 'Origine', 'sel', { options: sel(['site_web', 'Site web'], ['salon', 'Salon'], ['recommandation', 'Recommandation'], ['appel_entrant', 'Appel entrant'], ['prospection', 'Prospection'], ['linkedin', 'Réseaux sociaux']), def: 'prospection' }],
    ['need', 'Besoin', 'sel', { options: NEEDS, def: 'transport' }], ['est_monthly', 'Potentiel mensuel (€ HT)', 'money', { def: 0 }],
    ['score', 'Score (/100)', 'int', { ro: 1 }],
    ['status', 'Statut', 'sel', { options: sel(['nouveau', 'Nouveau'], ['contacte', 'Contacté'], ['qualifie', 'Qualifié'], ['converti', 'Converti'], ['perdu', 'Perdu']), def: 'nouveau' }],
    ['owner', 'Commercial', 'text'], ['client_id', 'Client créé', 'ref', { ref: 'clients', ro: 1 }], ['lost_reason', 'Motif de perte', 'text', { ro: 1 }], ['notes', 'Notes', 'longtext']],
  list: ['ref', 'company', 'contact_name', 'city', 'need', 'est_monthly', 'score', 'status', 'owner'], search: ['ref', 'company', 'contact_name', 'city'], defaultSort: 'id DESC',
  filters: { a_traiter: { label: 'À traiter', where: "status IN ('nouveau','contacte')" }, qualifies: { label: 'Qualifiées', where: "status='qualifie'" }, chaudes: { label: 'Score ≥ 60', where: 'score >= 60' } },
  children: [{ model: 'crm_activities', fk: 'lead_id', label: 'Activités' }],
});
model('crm_opportunities', {
  label: 'Opportunité', plural: 'Opportunités', app: 'crm', refPrefix: 'OPP', title: 'name', status: 'stage', kanban: 'stage',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['name', 'Intitulé', 'text', { req: 1 }], ['client_id', 'Client', 'ref', { ref: 'clients' }], ['lead_id', 'Piste d\'origine', 'ref', { ref: 'crm_leads', ro: 1 }],
    ['need', 'Besoin', 'sel', { options: NEEDS, def: 'transport' }],
    ['stage', 'Étape', 'sel', { options: sel(['decouverte', 'Découverte'], ['proposition', 'Proposition'], ['negociation', 'Négociation'], ['gagnee', 'Gagnée'], ['perdue', 'Perdue']), def: 'decouverte' }],
    ['amount', 'Montant annuel estimé (€ HT)', 'money', { def: 0 }], ['probability', 'Probabilité (%)', 'int'], ['weighted', 'Montant pondéré', 'money', { ro: 1 }],
    ['expected_close', 'Signature prévue', 'date'], ['owner', 'Commercial', 'text'], ['lost_reason', 'Motif de perte', 'text', { ro: 1 }], ['closed_at', 'Clôturée le', 'date', { ro: 1 }], ['notes', 'Notes', 'longtext']],
  list: ['ref', 'name', 'client_id', 'stage', 'amount', 'probability', 'weighted', 'expected_close', 'owner'], search: ['ref', 'name'], defaultSort: 'id DESC',
  filters: { ouvertes: { label: 'En cours', where: "stage IN ('decouverte','proposition','negociation')" }, gagnees: { label: 'Gagnées', where: "stage='gagnee'" }, perdues: { label: 'Perdues', where: "stage='perdue'" } },
  children: [{ model: 'sales_quotes', fk: 'opportunity_id', label: 'Devis' }, { model: 'crm_activities', fk: 'opportunity_id', label: 'Activités' }],
});
model('crm_activities', {
  label: 'Activité commerciale', plural: 'Activités commerciales', app: 'crm', title: 'subject',
  fields: [['type', 'Type', 'sel', { req: 1, options: sel(['appel', 'Appel'], ['rdv', 'Rendez-vous'], ['email', 'E-mail'], ['tache', 'Tâche'], ['relance', 'Relance']), def: 'appel' }],
    ['subject', 'Objet', 'text', { req: 1 }], ['date', 'Échéance', 'date', { req: 1 }], ['done', 'Fait', 'bool', { def: 0 }], ['done_at', 'Fait le', 'datetime', { ro: 1 }],
    ['client_id', 'Client', 'ref', { ref: 'clients' }], ['lead_id', 'Piste', 'ref', { ref: 'crm_leads' }], ['opportunity_id', 'Opportunité', 'ref', { ref: 'crm_opportunities' }],
    ['owner', 'Responsable', 'text'], ['notes', 'Compte rendu', 'longtext']],
  list: ['date', 'type', 'subject', 'client_id', 'lead_id', 'opportunity_id', 'owner', 'done'], search: ['subject'], defaultSort: 'date ASC',
  filters: { a_faire: { label: 'À faire', where: 'COALESCE(done,0)=0' }, en_retard: { label: 'En retard', where: "COALESCE(done,0)=0 AND date < to_char(CURRENT_DATE, 'YYYY-MM-DD')" }, aujourdhui: { label: 'Aujourd\'hui', where: "date=to_char(CURRENT_DATE, 'YYYY-MM-DD')" } },
});
model('crm_contacts', {
  label: 'Contact', plural: 'Contacts clients', app: 'crm', title: 'name',
  fields: [['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }], ['name', 'Nom', 'text', { req: 1 }], ['job', 'Fonction', 'text'], ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['is_main', 'Contact principal', 'bool']],
  list: ['name', 'client_id', 'job', 'email', 'phone', 'is_main'], search: ['name', 'email'],
});

// ───────────────────────────── Ventes ─────────────────────────────
const SERVICE_UNITS = sel(['forfait', 'Forfait'], ['km', 'Km'], ['tournee', 'Tournée'], ['palette_jour', 'Palette × jour'], ['palette', 'Palette'], ['colis', 'Colis'], ['ligne', 'Ligne préparée'], ['commande', 'Commande'], ['heure', 'Heure']);
model('services', {
  label: 'Prestation', plural: 'Catalogue des prestations', app: 'vente', title: 'name', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1, upper: 1 }], ['name', 'Désignation', 'text', { req: 1 }],
    ['category', 'Famille', 'sel', { req: 1, options: sel(['transport', 'Transport'], ['affretement', 'Affrètement'], ['entreposage', 'Entreposage'], ['preparation', 'Préparation'], ['manutention', 'Manutention'], ['autre', 'Autre']), def: 'transport' }],
    ['unit', 'Unité', 'sel', { options: SERVICE_UNITS, def: 'forfait' }], ['price', 'Prix unitaire (€ HT)', 'money', { req: 1 }], ['active', 'Active', 'bool', { def: 1 }]],
  list: ['code', 'name', 'category', 'unit', 'price', 'active'], search: ['code', 'name'],
});
const SALE_LINE_FIELDS = fk => [[fk[0], fk[1], 'ref', { ref: fk[2], req: 1 }], ['service_id', 'Prestation', 'ref', { ref: 'services' }], ['label', 'Désignation', 'text'],
  ['qty', 'Quantité', 'num', { def: 1 }], ['unit', 'Unité', 'text', { ro: 1 }], ['unit_price', 'Prix unitaire HT', 'money'], ['discount', 'Remise (%)', 'num', { def: 0 }], ['amount', 'Montant HT', 'money', { ro: 1 }]];
model('sales_quotes', {
  label: 'Devis', plural: 'Devis', app: 'vente', refPrefix: 'DV', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Numéro', 'text', { ro: 1 }], ['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }], ['opportunity_id', 'Opportunité', 'ref', { ref: 'crm_opportunities' }],
    ['date', 'Date', 'date'], ['valid_until', 'Valable jusqu\'au', 'date'],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['envoye', 'Envoyé'], ['accepte', 'Accepté'], ['refuse', 'Refusé']), def: 'brouillon' }],
    ['total_ht', 'Total HT', 'money', { ro: 1 }], ['tva', 'TVA', 'money', { ro: 1 }], ['total_ttc', 'Total TTC', 'money', { ro: 1 }],
    ['order_id', 'Commande', 'ref', { ref: 'sales_orders', ro: 1 }], ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['owner', 'Commercial', 'text'], ['refusal_reason', 'Motif de refus', 'text', { ro: 1 }], ['notes', 'Conditions particulières', 'longtext']],
  list: ['ref', 'date', 'client_id', 'opportunity_id', 'status', 'total_ht', 'valid_until', 'owner'], defaultSort: 'id DESC',
  filters: { en_cours: { label: 'En attente de réponse', where: "status='envoye'" }, expires: { label: 'Expirés', where: "status='envoye' AND valid_until < to_char(CURRENT_DATE, 'YYYY-MM-DD')" }, brouillons: { label: 'Brouillons', where: "status='brouillon'" } },
  children: [{ model: 'sales_quote_lines', fk: 'quote_id', label: 'Lignes', inline: 1 }],
});
model('sales_quote_lines', {
  label: 'Ligne de devis', plural: 'Lignes', app: 'vente', title: 'label', parent: 'sales_quotes',
  fields: SALE_LINE_FIELDS(['quote_id', 'Devis', 'sales_quotes']), list: ['service_id', 'label', 'qty', 'unit', 'unit_price', 'discount', 'amount'],
});
model('sales_orders', {
  label: 'Commande client', plural: 'Commandes clients', app: 'vente', refPrefix: 'CV', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Numéro', 'text', { ro: 1 }], ['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }], ['quote_id', 'Devis', 'ref', { ref: 'sales_quotes', ro: 1 }],
    ['date', 'Date', 'date'], ['delivery_date', 'Date d\'exécution', 'date'],
    ['consignee', 'Destinataire', 'text'], ['address', 'Adresse de livraison', 'text'], ['weight_kg', 'Poids (kg)', 'num'], ['refrigerated', 'Frigorifique', 'bool'], ['site_id', 'Dépôt', 'ref', { ref: 'sites' }],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['confirmee', 'Confirmée'], ['en_cours', 'En cours'], ['livree', 'Livrée'], ['facturee', 'Facturée'], ['annulee', 'Annulée']), def: 'brouillon' }],
    ['total_ht', 'Total HT', 'money', { ro: 1 }], ['tva', 'TVA', 'money', { ro: 1 }], ['total_ttc', 'Total TTC', 'money', { ro: 1 }],
    ['transport_order_id', 'Ordre de transport', 'ref', { ref: 'transport_orders', ro: 1 }], ['shipment_id', 'Expédition', 'ref', { ref: 'shipments', ro: 1 }], ['invoice_id', 'Facture', 'ref', { ref: 'customer_invoices', ro: 1 }],
    ['cost_center_id', 'Centre de coût', 'ref', { ref: 'cost_centers' }], ['owner', 'Commercial', 'text'], ['notes', 'Notes', 'longtext']],
  list: ['ref', 'date', 'client_id', 'delivery_date', 'status', 'total_ht', 'transport_order_id', 'invoice_id'], defaultSort: 'id DESC',
  filters: { a_facturer: { label: 'À facturer', where: "status IN ('confirmee','en_cours','livree') AND invoice_id IS NULL" }, en_cours: { label: 'En cours', where: "status IN ('confirmee','en_cours')" } },
  children: [{ model: 'sales_order_lines', fk: 'order_id', label: 'Lignes', inline: 1 }],
});
model('sales_order_lines', {
  label: 'Ligne de commande', plural: 'Lignes', app: 'vente', title: 'label', parent: 'sales_orders',
  fields: SALE_LINE_FIELDS(['order_id', 'Commande', 'sales_orders']), list: ['service_id', 'label', 'qty', 'unit', 'unit_price', 'discount', 'amount'],
});

// ───────────────────────────── Entrepôt (WMS) ─────────────────────────────
const TEMPS = sel(['ambiant', 'Ambiant'], ['frais', 'Frais (0/+4 °C)'], ['surgele', 'Surgelé (−18 °C)']);
const ZONES = sel(['reception', 'Quai de réception'], ['stockage', 'Stockage'], ['froid', 'Chambre froide'], ['preparation', 'Préparation'], ['expedition', 'Quai d\'expédition'], ['quarantaine', 'Quarantaine']);
model('wms_warehouses', {
  label: 'Entrepôt', plural: 'Entrepôts', app: 'entrepot', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1, upper: 1 }], ['name', 'Nom', 'text', { req: 1 }], ['site_id', 'Site', 'ref', { ref: 'sites' }], ['city', 'Ville', 'text'],
    ['surface_m2', 'Surface (m²)', 'int'], ['temperature', 'Température', 'sel', { options: sel(['ambiant', 'Ambiant'], ['multi', 'Multi-température']), def: 'ambiant' }],
    ['capacity', 'Capacité (palettes)', 'int', { ro: 1, virtual: 1 }], ['occupied', 'Palettes en stock', 'int', { ro: 1, virtual: 1 }], ['occupancy', 'Taux d\'occupation (%)', 'num', { ro: 1, virtual: 1 }], ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['code', 'name', 'city', 'temperature', 'surface_m2', 'active'],
  children: [{ model: 'wms_locations', fk: 'warehouse_id', label: 'Emplacements' }, { model: 'wms_stock', fk: 'warehouse_id', label: 'Stock' }],
});
model('wms_locations', {
  label: 'Emplacement', plural: 'Emplacements', app: 'entrepot', title: 'code', importKey: 'code',
  fields: [['warehouse_id', 'Entrepôt', 'ref', { ref: 'wms_warehouses', req: 1 }], ['code', 'Code', 'text', { req: 1, upper: 1 }], ['zone', 'Zone', 'sel', { options: ZONES, def: 'stockage' }],
    ['capacity', 'Capacité (palettes)', 'int', { def: 1 }], ['occupied', 'Palettes en stock', 'num', { ro: 1, virtual: 1 }], ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['code', 'warehouse_id', 'zone', 'capacity', 'occupied', 'active'], search: ['code'], defaultSort: 'code',
  filters: { libres: { label: 'Libres', where: 'NOT EXISTS (SELECT 1 FROM wms_stock s WHERE s.location_id=wms_locations.id AND s.qty>0)' } },
});
model('wms_products', {
  label: 'Article client', plural: 'Articles clients', app: 'entrepot', title: 'name', importKey: 'sku',
  fields: [['sku', 'Référence (SKU)', 'text', { req: 1, unique: 1, upper: 1 }], ['name', 'Désignation', 'text', { req: 1 }], ['client_id', 'Client (déposant)', 'ref', { ref: 'clients', req: 1 }],
    ['barcode', 'Code-barres (EAN)', 'text'], ['unit', 'Unité', 'sel', { options: sel(['colis', 'Colis'], ['carton', 'Carton'], ['unite', 'Unité'], ['palette', 'Palette']), def: 'colis' }],
    ['units_per_pallet', 'Unités par palette', 'int', { def: 40 }], ['weight_kg', 'Poids unitaire (kg)', 'num', { def: 10 }], ['temperature', 'Température', 'sel', { options: TEMPS, def: 'ambiant' }],
    ['min_qty', 'Seuil d\'alerte', 'num', { def: 0 }], ['qty_total', 'Stock', 'num', { ro: 1, virtual: 1 }]],
  list: ['sku', 'name', 'client_id', 'unit', 'units_per_pallet', 'temperature', 'min_qty', 'qty_total'], search: ['sku', 'name', 'barcode'],
  filters: { sous_seuil: { label: 'Sous le seuil', where: 'min_qty > 0 AND (SELECT COALESCE(SUM(qty),0) FROM wms_stock s WHERE s.product_id=wms_products.id) < min_qty' } },
  children: [{ model: 'wms_stock', fk: 'product_id', label: 'Stock par emplacement' }, { model: 'wms_moves', fk: 'product_id', label: 'Mouvements' }],
});
model('wms_stock', {
  label: 'Stock entrepôt', plural: 'Stock par emplacement', app: 'entrepot', title: 'product_id', readonly: 1,
  fields: [['product_id', 'Article', 'ref', { ref: 'wms_products' }], ['client_id', 'Client', 'ref', { ref: 'clients' }], ['warehouse_id', 'Entrepôt', 'ref', { ref: 'wms_warehouses' }],
    ['location_id', 'Emplacement', 'ref', { ref: 'wms_locations' }], ['lot', 'Lot', 'text'], ['qty', 'Quantité', 'num'], ['pallets', 'Palettes', 'num', { ro: 1, virtual: 1 }], ['received_date', 'Entré le', 'date']],
  list: ['product_id', 'client_id', 'warehouse_id', 'location_id', 'lot', 'qty', 'pallets', 'received_date'], defaultSort: 'received_date ASC',
});
model('wms_receipts', {
  label: 'Réception entrepôt', plural: 'Réceptions', app: 'entrepot', refPrefix: 'REC', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['client_id', 'Client (déposant)', 'ref', { ref: 'clients', req: 1 }], ['warehouse_id', 'Entrepôt', 'ref', { ref: 'wms_warehouses', req: 1 }],
    ['expected_date', 'Arrivée prévue', 'date', { req: 1 }], ['received_date', 'Réceptionnée le', 'date', { ro: 1 }], ['carrier', 'Transporteur', 'text'], ['delivery_note', 'N° BL / conteneur', 'text'],
    ['status', 'Statut', 'sel', { options: sel(['attendue', 'Attendue'], ['en_cours', 'En cours de déchargement'], ['receptionnee', 'Réceptionnée'], ['annulee', 'Annulée']), def: 'attendue' }],
    ['pallets', 'Palettes reçues', 'num', { ro: 1 }], ['discrepancies', 'Écarts', 'text', { ro: 1 }]],
  list: ['ref', 'expected_date', 'client_id', 'warehouse_id', 'carrier', 'status', 'pallets', 'discrepancies'], defaultSort: 'expected_date DESC',
  filters: { attendues: { label: 'Attendues', where: "status IN ('attendue','en_cours')" }, en_retard: { label: 'En retard', where: "status='attendue' AND expected_date < to_char(CURRENT_DATE, 'YYYY-MM-DD')" } },
  children: [{ model: 'wms_receipt_lines', fk: 'receipt_id', label: 'Lignes', inline: 1 }],
});
model('wms_receipt_lines', {
  label: 'Ligne de réception', plural: 'Lignes', app: 'entrepot', title: 'product_id', parent: 'wms_receipts',
  fields: [['receipt_id', 'Réception', 'ref', { ref: 'wms_receipts', req: 1 }], ['product_id', 'Article', 'ref', { ref: 'wms_products', req: 1 }], ['qty_expected', 'Attendu', 'num', { req: 1 }],
    ['qty_received', 'Reçu', 'num'], ['lot', 'Lot', 'text'], ['state', 'État', 'sel', { options: sel(['conforme', 'Conforme'], ['avarie', 'Avarié'], ['manquant', 'Manquant']), def: 'conforme' }],
    ['location_id', 'Emplacement de rangement', 'ref', { ref: 'wms_locations' }]],
  list: ['product_id', 'qty_expected', 'qty_received', 'lot', 'state', 'location_id'],
});
model('wms_orders', {
  label: 'Commande de préparation', plural: 'Préparations de commandes', app: 'entrepot', refPrefix: 'PREP', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['client_id', 'Client (déposant)', 'ref', { ref: 'clients', req: 1 }], ['warehouse_id', 'Entrepôt', 'ref', { ref: 'wms_warehouses', req: 1 }],
    ['customer_ref', 'Réf. commande du client', 'text'], ['date', 'Date', 'date'], ['ship_date', 'Expédition prévue', 'date'],
    ['consignee', 'Destinataire', 'text', { req: 1 }], ['address', 'Adresse de livraison', 'text', { req: 1 }], ['priority', 'Priorité', 'sel', { options: sel(['normale', 'Normale'], ['urgente', 'Urgente']), def: 'normale' }],
    ['status', 'Statut', 'sel', { options: sel(['a_preparer', 'À préparer'], ['en_preparation', 'En préparation'], ['preparee', 'Préparée'], ['expediee', 'Expédiée'], ['annulee', 'Annulée']), def: 'a_preparer' }],
    ['packages', 'Colis', 'int', { ro: 1 }], ['weight_kg', 'Poids (kg)', 'num', { ro: 1 }], ['picked_by', 'Préparateur', 'text', { ro: 1 }], ['shipment_id', 'Expédition', 'ref', { ref: 'shipments', ro: 1 }]],
  list: ['ref', 'date', 'client_id', 'consignee', 'ship_date', 'priority', 'status', 'packages', 'shipment_id'], search: ['ref', 'consignee', 'customer_ref'], defaultSort: 'id DESC',
  filters: { a_preparer: { label: 'À préparer', where: "status IN ('a_preparer','en_preparation')" }, a_expedier: { label: 'À expédier', where: "status='preparee'" } },
  children: [{ model: 'wms_order_lines', fk: 'order_id', label: 'Lignes', inline: 1 }],
});
model('wms_order_lines', {
  label: 'Ligne de préparation', plural: 'Lignes', app: 'entrepot', title: 'product_id', parent: 'wms_orders',
  fields: [['order_id', 'Préparation', 'ref', { ref: 'wms_orders', req: 1 }], ['product_id', 'Article', 'ref', { ref: 'wms_products', req: 1 }], ['qty', 'Quantité', 'num', { req: 1 }],
    ['location_id', 'Emplacement de prélèvement', 'ref', { ref: 'wms_locations', ro: 1 }], ['lot', 'Lot', 'text', { ro: 1 }], ['qty_picked', 'Prélevé', 'num', { ro: 1 }]],
  list: ['product_id', 'qty', 'location_id', 'lot', 'qty_picked'],
});
model('wms_moves', {
  label: 'Mouvement entrepôt', plural: 'Mouvements entrepôt', app: 'entrepot', title: 'ref', readonly: 1,
  fields: [['ts', 'Date', 'datetime'], ['ref', 'Document', 'text'], ['product_id', 'Article', 'ref', { ref: 'wms_products' }], ['client_id', 'Client', 'ref', { ref: 'clients' }],
    ['warehouse_id', 'Entrepôt', 'ref', { ref: 'wms_warehouses' }], ['location_id', 'Emplacement', 'ref', { ref: 'wms_locations' }],
    ['type', 'Type', 'sel', { options: sel(['entree', 'Entrée'], ['sortie', 'Sortie'], ['transfert', 'Transfert'], ['ajustement', 'Ajustement']) }], ['qty', 'Quantité', 'num'], ['lot', 'Lot', 'text'],
    ['origin_model', 'Origine', 'text'], ['origin_id', 'N° origine', 'int']],
  list: ['ts', 'ref', 'product_id', 'client_id', 'location_id', 'type', 'qty', 'lot'], defaultSort: 'id DESC',
});

// ───────────────────────────── Logistique ─────────────────────────────
model('carriers', {
  label: 'Transporteur', plural: 'Transporteurs & affréteurs', app: 'logistique', importKey: 'code',
  fields: [['code', 'Code', 'text', { req: 1, unique: 1, upper: 1 }], ['name', 'Raison sociale', 'text', { req: 1 }],
    ['type', 'Type', 'sel', { options: sel(['affreteur', 'Affréteur / sous-traitant'], ['messagerie', 'Messagerie'], ['express', 'Express']), def: 'affreteur' }],
    ['email', 'E-mail', 'text'], ['phone', 'Téléphone', 'text'], ['price_per_km', 'Tarif indicatif (€/km)', 'money'], ['rating', 'Évaluation (/5)', 'num', { def: 4 }],
    ['on_time_rate', 'Livraisons à l\'heure (%)', 'num', { ro: 1, virtual: 1 }], ['active', 'Actif', 'bool', { def: 1 }],
    ['api_token_hint', 'Jeton API de suivi', 'text', { ro: 1 }], ['api_token_hash', 'Empreinte du jeton', 'text', { ro: 1, hidden: 1, nolist: 1, secret: 1 }], ['api_last_call', 'Dernier appel API', 'datetime', { ro: 1 }]],
  list: ['code', 'name', 'type', 'phone', 'price_per_km', 'rating', 'on_time_rate', 'active'], search: ['code', 'name'],
  children: [{ model: 'shipments', fk: 'carrier_id', label: 'Expéditions' }],
});
model('shipments', {
  label: 'Expédition', plural: 'Expéditions', app: 'logistique', refPrefix: 'EXP', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['client_id', 'Client', 'ref', { ref: 'clients', req: 1 }],
    ['mode', 'Mode', 'sel', { options: sel(['flotte', 'Flotte TransLog'], ['affretement', 'Affrètement'], ['messagerie', 'Messagerie']), def: 'flotte' }], ['carrier_id', 'Transporteur', 'ref', { ref: 'carriers' }],
    ['consignee', 'Destinataire', 'text', { req: 1 }], ['address', 'Adresse', 'text', { req: 1 }], ['ship_date', 'Enlèvement', 'date'], ['expected_date', 'Livraison prévue', 'date'],
    ['packages', 'Colis', 'int'], ['weight_kg', 'Poids (kg)', 'num'], ['distance_km', 'Distance (km)', 'num'],
    ['status', 'Statut', 'sel', { options: sel(['a_planifier', 'À planifier'], ['planifiee', 'Planifiée'], ['en_transit', 'En transit'], ['livree', 'Livrée'], ['incident', 'Incident'], ['annulee', 'Annulée']), def: 'a_planifier' }],
    ['tracking', 'N° de suivi', 'text', { ro: 1 }], ['delivered_at', 'Livrée le', 'datetime', { ro: 1 }], ['receiver', 'Réceptionnaire', 'text', { ro: 1 }],
    ['price', 'Prix de vente (€ HT)', 'money'], ['cost', 'Coût d\'achat (€ HT)', 'money'], ['margin', 'Marge', 'money', { ro: 1, virtual: 1 }],
    ['wms_order_id', 'Préparation', 'ref', { ref: 'wms_orders', ro: 1 }], ['sales_order_id', 'Commande client', 'ref', { ref: 'sales_orders', ro: 1 }],
    ['transport_order_id', 'Ordre de transport', 'ref', { ref: 'transport_orders', ro: 1 }], ['invoice_id', 'Facture', 'ref', { ref: 'customer_invoices', ro: 1 }], ['incident', 'Dernier incident', 'text', { ro: 1 }],
    ['country_dest', 'Pays de destination', 'text', { upper: 1, def: 'FR' }], ['customs_required', 'Dédouanement requis', 'bool'], ['customs_declaration_id', 'Déclaration en douane', 'ref', { ref: 'customs_declarations', ro: 1 }],
    ['public_code', 'Code de suivi client', 'text', { ro: 1 }], ['last_event', 'Dernier événement', 'text', { ro: 1 }], ['last_event_at', 'Dernière nouvelle', 'datetime', { ro: 1 }], ['eta', 'Arrivée estimée', 'datetime', { ro: 1 }],
    ['tracking_url', 'Lien de suivi', 'text', { ro: 1, virtual: 1 }],
    ['cur_lat', 'Latitude actuelle', 'num', { ro: 1 }], ['cur_lng', 'Longitude actuelle', 'num', { ro: 1 }], ['pos_at', 'Position du', 'datetime', { ro: 1 }],
    ['pos_source', 'Source de la position', 'sel', { ro: 1, options: sel(['flotte', 'GPS du véhicule TransLog'], ['transporteur', 'API transporteur']) }]],
  list: ['ref', 'ship_date', 'client_id', 'consignee', 'mode', 'carrier_id', 'status', 'expected_date', 'price', 'tracking'], search: ['ref', 'consignee', 'tracking', 'public_code'], defaultSort: 'id DESC',
  filters: { a_planifier: { label: 'À planifier', where: "status='a_planifier'" }, en_cours: { label: 'En cours', where: "status IN ('planifiee','en_transit')" }, incidents: { label: 'Incidents', where: "status='incident'" },
    en_retard: { label: 'En retard', where: "status IN ('planifiee','en_transit') AND expected_date < to_char(CURRENT_DATE, 'YYYY-MM-DD')" } },
  children: [{ model: 'shipment_events', fk: 'shipment_id', label: 'Suivi' }],
});
model('shipment_events', {
  label: 'Événement de suivi', plural: 'Événements de suivi', app: 'tracking', title: 'status', parent: 'shipments', readonly: 1,
  fields: [['shipment_id', 'Expédition', 'ref', { ref: 'shipments', req: 1 }], ['ts', 'Date', 'datetime'], ['status', 'Étape', 'text', { req: 1 }], ['location', 'Lieu', 'text'], ['comment', 'Commentaire', 'text'],
    ['source', 'Source', 'sel', { options: sel(['interne', 'TransLog'], ['flotte', 'Flotte / conducteur'], ['transporteur', 'API transporteur'], ['douane', 'Douane']), def: 'interne' }], ['carrier_id', 'Transporteur', 'ref', { ref: 'carriers' }], ['lat', 'Latitude', 'num'], ['lng', 'Longitude', 'num']],
  list: ['ts', 'shipment_id', 'status', 'location', 'source', 'comment'], defaultSort: 'ts DESC',
  filters: { jour: { label: 'Aujourd\'hui', where: "substr(ts,1,10)=to_char(CURRENT_DATE, 'YYYY-MM-DD')" }, api: { label: 'Reçus par API', where: "source='transporteur'" } },
});
model('tracking_notifications', {
  label: 'Notification de suivi', plural: 'Notifications clients', app: 'tracking', title: 'subject', readonly: 1,
  fields: [['ts', 'Date', 'datetime'], ['shipment_id', 'Expédition', 'ref', { ref: 'shipments' }], ['client_id', 'Client', 'ref', { ref: 'clients' }], ['email', 'Destinataire', 'text'], ['event', 'Étape', 'text'], ['subject', 'Objet', 'text']],
  list: ['ts', 'shipment_id', 'client_id', 'email', 'event', 'subject'], defaultSort: 'id DESC',
});

// ───────────────────────────── Douane ─────────────────────────────
model('hs_codes', {
  label: 'Code nomenclature', plural: 'Nomenclature douanière', app: 'douane', title: 'label', importKey: 'code',
  fields: [['code', 'Code NC (8 chiffres)', 'text', { req: 1, unique: 1 }], ['label', 'Désignation', 'text', { req: 1 }], ['duty_rate', 'Droit de douane (%)', 'num', { def: 0 }],
    ['vat_rate', 'TVA import (%)', 'num', { def: 20 }], ['controlled', 'Soumis à document (licence, certificat)', 'bool'], ['document', 'Document exigé', 'text'], ['active', 'Actif', 'bool', { def: 1 }]],
  list: ['code', 'label', 'duty_rate', 'vat_rate', 'controlled', 'document'], search: ['code', 'label'], defaultSort: 'code',
});
const COUNTRY_HINT = { upper: 1 };
model('customs_declarations', {
  label: 'Déclaration en douane', plural: 'Déclarations en douane', app: 'douane', refPrefix: 'DD', title: 'ref', status: 'status', lockStatus: 1, kanban: 'status',
  fields: [['ref', 'Référence', 'text', { ro: 1 }], ['type', 'Flux', 'sel', { req: 1, options: sel(['export', 'Export'], ['import', 'Import'], ['transit', 'Transit']), def: 'export' }],
    ['regime', 'Régime', 'sel', { options: sel(['EX-A', '10 — Exportation définitive'], ['IM-A', '40 — Mise en libre pratique et à la consommation'], ['IM-42', '42 — Libre pratique avec livraison UE exonérée'], ['T1', 'T1 — Transit externe'], ['T2', 'T2 — Transit interne']) }],
    ['client_id', 'Client (déclarant pour compte)', 'ref', { ref: 'clients', req: 1 }], ['shipment_id', 'Expédition', 'ref', { ref: 'shipments' }],
    ['country_origin', 'Pays d\'expédition', 'text', COUNTRY_HINT], ['country_dest', 'Pays de destination', 'text', COUNTRY_HINT],
    ['incoterm', 'Incoterm', 'sel', { options: sel(['EXW', 'EXW'], ['FCA', 'FCA'], ['FOB', 'FOB'], ['CIF', 'CIF'], ['CPT', 'CPT'], ['DAP', 'DAP'], ['DDP', 'DDP']), def: 'DAP' }],
    ['customs_office', 'Bureau de douane', 'text'], ['invoice_number', 'N° facture commerciale', 'text'], ['transport_doc', 'Document de transport (CMR, LTA, B/L)', 'text'],
    ['freight_cost', 'Fret jusqu\'à la frontière UE (€)', 'money', { def: 0 }], ['insurance', 'Assurance (€)', 'money', { def: 0 }], ['documents_ok', 'Documents exigés présentés', 'bool'],
    ['status', 'Statut', 'sel', { options: sel(['brouillon', 'Brouillon'], ['deposee', 'Déposée'], ['controle', 'En contrôle'], ['mainlevee', 'Mainlevée'], ['apuree', 'Apurée'], ['rejetee', 'Rejetée'], ['annulee', 'Annulée']), def: 'brouillon' }],
    ['mrn', 'MRN', 'text', { ro: 1 }], ['circuit', 'Circuit', 'sel', { ro: 1, options: sel(['vert', 'Vert (mainlevée immédiate)'], ['orange', 'Orange (contrôle documentaire)'], ['rouge', 'Rouge (visite physique)']) }],
    ['deposited_at', 'Déposée le', 'datetime', { ro: 1 }], ['released_at', 'Mainlevée le', 'datetime', { ro: 1 }], ['control_result', 'Résultat du contrôle', 'text', { ro: 1 }],
    ['goods_value', 'Valeur des marchandises', 'money', { ro: 1 }], ['customs_value', 'Valeur en douane', 'money', { ro: 1 }], ['duties', 'Droits de douane', 'money', { ro: 1 }], ['vat', 'TVA à l\'import', 'money', { ro: 1 }],
    ['total_taxes', 'Total droits et taxes', 'money', { ro: 1 }], ['gross_weight', 'Poids brut (kg)', 'num', { ro: 1 }],
    ['fees', 'Honoraires de dédouanement (€ HT)', 'money', { def: 65 }], ['invoice_id', 'Facture', 'ref', { ref: 'customer_invoices', ro: 1 }], ['owner', 'Déclarant', 'text'], ['notes', 'Notes', 'longtext']],
  list: ['ref', 'type', 'regime', 'client_id', 'country_origin', 'country_dest', 'status', 'circuit', 'mrn', 'customs_value', 'total_taxes'], search: ['ref', 'mrn', 'invoice_number'], defaultSort: 'id DESC',
  filters: { brouillons: { label: 'À déposer', where: "status='brouillon'" }, controle: { label: 'En contrôle', where: "status IN ('deposee','controle')" },
    a_apurer: { label: 'Mainlevées à apurer', where: "status='mainlevee'" }, a_facturer: { label: 'À facturer', where: "status IN ('mainlevee','apuree') AND invoice_id IS NULL" } },
  children: [{ model: 'customs_declaration_lines', fk: 'declaration_id', label: 'Articles', inline: 1 }],
});
model('customs_declaration_lines', {
  label: 'Article déclaré', plural: 'Articles', app: 'douane', title: 'description', parent: 'customs_declarations',
  fields: [['declaration_id', 'Déclaration', 'ref', { ref: 'customs_declarations', req: 1 }], ['hs_code_id', 'Code NC', 'ref', { ref: 'hs_codes', req: 1 }], ['description', 'Désignation', 'text'],
    ['origin_country', 'Origine', 'text', COUNTRY_HINT], ['preference', 'Origine préférentielle (EUR.1)', 'bool'], ['qty', 'Quantité', 'num', { def: 1 }], ['net_weight', 'Masse nette (kg)', 'num'], ['gross_weight', 'Masse brute (kg)', 'num'],
    ['value', 'Valeur facture (€)', 'money', { req: 1 }], ['duty_rate', 'Taux de droit (%)', 'num', { ro: 1 }], ['duties', 'Droits (€)', 'money', { ro: 1 }]],
  list: ['hs_code_id', 'description', 'origin_country', 'preference', 'qty', 'net_weight', 'value', 'duty_rate', 'duties'],
});

module.exports = S;
