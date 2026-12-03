'use strict';
// Services transverses : schéma de base, paramètres, numérotation, chiffrement, audit, fil d'activité, e-mails.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./lib/db');
const S = require('./schema');

// ───────── Dates & montants ─────────
const pad = n => String(n).padStart(2, '0');
function today(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function nowIso() { const d = new Date(); return `${today(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function addDays(dateStr, n) { const d = new Date(dateStr + 'T12:00:00'); d.setDate(d.getDate() + n); return today(d); }
function addMonths(dateStr, n) { const d = new Date(dateStr + 'T12:00:00'); d.setMonth(d.getMonth() + n); return today(d); }
function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }
const r2 = x => Math.round((Number(x) || 0) * 100) / 100;
function eur(x) { return r2(x).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'; }
function period(d = today()) { return d.slice(0, 7); }
function prevPeriod(p = period()) { const [y, m] = p.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`; }
function periodEnd(p) { const [y, m] = p.split('-').map(Number); return today(new Date(y, m, 0, 12)); }

// Jours fériés français
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad(month)}-${pad(day)}`;
}
function holidays(y) {
  const e = easter(y);
  return new Set([`${y}-01-01`, addDays(e, 1), `${y}-05-01`, `${y}-05-08`, addDays(e, 39), addDays(e, 50), `${y}-07-14`, `${y}-08-15`, `${y}-11-01`, `${y}-11-11`, `${y}-12-25`]);
}
function isWorkingDay(d) { const wd = new Date(d + 'T12:00:00').getDay(); return wd !== 0 && wd !== 6 && !holidays(Number(d.slice(0, 4))).has(d); }
function workingDays(a, b) { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkingDay(d)) n++; return n; }
function nextWorkingDay(d = today()) { let x = addDays(d, 1); while (!isWorkingDay(x)) x = addDays(x, 1); return x; }

// ───────── Schéma de base ─────────
const SQLTYPE = { int: 'BIGINT', bool: 'INTEGER', ref: 'BIGINT', num: 'DOUBLE PRECISION', money: 'DOUBLE PRECISION' };
function migrate() {
  db.open();
  for (const m of Object.values(S)) {
    const cols = ['id BIGSERIAL PRIMARY KEY', 'created_at TEXT', 'updated_at TEXT', 'created_by BIGINT', 'custom TEXT'];
    const fieldCols = m.fields.filter(f => !f.virtual).map(f => `"${f.name}" ${SQLTYPE[f.type] || 'TEXT'}`);
    db.exec(`CREATE TABLE IF NOT EXISTS "${m.name}" (${cols.concat(fieldCols).join(', ')})`);
    const existing = new Set(db.columns(m.name));
    for (const f of m.fields) if (!f.virtual && !existing.has(f.name)) db.exec(`ALTER TABLE "${m.name}" ADD COLUMN "${f.name}" ${SQLTYPE[f.type] || 'TEXT'}`);
    for (const f of m.fields) if (f.type === 'ref' || f.unique) db.exec(`CREATE INDEX IF NOT EXISTS "ix_${m.name}_${f.name}" ON "${m.name}"("${f.name}")`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS sequences (key TEXT PRIMARY KEY, n BIGINT);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id BIGINT, expires BIGINT, ip TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS login_attempts (id BIGSERIAL PRIMARY KEY, ip TEXT, ts BIGINT, ok INTEGER);
    CREATE TABLE IF NOT EXISTS activity (id BIGSERIAL PRIMARY KEY, model TEXT, record_id BIGINT, ts TEXT, user_login TEXT, kind TEXT, body TEXT, attachment_id BIGINT);
    CREATE INDEX IF NOT EXISTS ix_activity ON activity(model, record_id);
    CREATE TABLE IF NOT EXISTS attachments (id BIGSERIAL PRIMARY KEY, model TEXT, record_id BIGINT, name TEXT, mime TEXT, size BIGINT, data BYTEA, ts TEXT, user_login TEXT);
    CREATE INDEX IF NOT EXISTS ix_attach ON attachments(model, record_id);
    CREATE TABLE IF NOT EXISTS positions (id BIGSERIAL PRIMARY KEY, vehicle_id BIGINT, ts TEXT, lat DOUBLE PRECISION, lng DOUBLE PRECISION, speed DOUBLE PRECISION);
    CREATE INDEX IF NOT EXISTS ix_positions ON positions(vehicle_id, ts);
    ALTER TABLE positions ADD COLUMN IF NOT EXISTS equipment_id BIGINT;
    CREATE INDEX IF NOT EXISTS ix_positions_eq ON positions(equipment_id, ts);
    CREATE TABLE IF NOT EXISTS stock_layers (id BIGSERIAL PRIMARY KEY, item_id BIGINT, warehouse_id BIGINT, qty DOUBLE PRECISION, unit_cost DOUBLE PRECISION, ts TEXT);
    CREATE TABLE IF NOT EXISTS asset_postings (id BIGSERIAL PRIMARY KEY, asset_id BIGINT, year INTEGER, amount DOUBLE PRECISION, kind TEXT, entry_id BIGINT, ts TEXT);
    CREATE TABLE IF NOT EXISTS payroll_runs (period TEXT PRIMARY KEY, status TEXT, entry_id BIGINT, payment_entry_id BIGINT, validated_at TEXT, paid_at TEXT);
    CREATE TABLE IF NOT EXISTS mobile_ops (client_id TEXT PRIMARY KEY, user_id BIGINT, ts TEXT, result TEXT);
  `);
  db.exec('CREATE INDEX IF NOT EXISTS ix_analytic_cc ON analytic_lines(cost_center_id, date)');
  db.exec('CREATE INDEX IF NOT EXISTS ix_jl_account ON journal_lines(account, date)');
  db.exec('CREATE INDEX IF NOT EXISTS ix_audit_ts ON audit_log(ts)');
}

