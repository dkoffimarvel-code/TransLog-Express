'use strict';
// Application HTTP (API REST + interface web + application mobile).
const path = require('path');
const express = require('express');
const db = require('./lib/db');
const C = require('./core');
const E = require('./engine');
const S = require('./schema');
const R = require('./rights');
const A = require('./auth');
const M = require('./menu');
require('./modules/fleet'); require('./modules/purchase'); require('./modules/accounting'); require('./modules/assets');
require('./modules/hr'); require('./modules/control'); require('./modules/admin');
const COM = require('./modules/commerce'), LOG = require('./modules/logistics'), CUS = require('./modules/customs'), TRK = require('./modules/tracking'), GEO = require('./modules/geoloc');
const EXT = [COM, LOG, CUS, TRK, GEO];
const F = require('./modules/fleet'), P = require('./modules/purchase'), AC = require('./modules/accounting'), AS = require('./modules/assets');
const HR = require('./modules/hr'), CG = require('./modules/control'), AD = require('./modules/admin'), MOB = require('./modules/mobile');
const { render } = require('./services/render');
const pdf = require('./lib/pdf');
const { UserError, r2 } = C;

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));
app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '25mb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });

const PUB = path.join(__dirname, '..', 'public');
app.use('/static', express.static(PUB, { maxAge: 0, etag: true }));
app.get('/', (req, res) => res.sendFile(path.join(PUB, 'index.html')));
app.get('/favicon.ico', (req, res) => { res.setHeader('Content-Type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#1f5fae"/><text x="16" y="22" font-size="15" font-family="Arial" font-weight="bold" fill="#fff" text-anchor="middle">TL</text></svg>'); });
app.get(['/mobile', '/mobile/'], (req, res) => res.sendFile(path.join(PUB, 'mobile', 'index.html')));
app.get('/mobile/sw.js', (req, res) => { res.setHeader('Service-Worker-Allowed', '/mobile/'); res.sendFile(path.join(PUB, 'mobile', 'sw.js')); });
app.get('/mobile/manifest.json', (req, res) => res.sendFile(path.join(PUB, 'mobile', 'manifest.json')));
app.get('/mobile/icon.svg', (req, res) => res.sendFile(path.join(PUB, 'mobile', 'icon.svg')));

// Proxy de tuiles cartographiques (sert les tuiles OSM via le serveur pour éviter les restrictions CORS/réseau côté client)
const TILES = require('./services/tilecache');
app.get('/api/tiles/:z/:x/:y', (req, res) => TILES.serveTile(req, res));

