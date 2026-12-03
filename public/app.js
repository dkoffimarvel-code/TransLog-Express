/* TransLog Express — application web (SPA sans dépendance) */
'use strict';
(function () {
  const K = window.KODE = { screens: {}, tabs: {}, meta: {} };
  let ME = null;
  let currentApp = null;
  const timers = [];

  // ───────── Utilitaires ─────────
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  const mf = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
  const num = v => (v == null || v === '' ? '' : nf.format(Number(v)));
  const money = v => (v == null || v === '' ? '' : mf.format(Number(v)));
  const kmoney = v => { v = Number(v) || 0; return Math.abs(v) >= 100000 ? nf.format(Math.round(v / 1000)) + ' k€' : mf.format(v); };
  const date = v => { if (!v) return ''; const s = String(v); const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ' ' + m[4] : ''}` : s; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const qs = o => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const parseQs = s => Object.fromEntries(new URLSearchParams(s || ''));
  Object.assign(K, { esc, $, $$, num, money, kmoney, date, today, qs, parseQs });

  const STATUS_CLASS = {
    ok: ['disponible', 'terminee', 'termine', 'validee', 'valide', 'payee', 'paye', 'livre', 'recue', 'actif', 'conforme', 'emise', 'a_jour', 'envoye', 'remboursee', 'traite', 'realisee', 'embauche', 'ok', 'service', 'rapprochee', 'declaree', 'en_service', 'cloture', 'livree', 'mainlevee', 'apuree', 'vert', 'gagnee', 'accepte', 'receptionnee', 'expediee', 'facturee', 'converti', 'preparee'],
    warn: ['a_valider', 'soumise', 'soumis', 'en_cours', 'partielle', 'a_renouveler', 'planifiee', 'proche', 'brouillon', 'en_maintenance', 'a_planifier', 'a_payer', 'alerte', 'sous_30j', 'en_attente', 'simule', 'nouveau', 'ouvert', 'ouverte', 'a_traiter', 'reparation', 'commandee', 'envoyee', 'en_circulation', 'comptage', 'deposee', 'controle', 'en_transit', 'orange', 'attention', 'en_preparation', 'attendue', 'a_preparer', 'negociation', 'proposition'],
    danger: ['refusee', 'refuse', 'expire', 'bloquee', 'annulee', 'echec', 'depasse', 'depassee', 'en_retard', 'non_conforme', 'panne', 'inactif', 'critique', 'grave', 'impayee', 'ecart', 'cede', 'erreur', 'hors_service', 'rejetee', 'incident', 'rouge', 'perdue', 'perdu'],
  };
  function pillClass(v) { for (const [c, l] of Object.entries(STATUS_CLASS)) if (l.includes(v)) return c; return 'info'; }
  const pill = (v, label) => `<span class="pill ${pillClass(v)}">${esc(label || v)}</span>`;
  K.pill = pill;

  // ───────── API ─────────
  async function api(method, url, body, opts = {}) {
    const r = await fetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    if (r.status === 401 && !opts.noAuthRedirect) { ME = null; renderLogin(); throw new Error('Session expirée'); }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    if (!r.ok) { const e = new Error((data && data.error) || `Erreur ${r.status}`); e.status = r.status; e.data = data; if (data && data.redirect) location.href = data.redirect; throw e; }
    return data;
  }
  const get = url => api('GET', url);
  const post = (url, b) => api('POST', url, b || {});
  K.api = api; K.get = get; K.post = post;

  function toast(msg, error) {
    const t = document.createElement('div');
    t.className = 'toast' + (error ? ' error' : '');
    t.innerHTML = esc(msg);
    document.body.appendChild(t);
    setTimeout(() => t.remove(), error ? 7000 : 4500);
  }
  K.toast = toast;
  const fail = e => toast(e.message || String(e), true);
  K.fail = fail;

  async function getMeta(model) {
    if (!K.meta[model]) { const m = await get('/api/meta/' + model); for (const f of m.fields) normOpts(f); K.meta[model] = m; }
    return K.meta[model];
  }
  K.getMeta = getMeta;
  function normOpts(f) { if (f && Array.isArray(f.options)) f.options = f.options.map(o => (Array.isArray(o) ? { value: o[0], label: o[1] } : o)); return f; }
  K.normOpts = normOpts;

  // ───────── Modales ─────────
  function modal(title, bodyHtml, { wide, buttons } = {}) {
    return new Promise(resolve => {
      const back = document.createElement('div');
      back.className = 'modal-back';
      back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><h3>${esc(title)}</h3><div class="mbody">${bodyHtml}</div><div class="toolbar" style="margin-top:14px;justify-content:flex-end">${(buttons || [{ label: 'Fermer', value: null }]).map((b, i) => `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
      document.body.appendChild(back);
      const close = v => { back.remove(); resolve(v); };
      back.addEventListener('click', e => { if (e.target === back) close(null); });
      $$('[data-i]', back).forEach(b => b.onclick = () => { const btn = (buttons || [{ value: null }])[b.dataset.i]; close(typeof btn.value === 'function' ? btn.value(back) : btn.value); });
      const first = $('input,select,textarea', back); if (first) first.focus();
      K._lastModal = back;
      if (K._onModal) K._onModal(back);
    });
  }
  K.modal = modal;
  const confirmBox = (msg, label = 'Confirmer', danger) => modal('Confirmation', `<p>${esc(msg)}</p>`, { buttons: [{ label: 'Annuler', value: false }, { label, value: true, primary: !danger, danger }] });
  K.confirm = confirmBox;

  // Saisie de paramètres (actions, écrans)
  function inputFor(p, value) {
    const v = value !== undefined ? value : (p.def !== undefined ? p.def : '');
    const name = `name="${esc(p.name)}"`;
    switch (p.type) {
      case 'sel': return `<select class="ctl" ${name}>${p.req ? '' : '<option value=""></option>'}${(p.options || []).map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      case 'bool': return `<input type="checkbox" ${name} ${v ? 'checked' : ''}>`;
      case 'date': return `<input class="ctl" type="date" ${name} value="${esc(v)}">`;
      case 'datetime': return `<input class="ctl" type="datetime-local" ${name} value="${esc(String(v || '').replace(' ', 'T').slice(0, 16))}">`;
      case 'longtext': return `<textarea class="ctl" ${name}>${esc(v)}</textarea>`;
      case 'ref': return lookupHtml(p.name, p.ref, v, p.refName || '');
      case 'file': return `<input class="ctl" type="file" ${name} ${p.accept ? `accept="${esc(p.accept)}"` : ''}>`;
      case 'int': case 'num': case 'money': return `<input class="ctl" inputmode="decimal" ${name} value="${esc(v)}">`;
      case 'password': return `<input class="ctl" type="password" ${name} value="">`;
      default: return `<input class="ctl" ${name} value="${esc(v)}">`;
    }
  }
  K.inputFor = inputFor;
  async function readInputs(root) {
    const out = {};
    for (const el of $$('[name]', root)) {
      if (el.closest('.lookup') && el.type !== 'hidden') continue;
      if (el.type === 'checkbox') out[el.name] = el.checked ? 1 : 0;
      else if (el.type === 'file') { if (el.files[0]) out[el.name] = await fileToData(el.files[0]); }
      else out[el.name] = el.value;
    }
    return out;
  }
  K.readInputs = readInputs;
  function fileToData(file) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ name: file.name, mime: file.type || 'application/octet-stream', data: r.result }); r.onerror = rej; r.readAsDataURL(file); });
  }
  K.fileToData = fileToData;
  async function paramsDialog(title, params, okLabel = 'Valider') {
    params = params.map(p => normOpts({ ...p }));
    const html = `<div class="form-grid">${params.map(p => `<div class="field ${p.type === 'longtext' ? 'wide' : ''}"><label>${esc(p.label)}${p.req ? ' <span class="req">*</span>' : ''}</label>${inputFor(p)}</div>`).join('')}</div>`;
    const back = modal(title, html, { buttons: [{ label: 'Annuler', value: null }, { label: okLabel, primary: true, value: el => el }] });
    bindLookups(K._lastModal);
    const el = await back;
    if (!el) return null;
    return readInputs(el);
  }
  K.paramsDialog = paramsDialog;

  // ───────── Champ de recherche (relation) ─────────
  function lookupHtml(name, model, id, label) {
    return `<div class="lookup" data-model="${esc(model)}"><input class="ctl lk-text" autocomplete="off" value="${esc(label || '')}" placeholder="Rechercher…"><input type="hidden" name="${esc(name)}" value="${esc(id == null ? '' : id)}"><div class="opts hidden"></div></div>`;
  }
  K.lookupHtml = lookupHtml;
  function bindLookups(root) {
    for (const lk of $$('.lookup', root)) {
      if (lk._bound) continue; lk._bound = true;
      const txt = $('.lk-text', lk), hid = $('input[type=hidden]', lk), opts = $('.opts', lk);
      let tmo, items = [], sel = -1;
      const show = () => { opts.innerHTML = items.length ? items.map((it, i) => `<div data-i="${i}" class="${i === sel ? 'sel' : ''}">${esc(it.name)}${it.sub ? ` <span class="muted">— ${esc(it.sub)}</span>` : ''}</div>`).join('') : '<div class="muted">Aucun résultat</div>'; opts.classList.remove('hidden'); };
      const pick = i => { const it = items[i]; if (!it) return; hid.value = it.id; txt.value = it.name; opts.classList.add('hidden'); hid.dispatchEvent(new Event('change', { bubbles: true })); };
      const load = async () => { try { items = await get(`/api/lookup/${lk.dataset.model}?q=${encodeURIComponent(txt.value)}`); sel = -1; show(); } catch (e) { fail(e); } };
      txt.addEventListener('input', () => { hid.value = ''; clearTimeout(tmo); tmo = setTimeout(load, 200); });
      txt.addEventListener('focus', () => { clearTimeout(tmo); tmo = setTimeout(load, 50); });
      txt.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); show(); e.preventDefault(); }
        else if (e.key === 'Enter') { if (sel >= 0) { pick(sel); e.preventDefault(); } }
        else if (e.key === 'Escape') opts.classList.add('hidden');
      });
      txt.addEventListener('blur', () => setTimeout(() => { opts.classList.add('hidden'); if (!txt.value) { hid.value = ''; } }, 200));
      opts.addEventListener('mousedown', e => { const d = e.target.closest('[data-i]'); if (d) pick(Number(d.dataset.i)); });
    }
  }
  K.bindLookups = bindLookups;

  // ───────── Mise en forme des valeurs ─────────
  function fmt(f, row) {
    const v = row[f.name];
    if (v == null || v === '') return '';
    switch (f.type) {
      case 'ref': return esc(row[f.name + '__name'] || ('#' + v));
      case 'sel': { const o = (f.options || []).find(x => String(x.value) === String(v)); return f.name === 'status' || f.name === 'state' || /status|state|control_state|three_way/.test(f.name) ? pill(v, o ? o.label : v) : esc(o ? o.label : v); }
      case 'bool': return v ? '✔' : '';
      case 'money': return money(v);
      case 'int': case 'num': return num(v);
      case 'date': return date(v);
      case 'datetime': return date(v);
      case 'sig': return `<img class="sigimg" src="${esc(v)}" alt="Signature">`;
      case 'json': return `<pre class="pre">${esc(typeof v === 'string' ? v : JSON.stringify(v, null, 1))}</pre>`;
      case 'longtext': return esc(v).replace(/\n/g, '<br>');
      default: return esc(v);
    }
  }
  K.fmt = fmt;
  const isNum = f => ['money', 'int', 'num'].includes(f.type);

  // ───────── Connexion ─────────
  async function renderLogin(msg) {
    clearTimers();
    let br = {};
    try { br = await api('GET', '/api/branding', undefined, { noAuthRedirect: true }); } catch (e) { /* */ }
    $('#root').innerHTML = `<div class="login-page"><form class="login-box" id="loginForm">
      <h1><b style="background:var(--primary);color:#fff;border-radius:4px;padding:2px 8px;margin-right:6px">${esc(br.logo_text || 'TL')}</b>${esc(br.company_name || 'TransLog Express')}</h1>
      <p class="muted">ERP transport & logistique — connexion</p>
      <div class="field"><label>Identifiant</label><input class="ctl" name="login" autocomplete="username" required autofocus></div>
      <div class="field"><label>Mot de passe</label><input class="ctl" type="password" name="password" autocomplete="current-password" required></div>
      <p class="err" style="color:var(--danger);min-height:18px">${esc(msg || '')}</p>
      <button class="btn primary" style="width:100%">Se connecter</button>
      ${br.demo !== false ? `<div class="demo-accounts"><b>Comptes de démonstration</b><br>
        <code>admin / admin1234</code> Administrateur · <code>direction / direction123</code> Direction ·
        <code>exploitation / exploitation123</code> Exploitation · <code>atelier / atelier123</code> Atelier ·
        <code>achats / achats123</code> Achats · <code>compta / compta123</code> Comptabilité ·
        <code>rh / rh123</code> RH & paie · <code>controle / controle123</code> Contrôle de gestion ·
        <code>commercial / commercial123</code> Commercial (CRM & ventes) · <code>logisticien / logisticien123</code> Entrepôt & logistique · <code>declarant / declarant123</code> Douane ·
        <code>conducteur / conducteur123</code> Conducteur (application mobile) · <code>employe / employe123</code> Salarié</div>` : ''}
      <p class="muted" style="margin-top:10px">Conducteurs : <a href="/mobile">application mobile</a></p>
    </form></div>`;
    $('#loginForm').onsubmit = async e => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      try {
        const r = await api('POST', '/api/login', fd, { noAuthRedirect: true });
        if (r.role === 'conducteur') { location.href = '/mobile'; return; }
        boot();
      } catch (err) { $('.err').textContent = err.message; }
    };
    for (const c of $$('.demo-accounts code')) { c.style.cursor = 'pointer'; c.onclick = () => { const [l, p] = c.textContent.split(' / '); $('[name=login]').value = l; $('[name=password]').value = p; }; }
  }

  // ───────── Thème ─────────
  function applyTheme(t) {
    localStorage.setItem('kode_theme', t);
    const dark = t === 'sombre' || (t === 'systeme' && matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme');
  }
  K.applyTheme = applyTheme;

  // ───────── Coquille (ergonomie Axelor : menu latéral arborescent, vues en onglets) ─────────
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } },
  };
  const userKey = k => `kode_${k}_${ME ? ME.user.login : ''}`;
  let VTABS = [];        // vues ouvertes : [{ key, menu, hash, title, icon }]
  let activeKey = 'home';
  let navOpen = {};      // applications dépliées dans le menu latéral
  const MAX_TABS = 12;
  const saveTabs = () => { try { sessionStorage.setItem(userKey('tabs'), JSON.stringify({ tabs: VTABS, active: activeKey })); } catch (e) { /* */ } };

  async function boot() {
    try { ME = await api('GET', '/api/me', undefined, { noAuthRedirect: true }); }
    catch (e) { if (e.status === 403 && e.data && e.data.redirect) return; return renderLogin(); }
    if (ME.user.role === 'conducteur') { location.href = '/mobile'; return; }
    K.ME = ME;
    if (ME.user.prefs && ME.user.prefs.theme) applyTheme(ME.user.prefs.theme);
    document.documentElement.style.setProperty('--primary', ME.branding.color_primary || '#1f5fae');
    document.documentElement.style.setProperty('--secondary', ME.branding.color_secondary || '#f39c12');
    document.title = `${ME.branding.company_name} — ERP`;
    try { const s = JSON.parse(sessionStorage.getItem(userKey('tabs')) || 'null'); if (s) { VTABS = s.tabs || []; activeKey = s.active || 'home'; } } catch (e) { VTABS = []; }
    navOpen = LS.get(userKey('nav'), {});
    renderShell();
    route();
    refreshAlerts();
    if (K._alertTimer) clearInterval(K._alertTimer);
    K._alertTimer = setInterval(refreshAlerts, 60000);
  }

  const initials = u => (u.name || u.login).split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase();
  function renderShell() {
    document.body.classList.toggle('nav-mini', !!LS.get('kode_navmini', false));
    $('#root').innerHTML = `<header id="topbar">
      <button id="burger" class="tb-btn" title="Afficher / réduire le menu">☰</button>
      <a class="brand" href="#/" title="Accueil"><b>${esc(ME.branding.logo_text)}</b><span>${esc(ME.branding.company_name)}</span></a>
      <div id="search"><span class="ico">🔍</span><input placeholder="Rechercher (véhicule, conducteur, client…)" autocomplete="off" title="Recherche globale (Ctrl+K)"><div class="results hidden"></div></div>
      <span class="spacer"></span>
      <button class="tb-btn" id="helpBtn" title="Raccourcis clavier (F1)">?</button>
      <span class="dd-wrap"><button class="tb-btn bell" id="bell" title="Alertes">🔔<span class="badge hidden">0</span></button><div class="dropdown hidden" id="alertsDd" style="width:420px"></div></span>
      <span class="dd-wrap"><button class="tb-btn user" id="account" title="Mon compte"><span class="avatar">${esc(initials(ME.user))}</span><span class="uname">${esc(ME.user.name)}</span><span class="car">▾</span></button>
      <div class="dropdown hidden" id="accountDd">
        <div style="padding:10px 14px"><b>${esc(ME.user.name)}</b><br><span class="muted">${esc(ME.user.roleLabel)} · ${esc(ME.user.login)}</span></div>
        <div class="sep"></div>
        <div style="padding:4px 14px" class="muted">Thème</div>
        <button class="item" data-theme="clair">☀️ Clair</button><button class="item" data-theme="sombre">🌙 Sombre</button><button class="item" data-theme="systeme">🖥️ Système</button>
        <div class="sep"></div>
        <button class="item" id="pwdBtn">🔑 Changer mon mot de passe</button>
        <button class="item" id="keysBtn">⌨️ Raccourcis clavier</button>
        <a href="/mobile" target="_blank">📱 Application mobile</a>
        ${ME.user.role === 'admin' ? '<a href="#/s/api">🔌 API & intégrations</a>' : ''}
        <div class="sep"></div>
        <button class="item" id="logoutBtn">⎋ Se déconnecter</button>
      </div></span>
    </header>
    <div id="layout">
      <aside id="sidebar"><div class="nav-search"><input id="navq" placeholder="Rechercher un menu…" autocomplete="off" title="Rechercher un menu (Alt+M)"></div><nav id="navtree"></nav></aside>
      <div id="navback"></div>
      <section id="workspace"><div id="viewtabs"></div><main id="main"></main></section>
    </div>`;
    const DDS = ['#alertsDd', '#accountDd'];
    const toggle = id => { for (const d of DDS) if (d !== id) $(d).classList.add('hidden'); $(id).classList.toggle('hidden'); };
    $('#account').onclick = e => { e.stopPropagation(); toggle('#accountDd'); };
    $('#bell').onclick = e => { e.stopPropagation(); toggle('#alertsDd'); };
    document.addEventListener('click', e => {
      if (!e.target.closest('.dropdown')) $$('.dropdown').forEach(d => d.classList.add('hidden'));
      if (!e.target.closest('#search')) { const r = $('#search .results'); if (r) r.classList.add('hidden'); }
    });
    $('#burger').onclick = () => {
      if (window.matchMedia('(max-width: 900px)').matches) { document.body.classList.toggle('nav-open'); return; }
      const mini = !document.body.classList.contains('nav-mini');
      document.body.classList.toggle('nav-mini', mini); LS.set('kode_navmini', mini);
    };
    $('#navback').onclick = () => document.body.classList.remove('nav-open');
    $('#navq').addEventListener('input', renderNav);
    $('#navq').addEventListener('keydown', e => {
      if (e.key === 'Enter') { const a = $('#navtree a.nav-item'); if (a) { location.hash = a.getAttribute('href'); $('#navq').value = ''; renderNav(); } }
      if (e.key === 'Escape') { $('#navq').value = ''; renderNav(); $('#navq').blur(); }
    });
    $$('[data-theme]', $('#accountDd')).forEach(b => b.onclick = async () => { applyTheme(b.dataset.theme); try { await api('PUT', '/api/me/prefs', { theme: b.dataset.theme }); ME.user.prefs.theme = b.dataset.theme; } catch (e) { fail(e); } });
    $('#logoutBtn').onclick = async () => { try { await post('/api/logout'); } catch (e) { /* */ } try { sessionStorage.removeItem(userKey('tabs')); } catch (e) { /* */ } ME = null; VTABS = []; activeKey = 'home'; location.hash = '#/'; renderLogin(); };
    $('#pwdBtn').onclick = async () => {
      const p = await paramsDialog('Changer mon mot de passe', [{ name: 'old', label: 'Mot de passe actuel', type: 'password', req: 1 }, { name: 'new', label: 'Nouveau mot de passe', type: 'password', req: 1 }]);
      if (!p) return;
      try { const r = await post('/api/me/password', p); toast(r.message); } catch (e) { fail(e); }
    };
    $('#keysBtn').onclick = showShortcuts;
    $('#helpBtn').onclick = showShortcuts;
    // Recherche globale
    const sIn = $('#search input'), sRes = $('#search .results');
    let st, sel = -1;
    sIn.addEventListener('input', () => {
      clearTimeout(st);
      st = setTimeout(async () => {
        const q = sIn.value.trim();
        if (q.length < 2) { sRes.classList.add('hidden'); return; }
        try {
          const r = await get('/api/search?q=' + encodeURIComponent(q));
          sel = -1;
          sRes.innerHTML = r.length ? r.map(x => `<a href="${x.link}"><span class="muted">${esc(x.label)}</span> · ${esc(x.title)}</a>`).join('') : '<a class="muted">Aucun résultat</a>';
          sRes.classList.remove('hidden');
        } catch (e) { fail(e); }
      }, 250);
    });
    sIn.addEventListener('keydown', e => {
      const links = $$('a[href]', sRes);
      if (e.key === 'ArrowDown') sel = Math.min(links.length - 1, sel + 1);
      else if (e.key === 'ArrowUp') sel = Math.max(0, sel - 1);
      else if (e.key === 'Enter' && links[Math.max(sel, 0)]) { location.hash = links[Math.max(sel, 0)].getAttribute('href'); sRes.classList.add('hidden'); sIn.value = ''; return; }
      else if (e.key === 'Escape') { sRes.classList.add('hidden'); sIn.blur(); return; }
      else return;
      links.forEach((l, i) => l.classList.toggle('sel', i === sel)); e.preventDefault();
    });
    sRes.addEventListener('click', () => { sRes.classList.add('hidden'); sIn.value = ''; });
  }

  function itemHref(it) {
    if (it.screen) return `#/s/${it.screen}${it.params ? '?' + it.params : ''}`;
    const p = {}; if (it.filters) p.filters = it.filters; if (it.self) p.self = 1;
    if (it.params) Object.assign(p, parseQs(it.params));
    const q = qs(p);
    return `#/m/${it.model}${q ? '?' + q : ''}`;
  }
  K.itemHref = itemHref;
  function menuItems() {
    const all = [];
    for (const a of ME.menu) for (const s of a.sections) for (const it of s.items) all.push({ app: a.app, icon: a.icon, it, href: itemHref(it) });
    return all;
  }
  const baseOf = h => { const m = String(h || '').match(/^#\/(m|s)\/([a-z_]+)/); return m ? m[1] + '/' + m[2] : 'home'; };
  function matchItem(hash) {
    const all = menuItems();
    const exact = all.find(x => x.href === hash);
    if (exact) return exact;
    const tab = VTABS.find(t => t.key === activeKey);
    if (tab && tab.menu && baseOf(tab.menu) === baseOf(hash)) { const hit = all.find(x => x.href === tab.menu); if (hit) return hit; }
    const m = hash.match(/^#\/(m|s)\/([a-z_]+)/);
    if (!m) return null;
    const same = x => x.it.model === m[2] || x.it.screen === m[2];
    return all.find(x => same(x) && x.app === currentApp) || all.find(same) || null;
  }

  // Menu latéral : arborescence applications › rubriques › écrans, recherche et favoris
  function renderNav() {
    const tree = $('#navtree'); if (!tree) return;
    const cur = location.hash || '#/';
    const curItem = matchItem(cur);
    const q = ($('#navq').value || '').trim().toLowerCase();
    if (q) {
      const words = q.split(/\s+/);
      const hits = [];
      for (const a of ME.menu) for (const s of a.sections) for (const it of s.items) { const txt = `${a.label} ${s.label} ${it.label}`.toLowerCase(); if (words.every(w => txt.includes(w))) hits.push({ a, s, it }); }
      tree.innerHTML = hits.length ? hits.map(h => `<a class="nav-item hit" href="${itemHref(h.it)}"><span class="nav-path">${h.a.icon} ${esc(h.a.label)} › ${esc(h.s.label)}</span>${esc(h.it.label)}</a>`).join('') : '<p class="nav-empty">Aucun menu trouvé</p>';
      return;
    }
    const favs = LS.get(userKey('favs'), []);
    const isOpen = (key, current) => navOpen[key] === true || (navOpen[key] === undefined && current);
    const group = (key, icon, label, current, inner) => `<div class="nav-group ${isOpen(key, current) ? 'open' : ''} ${current ? 'current' : ''}"><button class="nav-app" data-toggle="${key}" title="${esc(label)}"><span class="ic">${icon}</span><span class="lb">${esc(label)}</span><span class="car">▸</span></button><div class="nav-items">${inner}</div></div>`;
    tree.innerHTML = `<a class="nav-app nav-home ${cur === '#/' ? 'active' : ''}" href="#/" title="Accueil"><span class="ic">🏠</span><span class="lb">Accueil</span></a>`
      + (favs.length ? group('__fav', '⭐', 'Favoris', false, favs.map(f => `<a class="nav-item ${f.hash === cur ? 'active' : ''}" href="${esc(f.hash)}">${esc(f.title)}</a>`).join('')) : '')
      + ME.menu.map(a => group(a.app, a.icon, a.label, !!(curItem && curItem.app === a.app), a.sections.map(s => `<div class="nav-sec">${esc(s.label)}</div>${s.items.map(it => { const h = itemHref(it); return `<a class="nav-item ${curItem && curItem.href === h && curItem.app === a.app ? 'active' : ''}" href="${h}">${esc(it.label)}</a>`; }).join('')}`).join(''))).join('');
    $$('[data-toggle]', tree).forEach(b => b.onclick = () => {
      const g = b.closest('.nav-group');
      if (document.body.classList.contains('nav-mini')) { document.body.classList.remove('nav-mini'); LS.set('kode_navmini', false); g.classList.add('open'); navOpen[b.dataset.toggle] = true; LS.set(userKey('nav'), navOpen); return; }
      const open = !g.classList.contains('open');
      g.classList.toggle('open', open); navOpen[b.dataset.toggle] = open; LS.set(userKey('nav'), navOpen);
    });
    const act = $('.nav-item.active', tree); if (act && act.scrollIntoViewIfNeeded) act.scrollIntoViewIfNeeded(false);
  }

  // Onglets de vues : chaque menu ouvert garde son onglet et sa position (liste, fiche…)
  function assignTab(hash) {
    const base = baseOf(hash);
    const stay = K._stay, force = K._forceTab; K._stay = false; K._forceTab = null;
    if (base === 'home') { activeKey = 'home'; saveTabs(); return; }
    const act = VTABS.find(x => x.key === activeKey);
    const menuHit = menuItems().find(x => x.href === hash);
    let t = force ? VTABS.find(x => x.key === force) : null;
    if (!t && stay && act && baseOf(act.hash) === base) t = act;
    if (!t && menuHit) t = VTABS.find(x => x.menu === menuHit.href);
    if (!t && !menuHit && act && baseOf(act.hash) === base) t = act;
    if (!t && !menuHit) t = VTABS.find(x => baseOf(x.hash) === base);
    if (!t) {
      const mi = menuHit || matchItem(hash);
      t = { key: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), menu: mi ? mi.href : null, title: mi ? mi.it.label : '…', icon: mi ? mi.icon : '' };
      VTABS.push(t);
      while (VTABS.length > MAX_TABS) VTABS.splice(VTABS.findIndex(x => x !== t), 1);
    }
    t.hash = hash; activeKey = t.key;
    saveTabs();
  }
  function setTabTitle(title) { const t = VTABS.find(x => x.key === activeKey); if (t && !t.menu && title && t.title !== title) { t.title = title; saveTabs(); renderViewTabs(); } }
  function activateTab(key) { const t = VTABS.find(x => x.key === key); if (!t) return; K._forceTab = key; K.go(t.hash); }
  function closeTab(key) {
    const i = VTABS.findIndex(x => x.key === key); if (i < 0) return;
    const wasActive = key === activeKey;
    if (wasActive && K._dirty && K._dirty()) { K._closeAfter = key; return activateTab(key); }
    VTABS.splice(i, 1); saveTabs();
    if (!wasActive) return renderViewTabs();
    const next = VTABS[i] || VTABS[i - 1];
    if (next) activateTab(next.key); else K.go('#/');
  }
  function closeAllTabs() { VTABS = []; saveTabs(); K.go('#/'); }
  function renderViewTabs() {
    const bar = $('#viewtabs'); if (!bar) return;
    bar.innerHTML = `<a class="vtab home ${activeKey === 'home' ? 'on' : ''}" href="#/" title="Accueil">🏠<span> Accueil</span></a>` + VTABS.map(t => `<a class="vtab ${t.key === activeKey ? 'on' : ''}" href="${esc(t.hash)}" data-k="${t.key}" title="${esc(t.title)}"><span class="tt">${esc(t.title)}</span><button class="x" data-close="${t.key}" title="Fermer l'onglet (Alt+W)">×</button></a>`).join('')
      + (VTABS.length > 1 ? '<button class="vtab-all" id="closeAll" title="Fermer tous les onglets">Tout fermer</button>' : '');
    $$('.vtab[data-k]', bar).forEach(a => {
      a.onclick = e => { e.preventDefault(); if (e.target.closest('[data-close]')) return closeTab(a.dataset.k); activateTab(a.dataset.k); };
      a.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(a.dataset.k); } };
    });
    if ($('#closeAll')) $('#closeAll').onclick = closeAllTabs;
    const on = $('.vtab.on', bar); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // Favoris (étoile à côté du titre de chaque vue)
  function bindFav(title) {
    const main = $('#main'); const hash = location.hash || '#/';
    if (hash === '#/' || !main) return;
    let btn = $('#favBtn', main);
    if (!btn) { const h1 = $('h1', main); if (!h1) return; h1.insertAdjacentHTML('afterend', '<button class="fav" id="favBtn"></button>'); btn = $('#favBtn', main); }
    const key = hash.replace(/([?&])offset=\d+&?/, '$1').replace(/[?&]$/, '');
    const favs = LS.get(userKey('favs'), []);
    const on = favs.some(f => f.hash === key);
    btn.textContent = on ? '★' : '☆'; btn.classList.toggle('on', on); btn.title = on ? 'Retirer des favoris' : 'Ajouter aux favoris';
    btn.onclick = () => {
      const list = LS.get(userKey('favs'), []);
      const i = list.findIndex(f => f.hash === key);
      if (i >= 0) list.splice(i, 1); else list.push({ hash: key, title: title || ($('h1', main) || {}).textContent || key });
      LS.set(userKey('favs'), list); if (i < 0) { navOpen.__fav = true; LS.set(userKey('nav'), navOpen); }
      toast(i >= 0 ? 'Retiré des favoris' : 'Ajouté aux favoris'); bindFav(title); renderNav();
    };
  }

  // Raccourcis clavier
  const SHORTCUTS = [['Ctrl + K', 'Recherche globale'], ['Alt + M', 'Rechercher un menu'], ['Alt + N', 'Nouvel enregistrement'], ['Ctrl + S', 'Enregistrer la fiche'], ['Alt + R', 'Actualiser la vue'],
    ['Alt + Page préc. / suiv.', 'Enregistrement précédent / suivant'], ['Alt + L', 'Revenir à la liste'], ['Alt + W', 'Fermer l\'onglet courant'], ['Alt + 1 … 9', 'Aller à l\'onglet n°'], ['Échap', 'Fermer les menus ouverts'], ['F1', 'Afficher cette aide']];
  function showShortcuts() { modal('Raccourcis clavier', `<table class="list">${SHORTCUTS.map(([k, l]) => `<tr><td class="nowrap"><kbd>${esc(k)}</kbd></td><td>${esc(l)}</td></tr>`).join('')}</table>`); }
  document.addEventListener('keydown', e => {
    if (!ME || $('.modal-back')) return;
    const k = e.key, v = K.view || {};
    const fire = fn => { if (fn) { e.preventDefault(); fn(); } };
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'k' || k === 'K')) return fire(() => { const i = $('#search input'); if (i) { i.focus(); i.select(); } });
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 's' || k === 'S')) { e.preventDefault(); if (v.save) v.save(); return; }
    if (k === 'F1') return fire(showShortcuts);
    if (k === 'Escape') { $$('.dropdown').forEach(d => d.classList.add('hidden')); document.body.classList.remove('nav-open'); return; }
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const c = e.code || '';
    if (c === 'KeyM') return fire(() => { document.body.classList.remove('nav-mini'); const i = $('#navq'); if (i) { i.focus(); i.select(); } });
    if (c === 'KeyN') return fire(v.create);
    if (c === 'KeyR') return fire(v.refresh);
    if (c === 'KeyL') return fire(v.list);
    if (k === 'PageUp') return fire(v.prev);
    if (k === 'PageDown') return fire(v.next);
    if (c === 'KeyW') return fire(() => { if (activeKey !== 'home') closeTab(activeKey); });
    const n = /^Digit([1-9])$/.exec(c);
    if (n) return fire(() => { const t = VTABS[Number(n[1]) - 1]; if (t) activateTab(t.key); });
  });
  window.addEventListener('beforeunload', e => { if (K._dirty && K._dirty()) { e.preventDefault(); e.returnValue = ''; } });

  async function refreshAlerts() {
    if (!ME) return;
    try {
      const al = await get('/api/alerts');
      const b = $('#bell .badge'); if (!b) return;
      b.textContent = al.length; b.classList.toggle('hidden', !al.length);
      $('#alertsDd').innerHTML = `<div style="padding:8px 14px"><b>Alertes (${al.length})</b></div>` + (al.length ? al.slice(0, 80).map(a => `<a class="alert-item ${a.level}" href="${a.link || '#/'}">${a.level === 'danger' ? '⛔' : '⚠️'} ${esc(a.label)}</a>`).join('') : '<p class="muted" style="padding:0 14px">Aucune alerte</p>');
    } catch (e) { /* silencieux */ }
  }
  K.refreshAlerts = refreshAlerts;

  // ───────── Routeur ─────────
  const leaving = [];
  K.onLeave = fn => leaving.push(fn);
  function clearTimers() { while (leaving.length) { try { leaving.pop()(); } catch (e) { /* */ } } while (timers.length) clearInterval(timers.pop()); if (K._map) { try { K._map.remove(); } catch (e) { /* */ } K._map = null; } }
  K.every = (fn, ms) => { timers.push(setInterval(fn, ms)); };
  let lastHash = null, skipRoute = false, routeSeq = 0;
  const staleGuard = main => { const rid = main.dataset.rid; return () => !main.isConnected || main.dataset.rid !== rid; };
  async function route() {
    if (!ME) return;
    if (skipRoute) { skipRoute = false; return; }
    const hash = location.hash || '#/';
    if (K._dirty && K._dirty() && lastHash && hash !== lastHash) {
      const ok = await confirmBox('Les modifications de cette fiche ne sont pas enregistrées. Les abandonner ?', 'Abandonner les modifications', true);
      if (!ok) { K._stay = false; K._forceTab = null; K._closeAfter = null; skipRoute = true; location.hash = lastHash; renderViewTabs(); return; }
    }
    K._dirty = null; K.view = {};
    if (K._closeAfter) { const c = K._closeAfter; K._closeAfter = null; const i = VTABS.findIndex(x => x.key === c); if (i >= 0 && c === activeKey && baseOf(hash) === baseOf(VTABS[i].hash)) { return closeTab(c); } }
    lastHash = hash;
    clearTimers();
    assignTab(hash);
    const mi = matchItem(hash); if (mi) currentApp = mi.app;
    renderViewTabs(); renderNav();
    document.body.classList.remove('nav-open');
    const [path, query] = hash.slice(1).split('?');
    const q = parseQs(query);
    const parts = path.split('/').filter(Boolean);
    // Nouveau conteneur à chaque navigation : un écran précédent encore en attente d'une réponse écrit dans un nœud détaché
    const prevMain = $('#main'); const main = prevMain.cloneNode(false); prevMain.replaceWith(main);
    const myRid = String(++routeSeq); main.dataset.rid = myRid;
    main.innerHTML = '<p class="muted loading">Chargement…</p>';
    $('#workspace').scrollTop = 0; window.scrollTo(0, 0);
    try {
      if (!parts.length) await K.screens.home(main, q);
      else if (parts[0] === 'm' && parts.length === 2) await renderList(main, parts[1], q);
      else if (parts[0] === 'm' && parts[2] === 'new') await renderForm(main, parts[1], null, q);
      else if (parts[0] === 'm' && parts.length === 3) await renderForm(main, parts[1], Number(parts[2]), q);
      else if (parts[0] === 's' && K.screens[parts[1]]) await K.screens[parts[1]](main, q);
      else main.innerHTML = '<div class="view-header"><div class="vh-title"><h1>Page introuvable</h1></div></div>';
      if (myRid !== String(routeSeq)) return;
      const first = $('#main > .toolbar:first-child, #main > .view-header:first-child');
      if (first) first.classList.add('vh');
      bindFav();
      if (!K.view.refresh) K.view.refresh = () => route();
      if (mi && mi.app !== currentApp) renderNav();
    } catch (e) {
      if (myRid !== String(routeSeq)) return;
      if (e.status !== 403) console.error(e);
      main.innerHTML = `<div class="panel" style="margin:16px"><header>${e.status === 403 ? '⛔ ' : ''}${esc(e.message)}</header><div style="padding:12px"><p class="muted">${e.status === 403 ? 'Votre profil ne donne pas accès à cette page.' : ''}</p><a class="btn" href="#/">Retour à l'accueil</a></div></div>`;
    }
  }
  K.route = route;
  K.go = h => { if (location.hash === h) route(); else location.hash = h; };
  K.stay = h => { K._stay = true; K.go(h); };
  window.addEventListener('hashchange', route);

  // ───────── Vue grille (liste) ─────────
  const PAGE = 80;
  async function renderList(main, model, q) {
    const stale = staleGuard(main);
    const m = await getMeta(model);
    if (stale()) return;
    const cols = m.list.map(c => m.fields.find(f => f.name === c)).filter(Boolean);
    const view = q.view || (localStorage.getItem('kode_view_' + model) || 'list');
    const offset = Number(q.offset) || 0;
    const params = { ...q }; delete params.view; delete params.offset;
    const setQ = patch => { const n = { ...q, ...patch }; for (const k of Object.keys(n)) if (n[k] === '' || n[k] == null) delete n[k]; K.stay(`#/m/${model}${Object.keys(n).length ? '?' + qs(n) : ''}`); };
    const activeFilters = String(q.filters || '').split(',').filter(Boolean);
    const conds = q.cond ? JSON.parse(q.cond) : [];
    const fcols = Object.keys(q).filter(k => k.startsWith('f_'));
    const canCreate = (m.canWrite || m.self) && !m.readonly;
    const canDelete = m.canWrite && !m.readonly;
    const groupable = m.fields.filter(f => ['sel', 'ref', 'bool', 'date'].includes(f.type) || f.name === 'period' || f.name === 'journal');
    const title = q.self ? (model === 'leaves' ? 'Mes congés & absences' : 'Mes notes de frais') : m.plural;
    setTabTitle(title);
    const newHref = `#/m/${model}/new${fcols.length ? '?' + qs(Object.fromEntries(fcols.flatMap(k => [[k, q[k]], ['n_' + k.slice(2), q['n_' + k.slice(2)]]]))) : ''}`;
    const nActive = activeFilters.length + conds.length + (q.group ? 1 : 0);
    main.innerHTML = `<div class="view-header">
      <div class="vh-title"><h1>${esc(title)}</h1></div>
      <div class="vh-bar">
        <div class="vh-left">
          ${canCreate ? `<a class="btn primary" id="newBtn" href="${newHref}" title="Nouveau (Alt+N)">＋ Nouveau</a>` : ''}
          <button class="btn" id="editSel" disabled title="Ouvrir l'enregistrement sélectionné">✎ Ouvrir</button>
          ${canDelete ? '<button class="btn" id="delSel" disabled title="Supprimer les lignes sélectionnées">🗑 Supprimer</button>' : ''}
          <button class="btn icon" id="refresh" title="Actualiser (Alt+R)">⟳</button>
          <span class="dd-wrap"><button class="btn" id="xBtn">Exporter ▾</button><div class="dropdown hidden" id="xDd">
            <a href="#" data-x="xlsx">📊 Excel (.xlsx)</a><a href="#" data-x="csv">📄 CSV</a><a href="#" data-x="pdf">📕 PDF</a><a href="#" id="printBtn">🖨️ Imprimer</a>
            ${m.canWrite && !m.readonly && !m.parent ? `<div class="sep"></div><a href="#/s/import?model=${model}">⬆️ Importer…</a>` : ''}
          </div></span>
          <span class="selinfo muted" id="selInfo"></span>
        </div>
        <div class="vh-right">
          <div class="searchbox dd-wrap"><span class="ico">🔍</span><input id="lq" placeholder="Rechercher…" value="${esc(q.q || '')}"><button class="sb-btn ${nActive ? 'on' : ''}" id="fBtn" title="Filtres et regroupements">Filtres${nActive ? ` (${nActive})` : ''} ▾</button>
            <div class="dropdown hidden adv" id="fDd">
              <div class="adv-col"><div class="adv-h">Filtres</div>
                ${m.filters.map(f => `<label class="adv-item"><input type="checkbox" data-f="${f.key}" ${activeFilters.includes(f.key) ? 'checked' : ''}> ${esc(f.label)}</label>`).join('') || '<p class="muted small" style="margin:4px 0">Aucun filtre prédéfini</p>'}
                <button class="item" id="customF">➕ Filtre personnalisé…</button>
              </div>
              <div class="adv-col"><div class="adv-h">Regrouper par</div>
                <select class="ctl" id="grp"><option value="">— Aucun regroupement —</option>${groupable.map(f => `<option value="${f.name}" ${q.group === f.name ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
                ${nActive ? '<button class="btn sm" id="clearF" style="margin-top:10px">Effacer filtres et regroupement</button>' : ''}
              </div>
            </div>
          </div>
          <span class="pager" id="pager"></span>
          <span class="vswitch">
            <button class="btn icon ${view !== 'kanban' ? 'on' : ''}" data-view="list" title="Vue liste">☰</button>
            ${m.kanban ? `<button class="btn icon ${view === 'kanban' ? 'on' : ''}" data-view="kanban" title="Vue kanban">▦</button>` : ''}
          </span>
        </div>
      </div>
      ${activeFilters.length || conds.length || fcols.length || q.self ? `<div class="filters-bar">${activeFilters.map(k => { const f = m.filters.find(x => x.key === k); return `<span class="chip">${esc(f ? f.label : k)} <button data-rmf="${k}" title="Retirer">×</button></span>`; }).join('')}
        ${conds.map((c, i) => { const f = m.fields.find(x => x.name === c.field); return `<span class="chip">${esc(f ? f.label : c.field)} ${esc(OPLABEL[c.op] || c.op)} ${esc(c.value || '')} <button data-rmc="${i}" title="Retirer">×</button></span>`; }).join('')}
        ${fcols.map(k => { const f = m.fields.find(x => x.name === k.slice(2)); return `<span class="chip">${esc(f ? f.label : k.slice(2))} = ${esc(q['n_' + k.slice(2)] || q[k])} <button data-rmk="${k}" title="Retirer">×</button></span>`; }).join('')}
        ${q.self ? '<span class="chip">Mes données uniquement</span>' : ''}</div>` : ''}
    </div>
    <div class="view-body" id="lbody"><p class="muted">Chargement…</p></div>`;
    // Interactions barre d'outils
    const dd = (b, d) => { $(b).onclick = e => { e.stopPropagation(); const el = $(d); const h = el.classList.contains('hidden'); $$('.dropdown').forEach(x => x.classList.add('hidden')); el.classList.toggle('hidden', !h); }; };
    dd('#fBtn', '#fDd'); dd('#xBtn', '#xDd');
    $('#fDd').addEventListener('click', e => e.stopPropagation());
    let lqT; $('#lq').addEventListener('input', e => { clearTimeout(lqT); lqT = setTimeout(() => setQ({ q: e.target.value, offset: '' }), 450); });
    $('#lq').addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(lqT); setQ({ q: e.target.value, offset: '' }); } });
    $$('[data-f]', main).forEach(b => b.onchange = () => { const s = new Set(activeFilters); s.has(b.dataset.f) ? s.delete(b.dataset.f) : s.add(b.dataset.f); setQ({ filters: [...s].join(','), offset: '' }); });
    $$('[data-rmf]', main).forEach(b => b.onclick = () => setQ({ filters: activeFilters.filter(x => x !== b.dataset.rmf).join(','), offset: '' }));
    $$('[data-rmc]', main).forEach(b => b.onclick = () => { const c = conds.filter((_, i) => i !== Number(b.dataset.rmc)); setQ({ cond: c.length ? JSON.stringify(c) : '' }); });
    $$('[data-rmk]', main).forEach(b => b.onclick = () => setQ({ [b.dataset.rmk]: '', ['n_' + b.dataset.rmk.slice(2)]: '' }));
    $('#grp').onchange = e => setQ({ group: e.target.value, offset: '' });
    if ($('#clearF')) $('#clearF').onclick = () => setQ({ filters: '', cond: '', group: '', offset: '' });
    $$('[data-view]', main).forEach(b => b.onclick = () => { localStorage.setItem('kode_view_' + model, b.dataset.view); setQ({ view: b.dataset.view }); });
    $('#refresh').onclick = () => route();
    $('#customF').onclick = async () => {
      $('#fDd').classList.add('hidden');
      const fields = m.fields.filter(f => !['json', 'sig'].includes(f.type));
      const p = await paramsDialog('Filtre personnalisé', [
        { name: 'field', label: 'Champ', type: 'sel', req: 1, options: fields.map(f => ({ value: f.name, label: f.label })) },
        { name: 'op', label: 'Condition', type: 'sel', req: 1, options: Object.entries(OPLABEL).map(([value, label]) => ({ value, label })) },
        { name: 'value', label: 'Valeur (dates JJ/MM/AAAA, listes : libellé)', type: 'text' }], 'Appliquer');
      if (!p) return;
      const f = fields.find(x => x.name === p.field);
      let v = p.value;
      if (f && f.type === 'sel') { const o = (f.options || []).find(x => x.label.toLowerCase() === String(v).toLowerCase()); if (o) v = o.value; }
      if (f && f.type === 'date') { const mm = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (mm) v = `${mm[3]}-${mm[2]}-${mm[1]}`; }
      if (f && isNum(f)) v = String(v).replace(/\s/g, '').replace(',', '.');
      setQ({ cond: JSON.stringify(conds.concat([{ field: p.field, op: p.op, value: v }])), offset: '' });
    };
    const exportUrl = fmtX => `/api/m/${model}?${qs({ ...params, format: fmtX, cols: cols.map(c => c.name).join(',') })}`;
    $$('[data-x]', main).forEach(a => a.onclick = e => { e.preventDefault(); location.href = exportUrl(a.dataset.x); });
    $('#printBtn').onclick = e => { e.preventDefault(); window.print(); };
    K.view = { refresh: () => route(), create: canCreate ? () => { location.hash = newHref; } : null };

    const body = $('#lbody');
    if (view === 'kanban' && m.kanban) return renderKanban(body, m, params, stale);
    const r = await get(`/api/m/${model}?${qs({ ...params, limit: PAGE, offset })}`);
    if (stale()) return;
    if (r.groups && !q['f_' + q.group]) {
      const gf = m.fields.find(f => f.name === q.group);
      const sumF = m.fields.filter(f => f.type === 'money' && !f.virtual).slice(0, 3).filter(f => r.groups.some(g => g.sums && g.sums[f.name] != null));
      $('#pager').innerHTML = `<span class="muted">${r.groups.length} groupe(s) · ${r.total} enregistrement(s)</span>`;
      body.innerHTML = `<div class="table-wrap"><table class="list"><thead><tr><th>${esc(gf ? gf.label : q.group)}</th><th class="num">Nombre</th>${sumF.map(f => `<th class="num">${esc(f.label)}</th>`).join('')}</tr></thead><tbody>
        ${r.groups.map((g, i) => `<tr class="group clickable" data-g="${i}"><td>▸ ${esc(g.label)}</td><td class="num">${g.count}</td>${sumF.map(f => `<td class="num">${money(g.sums[f.name])}</td>`).join('')}</tr><tr class="gsub hidden" data-gs="${i}"><td colspan="${2 + sumF.length}"></td></tr>`).join('')}
        </tbody><tfoot><tr><td>Total</td><td class="num">${r.total}</td>${sumF.map(f => `<td class="num">${money(r.groups.reduce((s, g) => s + (g.sums[f.name] || 0), 0))}</td>`).join('')}</tr></tfoot></table></div>`;
      $$('[data-g]', body).forEach(tr => tr.onclick = async () => {
        const g = r.groups[tr.dataset.g]; const sub = $(`[data-gs="${tr.dataset.g}"]`, body);
        if (!sub.classList.contains('hidden')) { sub.classList.add('hidden'); tr.cells[0].textContent = '▸ ' + g.label; return; }
        tr.cells[0].textContent = '▾ ' + g.label;
        sub.classList.remove('hidden'); sub.cells[0].innerHTML = '<p class="muted">Chargement…</p>';
        const p2 = { ...params }; delete p2.group; p2['f_' + q.group] = g.key == null ? 'null' : g.key;
        const rr = await get(`/api/m/${model}?${qs({ ...p2, limit: 200 })}`);
        sub.cells[0].innerHTML = tableHtml(model, cols, rr.rows) + (rr.total > 200 ? `<p class="muted">200 premières lignes sur ${rr.total}</p>` : '');
        bindRows(sub, model);
      });
      return;
    }
    try { sessionStorage.setItem('kode_ids_' + model, JSON.stringify({ ids: r.rows.map(x => x.id), total: r.total, offset, list: location.hash })); } catch (e) { /* */ }
    $('#pager').innerHTML = `<span class="muted">${r.total ? `${offset + 1} – ${Math.min(offset + PAGE, r.total)} sur ${r.total}` : '0 enregistrement'}</span>
      <button class="btn icon" id="prev" ${offset <= 0 ? 'disabled' : ''} title="Page précédente">‹</button><button class="btn icon" id="next" ${offset + PAGE >= r.total ? 'disabled' : ''} title="Page suivante">›</button>`;
    body.innerHTML = r.rows.length ? tableHtml(model, cols, r.rows, q.sort, { select: true }) : `<div class="empty-view"><p>Aucun enregistrement.</p>${canCreate ? `<a class="btn primary" href="${newHref}">＋ Créer un enregistrement</a>` : ''}</div>`;
    bindRows(body, model);
    $('#prev').onclick = () => setQ({ offset: Math.max(0, offset - PAGE) || '' });
    $('#next').onclick = () => setQ({ offset: offset + PAGE });
    $$('th[data-sort]', body).forEach(th => th.onclick = () => { const cur = q.sort || ''; const s = th.dataset.sort; setQ({ sort: cur === s + ':asc' ? s + ':desc' : s + ':asc' }); });
    // Sélection de lignes
    const selected = () => $$('[data-sel]:checked', body).map(c => Number(c.dataset.sel));
    const upd = () => {
      const s = selected();
      $('#editSel').disabled = s.length !== 1;
      if ($('#delSel')) $('#delSel').disabled = !s.length;
      $('#selInfo').textContent = s.length ? `${s.length} sélectionné(s)` : '';
      $$('tr[data-href]', body).forEach(tr => { const c = $('[data-sel]', tr); tr.classList.toggle('selected', !!(c && c.checked)); });
    };
    $$('[data-sel]', body).forEach(c => c.onchange = upd);
    if ($('#selAll', body)) $('#selAll', body).onchange = e => { $$('[data-sel]', body).forEach(c => { c.checked = e.target.checked; }); upd(); };
    $('#editSel').onclick = () => { const s = selected(); if (s.length === 1) K.stay(`#/m/${model}/${s[0]}`); };
    if ($('#delSel')) $('#delSel').onclick = async () => {
      const s = selected(); if (!s.length) return;
      if (!await confirmBox(`Supprimer définitivement ${s.length} enregistrement(s) ?`, 'Supprimer', true)) return;
      let ok = 0; const errs = [];
      for (const id of s) { try { await api('DELETE', `/api/m/${model}/${id}`); ok++; } catch (e) { errs.push(e.message); } }
      if (ok) toast(`${ok} enregistrement(s) supprimé(s)`);
      if (errs.length) toast([...new Set(errs)].join(' · '), true);
      route();
    };
  }
  const OPLABEL = { eq: 'est égal à', ne: 'est différent de', gt: 'est supérieur à', gte: 'est supérieur ou égal à', lt: 'est inférieur à', lte: 'est inférieur ou égal à', like: 'contient', null: 'n\'est pas renseigné', notnull: 'est renseigné' };
  function tableHtml(model, cols, rows, sort, opts = {}) {
    const [sf, sd] = String(sort || '').split(':');
    const sel = opts.select;
    return `<div class="table-wrap"><table class="list"><thead><tr>${sel ? '<th class="sel"><input type="checkbox" id="selAll" title="Tout sélectionner"></th>' : ''}${cols.map(c => `<th class="${isNum(c) ? 'num' : ''}" data-sort="${c.name}" style="cursor:pointer">${esc(c.label)}${sf === c.name ? (sd === 'desc' ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr class="clickable" data-href="#/m/${model}/${r.id}">${sel ? `<td class="sel"><input type="checkbox" data-sel="${r.id}"></td>` : ''}${cols.map(c => `<td class="${isNum(c) ? 'num' : ''}">${fmt(c, r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  K.tableHtml = tableHtml;
  function bindRows(root, model) { $$('tr[data-href]', root).forEach(tr => tr.onclick = e => { if (e.target.closest('a,button,input,select,td.sel')) return; K.stay(tr.dataset.href); }); }
  K.bindRows = bindRows;

  async function renderKanban(body, m, params, stale) {
    const sf = m.fields.find(f => f.name === m.kanban);
    const r = await get(`/api/m/${m.name}?${qs({ ...params, limit: 1000 })}`);
    if (stale && stale()) return;
    $('#pager').innerHTML = `<span class="muted">${r.total} enregistrement(s)</span>`;
    const cardFields = m.list.map(c => m.fields.find(f => f.name === c)).filter(f => f && f.name !== m.kanban && f.name !== m.title).slice(0, 3);
    const titleF = m.fields.find(f => f.name === m.title) || { name: m.title, type: 'text' };
    body.innerHTML = `<div class="kanban">${(sf.options || []).map(o => { const rows = r.rows.filter(x => String(x[m.kanban]) === String(o.value)); return `<div class="kcol" data-v="${esc(o.value)}"><h4><span>${pill(o.value, o.label)}</span> <span class="muted">${rows.length}</span></h4>${rows.slice(0, 200).map(x => `<div class="kcard" draggable="${m.canWrite && !sf.ro && !m.lockStatus ? 'true' : 'false'}" data-id="${x.id}"><b>${fmt(titleF, x) || x.id}</b>${cardFields.map(f => `<div class="muted" style="font-size:12px">${fmt(f, x)}</div>`).join('')}</div>`).join('')}</div>`; }).join('')}</div>
      ${r.total > r.rows.length ? `<p class="muted">${r.rows.length} cartes affichées sur ${r.total}</p>` : ''}`;
    $$('.kcard', body).forEach(c => { c.onclick = () => K.stay(`#/m/${m.name}/${c.dataset.id}`); c.ondragstart = e => e.dataTransfer.setData('text/plain', c.dataset.id); });
    $$('.kcol', body).forEach(col => {
      col.ondragover = e => { e.preventDefault(); col.classList.add('drop'); };
      col.ondragleave = () => col.classList.remove('drop');
      col.ondrop = async e => { e.preventDefault(); col.classList.remove('drop'); const id = e.dataTransfer.getData('text/plain'); try { await api('PUT', `/api/m/${m.name}/${id}`, { [m.kanban]: col.dataset.v }); toast('Statut mis à jour'); route(); } catch (err) { fail(err); } };
    });
  }

  // ───────── Fiche (formulaire directement modifiable, panneaux, barre de statut) ─────────
  async function renderForm(main, model, id, q = {}) {
    const stale = staleGuard(main);
    const m = await getMeta(model);
    let rec;
    if (id) rec = await get(`/api/m/${model}/${id}`);
    else {
      rec = { _canWrite: true, _actions: [] };
      for (const f of m.fields) if (f.def !== undefined) rec[f.name] = f.def;
      if (q.copy) { const src = await get(`/api/m/${model}/${q.copy}`); for (const f of m.fields) if (!f.ro && f.type !== 'enc') { rec[f.name] = src[f.name]; rec[f.name + '__name'] = src[f.name + '__name']; } }
      const own = m.fields.find(f => f.type === 'ref' && f.ref === 'employees' && f.name === 'employee_id');
      if (own && ME.user.employee_id && m.self && (q.self || ME.rights.apps[m.app] !== 'w')) { rec.employee_id = ME.user.employee_id; rec.employee_id__name = ME.user.name; }
      for (const [k, v] of Object.entries(q)) if (k.startsWith('f_')) { rec[k.slice(2)] = v; if (q['n_' + k.slice(2)]) rec[k.slice(2) + '__name'] = q['n_' + k.slice(2)]; }
      for (const f of m.fields) if (f.type === 'ref' && rec[f.name] && !rec[f.name + '__name']) { try { const l = await get(`/api/lookup/${f.ref}?id=${rec[f.name]}`); if (l[0]) rec[f.name + '__name'] = l[0].name; } catch (e) { /* */ } }
    }
    if (stale()) return;
    setTabTitle(m.plural);
    let dirty = !id && !!q.copy;
    K._dirty = () => dirty;
    let nav = null; try { nav = JSON.parse(sessionStorage.getItem('kode_ids_' + model) || 'null'); } catch (e) { /* */ }
    const pos = nav && id ? nav.ids.indexOf(id) : -1;
    const listHref = nav && nav.list && baseOf(nav.list) === 'm/' + model ? nav.list : `#/m/${model}`;
    const canCreate = (m.canWrite || m.self) && !m.readonly;
    const reload = async () => { rec = await get(`/api/m/${model}/${id}`); dirty = false; draw(); };

    const draw = () => {
      const editable = !m.readonly && !!rec._canWrite;
      const statusF = m.status && m.fields.find(f => f.name === m.status);
      const visible = m.fields.filter(f => !(!id && f.ro && (rec[f.name] == null || rec[f.name] === '')) && !(f.virtual && !id));
      const acts = rec._actions || [];
      const isSide = f => id && (f.virtual || (f.ro && isNum(f)));
      const isNote = f => ['longtext', 'json', 'sig'].includes(f.type);
      const side = visible.filter(isSide);
      const custom = visible.filter(f => f.custom && !isSide(f));
      const notes = visible.filter(f => isNote(f) && !f.custom && !isSide(f));
      const rest = visible.filter(f => !isSide(f) && !isNote(f) && !f.custom);
      const nums = rest.filter(isNum);
      let general = rest, amounts = [];
      if (nums.length >= 4 && rest.length - nums.length >= 3) { general = rest.filter(f => !isNum(f)); amounts = nums; }
      const panel = (title, fields, cls = '') => fields.length ? `<section class="panel ${cls}"><header>${esc(title)}</header><div class="form-grid">${fields.map(fieldHtml).join('')}</div></section>` : '';
      const steps = statusF ? (statusF.options || []).filter(o => !['annulee', 'refusee', 'echec'].includes(o.value) || o.value === rec[m.status]) : [];
      const curStep = steps.findIndex(o => String(o.value) === String(rec[m.status]));
      main.innerHTML = `<div class="view-header">
        <div class="vh-title"><div class="crumb"><a href="${esc(listHref)}">${esc(m.plural)}</a> ›</div><h1>${esc(id ? rec._title || ('#' + id) : 'Nouveau')}</h1><span class="dirty-flag ${dirty ? '' : 'hidden'}" id="dirtyFlag">● modifié</span></div>
        <div class="vh-bar">
          <div class="vh-left">
            ${canCreate && id ? `<a class="btn" href="#/m/${model}/new" title="Nouveau (Alt+N)">＋ Nouveau</a>` : ''}
            ${editable ? `<button class="btn primary" id="save" title="Enregistrer (Ctrl+S)" ${id && !dirty ? 'disabled' : ''}>💾 Enregistrer</button>` : ''}
            ${editable && id ? `<button class="btn" id="cancel" title="Annuler les modifications" ${dirty ? '' : 'disabled'}>↶ Annuler</button>` : ''}
            ${!id ? '<button class="btn" id="cancel">Annuler</button>' : ''}
            ${id && m.canWrite && !m.readonly ? '<button class="btn icon" id="delBtn" title="Supprimer">🗑</button>' : ''}
            ${id && m.canWrite && !m.readonly ? `<a class="btn icon" href="#/m/${model}/new?copy=${id}" title="Dupliquer">⧉</a>` : ''}
            ${id ? '<button class="btn icon" id="refresh" title="Actualiser (Alt+R)">⟳</button>' : ''}
            ${id ? `<span class="dd-wrap"><button class="btn" id="moreBtn">⚙ Outils ▾</button><div class="dropdown hidden" id="moreDd2">
              <a href="/api/m/${model}/${id}/pdf" target="_blank">🖨️ Imprimer / PDF</a>
              ${m.canWrite && !m.readonly ? `<a href="#/m/${model}/new?copy=${id}">📄 Dupliquer</a><div class="sep"></div><button class="item" id="delBtn2" style="color:var(--danger)">🗑️ Supprimer</button>` : ''}</div></span>
              <button class="btn" id="attBtn" title="Fil d'activité : notes et pièces jointes">📎 <span id="attN">0</span></button>` : ''}
          </div>
          <div class="vh-right">
            ${pos >= 0 ? `<span class="pager"><span class="muted">${nav.offset + pos + 1} / ${nav.total}</span><button class="btn icon" id="recPrev" ${pos <= 0 ? 'disabled' : ''} title="Précédent (Alt+Page préc.)">‹</button><button class="btn icon" id="recNext" ${pos >= nav.ids.length - 1 ? 'disabled' : ''} title="Suivant (Alt+Page suiv.)">›</button></span>` : ''}
            <a class="btn" href="${esc(listHref)}" id="backList" title="Revenir à la liste (Alt+L)">☰ Liste</a>
          </div>
        </div>
      </div>
      <div class="view-body">
      ${(id && acts.length) || steps.length ? `<div class="action-bar"><div class="acts">${id ? acts.map(a => `<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}" data-act="${a.name}">${esc(a.label)}</button>`).join('') : ''}</div>
        ${steps.length ? `<div class="statusbar">${steps.map((o, i) => `<span class="${i === curStep ? 'on' : i < curStep ? 'done' : ''}">${esc(o.label)}</span>`).join('')}</div>` : ''}</div>` : ''}
      ${rec.warnings ? `<div class="notice warn">⚠️ ${esc(rec.warnings).replace(/\n|; /g, '<br>')}</div>` : ''}
      ${rec.three_way_detail ? `<div class="notice ${rec.three_way === 'ecart' ? 'danger' : 'ok'}"><b>Contrôle à 3 voies</b><br>${esc(rec.three_way_detail).replace(/\n/g, '<br>')}</div>` : ''}
      <form id="recForm" onsubmit="return false" class="form-layout ${side.length ? 'with-side' : ''}">
        <div class="form-main">${panel('Informations générales', general)}${panel('Montants et quantités', amounts)}${panel('Notes et compléments', notes)}${panel('Champs personnalisés', custom)}</div>
        ${side.length ? `<aside class="form-side">${panel('Synthèse', side, 'side')}</aside>` : ''}
      </form>
      <div id="tabsZone"></div>
      ${id ? '<div class="feed panel" id="feed"></div>' : ''}
      </div>`;
      function fieldHtml(f) {
        const wide = ['longtext', 'json', 'sig'].includes(f.type) ? 'wide' : '';
        let inner;
        const locked = (f.name === m.status && m.lockStatus) || (f.name === 'employee_id' && m.self && ME.rights.apps[m.app] !== 'w');
        const canEdit = editable && !f.ro && !f.virtual && !locked && !['json', 'sig'].includes(f.type) && !(f.type === 'enc' && rec[f.name] && String(rec[f.name]).includes('•'));
        if (canEdit) inner = inputFor({ ...f, refName: rec[f.name + '__name'] }, rec[f.name] == null ? '' : rec[f.name]);
        else {
          let v = fmt(f, rec);
          if (f.type === 'ref' && rec[f.name]) v = `<a href="#/m/${f.ref}/${rec[f.name]}">${v}</a>`;
          inner = `<div class="val ${editable ? 'ro' : ''}">${v || '<span class="muted">—</span>'}</div>`;
        }
        return `<div class="field ${wide} ${isSide(f) && isNum(f) ? 'numv' : ''}"><label>${esc(f.label)}${f.req && canEdit ? ' <span class="req">*</span>' : ''}${f.custom ? ' <span class="muted">(perso.)</span>' : ''}</label>${inner}</div>`;
      }
      bindLookups(main);
      const fm = $('#recForm');
      for (const f of m.fields.filter(x => x.upper)) { const el = $(`[name="${f.name}"]`, fm); if (el) el.addEventListener('input', () => { const p = el.selectionStart; el.value = el.value.toUpperCase(); el.setSelectionRange(p, p); }); }
      const markDirty = () => { if (dirty || !fm.isConnected) return; /* un champ retiré du DOM peut encore émettre « change » */ dirty = true; $('#dirtyFlag').classList.remove('hidden'); if ($('#save')) $('#save').disabled = false; if ($('#cancel')) $('#cancel').disabled = false; };
      fm.addEventListener('input', e => { if (!e.target.classList.contains('lk-text')) markDirty(); });
      fm.addEventListener('change', markDirty);
      const save = async () => {
        if (!$('#save') || $('#save').disabled) return false;
        if (document.activeElement && fm.contains(document.activeElement)) document.activeElement.blur(); // valide la saisie en cours (Ctrl+S)
        const data = await readInputs(fm);
        if (!id && m.self && rec.employee_id && data.employee_id === undefined) data.employee_id = rec.employee_id;
        for (const f of m.fields) if (f.type === 'enc' && data[f.name] !== undefined && String(rec[f.name] || '').includes('•') && data[f.name] === rec[f.name]) delete data[f.name];
        const missing = m.fields.filter(f => f.req && !f.ro && data[f.name] !== undefined && String(data[f.name]).trim() === '');
        if (missing.length) { toast('Champs obligatoires : ' + missing.map(f => f.label).join(', '), true); for (const f of missing) { const el = $(`[name="${f.name}"]`, fm); const fe = el && el.closest('.field'); if (fe) fe.classList.add('invalid'); } return false; }
        try {
          if (id) { rec = await api('PUT', `/api/m/${model}/${id}`, data); dirty = false; toast('Enregistré'); draw(); }
          else { const r = await post(`/api/m/${model}`, data); dirty = false; toast('Enregistré'); K.stay(`#/m/${model}/${r.id}`); }
          return true;
        } catch (e) { fail(e); return false; }
      };
      if ($('#save')) $('#save').onclick = save;
      if ($('#cancel')) $('#cancel').onclick = async () => { if (!id) { dirty = false; return K.stay(listHref); } await reload(); };
      if ($('#refresh')) $('#refresh').onclick = () => (dirty ? route() : reload());
      if ($('#moreBtn')) $('#moreBtn').onclick = e => { e.stopPropagation(); $('#moreDd2').classList.toggle('hidden'); };
      const del = async () => { if (!await confirmBox('Supprimer définitivement cet enregistrement ?', 'Supprimer', true)) return; try { await api('DELETE', `/api/m/${model}/${id}`); dirty = false; toast('Supprimé'); K.stay(listHref); } catch (e) { fail(e); } };
      if ($('#delBtn')) $('#delBtn').onclick = del;
      if ($('#delBtn2')) $('#delBtn2').onclick = del;
      if ($('#attBtn')) $('#attBtn').onclick = () => { const f = $('#feed'); if (f) { f.scrollIntoView({ behavior: 'smooth' }); const n = $('#note', f); if (n) n.focus({ preventScroll: true }); } };
      const goRec = d => { const nid = nav && nav.ids[pos + d]; if (nid) K.stay(`#/m/${model}/${nid}`); };
      if ($('#recPrev')) $('#recPrev').onclick = () => goRec(-1);
      if ($('#recNext')) $('#recNext').onclick = () => goRec(1);
      $$('[data-act]', main).forEach(b => b.onclick = async () => {
        if (dirty && !await save()) return;
        runAction(model, id, acts.find(a => a.name === b.dataset.act), reload, rec);
      });
      K.view = {
        save, refresh: () => $('#refresh') && $('#refresh').click(), list: () => K.stay(listHref),
        create: canCreate ? () => { location.hash = `#/m/${model}/new`; } : null,
        prev: pos > 0 ? () => goRec(-1) : null, next: pos >= 0 && pos < nav.ids.length - 1 ? () => goRec(1) : null,
      };
      if (id) { renderTabs($('#tabsZone'), m, rec, reload); renderFeed($('#feed'), model, id); }
      else { const first = $('input.ctl:not([type=hidden]), select.ctl, textarea.ctl', fm); if (first) first.focus(); }
    };
    draw();
  }
  K.renderForm = renderForm;

  function resolveDefault(d, rec) {
    if (d === 'today') return today();
    if (d === 'remaining') return rec && rec.remaining != null ? rec.remaining : '';
    if (d === 'prevPeriod') { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() - 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; }
    if (d === 'period') return today().slice(0, 7);
    return d;
  }
  async function runAction(model, id, a, after, rec) {
    let params = {};
    if (a.params && a.params.length) { params = await paramsDialog(a.label, a.params.map(p => ({ ...p, def: p.def !== undefined ? p.def : resolveDefault(p.default, rec) })), a.label); if (!params) return; }
    else if (a.confirm && !await confirmBox(typeof a.confirm === 'string' ? a.confirm : `Confirmer « ${a.label} » ?`, a.label, a.danger)) return;
    try {
      const r = await post(`/api/m/${model}/${id}/action/${a.name}`, params);
      toast(r.message || 'Effectué');
      if (r.data && r.data.token) await modal('Jeton d\'API', `<p>Copiez ce jeton, il ne sera plus affiché :</p><pre class="pre">${esc(r.data.token)}</pre>`);
      if (r.open) { location.hash = r.open; return; }
      await after();
      refreshAlerts();
    } catch (e) { fail(e); }
  }
  K.runAction = runAction;

  // Onglets : lignes enfants + onglets spécifiques
  function renderTabs(zone, m, rec, reload) {
    const tabs = m.children.map((c, i) => ({ key: 'c' + i, label: c.label, child: c })).concat((m.tabs || []).filter(t => K.tabs[t]).map(t => ({ key: t, label: K.tabs[t].label, tab: t })));
    if (!tabs.length) return;
    const saved = sessionStorage.getItem('kode_tab_' + m.name);
    let cur = tabs.find(t => t.key === saved) ? saved : tabs[0].key;
    const draw = () => {
      zone.innerHTML = `<div class="tabs">${tabs.map(t => `<button class="${t.key === cur ? 'on' : ''}" data-t="${t.key}">${esc(t.label)}</button>`).join('')}</div><div id="tabBody" class="card"><p class="muted">Chargement…</p></div>`;
      $$('[data-t]', zone).forEach(b => b.onclick = () => { cur = b.dataset.t; sessionStorage.setItem('kode_tab_' + m.name, cur); draw(); });
      const t = tabs.find(x => x.key === cur);
      const body = $('#tabBody', zone);
      (t.child ? renderChild(body, m, rec, t.child, reload) : K.tabs[t.tab].render(body, rec, m)).catch(e => { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; });
    };
    draw();
  }

  async function renderChild(body, pm, rec, ch, reload) {
    const cm = await getMeta(ch.model);
    const extra = ch.set ? Object.fromEntries(Object.entries(ch.set).map(([k, v]) => ['f_' + k, v])) : {};
    const r = await get(`/api/m/${ch.model}?${qs({ parent_fk: ch.fk, parent_id: rec.id, limit: 500, ...extra, ...(ch.sort ? { sort: ch.sort + ':asc' } : {}) })}`);
    const cols = cm.list.map(c => cm.fields.find(f => f.name === c)).filter(f => f && f.name !== ch.fk);
    const editable = ch.inline && ch.canWrite && rec._canWrite;
    const newHref = `#/m/${ch.model}/new?${qs({ ['f_' + ch.fk]: rec.id, ['n_' + ch.fk]: rec._title, ...extra })}`;
    if (!ch.inline) {
      body.innerHTML = (ch.canWrite && !cm.readonly ? `<div class="toolbar"><a class="btn sm primary" href="${newHref}">+ Ajouter</a><span class="muted">${r.total} enregistrement(s)</span></div>` : `<p class="muted">${r.total} enregistrement(s)</p>`) + (r.rows.length ? tableHtml(ch.model, cols, r.rows) : '');
      bindRows(body, ch.model);
      return;
    }
    const sums = cols.filter(c => c.type === 'money');
    body.innerHTML = `${editable ? '<div class="toolbar"><button class="btn sm primary" id="addLine">+ Ajouter une ligne</button><span class="muted">Les cellules sont modifiables directement ; la modification est enregistrée à la sortie du champ.</span></div>' : ''}
      <div class="table-wrap"><table class="list"><thead><tr>${cols.map(c => `<th class="${isNum(c) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}${editable ? '<th></th>' : ''}</tr></thead><tbody>
      ${r.rows.map(row => `<tr data-id="${row.id}">${cols.map(c => `<td class="${isNum(c) ? 'num' : ''}">${editable && !c.ro && !c.virtual && c.type !== 'sig' && c.type !== 'json' ? cellInput(c, row) : (c.type === 'sig' && row[c.name] ? '✍️ signée' : fmt(c, row))}</td>`).join('')}${editable ? `<td><button class="btn sm" data-open="${row.id}" title="Ouvrir">↗</button> <button class="btn sm danger" data-del="${row.id}" title="Supprimer">×</button></td>` : ''}</tr>`).join('')}
      </tbody>${sums.length ? `<tfoot><tr>${cols.map(c => `<td class="num">${c.type === 'money' ? money(r.rows.reduce((s, x) => s + (Number(x[c.name]) || 0), 0)) : ''}</td>`).join('')}${editable ? '<td></td>' : ''}</tr></tfoot>` : ''}</table></div>
      ${!r.rows.length ? '<p class="muted">Aucune ligne.</p>' : ''}`;
    if (!editable) { $$('tbody tr', body).forEach(tr => { tr.classList.add('clickable'); tr.onclick = () => openChild(ch.model, Number(tr.dataset.id), reload); }); return; }
    bindLookups(body);
    $$('[data-cell]', body).forEach(el => el.addEventListener('change', async () => {
      const tr = el.closest('tr');
      const v = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value;
      try { await api('PUT', `/api/m/${ch.model}/${tr.dataset.id}`, { [el.dataset.cell]: v }); toast('Ligne mise à jour'); await reload(); } catch (e) { fail(e); }
    }));
    $$('[data-open]', body).forEach(b => b.onclick = () => openChild(ch.model, Number(b.dataset.open), reload));
    $$('[data-del]', body).forEach(b => b.onclick = async () => { if (!await confirmBox('Supprimer cette ligne ?', 'Supprimer', true)) return; try { await api('DELETE', `/api/m/${ch.model}/${b.dataset.del}`); await reload(); } catch (e) { fail(e); } });
    $('#addLine').onclick = async () => {
      const fields = cm.fields.filter(f => !f.ro && !f.virtual && f.name !== ch.fk && !['json', 'sig'].includes(f.type));
      const p = await paramsDialog('Nouvelle ligne — ' + cm.label, fields.map(f => ({ ...f })), 'Ajouter');
      if (!p) return;
      try { await post(`/api/m/${ch.model}`, { ...p, [ch.fk]: rec.id, ...(ch.set || {}) }); toast('Ligne ajoutée'); await reload(); } catch (e) { fail(e); }
    };
  }
  function cellInput(c, row) {
    const v = row[c.name] == null ? '' : row[c.name];
    if (c.type === 'ref') return `<div class="lookup" data-model="${esc(c.ref)}" style="min-width:160px"><input class="ctl lk-text" autocomplete="off" value="${esc(row[c.name + '__name'] || '')}"><input type="hidden" data-cell="${c.name}" value="${esc(v)}"><div class="opts hidden"></div></div>`;
    if (c.type === 'sel') return `<select class="ctl" data-cell="${c.name}"><option value=""></option>${(c.options || []).map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    if (c.type === 'bool') return `<input type="checkbox" data-cell="${c.name}" ${v ? 'checked' : ''}>`;
    if (c.type === 'date') return `<input class="ctl" type="date" data-cell="${c.name}" value="${esc(v)}">`;
    return `<input class="ctl" data-cell="${c.name}" value="${esc(v)}" style="${isNum(c) ? 'text-align:right;width:100px' : ''}">`;
  }
  async function openChild(model, id, reload) {
    const m = await getMeta(model);
    const rec = await get(`/api/m/${model}/${id}`);
    const html = `<div class="form-grid">${m.fields.filter(f => rec[f.name] != null && rec[f.name] !== '').map(f => `<div class="field ${f.type === 'sig' || f.type === 'longtext' ? 'wide' : ''}"><label>${esc(f.label)}</label><div class="val">${fmt(f, rec)}</div></div>`).join('')}</div>`;
    const btns = [{ label: 'Fermer', value: null }].concat((rec._actions || []).map(a => ({ label: a.label, value: a.name, primary: a.primary })));
    const r = await modal(`${m.label} — ${rec._title || id}`, html, { wide: true, buttons: btns });
    if (r) await runAction(model, id, rec._actions.find(a => a.name === r), reload, rec);
  }

  // Fil d'activité : historique, notes, pièces jointes
  async function renderFeed(el, model, id) {
    const items = await get(`/api/m/${model}/${id}/activity`);
    el.innerHTML = `<header>Fil d'activité</header><div class="feed-body">
      <div class="toolbar"><input class="ctl" id="note" placeholder="Ajouter une note…" style="flex:1"><button class="btn" id="noteBtn">Publier</button>
      <label class="btn">📎 Joindre<input type="file" id="attIn" class="hidden"></label></div>
      ${items.map(a => `<div class="entry"><div class="meta">${date(a.ts)} · ${esc(a.user_login || 'KODE')} ${a.kind === 'note' ? '· 📝 note' : a.kind === 'action' ? '· ⚙️ action' : ''}</div>${esc(a.body)}${a.attachment_id ? ` — <a href="/api/attachments/${a.attachment_id}" target="_blank">${esc(a.att_name)}</a> ${/^image\//.test(a.att_mime || '') ? `<br><img src="/api/attachments/${a.attachment_id}" style="max-width:220px;max-height:160px;margin-top:4px;border-radius:4px">` : ''}` : ''}</div>`).join('') || '<p class="muted">Aucune activité.</p>'}</div>`;
    const an = document.getElementById('attN'); if (an) an.textContent = items.filter(a => a.attachment_id).length;
    const reload = () => renderFeed(el, model, id);
    $('#noteBtn', el).onclick = async () => { const v = $('#note', el).value.trim(); if (!v) return; try { await post(`/api/m/${model}/${id}/activity`, { body: v }); reload(); } catch (e) { fail(e); } };
    $('#note', el).onkeydown = e => { if (e.key === 'Enter') $('#noteBtn', el).click(); };
    $('#attIn', el).onchange = async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 10 * 1024 * 1024) return toast('Fichier trop volumineux (10 Mo max)', true); try { await post(`/api/m/${model}/${id}/activity`, { attachment: await fileToData(f) }); toast('Pièce jointe ajoutée'); reload(); } catch (err) { fail(err); } };
  }

  // ───────── Graphiques simples ─────────
  K.hbars = (rows, { fmtV = num, max } = {}) => { const mx = max || Math.max(1, ...rows.map(r => Math.abs(r.value))); return `<div class="hbars">${rows.map(r => `<div class="row"><span title="${esc(r.label)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span><div class="bar ${r.warn ? 'warn' : ''}"><i style="width:${Math.min(100, Math.abs(r.value) / mx * 100)}%;${r.color ? 'background:' + r.color : ''}"></i></div><span class="num" style="text-align:right">${fmtV(r.value)}</span></div>`).join('')}</div>`; };
  K.vchart = (rows, { a = 'a', b, labelA = '', labelB = '' } = {}) => { const mx = Math.max(1, ...rows.map(r => Math.max(Math.abs(r[a] || 0), b ? Math.abs(r[b] || 0) : 0))); return `<div class="vchart">${rows.map(r => `<div class="col" title="${esc(r.label)} — ${labelA} ${kmoney(r[a])}${b ? ` / ${labelB} ${kmoney(r[b])}` : ''}"><div style="display:flex;gap:1px;align-items:flex-end;width:100%;height:130px"><i style="height:${Math.abs(r[a] || 0) / mx * 100}%"></i>${b ? `<i class="b" style="height:${Math.abs(r[b] || 0) / mx * 100}%"></i>` : ''}</div>${esc(r.label)}</div>`).join('')}</div>${b ? `<p class="muted" style="font-size:12px"><span style="color:var(--primary)">■</span> ${esc(labelA)} <span style="color:var(--secondary)">■</span> ${esc(labelB)}</p>` : ''}`; };
  K.kpi = (label, value, sub, link) => `<div class="kpi" ${link ? `style="cursor:pointer" onclick="location.hash='${link}'"` : ''}><div class="l">${esc(label)}</div><div class="v">${value}</div>${sub ? `<div class="muted" style="font-size:12px">${sub}</div>` : ''}</div>`;
  K.simpleTable = (headers, rows, { numCols = [], foot } = {}) => `<div class="table-wrap"><table class="list"><thead><tr>${headers.map((h, i) => `<th class="${numCols.includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr ${r._href ? `class="clickable" data-href="${r._href}"` : ''}>${(r.cells || r).map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${c == null ? '' : c}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => `<td class="${numCols.includes(i) ? 'num' : ''}">${c == null ? '' : c}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`;
  K.exportBar = (screen, q = {}) => `<span class="btn-group" style="position:relative"><button class="btn" onclick="event.stopPropagation();this.nextElementSibling.classList.toggle('hidden')">Exporter ▾</button><div class="dropdown hidden" style="left:auto;right:0">${['xlsx', 'csv', 'pdf'].map(f => `<a href="/api/s/${screen}?${qs({ ...q, format: f })}">${{ xlsx: '📊 Excel', csv: '📄 CSV', pdf: '📕 PDF' }[f]}</a>`).join('')}<a href="javascript:window.print()">🖨️ Imprimer</a></div></span>`;

  K.start = () => {
    if (!location.hash) location.hash = '#/';
    boot();
  };
})();
