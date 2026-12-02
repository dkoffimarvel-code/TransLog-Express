'use strict';
// Simulateur GPS de démonstration : fait avancer les véhicules en tournée vers leur prochain point.
// Il ne livre pas les points des conducteurs qui ont un compte mobile (ceux-ci livrent depuis le téléphone).
const db = require('../lib/db');
const C = require('../core');
const F = require('../modules/fleet');
const G = require('../lib/geo');

function tick() {
  const tours = db.all("SELECT * FROM tours WHERE date=? AND status='en_cours'", C.today());
  const batch = [];
  for (const t of tours) {
    const v = db.get('vehicles', t.vehicle_id); if (!v) continue;
    const site = db.get('sites', t.site_id);
    const next = db.one("SELECT * FROM tour_stops WHERE tour_id=? AND status='a_livrer' ORDER BY seq LIMIT 1", t.id);
    const target = next || (site ? { lat: site.lat, lng: site.lng } : null);
    if (!target || target.lat == null) continue;
    const cur = v.lat != null ? { lat: v.lat, lng: v.lng } : (site ? { lat: site.lat, lng: site.lng } : target);
    const dist = G.haversine(cur, target);
    const speed = Math.round(45 + Math.random() * 40 + (Math.random() < 0.01 ? 30 : 0));
    const step = (speed * 5) / 3600 * 6; // accéléré ×6 pour la démonstration
    let pos;
    if (dist <= step) {
      pos = target;
      const hasMobile = db.one('SELECT id FROM users WHERE driver_id=? AND active=1', t.driver_id);
      if (next && !hasMobile) {
        db.update('tour_stops', next.id, { status: 'livre', delivered_at: C.nowIso(), receiver: 'Réception (simulation)', proof_code: String(100000 + Math.floor(Math.random() * 899999)) });
        if (next.transport_order_id) db.update('transport_orders', next.transport_order_id, { status: 'livre' });
      }
    } else {
      const f = step / dist;
      pos = { lat: cur.lat + (target.lat - cur.lat) * f, lng: cur.lng + (target.lng - cur.lng) * f };
    }
    batch.push({ vehicle_id: v.id, lat: pos.lat, lng: pos.lng, speed: dist <= step ? 0 : speed, event: Math.random() < 0.004 ? 'harsh_brake' : undefined });
  }
  if (batch.length) F.ingest(batch, { user: { login: 'simulateur', name: 'Simulateur GPS', role: 'admin' }, ip: '' });
}

module.exports = { tick };