// ───────── Paramètres ─────────
const DEFAULT_SETTINGS = {
  company_name: 'TransLog Express', legal_form: 'SAS', siret: '812 345 678 00025', vat_number: 'FR12812345678', address: '12 rue du Transport, 69007 Lyon',
  phone: '04 72 00 00 00', email: 'contact@translog-express.fr', logo_text: 'TL', color_primary: '#1f5fae', color_secondary: '#f39c12', currency: '€',
  map_lat: 45.75, map_lng: 4.85, map_zoom: 7,
  avg_speed_kmh: 55, service_min: 12, road_coef: 1.3, gps_history_days: 90, gps_simulator: true, telematics_token: '', doc_reminder_days: 30,
  overconsumption_pct: 25, budget_alert_pct: 90, po_threshold: 5000, po_direction_threshold: 25000, three_way_tolerance_pct: 1, stock_valuation: 'cmup',
  scale_peage: 150, scale_carburant: 120, scale_restauration: 21.1, scale_hebergement: 95, scale_autre: 50,
  vat_rate: 20, customer_payment_days: 30, pmss: 3925, monthly_hours: 151.67, overtime_rate_pct: 25, km_allowance: 0.636, driver_cost_coef: 1.45, pas_rate: 4.5,
  public_url: '', smtp_host: '', smtp_port: 587, smtp_user: '', smtp_password: '', smtp_from: 'erp@translog-express.fr',
};
let settingsCache = null;
function settings() {
  if (settingsCache) return settingsCache;
  const s = { ...DEFAULT_SETTINGS };
  for (const r of db.all('SELECT key, value FROM settings')) { try { s[r.key] = JSON.parse(r.value); } catch { s[r.key] = r.value; } }
  if (!s.telematics_token) { s.telematics_token = crypto.randomBytes(16).toString('hex'); db.run('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', 'telematics_token', JSON.stringify(s.telematics_token)); }
  settingsCache = s;
  return s;
}
function setSettings(obj) {
  for (const [k, v] of Object.entries(obj)) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    let val = v;
    if (typeof DEFAULT_SETTINGS[k] === 'number') val = Number(String(v).replace(',', '.'));
    if (typeof DEFAULT_SETTINGS[k] === 'boolean') val = v === true || v === 'true' || v === 1 || v === '1';
    db.run('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', k, JSON.stringify(val));
  }
  settingsCache = null;
  return settings();
}
function resetCaches() { settingsCache = null; keyCache = null; }

// ───────── Numérotation ─────────
function nextRef(prefix, year = new Date().getFullYear()) {
  const key = `${prefix}-${year}`;
  const row = db.one('SELECT n FROM sequences WHERE key=?', key);
  const n = (row ? row.n : 0) + 1;
  db.run('INSERT INTO sequences (key, n) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET n = EXCLUDED.n', key, n);
  return `${prefix}-${year}-${String(n).padStart(5, '0')}`;
}

