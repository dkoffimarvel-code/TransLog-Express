'use strict';
const C = require('../core');

function haversine(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return 0;
  const R = 6371, rad = x => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const road = (a, b) => haversine(a, b) * (Number(C.settings().road_coef) || 1.3);
const toMin = t => { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const fromMin = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

// Simule la tournée : km, durée, ETA, contraintes
function simulate(depot, stops, startTime = '07:00') {
  const s = C.settings();
  const speed = Number(s.avg_speed_kmh) || 55, service = Number(s.service_min) || 12;
  let t = toMin(startTime) || 420, km = 0, drive = 0, prev = depot;
  const out = [];
  for (const st of stops) {
    const d = road(prev, st); km += d; const dm = (d / speed) * 60; drive += dm; t += dm;
    const ws = toMin(st.window_start), we = toMin(st.window_end);
    if (ws != null && t < ws) t = ws; // attente
    out.push({ ...st, eta: fromMin(t), late: we != null && t > we });
    t += service; prev = st;
  }
  const back = road(prev, depot); km += back; drive += (back / speed) * 60; t += (back / speed) * 60;
  const startM = toMin(startTime) || 420;
  let amplitude = t - startM;
  if (drive > 270) amplitude += 45; // pause réglementaire
  return { stops: out, km: C.r2(km), drivingMin: Math.round(drive), durationMin: Math.round(amplitude), end: fromMin(startM + amplitude) };
}

// Ordonnancement : plus proche voisin pondéré par les créneaux, puis amélioration 2-opt
function optimize(depot, stops, startTime) {
  if (stops.length <= 2) return stops.slice().sort((a, b) => (toMin(a.window_start) || 0) - (toMin(b.window_start) || 0));
  const rest = stops.slice(); const order = []; let cur = depot;
  while (rest.length) {
    let best = 0, bestScore = Infinity;
    rest.forEach((s, i) => { const sc = road(cur, s) + ((toMin(s.window_end) || 1440) / 60) * 3; if (sc < bestScore) { bestScore = sc; best = i; } });
    cur = rest.splice(best, 1)[0]; order.push(cur);
  }
  const cost = arr => { const r = simulate(depot, arr, startTime); return r.km + r.stops.filter(x => x.late).length * 1000; };
  let improved = true, bestArr = order, bestCost = cost(order), guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < bestArr.length - 1; i++) for (let k = i + 1; k < bestArr.length; k++) {
      const cand = bestArr.slice(0, i).concat(bestArr.slice(i, k + 1).reverse(), bestArr.slice(k + 1));
      const c = cost(cand);
      if (c + 0.01 < bestCost) { bestArr = cand; bestCost = c; improved = true; }
    }
  }
  return bestArr;
}

module.exports = { haversine, road, simulate, optimize, toMin, fromMin };
