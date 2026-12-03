'use strict';
// Menus par application, filtrés selon le profil.
const R = require('./rights');

const MENU = [
  { app: 'flotte', label: 'Parc automobile', icon: '🚚', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord flotte', screen: 'fleet_dashboard' }, { label: 'Carte temps réel', screen: 'map' }] },
    { label: 'Exploitation', items: [{ label: 'Ordres de transport', model: 'transport_orders' }, { label: 'Tournées', model: 'tours' }, { label: 'Planning des tournées', screen: 'planning' }, { label: 'Planification automatique', screen: 'autoplan', right: 'plan_tours' }, { label: 'Messagerie conducteurs', screen: 'messages' }] },
    { label: 'Flotte', items: [{ label: 'Véhicules', model: 'vehicles' }, { label: 'Conducteurs', model: 'drivers' }, { label: 'Classement conducteurs', screen: 'ranking' }, { label: 'Sites & dépôts', model: 'sites' }, { label: 'Zones de géofencing', model: 'geofences' }] },
    { label: 'Maintenance', items: [{ label: 'Plans d\'entretien préventif', model: 'maintenance_plans' }, { label: 'Interventions (OT)', model: 'work_orders' }, { label: 'Garanties & contrats', model: 'warranties' }] },
    { label: 'Carburant & coûts', items: [{ label: 'Pleins de carburant', model: 'fuel_logs' }, { label: 'Coûts au kilomètre', screen: 'costkm' }] },
    { label: 'Sécurité & conformité', items: [{ label: 'Événements télématiques', model: 'telematics_events' }, { label: 'Relevés quotidiens', model: 'driving_logs' }, { label: 'Temps de conduite & repos', screen: 'driving' }, { label: 'Incidents & accidents', model: 'incidents' }, { label: 'Documents & habilitations', model: 'documents' }, { label: 'Rapport d\'audit conformité', screen: 'audit' }] },
    { label: 'Reporting', items: [{ label: 'Rapports programmés', model: 'scheduled_reports' }] },
  ] },
  { app: 'achats', label: 'Achats & Stock', icon: '📦', sections: [
    { label: 'Stock', items: [{ label: 'Vue d\'ensemble du stock', screen: 'stock' }, { label: 'Articles & pièces', model: 'items' }, { label: 'Stock par dépôt', model: 'stock_levels' }, { label: 'Mouvements de stock', model: 'stock_moves' }, { label: 'Sorties de stock', model: 'stock_outputs' }, { label: 'Inventaires', model: 'inventories' }, { label: 'Réapprovisionnement', screen: 'replenishment' }, { label: 'Magasins', model: 'warehouses' }] },
    { label: 'Achats', items: [{ label: 'Demandes d\'achat', model: 'purchase_requests' }, { label: 'Commandes fournisseurs', model: 'purchase_orders' }, { label: 'Réceptions', model: 'receptions' }, { label: 'Fournisseurs', model: 'suppliers' }, { label: 'Contrats-cadres', model: 'framework_contracts' }] },
  ] },
  { app: 'compta', label: 'Comptabilité & Finance', icon: '💶', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord financier', screen: 'finance' }] },
    { label: 'Clients', items: [{ label: 'Clients', model: 'clients' }, { label: 'Contrats clients', model: 'contracts' }, { label: 'Facturation des tournées', screen: 'billing' }, { label: 'Factures clients', model: 'customer_invoices' }, { label: 'Balance âgée & relances', screen: 'aged' }] },
    { label: 'Fournisseurs', items: [{ label: 'Factures fournisseurs', model: 'supplier_invoices' }] },
    { label: 'Trésorerie', items: [{ label: 'Règlements', model: 'payments' }, { label: 'Rapprochement bancaire', screen: 'bank' }] },
    { label: 'Comptabilité', items: [{ label: 'Écritures comptables', model: 'journal_entries' }, { label: 'Grand livre & balance', screen: 'ledger' }, { label: 'États financiers', screen: 'statements' }, { label: 'Déclarations de TVA', model: 'vat_returns' }, { label: 'Export FEC', screen: 'fec' }, { label: 'Plan comptable', model: 'accounts' }] },
  ] },
  { app: 'immo', label: 'Immobilisations', icon: '🏷️', sections: [
    { label: 'Immobilisations', items: [{ label: 'Registre des immobilisations', screen: 'asset_register' }, { label: 'Fiches d\'immobilisation', model: 'assets' }, { label: 'Clôture des amortissements', screen: 'closing', mode: 'w' }] },
  ] },
  { app: 'engins', label: 'Maintenance des engins', icon: '🏗️', sections: [
    { label: 'Engins', items: [{ label: 'Parc d\'engins', model: 'equipment' }, { label: 'Interventions engins', model: 'work_orders', filters: 'engins', app: 'flotte' }] },
    { label: 'Géolocalisation', items: [{ label: 'Carte des engins', screen: 'live_map', params: 'layers=equipment' }, { label: 'Engins hors site', model: 'equipment', filters: 'hors_site' }, { label: 'Alertes de géolocalisation', model: 'telematics_events', filters: 'engins', app: 'flotte' }] },
  ] },
  { app: 'rh', label: 'Ressources humaines', icon: '👥', sections: [
    { label: 'Personnel', items: [{ label: 'Dossiers du personnel', model: 'employees' }, { label: 'Organigramme', screen: 'orgchart' }, { label: 'Habilitations & qualifications', model: 'documents', params: 'f_model=employees', app: 'rh' }] },
    { label: 'Absences', items: [{ label: 'Congés & absences', model: 'leaves' }, { label: 'À valider', model: 'leaves', filters: 'a_valider', right: 'validate_leave' }, { label: 'Calendrier des présences', screen: 'attendance' }] },
    { label: 'Développement', items: [{ label: 'Plan de formation', model: 'trainings' }, { label: 'Recrutements', model: 'recruitments' }, { label: 'Candidats', model: 'candidates' }] },
  ] },
  { app: 'paie', label: 'Paie', icon: '🧾', sections: [
    { label: 'Paie du mois', items: [{ label: 'Préparation de la paie', screen: 'payroll' }, { label: 'Éléments variables', model: 'payroll_variables' }, { label: 'Bulletins de paie', model: 'payslips' }, { label: 'Déclarations & échéances', model: 'social_declarations' }] },
    { label: 'Pilotage', items: [{ label: 'Masse salariale & simulations', screen: 'payroll_mass' }, { label: 'Rubriques de cotisations', model: 'payroll_rubrics' }] },
  ] },
  { app: 'ndf', label: 'Notes de frais', icon: '🧳', sections: [
    { label: 'Notes de frais', items: [{ label: 'Notes de frais', model: 'expenses' }, { label: 'À valider', model: 'expenses', filters: 'a_valider', right: 'validate_expense' }, { label: 'Suivi par centre de coût', screen: 'expense_tracking' }] },
  ] },
  { app: 'cdg', label: 'Contrôle de gestion', icon: '📊', sections: [
    { label: 'Budgets', items: [{ label: 'Suivi budgétaire', screen: 'budget' }, { label: 'Budgets', model: 'budgets' }] },
    { label: 'Analytique', items: [{ label: 'Écritures analytiques', model: 'analytic_lines' }, { label: 'Clés de répartition', model: 'allocation_keys' }, { label: 'Rentabilité', screen: 'profitability' }, { label: 'Centres de coût', model: 'cost_centers' }] },
  ] },
  { app: 'crm', label: 'CRM', icon: '🤝', sections: [
    { label: 'Pilotage', items: [{ label: 'Pipeline commercial', screen: 'crm_pipeline' }] },
    { label: 'Prospection', items: [{ label: 'Pistes & prospects', model: 'crm_leads' }, { label: 'Opportunités', model: 'crm_opportunities' }, { label: 'Activités', model: 'crm_activities' }, { label: 'Mes activités à faire', model: 'crm_activities', filters: 'a_faire' }] },
    { label: 'Clients', items: [{ label: 'Clients', model: 'clients', app: 'compta' }, { label: 'Contacts', model: 'crm_contacts' }] },
  ] },
  { app: 'vente', label: 'Ventes', icon: '🛒', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord des ventes', screen: 'sales_dashboard' }] },
    { label: 'Ventes', items: [{ label: 'Devis', model: 'sales_quotes' }, { label: 'Commandes clients', model: 'sales_orders' }, { label: 'Commandes à facturer', model: 'sales_orders', filters: 'a_facturer' }] },
    { label: 'Référentiel', items: [{ label: 'Catalogue des prestations', model: 'services' }] },
  ] },
  { app: 'entrepot', label: 'Entrepôt', icon: '🏬', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord entrepôt', screen: 'wms_dashboard' }] },
    { label: 'Flux', items: [{ label: 'Réceptions', model: 'wms_receipts' }, { label: 'Préparations de commandes', model: 'wms_orders' }, { label: 'À préparer', model: 'wms_orders', filters: 'a_preparer' }] },
    { label: 'Stock', items: [{ label: 'Stock par emplacement', model: 'wms_stock' }, { label: 'Mouvements', model: 'wms_moves' }, { label: 'Articles clients', model: 'wms_products' }] },
    { label: 'Configuration', items: [{ label: 'Entrepôts', model: 'wms_warehouses' }, { label: 'Emplacements', model: 'wms_locations' }] },
  ] },
  { app: 'logistique', label: 'Logistique', icon: '🧭', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord logistique', screen: 'logistics_dashboard' }] },
    { label: 'Expéditions', items: [{ label: 'Expéditions', model: 'shipments' }, { label: 'À planifier', model: 'shipments', filters: 'a_planifier' }, { label: 'Incidents', model: 'shipments', filters: 'incidents' }] },
    { label: 'Partenaires', items: [{ label: 'Transporteurs & affréteurs', model: 'carriers' }] },
    { label: 'Facturation', items: [{ label: 'Facturation logistique', screen: 'logistics_billing' }] },
  ] },
  { app: 'douane', label: 'Douane', icon: '🛃', sections: [
    { label: 'Pilotage', items: [{ label: 'Tableau de bord douane', screen: 'customs_dashboard' }] },
    { label: 'Déclarations', items: [{ label: 'Déclarations en douane', model: 'customs_declarations' }, { label: 'À déposer', model: 'customs_declarations', filters: 'brouillons' }, { label: 'En contrôle', model: 'customs_declarations', filters: 'controle' }, { label: 'Mainlevées à apurer', model: 'customs_declarations', filters: 'a_apurer' }] },
    { label: 'Référentiel', items: [{ label: 'Nomenclature (codes SH / NC)', model: 'hs_codes' }] },
  ] },
  { app: 'tracking', label: 'Tracking', icon: '📍', sections: [
    { label: 'Pilotage', items: [{ label: 'Carte temps réel', screen: 'live_map' }, { label: 'Tour de contrôle', screen: 'tracking_board' }] },
    { label: 'Suivi', items: [{ label: 'Événements de suivi', model: 'shipment_events' }, { label: 'Notifications clients', model: 'tracking_notifications' }, { label: 'Page publique de suivi', screen: 'tracking_public' }] },
    { label: 'Intégrations', items: [{ label: 'API transporteurs', screen: 'tracking_api' }] },
  ] },
  { app: 'admin', label: 'Paramétrage', icon: '⚙️', sections: [
    { label: 'Société', items: [{ label: 'Société & préférences', screen: 'settings' }, { label: 'Champs personnalisés', model: 'custom_fields' }] },
    { label: 'Accès', items: [{ label: 'Utilisateurs & droits', model: 'users' }, { label: 'Matrice des droits', screen: 'rights' }, { label: 'Journal d\'audit', screen: 'audit_log' }] },
    { label: 'Données', items: [{ label: 'Import / reprise de données', screen: 'import' }, { label: 'Sauvegardes', screen: 'backups' }, { label: 'Boîte d\'envoi', model: 'outbox' }, { label: 'API & intégrations', screen: 'api' }] },
  ] },
];
const SELF = { app: 'self', label: 'Libre-service', icon: '🙋', sections: [{ label: 'Mes demandes', items: [{ label: 'Mes congés & absences', model: 'leaves', self: 1 }, { label: 'Mes notes de frais', model: 'expenses', self: 1 }] }] };

