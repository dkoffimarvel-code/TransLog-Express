'use strict';
// Authentification : mots de passe (scrypt), sessions de 12 h, blocage après 10 échecs, jetons d'API.
const crypto = require('crypto');
const db = require('./lib/db');
const C = require('./core');

const SESSION_MS = 12 * 3600 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_FAIL = 10;

function hash(pw) { const salt = crypto.randomBytes(16).toString('hex'); return `scrypt$${salt}$${crypto.scryptSync(String(pw), salt, 32).toString('hex')}`; }
function verify(pw, h) {
  if (!h) return false;
  const [, salt, hx] = String(h).split('$');
  const a = Buffer.from(hx, 'hex'), b = crypto.scryptSync(String(pw), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function failures(ip) {
  const since = Date.now() - LOCK_MS;
  const lastOk = db.val('SELECT MAX(ts) FROM login_attempts WHERE ip=? AND ok=1', ip) || 0;
  return db.val('SELECT COUNT(*) FROM login_attempts WHERE ip=? AND ok=0 AND ts>? AND ts>?', ip, since, lastOk);
}
function login(loginName, password, ip) {
  if (failures(ip) >= MAX_FAIL) {
    C.audit({ ip, user: { login: loginName || '?' } }, 'connexion bloquée', 'users', null, 'Trop de tentatives');
    const e = new C.UserError('Trop de tentatives. Poste bloqué pendant 15 minutes.', 429); throw e;
  }
  const u = db.one('SELECT * FROM users WHERE login=? COLLATE NOCASE', String(loginName || '').trim());
  if (!u || !u.active || !verify(password, u.password_hash)) {
    db.run('INSERT INTO login_attempts (ip, ts, ok) VALUES (?,?,0)', ip, Date.now());
    C.audit({ ip, user: { login: loginName || '?' } }, 'échec de connexion', 'users', u ? u.id : null, null);
    throw new C.UserError('Identifiant ou mot de passe incorrect', 401);
  }
  db.run('INSERT INTO login_attempts (ip, ts, ok) VALUES (?,?,1)', ip, Date.now());
  const token = crypto.randomBytes(32).toString('hex');
  db.run('INSERT INTO sessions (token, user_id, expires, ip, created_at) VALUES (?,?,?,?,?)', token, u.id, Date.now() + SESSION_MS, ip, C.nowIso());
  db.update('users', u.id, { last_login: C.nowIso() });
  C.audit({ ip, user: u }, 'connexion', 'users', u.id, null);
  return { token, user: u };
}
function logout(token, ctx) { db.run('DELETE FROM sessions WHERE token=?', token); if (ctx && ctx.user) C.audit(ctx, 'déconnexion', 'users', ctx.user.id); }
function userFromToken(token) {
  if (!token) return null;
  const s = db.one('SELECT * FROM sessions WHERE token=?', token);
  if (!s || s.expires < Date.now()) { if (s) db.run('DELETE FROM sessions WHERE token=?', token); return null; }
  const u = db.get('users', s.user_id);
  if (!u || !u.active) { db.run('DELETE FROM sessions WHERE user_id=?', s.user_id); return null; }
  return u;
}
function userFromApiToken(token) {
  if (!token) return null;
  const u = db.one('SELECT * FROM users WHERE api_token=? AND active=1', token);
  return u || userFromToken(token);
}
function newApiToken(userId) { const t = 'kode_' + crypto.randomBytes(24).toString('hex'); db.update('users', userId, { api_token: t }); return t; }

module.exports = { hash, verify, login, logout, userFromToken, userFromApiToken, newApiToken, SESSION_MS };
