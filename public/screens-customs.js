/* TransLog Express — écrans Douane et Tracking */
'use strict';
(function () {
  const K = window.KODE;
  const { esc, $, $$, num, money, kmoney, date, qs, pill, get, kpi, hbars, simpleTable } = K;
  const S = K.screens;
  const head = (title, extra = '') => `<div class="toolbar"><h1>${esc(title)}</h1>${extra}<span class="spacer"></span></div>`;
  const bindHref = root => $$('[data-href]', root).forEach(tr => tr.onclick = () => { location.hash = tr.dataset.href; });
  const pct = v => (v == null ? '—' : num(v) + ' %');
  const DST = { brouillon: 'Brouillon', deposee: 'Déposée', controle: 'En contrôle', mainlevee: 'Mainlevée', apuree: 'Apurée', rejetee: 'Rejetée', annulee: 'Annulée' };
  const CIRCUIT = { vert: 'Vert', orange: 'Orange', rouge: 'Rouge' };
  const CIRC_PILL = { vert: 'ok', orange: 'attention', rouge: 'critique' };
  const TYPES = { export: 'Export', import: 'Import', transit: 'Transit' };
  const SHIP_ST = { a_planifier: 'À planifier', planifiee: 'Planifiée', en_transit: 'En transit', livree: 'Livrée', incident: 'Incident', annulee: 'Annulée' };
  const MODES = { flotte: 'Flotte', affretement: 'Affrètement', messagerie: 'Messagerie' };
  const SOURCES = { interne: 'TransLog', flotte: 'Flotte / conducteur', transporteur: 'API transporteurs', douane: 'Douane' };
  const dt = s => (s ? date(String(s).slice(0, 10)) + (String(s).length > 10 ? ' ' + String(s).replace('T', ' ').slice(11, 16) : '') : '');

  // ───────── Douane : tableau de bord ─────────
  S.customs_dashboard = async main => {
    const d = await get('/api/s/customs_dashboard');
    const st = d.byStatus;
    main.innerHTML = head('Tableau de bord douane', '<a class="btn primary" href="#/m/customs_declarations/new">＋ Déclaration</a>') +
      `<div class="kpis">${kpi('À déposer', num(st.brouillon || 0), '', '#/m/customs_declarations?filters=brouillons')}${kpi('En contrôle', num((st.deposee || 0) + (st.controle || 0)), '', '#/m/customs_declarations?filters=controle')}
        ${kpi('Délai moyen de mainlevée', d.avgReleaseHours == null ? '—' : `${num(d.avgReleaseHours)} h`, '30 derniers jours')}
        ${kpi('Droits et TVA du mois', kmoney(d.taxes.duties + d.taxes.vat), `${money(d.taxes.duties)} de droits · ${money(d.taxes.vat)} de TVA`)}
        ${kpi('À facturer', num(d.toInvoice.n), `${money(d.toInvoice.fees)} d'honoraires · ${money(d.toInvoice.taxes)} de débours`, '#/m/customs_declarations?filters=a_facturer')}</div>
      <div class="card"><h3>Expéditions bloquées en attente de mainlevée (${d.blocked.length})</h3>${d.blocked.length ? simpleTable(['Expédition', 'Client', 'Destination', 'Départ', 'Déclaration'], d.blocked.map(s => ({ _href: s.declaration ? `#/m/customs_declarations/${s.declaration.id}` : `#/m/shipments/${s.id}`, cells: [esc(s.ref), esc(s.client), esc(s.country_dest), date(s.ship_date), s.declaration ? `${esc(s.declaration.ref)} ${pill(s.declaration.status, DST[s.declaration.status])}` : '<span class="danger">À créer</span>'] }))) : '<p class="muted">Aucune expédition bloquée.</p>'}</div>
      <div class="grid g2">
        <div class="card"><h3>En contrôle</h3>${d.control.length ? simpleTable(['Déclaration', 'Client', 'Flux', 'Circuit', 'Déposée depuis'], d.control.map(x => ({ _href: `#/m/customs_declarations/${x.id}`, cells: [esc(x.ref), esc(x.client), esc(TYPES[x.type]), pill(CIRC_PILL[x.circuit] || '', CIRCUIT[x.circuit] || '—'), x.hours == null ? '' : `<span class="${x.hours > 24 ? 'danger' : ''}">${num(x.hours)} h</span>`] }))) : '<p class="muted">Aucune déclaration en contrôle.</p>'}</div>
        <div class="card"><h3>Circuits de contrôle (30 jours)</h3>${d.byCircuit.length ? hbars(d.byCircuit.map(c => ({ label: CIRCUIT[c.circuit] || c.circuit, value: c.n }))) : '<p class="muted">Aucun dépôt.</p>'}
          <h3 style="margin-top:14px">Mainlevées par flux (30 jours)</h3>${simpleTable(['Flux', 'Déclarations', 'Valeur en douane'], d.byType.map(t => [esc(TYPES[t.type]), num(t.n), money(t.value)]), { numCols: [1, 2] })}</div>
      </div>`;
    bindHref(main);
  };

  // ───────── Tracking : tour de contrôle ─────────
  S.tracking_board = async (main, q) => {
    const d = await get(`/api/s/tracking_board?${qs(q)}`);
    const k = d.kpis;
    const F = [['', 'Toutes'], ['late', `En retard (${k.late})`], ['silent', `Sans nouvelle > 24 h (${k.silent})`], ['incident', `Incidents (${k.incidents})`], ['customs', `Douane en attente (${k.customs})`]];
    main.innerHTML = head('Tour de contrôle', `<a class="btn" href="/suivi" target="_blank" rel="noopener">Page publique de suivi ↗</a>`) +
      `<div class="kpis">${kpi('Expéditions en cours', num(k.open), '', '#/s/tracking_board')}${kpi('En retard', num(k.late), '', '#/s/tracking_board?filter=late')}${kpi('Sans nouvelle > 24 h', num(k.silent), '', '#/s/tracking_board?filter=silent')}
        ${kpi('Livrées aujourd\'hui', num(k.delivered_today))}${kpi('À l\'heure (30 j)', pct(k.otif))}${kpi('Événements API du jour', num(k.api_events_today), '', '#/m/shipment_events?filters=api')}${kpi('Notifications clients du jour', num(k.notifications_today), '', '#/m/tracking_notifications')}</div>
      <div class="toolbar">${F.map(([v, l]) => `<a class="btn ${String(d.filter || '') === v ? 'primary' : ''}" href="#/s/tracking_board${v ? '?filter=' + v : ''}">${esc(l)}</a>`).join('')}</div>
      <div class="card">${d.rows.length ? simpleTable(['Expédition', 'Client', 'Destination', 'Mode', 'Statut', 'Livraison prévue', 'Arrivée estimée', 'Dernier événement', 'Alerte'], d.rows.map(r => ({ _href: `#/m/shipments/${r.id}`, cells: [
        esc(r.ref), esc(r.client), `${esc(r.destination)}${r.country && r.country !== 'FR' ? ` (${esc(r.country)})` : ''}`, `${esc(MODES[r.mode] || r.mode)}${r.carrier ? `<br><span class="muted">${esc(r.carrier)}</span>` : r.plate ? `<br><span class="muted">${esc(r.plate)}${r.distance_km != null ? ` · ${num(r.distance_km)} km` : ''}</span>` : ''}`,
        pill(r.status, SHIP_ST[r.status]), r.late ? `<span class="danger">${date(r.expected_date)}</span>` : date(r.expected_date), esc(dt(r.eta)),
        `${esc(r.last_event || '')}<br><span class="muted">${esc(dt(r.last_event_at))}</span>`,
        [r.late ? pill('critique', 'Retard') : '', r.silent ? pill('attention', `Silence ${r.silent_hours} h`) : '', r.incident ? pill('critique', 'Incident') : '', r.customs && !['mainlevee', 'apuree'].includes(r.customs) ? pill('attention', 'Douane') : ''].join(' ')] }))) : '<p class="muted">Aucune expédition pour ce filtre.</p>'}</div>
      <div class="card"><h3>Origine des événements (7 jours)</h3>${hbars(d.bySource.map(x => ({ label: SOURCES[x.source] || x.source, value: x.n })))}</div>`;
    bindHref(main);
  };

  // ───────── Tracking : API transporteurs ─────────
  S.tracking_api = async main => {
    const d = await get('/api/s/tracking_api');
    const url = location.origin + d.endpoint;
    main.innerHTML = head('API transporteurs') +
      `<div class="card"><h3>Envoi des événements de suivi</h3>
        <p>Chaque transporteur reçoit son propre jeton (fiche transporteur → « Générer un jeton API de suivi »). Il n'accède qu'aux expéditions qui lui sont confiées, identifiées par leur n° de suivi.</p>
        <p><code>POST ${esc(url)}</code> · en-tête <code>${esc(d.header)}: &lt;jeton&gt;</code> · corps JSON : un événement ou <code>{ "events": [...] }</code> (500 au plus).</p>
        <pre class="pre">${esc(JSON.stringify(d.sample, null, 2))}</pre>
        <p class="muted">Réponse : nombre d'événements acceptés, doublons ignorés (même statut et même horodatage) et rejets avec leur motif. La livraison clôt l'expédition, apure la déclaration d'export et prévient le client.</p></div>
      <div class="grid g2">
        <div class="card"><h3>Statuts acceptés</h3>${simpleTable(['Code', 'Étape affichée'], d.codes.map(c => [`<code>${esc(c.code)}</code>`, esc(c.label)]))}</div>
        <div class="card"><h3>Transporteurs</h3>${simpleTable(['Transporteur', 'Jeton', 'Dernier appel'], d.carriers.map(c => ({ _href: `#/m/carriers/${c.id}`, cells: [esc(c.name), c.api_token_hint ? `<code>${esc(c.api_token_hint)}</code>` : '<span class="muted">aucun</span>', esc(dt(c.api_last_call)) || '—'] })))}
          ${d.canManage ? '' : '<p class="muted">La génération des jetons est réservée à l\'administrateur et au responsable logistique.</p>'}</div>
      </div>`;
    bindHref(main);
  };

  // ───────── Tracking : page publique ─────────
  S.tracking_public = async main => {
    main.innerHTML = head('Page publique de suivi', '<a class="btn primary" href="/suivi" target="_blank" rel="noopener">Ouvrir ↗</a>') +
      `<div class="card"><p>Les clients et destinataires suivent leur expédition sans compte, à l'adresse <code>${esc(location.origin)}/suivi</code>, avec le code de suivi (TL + 8 caractères) reçu par e-mail. Le code figure sur chaque fiche expédition (« Lien de suivi »).</p>
        <p>La page n'affiche que l'acheminement : étapes, dates, ville de destination, arrivée estimée et, pour la flotte, la distance restante du véhicule. Aucun prix, aucune adresse complète ni nom de destinataire n'est publié. Les recherches sont limitées à 30 par minute et par adresse IP.</p>
        <form id="tpF" class="toolbar"><input class="ctl" id="tpC" placeholder="Code de suivi" style="width:220px;text-transform:uppercase"><button class="btn">Prévisualiser</button></form></div>
      <iframe id="tpFrame" title="Aperçu de la page publique" style="width:100%;height:640px;border:1px solid var(--border);border-radius:var(--radius);background:#fff" src="/suivi"></iframe>`;
    $('#tpF').onsubmit = e => { e.preventDefault(); $('#tpFrame').src = '/suivi?code=' + encodeURIComponent($('#tpC').value.trim().toUpperCase()); };
  };
})();
