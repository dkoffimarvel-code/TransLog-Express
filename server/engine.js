'use strict';
// Moteur générique : listes (recherche, filtres, regroupements, tri, pagination), fiches, actions, droits, historique.
const db = require('./lib/db');
const S = require('./schema');
const R = require('./rights');
const C = require('./core');
const { UserError } = C;

const hooks = {};
function register(model, h) {
  const cur = hooks[model] || (hooks[model] = { actions: {} });
  for (const [k, v] of Object.entries(h)) {
    if (k === 'actions') Object.assign(cur.actions, v);
    else if (cur[k] && typeof v === 'function') { const prev = cur[k]; cur[k] = (...a) => { prev(...a); return v(...a); }; }
    else cur[k] = v;
  }
}
const H = m => hooks[m] || { actions: {} };

function meta(model) { const m = S[model]; if (!m) throw new UserError('Objet inconnu : ' + model, 404); return m; }

// ───────── Droits ─────────
// Libre-service : un profil sans droit d'écriture sur l'application ne voit / ne modifie que ses propres enregistrements
function isSelf(ctx, model) {
  return !ctx.system && R.SELF_MODELS.includes(model) && !R.can(ctx.user.role, S[model].app, 'r') && !!ctx.user.employee_id;
}
function selfWriter(ctx, model) { return !ctx.system && R.SELF_MODELS.includes(model) && !R.can(ctx.user.role, S[model].app, 'w') && !!ctx.user.employee_id; }
function canRead(ctx, model) { const m = meta(model); return ctx.system || R.can(ctx.user.role, m.app, 'r') || isSelf(ctx, model); }
function canWrite(ctx, model) { const m = meta(model); if (m.readonly && !ctx.system) return false; return ctx.system || R.can(ctx.user.role, m.app, 'w') || selfWriter(ctx, model); }
function ownsRecord(ctx, model, rec) { return !selfWriter(ctx, model) || (rec && rec[S[model].own] === ctx.user.employee_id); }
function assertRead(ctx, model) { if (!canRead(ctx, model)) throw new UserError('Accès non autorisé à ce module.', 403); }
function assertWrite(ctx, model) { if (!canWrite(ctx, model)) throw new UserError('Accès non autorisé à ce module.', 403); }
function scopeWhere(ctx, model) {
  if (ctx.system) return null;
  if (isSelf(ctx, model)) { const own = S[model].own; return { sql: `"${model}"."${own}" = ?`, params: [ctx.user.employee_id || -1] }; }
  return null;
}

// ───────── Champs personnalisés ─────────
function customFields(model) { return db.tableExists('custom_fields') ? db.all('SELECT * FROM custom_fields WHERE model=? ORDER BY id', model) : []; }
function allFields(model) {
  const m = meta(model);
  return m.fields.concat(customFields(model).map(cf => ({ name: 'x_' + cf.name, label: cf.label, type: cf.type, custom: 1, inList: !!cf.in_list, req: !!cf.required,
    options: cf.type === 'sel' ? String(cf.options || '').split(';').map(s => s.trim()).filter(Boolean).map(o => [o, o]) : undefined })));
}
function colExpr(model, fname) {
  if (fname.startsWith('x_')) return `(NULLIF("${model}".custom, '')::jsonb ->> '${fname.slice(2).replace(/[^a-zA-Z0-9_]/g, '')}')`;
  if (!S[model].fieldMap[fname] || S[model].fieldMap[fname].virtual) {
    if (['id', 'created_at', 'updated_at'].includes(fname)) return `"${model}"."${fname}"`;
    throw new UserError('Champ inconnu : ' + fname);
  }
  return `"${model}"."${fname}"`;
}

// ───────── Conversion des valeurs saisies ─────────
function parseNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/\s| |€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(s);
  if (Number.isNaN(n)) throw new UserError(`Nombre invalide : « ${v} »`);
  return n;
}
function parseDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  throw new UserError(`Date invalide : « ${v} » (format JJ/MM/AAAA)`);
}
function coerce(f, v) {
  if (v === undefined) return undefined;
  switch (f.type) {
    case 'int': case 'ref': { const n = parseNum(v); return n === null ? null : Math.round(n); }
    case 'num': case 'money': return parseNum(v);
    case 'bool': return v === true || v === 1 || v === '1' || /^(oui|true|vrai|x)$/i.test(String(v)) ? 1 : 0;
    case 'date': return parseDate(v);
    case 'enc': return v === '' || v === null ? null : C.encrypt(String(v).trim());
    case 'json': return typeof v === 'string' ? v : JSON.stringify(v);
    default: { if (v === null) return null; let s = String(v); if (f.upper) s = s.toUpperCase().replace(/\s+/g, '-').replace(/-+/g, '-'); return s; }
  }
}

