'use strict';
// Administration : utilisateurs, champs personnalisés, sauvegardes, import / export, OpenAPI.
const fs = require('fs');
const path = require('path');
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const S = require('../schema');
const A = require('../auth');
const { UserError } = C;

E.register('users', {
  beforeSave(rec, old) {
    if (rec.password) { if (String(rec.password).length < 6) throw new UserError('Mot de passe : 6 caractères minimum.'); rec.password_hash = A.hash(rec.password); }
    rec.password = null;
    if (!old && !rec.password_hash) throw new UserError('Définir un mot de passe pour le nouvel utilisateur.');
    if (['employe', 'conducteur'].includes(rec.role) && !rec.employee_id && !rec.driver_id) throw new UserError('Un employé lié est obligatoire pour le libre-service et le mobile.');
    if (rec.role === 'conducteur' && !rec.driver_id && rec.employee_id) { const d = db.one('SELECT id FROM drivers WHERE employee_id=?', rec.employee_id); if (d) rec.driver_id = d.id; }
    if (rec.driver_id && !rec.employee_id) rec.employee_id = (db.get('drivers', rec.driver_id) || {}).employee_id;
  },
  afterSave(rec, old) { if (old && old.active && !rec.active) db.run('DELETE FROM sessions WHERE user_id=?', rec.id); },
  beforeDelete() { throw new UserError('On ne supprime pas un compte : le désactiver pour garder l\'historique.'); },
  actions: { api_token: { label: 'Générer un jeton d\'API', roles: ['admin'], run(u) { const t = A.newApiToken(u.id); return { message: `Jeton d'API : ${t} (à conserver, il ne sera plus affiché)`, data: { token: t } }; } } },
});
E.register('custom_fields', {
  beforeSave(rec) {
    if (!S[rec.model]) throw new UserError(`Objet inconnu : ${rec.model} (ex. vehicles, drivers, employees…)`);
    rec.name = String(rec.name || rec.label).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!rec.name) throw new UserError('Nom technique invalide');
  },
});

// ───────── Sauvegardes ─────────
function backupDir() { const d = path.join(db.dataDir(), 'backups'); fs.mkdirSync(d, { recursive: true }); return d; }
function backupNow(kind = 'manuelle', ctx) {
  const name = `translog-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${kind}.dump`;
  const file = path.join(backupDir(), name);
  // pg_dump : instantané cohérent pris à chaud, sans interrompre l'application
  const r = require('child_process').spawnSync(process.env.KODE_PG_DUMP || 'pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', file, db.url()], { encoding: 'utf8', timeout: 600000 });
  if (r.error) throw new UserError(r.error.code === 'ENOENT' ? 'pg_dump introuvable : installez le client PostgreSQL (paquet postgresql-client) sur le serveur.' : 'Sauvegarde impossible : ' + r.error.message);
  if (r.status !== 0) { try { fs.unlinkSync(file); } catch (e) { /* */ } throw new UserError('Sauvegarde impossible : ' + String(r.stderr || '').trim().slice(0, 300)); }
  rotate();
  if (ctx) C.audit(ctx, 'sauvegarde', null, null, name);
  return { name, size: fs.statSync(file).size };
}
function rotate() {
  const keep = Number(process.env.KODE_BACKUP_KEEP) || 14;
  const files = listBackups();
  for (const f of files.slice(keep)) fs.unlinkSync(path.join(backupDir(), f.name));
}
function listBackups() {
  return fs.readdirSync(backupDir()).filter(f => f.endsWith('.dump')).map(f => { const st = fs.statSync(path.join(backupDir(), f)); return { name: f, size: st.size, date: st.mtime.toISOString() }; }).sort((a, b) => b.date.localeCompare(a.date) || b.name.localeCompare(a.name));
}
function backupPath(name) { if (!/^[\w.-]+\.dump$/.test(name)) throw new UserError('Nom de fichier invalide'); const f = path.join(backupDir(), name); if (!fs.existsSync(f)) throw new UserError('Sauvegarde introuvable', 404); return f; }
function dailyBackupIfNeeded() {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const has = listBackups().some(b => b.name.includes('-auto') && b.name.replace(/-/g, '').includes(today));
  if (!has) backupNow('auto');
}

