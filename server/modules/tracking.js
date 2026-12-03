'use strict';
// Tracking : suivi public par code, API des transporteurs (jeton par transporteur), notifications client
// aux étapes clés, tour de contrôle des expéditions en cours (retards, silences, position de la flotte).
const crypto = require('crypto');
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const G = require('../lib/geo');
const { UserError, r2 } = C;

let muted = false; // jeu de démonstration : pas de notifications
const mute = v => { muted = !!v; };
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const nowTs = () => C.nowIso().replace('T', ' ').slice(0, 19);
const shipStatus = s => E.groupLabel(require('../schema').shipments.fieldMap.status, s);

// ───────── Notifications client ─────────
const NOTIFY = { 'Prise en charge': 'a été prise en charge par le transporteur', 'En transit': 'a été prise en charge et est en route', 'En cours de livraison': 'est en cours de livraison aujourd\'hui', 'Livrée': 'a été livrée',
  'Incident': 'rencontre un incident d\'acheminement', 'Dédouanée': 'a été dédouanée', 'Retenue en douane': 'est retenue en douane' };
function publicUrl(code) { const base = String(C.settings().public_url || '').replace(/\/$/, ''); return `${base}/suivi?code=${code}`; }
function notify(shipmentId, status, comment) {
  if (muted || !NOTIFY[status]) return;
  const s = db.get('shipments', shipmentId);
  if (!s) return;
  const cl = db.get('clients', s.client_id);
  if (!cl || cl.tracking_notify === 0) return;
  const to = cl.tracking_email || cl.email;
  if (!to) return;
  // Une seule notification par étape et par expédition (les API transporteurs peuvent répéter un statut)
  if (db.val('SELECT COUNT(*) FROM tracking_notifications WHERE shipment_id=? AND event=?', s.id, status)) return;
  const company = C.settings().company_name;
  const subject = `Votre expédition ${s.ref} ${NOTIFY[status]}`;
  const body = `Bonjour,\n\nL'expédition ${s.ref} à destination de ${s.consignee} ${NOTIFY[status]}.${status === 'Incident' && comment ? `\nMotif : ${comment}.` : ''}${s.expected_date && status !== 'Livrée' ? `\nLivraison prévue le ${s.expected_date.split('-').reverse().join('/')}.` : ''}\n\nSuivre l'expédition : ${publicUrl(s.public_code)}\n\n${company}`;
  C.sendMail({ to, subject, body });
  db.insert('tracking_notifications', { ts: nowTs(), shipment_id: s.id, client_id: s.client_id, email: to, event: status, subject, created_at: C.nowIso() });
}