function resolveRefInput(f, v) {
  // Accepte un id ou un libellé (import CSV : « nom d'un enregistrement lié »)
  if (v === null || v === undefined || v === '') return v === undefined ? undefined : null;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) return Number(v);
  const rm = S[f.ref];
  const cols = [rm.title, ...(rm.search || []), rm.importKey].filter(Boolean).filter((c, i, a) => a.indexOf(c) === i);
  for (const c of cols) { const r = db.one(`SELECT id FROM "${f.ref}" WHERE LOWER(CAST("${c}" AS TEXT)) = LOWER(?)`, String(v).trim()); if (r) return r.id; }
  throw new UserError(`${f.label} : « ${v} » introuvable`);
}

function sanitize(ctx, model, data, old) {
  const m = meta(model);
  const out = {};
  const custom = old && old.custom ? JSON.parse(old.custom) : {};
  let customChanged = false;
  for (const f of allFields(model)) {
    if (!(f.name in data)) continue;
    if (f.custom) { custom[f.name.slice(2)] = coerce(f, data[f.name]); customChanged = true; continue; }
    if (f.ro && !ctx.system) continue;
    if (f.virtual) continue;
    if (m.lockStatus && f.name === (m.status || 'status') && old && !ctx.system && ctx.user.role !== 'admin') continue;
    if (f.writeonly && (data[f.name] === '' || data[f.name] == null)) continue;
    if (f.type === 'enc' && typeof data[f.name] === 'string' && data[f.name].startsWith('••••')) continue; // valeur masquée renvoyée telle quelle
    let v = f.type === 'ref' ? resolveRefInput(f, data[f.name]) : coerce(f, data[f.name]);
    if (f.type === 'sel' && v != null && v !== '' && f.options && !f.options.some(o => o[0] === v)) {
      const byLabel = f.options.find(o => String(o[1]).toLowerCase() === String(v).toLowerCase());
      if (byLabel) v = byLabel[0]; else throw new UserError(`${f.label} : valeur « ${v} » non autorisée`);
    }
    out[f.name] = v;
  }
  if (customChanged) out.custom = JSON.stringify(custom);
  return out;
}

function validate(model, rec, id) {
  for (const f of allFields(model)) {
    const v = f.custom ? (rec.custom ? JSON.parse(rec.custom)[f.name.slice(2)] : null) : rec[f.name];
    if (f.req && (v === null || v === undefined || v === '')) throw new UserError(`Le champ « ${f.label} » est obligatoire.`);
    if (f.unique && v != null && v !== '') {
      const dup = db.one(`SELECT id FROM "${model}" WHERE LOWER(CAST("${f.name}" AS TEXT)) = LOWER(?) AND id <> ?`, v, id || 0);
      if (dup) throw new UserError(`${f.label} « ${v} » existe déjà.`);
    }
  }
}

