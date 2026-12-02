/* KODE Conducteur — application mobile (PWA) avec file d'attente hors connexion */
'use strict';
(function () {
  const app = document.getElementById('app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = s => document.querySelector(s);
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
  const nowIso = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const today = () => nowIso().slice(0, 10);
  const fr = d => d ? String(d).replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '';
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  let me = store.get('kode_me', null);
  let online = navigator.onLine;
  let syncing = false;

  function toast(msg, err) { const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 3500); }

  async function api(method, url, body) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { const e = new Error('Session expirée'); e.auth = true; throw e; }
    if (!r.ok) { const e = new Error(data.error || 'Erreur ' + r.status); e.server = true; e.status = r.status; throw e; }
    return data;
  }

  // ───────── File d'attente hors connexion ─────────
  const queue = () => store.get('kode_queue', []);
  function banner() {
    const n = queue().length;
    const el = $('#offline');
    if (!online || n) { el.classList.add('on'); el.textContent = `${online ? '🔄 Synchronisation' : '📴 Hors connexion'} — ${n} action(s) en attente de synchronisation`; }
    else el.classList.remove('on');
    if (!online && !n) el.textContent = '📴 Hors connexion — 0 action(s) en attente de synchronisation';
  }
  function enqueue(type, payload) {
    const op = { id: uid(), type, payload: { ...payload, ts: nowIso() } };
    const q = queue(); q.push(op); store.set('kode_queue', q);
    applyLocal(op);
    banner();
    return flush();
  }
  async function flush() {
    if (syncing) return;
    const q = queue(); if (!q.length) { banner(); return; }
    syncing = true;
    try {
      const r = await api('POST', '/api/mobile/sync', { actions: q });
      online = true;
      const done = new Set();
      for (const res of r.results) {
        done.add(res.id);
        if (res.ok) { if (!res.duplicate) toast(res.message + (res.code ? ` — code ${res.code}` : '')); }
        else toast(`Action refusée : ${res.error}`, true);
      }
      store.set('kode_queue', queue().filter(o => !done.has(o.id)));
      await refresh(true);
    } catch (e) {
      if (e.auth) { syncing = false; return showLogin(); }
      if (!e.server) { online = false; toast('Hors connexion : l\'action sera synchronisée au retour du réseau.'); }
    } finally { syncing = false; banner(); }
  }
  // Mise à jour immédiate de l'écran avant synchronisation
  function applyLocal(op) {
    if (!me) return;
    const p = op.payload;
    const stop = id => { for (const t of me.tours) for (const s of t.stops) if (s.id === Number(id)) return [t, s]; return []; };
    if (op.type === 'start_tour') { const t = me.tours.find(x => x.id === p.tour_id); if (t) t.status = 'en_cours'; }
    if (op.type === 'finish_tour') { const t = me.tours.find(x => x.id === p.tour_id); if (t) t.status = 'terminee'; }
    if (op.type === 'deliver') { const [t, s] = stop(p.stop_id); if (s) { s.status = 'livre'; s.delivered_at = p.ts; s.receiver = p.receiver; if (t.status === 'planifiee') t.status = 'en_cours'; } }
    if (op.type === 'fail') { const [t, s] = stop(p.stop_id); if (s) { s.status = 'echec'; s.delivered_at = p.ts; s.fail_reason = p.reason; if (t.status === 'planifiee') t.status = 'en_cours'; } }
    store.set('kode_me', me);
  }
  window.addEventListener('online', () => { online = true; banner(); flush(); });
  window.addEventListener('offline', () => { online = false; banner(); });
  setInterval(() => { if (queue().length) flush(); else refresh(true).catch(() => {}); }, 20000);

  // ───────── Données ─────────
  async function refresh(silent) {
    if (queue().length && !silent) { /* garder l'état local tant que la file n'est pas vidée */ }
    try {
      const d = await api('GET', '/api/mobile/me');
      online = true;
      if (!queue().length) { me = d; store.set('kode_me', me); }
      else { me = { ...d, tours: me ? me.tours : d.tours }; }
      unread();
      if (!silent) render();
      else if (['missions', 'profil', ''].includes(tab()) && !document.querySelector('.editing')) render();
    } catch (e) {
      if (e.auth) return showLogin();
      if (e.status === 403) { me = null; localStorage.removeItem('kode_me'); return showLogin(e.message); }
      if (!e.server) online = false;
      if (!silent) render();
    } finally { banner(); }
  }
  function unread() { const n = me && me.unread; const el = $('#unread'); if (!el) return; el.style.display = n ? '' : 'none'; el.textContent = n || ''; }

  // ───────── Connexion ─────────
  function showLogin(msg) {
    $('#nav').style.display = 'none';
    $('#title').textContent = 'KODE Conducteur';
    app.innerHTML = `<form class="card login" id="lf"><h3>Connexion conducteur</h3><label>Identifiant</label><input name="login" autocomplete="username" required><label>Mot de passe</label><input name="password" type="password" autocomplete="current-password" required>
      <p class="muted" style="color:var(--ko)">${esc(msg || '')}</p><button class="btn p block">Se connecter</button><p class="muted">Compte de démonstration : conducteur / conducteur123</p></form>`;
    $('#lf').onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      try { await api('POST', '/api/login', fd); location.hash = '#missions'; await refresh(); flush(); }
      catch (err) { showLogin(err.server ? err.message : 'Connexion impossible (réseau)'); }
    };
  }

  // ───────── Rendu ─────────
  const tab = () => (location.hash || '#missions').slice(1).split('/')[0];
  window.addEventListener('hashchange', render);
  function render() {
    if (!me) return showLogin();
    $('#nav').style.display = 'flex';
    const t = tab();
    document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.t === t));
    $('#title').textContent = `🚚 ${me.driver.name}`;
    const parts = (location.hash || '').slice(1).split('/');
    ({ missions, plein, frais, incident, messages, profil, livrer, echec }[parts[0]] || missions)(parts[1]);
    banner();
  }
  const ST = { planifiee: ['Planifiée', ''], en_cours: ['En cours', 'w'], terminee: ['Terminée', 'ok'], a_livrer: ['À livrer', ''], livre: ['Livré', 'ok'], echec: ['Échec', 'ko'] };
  const pill = s => `<span class="pill ${(ST[s] || [])[1] || ''}">${esc((ST[s] || [s])[0])}</span>`;

  function missions() {
    const tours = me.tours.filter(t => t.date === today()).concat(me.tours.filter(t => t.date !== today() && t.status !== 'terminee'));
    const h = Math.floor(me.driving_week_min / 60), m = me.driving_week_min % 60;
    app.innerHTML = `<div class="card"><div class="row"><div style="flex:1"><b>Mes missions du ${fr(today())}</b><div class="muted">Conduite cette semaine : ${h} h ${String(m).padStart(2, '0')} / 56 h</div></div>${me.vehicle ? `<span class="pill">${esc(me.vehicle.plate)}</span>` : ''}</div><div class="bar" style="margin-top:6px"><i style="width:${Math.min(100, me.driving_week_min / (56 * 60) * 100)}%;${me.driving_week_min > 50 * 60 ? 'background:var(--ko)' : ''}"></i></div></div>` +
      (tours.length ? tours.map(tourCard).join('') : '<div class="card"><p>Aucune tournée prévue aujourd\'hui.</p></div>');
    document.querySelectorAll('[data-start]').forEach(b => b.onclick = () => enqueue('start_tour', { tour_id: Number(b.dataset.start) }).then(render));
    document.querySelectorAll('[data-finish]').forEach(b => b.onclick = () => {
      const km = prompt('Kilométrage réalisé (km) :', b.dataset.km || '');
      if (km === null) return;
      enqueue('finish_tour', { tour_id: Number(b.dataset.finish), km: Number(String(km).replace(',', '.')) || null }).then(render);
    });
  }
  function tourCard(t) {
    const done = t.stops.filter(s => s.status === 'livre' || s.status === 'echec').length;
    const next = t.stops.find(s => s.status !== 'livre' && s.status !== 'echec');
    return `<div class="card"><div class="row"><h3 style="flex:1">${esc(t.ref)}</h3>${pill(t.status)}</div>
      <div class="muted">${esc(t.client || '')} · ${esc(t.vehicle || '')} · départ ${esc(t.start_time || '')} · ${Math.round(t.km_planned || 0)} km prévus</div>
      <div class="row" style="margin:8px 0"><div class="bar" style="flex:1"><i style="width:${t.stops.length ? done / t.stops.length * 100 : 0}%"></i></div><b>${done}/${t.stops.length}</b></div>
      ${t.status === 'planifiee' ? `<button class="btn p block" data-start="${t.id}">▶ Démarrer la tournée</button>` : ''}
      ${t.stops.map(s => `<div class="card stop ${s.status} ${next && s.id === next.id && t.status === 'en_cours' ? 'next' : ''}" style="margin:8px 0 0">
        <div class="row"><b style="flex:1">${s.seq}. ${esc(s.name)}</b>${pill(s.status)}</div>
        <div class="muted">${esc(s.address || '')}</div>
        <div class="muted">Créneau ${esc(s.window_start || '')}–${esc(s.window_end || '')} · ETA ${esc(s.eta || '—')} · ${Math.round(s.weight_kg || 0)} kg</div>
        ${s.status === 'livre' ? `<div class="muted">✔ Livré ${esc(String(s.delivered_at || '').slice(11, 16))} — ${esc(s.receiver || '')}${s.proof_code ? ` · code ${esc(s.proof_code)}` : ''}</div>` : ''}
        ${s.status === 'echec' ? `<div class="muted">✖ ${esc(s.fail_reason || '')}</div>` : ''}
        ${s.status !== 'livre' && s.status !== 'echec' && t.status !== 'terminee' ? `<div class="row" style="margin-top:8px"><a class="btn" href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}" target="_blank" rel="noopener">🧭 Naviguer</a><a class="btn ok" href="#livrer/${s.id}">✔ Livrer</a><a class="btn ko" href="#echec/${s.id}">✖ Échec</a></div>` : ''}
      </div>`).join('')}
      ${t.status === 'en_cours' ? `<button class="btn p block" data-finish="${t.id}" data-km="${Math.round(t.km_planned || 0)}" ${done < t.stops.length ? '' : ''}>🏁 Terminer la tournée${done < t.stops.length ? ` (${t.stops.length - done} point(s) restant(s))` : ''}</button>` : ''}
    </div>`;
  }
  function findStop(id) { for (const t of me.tours) for (const s of t.stops) if (s.id === Number(id)) return [t, s]; return []; }

  // Photo compressée (JPEG, 1280 px max)
  function photoInput(id) { return `<label>Photo</label><input type="file" accept="image/*" capture="environment" id="${id}"><img class="prev" id="${id}P" style="display:none">`; }
  function readPhoto(id) {
    const f = $('#' + id).files[0];
    if (!f) return Promise.resolve(null);
    return new Promise(res => {
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = () => { const k = Math.min(1, 1280 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.7)); };
      img.onerror = () => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); };
      img.src = url;
    });
  }
  function bindPhoto(id) { const i = $('#' + id); if (i) i.onchange = () => { const f = i.files[0]; if (f) { const p = $('#' + id + 'P'); p.src = URL.createObjectURL(f); p.style.display = ''; } }; }

  function livrer(id) {
    const [t, s] = findStop(id);
    if (!s) { location.hash = '#missions'; return; }
    app.innerHTML = `<div class="card editing"><h3>Preuve de livraison</h3><div class="muted">${esc(t.ref)} · ${s.seq}. ${esc(s.name)}</div>
      <label>Nom du réceptionnaire</label><input id="rcv" placeholder="Nom et prénom" autocomplete="off">
      <label>Signature</label><canvas id="sig"></canvas><button class="btn" id="clr" style="margin-top:6px">Effacer</button>
      ${photoInput('ph')}
      <button class="btn ok block" id="ok">✔ Confirmer la livraison</button><a class="btn block" href="#missions">Annuler</a></div>`;
    const cv = $('#sig'); const r = cv.getBoundingClientRect(); cv.width = r.width; cv.height = r.height;
    const ctx = cv.getContext('2d'); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = '#1d2733';
    let draw = false, signed = false;
    const pos = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    cv.onpointerdown = e => { draw = true; signed = true; cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); };
    cv.onpointermove = e => { if (!draw) return; ctx.lineTo(...pos(e)); ctx.stroke(); };
    cv.onpointerup = () => { draw = false; };
    $('#clr').onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); signed = false; };
    bindPhoto('ph');
    $('#ok').onclick = async () => {
      const receiver = $('#rcv').value.trim();
      if (!receiver) return toast('Saisissez le nom du réceptionnaire', true);
      if (!signed) return toast('Faites signer le réceptionnaire', true);
      $('#ok').disabled = true;
      const photo = await readPhoto('ph');
      location.hash = '#missions';
      await enqueue('deliver', { stop_id: s.id, receiver, signature: cv.toDataURL('image/png'), photo });
      render();
    };
  }
  function echec(id) {
    const [t, s] = findStop(id);
    if (!s) { location.hash = '#missions'; return; }
    app.innerHTML = `<div class="card editing"><h3>Échec de livraison</h3><div class="muted">${esc(t.ref)} · ${s.seq}. ${esc(s.name)}</div>
      <label>Motif</label>${(me.fail_reasons || ['Destinataire absent', 'Autre']).map((r, i) => `<label class="reason"><input type="radio" name="r" value="${esc(r)}" ${i === 0 ? 'checked' : ''}> ${esc(r)}</label>`).join('')}
      <label>Commentaire (facultatif)</label><input id="cm">
      <button class="btn ko block" id="ok">Déclarer l'échec</button><a class="btn block" href="#missions">Annuler</a></div>`;
    $('#ok').onclick = async () => {
      const reason = document.querySelector('input[name=r]:checked').value + ($('#cm').value.trim() ? ' — ' + $('#cm').value.trim() : '');
      location.hash = '#missions';
      await enqueue('fail', { stop_id: s.id, reason });
      render();
    };
  }
  function plein() {
    app.innerHTML = `<div class="card editing"><h3>⛽ Plein de carburant</h3><div class="muted">${me.vehicle ? esc(me.vehicle.plate) + ' — réservoir ' + (me.vehicle.tank_capacity || '?') + ' L' : ''}</div>
      <label>Litres</label><input id="l" inputmode="decimal"><label>Montant TTC (€)</label><input id="a" inputmode="decimal">
      <label>Kilométrage compteur</label><input id="k" inputmode="numeric" placeholder="${me.vehicle && me.vehicle.odometer ? 'dernier relevé ' + me.vehicle.odometer : ''}"><label>Station</label><input id="st">
      ${photoInput('ph')}<button class="btn p block" id="ok">Enregistrer le plein</button></div>`;
    bindPhoto('ph');
    const n = v => Number(String(v).replace(/\s/g, '').replace(',', '.'));
    $('#ok').onclick = async () => {
      const liters = n($('#l').value), amount = n($('#a').value), odometer = n($('#k').value);
      if (!liters || !amount || !odometer) return toast('Litres, montant et kilométrage sont obligatoires', true);
      const photo = await readPhoto('ph');
      await enqueue('fuel', { liters, amount, odometer, station: $('#st').value, photo });
      location.hash = '#missions';
    };
  }
  function frais() {
    app.innerHTML = `<div class="card editing"><h3>🧾 Note de frais</h3>
      <label>Date</label><input id="d" type="date" value="${today()}">
      <label>Catégorie</label><select id="c"><option value="restauration">Restauration</option><option value="peage">Péage</option><option value="hebergement">Hébergement</option><option value="carburant">Carburant hors flotte</option><option value="autre">Autre</option></select>
      <label>Montant TTC (€)</label><input id="a" inputmode="decimal"><label>Description</label><input id="ds">
      <label>Remboursement</label><select id="rb"><option value="paie">Sur la paie</option><option value="virement">Par virement</option></select>
      ${photoInput('ph')}<button class="btn p block" id="ok">Soumettre</button></div>`;
    bindPhoto('ph');
    $('#ok').onclick = async () => {
      const amount = Number(String($('#a').value).replace(',', '.'));
      if (!amount) return toast('Le montant est obligatoire', true);
      const photo = await readPhoto('ph');
      await enqueue('expense', { date: $('#d').value, category: $('#c').value, amount, description: $('#ds').value, reimbursement: $('#rb').value, photo });
      location.hash = '#missions';
    };
  }
  function incident() {
    app.innerHTML = `<div class="card editing"><h3>⚠️ Déclarer un incident</h3>
      <label>Type</label><select id="ty"><option value="accident">Accident</option><option value="panne">Panne</option><option value="vol">Vol / effraction</option><option value="litige">Litige marchandise</option><option value="risque">Situation à risque</option></select>
      <label>Gravité</label><select id="sv"><option value="faible">Faible</option><option value="moyenne" selected>Moyenne</option><option value="grave">Grave</option></select>
      <label>Lieu</label><div class="row"><input id="lo" style="flex:1"><button class="btn" id="gps">📍</button></div>
      <label>Description</label><textarea id="ds"></textarea>
      ${photoInput('ph')}<button class="btn ko block" id="ok">Déclarer</button></div>`;
    bindPhoto('ph');
    $('#gps').onclick = () => { if (!navigator.geolocation) return toast('Géolocalisation indisponible', true); navigator.geolocation.getCurrentPosition(p => { $('#lo').value = `GPS ${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`; }, () => toast('Position introuvable', true)); };
    $('#ok').onclick = async () => {
      if (!$('#ds').value.trim()) return toast('La description est obligatoire', true);
      const photo = await readPhoto('ph');
      await enqueue('incident', { type: $('#ty').value, severity: $('#sv').value, location: $('#lo').value, description: $('#ds').value, photo });
      location.hash = '#missions';
    };
  }
  async function messages() {
    app.innerHTML = '<div class="card"><h3>💬 Messagerie avec l\'exploitation</h3><div id="th" class="muted">Chargement…</div></div><div class="card editing row"><input id="m" style="flex:1" placeholder="Votre message"><button class="btn p" id="s">Envoyer</button></div>';
    const pending = queue().filter(o => o.type === 'message');
    try {
      const rows = await api('GET', '/api/mobile/messages');
      me.unread = 0; unread();
      $('#th').innerHTML = rows.map(m => `<div class="msg ${m.direction === 'to_driver' ? 'in' : 'out'}">${esc(m.body)}<div style="font-size:11px;opacity:.7">${fr(m.ts)}${m.author ? ' · ' + esc(m.author) : ''}</div></div>`).join('') + pending.map(o => `<div class="msg out" style="opacity:.6">${esc(o.payload.body)}<div style="font-size:11px">en attente…</div></div>`).join('') || '<p class="muted">Aucun message.</p>';
    } catch (e) { $('#th').innerHTML = '<p class="muted">Messages indisponibles hors connexion.</p>' + pending.map(o => `<div class="msg out" style="opacity:.6">${esc(o.payload.body)}</div>`).join(''); }
    const th = $('#th'); window.scrollTo(0, document.body.scrollHeight); void th;
    const send = async () => { const body = $('#m').value.trim(); if (!body) return; $('#m').value = ''; await enqueue('message', { body }); if (tab() === 'messages') messages(); };
    $('#s').onclick = send; $('#m').onkeydown = e => { if (e.key === 'Enter') send(); };
  }
  async function profil() {
    app.innerHTML = '<div class="card"><p class="muted">Chargement…</p></div>';
    let p = store.get('kode_profile', null);
    try { p = await api('GET', '/api/mobile/profile'); store.set('kode_profile', p); } catch (e) { if (e.auth) return showLogin(); }
    if (!p) { app.innerHTML = '<div class="card"><p>Profil indisponible hors connexion.</p></div>'; return; }
    const sc = (l, v) => `<div style="flex:1;text-align:center"><div style="font-size:24px;font-weight:700">${Math.round(v || 0)}</div><div class="muted">${l}</div></div>`;
    const DS = { valide: ['Valide', 'ok'], a_renouveler: ['À renouveler', 'w'], expire: ['Expiré', 'ko'] };
    app.innerHTML = `<div class="card"><h3>👤 ${esc(p.driver.name)}</h3><div class="muted">Permis : ${esc(p.driver.license_categories || '')}</div></div>
      <div class="card"><h3>Mes scores</h3><div class="row">${sc('Sécurité', p.driver.score_safety)}${sc('Éco-conduite', p.driver.score_eco)}${sc('Ponctualité', p.driver.score_punctuality)}</div></div>
      <div class="card"><h3>Mes documents</h3>${p.documents.map(d => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--b)"><div style="flex:1">${esc(d.label)}${d.model === 'vehicles' ? ` <span class="muted">(${esc(d.record_name || 'véhicule')})</span>` : ''}<div class="muted">${d.number ? esc(d.number) + ' · ' : ''}${d.expiry_date ? 'expire le ' + fr(d.expiry_date) : 'sans date d\'expiration'}</div></div><span class="pill ${(DS[d.state] || [])[1] || ''}">${esc((DS[d.state] || [d.state])[0])}</span></div>`).join('') || '<p class="muted">Aucun document.</p>'}</div>
      <button class="btn block" id="lo">Se déconnecter</button>`;
    $('#lo').onclick = async () => {
      if (queue().length && !confirm(`${queue().length} action(s) ne sont pas encore synchronisées. Se déconnecter quand même ?`)) return;
      try { await api('POST', '/api/logout'); } catch (e) { /* */ }
      localStorage.removeItem('kode_me'); localStorage.removeItem('kode_profile'); me = null; showLogin();
    };
  }

  // ───────── Démarrage ─────────
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/mobile/sw.js', { scope: '/mobile/' }).catch(() => {});
  if (me) render();
  refresh().then(() => flush());
  window.KODE_MOBILE = { queue, flush, enqueue, state: () => me };
})();