// ───────── Suivi public (sans connexion) ─────────
const hits = new Map();
function rateLimit(ip) {
  const now = Date.now(); const h = (hits.get(ip) || []).filter(t => now - t < 60000);
  h.push(now); hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  if (h.length > 30) throw new UserError('Trop de recherches : réessayez dans une minute.', 429);
}
const STEPS = [['a_planifier', 'Enregistrée'], ['planifiee', 'Planifiée'], ['en_transit', 'En route'], ['livree', 'Livrée']];
// Ville seule (sans n° ni code postal) : la page publique ne montre jamais l'adresse complète
const cityOf = addr => { const last = String(addr || '').split(',').pop().trim(); return last.split(/\s+/).filter(w => !/\d/.test(w)).join(' ') || last; };
function publicTracking(code, ip) {
  rateLimit(ip || '?');
  const c = String(code || '').trim().toUpperCase();
  if (!/^TL[A-Z0-9]{8}$/.test(c)) throw new UserError('Code de suivi invalide : il commence par TL et compte 10 caractères.', 400);
  const s = db.one('SELECT * FROM shipments WHERE public_code=?', c);
  if (!s) throw new UserError('Aucune expédition ne correspond à ce code.', 404);
  const events = db.all('SELECT ts, status, location FROM shipment_events WHERE shipment_id=? ORDER BY ts DESC, id DESC', s.id)
    .map(e => ({ ts: e.ts, status: e.status, location: e.location ? cityOf(e.location) : null }));
  const live = liveInfo(s);
  const st = s.status === 'incident' ? 'en_transit' : s.status;
  const idx = STEPS.findIndex(x => x[0] === st);
  return {
    code: c, company: C.settings().company_name, status: s.status, statusLabel: shipStatus(s.status), incident: s.status === 'incident',
    steps: STEPS.map(([k, l], i) => ({ key: k, label: l, done: s.status !== 'annulee' && i <= idx })),
    destination: cityOf(s.address), country: s.country_dest || 'FR', packages: s.packages, ship_date: s.ship_date, expected_date: s.expected_date,
    eta: live && live.eta ? live.eta : s.eta, distance_km: live ? live.distance_km : null, delivered_at: s.delivered_at,
    // Position approximative (≈ 1 km) et récente uniquement : jamais la position exacte du véhicule
    position: ['en_transit', 'incident'].includes(s.status) && s.cur_lat != null && s.pos_at && (Date.now() - new Date(String(s.pos_at).replace(' ', 'T')).getTime()) < 6 * 3600000
      ? { lat: Math.round(s.cur_lat * 100) / 100, lng: Math.round(s.cur_lng * 100) / 100, at: s.pos_at } : null,
    receiver: s.receiver ? s.receiver.split(' ').map((w, i) => (i ? w[0] + '.' : w)).join(' ') : null,
    customs: s.customs_required ? (s.customs_declaration_id ? (['mainlevee', 'apuree'].includes((db.get('customs_declarations', s.customs_declaration_id) || {}).status) ? 'Dédouanée' : 'En cours de dédouanement') : 'Formalités douanières à venir') : null,
    events,
  };
}
// Position de la flotte : véhicule de la tournée, distance restante et heure estimée du point de livraison
function liveInfo(s) {
  if (!s.transport_order_id || !['planifiee', 'en_transit'].includes(s.status)) return null;
  const st = db.one(`SELECT ts.eta, ts.lat, ts.lng, ts.status, t.status tour_status, t.date, v.plate, v.lat vlat, v.lng vlng, v.last_pos_at
    FROM tour_stops ts JOIN tours t ON t.id=ts.tour_id LEFT JOIN vehicles v ON v.id=t.vehicle_id WHERE ts.transport_order_id=? ORDER BY ts.id DESC LIMIT 1`, s.transport_order_id);
  if (!st) return null;
  const moving = st.tour_status === 'en_cours' && st.vlat != null && st.lat != null;
  return { eta: st.eta ? `${st.date} ${st.eta}` : null, plate: st.plate, distance_km: moving ? Math.round(G.road({ lat: st.vlat, lng: st.vlng }, { lat: st.lat, lng: st.lng })) : null, last_pos_at: moving ? st.last_pos_at : null, tour_status: st.tour_status };
}

