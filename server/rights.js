'use strict';
// Matrice des droits par profil : lecture (r) ou écriture (w) par application, droits spéciaux.
const APPS = {
  flotte: 'Parc automobile', achats: 'Achats & Stock', compta: 'Comptabilité & Finance', immo: 'Immobilisations',
  engins: 'Maintenance des engins', rh: 'Ressources humaines', paie: 'Paie', ndf: 'Notes de frais', cdg: 'Contrôle de gestion',
  crm: 'CRM', vente: 'Ventes', entrepot: 'Entrepôt', logistique: 'Logistique', douane: 'Douane', tracking: 'Tracking', admin: 'Paramétrage',
};

const MATRIX = {
  admin: { douane: 'w', tracking: 'w', flotte: 'w', achats: 'w', compta: 'w', immo: 'w', engins: 'w', rh: 'w', paie: 'w', ndf: 'w', cdg: 'w', crm: 'w', vente: 'w', entrepot: 'w', logistique: 'w', admin: 'w' },
  direction: { douane: 'r', tracking: 'r', flotte: 'r', achats: 'r', compta: 'r', immo: 'r', engins: 'r', rh: 'r', paie: 'r', ndf: 'r', cdg: 'r', crm: 'r', vente: 'r', entrepot: 'r', logistique: 'r' },
  exploitation: { douane: 'r', tracking: 'w', flotte: 'w', engins: 'r', rh: 'r', ndf: 'r', logistique: 'w', entrepot: 'r', vente: 'r' },
  atelier: { flotte: 'w', engins: 'w', achats: 'w' },
  achats: { achats: 'w', flotte: 'r' },
  compta: { douane: 'r', tracking: 'r', compta: 'w', immo: 'w', achats: 'r', paie: 'r', ndf: 'r', cdg: 'r', flotte: 'r', rh: 'r', engins: 'r', vente: 'r', logistique: 'r', entrepot: 'r' },
  rh: { rh: 'w', paie: 'w', ndf: 'w', flotte: 'r' },
  controle: { douane: 'r', tracking: 'r', cdg: 'w', compta: 'r', flotte: 'r', achats: 'r', immo: 'r', engins: 'r', ndf: 'r', paie: 'r', rh: 'r', crm: 'r', vente: 'r', entrepot: 'r', logistique: 'r' },
  commercial: { douane: 'r', tracking: 'r', crm: 'w', vente: 'w', compta: 'r', flotte: 'r', logistique: 'r', entrepot: 'r' },
  logisticien: { douane: 'w', tracking: 'w', entrepot: 'w', logistique: 'w', vente: 'r', flotte: 'r', crm: 'r' },
  declarant: { douane: 'w', tracking: 'r', logistique: 'r', entrepot: 'r', vente: 'r', crm: 'r' },
  conducteur: {},
  employe: {},
};

// Droits spéciaux (validation, données sensibles…)
const SPECIAL = {
  sensitive: ['admin', 'direction', 'rh', 'compta'],
  validate_po: ['admin', 'direction'],
  validate_po_high: ['direction'],
  validate_expense: ['admin', 'direction', 'rh', 'compta', 'exploitation'],
  validate_expense_over: ['admin', 'direction', 'rh', 'compta'],
  reimburse: ['admin', 'direction', 'compta'],
  validate_leave: ['admin', 'direction', 'rh', 'exploitation'],
  validate_supplier_invoice: ['admin', 'compta'],
  plan_tours: ['admin', 'exploitation', 'atelier'],
  bill_logistics: ['admin', 'compta', 'logisticien'],
  bill_customs: ['admin', 'compta', 'logisticien', 'declarant'],
  carrier_tokens: ['admin', 'logisticien'],
  self_service: ['admin', 'direction', 'exploitation', 'atelier', 'achats', 'compta', 'rh', 'controle', 'commercial', 'logisticien', 'declarant', 'employe', 'conducteur'],
};

// Objets accessibles en libre-service (données de l'utilisateur seulement)
const SELF_MODELS = ['leaves', 'expenses'];

function level(role, app) { return (MATRIX[role] || {})[app] || null; }
function can(role, app, mode = 'r') {
  const l = level(role, app);
  if (!l) return false;
  return mode === 'r' ? true : l === 'w';
}
function has(role, right) { return (SPECIAL[right] || []).includes(role); }

module.exports = { APPS, MATRIX, SPECIAL, SELF_MODELS, level, can, has };