const ipOf = req => (req.ip || req.socket.remoteAddress || '').replace('::ffff:', '');
const cookie = (req, name) => { const m = String(req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : null; };
const wrap = fn => (req, res) => { try { const out = fn(req, res); if (out !== undefined && !res.headersSent) res.json(out); } catch (e) { fail(res, e); } };
function fail(res, e) {
  if (res.headersSent) return;
  if (e.user) return res.status(e.status || 400).json({ error: e.message });
  console.error(e);
  res.status(500).json({ error: 'Erreur interne : ' + e.message });
}
function sendFile(res, buf, mime, name) { res.setHeader('Content-Type', mime); res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(name)}"`); res.end(buf); }

// ───────── Public ─────────
app.post('/api/login', wrap((req, res) => {
  const { token, user } = A.login(req.body.login, req.body.password, ipOf(req));
  res.setHeader('Set-Cookie', `kode_sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${A.SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
  return { ok: true, token, role: user.role, redirect: user.role === 'conducteur' ? '/mobile' : '/' };
}));
app.get('/api/openapi.json', wrap(() => AD.openapi()));
app.get('/api/branding', wrap(() => { const s = C.settings(); return { company_name: s.company_name, logo_text: s.logo_text, color_primary: s.color_primary, color_secondary: s.color_secondary, demo: !!db.one("SELECT id FROM users WHERE login='admin'") && process.env.NODE_ENV !== 'production' }; }));
// Suivi public des expéditions (sans connexion) et API des transporteurs (jeton propre à chaque transporteur)
app.get(['/suivi', '/suivi/'], (req, res) => res.sendFile(path.join(PUB, 'suivi.html')));
app.get('/api/public/tracking/:code', wrap(req => TRK.publicTracking(req.params.code, ipOf(req))));
app.post('/api/tracking/events', wrap(req => db.tx(() => TRK.carrierEvents(req.headers['x-carrier-token'], req.body))));
app.post('/api/telematics/ingest', wrap(req => {
  const tok = req.headers['x-telematics-token'];
  if (!tok || tok !== C.settings().telematics_token) throw new UserError('Jeton télématique absent ou invalide', 401);
  return F.ingest(req.body, { user: { login: 'boîtier', name: 'Télématique', role: 'admin' }, ip: ipOf(req) });
}));

// ───────── Authentification ─────────
app.use('/api', (req, res, next) => {
  const auth = req.headers.authorization;
  const bearer = auth && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : null;
  const user = bearer ? A.userFromApiToken(bearer) : A.userFromToken(cookie(req, 'kode_sid'));
  if (!user) return res.status(401).json({ error: 'Session expirée ou absente : reconnectez-vous.' });
  req.ctx = { user, ip: ipOf(req), token: bearer || cookie(req, 'kode_sid') };
  // Le profil conducteur n'accède qu'à l'application mobile
  if (user.role === 'conducteur' && !/^\/(me|logout|mobile|attachments)/.test(req.path)) return res.status(403).json({ error: 'Accès réservé à l\'application mobile.', redirect: '/mobile' });
  next();
});
app.post('/api/logout', wrap((req, res) => { A.logout(req.ctx.token, req.ctx); res.setHeader('Set-Cookie', 'kode_sid=; Path=/; Max-Age=0'); return { ok: true }; }));
app.get('/api/me', wrap(req => {
  const u = req.ctx.user; const s = C.settings();
  return { user: { id: u.id, login: u.login, name: u.name, email: u.email, role: u.role, roleLabel: E.groupLabel(S.users.fieldMap.role, u.role), employee_id: u.employee_id, driver_id: u.driver_id, prefs: u.prefs ? JSON.parse(u.prefs) : {} },
    menu: M.menuFor(u), rights: { ...Object.fromEntries(Object.keys(R.SPECIAL).map(k => [k, R.has(u.role, k)])), apps: R.MATRIX[u.role] || {} },
    branding: { company_name: s.company_name, logo_text: s.logo_text, color_primary: s.color_primary, color_secondary: s.color_secondary, currency: s.currency, map_lat: s.map_lat, map_lng: s.map_lng, map_zoom: s.map_zoom } };
}));
app.put('/api/me/prefs', wrap(req => { const u = req.ctx.user; const prefs = { ...(u.prefs ? JSON.parse(u.prefs) : {}), ...req.body }; db.update('users', u.id, { prefs: JSON.stringify(prefs) }); return { ok: true, prefs }; }));
app.post('/api/me/password', wrap(req => {
  const u = req.ctx.user;
  if (!A.verify(req.body.old, u.password_hash)) throw new UserError('Mot de passe actuel incorrect');
  if (String(req.body.new || '').length < 6) throw new UserError('Nouveau mot de passe : 6 caractères minimum');
  db.update('users', u.id, { password_hash: A.hash(req.body.new) });
  C.audit(req.ctx, 'modification', 'users', u.id, 'Changement de mot de passe');
  return { ok: true, message: 'Mot de passe modifié' };
}));

// ───────── Métadonnées & CRUD générique ─────────
function metaOut(ctx, model) {
  const m = E.meta(model);
  E.assertRead(ctx, model);
  const fields = E.allFields(model).filter(f => !f.hidden).map(f => ({ name: f.name, label: f.label, type: f.type, ref: f.ref, refLabel: f.ref && S[f.ref].label, options: f.options, req: !!f.req, ro: !!f.ro, virtual: !!f.virtual, custom: !!f.custom, nolist: !!f.nolist, upper: !!f.upper, def: f.def }));
  const list = m.list.concat(E.allFields(model).filter(f => f.custom && f.inList).map(f => f.name));
  const children = m.children.filter(ch => E.canRead(ctx, ch.model)).map(ch => ({ ...ch, label: ch.label, modelLabel: S[ch.model].label, inline: !!ch.inline, canWrite: E.canWrite(ctx, ch.model) }));
  return { name: model, label: m.label, plural: m.plural, app: m.app, title: m.title, fields, list, filters: Object.entries(m.filters).map(([k, v]) => ({ key: k, label: v.label })), children, tabs: m.tabs || [], kanban: m.kanban, status: m.status || (m.fieldMap.status ? 'status' : null), lockStatus: !!m.lockStatus, canWrite: E.canWrite(ctx, model), readonly: !!m.readonly, importable: !!m.importKey || true, self: E.isSelf(ctx, model) || E.selfWriter(ctx, model), parent: m.parent };
}
app.get('/api/meta/:model', wrap(req => metaOut(req.ctx, req.params.model)));
app.get('/api/m/:model', wrap((req, res) => {
  const { model } = req.params;
  const fmt = req.query.format;
  const params = { ...req.query };
  if (S[model] && S[model].children) for (const ch of S[model].children) void ch;
  if (fmt) { params.export = 1; params.limit = 100000; params.offset = 0; delete params.group; }
  const r = E.list(req.ctx, model, params);
  if (!fmt) return { total: r.total, limit: Number(req.query.limit) || 80, offset: Number(req.query.offset) || 0, rows: r.rows, groups: r.groups };
  const m = E.meta(model);
  const allF = E.allFields(model);
  const cols = (req.query.cols ? String(req.query.cols).split(',') : m.list.concat(allF.filter(f => f.custom && f.inList).map(f => f.name))).map(c => allF.find(f => f.name === c)).filter(Boolean);
  const val = (row, f) => { const v = row[f.name]; if (v == null) return ''; if (f.type === 'ref') return row[f.name + '__name'] || ''; if (f.type === 'sel') return E.groupLabel(f, v); if (f.type === 'bool') return v ? 'Oui' : 'Non'; if (f.type === 'date' && fmt !== 'xlsx') return String(v).split('-').reverse().join('/'); return v; };
  const out = render({ title: m.plural, headers: cols.map(f => f.label), rows: r.rows.map(row => cols.map(f => val(row, f))) }, fmt);
  C.audit(req.ctx, 'export', model, null, `${fmt.toUpperCase()} — ${r.rows.length} ligne(s)`);
  sendFile(res, out.buffer, out.mime, `${m.plural.replace(/[^\wÀ-ÿ -]/g, '').replace(/\s+/g, '_')}_${C.today()}.${out.ext}`);
}));
app.get('/api/m/:model/:id', wrap(req => E.read(req.ctx, req.params.model, Number(req.params.id))));
app.post('/api/m/:model', wrap((req, res) => { const id = E.create(req.ctx, req.params.model, req.body || {}); res.status(201); return E.read(req.ctx, req.params.model, id); }));
app.put('/api/m/:model/:id', wrap(req => { E.update(req.ctx, req.params.model, Number(req.params.id), req.body || {}); return E.read(req.ctx, req.params.model, Number(req.params.id)); }));
app.delete('/api/m/:model/:id', wrap(req => ({ ok: E.remove(req.ctx, req.params.model, Number(req.params.id)) })));
app.post('/api/m/:model/:id/action/:action', wrap(req => E.action(req.ctx, req.params.model, Number(req.params.id), req.params.action, req.body || {})));
app.get('/api/m/:model/:id/activity', wrap(req => {
  E.read(req.ctx, req.params.model, Number(req.params.id), { raw: true });
  return db.all('SELECT a.*, t.name att_name, t.mime att_mime, t.size att_size FROM activity a LEFT JOIN attachments t ON t.id=a.attachment_id WHERE a.model=? AND a.record_id=? ORDER BY a.id DESC LIMIT 300', req.params.model, Number(req.params.id));
}));
app.post('/api/m/:model/:id/activity', wrap(req => {
  const { model } = req.params; const id = Number(req.params.id);
  E.read(req.ctx, model, id, { raw: true });
  if (!E.canWrite(req.ctx, model) && !E.canRead(req.ctx, model)) throw new UserError('Accès non autorisé à ce module.', 403);
  if (req.body.attachment) C.addAttachment(model, id, req.body.attachment, req.ctx);
  if (req.body.body) C.activity(model, id, req.body.body, req.ctx, 'note');
  C.audit(req.ctx, 'note', model, id, req.body.attachment ? `Pièce jointe ${req.body.attachment.name}` : 'Note');
  return { ok: true };
}));
app.get('/api/attachments/:id', wrap((req, res) => {
  const a = db.get('attachments', Number(req.params.id));
  if (!a) throw new UserError('Pièce introuvable', 404);
  if (req.ctx.user.role === 'conducteur') { if (!MOB.driverCanSee(req.ctx, a)) throw new UserError('Accès non autorisé', 403); }
  else E.read(req.ctx, a.model, a.record_id, { raw: true });
  res.setHeader('Content-Type', a.mime); res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(a.name)}"`);
  res.end(Buffer.from(a.data));
}));
app.get('/api/m/:model/:id/pdf', wrap((req, res) => {
  const { model } = req.params; const id = Number(req.params.id);
  const rec = E.read(req.ctx, model, id);
  const buf = model === 'customer_invoices' ? invoicePdf(rec) : recordPdf(req.ctx, model, rec);
  sendFile(res, buf, 'application/pdf', `${rec._title || model + '-' + id}.pdf`);
}));
app.get('/api/lookup/:model', wrap(req => {
  const { model } = req.params;
  const m = E.meta(model);
  if (!E.canRead(req.ctx, model) && !['cost_centers', 'sites', 'items', 'clients', 'suppliers', 'employees', 'vehicles', 'drivers', 'warehouses', 'accounts'].includes(model)) throw new UserError('Accès non autorisé à ce module.', 403);
  const r = E.list({ ...req.ctx, system: !E.canRead(req.ctx, model) && req.ctx.user.employee_id ? true : req.ctx.system }, model, { q: req.query.q, limit: 30, ...(req.query.id ? { f_id: req.query.id } : {}) });
  return r.rows.map(x => ({ id: x.id, name: E.titleOf(model, x), sub: m.title !== 'name' && x.name ? x.name : '' }));
}));
app.get('/api/search', wrap(req => {
  const q = String(req.query.q || '').trim(); if (q.length < 2) return [];
  const out = [];
  for (const model of ['vehicles', 'drivers', 'employees', 'clients', 'suppliers', 'tours', 'customer_invoices', 'supplier_invoices', 'work_orders', 'items', 'purchase_orders', 'equipment', 'transport_orders', 'crm_leads', 'crm_opportunities', 'sales_quotes', 'sales_orders', 'customs_declarations', 'hs_codes', 'wms_products', 'wms_orders', 'shipments', 'carriers']) {
    if (!E.canRead(req.ctx, model)) continue;
    for (const r of E.list(req.ctx, model, { q, limit: 5 }).rows) out.push({ model, label: S[model].label, id: r.id, title: E.titleOf(model, r), link: `#/m/${model}/${r.id}` });
  }
  return out.slice(0, 25);
}));
app.get('/api/alerts', wrap(req => { F.refreshStates(); return CG.alerts(req.ctx).concat(...EXT.map(x => x.alerts(req.ctx))); }));

// ───────── Écrans spécifiques ─────────
const screens = {
  fleet_dashboard: () => CG.fleetDashboard(),
  home: (q, ctx) => ({ fleet: R.can(ctx.user.role, 'flotte', 'r') ? CG.fleetDashboard() : null, finance: R.can(ctx.user.role, 'compta', 'r') ? AC.financeDashboard() : null, budget: R.can(ctx.user.role, 'cdg', 'r') ? CG.budgetFollowUp().totals : null, stock: R.can(ctx.user.role, 'achats', 'r') ? P.stockOverview() : null, payroll: R.can(ctx.user.role, 'paie', 'r') ? HR.payrollMass().current : null,
    crm: R.can(ctx.user.role, 'crm', 'r') ? (({ open, winRate, won, lost, overdue }) => ({ open, winRate, won, lost, overdue: overdue.length }))(COM.pipeline()) : null,
    wms: R.can(ctx.user.role, 'entrepot', 'r') ? (({ warehouses, orders, receipts }) => ({ warehouses, orders, receipts: receipts.length }))(LOG.wmsDashboard()) : null,
    logistics: R.can(ctx.user.role, 'logistique', 'r') ? (({ byStatus, otif, delivered30, incidents }) => ({ byStatus, otif, delivered30, incidents: incidents.length }))(LOG.logisticsDashboard()) : null,
    customs: R.can(ctx.user.role, 'douane', 'r') ? (({ byStatus, avgReleaseHours, toInvoice, blocked }) => ({ byStatus, avgReleaseHours, toInvoice, blocked: blocked.length }))(CUS.customsDashboard()) : null,
    tracking: R.can(ctx.user.role, 'tracking', 'r') ? TRK.trackingBoard().kpis : null,
    alerts: CG.alerts(ctx).concat(...EXT.map(x => x.alerts(ctx))) }),
  map: q => {
    const vehicles = db.all("SELECT v.id, v.plate, v.brand, v.model, v.status, v.lat, v.lng, v.speed, v.last_pos_at, v.site_id, v.driver_id, v.type FROM vehicles v WHERE v.status<>'inactif' AND v.lat IS NOT NULL" + (q.site ? ' AND v.site_id=?' : ''), ...(q.site ? [q.site] : [])).map(v => {
      const t = db.one("SELECT id, ref, driver_id FROM tours WHERE vehicle_id=? AND date=? AND status IN ('en_cours','planifiee') ORDER BY status='en_cours' DESC LIMIT 1", v.id, C.today());
      return { ...v, site: E.nameOf('sites', v.site_id), driver: E.nameOf('drivers', (t && t.driver_id) || v.driver_id), tour: t ? { id: t.id, ref: t.ref } : null };
    });
    let trail = null, stops = null;
    if (q.vehicle) { trail = db.all('SELECT lat, lng, speed, ts FROM positions WHERE vehicle_id=? AND ts >= ? ORDER BY ts', q.vehicle, C.today()); const t = db.one("SELECT id FROM tours WHERE vehicle_id=? AND date=? ORDER BY id DESC LIMIT 1", q.vehicle, C.today()); stops = t ? db.all('SELECT seq, name, lat, lng, status, eta FROM tour_stops WHERE tour_id=? ORDER BY seq', t.id) : []; }
    return { vehicles, trail, stops, sites: db.all('SELECT id, name, lat, lng, type FROM sites'), zones: db.all('SELECT * FROM geofences') };
  },
  tourmap: q => { const t = db.get('tours', q.id); if (!t) throw new UserError('Tournée introuvable', 404); const site = db.get('sites', t.site_id); return { depot: site && { lat: site.lat, lng: site.lng, name: site.name }, stops: db.all('SELECT id, seq, name, address, lat, lng, status, eta, delivered_at, receiver, fail_reason, proof_code, window_start, window_end, weight_kg, CASE WHEN signature IS NOT NULL THEN 1 ELSE 0 END has_signature FROM tour_stops WHERE tour_id=? ORDER BY seq', t.id).map(s => ({ ...s, photos: db.all("SELECT id, name FROM attachments WHERE model='tour_stops' AND record_id=?", s.id) })), trail: db.all('SELECT lat, lng FROM positions WHERE vehicle_id=? AND ts LIKE ? ORDER BY ts', t.vehicle_id, t.date + '%') }; },
  proof: q => { const s = db.get('tour_stops', q.id); if (!s) throw new UserError('Point introuvable', 404); return { ...s, photos: db.all("SELECT id, name FROM attachments WHERE model='tour_stops' AND record_id=?", s.id) }; },
  planning: q => {
    const start = q.start || (() => { const d = new Date(); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return C.today(d); })();
    const end = C.addDays(start, 6);
    const by = q.by === 'vehicle' ? 'vehicle' : 'driver';
    const tours = db.all("SELECT * FROM tours WHERE date BETWEEN ? AND ? AND status<>'annulee'" + (q.site ? ' AND site_id=?' : ''), start, end, ...(q.site ? [q.site] : []));
    const rows = by === 'driver' ? db.all("SELECT id, name, site_id, employee_id FROM drivers WHERE status='actif'" + (q.site ? ' AND site_id=?' : '') + ' ORDER BY name LIMIT 300', ...(q.site ? [q.site] : [])) : db.all("SELECT id, plate name, site_id FROM vehicles WHERE status<>'inactif'" + (q.site ? ' AND site_id=?' : '') + ' ORDER BY plate LIMIT 300', ...(q.site ? [q.site] : []));
    const leaves = by === 'driver' ? db.all("SELECT * FROM leaves WHERE status='validee' AND date_start<=? AND date_end>=?", end, start) : [];
    return { start, end, by, days: Array.from({ length: 7 }, (_, i) => C.addDays(start, i)), rows: rows.map(r => ({ ...r, tours: tours.filter(t => (by === 'driver' ? t.driver_id : t.vehicle_id) === r.id).map(t => ({ id: t.id, ref: t.ref, date: t.date, status: t.status, label: by === 'driver' ? E.nameOf('vehicles', t.vehicle_id) : E.nameOf('drivers', t.driver_id), stops: db.val('SELECT COUNT(*) FROM tour_stops WHERE tour_id=?', t.id) })), absences: r.employee_id ? leaves.filter(l => l.employee_id === r.employee_id).map(l => ({ type: l.type, from: l.date_start, to: l.date_end })) : [] })) };
  },
  autoplan: q => { const date = q.date || C.nextWorkingDay(); return { date, sites: db.all("SELECT id, name FROM sites WHERE type='depot'"), orders: db.all("SELECT * FROM transport_orders WHERE status='a_planifier' AND date=?" + (q.site ? ' AND site_id=?' : '') + ' ORDER BY client_id', date, ...(q.site ? [q.site] : [])).map(o => ({ ...o, client: E.nameOf('clients', o.client_id), site: E.nameOf('sites', o.site_id) })) }; },
  messages: q => {
    const convs = db.all("SELECT * FROM (SELECT d.id, d.name, (SELECT body FROM driver_messages m WHERE m.driver_id=d.id ORDER BY id DESC LIMIT 1) last, (SELECT ts FROM driver_messages m WHERE m.driver_id=d.id ORDER BY id DESC LIMIT 1) ts, (SELECT COUNT(*) FROM driver_messages m WHERE m.driver_id=d.id AND m.direction='from_driver' AND COALESCE(m.read,0)=0) unread FROM drivers d WHERE d.status='actif') c ORDER BY ts IS NULL, ts DESC, name LIMIT 300");
    let thread = null;
    if (q.driver) { thread = db.all('SELECT * FROM driver_messages WHERE driver_id=? ORDER BY id', q.driver); db.run("UPDATE driver_messages SET read=1 WHERE driver_id=? AND direction='from_driver'", q.driver); }
    return { convs, thread };
  },
  ranking: () => CG.driverRanking(),
  driver_events: q => CG.driverEvents30(Number(q.driver)),
  costkm: q => CG.costPerKm(Number(q.months) || 12, q.vehicle ? Number(q.vehicle) : null),
  driving: q => CG.drivingCompliance(q.from, q.to),
  audit: q => CG.auditReport(q.from, q.to),
  stock: () => P.stockOverview(),
  replenishment: () => P.replenishment(),
  finance: () => AC.financeDashboard(),
  billing: q => AC.billingSummary(q.upto || C.addDays(C.today(), -1)),
  aged: () => AC.agedBalance(),
  bank: () => ({ lines: db.all('SELECT * FROM bank_lines WHERE COALESCE(matched,0)=0 ORDER BY date DESC'), matched: db.all('SELECT * FROM bank_lines WHERE matched=1 ORDER BY id DESC LIMIT 30'), payments: db.all('SELECT * FROM payments WHERE COALESCE(reconciled,0)=0 ORDER BY date DESC LIMIT 200'), invoices: db.all("SELECT id, ref, client_id, total_ttc - COALESCE(paid,0) remaining FROM customer_invoices WHERE status IN ('emise','partielle') ORDER BY due_date").map(i => ({ ...i, client: E.nameOf('clients', i.client_id) })), unmatched_total: r2(db.val('SELECT COALESCE(SUM(amount),0) FROM bank_lines WHERE COALESCE(matched,0)=0')) }),
  ledger: q => { const y = C.today().slice(0, 4); const from = q.from || `${y}-01-01`, to = q.to || C.today(); return q.account ? AC.ledger(q.account, from, to) : AC.trialBalance(from, to); },
  statements: q => AC.financialStatements(Number(q.year) || Number(C.today().slice(0, 4))),
  fec: () => ({ years: db.all("SELECT DISTINCT substr(date,1,4) y FROM journal_lines ORDER BY y DESC").map(x => x.y) }),
  asset_register: () => AS.register(),
  asset_plan: q => { const a = db.get('assets', q.id); if (!a) throw new UserError('Introuvable', 404); return { plan: AS.plan(a, a.status === 'cede' ? a.disposal_date : null), posted: db.all('SELECT * FROM asset_postings WHERE asset_id=? ORDER BY year', a.id) }; },
  closing: q => AS.closeYear(Number(q.year) || Number(C.today().slice(0, 4)) - 1, true),
  orgchart: () => HR.orgChart(),
  attendance: q => HR.attendance(q.month || C.period(), q.site ? Number(q.site) : null),
  payroll: q => { const p = q.period || C.period(); const run = db.one('SELECT * FROM payroll_runs WHERE period=?', p); const sum = db.one('SELECT COUNT(*) n, SUM(gross) gross, SUM(net_pay) net, SUM(employer_cost) cost, SUM(employee_contrib) ee, SUM(employer_contrib) er FROM payslips WHERE period=?', p); return { period: p, run, summary: sum, variables: db.val('SELECT COUNT(*) FROM payroll_variables WHERE period=?', p), declarations: db.all('SELECT * FROM social_declarations WHERE period=?', p) }; },
  payroll_mass: q => HR.payrollMass(q),
  expense_tracking: q => HR.expenseTracking(q.year),
  budget: q => CG.budgetFollowUp(q.year),
  profitability: q => CG.profitability(q.by || 'client', q.from, q.to),
  settings: () => C.settings(),
  rights: () => ({ apps: R.APPS, matrix: R.MATRIX, special: R.SPECIAL, roles: S.users.fieldMap.role.options }),
  audit_log: q => { const kind = q.kind || 'metier'; const where = kind === 'connexions' ? "WHERE action LIKE '%connexion%'" : kind === 'tout' ? '' : "WHERE action NOT LIKE '%connexion%'"; return db.all(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ?`, Number(q.limit) || 300); },
  import: q => ({ models: Object.values(S).filter(m => !m.readonly && !m.parent && E.canWrite(q.__ctx, m.name)).map(m => ({ name: m.name, label: m.plural })), columns: q.model && E.canWrite(q.__ctx, q.model) ? AD.importColumns(q.model) : null }),
  backups: () => ({ backups: AD.listBackups(), keep: Number(process.env.KODE_BACKUP_KEEP) || 14, db: db.getPath() }),
  api: (q, ctx) => ({ openapi: '/api/openapi.json', telematics_token: R.has(ctx.user.role, 'validate_supplier_invoice') || ctx.user.role === 'admin' ? C.settings().telematics_token : '••••', fec: '/api/accounting/fec?year=' + C.today().slice(0, 4), dsn: '/api/payroll/dsn?period=' + C.period() }),
};
for (const x of EXT) Object.assign(screens, x.screens);
const SCREEN_EXTRA = { home: null, tourmap: 'flotte', proof: 'flotte', driver_events: 'flotte', asset_plan: 'immo' };
const LIVE_APPS = ['tracking', 'flotte', 'engins'];
function screenAccess(ctx, name) {
  if (name === 'home') return;
  if (name === 'live_map' || name === 'live_trail') { if (!LIVE_APPS.some(a => R.can(ctx.user.role, a, 'r'))) throw new UserError('Accès non autorisé à ce module.', 403); return; }
  if (name === 'import') { if (!Object.values(R.MATRIX[ctx.user.role] || {}).includes('w')) throw new UserError('Accès non autorisé à ce module.', 403); return; }
  if (SCREEN_EXTRA[name]) { if (!R.can(ctx.user.role, SCREEN_EXTRA[name], 'r')) throw new UserError('Accès non autorisé à ce module.', 403); return; }
  if (!M.screenAllowed(ctx.user.role, name)) throw new UserError('Accès non autorisé à ce module.', 403);
}
// Flux temps réel de la carte (Server-Sent Events) : un instantané toutes les 5 s, filtré selon les droits
app.get('/api/tracking/live', (req, res) => {
  try { screenAccess(req.ctx, 'live_map'); } catch (e) { return fail(res, e); }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const q = { site: req.query.site };
  const push = () => { try { res.write(`event: snapshot\ndata: ${JSON.stringify(GEO.liveSnapshot(req.ctx, q))}\n\n`); } catch (e) { res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`); } };
  push();
  const timer = setInterval(push, Number(process.env.KODE_LIVE_MS) || 5000);
  req.on('close', () => clearInterval(timer));
});
app.get('/api/s/:screen', wrap((req, res) => {
  const name = req.params.screen;
  if (!screens[name]) throw new UserError('Écran inconnu', 404);
  screenAccess(req.ctx, name);
  const data = screens[name]({ ...req.query, __ctx: req.ctx }, req.ctx);
  if (req.query.format) {
    const tbl = screenTable(name, data, req.query);
    const out = render(tbl, req.query.format);
    C.audit(req.ctx, 'export', name, null, req.query.format.toUpperCase());
    return sendFile(res, out.buffer, out.mime, `${tbl.title.replace(/[^\wÀ-ÿ -]/g, '').replace(/\s+/g, '_')}_${C.today()}.${out.ext}`);
  }
  return data;
}));
function screenTable(name, d, q) {
  const fr = v => (v == null ? '' : v);
  switch (name) {
    case 'costkm': return { title: `Coûts au kilomètre (${d.months} mois)`, headers: ['Véhicule', 'Type', 'Site', 'Carburant', 'Maintenance', 'Assurance', 'Péages', 'Incidents', 'Amortissement', 'Total', 'Km', '€/km'], rows: d.rows.map(r => [r.plate, E.groupLabel(S.vehicles.fieldMap.type, r.type), r.site, r.fuel, r.maintenance, r.insurance, r.tolls, r.incidents, r.depreciation, r.total, r.km, fr(r.per_km)]) };
    case 'audit': return { title: 'Rapport d\'audit conformité', subtitle: `Période du ${d.from} au ${d.to}`, headers: ['Document', 'Total', 'Valides', 'À renouveler', 'Expirés', 'Taux de conformité'], rows: d.byKind.map(k => [k.label, k.n, k.ok, k.soon, k.ko, k.rate + ' %']),
      pre: [{ type: 'kv', pairs: [['Taux de conformité global', d.rate + ' %'], ['Véhicules sans contrôle technique valide', String(d.noCt.length)], ['Documents expirés', String(d.expired.length)], ['Infractions temps de conduite', String(d.infractions.length)], ['Engins hors délai de contrôle', String(d.equipment.length)]] }],
      post: [{ type: 'h', text: 'Véhicules sans CT valide' }, { type: 'text', text: d.noCt.map(v => v.plate).join(', ') || 'Aucun' }, { type: 'h', text: 'Pièces expirées' }, { type: 'table', headers: ['Type', 'Concerne', 'Expiration'], rows: d.expired.slice(0, 200).map(x => [x.kindLabel, x.record_name, x.expiry_date]) }, { type: 'h', text: 'Infractions temps de conduite' }, { type: 'table', headers: ['Date', 'Conducteur', 'Conduite (min)', 'Infractions'], rows: d.infractions.slice(0, 200).map(x => [x.date, x.driver, x.driving_min, x.infractions]) }, { type: 'h', text: 'Engins hors délai' }, { type: 'table', headers: ['Engin', 'Échéance'], rows: d.equipment.map(e => [`${e.ref} ${e.name}`, e.next_control]) }] };
    case 'ranking': return { title: 'Classement conducteurs', headers: ['Rang', 'Conducteur', 'Site', 'Sécurité', 'Éco-conduite', 'Ponctualité', 'Global'], rows: d.map(r => [r.rank, r.name, r.site, r.score_safety, r.score_eco, r.score_punctuality, r.global]) };
    case 'driving': return { title: 'Temps de conduite & repos', headers: ['Conducteur', 'Jours', 'Heures', 'Infractions', 'Conformité'], rows: d.rows.map(r => [r.driver, r.days, r.hours, r.infractions, r.rate + ' %']) };
    case 'budget': return { title: `Suivi budgétaire ${d.year}`, headers: ['Centre de coût', 'Budget', 'Réalisé', 'Écart', '% consommé', 'Atterrissage', 'État'], rows: d.rows.map(r => [`${r.code} ${r.name}`, r.budget, r.actual, r.gap, fr(r.pct), r.landing, { ok: 'OK', alerte: 'Alerte', depasse: 'Dépassé', sans_budget: '—' }[r.state]]) };
    case 'profitability': return { title: `Rentabilité par ${{ client: 'client', contract: 'contrat', tour: 'tournée' }[d.by]}`, subtitle: `${d.from} → ${d.to}`, headers: ['Libellé', 'Tournées', 'Km', 'CA', 'Coût de revient', 'Marge', 'Taux'], rows: d.rows.map(r => [r.label, r.tours, r.km, r.revenue, r.cost, r.margin, fr(r.rate)]) };
    case 'aged': return { title: 'Balance âgée clients', headers: ['Client', 'Non échu', '1-30 j', '31-60 j', '61-90 j', '> 90 j', 'Total'], rows: d.clients.map(c => [c.client, c.non_echu, c.b30, c.b60, c.b90, c.b90p, c.total]) };
    case 'ledger': return d.rows && d.account ? { title: `Grand livre ${d.account} ${d.name}`, headers: ['Date', 'Journal', 'Pièce', 'Libellé', 'Débit', 'Crédit', 'Solde'], rows: d.rows.map(r => [r.date, r.journal, r.ref, r.label, r.debit, r.credit, r.balance]) } : { title: 'Balance générale', headers: ['Compte', 'Intitulé', 'Débit', 'Crédit', 'Solde'], rows: d.rows.map(r => [r.account, r.name, r.debit, r.credit, r.balance]).concat([['Total', '', d.totals.debit, d.totals.credit, r2(d.totals.debit - d.totals.credit)]]) };
    case 'statements': return { title: `États financiers ${d.year}`, headers: ['Rubrique', 'Montant'], rows: [['COMPTE DE RÉSULTAT', ''], ...d.produits.map(p => [`${p.account} ${p.name}`, p.amount]), ['Total produits', d.totalProduits], ...d.charges.map(c => [`${c.account} ${c.name}`, c.amount]), ['Total charges', d.totalCharges], ['Résultat', d.result], ['BILAN — ACTIF', ''], ...d.actif.map(a => [a.label, a.amount]), ['Total actif', d.totalActif], ['BILAN — PASSIF', ''], ...d.passif.map(a => [a.label, a.amount]), ['Total passif', d.totalPassif], [d.balanced ? 'Bilan équilibré ✔' : 'Bilan déséquilibré', '']] };
    case 'asset_register': return { title: 'Registre des immobilisations', headers: ['Réf.', 'Désignation', 'Catégorie', 'Acquisition', 'Valeur brute', 'Amortissements', 'VNC', 'Statut'], rows: d.rows.map(a => [a.ref, a.name, E.groupLabel(S.assets.fieldMap.category, a.category), a.acquisition_date, a.value, a.accumulated, a.nbv, a.status === 'cede' ? 'Cédée' : 'En service']) };
    case 'expense_tracking': return { title: 'Notes de frais par centre de coût', headers: ['Centre de coût', 'Montant'], rows: d.byCc.map(x => [x.key, x.amount]) };
    case 'replenishment': return { title: 'Proposition de réapprovisionnement', headers: ['Article', 'Fournisseur', 'Stock', 'En commande', 'Minimum', 'Quantité', 'Montant'], rows: d.map(p => [`${p.ref} ${p.name}`, p.supplier, p.stock, p.on_order, p.min_stock, p.qty, p.amount]) };
    case 'payroll_mass': return { title: 'Masse salariale', headers: ['Site', 'Effectif', 'Brut', 'Coût employeur'], rows: d.bySite.map(s => [s.name, s.headcount, s.gross, s.cost]) };
    case 'audit_log': return { title: 'Journal d\'audit', headers: ['Date', 'Utilisateur', 'IP', 'Action', 'Objet', 'N°', 'Détails'], rows: d.map(a => [a.ts, a.user_login, a.ip, a.action, a.model, a.record_id, a.details]) };
    default: throw new UserError('Export non disponible pour cet écran');
  }
}
const actions = {
  autoplan: { run: (b, ctx) => F.autoPlan(b.date || C.nextWorkingDay(), b.site ? Number(b.site) : null, ctx) },
  messages: { send: (b, ctx) => { E.create(ctx, 'driver_messages', { driver_id: b.driver_id, body: b.body, direction: 'to_driver' }); return { message: 'Message envoyé' }; } },
  replenishment: { generate: (b, ctx) => P.generateReplenishment(b.items, ctx) },
  finance: { vat: (b, ctx) => AC.postVat(b.period || C.prevPeriod(), ctx) },
  billing: { generate: (b, ctx) => AC.generateInvoices(b.upto || C.addDays(C.today(), -1), ctx, b.clients) },
  aged: { remind: (b, ctx) => E.action(ctx, 'customer_invoices', Number(b.id), 'remind') },
  bank: { import: (b, ctx) => AC.importStatement(b.csv, ctx), auto: (b, ctx) => AC.autoReconcile(ctx), manual: (b, ctx) => AC.manualReconcile(Number(b.line), b, ctx) },
  closing: { post: (b, ctx) => AS.closeYear(Number(b.year), false, ctx) },
  payroll: { calculate: (b, ctx) => HR.calculate(b.period || C.period(), ctx), validate: (b, ctx) => HR.validatePayroll(b.period || C.period(), ctx), pay: (b, ctx) => HR.payPayroll(b.period || C.period(), ctx) },
  settings: { save: (b, ctx) => { C.setSettings(b); C.audit(ctx, 'modification', 'settings', null, Object.keys(b).join(', ')); return { message: 'Paramètres enregistrés', settings: C.settings() }; } },
  import: { run: (b, ctx) => AD.importCsv(ctx, b.model, b.csv) },
  backups: { now: (b, ctx) => ({ ...AD.backupNow('manuelle', ctx), message: 'Sauvegarde effectuée à chaud' }) },
};
for (const x of EXT) Object.assign(actions, x.actions);
const ACTION_MODE = { autoplan: 'w', messages: 'w', replenishment: 'w', finance: 'w', billing: 'w', aged: 'w', bank: 'w', closing: 'w', payroll: 'w', settings: 'w', import: 'w', backups: 'w' };
app.post('/api/s/:screen/:action', wrap(req => {
  const { screen, action } = req.params;
  const fn = actions[screen] && actions[screen][action];
  if (!fn) throw new UserError('Action inconnue', 404);
  screenAccess(req.ctx, screen);
  const sc = M.SCREENS[screen];
  if (sc && screen !== 'import' && ACTION_MODE[screen] === 'w' && !R.can(req.ctx.user.role, sc.app, 'w')) throw new UserError('Action non autorisée pour votre profil.', 403);
  return screen === 'backups' ? fn(req.body || {}, req.ctx) : db.tx(() => fn(req.body || {}, req.ctx));
}));
app.get('/api/backups/:name', wrap((req, res) => { if (req.ctx.user.role !== 'admin') throw new UserError('Accès non autorisé', 403); C.audit(req.ctx, 'export', 'backups', null, req.params.name); res.download(AD.backupPath(req.params.name)); }));
app.get('/api/import/:model/template', wrap((req, res) => { E.assertWrite(req.ctx, req.params.model); const cols = AD.importColumns(req.params.model); sendFile(res, Buffer.from('﻿' + cols.map(c => c.label).join(';') + '\r\n'), 'text/csv; charset=utf-8', `modele_${req.params.model}.csv`); }));
app.get('/api/accounting/fec', wrap((req, res) => {
  if (!R.can(req.ctx.user.role, 'compta', 'r')) throw new UserError('Accès non autorisé à ce module.', 403);
  const y = Number(req.query.year) || Number(C.today().slice(0, 4));
  const txt = AC.fec(y);
  C.audit(req.ctx, 'export sensible', 'FEC', null, `FEC ${y}`);
  sendFile(res, Buffer.from(txt, 'utf8'), 'text/plain; charset=utf-8', `${String(C.settings().siret).replace(/\s/g, '').slice(0, 9)}FEC${y}1231.txt`);
}));
app.get('/api/payroll/dsn', wrap((req, res) => {
  if (!R.can(req.ctx.user.role, 'paie', 'w')) throw new UserError('Accès non autorisé à ce module.', 403);
  const p = req.query.period || C.period();
  C.audit(req.ctx, 'export sensible', 'DSN', null, `DSN ${p}`);
  sendFile(res, Buffer.from(HR.dsn(p), 'utf8'), 'text/plain; charset=utf-8', `DSN_${p}.dsn`);
}));