// ───────── API des transporteurs ─────────
const CODES = {
  PICKED_UP: { label: 'Prise en charge', status: 'en_transit' }, IN_TRANSIT: { label: 'En transit', status: 'en_transit' }, HUB: { label: 'Arrivée en agence', status: 'en_transit' },
  OUT_FOR_DELIVERY: { label: 'En cours de livraison', status: 'en_transit' }, DELIVERED: { label: 'Livrée', status: 'livree' }, EXCEPTION: { label: 'Incident', status: 'incident' },
};
function carrierFromToken(token) {
  if (!token || String(token).length < 20) return null;
  return db.one('SELECT * FROM carriers WHERE api_token_hash=? AND COALESCE(active,1)=1', sha(token));
}
function carrierEvents(token, body) {
  const carrier = carrierFromToken(token);
  if (!carrier) throw new UserError('Jeton transporteur absent ou invalide', 401);
  const list = Array.isArray(body && body.events) ? body.events : [body || {}];
  if (list.length > 500) throw new UserError('500 événements au plus par appel.');
  const L = require('./logistics');
  const out = { accepted: 0, duplicates: 0, rejected: [] };
  for (const ev of list) {
    const tracking = String(ev.tracking || '').trim();
    try {
      const code = CODES[String(ev.status || '').toUpperCase()];
      if (!code) throw new Error(`statut inconnu « ${ev.status} » (attendus : ${Object.keys(CODES).join(', ')})`);
      const s = db.one('SELECT * FROM shipments WHERE tracking=? AND carrier_id=?', tracking, carrier.id);
      if (!s) throw new Error('n° de suivi inconnu pour ce transporteur');
      if (['livree', 'annulee'].includes(s.status)) throw new Error(`expédition clôturée (${shipStatus(s.status)})`);
      if (s.status === 'a_planifier') throw new Error('expédition non encore confiée');
      const ts = ev.ts ? String(ev.ts).replace('T', ' ').slice(0, 19) : nowTs();
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(ts)) throw new Error('horodatage invalide (ISO 8601 attendu)');
      if (db.val('SELECT COUNT(*) FROM shipment_events WHERE shipment_id=? AND status=? AND ts=?', s.id, code.label, ts)) { out.duplicates++; continue; }
      const lat = ev.lat != null && ev.lat !== '' ? Number(ev.lat) : null, lng = ev.lng != null && ev.lng !== '' ? Number(ev.lng) : null;
      if ((lat != null || lng != null) && !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new Error('coordonnées GPS invalides (lat, lng en degrés décimaux)');
      const opts = { source: 'transporteur', carrier_id: carrier.id, ts, lat, lng };
      if (lat != null && code.status !== 'livree') require('./geoloc').carrierPosition(s.id, lat, lng, ts);
      const loc = ev.location ? String(ev.location).slice(0, 120) : null;
      const comment = ev.comment ? String(ev.comment).slice(0, 300) : null;
      if (ev.eta) db.update('shipments', s.id, { eta: String(ev.eta).replace('T', ' ').slice(0, 16) });
      if (code.status === 'livree') L.markDelivered(s, ev.receiver ? String(ev.receiver).slice(0, 80) : null, ts, opts);
      else {
        const upd = { status: code.status };
        if (code.status === 'incident') upd.incident = comment || 'Incident signalé par le transporteur';
        db.update('shipments', s.id, upd);
        L.addEvent(s.id, code.label, loc, comment, opts);
      }
      out.accepted++;
    } catch (e) { out.rejected.push({ tracking, error: e.message }); }
  }
  db.update('carriers', carrier.id, { api_last_call: C.nowIso() });
  return out;
}
E.register('carriers', {
  actions: {
    api_token: { label: 'Générer un jeton API de suivi', right: 'carrier_tokens', confirm: 'Générer un nouveau jeton ? L\'ancien cessera de fonctionner immédiatement.', run(r, ctx) {
      const t = 'trk_' + crypto.randomBytes(24).toString('hex');
      db.update('carriers', r.id, { api_token_hash: sha(t), api_token_hint: `trk_…${t.slice(-4)}` });
      C.audit(ctx, 'jeton API transporteur', 'carriers', r.id, r.code);
      return { message: `Nouveau jeton généré pour ${r.name} : à transmettre au transporteur`, data: { token: t } };
    } },
    revoke_token: { label: 'Révoquer le jeton API', danger: 1, right: 'carrier_tokens', when: r => !!r.api_token_hint, run(r, ctx) {
      db.update('carriers', r.id, { api_token_hash: null, api_token_hint: null });
      C.audit(ctx, 'révocation jeton API transporteur', 'carriers', r.id, r.code);
      return { message: 'Jeton révoqué' };
    } },
  },
});