// Écrans spécifiques : application et niveau requis
const SCREENS = {};
for (const a of MENU) for (const s of a.sections) for (const it of s.items) if (it.screen) SCREENS[it.screen] = { app: it.app || a.app, mode: it.mode || 'r', right: it.right };
SCREENS.import = { app: 'admin', mode: 'w' };

function allowedItem(role, appKey, it) {
  if (it.right && !R.has(role, it.right)) return false;
  const app = it.app || appKey;
  return R.can(role, app, it.mode || 'r');
}
function menuFor(user) {
  const out = [];
  for (const a of MENU) {
    if (!R.can(user.role, a.app, 'r')) continue;
    const sections = a.sections.map(s => ({ label: s.label, items: s.items.filter(it => allowedItem(user.role, a.app, it)) })).filter(s => s.items.length);
    if (sections.length) out.push({ app: a.app, label: a.label, icon: a.icon, sections });
  }
  if (user.employee_id && user.role !== 'conducteur') out.push(SELF);
  return out;
}
function screenAllowed(role, screen) {
  const s = SCREENS[screen];
  if (!s) return false;
  if (s.right && !R.has(role, s.right)) return false;
  return R.can(role, s.app, s.mode);
}

module.exports = { MENU, menuFor, screenAllowed, SCREENS };