// ───────── Application mobile ─────────
app.use('/api/mobile', MOB.router);

// ───────── Impressions PDF ─────────
function recordPdf(ctx, model, rec) {
  const s = C.settings(); const m = S[model];
  const fields = E.allFields(model).filter(f => !f.hidden && f.type !== 'sig' && f.type !== 'json' && rec[f.name] != null && rec[f.name] !== '');
  const val = f => f.type === 'ref' ? rec[f.name + '__name'] : f.type === 'sel' ? E.groupLabel(f, rec[f.name]) : f.type === 'bool' ? (rec[f.name] ? 'Oui' : 'Non') : f.type === 'money' ? C.eur(rec[f.name]) : String(rec[f.name]);
  const blocks = [{ type: 'kv', pairs: fields.map(f => [f.label, val(f)]) }];
  for (const ch of m.children.filter(c => c.inline && E.canRead(ctx, c.model))) {
    const rows = E.list(ctx, ch.model, { parent_fk: ch.fk, parent_id: rec.id, limit: 500 }).rows;
    const cm = S[ch.model]; const cols = cm.list.map(c => cm.fieldMap[c]).filter(Boolean);
    blocks.push({ type: 'h', text: ch.label }, { type: 'table', headers: cols.map(c => c.label), rows: rows.map(r => cols.map(c => c.type === 'ref' ? r[c.name + '__name'] || '' : c.type === 'sel' ? E.groupLabel(c, r[c.name]) : r[c.name] ?? '')) });
  }
  return pdf.document({ title: `${m.label} ${rec._title}`, company: s.company_name, logo: s.logo_text, color: s.color_primary, blocks });
}
function invoicePdf(inv) {
  const s = C.settings(); const cl = db.get('clients', inv.client_id);
  const lines = db.all('SELECT * FROM customer_invoice_lines WHERE invoice_id=?', inv.id);
  return pdf.document({ title: `Facture ${inv.ref}`, subtitle: `Date : ${inv.date}`, company: s.company_name, logo: s.logo_text, color: s.color_primary,
    footer: `${s.company_name} ${s.legal_form} — SIRET ${s.siret} — TVA ${s.vat_number} — ${s.address}`,
    blocks: [
      { type: 'kv', pairs: [['Émetteur', `${s.company_name} ${s.legal_form}, ${s.address}`], ['SIRET / TVA', `${s.siret} / ${s.vat_number}`], ['Client', `${cl.name}${cl.address ? ', ' + cl.address : ''} ${cl.city || ''}`], ['N° TVA client', cl.vat_number || '—'], ['Période', inv.period_start ? `du ${inv.period_start} au ${inv.period_end}` : '—'], ['Échéance', inv.due_date], ['Statut', E.groupLabel(S.customer_invoices.fieldMap.status, inv.status)]] },
      { type: 'table', headers: ['Désignation', 'Qté', 'PU HT', 'Montant HT'], widths: [60, 6, 12, 14], rows: lines.map(l => [l.label, l.qty, C.eur(l.unit_price), C.eur(l.amount)]) },
      { type: 'kv', pairs: [['Total HT', C.eur(inv.total_ht)], [`TVA ${s.vat_rate} %`, C.eur(inv.tva)], ['Total TTC', C.eur(inv.total_ttc)], ['Déjà réglé', C.eur(inv.paid || 0)], ['Reste à payer', C.eur(inv.total_ttc - (inv.paid || 0))]] },
      { type: 'text', size: 7, text: `Conditions de paiement : ${cl.payment_days || 30} jours. En cas de retard de paiement, application de pénalités au taux de trois fois le taux d'intérêt légal (art. L441-10 du Code de commerce) et d'une indemnité forfaitaire pour frais de recouvrement de 40 €. Pas d'escompte pour paiement anticipé.` },
    ] });
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Ressource introuvable' }));
app.use((err, req, res, next) => fail(res, err)); // eslint-disable-line no-unused-vars

module.exports = app;