// ───────── Import CSV ─────────
function importColumns(model) {
  const m = E.meta(model);
  return E.allFields(model).filter(f => !f.ro && !f.virtual && !f.hidden && f.type !== 'sig' && f.type !== 'json' && !f.writeonly).map(f => ({
    name: f.name, label: f.label, required: !!f.req, key: m.importKey === f.name,
    content: f.type === 'ref' ? `Nom d'un enregistrement lié (${S[f.ref].label})` : f.type === 'date' ? 'Date JJ/MM/AAAA' : f.type === 'bool' ? 'Oui / Non' : f.type === 'sel' ? `Valeur de la liste : ${f.options.map(o => o[1]).join(', ')}` : ['int', 'num', 'money'].includes(f.type) ? 'Nombre (format 1 234,56 accepté)' : 'Texte',
  }));
}
function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); if (row.some(c => c !== '')) rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some(c => c !== '')) rows.push(row); }
  return rows;
}
function importCsv(ctx, model, text) {
  E.assertWrite(ctx, model);
  const m = E.meta(model);
  const rows = parseCsv(text);
  if (!rows.length) throw new UserError('Fichier vide');
  const cols = importColumns(model);
  const header = rows[0].map(h => h.trim());
  const map = header.map(h => cols.find(c => c.label.toLowerCase() === h.toLowerCase() || c.name.toLowerCase() === h.toLowerCase()));
  const ignored = header.filter((h, i) => !map[i]);
  const exportOnly = new Set(E.allFields(model).filter(f => f.ro || f.virtual).map(f => f.label.toLowerCase()));
  let created = 0, updated = 0; const errors = [];
  const key = m.importKey;
  for (let i = 1; i < rows.length; i++) {
    const data = {};
    rows[i].forEach((v, j) => { if (map[j]) data[map[j].name] = v.trim() === '' ? null : v.trim(); });
    try {
      let existing = null;
      if (key && data[key]) existing = db.one(`SELECT id FROM "${model}" WHERE LOWER(CAST("${key}" AS TEXT)) = LOWER(?)`, m.fieldMap[key] && m.fieldMap[key].upper ? String(data[key]).toUpperCase() : data[key]);
      if (!existing && data.id) existing = db.get(model, data.id);
      if (existing) { for (const k of Object.keys(data)) if (data[k] === null && !cols.find(c => c.name === k).required) delete data[k]; E.update(ctx, model, existing.id, data, { silent: true }); updated++; }
      else { E.create(ctx, model, data, { silent: true }); created++; }
    } catch (e) { errors.push({ line: i + 1, error: e.message }); }
  }
  C.audit(ctx, 'import', model, null, `${created} créé(s), ${updated} mis à jour, ${errors.length} erreur(s)`);
  return { created, updated, errors, ignored: ignored.filter(h => h.toLowerCase() !== 'id' && !exportOnly.has(h.toLowerCase())), message: `${created} créé(s), ${updated} mis à jour${errors.length ? `, ${errors.length} ligne(s) en erreur` : ''}` };
}

// ───────── OpenAPI ─────────
function openapi() {
  const typeOf = f => (['int', 'ref', 'bool'].includes(f.type) ? { type: 'integer' } : ['num', 'money'].includes(f.type) ? { type: 'number' } : f.type === 'date' ? { type: 'string', format: 'date' } : f.type === 'sel' ? { type: 'string', enum: f.options.map(o => o[0]) } : { type: 'string' });
  const paths = {}; const schemas = {};
  for (const m of Object.values(S)) {
    schemas[m.name] = { type: 'object', description: m.plural, properties: { id: { type: 'integer', readOnly: true }, ...Object.fromEntries(m.fields.filter(f => !f.hidden).map(f => [f.name, { ...typeOf(f), description: f.label, ...(f.ro ? { readOnly: true } : {}) }])) } };
    const ref = { $ref: `#/components/schemas/${m.name}` };
    paths[`/api/m/${m.name}`] = {
      get: { tags: [m.plural], summary: `Lister — ${m.plural}`, parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }, { name: 'offset', in: 'query', schema: { type: 'integer' } }, { name: 'q', in: 'query', schema: { type: 'string' } }, { name: 'sort', in: 'query', schema: { type: 'string' }, description: 'champ:asc|desc' }, { name: 'filters', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'Liste paginée', content: { 'application/json': { schema: { type: 'object', properties: { total: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' }, rows: { type: 'array', items: ref } } } } } } } },
      ...(m.readonly ? {} : { post: { tags: [m.plural], summary: `Créer — ${m.label}`, requestBody: { content: { 'application/json': { schema: ref } } }, responses: { 201: { description: 'Créé' } } } }),
    };
    paths[`/api/m/${m.name}/{id}`] = {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
      get: { tags: [m.plural], summary: `Lire — ${m.label}`, responses: { 200: { description: 'Enregistrement', content: { 'application/json': { schema: ref } } }, 404: { description: 'Introuvable' } } },
      ...(m.readonly ? {} : { put: { tags: [m.plural], summary: `Modifier — ${m.label}`, requestBody: { content: { 'application/json': { schema: ref } } }, responses: { 200: { description: 'Modifié' } } }, delete: { tags: [m.plural], summary: `Supprimer — ${m.label}`, responses: { 200: { description: 'Supprimé' } } } }),
    };
  }
  paths['/api/telematics/ingest'] = { post: { tags: ['Télématique'], summary: 'Ingestion des positions et événements des boîtiers', security: [{ telematics: [] }], requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { positions: { type: 'array', items: { type: 'object', properties: { box: { type: 'string' }, lat: { type: 'number' }, lng: { type: 'number' }, speed: { type: 'number' }, ts: { type: 'string' }, event: { type: 'string', enum: ['harsh_brake', 'idle'] } } } } } } } } }, responses: { 200: { description: 'Positions acceptées' }, 401: { description: 'Jeton absent ou invalide' } } } };
  paths['/api/accounting/fec'] = { get: { tags: ['Exports réglementaires'], summary: 'Fichier des écritures comptables', parameters: [{ name: 'year', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'FEC' } } } };
  paths['/api/payroll/dsn'] = { get: { tags: ['Exports réglementaires'], summary: 'Déclaration sociale nominative', parameters: [{ name: 'period', in: 'query', schema: { type: 'string' } }], responses: { 200: { description: 'DSN' } } } };
  return { openapi: '3.0.3', info: { title: `${C.settings().company_name} — API KODE ERP`, version: '1.0.0', description: 'Chaque objet est accessible en lecture et en écriture dans la limite des droits du compte utilisé (en-tête Authorization: Bearer <jeton>).' }, servers: [{ url: '/' }], security: [{ bearer: [] }], components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' }, telematics: { type: 'apiKey', in: 'header', name: 'X-Telematics-Token' } }, schemas }, paths };
}

module.exports = { backupNow, listBackups, backupPath, dailyBackupIfNeeded, importColumns, importCsv, parseCsv, openapi };
