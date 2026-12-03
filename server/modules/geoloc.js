'use strict';
// Géolocalisation temps réel : engins (balises GPS, zone autour du site, usage hors horaires),
// position en direct des expéditions (GPS du véhicule de la tournée ou API du transporteur),
// instantané de la carte du tracking et trajets.
const db = require('../lib/db');
const C = require('../core');
const E = require('../engine');
const R = require('../rights');
const G = require('../lib/geo');
const { r2 } = C;

const SIGNAL_MIN = 30;            // au-delà : « sans signal »
const WORK_HOURS = [6, 20];       // usage normal des engins
const ENGIN_MAX_KMH = 20;
const ageMin = ts => (ts ? (Date.now() - new Date(String(ts).replace(' ', 'T')).getTime()) / 60000 : Infinity);
const hourOf = ts => new Date(String(ts).replace(' ', 'T')).getHours();
const minus10 = ts => stamp(new Date(String(ts).replace(' ', 'T')).getTime() - 600000);

// ───────── Engins ─────────
function findEquipment(p) {
  if (p.equipment_id) return db.get('equipment', Number(p.equipment_id));
  const box = p.box || p.device || p.gps_box;
  if (box) return db.one('SELECT * FROM equipment WHERE gps_box=?', String(box));
  if (p.equipment_ref) return db.one('SELECT * FROM equipment WHERE ref=?', String(p.equipment_ref));
  return null;
}
function equipmentEvent(eq, type, details, pos) {
  // Une alerte du même type au plus toutes les 10 minutes
  if (db.one('SELECT id FROM telematics_events WHERE equipment_id=? AND type=? AND ts >= ?', eq.id, type, minus10(pos.ts))) return null;
  const id = db.insert('telematics_events', { ts: pos.ts, equipment_id: eq.id, type, speed: pos.speed, lat: pos.lat, lng: pos.lng, details, treated: 0, created_at: C.nowIso() });
  return { id, type, equipment_id: eq.id };
}
// Horodatage au format de l'application (« AAAA-MM-JJ HH:MM:SS », heure locale), quel que soit le format reçu
function stamp(v) {
  const d = v ? new Date(v) : new Date();
  if (Number.isNaN(d.getTime())) return C.nowIso();
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}
function ingestEquipment(eq, p) {
  const ts = stamp(p.ts);
  const lat = Number(p.lat), lng = Number(p.lng), speed = Number(p.speed || 0);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return null;
  const pos = { ts, lat, lng, speed };
  const prev = eq.last_pos_at;
  db.insert('positions', { equipment_id: eq.id, ts, lat, lng, speed });
  const site = db.get('sites', eq.site_id);
  const dist = site && site.lat != null ? Math.round(G.haversine({ lat, lng }, site) * 1000) : null;
  const out = dist != null && dist > (Number(eq.geofence_m) || 400);
  const moving = speed > 0.5;
  // Minutes d'utilisation du jour : intervalle depuis la position précédente si l'engin roulait
  let used = Number(eq.moving_min_today) || 0;
  if (!prev || String(prev).slice(0, 10) !== String(ts).slice(0, 10)) used = 0;
  else if (moving) used += Math.min(15, Math.max(0, (new Date(ts) - new Date(prev)) / 60000));
  db.update('equipment', eq.id, { lat, lng, speed, last_pos_at: ts, distance_site_m: dist, moving_min_today: Math.round(used), geo_state: out ? 'hors_site' : moving ? 'en_mouvement' : 'a_l_arret' });
  const events = [];
  if (out) { const e = equipmentEvent(eq, 'sortie_site', `${eq.ref} à ${dist} m de ${site.name} (rayon autorisé ${Number(eq.geofence_m) || 400} m)`, pos); if (e) events.push(e); }
  const h = hourOf(ts);
  if (moving && (h < WORK_HOURS[0] || h >= WORK_HOURS[1])) { const e = equipmentEvent(eq, 'hors_horaires', `${eq.ref} en mouvement à ${String(h).padStart(2, '0')} h`, pos); if (e) events.push(e); }
  if (speed > ENGIN_MAX_KMH) { const e = equipmentEvent(eq, 'survitesse_engin', `${eq.ref} à ${Math.round(speed)} km/h (max ${ENGIN_MAX_KMH})`, pos); if (e) events.push(e); }
  return { events };
}
// Balises muettes : passage en « sans signal »
function refreshSignal() {
  const lim = stamp(Date.now() - SIGNAL_MIN * 60000);
  db.run("UPDATE equipment SET geo_state='sans_signal' WHERE gps_box IS NOT NULL AND status<>'reforme' AND last_pos_at IS NOT NULL AND last_pos_at < ? AND COALESCE(geo_state,'')<>'sans_signal'", lim);
}

