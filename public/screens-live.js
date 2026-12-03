/* TransLog Express — carte temps réel du tracking : véhicules, engins et expéditions en direct */
'use strict';
(function () {
  const K = window.KODE;
  const { esc, $, $$, num, get, pill } = K;
  const S = K.screens;
  const KIND = { vehicle: 'Véhicule', equipment: 'Engin', shipment: 'Expédition' };
  const EQ_STATE = { en_mouvement: 'En mouvement', a_l_arret: 'À l\'arrêt', hors_site: 'Hors site', sans_signal: 'Sans signal' };
  const EQ_COLOR = { en_mouvement: '#27ae60', a_l_arret: '#1f5fae', hors_site: '#c0392b', sans_signal: '#7f8c8d' };
  const V_COLOR = { en_circulation: '#27ae60', disponible: '#1f5fae', en_maintenance: '#e67e22', panne: '#c0392b', immobilise: '#c0392b' };
  const since = ts => { if (!ts) return '—'; const m = Math.round((Date.now() - new Date(String(ts).replace(' ', 'T')).getTime()) / 60000); return m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `il y a ${Math.floor(m / 1440)} j`; };

  S.live_map = async (main, q) => {
    const layersOn = new Set(String(q.layers || 'vehicle,equipment,shipment').replace('equipment', 'equipment').split(',').map(x => (x === 'vehicles' ? 'vehicle' : x === 'shipments' ? 'shipment' : x)));
    let focus = q.focus ? { type: q.focus.split(':')[0], id: Number(q.focus.split(':')[1]) } : null;
    let filter = '', data = null;
    main.innerHTML = `<div class="toolbar"><h1>Carte temps réel</h1>
        ${['vehicle', 'equipment', 'shipment'].map(k => `<label class="chk"><input type="checkbox" data-layer="${k}" ${layersOn.has(k) ? 'checked' : ''}> ${k === 'vehicle' ? 'Véhicules' : k === 'equipment' ? 'Engins' : 'Expéditions'}</label>`).join('')}
        <span class="spacer"></span><span class="live-dot" id="lvDot" title="Flux temps réel"></span><span class="muted" id="lvInfo">Connexion au flux…</span></div>
      <div class="kpis" id="lvKpis"></div>
      <div class="grid" style="grid-template-columns:1fr 340px;gap:10px">
        <div id="lvMap" class="map" style="height:68vh"></div>
        <div class="card" style="max-height:68vh;overflow:auto;padding:8px"><input class="ctl" id="lvQ" placeholder="Filtrer (immatriculation, engin, expédition…)" style="width:100%;margin-bottom:6px"><div id="lvPanel"></div><div id="lvList"></div></div>
      </div>`;
    const map = window.L ? L.map($('#lvMap')).setView([K.ME.branding.map_lat || 45.75, K.ME.branding.map_lng || 4.85], K.ME.branding.map_zoom || 7) : null;
    if (map) { L.tileLayer('/api/tiles/{z}/{x}/{y}', { maxZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map); K._map = map; }
    else $('#lvMap').innerHTML = '<p class="muted" style="padding:20px">Fond de carte indisponible (pas d\'accès à Internet) : les positions sont listées à droite et se mettent à jour en direct.</p>';
    const layer = map && L.layerGroup().addTo(map), trailLayer = map && L.layerGroup().addTo(map);
    const markers = {}; let fitted = false;

    const items = () => {
      if (!data) return [];
      const all = [
        ...(layersOn.has('vehicle') ? data.vehicles.map(v => ({ ...v, type: 'vehicle', color: v.stale ? '#7f8c8d' : V_COLOR[v.status] || '#7f8c8d', sub: [v.driver, v.tour && `tournée ${v.tour}`].filter(Boolean).join(' · ') })) : []),
        ...(layersOn.has('equipment') ? data.equipment.map(e => ({ ...e, type: 'equipment', color: EQ_COLOR[e.state] || '#7f8c8d', sub: `${e.name} · ${e.site}` })) : []),
        ...(layersOn.has('shipment') ? data.shipments.map(s => ({ ...s, type: 'shipment', color: s.status === 'incident' ? '#c0392b' : '#f39c12', sub: `${s.client} → ${s.destination}` })) : []),
      ];
      // En tête de liste : alertes (hors site, sans signal, incident), puis ce qui roule, puis le reste
      const rank = x => (x.state === 'hors_site' || x.status === 'incident' ? 0 : x.state === 'sans_signal' ? 1 : x.type === 'shipment' ? 2 : (Number(x.speed) || 0) > 0 ? 3 : 4);
      all.sort((p, q) => rank(p) - rank(q) || String(p.label).localeCompare(String(q.label)));
      const f = filter.toLowerCase();
      return f ? all.filter(x => `${x.label} ${x.sub || ''}`.toLowerCase().includes(f)) : all;
    };
    const keyOf = x => `${x.type}:${x.id}`;
    function draw() {
      const list = items();
      const c = data.counts;
      $('#lvKpis').innerHTML = `${K.kpi('Véhicules en mouvement', num(c.vehicles_moving), `sur ${num(c.vehicles)} localisés`)}${K.kpi('Engins en activité', num(c.equipment_moving), `sur ${num(c.equipment)} équipés`)}
        ${K.kpi('Engins hors site', num(c.equipment_out), '', '#/m/equipment?filters=hors_site')}${K.kpi('Balises sans signal', num(c.equipment_silent), '', '#/m/equipment?filters=sans_signal')}${K.kpi('Expéditions suivies en direct', num(c.shipments))}`;
      if (map) {
        const seen = new Set();
        for (const x of list) {
          const k = keyOf(x); seen.add(k);
          const tip = `<b>${esc(KIND[x.type])} ${esc(x.label)}</b><br>${esc(x.sub || '')}<br>${x.speed != null ? num(x.speed) + ' km/h · ' : ''}${esc(since(x.at))}`;
          const sel = focus && focus.type === x.type && focus.id === x.id;
          const opts = { radius: x.type === 'equipment' ? 6 : x.type === 'shipment' ? 8 : 7, color: sel ? '#111' : '#fff', weight: sel ? 3 : 1.5, fillColor: x.color, fillOpacity: 0.95 };
          if (markers[k]) { markers[k].setLatLng([x.lat, x.lng]).setStyle(opts).setTooltipContent(tip); }
          else { markers[k] = (x.type === 'shipment' ? L.circleMarker([x.lat, x.lng], { ...opts, dashArray: '3' }) : L.circleMarker([x.lat, x.lng], opts)).bindTooltip(tip).addTo(layer); markers[k].on('click', () => select(x.type, x.id)); }
        }
        for (const k of Object.keys(markers)) if (!seen.has(k)) { layer.removeLayer(markers[k]); delete markers[k]; }
        if (!fitted && list.length) { fitted = true; if (focus) { const f = list.find(x => x.type === focus.type && x.id === focus.id); if (f) map.setView([f.lat, f.lng], 15); } else map.fitBounds(list.map(x => [x.lat, x.lng]), { maxZoom: 12, padding: [20, 20] }); }
      }
      $('#lvList').innerHTML = list.length ? `<table class="list"><tbody>${list.slice(0, 300).map(x => `<tr class="clickable ${focus && focus.type === x.type && focus.id === x.id ? 'sel-row' : ''}" data-k="${x.type}:${x.id}">
          <td><span class="dot" style="background:${x.color}"></span></td><td><b>${esc(x.label)}</b> <span class="muted">${esc(KIND[x.type])}</span><br><span class="muted">${esc(x.sub || '')}</span></td>
          <td class="num">${x.speed != null ? num(x.speed) + ' km/h' : ''}<br><span class="muted">${esc(since(x.at))}</span></td></tr>`).join('')}</tbody></table>${list.length > 300 ? `<p class="muted">300 premiers sur ${list.length}</p>` : ''}` : '<p class="muted">Aucune position pour ces filtres.</p>';
      $$('[data-k]', $('#lvList')).forEach(tr => tr.onclick = () => { const [t, i] = tr.dataset.k.split(':'); select(t, Number(i)); });
      if (focus) panel();
    }
    function panel() {
      const all = data ? [...data.vehicles.map(v => ({ ...v, type: 'vehicle' })), ...data.equipment.map(e => ({ ...e, type: 'equipment' })), ...data.shipments.map(s => ({ ...s, type: 'shipment' }))] : [];
      const x = all.find(a => a.type === focus.type && a.id === focus.id);
      if (!x) { $('#lvPanel').innerHTML = ''; return; }
      const link = x.type === 'vehicle' ? `#/m/vehicles/${x.id}` : x.type === 'equipment' ? `#/m/equipment/${x.id}` : `#/m/shipments/${x.id}`;
      const rows = x.type === 'vehicle' ? [['Statut', esc(x.status)], ['Conducteur', esc(x.driver || '—')], ['Tournée', esc(x.tour || '—')], ['Prochain arrêt', esc(x.next || '—')]]
        : x.type === 'equipment' ? [['État', pill(x.state === 'hors_site' ? 'critique' : x.state === 'sans_signal' ? 'annulee' : x.state === 'en_mouvement' ? 'ok' : 'info', EQ_STATE[x.state] || '—')], ['Site', esc(x.site)], ['Distance au site', x.distance_site_m == null ? '—' : num(x.distance_site_m) + ' m'], ['Utilisation du jour', `${num(x.used_min || 0)} min`]]
          : [['Client', esc(x.client)], ['Destination', esc(x.destination)], ['Statut', esc(x.status === 'incident' ? 'Incident' : 'En transit')], ['Arrivée estimée', esc(x.eta || x.expected_date || '—')], ['Position', x.source === 'flotte' ? 'GPS du véhicule TransLog' : 'API du transporteur']];
      $('#lvPanel').innerHTML = `<div class="card" style="margin:0 0 8px"><h3 style="margin:0 0 6px">${esc(KIND[x.type])} ${esc(x.label)}</h3>
        <table class="kv">${rows.map(([k, v]) => `<tr><td class="muted">${esc(k)}</td><td>${v}</td></tr>`).join('')}<tr><td class="muted">Vitesse</td><td>${x.speed != null ? num(x.speed) + ' km/h' : '—'}</td></tr><tr><td class="muted">Dernière position</td><td>${esc(since(x.at))}</td></tr><tr><td class="muted">Coordonnées</td><td>${Number(x.lat).toFixed(5)}, ${Number(x.lng).toFixed(5)}</td></tr></table>
        <div class="toolbar" style="margin-top:6px"><a class="btn sm" href="${link}">Ouvrir la fiche</a><button class="btn sm" id="lvClose">Fermer</button></div></div>`;
      $('#lvClose').onclick = () => { focus = null; if (trailLayer) trailLayer.clearLayers(); $('#lvPanel').innerHTML = ''; draw(); };
    }
    async function select(type, id) {
      focus = { type, id };
      draw();
      if (!map) return;
      const t = await get(`/api/s/live_trail?type=${type}&id=${id}&hours=${type === 'equipment' ? 8 : 4}`);
      if (!main.isConnected) return;
      trailLayer.clearLayers();
      if (t.points.length > 1) { const pl = L.polyline(t.points.map(p => [p.lat, p.lng]), { color: type === 'equipment' ? '#8e44ad' : '#1f5fae', weight: 3, opacity: 0.8 }).addTo(trailLayer); map.fitBounds(pl.getBounds(), { padding: [40, 40], maxZoom: 16 }); }
      const m = markers[`${type}:${id}`]; if (m) map.setView(m.getLatLng(), Math.max(map.getZoom(), type === 'equipment' ? 16 : 11));
    }
    $$('[data-layer]', main).forEach(cb => cb.onchange = () => { cb.checked ? layersOn.add(cb.dataset.layer) : layersOn.delete(cb.dataset.layer); if (data) draw(); });
    $('#lvQ').oninput = e => { filter = e.target.value.trim(); if (data) draw(); };

    // Flux instantané (Server-Sent Events) ; repli sur une interrogation toutes les 10 s
    const onData = d => { if (!main.isConnected) return; data = d; $('#lvInfo').textContent = `Mis à jour ${new Date(d.ts).toLocaleTimeString('fr-FR')}`; draw(); };
    data = await get('/api/s/live_map'); onData(data);
    if (focus) select(focus.type, focus.id);
    if (window.EventSource) {
      const es = new EventSource('/api/tracking/live');
      es.addEventListener('snapshot', ev => { $('#lvDot') && $('#lvDot').classList.add('on'); onData(JSON.parse(ev.data)); });
      es.onerror = () => { const d = $('#lvDot'); if (d) d.classList.remove('on'); };
      K.onLeave(() => es.close());
    } else K.every(() => get('/api/s/live_map').then(onData).catch(() => {}), 10000);
  };
})();
