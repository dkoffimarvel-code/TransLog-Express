/* TransLog Express — écrans spécifiques */
'use strict';
(function () {
  const K = window.KODE;
  const { esc, $, $$, num, money, kmoney, date, qs, pill, get, post, toast, fail, kpi, hbars, vchart, simpleTable, exportBar } = K;
  const S = K.screens, T = K.tabs;
  const head = (title, extra = '') => `<div class="toolbar"><h1>${esc(title)}</h1>${extra}<span class="spacer"></span></div>`;
  const pct = v => (v == null ? '—' : num(v) + ' %');
  const bindHref = root => $$('[data-href]', root).forEach(tr => tr.onclick = () => { location.hash = tr.dataset.href; });
  const setQ = (screen, q) => K.go(`#/s/${screen}${Object.keys(q).length ? '?' + qs(q) : ''}`);
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const mLabel = p => MONTHS[Number(String(p).slice(5, 7)) - 1] || p;
  const can = app => K.ME.rights.apps[app];

  // ───────── Accueil (personnalisable) ─────────
  S.home = async (main) => {
    const d = await get('/api/s/home');
    const blocks = [];
    if (d.fleet) {
      const k = d.fleet.kpis;
      blocks.push({ id: 'fleet_kpis', app: 'flotte', title: 'Parc automobile', html: `<div class="kpis">${kpi('Véhicules', num(k.vehicles), `Disponibilité ${pct(k.availability)}`, '#/m/vehicles')}${kpi('En maintenance', num(k.in_maintenance), '', '#/m/vehicles?f_status=en_maintenance')}${kpi('Tournées du jour', num(k.tours_today), '', '#/m/tours?filters=aujourdhui')}${kpi('Ordres à planifier', num(k.orders_to_plan), '', '#/m/transport_orders')}${kpi('Conducteurs absents', num(k.absent), `sur ${num(k.drivers)}`)}${kpi('Événements non traités', num(k.events_open), '', '#/m/telematics_events')}</div>` });
      blocks.push({ id: 'tours', app: 'flotte', title: 'Tournées du jour', html: toursTable(d.fleet.toursToday) });
    }
    if (d.finance) {
      const f = d.finance;
      blocks.push({ id: 'finance', app: 'compta', title: 'Finance', html: `<div class="kpis">${kpi('CA du mois', kmoney(f.ca_month))}${kpi('CA de l\'année', kmoney(f.ca_year))}${kpi('Trésorerie', kmoney(f.treasury), '', '#/s/bank')}${kpi('Créances clients', kmoney(f.receivables), `dont échu ${kmoney(f.overdue)}`, '#/s/aged')}${kpi('Factures bloquées', num(f.blocked), '', '#/m/supplier_invoices?f_status=bloquee')}</div>` });
      blocks.push({ id: 'chart', app: 'compta', title: 'Produits et charges par mois', html: vchart(f.months.map(m => ({ label: mLabel(m.period), a: m.produits, b: m.charges })), { a: 'a', b: 'b', labelA: 'Produits', labelB: 'Charges' }) });
    }
    if (d.budget) blocks.push({ id: 'budget', app: 'cdg', title: 'Budget de l\'année', html: `<div class="kpis">${kpi('Budget', kmoney(d.budget.budget))}${kpi('Réalisé', kmoney(d.budget.actual), pct(d.budget.budget ? Math.round(d.budget.actual / d.budget.budget * 1000) / 10 : null) + ' consommé', '#/s/budget')}</div>` });
    if (d.stock) blocks.push({ id: 'stock', app: 'achats', title: 'Stock', html: `<div class="kpis">${kpi('Valeur du stock', kmoney(d.stock.total), '', '#/s/stock')}${kpi('Sous le seuil', num(d.stock.below.length), '', '#/s/replenishment')}${kpi('Commandes en cours', num(d.stock.openPo.count), kmoney(d.stock.openPo.value), '#/m/purchase_orders')}</div>` });
    if (d.payroll) blocks.push({ id: 'payroll', app: 'paie', title: 'Paie', html: `<div class="kpis">${kpi('Effectif payé', num(d.payroll.headcount))}${kpi('Masse salariale brute', kmoney(d.payroll.gross))}${kpi('Coût employeur', kmoney(d.payroll.cost), '', '#/s/payroll_mass')}</div>` });
    if (d.crm) blocks.push({ id: 'crm', app: 'crm', title: 'Commercial', html: `<div class="kpis">${kpi('Opportunités en cours', num(d.crm.open.n), kmoney(d.crm.open.amount) + ' en jeu', '#/s/crm_pipeline')}${kpi('Prévision pondérée', kmoney(d.crm.open.weighted), '', '#/s/crm_pipeline')}${kpi('Taux de transformation', pct(d.crm.winRate), `${num(d.crm.won)} gagnée(s) / ${num(d.crm.lost)} perdue(s)`)}${kpi('Activités en retard ou du jour', num(d.crm.overdue), '', '#/m/crm_activities?filters=en_retard')}</div>` });
    if (d.wms) blocks.push({ id: 'wms', app: 'entrepot', title: 'Entrepôt', html: `<div class="kpis">${d.wms.warehouses.map(w => kpi(w.name, pct(w.occupancy), `${num(w.occupied)} / ${num(w.capacity)} palettes`, '#/s/wms_dashboard')).join('')}${kpi('À préparer', num(d.wms.orders.todo), d.wms.orders.urgent ? `dont ${num(d.wms.orders.urgent)} urgente(s)` : '', '#/m/wms_orders?filters=a_preparer')}${kpi('Réceptions attendues', num(d.wms.receipts), 'jusqu\'à demain', '#/m/wms_receipts?filters=attendues')}</div>` });
    if (d.logistics) blocks.push({ id: 'logistics', app: 'logistique', title: 'Expéditions', html: `<div class="kpis">${kpi('À planifier', num(d.logistics.byStatus.a_planifier || 0), '', '#/m/shipments?filters=a_planifier')}${kpi('En cours', num((d.logistics.byStatus.planifiee || 0) + (d.logistics.byStatus.en_transit || 0)), '', '#/m/shipments?filters=en_cours')}${kpi('Incidents', num(d.logistics.incidents), '', '#/m/shipments?filters=incidents')}${kpi('Livrées à l\'heure (30 j)', pct(d.logistics.otif), `${num(d.logistics.delivered30)} livraison(s)`, '#/s/logistics_dashboard')}</div>` });
    if (d.customs) blocks.push({ id: 'customs', app: 'douane', title: 'Douane', html: `<div class="kpis">${kpi('À déposer', num(d.customs.byStatus.brouillon || 0), '', '#/m/customs_declarations?filters=brouillons')}${kpi('En contrôle', num((d.customs.byStatus.deposee || 0) + (d.customs.byStatus.controle || 0)), '', '#/m/customs_declarations?filters=controle')}${kpi('Départs bloqués', num(d.customs.blocked), 'sans mainlevée', '#/s/customs_dashboard')}${kpi('Délai moyen de mainlevée', d.customs.avgReleaseHours == null ? '—' : num(d.customs.avgReleaseHours) + ' h')}</div>` });
    if (d.tracking) blocks.push({ id: 'tracking', app: 'tracking', title: 'Suivi des expéditions', html: `<div class="kpis">${kpi('En cours', num(d.tracking.open), '', '#/s/tracking_board')}${kpi('En retard', num(d.tracking.late), '', '#/s/tracking_board?filter=late')}${kpi('Sans nouvelle > 24 h', num(d.tracking.silent), '', '#/s/tracking_board?filter=silent')}${kpi('Livrées aujourd\'hui', num(d.tracking.delivered_today))}</div>` });
    // Les modules sur lesquels le profil travaille (écriture) passent en tête
    const prio = b => (b.app && can(b.app) === 'w' ? 0 : 1);
    blocks.sort((a, b) => prio(a) - prio(b));
    blocks.push({ id: 'alerts', title: `Alertes (${d.alerts.length})`, html: d.alerts.length ? d.alerts.slice(0, 15).map(a => `<a class="alert-item ${a.level}" href="${a.link || '#/'}" style="display:block;padding:4px 0">${a.level === 'danger' ? '⛔' : '⚠️'} ${esc(a.label)}</a>`).join('') + (d.alerts.length > 15 ? `<p class="muted">… et ${d.alerts.length - 15} autre(s) (cloche en haut à droite)</p>` : '') : '<p class="muted">Aucune alerte.</p>' });
    const prefs = K.ME.user.prefs || {};
    const dash = prefs.dashboard || {};
    let order = (dash.order || []).filter(id => blocks.some(b => b.id === id));
    for (const b of blocks) if (!order.includes(b.id)) order.push(b.id);
    let hidden = new Set(dash.hidden || []);
    let editing = false;
    const draw = () => {
      main.innerHTML = head(`Bonjour ${K.ME.user.name.split(' ')[0]}`, `<span class="muted">${esc(K.ME.user.roleLabel)}</span>`) +
        `<div class="toolbar">${editing ? '<button class="btn primary" id="dSave">Enregistrer la disposition</button><button class="btn" id="dReset">Réinitialiser</button><button class="btn" id="dCancel">Annuler</button><span class="muted">Masquez (👁) ou déplacez (↑ ↓) les blocs.</span>' : '<button class="btn" id="dEdit">⚙️ Personnaliser</button>'}</div>` +
        order.map((id, i) => { const b = blocks.find(x => x.id === id); const h = hidden.has(id); if (h && !editing) return ''; return `<div class="card dash-block" data-b="${id}" style="${h ? 'opacity:.45' : ''}"><h3>${esc(b.title)}</h3>${editing ? `<div class="dash-tools"><button class="btn sm" data-up="${i}">↑</button><button class="btn sm" data-down="${i}">↓</button><button class="btn sm" data-hide="${id}">${h ? 'Afficher' : '👁 Masquer'}</button></div>` : ''}${h ? '' : b.html}</div>`; }).join('');
      bindHref(main);
      if (!editing) { $('#dEdit').onclick = () => { editing = true; draw(); }; return; }
      $$('[data-up]', main).forEach(b => b.onclick = () => { const i = Number(b.dataset.up); if (i > 0) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); } });
      $$('[data-down]', main).forEach(b => b.onclick = () => { const i = Number(b.dataset.down); if (i < order.length - 1) { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); } });
      $$('[data-hide]', main).forEach(b => b.onclick = () => { const id = b.dataset.hide; hidden.has(id) ? hidden.delete(id) : hidden.add(id); draw(); });
      $('#dCancel').onclick = () => { editing = false; order = (dash.order || []).concat(blocks.map(b => b.id)).filter((x, i, a) => a.indexOf(x) === i && blocks.some(b => b.id === x)); hidden = new Set(dash.hidden || []); draw(); };
      $('#dReset').onclick = () => { order = blocks.map(b => b.id); hidden = new Set(); draw(); };
      $('#dSave').onclick = async () => { try { const r = await K.api('PUT', '/api/me/prefs', { dashboard: { order, hidden: [...hidden] } }); K.ME.user.prefs = r.prefs; Object.assign(dash, r.prefs.dashboard); editing = false; toast('Disposition enregistrée'); draw(); } catch (e) { fail(e); } };
    };
    draw();
  };
  function toursTable(rows) {
    return rows.length ? simpleTable(['Tournée', 'Statut', 'Conducteur', 'Véhicule', 'Km', 'Avancement'], rows.map(t => ({ _href: `#/m/tours/${t.id}`, cells: [esc(t.ref), pill(t.status, { en_cours: 'En cours', planifiee: 'Planifiée', terminee: 'Terminée' }[t.status] || t.status), esc(t.driver), esc(t.vehicle), num(t.km), `${t.done}/${t.stops} <div class="bar" style="width:90px;display:inline-block;vertical-align:middle"><i style="width:${t.stops ? t.done / t.stops * 100 : 0}%"></i></div>`] })), { numCols: [4] }) : '<p class="muted">Aucune tournée aujourd\'hui.</p>';
  }

  // ───────── Flotte ─────────
  S.fleet_dashboard = async main => {
    const d = await get('/api/s/fleet_dashboard');
    const k = d.kpis;
    const al = (await get('/api/alerts')).filter(a => a.app === 'flotte' || a.app === 'engins');
    main.innerHTML = head('Tableau de bord flotte') + `<div class="kpis">
      ${kpi('Véhicules', num(k.vehicles), '', '#/m/vehicles')}${kpi('Disponibilité', pct(k.availability))}${kpi('En maintenance', num(k.in_maintenance), '', '#/m/vehicles?f_status=en_maintenance')}
      ${kpi('Conducteurs', num(k.drivers), `${num(k.absent)} absent(s)`, '#/m/drivers')}${kpi('Tournées du jour', num(k.tours_today), '', '#/m/tours?filters=aujourdhui')}${kpi('Ordres à planifier', num(k.orders_to_plan), '', '#/m/transport_orders')}
      ${kpi('Carburant du mois', money(k.fuel_month), '', '#/m/fuel_logs')}${kpi('Maintenance du mois', money(k.maintenance_month), '', '#/m/work_orders')}${kpi('Km du mois', num(k.km_month))}${kpi('Événements non traités', num(k.events_open), '', '#/m/telematics_events')}</div>
      <div class="grid g2"><div class="card"><h3>Répartition par statut</h3>${hbars(d.byStatus.map(s => ({ label: s.label, value: s.n })))}</div>
      <div class="card"><h3>Répartition par type</h3>${hbars(d.byType.map(s => ({ label: s.label, value: s.n })))}</div></div>
      <div class="card"><h3>Tournées du jour</h3>${toursTable(d.toursToday)}</div>
      <div class="card"><h3>Alertes (${al.length})</h3>${al.slice(0, 30).map(a => `<a class="alert-item ${a.level}" href="${a.link || '#/'}" style="display:block;padding:3px 0">${a.level === 'danger' ? '⛔' : '⚠️'} ${esc(a.label)}</a>`).join('') || '<p class="muted">Aucune alerte.</p>'}</div>`;
    bindHref(main);
  };

  // Carte Leaflet générique
  function makeMap(el, center, zoom) {
    if (!window.L) { el.innerHTML = '<p class="muted" style="padding:20px">Fond de carte indisponible (pas d\'accès à Internet) : les positions sont listées ci-dessous.</p>'; return null; }
    const map = L.map(el).setView(center, zoom);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
    K._map = map;
    return map;
  }
  const VCOLOR = { en_circulation: '#27ae60', disponible: '#1f5fae', en_maintenance: '#e67e22', panne: '#c0392b', immobilise: '#c0392b' };
  S.map = async (main, q) => {
    const b = K.ME.branding;
    main.innerHTML = head('Carte temps réel', `<select class="ctl" id="mSite" style="width:auto"><option value="">Tous les sites</option></select><span class="muted" id="mInfo"></span>`) +
      `<div class="grid" style="grid-template-columns:1fr 300px;gap:10px"><div id="map" class="map" style="height:70vh"></div><div class="card" id="vPanel" style="max-height:70vh;overflow:auto"><p class="muted">Cliquez sur un véhicule pour afficher sa fiche résumée.</p></div></div><div id="mList"></div>`;
    const map = makeMap($('#map'), [b.map_lat, b.map_lng], b.map_zoom);
    let layer = map && L.layerGroup().addTo(map), trailLayer = map && L.layerGroup().addTo(map), first = true, selected = q.vehicle ? Number(q.vehicle) : null;
    const load = async () => {
      const d = await get(`/api/s/map?${qs({ site: $('#mSite') && $('#mSite').value, vehicle: selected })}`);
      if (!$('#mSite')) return; // écran quitté entre-temps
      if (first) {
        $('#mSite').innerHTML = '<option value="">Tous les sites</option>' + d.sites.filter(s => s.type === 'depot').map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
        $('#mSite').onchange = load;
        if (map) {
          for (const z of d.zones) L.circle([z.lat, z.lng], { radius: (z.radius_km || 1) * 1000, color: z.type === 'interdite' ? '#c0392b' : z.type === 'restreinte' ? '#e67e22' : '#1f5fae', weight: 1, fillOpacity: 0.05 }).bindTooltip(`${z.name}${z.restriction ? ' — ' + z.restriction : ''}`).addTo(map);
          for (const s of d.sites) L.marker([s.lat, s.lng], { title: s.name }).bindTooltip(s.name).addTo(map);
        }
        first = false;
      }
      const moving = d.vehicles.filter(v => v.status === 'en_circulation').length;
      $('#mInfo').textContent = `${d.vehicles.length} véhicule(s) localisé(s), ${moving} en circulation · actualisation toutes les 10 s`;
      if (map) {
        layer.clearLayers(); trailLayer.clearLayers();
        for (const v of d.vehicles) {
          const mk = L.circleMarker([v.lat, v.lng], { radius: v.id === selected ? 9 : 6, color: '#fff', weight: 1.5, fillColor: VCOLOR[v.status] || '#7f8c8d', fillOpacity: 0.95 }).bindTooltip(`${v.plate} — ${v.driver || ''} ${v.speed ? Math.round(v.speed) + ' km/h' : ''}`);
          mk.on('click', () => { selected = v.id; panel(v, d); load(); });
          mk.addTo(layer);
        }
        if (d.trail && d.trail.length) L.polyline(d.trail.map(p => [p.lat, p.lng]), { color: '#1f5fae', weight: 3 }).addTo(trailLayer);
        if (d.stops) for (const s of d.stops) L.circleMarker([s.lat, s.lng], { radius: 5, color: s.status === 'livre' ? '#27ae60' : s.status === 'echec' ? '#c0392b' : '#f39c12' }).bindTooltip(`${s.seq}. ${s.name} (${s.eta || ''})`).addTo(trailLayer);
      }
      const sv = d.vehicles.find(v => v.id === selected); if (sv) panel(sv, d);
      $('#mList').innerHTML = map ? '' : simpleTable(['Véhicule', 'Statut', 'Conducteur', 'Vitesse', 'Position'], d.vehicles.map(v => [esc(v.plate), esc(v.status), esc(v.driver || ''), num(v.speed), `${v.lat.toFixed(4)}, ${v.lng.toFixed(4)}`]));
    };
    function panel(v, d) {
      $('#vPanel').innerHTML = `<h3>${esc(v.plate)}</h3><p>${esc(v.brand || '')} ${esc(v.model || '')}</p>
        <p>Statut : ${pill(v.status, v.status.replace('_', ' '))}</p><p>Conducteur : <b>${esc(v.driver || '—')}</b></p>
        <p>Tournée : ${v.tour ? `<a href="#/m/tours/${v.tour.id}">${esc(v.tour.ref)}</a>` : '—'}</p><p>Vitesse : <b>${num(Math.round(v.speed || 0))} km/h</b></p>
        <p>Site : ${esc(v.site || '')}</p><p class="muted">Dernière position : ${date(v.last_pos_at)}</p>
        ${d.trail ? `<p class="muted">Trajet du jour : ${d.trail.length} point(s)</p>` : ''}
        <a class="btn sm" href="#/m/vehicles/${v.id}">Ouvrir la fiche</a>`;
    }
    await load();
    K.every(() => load().catch(() => {}), 10000);
  };

  T.tourmap = { label: 'Carte & itinéraire', async render(body, rec) {
    const d = await get(`/api/s/tourmap?id=${rec.id}`);
    body.innerHTML = `<div class="grid g2"><div id="tmap" class="map" style="height:420px"></div><div>${simpleTable(['#', 'Point', 'Créneau', 'Arrivée estimée', 'Statut', 'Preuve'], d.stops.map(s => [s.seq, esc(s.name) + `<br><span class="muted">${esc(s.address || '')}</span>`, `${esc(s.window_start || '')}–${esc(s.window_end || '')}`, esc(s.eta || ''), pill(s.status, { livre: 'Livré', echec: 'Échec', a_livrer: 'À livrer', en_cours: 'En cours' }[s.status] || s.status) + (s.delivered_at ? `<br><span class="muted">${date(s.delivered_at)}</span>` : '') + (s.fail_reason ? `<br><span class="muted">${esc(s.fail_reason)}</span>` : ''), s.status === 'livre' || s.status === 'echec' ? `<a href="javascript:void 0" data-proof="${s.id}">${s.receiver ? esc(s.receiver) : 'Voir'}${s.has_signature ? ' ✍️' : ''}${s.photos.length ? ' 📷' : ''}</a>` : '']))}</div></div>`;
    if (window.L) {
      const map = L.map($('#tmap', body));
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
      const pts = [];
      if (d.depot) { pts.push([d.depot.lat, d.depot.lng]); L.marker([d.depot.lat, d.depot.lng]).bindTooltip('Dépôt ' + d.depot.name).addTo(map); }
      for (const s of d.stops) { pts.push([s.lat, s.lng]); L.circleMarker([s.lat, s.lng], { radius: 8, color: '#fff', fillColor: s.status === 'livre' ? '#27ae60' : s.status === 'echec' ? '#c0392b' : '#1f5fae', fillOpacity: 1 }).bindTooltip(`${s.seq}. ${s.name} — ${s.eta || ''}`, { permanent: d.stops.length <= 15, direction: 'right' }).addTo(map); }
      if (d.depot) pts.push([d.depot.lat, d.depot.lng]);
      L.polyline(pts, { color: '#1f5fae', dashArray: '6 6' }).addTo(map);
      if (d.trail.length) L.polyline(d.trail.map(p => [p.lat, p.lng]), { color: '#27ae60', weight: 3 }).addTo(map);
      if (pts.length) map.fitBounds(pts, { padding: [20, 20] });
      setTimeout(() => map.invalidateSize(), 100);
    } else $('#tmap', body).innerHTML = '<p class="muted">Fond de carte indisponible.</p>';
    $$('[data-proof]', body).forEach(a => a.onclick = async () => {
      const s = await get(`/api/s/proof?id=${a.dataset.proof}`);
      K.modal(`Preuve de livraison — ${s.name}`, `<p>Statut : ${pill(s.status, s.status === 'livre' ? 'Livré' : 'Échec')} ${s.delivered_at ? '· ' + date(s.delivered_at) : ''}</p>${s.receiver ? `<p>Réceptionnaire : <b>${esc(s.receiver)}</b></p>` : ''}${s.proof_code ? `<p>Code de livraison : <b>${esc(s.proof_code)}</b></p>` : ''}${s.fail_reason ? `<p>Motif : ${esc(s.fail_reason)}</p>` : ''}${s.signature ? `<p>Signature :</p><img class="sigimg" src="${esc(s.signature)}">` : ''}${s.photos.map(p => `<p><img src="/api/attachments/${p.id}" style="max-width:100%"></p>`).join('')}`);
    });
  } };

  S.planning = async (main, q) => {
    const d = await get(`/api/s/planning?${qs(q)}`);
    const sites = (await get('/api/lookup/sites')).filter(Boolean);
    const shift = n => { const dt = new Date(d.start + 'T12:00:00'); dt.setDate(dt.getDate() + n); return dt.toISOString().slice(0, 10); };
    const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    main.innerHTML = head('Planning des tournées', `<button class="btn" id="pPrev">‹ Semaine précédente</button><button class="btn" id="pNow">Cette semaine</button><button class="btn" id="pNext">Semaine suivante ›</button>
      <select class="ctl" id="pBy" style="width:auto"><option value="driver">Par conducteur</option><option value="vehicle" ${d.by === 'vehicle' ? 'selected' : ''}>Par véhicule</option></select>
      <select class="ctl" id="pSite" style="width:auto"><option value="">Tous les sites</option>${sites.map(s => `<option value="${s.id}" ${String(q.site) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`) +
      `<p class="muted">Semaine du ${date(d.start)} au ${date(d.end)} — cliquez sur une case vide pour créer une tournée pré-remplie.</p>
      <div class="table-wrap"><table class="list planning"><thead><tr><th>${d.by === 'driver' ? 'Conducteur' : 'Véhicule'}</th>${d.days.map((x, i) => `<th>${DAYS[i]} ${date(x).slice(0, 5)}</th>`).join('')}</tr></thead><tbody>
      ${d.rows.filter(r => !q.site || r.tours.length || true).slice(0, 300).map(r => `<tr><td><a href="#/m/${d.by === 'driver' ? 'drivers' : 'vehicles'}/${r.id}">${esc(r.name)}</a></td>${d.days.map(day => { const ts = r.tours.filter(t => t.date === day); const ab = r.absences.find(a => a.from <= day && a.to >= day); return `<td class="${!ts.length && !ab ? 'empty' : ''}" data-day="${day}" data-row="${r.id}" data-name="${esc(r.name)}">${ab ? `<span class="abs">Absent (${esc(ab.type)})</span>` : ''}${ts.map(t => `<a class="tour" href="#/m/tours/${t.id}" title="${esc(t.label)}">${esc(t.ref.slice(-5))} · ${esc(t.label || '')} · ${t.stops} pts ${t.status === 'terminee' ? '✔' : t.status === 'en_cours' ? '▶' : ''}</a>`).join('')}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>`;
    const go = p => setQ('planning', { ...q, ...p });
    $('#pPrev').onclick = () => go({ start: shift(-7) }); $('#pNext').onclick = () => go({ start: shift(7) }); $('#pNow').onclick = () => go({ start: '' });
    $('#pBy').onchange = e => go({ by: e.target.value }); $('#pSite').onchange = e => go({ site: e.target.value });
    $$('td.empty', main).forEach(td => td.onclick = () => { const f = d.by === 'driver' ? 'driver_id' : 'vehicle_id'; location.hash = `#/m/tours/new?${qs({ f_date: td.dataset.day, ['f_' + f]: td.dataset.row, ['n_' + f]: td.dataset.name, ...(q.site ? { f_site_id: q.site } : {}) })}`; });
  };

  S.autoplan = async (main, q) => {
    const d = await get(`/api/s/autoplan?${qs(q)}`);
    main.innerHTML = head('Planification automatique', `<input class="ctl" type="date" id="apDate" value="${d.date}" style="width:auto"><select class="ctl" id="apSite" style="width:auto"><option value="">Tous les dépôts</option>${d.sites.map(s => `<option value="${s.id}" ${String(q.site) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select><button class="btn primary" id="apRun">⚡ Planifier automatiquement</button>`) +
      `<div class="card"><h3>${d.orders.length} ordre(s) de transport à planifier le ${date(d.date)}</h3>${simpleTable(['Ordre', 'Client', 'Dépôt', 'Adresse', 'Poids (kg)', 'Créneau', 'Priorité'], d.orders.map(o => ({ _href: `#/m/transport_orders/${o.id}`, cells: [esc(o.ref), esc(o.client), esc(o.site), esc(o.address || ''), num(o.weight_kg), `${esc(o.window_start || '')}–${esc(o.window_end || '')}`, o.priority === 'urgente' ? pill('critique', 'Urgente') : esc(o.priority || '')] })), { numCols: [4] })}</div><div id="apRes"></div>`;
    bindHref(main);
    $('#apDate').onchange = e => setQ('autoplan', { ...q, date: e.target.value });
    $('#apSite').onchange = e => setQ('autoplan', { ...q, site: e.target.value });
    $('#apRun').onclick = async () => {
      if (!await K.confirm(`Regrouper les ${d.orders.length} ordre(s) en tournées optimisées (conducteurs et véhicules disponibles) ?`, 'Planifier')) return;
      try {
        const r = await post('/api/s/autoplan/run', { date: d.date, site: q.site });
        toast(r.message || 'Planification effectuée');
        $('#apRes').innerHTML = `<div class="card"><h3>Tournées proposées</h3>${(r.unplanned || []).length ? `<p>⚠️ Non planifiés : ${r.unplanned.map(o => `<a href="#/m/transport_orders/${o.id}">${esc(o.ref)}</a>`).join(', ')}</p>` : ''}${simpleTable(['Tournée', 'Conducteur', 'Véhicule', 'Points', 'Km', 'Durée', 'Alertes'], (r.tours || []).map(t => ({ _href: `#/m/tours/${t.id}`, cells: [esc(t.ref), esc(t.driver || ''), esc(t.vehicle || ''), num(t.stops), num(t.km), t.duration_min ? `${Math.floor(t.duration_min / 60)} h ${String(t.duration_min % 60).padStart(2, '0')}` : '', esc(t.warnings || '')] })), { numCols: [3, 4] })}</div>`;
        bindHref($('#apRes'));
      } catch (e) { fail(e); }
    };
  };

  S.messages = async (main, q) => {
    const d = await get(`/api/s/messages?${qs(q)}`);
    const drv = q.driver && d.convs.find(c => String(c.id) === String(q.driver));
    main.innerHTML = head('Messagerie conducteurs') + `<div class="grid" style="grid-template-columns:300px 1fr;gap:10px">
      <div class="card" style="max-height:72vh;overflow:auto;padding:0"><input class="ctl" id="cf" placeholder="Filtrer…" style="margin:8px;width:calc(100% - 16px)">${d.convs.map(c => `<a href="#/s/messages?driver=${c.id}" class="conv" style="display:block;padding:8px 12px;border-bottom:1px solid var(--border);${String(c.id) === String(q.driver) ? 'background:var(--hover)' : ''}"><b>${esc(c.name)}</b> ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}<br><span class="muted" style="font-size:12px">${esc((c.last || '').slice(0, 60))}</span></a>`).join('')}</div>
      <div class="card">${drv ? `<h3>${esc(drv.name)}</h3><div id="thread" style="max-height:55vh;overflow:auto">${d.thread.map(m => `<div style="display:flex;justify-content:${m.direction === 'to_driver' ? 'flex-end' : 'flex-start'};margin:4px 0"><div style="max-width:70%;padding:8px 12px;border-radius:10px;background:${m.direction === 'to_driver' ? 'var(--primary);color:#fff' : 'var(--hover)'}">${esc(m.body)}<div style="font-size:11px;opacity:.75">${date(m.ts || m.created_at)}${m.direction === 'to_driver' ? (m.read ? ' · lu ✔✔' : ' · envoyé ✔') : ''}</div></div></div>`).join('') || '<p class="muted">Aucun message.</p>'}</div>
        <div class="toolbar" style="margin-top:10px"><input class="ctl" id="msg" placeholder="Écrire au conducteur…" style="flex:1"><button class="btn primary" id="send">Envoyer</button></div>` : '<p class="muted">Sélectionnez un conducteur.</p>'}</div></div>`;
    $('#cf').oninput = e => $$('.conv', main).forEach(a => a.style.display = a.textContent.toLowerCase().includes(e.target.value.toLowerCase()) ? '' : 'none');
    if (drv) {
      const th = $('#thread'); th.scrollTop = th.scrollHeight;
      const send = async () => { const body = $('#msg').value.trim(); if (!body) return; try { const r = await post('/api/s/messages/send', { driver_id: drv.id, body }); toast(r.message); K.route(); } catch (e) { fail(e); } };
      $('#send').onclick = send; $('#msg').onkeydown = e => { if (e.key === 'Enter') send(); };
      K.every(async () => { try { const n = await get(`/api/s/messages?driver=${drv.id}`); if (n.thread.length !== d.thread.length) K.route(); } catch (e) { /* */ } }, 10000);
    }
  };

  S.ranking = async main => {
    const d = await get('/api/s/ranking');
    main.innerHTML = head('Classement conducteurs', exportBar('ranking')) + `<p class="muted">Score global = moyenne des scores de sécurité, d'éco-conduite et de ponctualité (événements télématiques et livraisons des 30 derniers jours).</p>` +
      simpleTable(['Rang', 'Conducteur', 'Site', 'Sécurité', 'Éco-conduite', 'Ponctualité', 'Global'], d.map(r => ({ _href: `#/m/drivers/${r.id}`, cells: [r.rank, esc(r.name), esc(r.site), num(r.score_safety), num(r.score_eco), num(r.score_punctuality), `<b>${num(r.global)}</b>`] })), { numCols: [3, 4, 5, 6] });
    bindHref(main);
  };

  S.costkm = async (main, q) => {
    const d = await get(`/api/s/costkm?${qs(q)}`);
    const tot = k => d.rows.reduce((s, r) => s + (r[k] || 0), 0);
    main.innerHTML = head(`Coûts au kilomètre (${d.months} mois)`, `<select class="ctl" id="cm" style="width:auto">${[3, 6, 12, 24].map(m => `<option ${m === d.months ? 'selected' : ''} value="${m}">${m} mois</option>`).join('')}</select>${exportBar('costkm', q)}`) +
      `<div class="kpis">${kpi('Coût total', kmoney(tot('total')))}${kpi('Km parcourus', num(Math.round(tot('km'))))}${kpi('Coût moyen', tot('km') ? money(tot('total') / tot('km')) + '/km' : '—')}</div>` +
      simpleTable(['Véhicule', 'Type', 'Site', 'Carburant', 'Maintenance', 'Assurance', 'Péages', 'Incidents', 'Amortissement', 'Total', 'Km', '€/km'], d.rows.map(r => ({ _href: `#/m/vehicles/${r.id}`, cells: [esc(r.plate), esc(r.type), esc(r.site), money(r.fuel), money(r.maintenance), money(r.insurance), money(r.tolls), money(r.incidents), money(r.depreciation), `<b>${money(r.total)}</b>`, num(r.km), r.per_km == null ? '—' : money(r.per_km)] })), { numCols: [3, 4, 5, 6, 7, 8, 9, 10, 11] });
    bindHref(main);
    $('#cm').onchange = e => setQ('costkm', { months: e.target.value });
  };
  T.costs = { label: 'Coûts', async render(body, rec) {
    const d = await get(`/api/s/costkm?vehicle=${rec.id}`);
    const r = d.rows[0] || {};
    body.innerHTML = `<p class="muted">Coûts imputés au véhicule sur ${d.months} mois (analytique).</p><div class="kpis">${[['Carburant', 'fuel'], ['Maintenance', 'maintenance'], ['Assurance', 'insurance'], ['Péages', 'tolls'], ['Incidents', 'incidents'], ['Amortissement', 'depreciation'], ['Total', 'total']].map(([l, k]) => kpi(l, money(r[k] || 0))).join('')}${kpi('Km', num(r.km || 0))}${kpi('Coût au km', r.per_km == null ? '—' : money(r.per_km))}</div>`;
  } };
  T.asset = { label: 'Immobilisation', async render(body, rec) {
    const r = await get(`/api/m/assets?f_vehicle_id=${rec.id}`);
    if (!r.rows.length) { body.innerHTML = '<p class="muted">Aucune immobilisation liée (renseignez la valeur d\'acquisition pour la créer).</p>'; return; }
    const a = r.rows[0];
    body.innerHTML = `<p><a href="#/m/assets/${a.id}"><b>${esc(a.ref)}</b> — ${esc(a.name)}</a></p><div class="kpis">${kpi('Valeur brute', money(a.value))}${kpi('Amortissements cumulés', money(a.accumulated))}${kpi('VNC', money(a.nbv))}${kpi('Durée', num(a.years) + ' ans')}</div>`;
  } };
  T.depreciation = { label: 'Plan d\'amortissement', async render(body, rec) {
    const d = await get(`/api/s/asset_plan?id=${rec.id}`);
    const posted = new Set(d.posted.map(p => p.year));
    body.innerHTML = simpleTable(['Exercice', 'Mode', 'Dotation', 'Cumul', 'VNC fin d\'exercice', 'Comptabilisée'], d.plan.map(p => [p.year, esc(p.mode || ''), money(p.annuity), money(p.cumul), money(p.nbv), posted.has(p.year) ? '✔' : '']), { numCols: [2, 3, 4] });
  } };
  T.equipcosts = { label: 'Coûts', async render(body, rec) {
    body.innerHTML = `<div class="kpis">${kpi('Coûts du mois', money(rec.cost_month || 0))}${kpi('Coûts cumulés', money(rec.cost_total || 0))}${kpi('Valeur d\'acquisition', money(rec.acquisition_value || 0))}</div>`;
  } };
  T.payslip = { label: 'Bulletin', async render(body, rec) {
    let lines = rec.lines; try { if (typeof lines === 'string') lines = JSON.parse(lines); } catch (e) { lines = []; }
    lines = lines || [];
    body.innerHTML = `<div class="toolbar"><a class="btn" href="/api/m/payslips/${rec.id}/pdf" target="_blank">🖨️ Bulletin PDF</a></div>` + simpleTable(['Rubrique', 'Base', 'Taux sal.', 'Part salariale', 'Taux pat.', 'Part patronale', 'Montant'], lines.map(l => [esc(l.label) + (l.organism ? ` <span class="muted">(${esc(l.organism)})</span>` : ''), l.base != null ? money(l.base) : '', l.rate_employee != null ? num(l.rate_employee) + ' %' : '', l.employee != null ? money(l.employee) : '', l.rate_employer != null ? num(l.rate_employer) + ' %' : '', l.employer != null ? money(l.employer) : '', l.amount != null ? money(l.amount) : '']), { numCols: [1, 2, 3, 4, 5, 6] }) +
      `<div class="kpis" style="margin-top:12px">${kpi('Brut', money(rec.gross))}${kpi('Cotisations salariales', money(rec.employee_contrib))}${kpi('Cotisations patronales', money(rec.employer_contrib))}${kpi('Net imposable', money(rec.net_taxable))}${kpi('Prélèvement à la source', money(rec.pas))}${kpi('Net à payer', '<b>' + money(rec.net_pay) + '</b>')}${kpi('Coût employeur', money(rec.employer_cost))}</div>`;
  } };

  S.driving = async (main, q) => {
    const d = await get(`/api/s/driving?${qs(q)}`);
    const tot = d.rows.reduce((s, r) => ({ days: s.days + r.days, inf: s.inf + r.infractions }), { days: 0, inf: 0 });
    main.innerHTML = head('Temps de conduite & repos', `du <input class="ctl" type="date" id="dF" value="${d.from}" style="width:auto"> au <input class="ctl" type="date" id="dT" value="${d.to}" style="width:auto">${exportBar('driving', { from: d.from, to: d.to })}`) +
      `<div class="kpis">${kpi('Taux de conformité', pct(tot.days ? Math.round((tot.days - tot.inf) / tot.days * 1000) / 10 : 100))}${kpi('Jours analysés', num(tot.days))}${kpi('Jours en infraction', num(tot.inf))}${kpi('Conducteurs en infraction', num(d.rows.filter(r => !r.compliant).length))}</div>` +
      `<div class="table-wrap"><table class="list"><thead><tr><th>Conducteur</th><th class="num">Jours</th><th class="num">Heures</th><th class="num">Infractions</th><th class="num">Conformité</th><th>Détail</th></tr></thead><tbody>${d.rows.map(r => `<tr><td><a href="#/m/drivers/${r.driver_id}">${esc(r.driver)}</a></td><td class="num">${r.days}</td><td class="num">${num(r.hours)}</td><td class="num">${r.infractions}</td><td class="num">${r.compliant ? pill('ok', pct(r.rate)) : pill('danger', pct(r.rate))}</td><td style="font-size:12px">${r.details.slice(0, 4).map(x => `${date(x.date)} : ${esc(x.infractions)}`).join('<br>')}${r.details.length > 4 ? `<br><span class="muted">+${r.details.length - 4}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    const go = () => setQ('driving', { from: $('#dF').value, to: $('#dT').value });
    $('#dF').onchange = go; $('#dT').onchange = go;
  };

  S.audit = async (main, q) => {
    const d = await get(`/api/s/audit?${qs(q)}`);
    main.innerHTML = head('Rapport d\'audit conformité', `du <input class="ctl" type="date" id="aF" value="${d.from}" style="width:auto"> au <input class="ctl" type="date" id="aT" value="${d.to}" style="width:auto"><a class="btn primary" href="/api/s/audit?${qs({ from: d.from, to: d.to, format: 'pdf' })}">🖨️ Imprimer (PDF)</a>${exportBar('audit', { from: d.from, to: d.to })}`) +
      `<div class="kpis">${kpi('Taux de conformité global', pct(d.rate))}${kpi('Véhicules sans CT valide', num(d.noCt.length))}${kpi('Documents expirés', num(d.expired.length))}${kpi('Infractions temps de conduite', num(d.infractions.length))}${kpi('Engins hors délai', num(d.equipment.length))}</div>
      <div class="card"><h3>Taux de conformité par document</h3>${simpleTable(['Document', 'Total', 'Valides', 'À renouveler', 'Expirés', 'Taux'], d.byKind.map(k => [esc(k.label), k.n, k.ok, k.soon, k.ko, pct(k.rate)]), { numCols: [1, 2, 3, 4, 5] })}</div>
      <div class="grid g2"><div class="card"><h3>Pièces expirées</h3>${simpleTable(['Type', 'Concerne', 'Expiration'], d.expired.slice(0, 100).map(x => ({ _href: `#/m/documents/${x.id}`, cells: [esc(x.kindLabel), esc(x.record_name), date(x.expiry_date)] })))}</div>
      <div class="card"><h3>Infractions temps de conduite</h3>${simpleTable(['Date', 'Conducteur', 'Infraction'], d.infractions.slice(0, 100).map(x => [date(x.date), esc(x.driver), esc(x.infractions)]))}</div></div>
      <div class="card"><h3>Véhicules sans contrôle technique valide</h3><p>${d.noCt.map(v => `<a href="#/m/vehicles/${v.id}">${esc(v.plate)}</a>`).join(', ') || 'Aucun'}</p><h3>Engins hors délai de contrôle</h3><p>${d.equipment.map(e => `<a href="#/m/equipment/${e.id}">${esc(e.ref)} ${esc(e.name)}</a> (${date(e.next_control)})`).join(', ') || 'Aucun'}</p></div>`;
    bindHref(main);
    const go = () => setQ('audit', { from: $('#aF').value, to: $('#aT').value });
    $('#aF').onchange = go; $('#aT').onchange = go;
  };

  // ───────── Achats & stock ─────────
  S.stock = async main => {
    const d = await get('/api/s/stock');
    main.innerHTML = head('Vue d\'ensemble du stock') + `<div class="kpis">${kpi('Valeur du stock', money(d.total))}${kpi('Références', num(d.refs), '', '#/m/items')}${kpi('Sous le seuil d\'alerte', num(d.below.length), '', '#/s/replenishment')}${kpi('Commandes en cours', num(d.openPo.count), money(d.openPo.value), '#/m/purchase_orders')}${kpi('Entrées (30 j)', money(d.flows.in))}${kpi('Sorties (30 j)', money(d.flows.out))}</div>
      <div class="grid g2"><div class="card"><h3>Valeur par catégorie</h3>${hbars(d.byCat.map(c => ({ label: c.category, value: c.value })), { fmtV: money })}</div><div class="card"><h3>Valeur par magasin</h3>${hbars(d.byWh.map(c => ({ label: c.name, value: c.value })), { fmtV: money })}</div></div>
      <div class="card"><h3>Références sous le seuil d'alerte</h3>${simpleTable(['Article', 'Fournisseur', 'Stock', 'En commande', 'Minimum'], d.below.map(b => ({ _href: `#/m/items/${b.item_id}`, cells: [`${esc(b.ref)} ${esc(b.name)}`, esc(b.supplier || ''), num(b.stock), num(b.on_order), num(b.min_stock)] })), { numCols: [2, 3, 4] })}<a class="btn" href="#/s/replenishment">Proposition de réapprovisionnement</a></div>
      <div class="card"><h3>Derniers mouvements</h3>${simpleTable(['Date', 'Pièce', 'Article', 'Magasin', 'Type', 'Quantité', 'Valeur'], d.recent.map(m => ({ _href: `#/m/stock_moves/${m.id}`, cells: [date(m.ts), esc(m.ref || ''), esc(m.item), esc(m.warehouse), esc(m.type), num(m.qty), money(m.value)] })), { numCols: [5, 6] })}</div>`;
    bindHref(main);
  };
  S.replenishment = async main => {
    const d = await get('/api/s/replenishment');
    main.innerHTML = head('Proposition de réapprovisionnement', `${d.length ? '<button class="btn primary" id="gen">Générer les demandes d\'achat</button>' : ''}${exportBar('replenishment')}`) +
      `<p class="muted">Articles dont le stock (y compris les quantités déjà commandées) est sous le seuil minimum. Quantité proposée = quantité de réapprovisionnement de l'article.</p>` +
      (d.length ? `<div class="table-wrap"><table class="list"><thead><tr><th><input type="checkbox" id="all" checked></th><th>Article</th><th>Fournisseur</th><th class="num">Stock</th><th class="num">En commande</th><th class="num">Minimum</th><th class="num">Quantité</th><th class="num">Prix</th><th class="num">Montant</th></tr></thead><tbody>
      ${d.map((p, i) => `<tr><td><input type="checkbox" data-i="${i}" checked></td><td><a href="#/m/items/${p.item_id}">${esc(p.ref)} ${esc(p.name)}</a></td><td>${esc(p.supplier || '')}</td><td class="num">${num(p.stock)}</td><td class="num">${num(p.on_order)}</td><td class="num">${num(p.min_stock)}</td><td class="num"><input class="ctl" data-q="${i}" value="${p.qty}" style="width:70px;text-align:right"></td><td class="num">${money(p.price)}</td><td class="num">${money(p.amount)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="8">Total estimé</td><td class="num">${money(d.reduce((s, p) => s + p.amount, 0))}</td></tr></tfoot></table></div>` : '<div class="card"><p>✔ Aucun article sous le seuil.</p></div>');
    if (!d.length) return;
    $('#all').onchange = e => $$('[data-i]', main).forEach(c => c.checked = e.target.checked);
    $('#gen').onclick = async () => {
      const items = $$('[data-i]', main).filter(c => c.checked).map(c => ({ item_id: d[c.dataset.i].item_id, qty: Number(String($(`[data-q="${c.dataset.i}"]`, main).value).replace(',', '.')) }));
      if (!items.length) return toast('Sélectionnez au moins un article', true);
      try { const r = await post('/api/s/replenishment/generate', { items }); toast(r.message || 'Demandes créées'); if (r.open) location.hash = r.open; else K.route(); } catch (e) { fail(e); }
    };
  };

  // ───────── Finance ─────────
  S.finance = async main => {
    const d = await get('/api/s/finance');
    const v = d.vat;
    main.innerHTML = head('Tableau de bord financier') + `<div class="kpis">${kpi('CA du mois', money(d.ca_month))}${kpi('CA de l\'année', money(d.ca_year))}${kpi('Trésorerie (512)', money(d.treasury), '', '#/s/ledger?account=512')}${kpi('Créances clients', money(d.receivables), '', '#/s/aged')}${kpi('dont échues', money(d.overdue), '', '#/s/aged')}${kpi('Dettes fournisseurs', money(d.payables), '', '#/m/supplier_invoices')}${kpi('Factures bloquées', num(d.blocked), '', '#/m/supplier_invoices?f_status=bloquee')}</div>
      <div class="grid g2"><div class="card"><h3>Produits et charges par mois</h3>${vchart(d.months.map(m => ({ label: mLabel(m.period), a: m.produits, b: m.charges })), { b: 'b', labelA: 'Produits', labelB: 'Charges' })}</div>
      <div class="card"><h3>Déclaration de TVA (CA3) — ${esc(v.period)}</h3>${simpleTable(['Rubrique', 'Montant'], [['TVA collectée', money(v.collected)], ['TVA déductible sur biens et services', money(v.deductible_goods)], ['TVA déductible sur immobilisations', money(v.deductible_assets)], ['Total TVA déductible', money(v.deductible)], ['<b>TVA à décaisser</b>', `<b>${money(v.due)}</b>`]], { numCols: [1] })}
        ${v.declared ? `<p>${pill('ok', 'Déclarée')} ${v.declaration ? `<a href="#/m/vat_returns/${v.declaration.id}">${esc(v.declaration.ref || 'voir la déclaration')}</a>` : ''}</p>` : `<div class="toolbar"><input class="ctl" id="vatP" value="${esc(v.period)}" style="width:110px"><button class="btn primary" id="vatBtn">Comptabiliser la déclaration</button></div>`}</div></div>`;
    if ($('#vatBtn')) $('#vatBtn').onclick = async () => { if (!await K.confirm(`Comptabiliser la déclaration de TVA de ${$('#vatP').value} ?`)) return; try { const r = await post('/api/s/finance/vat', { period: $('#vatP').value }); toast(r.message || 'Déclaration comptabilisée'); K.route(); } catch (e) { fail(e); } };
  };
  S.billing = async (main, q) => {
    const d = await get(`/api/s/billing?${qs(q)}`);
    const total = d.groups.reduce((s, g) => s + g.amount, 0);
    main.innerHTML = head('Facturation des tournées', `jusqu'au <input class="ctl" type="date" id="bU" value="${esc(q.upto || '')}" style="width:auto">${d.groups.length ? '<button class="btn primary" id="bGen">Générer les factures</button>' : ''}`) +
      `<div class="kpis">${kpi('Tournées à facturer', num(d.tours.length))}${kpi('Clients', num(d.groups.length))}${kpi('Montant estimé HT', money(total))}</div>
      <div class="card"><h3>Par client et contrat</h3><div class="table-wrap"><table class="list"><thead><tr><th><input type="checkbox" id="ball" checked></th><th>Client</th><th>Contrat</th><th>Mode de tarif</th><th class="num">Tournées</th><th>Mois</th><th class="num">Montant HT estimé</th></tr></thead><tbody>${d.groups.map((g, i) => `<tr><td><input type="checkbox" data-c="${g.client_id}" checked></td><td>${esc(g.client)}</td><td>${esc(g.contract || '')}</td><td>${esc({ forfait: 'Forfait mensuel', km: 'Au kilomètre', point: 'Au point de livraison', tournee: 'À la tournée', poids: 'Au poids' }[g.mode] || g.mode)}</td><td class="num">${g.tours}</td><td>${g.months.join(', ')}</td><td class="num">${money(g.amount)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="6">Total</td><td class="num">${money(total)}</td></tr></tfoot></table></div></div>
      <div class="card"><h3>Tournées réalisées non facturées</h3>${simpleTable(['Tournée', 'Date', 'Client', 'Contrat', 'Km', 'Points', 'Montant'], d.tours.map(t => ({ _href: `#/m/tours/${t.id}`, cells: [esc(t.ref), date(t.date), esc(t.client), esc(t.contract || ''), num(t.km), num(t.stops), money(t.amount)] })), { numCols: [4, 5, 6] })}</div>`;
    bindHref(main);
    $('#bU').onchange = e => setQ('billing', { upto: e.target.value });
    if ($('#ball')) $('#ball').onchange = e => $$('[data-c]', main).forEach(c => c.checked = e.target.checked);
    if ($('#bGen')) $('#bGen').onclick = async () => {
      const clients = $$('[data-c]', main).filter(c => c.checked).map(c => Number(c.dataset.c));
      if (!clients.length) return toast('Sélectionnez au moins un client', true);
      if (!await K.confirm(`Générer les factures brouillon pour ${clients.length} client(s) ?`, 'Générer')) return;
      try { const r = await post('/api/s/billing/generate', { upto: q.upto, clients }); toast(r.message || 'Factures générées'); location.hash = '#/m/customer_invoices?f_status=brouillon'; } catch (e) { fail(e); }
    };
  };
  S.aged = async main => {
    const d = await get('/api/s/aged');
    const t = d.totals;
    main.innerHTML = head('Balance âgée & relances', exportBar('aged')) + `<div class="kpis">${kpi('Non échu', money(t.non_echu))}${kpi('1-30 jours', money(t.b30))}${kpi('31-60 jours', money(t.b60))}${kpi('61-90 jours', money(t.b90))}${kpi('> 90 jours', money(t.b90p))}${kpi('Total créances', money(t.total))}</div>
      <div class="card"><h3>Par client</h3>${simpleTable(['Client', 'Non échu', '1-30 j', '31-60 j', '61-90 j', '> 90 j', 'Total'], d.clients.map(c => [esc(c.client), money(c.non_echu), money(c.b30), money(c.b60), money(c.b90), money(c.b90p), `<b>${money(c.total)}</b>`]), { numCols: [1, 2, 3, 4, 5, 6] })}</div>
      <div class="card"><h3>Factures échues</h3><div class="table-wrap"><table class="list"><thead><tr><th>Facture</th><th>Client</th><th>Échéance</th><th class="num">Retard (j)</th><th class="num">Reste dû</th><th>Relances</th><th></th></tr></thead><tbody>${d.invoices.filter(i => i.late > 0).map(i => `<tr><td><a href="#/m/customer_invoices/${i.id}">${esc(i.ref)}</a></td><td>${esc(i.client)}</td><td>${date(i.due_date)}</td><td class="num">${i.late}</td><td class="num">${money(i.remaining)}</td><td>${i.reminder_level ? `Niveau ${i.reminder_level}` : '—'}</td><td><button class="btn sm" data-rem="${i.id}">Relancer</button></td></tr>`).join('')}</tbody></table></div></div>`;
    $$('[data-rem]', main).forEach(b => b.onclick = async () => { try { const r = await post('/api/s/aged/remind', { id: b.dataset.rem }); toast(r.message); K.route(); } catch (e) { fail(e); } });
  };
  S.bank = async main => {
    const d = await get('/api/s/bank');
    main.innerHTML = head('Rapprochement bancaire', '<label class="btn">⬆️ Importer un relevé (CSV)<input type="file" id="bankFile" accept=".csv,.txt" class="hidden"></label><button class="btn primary" id="autoRec">Rapprochement automatique</button>') +
      `<div class="kpis">${kpi('Lignes à rapprocher', num(d.lines.length))}${kpi('Montant non rapproché', money(d.unmatched_total))}${kpi('Règlements non rapprochés', num(d.payments.length))}</div>
      <p class="muted">Format du relevé : date;libellé;montant (une ligne par opération, montants négatifs pour les débits).</p>
      <div class="card"><h3>Lignes de relevé à rapprocher</h3><div class="table-wrap"><table class="list"><thead><tr><th>Date</th><th>Libellé</th><th class="num">Montant</th><th></th></tr></thead><tbody>${d.lines.map(l => `<tr><td>${date(l.date)}</td><td>${esc(l.label)}</td><td class="num">${money(l.amount)}</td><td><button class="btn sm" data-man="${l.id}">Rapprocher…</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Tout est rapproché.</td></tr>'}</tbody></table></div></div>
      <div class="card"><h3>Derniers rapprochements</h3>${simpleTable(['Date', 'Libellé', 'Montant', 'Note'], d.matched.map(l => [date(l.date), esc(l.label), money(l.amount), esc(l.note || '')]), { numCols: [2] })}</div>`;
    $('#bankFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; const csv = await f.text(); try { const r = await post('/api/s/bank/import', { csv }); toast(r.message || 'Relevé importé'); K.route(); } catch (err) { fail(err); } };
    $('#autoRec').onclick = async () => { try { const r = await post('/api/s/bank/auto'); toast(r.message || 'Rapprochement effectué'); K.route(); } catch (e) { fail(e); } };
    $$('[data-man]', main).forEach(b => b.onclick = async () => {
      const line = d.lines.find(l => String(l.id) === b.dataset.man);
      const opts = [{ value: '', label: '— Aucune —' }].concat(d.invoices.map(i => ({ value: 'inv:' + i.id, label: `Facture ${i.ref} — ${i.client} — reste ${money(i.remaining)}` })), d.payments.map(p => ({ value: 'pay:' + p.id, label: `Règlement ${p.ref || p.id} du ${date(p.date)} — ${money(p.amount)}` })));
      const p = await K.paramsDialog(`Rapprocher : ${line.label} (${money(line.amount)})`, [{ name: 'target', label: 'Facture client ou règlement', type: 'sel', options: opts }, { name: 'account', label: 'Ou compte de contrepartie (ex. 627 frais bancaires)', type: 'text' }, { name: 'note', label: 'Note', type: 'text' }], 'Rapprocher');
      if (!p) return;
      const body = { note: p.note, account: p.account };
      if (p.target.startsWith('inv:')) body.invoice_id = Number(p.target.slice(4));
      if (p.target.startsWith('pay:')) body.payment_id = Number(p.target.slice(4));
      try { const r = await post('/api/s/bank/manual', { line: line.id, ...body }); toast(r.message || 'Ligne rapprochée'); K.route(); } catch (e) { fail(e); }
    });
  };
  S.ledger = async (main, q) => {
    const d = await get(`/api/s/ledger?${qs(q)}`);
    const y = new Date().getFullYear();
    const filt = `<input class="ctl" id="lA" placeholder="Compte (ex. 411)" value="${esc(q.account || '')}" style="width:140px"> du <input class="ctl" type="date" id="lF" value="${esc(q.from || y + '-01-01')}" style="width:auto"> au <input class="ctl" type="date" id="lT" value="${esc(q.to || K.today())}" style="width:auto"><button class="btn" id="lGo">Afficher</button>${q.account ? '<a class="btn" href="#/s/ledger">Balance générale</a>' : ''}${exportBar('ledger', q)}`;
    if (d.account) {
      main.innerHTML = head(`Grand livre ${d.account} — ${d.name}`, filt) + `<div class="kpis">${kpi('Solde d\'ouverture', money(d.opening))}${kpi('Solde de clôture', money(d.closing))}${kpi('Mouvements', num(d.rows.length))}</div>` +
        simpleTable(['Date', 'Journal', 'Pièce', 'Libellé', 'Débit', 'Crédit', 'Solde'], d.rows.map(r => ({ _href: `#/m/journal_entries/${r.entry_id}`, cells: [date(r.date), esc(r.journal), esc(r.ref), esc(r.label), r.debit ? money(r.debit) : '', r.credit ? money(r.credit) : '', money(r.balance)] })), { numCols: [4, 5, 6] });
    } else {
      main.innerHTML = head('Balance générale', filt) + `<p>${d.balanced ? pill('ok', 'Balance équilibrée ✔') : pill('danger', 'Balance déséquilibrée')}</p>` +
        simpleTable(['Compte', 'Intitulé', 'Débit', 'Crédit', 'Solde'], d.rows.map(r => ({ _href: `#/s/ledger?${qs({ ...q, account: r.account })}`, cells: [esc(r.account), esc(r.name), money(r.debit), money(r.credit), money(r.balance)] })), { numCols: [2, 3, 4], foot: ['Total', '', money(d.totals.debit), money(d.totals.credit), money(d.totals.debit - d.totals.credit)] });
    }
    bindHref(main);
    $('#lGo').onclick = () => setQ('ledger', { account: $('#lA').value.trim(), from: $('#lF').value, to: $('#lT').value });
    $('#lA').onkeydown = e => { if (e.key === 'Enter') $('#lGo').click(); };
  };
  S.statements = async (main, q) => {
    const d = await get(`/api/s/statements?${qs(q)}`);
    const y = new Date().getFullYear();
    main.innerHTML = head(`États financiers ${d.year}`, `<select class="ctl" id="sY" style="width:auto">${[y, y - 1, y - 2].map(x => `<option ${x === d.year ? 'selected' : ''}>${x}</option>`).join('')}</select>${exportBar('statements', { year: d.year })}`) +
      `<p>${d.balanced ? pill('ok', 'Bilan équilibré ✔') : pill('danger', 'Bilan déséquilibré')}</p>
      <div class="grid g2"><div class="card"><h3>Compte de résultat — charges</h3>${simpleTable(['Compte', 'Montant'], d.charges.map(c => [`${esc(c.account)} ${esc(c.name)}`, money(c.amount)]), { numCols: [1], foot: ['Total charges', money(d.totalCharges)] })}</div>
      <div class="card"><h3>Compte de résultat — produits</h3>${simpleTable(['Compte', 'Montant'], d.produits.map(c => [`${esc(c.account)} ${esc(c.name)}`, money(c.amount)]), { numCols: [1], foot: ['Total produits', money(d.totalProduits)] })}<div class="kpi" style="margin-top:10px"><div class="l">Résultat de l'exercice</div><div class="v" style="color:${d.result >= 0 ? 'var(--ok,#27ae60)' : 'var(--danger)'}">${money(d.result)}</div></div></div></div>
      <div class="grid g2"><div class="card"><h3>Bilan — actif</h3>${simpleTable(['Poste', 'Montant'], d.actif.map(a => [esc(a.label), money(a.amount)]), { numCols: [1], foot: ['Total actif', money(d.totalActif)] })}</div>
      <div class="card"><h3>Bilan — passif</h3>${simpleTable(['Poste', 'Montant'], d.passif.map(a => [esc(a.label), money(a.amount)]), { numCols: [1], foot: ['Total passif', money(d.totalPassif)] })}</div></div>`;
    $('#sY').onchange = e => setQ('statements', { year: e.target.value });
  };
  S.fec = async main => {
    const d = await get('/api/s/fec');
    main.innerHTML = head('Export FEC') + `<div class="card"><p>Fichier des écritures comptables (article A47 A-1 du LPF) : 18 colonnes séparées par « | », une ligne par ligne d'écriture.</p>
      <div class="toolbar"><select class="ctl" id="fY" style="width:auto">${d.years.map(y => `<option>${y}</option>`).join('')}</select><button class="btn primary" id="fGo">Télécharger le FEC</button></div><p class="muted">L'export est tracé dans le journal d'audit.</p></div>`;
    $('#fGo').onclick = () => { location.href = '/api/accounting/fec?year=' + $('#fY').value; };
  };

  // ───────── Immobilisations ─────────
  S.asset_register = async main => {
    const d = await get('/api/s/asset_register');
    const CAT = { vehicules: 'Matériel de transport', engins: 'Engins & matériel', informatique: 'Informatique', batiments: 'Bâtiments & agencements', mobilier: 'Mobilier' };
    main.innerHTML = head('Registre des immobilisations', exportBar('asset_register')) + `<div class="kpis">${kpi('Valeur brute', money(d.totals.value))}${kpi('Amortissements cumulés', money(d.totals.accumulated))}${kpi('Valeur nette comptable', money(d.totals.nbv))}</div>` +
      d.groups.map(g => `<div class="card"><h3>${esc(CAT[g.category] || g.category)} — ${g.count} immobilisation(s)</h3><div class="kpis">${kpi('Valeur brute', money(g.value))}${kpi('Amortissements', money(g.accumulated))}${kpi('VNC', money(g.nbv))}</div>
        <details><summary>Détail</summary>${simpleTable(['Réf.', 'Désignation', 'Acquisition', 'Mode', 'Valeur brute', 'Amortissements', 'VNC', 'Statut'], d.rows.filter(a => a.category === g.category).map(a => ({ _href: `#/m/assets/${a.id}`, cells: [esc(a.ref), esc(a.name), date(a.acquisition_date), a.method === 'degressif' ? 'Dégressif' : 'Linéaire', money(a.value), money(a.accumulated), money(a.nbv), a.status === 'cede' ? pill('cede', 'Cédée') : pill('ok', 'En service')] })), { numCols: [4, 5, 6] })}</details></div>`).join('');
    bindHref(main);
  };
  S.closing = async (main, q) => {
    const y = Number(q.year) || new Date().getFullYear() - 1;
    const d = await get(`/api/s/closing?year=${y}`);
    const todo = d.lines.filter(l => l.amount > 0);
    main.innerHTML = head(`Clôture des amortissements ${d.year}`, `<select class="ctl" id="cY" style="width:auto">${[new Date().getFullYear(), new Date().getFullYear() - 1, new Date().getFullYear() - 2].map(x => `<option ${x === d.year ? 'selected' : ''}>${x}</option>`).join('')}</select>${todo.length ? '<button class="btn primary" id="cPost">Comptabiliser les dotations</button>' : ''}`) +
      `<div class="kpis">${kpi('Dotations restant à comptabiliser', money(d.total))}${kpi('Immobilisations concernées', num(todo.length))}</div>` +
      (todo.length ? simpleTable(['Réf.', 'Immobilisation', 'Centre de coût', 'Dotation'], todo.map(l => ({ _href: `#/m/assets/${l.asset_id}`, cells: [esc(l.ref), esc(l.name), esc(l.cost_center || ''), money(l.amount)] })), { numCols: [3], foot: ['Total', '', '', money(d.total)] }) : `<div class="card"><p>✔ Toutes les dotations ${d.year} sont comptabilisées.</p></div>`);
    bindHref(main);
    $('#cY').onchange = e => setQ('closing', { year: e.target.value });
    if ($('#cPost')) $('#cPost').onclick = async () => { if (!await K.confirm(`Comptabiliser ${money(d.total)} de dotations aux amortissements ${d.year} (écriture IM au 31/12) ?`, 'Comptabiliser')) return; try { const r = await post('/api/s/closing/post', { year: d.year }); toast(r.message || 'Dotations comptabilisées'); K.route(); } catch (e) { fail(e); } };
  };

  // ───────── RH & paie ─────────
  S.orgchart = async main => {
    const d = await get('/api/s/orgchart');
    main.innerHTML = head('Organigramme') + `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px">${d.map(g => `<div class="card"><h3>${esc(g.name)}</h3><p><b>${g.count}</b> salarié(s)</p><p>${Object.entries(g.jobs).map(([j, n]) => `${esc(j)} : ${n}`).join('<br>')}</p>${g.managers.filter(m => /responsable|directeur|chef|direct/i.test(m)).map(m => `<div class="muted">👤 ${esc(m)}</div>`).join('')}</div>`).join('')}</div>`;
  };
  S.attendance = async (main, q) => {
    const month = q.month || K.today().slice(0, 7);
    const d = await get(`/api/s/attendance?${qs({ month, site: q.site })}`);
    const sites = await get('/api/lookup/sites');
    const withLeave = q.all ? d.rows : d.rows.filter(r => r.leaves.length);
    main.innerHTML = head('Calendrier des présences', `<input class="ctl" type="month" id="aM" value="${month}" style="width:auto"><select class="ctl" id="aS" style="width:auto"><option value="">Tous les sites</option>${sites.map(s => `<option value="${s.id}" ${String(q.site) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select><label><input type="checkbox" id="aAll" ${q.all ? 'checked' : ''}> Afficher tout le personnel</label>`) +
      `<p class="muted">Légende : <span class="pill" style="background:#2e86de;color:#fff">CP</span> <span class="pill" style="background:#10ac84;color:#fff">RTT</span> <span class="pill" style="background:#ee5253;color:#fff">Maladie</span> <span class="pill" style="background:#8395a7;color:#fff">Sans solde</span> <span class="pill" style="background:#f39c12;color:#fff">Formation</span> — pointillés : demande en attente.</p>
      <div class="table-wrap"><table class="list cal"><thead><tr><th style="min-width:180px">Salarié</th>${d.days.map(x => `<th style="font-size:10px;text-align:center">${x.date.slice(8)}</th>`).join('')}</tr></thead><tbody>
      ${withLeave.map(r => `<tr><td style="text-align:left;padding:2px 6px!important"><a href="#/m/employees/${r.id}">${esc(r.full_name)}</a></td>${d.days.map(x => { const l = r.leaves.find(l => l.from <= x.date && l.to >= x.date); const we = x.weekend || x.holiday; return `<td class="${we ? 'we' : ''} ${l && !we ? l.type + (l.status === 'soumise' ? ' p' : '') : ''}" title="${l ? esc(l.type + ' — ' + l.status) : ''}"></td>`; }).join('')}</tr>`).join('') || `<tr><td colspan="${d.days.length + 1}" class="muted">Aucune absence ce mois-ci.</td></tr>`}
      </tbody></table></div>`;
    const go = () => setQ('attendance', { month: $('#aM').value, site: $('#aS').value, all: $('#aAll').checked ? 1 : '' });
    $('#aM').onchange = go; $('#aS').onchange = go; $('#aAll').onchange = go;
  };
  S.payroll = async (main, q) => {
    const p = q.period || K.today().slice(0, 7);
    const d = await get(`/api/s/payroll?period=${p}`);
    const s = d.summary, st = d.run ? d.run.status : null;
    const w = can('paie') === 'w';
    main.innerHTML = head(`Préparation de la paie — ${p}`, `<input class="ctl" type="month" id="pP" value="${p}" style="width:auto">`) +
      `<div class="card"><div class="statusbar" style="display:inline-flex">${[['', 'Variables'], ['calculee', 'Calculée'], ['validee', 'Validée'], ['payee', 'Payée']].map(([k, l]) => `<span class="${(st || '') === k ? 'on' : ''}">${l}</span>`).join('')}</div>
      <div class="toolbar" style="margin-top:10px">${w ? `<button class="btn ${!st || st === 'calculee' ? 'primary' : ''}" id="pCalc" ${st === 'validee' || st === 'payee' ? 'disabled' : ''}>1. Calculer les bulletins</button><button class="btn ${st === 'calculee' ? 'primary' : ''}" id="pVal" ${st !== 'calculee' ? 'disabled' : ''}>2. Valider la paie</button><button class="btn ${st === 'validee' ? 'primary' : ''}" id="pPay" ${st !== 'validee' ? 'disabled' : ''}>3. Payer (virements)</button>` : ''}
      <a class="btn" href="#/m/payroll_variables?f_period=${p}">Éléments variables (${d.variables})</a><a class="btn" href="#/m/payslips?f_period=${p}">Bulletins</a>${w ? `<a class="btn" href="/api/payroll/dsn?period=${p}">Exporter la DSN</a>` : ''}</div></div>
      <div class="kpis">${kpi('Bulletins', num(s.n))}${kpi('Brut', money(s.gross))}${kpi('Cotisations salariales', money(s.ee))}${kpi('Cotisations patronales', money(s.er))}${kpi('Net à payer', money(s.net))}${kpi('Coût employeur', money(s.cost))}</div>
      <div class="card"><h3>Déclarations & échéances</h3>${simpleTable(['Organisme', 'Échéance', 'Montant', 'Statut'], d.declarations.map(x => ({ _href: `#/m/social_declarations/${x.id}`, cells: [esc(x.organism), date(x.due_date), money(x.amount), pill(x.status, { a_payer: 'À payer', paye: 'Payé' }[x.status] || x.status)] })), { numCols: [2] }) || ''}${!d.declarations.length ? '<p class="muted">Générées à la validation de la paie.</p>' : ''}</div>`;
    bindHref(main);
    $('#pP').onchange = e => setQ('payroll', { period: e.target.value });
    const act = (id, a, msg) => { if ($(id)) $(id).onclick = async () => { if (!await K.confirm(msg)) return; try { const r = await post('/api/s/payroll/' + a, { period: p }); toast(r.message || 'Effectué'); K.route(); } catch (e) { fail(e); } }; };
    act('#pCalc', 'calculate', `Calculer les bulletins de ${p} pour tous les salariés actifs ?`);
    act('#pVal', 'validate', `Valider la paie de ${p} ? Les écritures comptables (journal PA) et les déclarations seront générées.`);
    act('#pPay', 'pay', `Payer les salaires nets de ${p} (écriture banque) ?`);
  };
  S.payroll_mass = async (main, q) => {
    const d = await get(`/api/s/payroll_mass?${qs(q)}`);
    const sm = d.simulation;
    main.innerHTML = head(`Masse salariale — ${d.period}`, exportBar('payroll_mass', q)) + `<div class="kpis">${kpi('Effectif', num(d.current.headcount))}${kpi('Brut mensuel', money(d.current.gross))}${kpi('Coût employeur mensuel', money(d.current.cost))}${kpi('Coût annuel (×12)', money(d.current.cost * 12))}</div>
      <div class="grid g2"><div class="card"><h3>Évolution mensuelle</h3>${vchart(d.history.map(h => ({ label: mLabel(h.period), a: h.gross, b: h.cost })), { b: 'b', labelA: 'Brut', labelB: 'Coût employeur' })}</div>
      <div class="card"><h3>Simulation</h3><div class="form-grid"><div class="field"><label>Augmentation générale (%)</label><input class="ctl" id="sR" value="${esc(q.raise_pct || sm.raise_pct)}"></div><div class="field"><label>Embauches</label><input class="ctl" id="sH" value="${esc(q.hires || sm.hires)}"></div><div class="field"><label>Départs</label><input class="ctl" id="sD" value="${esc(q.departures || sm.departures)}"></div><div class="field"><label>&nbsp;</label><button class="btn primary" id="sGo">Simuler</button></div></div>
        <div class="kpis" style="margin-top:10px">${kpi('Effectif simulé', num(sm.headcount))}${kpi('Coût mensuel simulé', money(sm.monthly))}${kpi('Coût annuel simulé', money(sm.annual))}${kpi('Écart annuel', money(sm.gap_annual))}</div></div></div>
      <div class="grid g2"><div class="card"><h3>Par site</h3>${simpleTable(['Site', 'Effectif', 'Brut', 'Coût employeur'], d.bySite.map(s => [esc(s.name), s.headcount, money(s.gross), money(s.cost)]), { numCols: [1, 2, 3] })}</div><div class="card"><h3>Par centre de coût</h3>${simpleTable(['Centre de coût', 'Effectif', 'Brut', 'Coût employeur'], d.byCc.map(s => [esc(s.name), s.headcount, money(s.gross), money(s.cost)]), { numCols: [1, 2, 3] })}</div></div>`;
    $('#sGo').onclick = () => setQ('payroll_mass', { raise_pct: $('#sR').value.replace(',', '.'), hires: $('#sH').value, departures: $('#sD').value });
  };
  S.expense_tracking = async (main, q) => {
    const d = await get(`/api/s/expense_tracking?${qs(q)}`);
    main.innerHTML = head('Suivi des notes de frais', exportBar('expense_tracking', q)) + `<div class="kpis">${kpi('Total validé', money(d.total))}${kpi('Centres de coût', num(d.byCc.length))}</div>
      <div class="grid g2"><div class="card"><h3>Par centre de coût</h3>${hbars(d.byCc.map(x => ({ label: x.key, value: x.amount })), { fmtV: money })}</div><div class="card"><h3>Par catégorie</h3>${hbars(d.byCategory.map(x => ({ label: x.key, value: x.amount })), { fmtV: money })}</div></div>
      <div class="card"><h3>Par salarié</h3>${simpleTable(['Salarié', 'Montant'], d.byEmployee.map(x => [esc(x.key), money(x.amount)]), { numCols: [1] })}</div>`;
  };

  // ───────── Contrôle de gestion ─────────
  S.budget = async (main, q) => {
    const d = await get(`/api/s/budget?${qs(q)}`);
    const ST = { ok: ['ok', 'Maîtrisé'], alerte: ['warn', 'Alerte'], depasse: ['danger', 'Dépassé'], sans_budget: ['info', 'Sans budget'] };
    const y = new Date().getFullYear();
    main.innerHTML = head(`Suivi budgétaire ${d.year}`, `<select class="ctl" id="bY" style="width:auto">${[y, y - 1, y + 1].map(x => `<option ${x === d.year ? 'selected' : ''}>${x}</option>`).join('')}</select>${exportBar('budget', { year: d.year })}`) +
      `<div class="kpis">${kpi('Budget annuel', money(d.totals.budget))}${kpi('Réalisé', money(d.totals.actual))}${kpi('Consommé', pct(d.totals.budget ? Math.round(d.totals.actual / d.totals.budget * 1000) / 10 : null))}${kpi('Seuil d\'alerte', pct(d.alertPct))}</div>
      <div class="table-wrap"><table class="list"><thead><tr><th>Centre de coût</th><th class="num">Budget</th><th class="num">Réalisé</th><th class="num">Écart</th><th style="width:160px">% consommé</th><th class="num">Atterrissage</th><th>État</th></tr></thead><tbody>
      ${d.rows.map((r, i) => `<tr class="clickable" data-d="${i}"><td>▸ ${esc(r.code)} ${esc(r.name)}</td><td class="num">${money(r.budget)}</td><td class="num">${money(r.actual)}</td><td class="num">${money(r.gap)}</td><td><div class="bar ${r.state !== 'ok' ? 'warn' : ''}"><i style="width:${Math.min(100, r.pct || 0)}%;${r.state === 'depasse' ? 'background:var(--danger)' : ''}"></i></div>${pct(r.pct)}</td><td class="num">${money(r.landing)}</td><td>${pill(ST[r.state][0] === 'ok' ? 'ok' : ST[r.state][0] === 'warn' ? 'alerte' : ST[r.state][0] === 'danger' ? 'depasse' : 'x', ST[r.state][1])}</td></tr>
        <tr class="hidden" data-dd="${i}"><td colspan="7">${simpleTable(['Catégorie', 'Budget', 'Réalisé', 'Écart', '% consommé'], r.detail.map(x => [esc(x.label), money(x.budget), money(x.actual), money(x.gap), pct(x.pct)]), { numCols: [1, 2, 3, 4] })}</td></tr>`).join('')}
      </tbody></table></div><div class="card"><h3>Charges et produits mensuels</h3>${vchart(d.monthly.map(m => ({ label: mLabel(m.m), a: m.produits, b: m.charges })), { b: 'b', labelA: 'Produits', labelB: 'Charges' })}</div>`;
    $$('[data-d]', main).forEach(tr => tr.onclick = () => { const dd = $(`[data-dd="${tr.dataset.d}"]`, main); dd.classList.toggle('hidden'); tr.cells[0].textContent = (dd.classList.contains('hidden') ? '▸ ' : '▾ ') + tr.cells[0].textContent.slice(2); });
    $('#bY').onchange = e => setQ('budget', { year: e.target.value });
  };
  S.profitability = async (main, q) => {
    const d = await get(`/api/s/profitability?${qs(q)}`);
    const tot = d.rows.reduce((s, r) => ({ rev: s.rev + r.revenue, cost: s.cost + r.cost }), { rev: 0, cost: 0 });
    main.innerHTML = head('Analyse de rentabilité', `<select class="ctl" id="pB" style="width:auto">${[['client', 'Par client'], ['contract', 'Par contrat'], ['tour', 'Par tournée']].map(([v, l]) => `<option value="${v}" ${d.by === v ? 'selected' : ''}>${l}</option>`).join('')}</select> du <input class="ctl" type="date" id="pF" value="${d.from}" style="width:auto"> au <input class="ctl" type="date" id="pT" value="${d.to}" style="width:auto">${exportBar('profitability', { by: d.by, from: d.from, to: d.to })}`) +
      `<div class="kpis">${kpi('Chiffre d\'affaires', money(tot.rev))}${kpi('Coût de revient', money(tot.cost))}${kpi('Marge', money(tot.rev - tot.cost))}${kpi('Taux de marge', pct(tot.rev ? Math.round((tot.rev - tot.cost) / tot.rev * 1000) / 10 : null))}</div>
      <p class="muted">Coût de revient = carburant (consommation réelle du véhicule × km), conducteur (temps × coût horaire chargé), péages, amortissement et maintenance au km.</p>` +
      simpleTable(['Libellé', 'Tournées', 'Km', 'CA', 'Coût de revient', 'Marge', 'Taux'], d.rows.map(r => ({ _href: d.by === 'tour' && r.id ? `#/m/tours/${r.id}` : null, cells: [esc(r.label), num(r.tours), num(r.km), money(r.revenue), money(r.cost), `<span style="color:${r.margin >= 0 ? 'inherit' : 'var(--danger)'}">${money(r.margin)}</span>`, pct(r.rate)] })), { numCols: [1, 2, 3, 4, 5, 6] });
    bindHref(main);
    const go = () => setQ('profitability', { by: $('#pB').value, from: $('#pF').value, to: $('#pT').value });
    $('#pB').onchange = go; $('#pF').onchange = go; $('#pT').onchange = go;
  };

  // ───────── Paramétrage ─────────
  S.settings = async main => {
    const s = await get('/api/s/settings');
    const groups = [
      ['Société', [['company_name', 'Raison sociale'], ['legal_form', 'Forme juridique'], ['siret', 'SIRET'], ['vat_number', 'N° TVA intracommunautaire'], ['address', 'Adresse'], ['phone', 'Téléphone'], ['email', 'E-mail'], ['logo_text', 'Sigle (logo)'], ['color_primary', 'Couleur principale', 'color'], ['color_secondary', 'Couleur secondaire', 'color']]],
      ['Flotte & télématique', [['avg_speed_kmh', 'Vitesse moyenne de planification (km/h)'], ['service_min', 'Temps de service par point (min)'], ['road_coef', 'Coefficient route / vol d\'oiseau'], ['gps_history_days', 'Conservation de l\'historique GPS (jours)'], ['gps_simulator', 'Simulateur GPS de démonstration', 'bool'], ['telematics_token', 'Jeton des boîtiers (X-Telematics-Token)'], ['doc_reminder_days', 'Rappel avant expiration des documents (jours)'], ['overconsumption_pct', 'Seuil de surconsommation (%)'], ['map_lat', 'Carte : latitude'], ['map_lng', 'Carte : longitude'], ['map_zoom', 'Carte : zoom']]],
      ['Achats & stock', [['po_threshold', 'Seuil de validation des commandes (€ HT)'], ['po_direction_threshold', 'Seuil de validation par la direction (€ HT)'], ['three_way_tolerance_pct', 'Tolérance du contrôle à 3 voies (%)'], ['stock_valuation', 'Valorisation du stock', 'sel', [['cmup', 'CMUP'], ['fifo', 'FIFO (PEPS)']]]]],
      ['Finance & contrôle', [['vat_rate', 'Taux de TVA (%)'], ['customer_payment_days', 'Délai de paiement clients (jours)'], ['budget_alert_pct', 'Seuil d\'alerte budgétaire (%)']]],
      ['Notes de frais (barèmes)', [['scale_restauration', 'Restauration (€ max)'], ['scale_hebergement', 'Hébergement (€ max)'], ['scale_peage', 'Péage (€ max)'], ['scale_carburant', 'Carburant (€ max)'], ['scale_autre', 'Autre (€ max)'], ['km_allowance', 'Indemnité kilométrique (€/km)']]],
      ['Paie', [['pmss', 'Plafond mensuel de la sécurité sociale (€)'], ['monthly_hours', 'Heures mensuelles'], ['overtime_rate_pct', 'Majoration heures sup. (%)'], ['pas_rate', 'Taux PAS par défaut (%)'], ['driver_cost_coef', 'Coefficient de charge conducteur']]],
      ['Messagerie (SMTP)', [['smtp_host', 'Serveur SMTP'], ['smtp_port', 'Port'], ['smtp_user', 'Utilisateur'], ['smtp_password', 'Mot de passe', 'password'], ['smtp_from', 'Expéditeur']]],
    ];
    const input = ([k, , t, opts]) => t === 'bool' ? `<input type="checkbox" name="${k}" ${s[k] ? 'checked' : ''}>` : t === 'sel' ? `<select class="ctl" name="${k}">${opts.map(([v, l]) => `<option value="${v}" ${s[k] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<input class="ctl" name="${k}" type="${t === 'color' ? 'color' : t === 'password' ? 'password' : 'text'}" value="${esc(s[k] == null ? '' : s[k])}">`;
    main.innerHTML = head('Société & préférences', '<button class="btn primary" id="setSave">Enregistrer</button>') + `<form id="setF">${groups.map(([g, fs]) => `<div class="card"><h3>${esc(g)}</h3><div class="form-grid">${fs.map(f => `<div class="field"><label>${esc(f[1])}</label>${input(f)}</div>`).join('')}</div></div>`).join('')}</form>`;
    $('#setSave').onclick = async () => {
      const data = {};
      for (const el of $$('[name]', $('#setF'))) data[el.name] = el.type === 'checkbox' ? el.checked : el.value;
      try { const r = await post('/api/s/settings/save', data); toast(r.message); } catch (e) { fail(e); }
    };
  };
  S.rights = async main => {
    const d = await get('/api/s/rights');
    const L = { w: '<span class="pill ok">Écriture</span>', r: '<span class="pill info">Lecture</span>' };
    const SPEC = { sensitive: 'Données sensibles en clair (IBAN, n° SS)', validate_po: 'Valider les commandes > seuil', validate_po_high: 'Valider les commandes > seuil direction', validate_expense: 'Valider les notes de frais', validate_expense_over: 'Valider les notes hors barème', reimburse: 'Rembourser les notes de frais', validate_leave: 'Valider les congés', validate_supplier_invoice: 'Valider les factures fournisseurs', plan_tours: 'Planifier les tournées', self_service: 'Libre-service (ses propres données)' };
    main.innerHTML = head('Matrice des droits') + `<div class="card"><h3>Accès par module</h3><div class="table-wrap"><table class="list"><thead><tr><th>Profil</th>${Object.values(d.apps).map(l => `<th>${esc(l)}</th>`).join('')}<th>Libre-service</th></tr></thead><tbody>
      ${d.roles.map(r => `<tr><td><b>${esc(r.label)}</b></td>${Object.keys(d.apps).map(k => `<td>${L[(d.matrix[r.value] || {})[k]] || '<span class="muted">—</span>'}</td>`).join('')}<td>${(d.special.self_service || []).includes(r.value) || r.value === 'employe' ? '<span class="pill warn">Ses données</span>' : r.value === 'conducteur' ? '<span class="pill warn">Appli mobile</span>' : ''}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="card"><h3>Droits particuliers</h3>${simpleTable(['Droit', 'Profils'], Object.entries(d.special).map(([k, roles]) => [esc(SPEC[k] || k), roles.map(x => esc((d.roles.find(r => r.value === x) || { label: x }).label)).join(', ')]))}</div>`;
  };
  S.audit_log = async (main, q) => {
    const kind = q.kind || 'metier';
    const d = await get(`/api/s/audit_log?${qs({ kind })}`);
    main.innerHTML = head('Journal d\'audit', `<span class="btn-group">${[['metier', 'Opérations'], ['connexions', 'Connexions'], ['tout', 'Tout']].map(([k, l]) => `<button class="btn ${kind === k ? 'primary' : ''}" data-k="${k}">${l}</button>`).join('')}</span>${exportBar('audit_log', { kind })}`) +
      simpleTable(['Date', 'Utilisateur', 'Action', 'Objet', 'N°', 'Détails', 'Adresse IP'], d.map(a => ({ _href: a.model && a.record_id && !['FEC', 'DSN', 'settings', 'backups'].includes(a.model) ? `#/m/${a.model}/${a.record_id}` : null, cells: [date(a.ts), esc(a.user_login), esc(a.action), esc(a.model || ''), a.record_id || '', esc(a.details || ''), esc(a.ip || '')] })));
    bindHref(main);
    $$('[data-k]', main).forEach(b => b.onclick = () => setQ('audit_log', { kind: b.dataset.k }));
  };
  S.import = async (main, q) => {
    const d = await get(`/api/s/import?${qs({ model: q.model })}`);
    main.innerHTML = head('Import / reprise de données') + `<div class="card"><div class="form-grid"><div class="field"><label>Objet à importer</label><select class="ctl" id="iM"><option value="">— Choisir —</option>${d.models.map(m => `<option value="${m.name}" ${q.model === m.name ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div></div>
      ${d.columns ? `<h3>Colonnes reconnues</h3><p class="muted">Fichier CSV séparé par « ; » (UTF-8), première ligne = libellés ou noms techniques. Dates JJ/MM/AAAA, nombres à la française acceptés. Une ligne dont la clé existe déjà met l'enregistrement à jour.</p>
        ${simpleTable(['Colonne', 'Nom technique', 'Contenu attendu', 'Obligatoire', 'Clé de mise à jour'], d.columns.map(c => [esc(c.label), `<code>${esc(c.name)}</code>`, esc(c.content || ''), c.required ? '✔' : '', c.key ? '🔑' : '']))}
        <div class="toolbar" style="margin-top:10px"><a class="btn" href="/api/import/${q.model}/template">⬇️ Télécharger le modèle CSV</a><label class="btn primary">⬆️ Importer un fichier<input type="file" id="iF" accept=".csv,.txt" class="hidden"></label></div><div id="iRes"></div>` : ''}</div>`;
    $('#iM').onchange = e => setQ('import', { model: e.target.value });
    if ($('#iF')) $('#iF').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      const csv = await f.text();
      try {
        const r = await post('/api/s/import/run', { model: q.model, csv });
        $('#iRes').innerHTML = `<div class="card"><p>${pill(r.errors && r.errors.length ? 'warn' : 'ok', r.message || 'Import terminé')}</p><p>${num(r.created || 0)} créé(s), ${num(r.updated || 0)} mis à jour, ${num((r.errors || []).length)} erreur(s).</p>${(r.errors || []).length ? simpleTable(['Ligne', 'Erreur'], r.errors.map(x => [x.line, esc(x.error)])) : ''}<a class="btn" href="#/m/${q.model}">Voir les enregistrements</a></div>`;
        toast(r.message || 'Import terminé');
      } catch (err) { fail(err); }
      e.target.value = '';
    };
  };
  S.backups = async main => {
    const d = await get('/api/s/backups');
    main.innerHTML = head('Sauvegardes', '<button class="btn primary" id="bkNow">Sauvegarder maintenant</button>') + `<div class="card"><p>Base de données : <code>${esc(d.db)}</code></p><p class="muted">Sauvegarde automatique quotidienne à chaud (VACUUM INTO), conservation des ${d.keep} dernières sauvegardes. Pour restaurer : arrêter le serveur et remplacer le fichier de base par la sauvegarde choisie (voir README).</p></div>` +
      simpleTable(['Fichier', 'Date', 'Taille', 'Type', ''], d.backups.map(b => [esc(b.name), date(b.date || b.mtime), num(Math.round((b.size || 0) / 1024)) + ' Ko', esc(b.kind || ''), `<a class="btn sm" href="/api/backups/${encodeURIComponent(b.name)}">Télécharger</a>`]));
    $('#bkNow').onclick = async () => { try { const r = await post('/api/s/backups/now'); toast(r.message); K.route(); } catch (e) { fail(e); } };
  };
  S.api = async main => {
    const d = await get('/api/s/api');
    let spec = null; try { spec = await get(d.openapi); } catch (e) { /* */ }
    const origin = location.origin;
    main.innerHTML = head('API & intégrations') + `<div class="card"><h3>Démarrage rapide</h3>
      <p>1. Générez un jeton d'API pour un utilisateur technique : Paramétrage › Utilisateurs & droits › fiche utilisateur › <b>Générer un jeton d'API</b>.</p>
      <p>2. Appelez l'API REST avec l'en-tête <code>Authorization: Bearer &lt;jeton&gt;</code> ; les droits de l'utilisateur s'appliquent.</p>
      <pre class="pre">curl -H "Authorization: Bearer VOTRE_JETON" ${esc(origin)}/api/m/vehicles?limit=5
curl -X POST -H "Authorization: Bearer VOTRE_JETON" -H "Content-Type: application/json" \\
     -d '{"name":"Nouveau client"}' ${esc(origin)}/api/m/clients</pre>
      <p>3. Boîtiers télématiques : <code>POST ${esc(origin)}/api/telematics/ingest</code> avec l'en-tête <code>X-Telematics-Token: ${esc(d.telematics_token)}</code></p>
      <pre class="pre">{"device":"GPS-0001","lat":45.76,"lng":4.84,"speed":72,"ts":"2026-01-15T08:30:00"}</pre>
      <p>Exports réglementaires : <a href="${esc(d.fec)}">FEC</a> · <a href="${esc(d.dsn)}">DSN</a> · Spécification OpenAPI : <a href="${esc(d.openapi)}" target="_blank">${esc(d.openapi)}</a></p></div>
      ${spec ? `<div class="card"><h3>Catalogue des routes (${Object.keys(spec.paths).length})</h3>${simpleTable(['Méthode', 'Route', 'Description'], Object.entries(spec.paths).flatMap(([p, ops]) => Object.entries(ops).filter(([m]) => m !== 'parameters').map(([m, o]) => [`<code>${m.toUpperCase()}</code>`, `<code>${esc(p)}</code>`, esc(o.summary || '')])))}</div>` : ''}`;
  };
})();
