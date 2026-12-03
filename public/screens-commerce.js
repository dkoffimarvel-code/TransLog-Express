/* TransLog Express — écrans CRM, Ventes, Entrepôt et Logistique */
'use strict';
(function () {
  const K = window.KODE;
  const { esc, $, $$, num, money, kmoney, date, qs, pill, get, post, toast, fail, kpi, hbars, vchart, simpleTable } = K;
  const S = K.screens;
  const head = (title, extra = '') => `<div class="toolbar"><h1>${esc(title)}</h1>${extra}<span class="spacer"></span></div>`;
  const bindHref = root => $$('[data-href]', root).forEach(tr => tr.onclick = () => { location.hash = tr.dataset.href; });
  const pct = v => (v == null ? '—' : num(v) + ' %');
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const mLabel = p => MONTHS[Number(String(p).slice(5, 7)) - 1] || p;
  const STAGES = { decouverte: 'Découverte', proposition: 'Proposition', negociation: 'Négociation', gagnee: 'Gagnée', perdue: 'Perdue' };
  const LEAD_ST = { nouveau: 'Nouveau', contacte: 'Contacté', qualifie: 'Qualifié', converti: 'Converti', perdu: 'Perdu' };
  const SOURCES = { site_web: 'Site web', salon: 'Salon', recommandation: 'Recommandation', appel_entrant: 'Appel entrant', prospection: 'Prospection', linkedin: 'Réseaux sociaux' };
  const FAMILIES = { transport: 'Transport', affretement: 'Affrètement', entreposage: 'Entreposage', preparation: 'Préparation', manutention: 'Manutention', autre: 'Autre' };
  const SHIP_ST = { a_planifier: 'À planifier', planifiee: 'Planifiée', en_transit: 'En transit', livree: 'Livrée', incident: 'Incident', annulee: 'Annulée' };
  const MODES = { flotte: 'Flotte TransLog', affretement: 'Affrètement', messagerie: 'Messagerie' };

  // ───────── CRM : pipeline ─────────
  S.crm_pipeline = async main => {
    const d = await get('/api/s/crm_pipeline');
    const open = d.stages.filter(s => !['gagnee', 'perdue'].includes(s.stage));
    const maxA = Math.max(1, ...open.map(s => Number(s.amount)));
    main.innerHTML = head('Pipeline commercial', '<a class="btn primary" href="#/m/crm_leads/new">＋ Nouvelle piste</a><a class="btn" href="#/m/crm_opportunities?view=kanban">Opportunités en kanban</a>') +
      `<div class="kpis">${kpi('Opportunités en cours', num(d.open.n), '', '#/m/crm_opportunities?filters=ouvertes')}${kpi('Montant en jeu', kmoney(d.open.amount))}${kpi('Prévision pondérée', kmoney(d.open.weighted))}
        ${kpi('Taux de transformation', pct(d.winRate), `${d.won} gagnée(s) / ${d.lost} perdue(s) cette année`)}${kpi('Signé cette année', kmoney(d.wonAmount), '', '#/m/crm_opportunities?filters=gagnees')}</div>
      <div class="card"><h3>Entonnoir des opportunités</h3><div class="funnel">${open.map(s => `<a class="fstep" href="#/m/crm_opportunities?f_stage=${s.stage}" style="--w:${Math.max(18, Number(s.amount) / maxA * 100)}%"><b>${esc(STAGES[s.stage])}</b><span>${num(s.n)} · ${kmoney(s.amount)}</span><span class="muted">pondéré ${kmoney(s.weighted)}</span></a>`).join('')}</div></div>
      <div class="grid g2">
        <div class="card"><h3>Signatures attendues</h3>${simpleTable(['Opportunité', 'Client', 'Étape', 'Montant', 'Signature'], d.closing.map(o => ({ _href: `#/m/crm_opportunities/${o.id}`, cells: [esc(o.name), esc(o.client || '—'), pill(o.stage, STAGES[o.stage]), kmoney(o.amount), o.expected_close && o.expected_close < K.today() ? `<span class="danger">${date(o.expected_close)}</span>` : date(o.expected_close)] })), { numCols: [3] })}</div>
        <div class="card"><h3>Activités en retard ou du jour (${d.overdue.length})</h3>${d.overdue.length ? simpleTable(['Échéance', 'Type', 'Objet', 'Concerne', 'Responsable'], d.overdue.map(a => ({ _href: `#/m/crm_activities/${a.id}`, cells: [a.date < K.today() ? `<span class="danger">${date(a.date)}</span>` : date(a.date), esc(a.type), esc(a.subject), esc(a.about || ''), esc(a.owner || '')] }))) : '<p class="muted">Aucune activité en retard.</p>'}</div>
      </div>
      <div class="grid g3">
        <div class="card"><h3>Pistes par statut</h3>${hbars(d.leads.map(l => ({ label: LEAD_ST[l.status] || l.status, value: Number(l.n) })))}</div>
        <div class="card"><h3>Origine des pistes (converties)</h3>${simpleTable(['Origine', 'Pistes', 'Converties'], d.bySource.map(s => [esc(SOURCES[s.source] || s.source || '—'), num(s.n), num(s.converted)]), { numCols: [1, 2] })}</div>
        <div class="card"><h3>Prévision pondérée par commercial</h3>${hbars(d.owners.map(o => ({ label: o.owner, value: Number(o.weighted) })), { fmtV: kmoney })}</div>
      </div>`;
    bindHref(main);
  };

  // ───────── Ventes : tableau de bord ─────────
  S.sales_dashboard = async main => {
    const d = await get('/api/s/sales_dashboard');
    main.innerHTML = head('Tableau de bord des ventes', '<a class="btn primary" href="#/m/sales_quotes/new">＋ Nouveau devis</a>') +
      `<div class="kpis">${kpi('Commandes de l\'année', kmoney(d.ytd), '', '#/m/sales_orders')}${kpi('Devis en attente', num(d.pending.n), kmoney(d.pending.amount), '#/m/sales_quotes?filters=en_cours')}
        ${kpi('Taux d\'acceptation des devis', pct(d.conversion))}${kpi('À facturer', num(d.toInvoice.n), kmoney(d.toInvoice.amount), '#/m/sales_orders?filters=a_facturer')}</div>
      <div class="card"><h3>Devis envoyés et commandes par mois (HT)</h3>${vchart(d.months.map(m => ({ label: mLabel(m.period), a: m.ordered, b: m.quoted })), { a: 'a', b: 'b', labelA: 'Commandé', labelB: 'Devisé' })}
        <p class="small muted"><span style="display:inline-block;width:10px;height:10px;background:var(--primary)"></span> Commandé &nbsp; <span style="display:inline-block;width:10px;height:10px;background:var(--secondary)"></span> Devisé</p></div>
      <div class="grid g2">
        <div class="card"><h3>Meilleurs clients de l'année</h3>${simpleTable(['Client', 'Commandes', 'Montant HT'], d.topClients.map(c => ({ _href: `#/m/clients/${c.client_id}`, cells: [esc(c.client), num(c.n), money(c.v)] })), { numCols: [1, 2] })}</div>
        <div class="card"><h3>Ventes par famille de prestations</h3>${hbars(d.byFamily.map(f => ({ label: FAMILIES[f.family] || f.family, value: Number(f.v) })), { fmtV: kmoney })}</div>
      </div>
      <div class="card"><h3>Devis expirés ou expirant sous 7 jours</h3>${d.expiring.length ? simpleTable(['Devis', 'Client', 'Montant HT', 'Valable jusqu\'au'], d.expiring.map(q => ({ _href: `#/m/sales_quotes/${q.id}`, cells: [esc(q.ref), esc(q.client), money(q.total_ht), q.valid_until < K.today() ? `<span class="danger">${date(q.valid_until)}</span>` : date(q.valid_until)] })), { numCols: [2] }) : '<p class="muted">Aucun devis à relancer.</p>'}</div>`;
    bindHref(main);
  };

  // ───────── Entrepôt : tableau de bord ─────────
  S.wms_dashboard = async main => {
    const d = await get('/api/s/wms_dashboard');
    const occ = w => `<div class="bar ${w.occupancy > 90 ? 'danger' : w.occupancy > 75 ? 'warn' : 'ok'}"><i style="width:${Math.min(100, w.occupancy || 0)}%"></i></div>`;
    main.innerHTML = head('Tableau de bord entrepôt', '<a class="btn primary" href="#/m/wms_receipts/new">＋ Réception</a><a class="btn" href="#/m/wms_orders/new">＋ Préparation</a>') +
      `<div class="kpis">${d.warehouses.map(w => kpi(w.name, pct(w.occupancy), `${num(w.occupied)} / ${num(w.capacity)} palettes`, `#/m/wms_warehouses/${w.id}`)).join('')}
        ${kpi('À préparer', num(d.orders.todo), d.orders.urgent ? `<span class="danger">dont ${d.orders.urgent} urgente(s)</span>` : '', '#/m/wms_orders?filters=a_preparer')}${kpi('En préparation', num(d.orders.doing))}${kpi('Prêtes à expédier', num(d.orders.ready), '', '#/m/wms_orders?filters=a_expedier')}</div>
      <div class="grid g2">
        <div class="card"><h3>Occupation des entrepôts</h3>${d.warehouses.map(w => `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between"><b>${esc(w.name)}</b><span>${num(w.occupied)} / ${num(w.capacity)} palettes · ${pct(w.occupancy)}</span></div>${occ(w)}</div>`).join('')}</div>
        <div class="card"><h3>Réceptions attendues (jusqu'à demain)</h3>${d.receipts.length ? simpleTable(['Réception', 'Client', 'Arrivée prévue', 'Transporteur', 'Statut'], d.receipts.map(r => ({ _href: `#/m/wms_receipts/${r.id}`, cells: [esc(r.ref), esc(r.client), r.late ? `<span class="danger">${date(r.expected_date)}</span>` : date(r.expected_date), esc(r.carrier || ''), pill(r.status, r.status === 'en_cours' ? 'En cours' : 'Attendue')] }))) : '<p class="muted">Aucune réception attendue.</p>'}</div>
      </div>
      <div class="grid g2">
        <div class="card"><h3>Stock par déposant</h3>${simpleTable(['Client', 'Palettes', 'Unités', 'Références'], d.byClient.map(c => ({ _href: `#/m/wms_stock?f_client_id=${c.client_id}&n_client_id=${encodeURIComponent(c.client)}`, cells: [esc(c.client), num(c.pallets), num(c.units), num(c.refs)] })), { numCols: [1, 2, 3] })}</div>
        <div class="card"><h3>Flux des 7 derniers jours (unités)</h3>${d.flows.length ? vchart(d.flows.map(f => ({ label: date(f.date).slice(0, 5), a: f.in, b: f.out })), { a: 'a', b: 'b', labelA: 'Entrées', labelB: 'Sorties' }) : '<p class="muted">Aucun mouvement.</p>'}</div>
      </div>
      <div class="card"><h3>Articles clients sous le seuil d'alerte</h3>${d.low.length ? simpleTable(['Article', 'Client', 'Stock', 'Seuil'], d.low.map(p => ({ _href: `#/m/wms_products/${p.id}`, cells: [`${esc(p.sku)} ${esc(p.name)}`, esc(p.client), num(p.stock), num(p.min_qty)] })), { numCols: [2, 3] }) : '<p class="muted">✔ Aucun article sous le seuil.</p>'}</div>`;
    bindHref(main);
  };

  // ───────── Logistique : tableau de bord ─────────
  S.logistics_dashboard = async main => {
    const d = await get('/api/s/logistics_dashboard');
    const st = d.byStatus;
    main.innerHTML = head('Tableau de bord logistique', '<a class="btn primary" href="#/m/shipments/new">＋ Expédition</a>') +
      `<div class="kpis">${kpi('À planifier', num(st.a_planifier || 0), '', '#/m/shipments?filters=a_planifier')}${kpi('En cours', num((st.planifiee || 0) + (st.en_transit || 0)), '', '#/m/shipments?filters=en_cours')}
        ${kpi('Incidents ouverts', num(st.incident || 0), '', '#/m/shipments?filters=incidents')}${kpi('Livrées à l\'heure (30 j)', pct(d.otif), `${num(d.delivered30)} livraison(s)`)}</div>
      <div class="grid g2">
        <div class="card"><h3>Par mode de transport (30 jours)</h3>${simpleTable(['Mode', 'Expéditions', 'Prix de vente', 'Coût d\'achat', 'Marge'], d.byMode.map(m => [esc(MODES[m.mode] || m.mode), num(m.n), money(m.price), money(m.cost), `<b class="${m.margin < 0 ? 'danger' : ''}">${money(m.margin)}</b>`]), { numCols: [1, 2, 3, 4] })}</div>
        <div class="card"><h3>Performance des transporteurs</h3>${simpleTable(['Transporteur', 'Expéditions (30 j)', 'À l\'heure'], d.carriers.map(c => ({ _href: `#/m/carriers/${c.id}`, cells: [esc(c.name), num(c.n), c.on_time_rate == null ? '—' : `<span class="${c.on_time_rate < 90 ? 'warn' : 'ok'}">${pct(c.on_time_rate)}</span>`] })), { numCols: [1, 2] })}</div>
      </div>
      <div class="grid g2">
        <div class="card"><h3>Incidents ouverts</h3>${d.incidents.length ? simpleTable(['Expédition', 'Client', 'Destinataire', 'Incident'], d.incidents.map(s => ({ _href: `#/m/shipments/${s.id}`, cells: [esc(s.ref), esc(s.client), esc(s.consignee), esc(s.incident || '')] }))) : '<p class="muted">✔ Aucun incident.</p>'}</div>
        <div class="card"><h3>Expéditions en retard</h3>${d.late.length ? simpleTable(['Expédition', 'Client', 'Prévue le', 'Statut'], d.late.map(s => ({ _href: `#/m/shipments/${s.id}`, cells: [esc(s.ref), esc(s.client), `<span class="danger">${date(s.expected_date)}</span>`, pill(s.status, SHIP_ST[s.status])] }))) : '<p class="muted">✔ Aucune expédition en retard.</p>'}</div>
      </div>`;
    bindHref(main);
  };

  // ───────── Logistique : facturation mensuelle ─────────
  S.logistics_billing = async (main, q) => {
    const d = await get(`/api/s/logistics_billing?${qs(q)}`);
    const canBill = ['admin', 'compta', 'logisticien'].includes(K.ME.user.role);
    const todo = d.rows.filter(r => !r.invoice && r.total > 0);
    main.innerHTML = head('Facturation logistique', `<label class="muted">Mois</label><input class="ctl" type="month" id="lbP" value="${esc(d.period)}" style="width:auto">${canBill && todo.length ? '<button class="btn primary" id="lbGen">Générer les factures</button>' : ''}`) +
      `<p class="muted">Entreposage calculé au jour le jour à partir des mouvements (palettes × jours), réceptions, préparations et expéditions livrées non encore facturées. Tarifs du catalogue des prestations : entreposage ${money(d.rates.storage)} / palette / jour, réception ${money(d.rates.receipt)} / palette, ${money(d.rates.order)} / commande + ${money(d.rates.line)} / ligne.</p>
      <div class="kpis">${kpi('Clients à facturer', num(todo.length))}${kpi('Montant HT à facturer', money(d.total))}${kpi('Déjà facturés', num(d.rows.length - todo.length))}</div>
      <div class="table-wrap"><table class="list"><thead><tr><th>${todo.length ? '<input type="checkbox" id="lbAll" checked>' : ''}</th><th>Client</th><th class="num">Palettes × jours</th><th class="num">Entreposage</th><th class="num">Palettes reçues</th><th class="num">Réception</th><th class="num">Commandes / lignes</th><th class="num">Préparation</th><th class="num">Expéditions</th><th class="num">Total HT</th><th>Facture</th></tr></thead><tbody>
      ${d.rows.map(r => `<tr><td>${!r.invoice && r.total > 0 ? `<input type="checkbox" data-c="${r.client_id}" checked>` : ''}</td><td><a href="#/m/clients/${r.client_id}">${esc(r.client)}</a></td><td class="num">${num(r.pallet_days)}</td><td class="num">${money(r.storage)}</td><td class="num">${num(r.receipt_pallets)}</td><td class="num">${money(r.receipts)}</td><td class="num">${num(r.orders)} / ${num(r.lines)}</td><td class="num">${money(r.preparation)}</td><td class="num">${num(r.shipments)} · ${money(r.shipments_amount)}</td><td class="num"><b>${money(r.total)}</b></td><td>${r.invoice ? `<a href="#/m/customer_invoices/${r.invoice.id}">${esc(r.invoice.ref)}</a>` : '<span class="muted">—</span>'}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">Aucune activité logistique sur ce mois.</td></tr>'}
      </tbody></table></div>`;
    $('#lbP').onchange = e => K.go(`#/s/logistics_billing?${qs({ period: e.target.value })}`);
    if ($('#lbAll')) $('#lbAll').onchange = e => $$('[data-c]', main).forEach(c => { c.checked = e.target.checked; });
    if ($('#lbGen')) $('#lbGen').onclick = async () => {
      const clients = $$('[data-c]', main).filter(c => c.checked).map(c => Number(c.dataset.c));
      if (!clients.length) return toast('Sélectionnez au moins un client', true);
      if (!await K.confirm(`Générer les factures logistiques de ${d.period} pour ${clients.length} client(s) ?`, 'Générer')) return;
      try { const r = await post('/api/s/logistics_billing/generate', { period: d.period, clients }); toast(r.message); K.route(); } catch (e) { fail(e); }
    };
  };
})();