// ───────── Présentation ─────────
function titleOf(model, rec) {
  if (!rec) return '';
  const m = S[model];
  if (model === 'maintenance_plans') return `${rec.operation}`;
  if (model === 'documents') return `${(m.fieldMap.kind.options.find(o => o[0] === rec.kind) || [, rec.kind])[1]} ${rec.record_name || ''}`.trim();
  const t = rec[m.title];
  if (m.fieldMap[m.title] && m.fieldMap[m.title].type === 'ref') return nameOf(m.fieldMap[m.title].ref, t);
  return t == null ? `#${rec.id}` : String(t);
}
const nameCache = new Map();
function nameOf(model, id) {
  if (!id) return '';
  const r = db.get(model, id);
  return r ? titleOf(model, r) : `#${id}`;
}
function present(ctx, model, rows, { decorate = true } = {}) {
  const fields = allFields(model);
  const refs = fields.filter(f => f.type === 'ref');
  const sensitive = ctx.system || R.has(ctx.user.role, 'sensitive');
  const ids = {};
  for (const f of refs) for (const r of rows) if (r[f.name]) (ids[f.ref] = ids[f.ref] || new Set()).add(r[f.name]);
  const names = {};
  for (const [rm, set] of Object.entries(ids)) {
    names[rm] = {};
    const arr = [...set];
    for (let i = 0; i < arr.length; i += 500) {
      const chunk = arr.slice(i, i + 500);
      for (const r of db.all(`SELECT * FROM "${rm}" WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) names[rm][r.id] = titleOf(rm, r);
    }
  }
  return rows.map(r => {
    const o = { ...r };
    if (o.custom) { try { for (const [k, v] of Object.entries(JSON.parse(o.custom))) o['x_' + k] = v; } catch { /* */ } }
    delete o.custom;
    for (const f of refs) if (o[f.name]) o[f.name + '__name'] = (names[f.ref] || {})[o[f.name]] || `#${o[f.name]}`;
    for (const f of fields) {
      if (f.type === 'enc' && o[f.name]) o[f.name] = sensitive ? C.decrypt(o[f.name]) : C.mask(C.decrypt(o[f.name]));
      if (f.writeonly || f.secret) delete o[f.name];
    }
    if (model === 'users') { delete o.password_hash; delete o.api_token; }
    if (decorate && H(model).decorate) H(model).decorate(o, ctx);
    return o;
  });
}

// ───────── Liste ─────────
const OPS = { eq: '=', ne: '<>', gt: '>', lt: '<', ge: '>=', le: '<=', gte: '>=', lte: '<=' };
function buildWhere(ctx, model, p) {
  const m = meta(model);
  const where = [];
  const params = [];
  const sc = scopeWhere(ctx, model);
  if (sc) { where.push(sc.sql); params.push(...sc.params); }
  if (p.q) {
    const cols = (m.search || [m.title]).filter(c => m.fieldMap[c] && !m.fieldMap[c].virtual);
    const parts = cols.map(c => {
      const f = m.fieldMap[c];
      if (f.type === 'ref') return `"${model}"."${c}" IN (SELECT id FROM "${f.ref}" WHERE CAST("${S[f.ref].title}" AS TEXT) ILIKE ?)`;
      return `CAST("${model}"."${c}" AS TEXT) ILIKE ?`;
    });
    // recherche aussi dans le libellé des liens principaux
    where.push('(' + parts.join(' OR ') + ')');
    for (let i = 0; i < parts.length; i++) params.push(`%${p.q}%`);
  }
  for (const key of String(p.filters || '').split(',').filter(Boolean)) {
    const fl = m.filters[key];
    if (fl) where.push(`(${fl.where})`);
  }
  for (const [k, v] of Object.entries(p)) {
    if (!k.startsWith('f_') || v === '' || v === undefined) continue;
    const fname = k.slice(2);
    if (v === 'null') { where.push(`${colExpr(model, fname)} IS NULL`); continue; }
    where.push(`${colExpr(model, fname)} = ?`); params.push(v);
  }
  if (p.cond) {
    const conds = typeof p.cond === 'string' ? JSON.parse(p.cond) : p.cond;
    for (const c of conds) {
      const ex = colExpr(model, c.field);
      if (c.op === 'like') { where.push(`CAST(${ex} AS TEXT) ILIKE ?`); params.push(`%${c.value}%`); }
      else if (c.op === 'null') where.push(`(${ex} IS NULL OR CAST(${ex} AS TEXT) = '')`);
      else if (c.op === 'notnull') where.push(`(${ex} IS NOT NULL AND CAST(${ex} AS TEXT) <> '')`);
      else if (OPS[c.op]) { where.push(`${ex} ${OPS[c.op]} ?`); params.push(c.value); }
    }
  }
  if (p.parent_fk && p.parent_id) { where.push(`${colExpr(model, p.parent_fk)} = ?`); params.push(p.parent_id); }
  if (p.extra_where) where.push(p.extra_where);
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

function list(ctx, model, p = {}) {
  assertRead(ctx, model);
  const m = meta(model);
  const { sql: w, params } = buildWhere(ctx, model, p);
  const total = db.val(`SELECT COUNT(*) FROM "${model}" ${w}`, ...params);
  let order = m.defaultSort ? m.defaultSort.split(',').map(s => `"${model}".${s.trim()}`).join(', ') : `"${model}".id DESC`;
  if (p.sort) {
    const [f, dir] = String(p.sort).split(':');
    order = `${colExpr(model, f)} ${dir === 'desc' ? 'DESC' : 'ASC'}`;
  }
  const limit = Math.min(Number(p.limit) || 80, p.export ? 100000 : 5000);
  const offset = Number(p.offset) || 0;
  let groups = null;
  if (p.group) {
    const ex = colExpr(model, p.group);
    const f = allFields(model).find(x => x.name === p.group);
    const sums = m.fields.filter(x => x.type === 'money' && !x.virtual).slice(0, 3);
    const g = db.all(`SELECT ${ex} AS k, COUNT(*) AS n ${sums.map(s => `, SUM("${model}"."${s.name}") AS "${s.name}"`).join('')} FROM "${model}" ${w} GROUP BY ${ex} ORDER BY n DESC`, ...params);
    groups = g.map(x => ({ key: x.k, count: x.n, label: groupLabel(f, x.k), sums: Object.fromEntries(sums.map(s => [s.name, C.r2(x[s.name])])) }));
  }
  const rows = db.all(`SELECT "${model}".* FROM "${model}" ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, limit, offset);
  return { total, rows: present(ctx, model, rows), groups };
}
function groupLabel(f, k) {
  if (k === null || k === undefined || k === '') return '(non renseigné)';
  if (!f) return String(k);
  if (f.type === 'ref') return nameOf(f.ref, k);
  if (f.type === 'sel' && f.options) return (f.options.find(o => o[0] === k) || [k, k])[1];
  if (f.type === 'bool') return k ? 'Oui' : 'Non';
  return String(k);
}

// ───────── Fiche ─────────
function read(ctx, model, id, { raw = false } = {}) {
  assertRead(ctx, model);
  const sc = scopeWhere(ctx, model);
  const rec = db.get(model, id);
  if (!rec) throw new UserError('Enregistrement introuvable.', 404);
  if (sc && rec[S[model].own] !== ctx.user.employee_id) throw new UserError('Accès non autorisé à cet enregistrement.', 403);
  if (raw) return rec;
  const [o] = present(ctx, model, [rec]);
  o._title = titleOf(model, rec);
  o._actions = availableActions(ctx, model, rec);
  o._canWrite = canWrite(ctx, model) && !(H(model).locked && H(model).locked(rec));
  return o;
}

function availableActions(ctx, model, rec) {
  const acts = H(model).actions || {};
  const out = [];
  for (const [name, a] of Object.entries(acts)) {
    if (a.hidden) continue;
    if (a.when && !a.when(rec, ctx)) continue;
    if (!actionAllowed(ctx, model, a, rec)) continue;
    out.push({ name, label: a.label, confirm: a.confirm, params: a.params, primary: a.primary, danger: a.danger });
  }
  return out;
}
function actionAllowed(ctx, model, a, rec) {
  if (ctx.system) return true;
  if (a.right && !R.has(ctx.user.role, a.right)) return false;
  if (a.roles && !a.roles.includes(ctx.user.role)) return false;
  if (a.allowed && !a.allowed(rec, ctx)) return false;
  if (!a.right && !a.roles && !canWrite(ctx, model)) return false;
  if (!a.right && !a.roles && rec && !ownsRecord(ctx, model, rec)) return false;
  if (a.right && !canRead(ctx, model)) return false;
  return true;
}

function diffLog(model, old, upd) {
  const parts = [];
  for (const [k, v] of Object.entries(upd)) {
    const f = allFields(model).find(x => x.name === k);
    if (!f || k === 'custom') continue;
    if (String(old[k] ?? '') === String(v ?? '')) continue;
    if (f.type === 'enc') { parts.push(`${f.label} modifié`); continue; }
    parts.push(`${f.label} : ${groupLabel(f, old[k])} → ${groupLabel(f, v)}`);
  }
  if (upd.custom && upd.custom !== old.custom) parts.push('Champs personnalisés modifiés');
  return parts.join(' ; ');
}

function create(ctx, model, data, opts = {}) {
  assertWrite(ctx, model);
  const m = meta(model);
  return db.tx(() => {
    let rec = sanitize(ctx, model, data, null);
    for (const f of m.fields) if (rec[f.name] === undefined && f.def !== undefined) rec[f.name] = f.def;
    if (selfWriter(ctx, model)) rec[m.own] = ctx.user.employee_id;
    if (m.refPrefix && !rec.ref) rec.ref = C.nextRef(m.refPrefix);
    rec.created_at = C.nowIso(); rec.updated_at = rec.created_at; rec.created_by = ctx.user ? ctx.user.id : null;
    if (H(model).beforeSave) H(model).beforeSave(rec, null, ctx);
    validate(model, rec, 0);
    const id = db.insert(model, rec);
    rec.id = id;
    if (!opts.silent) {
      C.activity(model, id, `${m.label} créé(e)`, ctx, 'log');
      C.audit(ctx, 'création', model, id, titleOf(model, rec));
    }
    if (H(model).afterSave) H(model).afterSave(db.get(model, id), null, ctx);
    return id;
  });
}

function update(ctx, model, id, data, opts = {}) {
  assertWrite(ctx, model);
  return db.tx(() => {
    const old = read(ctx, model, id, { raw: true });
    if (!ownsRecord(ctx, model, old)) throw new UserError('Vous ne pouvez modifier que vos propres enregistrements.', 403);
    if (!ctx.system && H(model).locked && H(model).locked(old)) throw new UserError('Document validé ou comptabilisé : modification impossible.');
    if (selfWriter(ctx, model) && data[S[model].own] !== undefined) data = { ...data, [S[model].own]: ctx.user.employee_id };
    const upd = sanitize(ctx, model, data, old);
    const merged = { ...old, ...upd };
    if (H(model).beforeSave) H(model).beforeSave(merged, old, ctx);
    for (const k of Object.keys(merged)) if (!(k in upd) && merged[k] !== old[k]) upd[k] = merged[k];
    validate(model, merged, id);
    upd.updated_at = C.nowIso();
    db.update(model, id, upd);
    const d = diffLog(model, old, upd);
    if (d && !opts.silent) { C.activity(model, id, d, ctx, 'change'); C.audit(ctx, 'modification', model, id, d); }
    if (H(model).afterSave) H(model).afterSave(db.get(model, id), old, ctx);
    return id;
  });
}

function remove(ctx, model, id) {
  assertWrite(ctx, model);
  return db.tx(() => {
    const old = read(ctx, model, id, { raw: true });
    if (!ownsRecord(ctx, model, old)) throw new UserError('Vous ne pouvez supprimer que vos propres enregistrements.', 403);
    if (!ctx.system && H(model).locked && H(model).locked(old)) throw new UserError('Suppression impossible sur un document comptabilisé : passer par un avoir ou une contre-passation.');
    if (H(model).beforeDelete) H(model).beforeDelete(old, ctx);
    db.run(`DELETE FROM "${model}" WHERE id=?`, id);
    for (const ch of meta(model).children) if (S[ch.model] && S[ch.model].parent === model) db.run(`DELETE FROM "${ch.model}" WHERE "${ch.fk}"=?`, id);
    if (H(model).afterDelete) H(model).afterDelete(old, ctx);
    C.audit(ctx, 'suppression', model, id, titleOf(model, old));
    return true;
  });
}

function action(ctx, model, id, name, params = {}) {
  const a = (H(model).actions || {})[name];
  if (!a) throw new UserError('Action inconnue : ' + name, 404);
  const rec = read(ctx, model, id, { raw: true });
  if (!actionAllowed(ctx, model, a, rec)) throw new UserError('Action non autorisée pour votre profil.', 403);
  if (a.when && !a.when(rec, ctx)) throw new UserError(`Action « ${a.label} » impossible dans l'état actuel du document.`);
  return db.tx(() => {
    const res = a.run(rec, ctx, params) || {};
    C.activity(model, id, res.log || `Action : ${a.label}${res.message ? ' — ' + res.message : ''}`, ctx, 'action');
    C.audit(ctx, 'action', model, id, `${a.label}${res.message ? ' — ' + res.message : ''}`);
    return { ok: true, message: res.message || `${a.label} : effectué.`, open: res.open, data: res.data };
  });
}

// Contexte système pour les traitements internes
const SYSTEM = { system: true, user: { id: 0, login: 'système', name: 'KODE', role: 'admin' }, ip: '' };
const sys = (ctx) => ({ ...SYSTEM, user: ctx && ctx.user ? ctx.user : SYSTEM.user, ip: ctx ? ctx.ip : '' });

module.exports = { selfWriter, ownsRecord, register, hooks, H, meta, list, read, create, update, remove, action, availableActions, canRead, canWrite, assertRead, assertWrite, present, titleOf, nameOf, allFields, customFields, groupLabel, parseNum, parseDate, SYSTEM, sys, isSelf };