// ───────── Chiffrement des données sensibles (AES-256-GCM) ─────────
let keyCache = null;
function secretKey() {
  if (keyCache) return keyCache;
  let hex = process.env.KODE_SECRET_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    const f = path.join(db.dataDir(), 'secret.key');
    if (fs.existsSync(f)) hex = fs.readFileSync(f, 'utf8').trim();
    else { hex = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, hex, { mode: 0o600 }); }
  }
  keyCache = Buffer.from(hex, 'hex');
  return keyCache;
}
function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return plain;
  if (String(plain).startsWith('enc:')) return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'enc:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(v) {
  if (!v || !String(v).startsWith('enc:')) return v;
  try {
    const b = Buffer.from(String(v).slice(4), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return '(illisible : clé de chiffrement différente)'; }
}
function mask(v) { if (!v) return v; const s = String(v).replace(/\s/g, ''); return '••••' + s.slice(-4); }

// ───────── Audit & fil d'activité ─────────
function audit(ctx, action, model, recordId, details) {
  db.insert('audit_log', { ts: nowIso(), user_login: ctx && ctx.user ? ctx.user.login : 'système', ip: (ctx && ctx.ip) || '', action, model: model || '', record_id: recordId || null, details: details ? String(details).slice(0, 500) : null, created_at: nowIso() });
}
function activity(model, recordId, body, ctx, kind = 'log', attachmentId = null) {
  db.insert('activity', { model, record_id: recordId, ts: nowIso(), user_login: ctx && ctx.user ? ctx.user.name || ctx.user.login : 'KODE', kind, body, attachment_id: attachmentId });
}
function addAttachment(model, recordId, { name, mime, data }, ctx) {
  let buf = data;
  if (typeof data === 'string') { const m = data.match(/^data:([^;]+);base64,(.*)$/); buf = Buffer.from(m ? m[2] : data, 'base64'); if (m && !mime) mime = m[1]; }
  const id = db.insert('attachments', { model, record_id: recordId, name: name || 'fichier', mime: mime || 'application/octet-stream', size: buf.length, data: buf, ts: nowIso(), user_login: ctx && ctx.user ? ctx.user.login : '' });
  activity(model, recordId, `Pièce jointe : ${name || 'fichier'}`, ctx, 'attachment', id);
  return id;
}

// ───────── E-mails (boîte d'envoi ; SMTP si configuré) ─────────
const net = require('net');
const tls = require('tls');
function sendMail({ to, subject, body, attachmentName }) {
  const s = settings();
  const id = db.insert('outbox', { ts: nowIso(), to_addr: to || '', subject, body, status: s.smtp_host ? 'envoye' : 'simule', attachment_name: attachmentName || null, created_at: nowIso() });
  if (s.smtp_host) smtpSend(s, to, subject, body).catch(e => db.update('outbox', id, { status: 'erreur', body: body + '\n\n[Erreur SMTP] ' + e.message }));
  return id;
}
function smtpSend(s, to, subject, body) {
  return new Promise((resolve, reject) => {
    const port = Number(s.smtp_port) || 587;
    let sock = port === 465 ? tls.connect(port, s.smtp_host, { servername: s.smtp_host }) : net.connect(port, s.smtp_host);
    const cmds = [`EHLO translog`];
    if (s.smtp_user) cmds.push('AUTH LOGIN', Buffer.from(s.smtp_user).toString('base64'), Buffer.from(s.smtp_password || '').toString('base64'));
    cmds.push(`MAIL FROM:<${s.smtp_from}>`, ...String(to).split(/[;,]/).map(x => `RCPT TO:<${x.trim()}>`), 'DATA',
      `From: ${s.smtp_from}\r\nTo: ${to}\r\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n.`, 'QUIT');
    let i = 0;
    sock.setTimeout(15000, () => { sock.destroy(); reject(new Error('Délai SMTP dépassé')); });
    sock.on('data', d => { const code = String(d).slice(0, 3); if (code[0] === '5' || code[0] === '4') { sock.end(); return reject(new Error(String(d).trim())); } if (i < cmds.length) sock.write(cmds[i++] + '\r\n'); else { sock.end(); resolve(); } });
    sock.on('error', reject);
  });
}

class UserError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; this.user = true; } }

module.exports = {
  today, nowIso, addDays, addMonths, daysBetween, r2, eur, period, prevPeriod, periodEnd, holidays, isWorkingDay, workingDays, nextWorkingDay,
  migrate, settings, setSettings, resetCaches, DEFAULT_SETTINGS, nextRef, encrypt, decrypt, mask, audit, activity, addAttachment, sendMail, UserError,
};