// ───────── Tour de contrôle ─────────
function trackingBoard(q = {}) {
  const T = C.today(); const now = Date.now();
  const rows = db.all("SELECT * FROM shipments WHERE status IN ('planifiee','en_transit','incident') ORDER BY expected_date, id").map(s => {
    const live = liveInfo(s);
    const lastMs = s.last_event_at ? new Date(s.last_event_at.replace(' ', 'T')).getTime() : null;
    const silentH = lastMs ? Math.floor((now - lastMs) / 3600000) : null;
    const late = s.expected_date && s.expected_date < T;
    const silent = s.status === 'en_transit' && silentH != null && silentH >= 24;
    return { id: s.id, ref: s.ref, client: E.nameOf('clients', s.client_id), consignee: s.consignee, destination: cityOf(s.address), country: s.country_dest, mode: s.mode,
      carrier: s.carrier_id ? E.nameOf('carriers', s.carrier_id) : null, status: s.status, expected_date: s.expected_date, eta: (live && live.eta) || s.eta, tracking: s.tracking,
      last_event: s.last_event, last_event_at: s.last_event_at, silent_hours: silentH, late, silent, incident: s.status === 'incident' ? s.incident : null,
      plate: live && live.plate, distance_km: live && live.distance_km, public_code: s.public_code,
      customs: s.customs_required ? ((db.get('customs_declarations', s.customs_declaration_id) || {}).status || 'a_creer') : null };
  });
  const filter = q.filter;
  const list = rows.filter(r => !filter || (filter === 'late' && r.late) || (filter === 'silent' && r.silent) || (filter === 'incident' && r.incident) || (filter === 'customs' && r.customs && !['mainlevee', 'apuree'].includes(r.customs)));
  const since = C.addDays(T, -30);
  const otif = db.one("SELECT COUNT(*) n, SUM(CASE WHEN substr(delivered_at,1,10) <= expected_date THEN 1 ELSE 0 END) ok FROM shipments WHERE status='livree' AND substr(delivered_at,1,10) >= ?", since);
  return {
    kpis: { open: rows.length, late: rows.filter(r => r.late).length, silent: rows.filter(r => r.silent).length, incidents: rows.filter(r => r.incident).length,
      customs: rows.filter(r => r.customs && !['mainlevee', 'apuree'].includes(r.customs)).length,
      delivered_today: Number(db.val("SELECT COUNT(*) FROM shipments WHERE status='livree' AND substr(delivered_at,1,10)=?", T)),
      otif: Number(otif.n) ? Math.round(Number(otif.ok) / Number(otif.n) * 1000) / 10 : null,
      api_events_today: Number(db.val("SELECT COUNT(*) FROM shipment_events WHERE source='transporteur' AND substr(ts,1,10)=?", T)),
      notifications_today: Number(db.val('SELECT COUNT(*) FROM tracking_notifications WHERE substr(ts,1,10)=?', T)) },
    rows: list, filter: filter || null,
    bySource: db.all("SELECT source, COUNT(*) n FROM shipment_events WHERE substr(ts,1,10) >= ? GROUP BY source ORDER BY n DESC", C.addDays(T, -7)).map(x => ({ source: x.source || 'interne', n: Number(x.n) })),
  };
}
function trackingApi(ctx) {
  const carriers = db.all('SELECT id, code, name, type, api_token_hint, api_last_call FROM carriers WHERE COALESCE(active,1)=1 ORDER BY name');
  return { endpoint: '/api/tracking/events', header: 'X-Carrier-Token', codes: Object.entries(CODES).map(([k, v]) => ({ code: k, label: v.label })), carriers, canManage: R.has(ctx.user.role, 'carrier_tokens'),
    sample: { events: [{ tracking: 'GEO-202600012', status: 'OUT_FOR_DELIVERY', ts: `${C.today()}T08:15:00`, location: 'Agence de Vénissieux', lat: 45.6975, lng: 4.8869, eta: `${C.today()}T14:30` }, { tracking: 'GEO-202600013', status: 'DELIVERED', ts: `${C.today()}T10:02:00`, location: 'Lyon', receiver: 'M. Martin' }] } };
}
function alerts(ctx) {
  if (!R.can(ctx.user.role, 'tracking', 'r')) return [];
  const b = trackingBoard();
  const out = [];
  if (b.kpis.late) out.push({ app: 'tracking', level: 'warning', label: `${b.kpis.late} expédition(s) en retard sur la date de livraison prévue`, link: '#/s/tracking_board?filter=late' });
  if (b.kpis.silent) out.push({ app: 'tracking', level: 'warning', label: `${b.kpis.silent} expédition(s) en transit sans nouvelle depuis plus de 24 h`, link: '#/s/tracking_board?filter=silent' });
  return out;
}

module.exports = {
  screens: { tracking_board: q => trackingBoard(q), tracking_api: (q, ctx) => trackingApi(ctx), tracking_public: () => ({ url: publicUrl('').replace(/\?code=$/, '') }) },
  actions: {}, actionMode: {}, alerts, notify, mute, publicTracking, carrierEvents, trackingBoard, liveInfo, CODES,
};