// ───────── Expéditions : position en direct ─────────
// Le véhicule d'une tournée transmet sa position à toutes les expéditions qu'il transporte
function afterVehiclePosition(vehicleId, pos) {
  const ids = db.all(`SELECT s.id FROM shipments s JOIN transport_orders o ON o.id=s.transport_order_id JOIN tours t ON t.id=o.tour_id
    WHERE t.vehicle_id=? AND t.status='en_cours' AND s.status IN ('en_transit','incident')`, vehicleId);
  for (const s of ids) db.update('shipments', s.id, { cur_lat: pos.lat, cur_lng: pos.lng, pos_at: stamp(pos.ts), pos_source: 'flotte' });
  return ids.length;
}
function carrierPosition(shipmentId, lat, lng, ts) {
  if (lat == null || lng == null || Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))) return;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  db.update('shipments', shipmentId, { cur_lat: Number(lat), cur_lng: Number(lng), pos_at: stamp(ts), pos_source: 'transporteur' });
}

// ───────── Carte temps réel ─────────
const canAny = (role, apps) => apps.some(a => R.can(role, a, 'r'));
function liveAccess(ctx) {
  const role = ctx.user.role;
  return { vehicles: canAny(role, ['flotte', 'tracking']), equipment: canAny(role, ['engins', 'tracking']), shipments: canAny(role, ['tracking', 'logistique']), drivers: R.can(role, 'flotte', 'r') };
}
function liveSnapshot(ctx, q = {}) {
  const acc = liveAccess(ctx);
  const site = q.site ? Number(q.site) : null;
  const out = { ts: C.nowIso(), vehicles: [], equipment: [], shipments: [] };
  if (acc.vehicles) {
    out.vehicles = db.all(`SELECT v.id, v.plate, v.type, v.status, v.lat, v.lng, v.speed, v.last_pos_at, v.site_id, v.driver_id FROM vehicles v
      WHERE v.status<>'inactif' AND v.lat IS NOT NULL${site ? ' AND v.site_id=?' : ''}`, ...(site ? [site] : [])).map(v => {
      const t = db.one("SELECT id, ref, driver_id FROM tours WHERE vehicle_id=? AND date=? AND status='en_cours' LIMIT 1", v.id, C.today());
      const st = t && db.one("SELECT name, eta FROM tour_stops WHERE tour_id=? AND status='a_livrer' ORDER BY seq LIMIT 1", t.id);
      return { id: v.id, label: v.plate, kind: v.type, status: v.status, lat: v.lat, lng: v.lng, speed: Math.round(v.speed || 0), at: v.last_pos_at, stale: ageMin(v.last_pos_at) > SIGNAL_MIN,
        tour: t ? t.ref : null, next: st ? `${st.name}${st.eta ? ' (' + st.eta + ')' : ''}` : null, driver: acc.drivers ? E.nameOf('drivers', (t && t.driver_id) || v.driver_id) : null };
    });
  }
  if (acc.equipment) {
    out.equipment = db.all(`SELECT * FROM equipment WHERE status<>'reforme' AND lat IS NOT NULL${site ? ' AND site_id=?' : ''}`, ...(site ? [site] : []))
      .map(e => ({ id: e.id, label: e.ref, name: e.name, kind: e.kind, status: e.status, lat: e.lat, lng: e.lng, speed: Math.round(e.speed || 0), at: e.last_pos_at,
        state: ageMin(e.last_pos_at) > SIGNAL_MIN ? 'sans_signal' : e.geo_state, site: E.nameOf('sites', e.site_id), distance_site_m: e.distance_site_m, used_min: e.moving_min_today }));
  }
  if (acc.shipments) {
    out.shipments = db.all("SELECT * FROM shipments WHERE status IN ('en_transit','incident') AND cur_lat IS NOT NULL ORDER BY id")
      .map(s => ({ id: s.id, label: s.ref, client: E.nameOf('clients', s.client_id), status: s.status, lat: s.cur_lat, lng: s.cur_lng, at: s.pos_at, source: s.pos_source,
        destination: String(s.address || '').split(',').pop().trim(), expected_date: s.expected_date, eta: s.eta, stale: ageMin(s.pos_at) > (s.pos_source === 'flotte' ? SIGNAL_MIN : 240) }));
  }
  out.counts = {
    vehicles_moving: out.vehicles.filter(v => v.speed > 0 && !v.stale).length, vehicles: out.vehicles.length,
    equipment: out.equipment.length, equipment_moving: out.equipment.filter(e => e.state === 'en_mouvement').length,
    equipment_out: out.equipment.filter(e => e.state === 'hors_site').length, equipment_silent: out.equipment.filter(e => e.state === 'sans_signal').length,
    shipments: out.shipments.length,
  };
  return out;
}
function liveTrail(ctx, q) {
  const acc = liveAccess(ctx);
  const since = stamp(Date.now() - (Number(q.hours) || 4) * 3600000);
  const sinceSp = since.replace('T', ' ').slice(0, 19);
  if (q.type === 'equipment' && acc.equipment) return { points: db.all('SELECT lat, lng, speed, ts FROM positions WHERE equipment_id=? AND ts >= ? ORDER BY ts', Number(q.id), since) };
  if (q.type === 'vehicle' && acc.vehicles) return { points: db.all('SELECT lat, lng, speed, ts FROM positions WHERE vehicle_id=? AND ts >= ? ORDER BY ts', Number(q.id), since) };
  if (q.type === 'shipment' && acc.shipments) {
    const s = db.get('shipments', Number(q.id));
    if (!s) return { points: [] };
    const t = s.transport_order_id && db.one('SELECT t.vehicle_id FROM transport_orders o JOIN tours t ON t.id=o.tour_id WHERE o.id=?', s.transport_order_id);
    if (t) return { points: db.all('SELECT lat, lng, speed, ts FROM positions WHERE vehicle_id=? AND ts >= ? ORDER BY ts', t.vehicle_id, since) };
    return { points: db.all('SELECT lat, lng, ts FROM shipment_events WHERE shipment_id=? AND lat IS NOT NULL AND ts >= ? ORDER BY ts', s.id, sinceSp) };
  }
  throw new C.UserError('Accès non autorisé', 403);
}
function alerts(ctx) {
  if (!canAny(ctx.user.role, ['engins', 'tracking'])) return [];
  refreshSignal();
  const out = [];
  for (const e of db.all("SELECT * FROM equipment WHERE geo_state='hors_site' AND status<>'reforme' LIMIT 10")) out.push({ app: 'engins', level: 'danger', label: `Engin ${e.ref} hors de son site (${e.distance_site_m} m)`, link: `#/s/live_map?focus=equipment:${e.id}` });
  const silent = db.val("SELECT COUNT(*) FROM equipment WHERE geo_state='sans_signal' AND status<>'reforme'");
  if (silent) out.push({ app: 'engins', level: 'warning', label: `${silent} balise(s) d'engin sans signal depuis plus de ${SIGNAL_MIN} min`, link: '#/m/equipment?filters=sans_signal' });
  return out;
}

module.exports = { screens: { live_map: (q, ctx) => liveSnapshot(ctx, q), live_trail: (q, ctx) => liveTrail(ctx, q) }, actions: {}, actionMode: {}, alerts,
  findEquipment, ingestEquipment, afterVehiclePosition, carrierPosition, liveSnapshot, liveTrail, liveAccess, refreshSignal, stamp, SIGNAL_MIN };
