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
    ok: ['disponible', 'terminee', 'termine', 'validee', 'valide', 'payee', 'paye', 'livre', 'recue', 'actif', 'conforme', 'emise', 'a_jour', 'envoye', 'remboursee', 'traite', 'realisee', 'embauche', 'ok', 'service', 'rapprochee', 'declaree', 'en_service', 'cloture'],
    warn: ['a_valider', 'soumise', 'soumis', 'en_cours', 'partielle', 'a_renouveler', 'planifiee', 'proche', 'brouillon', 'en_maintenance', 'a_planifier', 'a_payer', 'alerte', 'sous_30j', 'en_attente', 'simule', 'nouveau', 'ouvert', 'ouverte', 'a_traiter', 'reparation', 'commandee', 'envoyee', 'en_circulation', 'comptage'],
    danger: ['refusee', 'refuse', 'expire', 'bloquee', 'annulee', 'echec', 'depasse', 'depassee', 'en_retard', 'non_conforme', 'panne', 'inactif', 'critique', 'grave', 'impayee', 'ecart', 'cede', 'erreur', 'hors_service'],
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

  // ───────── Coquille ─────────
  async function boot() {
    try { ME = await api('GET', '/api/me', undefined, { noAuthRedirect: true }); }
    catch (e) { if (e.status === 403 && e.data && e.data.redirect) return; return renderLogin(); }
    if (ME.user.role === 'conducteur') { location.href = '/mobile'; return; }
    K.ME = ME;
    if (ME.user.prefs && ME.user.prefs.theme) applyTheme(ME.user.prefs.theme);
    document.documentElement.style.setProperty('--primary', ME.branding.color_primary || '#1f5fae');
    document.documentElement.style.setProperty('--secondary', ME.branding.color_secondary || '#f39c12');
    document.title = `${ME.branding.company_name} — ERP`;
    renderShell();
    route();
    refreshAlerts();
    if (K._alertTimer) clearInterval(K._alertTimer);
    K._alertTimer = setInterval(refreshAlerts, 60000);
  }

  function renderShell() {
    const apps = ME.menu;
    $('#root').innerHTML = `<header id="topbar">
      <button id="burger" class="menu-btn" title="Menu">☰</button>
      <div class="logo" onclick="location.hash='#/'"><b>${esc(ME.branding.logo_text)}</b><span>${esc(ME.branding.company_name)}</span></div>
      <nav id="apps">${apps.map(a => `<a href="${appHome(a)}" data-app="${a.app}">${a.icon} ${esc(a.label)}</a>`).join('')}</nav>
      <span id="moreWrap" style="position:relative;display:none"><a href="javascript:void 0" id="moreApps" class="menu-btn">Plus ▾</a><div class="dropdown hidden" id="moreDd" style="left:auto;right:0;top:38px"></div></span>
      <div id="search"><input placeholder="Rechercher (véhicule, client, facture…)" autocomplete="off"><div class="results hidden"></div></div>
      <a href="javascript:void 0" class="bell menu-btn" id="bell" title="Alertes">🔔<span class="badge hidden">0</span></a>
      <a href="javascript:void 0" class="menu-btn" id="account"><span class="avatar">${esc((ME.user.name || ME.user.login).split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase())}</span></a>
      <div class="dropdown hidden" id="alertsDd" style="right:60px;width:420px;max-height:70vh;overflow:auto"></div>
      <div class="dropdown hidden" id="accountDd">
        <div style="padding:10px 14px"><b>${esc(ME.user.name)}</b><br><span class="muted">${esc(ME.user.roleLabel)} · ${esc(ME.user.login)}</span></div>
        <div class="sep"></div>
        <div style="padding:4px 14px" class="muted">Thème</div>
        <button class="item" data-theme="clair">☀️ Clair</button><button class="item" data-theme="sombre">🌙 Sombre</button><button class="item" data-theme="systeme">🖥️ Système</button>
        <div class="sep"></div>
        <button class="item" id="pwdBtn">🔑 Changer mon mot de passe</button>
        <a href="/mobile" target="_blank">📱 Application mobile</a>
        ${ME.user.role === 'admin' ? '<a href="#/s/api">🔌 API & intégrations</a>' : ''}
        <div class="sep"></div>
        <button class="item" id="logoutBtn">⎋ Se déconnecter</button>
      </div>
    </header>
    <div id="layout"><aside id="sidebar"></aside><main id="main"></main></div>`;
    const fitApps = () => {
      const nav = $('#apps'), dd = $('#moreDd'), wrap = $('#moreWrap');
      for (const a of $$('a', dd)) nav.appendChild(a);
      wrap.style.display = 'none';
      if (nav.scrollWidth <= nav.clientWidth) return;
      wrap.style.display = '';
      while (nav.scrollWidth > nav.clientWidth && nav.children.length > 1) dd.insertBefore(nav.lastElementChild, dd.firstChild);
    };
    fitApps();
    window.addEventListener('resize', fitApps);
    const toggle = id => { for (const d of ['#alertsDd', '#accountDd', '#moreDd']) { const el = $(d); if (el && d !== id) el.classList.add('hidden'); } const el = $(id); if (el) el.classList.toggle('hidden'); };
    $('#account').onclick = e => { e.stopPropagation(); toggle('#accountDd'); };
    $('#bell').onclick = e => { e.stopPropagation(); toggle('#alertsDd'); };
    $('#moreApps').onclick = e => { e.stopPropagation(); toggle('#moreDd'); };
    document.addEventListener('click', e => { if (!e.target.closest('.dropdown')) for (const d of ['#alertsDd', '#accountDd', '#moreDd']) { const el = $(d); if (el) el.classList.add('hidden'); } if (!e.target.closest('#search')) { const r = $('#search .results'); if (r) r.classList.add('hidden'); } });
    $('#burger').onclick = () => $('#sidebar').classList.toggle('open');
    $$('[data-theme]', $('#accountDd')).forEach(b => b.onclick = async () => { applyTheme(b.dataset.theme); try { await api('PUT', '/api/me/prefs', { theme: b.dataset.theme }); ME.user.prefs.theme = b.dataset.theme; } catch (e) { fail(e); } });
    $('#logoutBtn').onclick = async () => { try { await post('/api/logout'); } catch (e) { /* */ } ME = null; location.hash = '#/'; renderLogin(); };
    $('#pwdBtn').onclick = async () => {
      const p = await paramsDialog('Changer mon mot de passe', [{ name: 'old', label: 'Mot de passe actuel', type: 'password', req: 1 }, { name: 'new', label: 'Nouveau mot de passe', type: 'password', req: 1 }]);
      if (!p) return;
      try { const r = await post('/api/me/password', p); toast(r.message); } catch (e) { fail(e); }
    };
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
      else return;
      links.forEach((l, i) => l.classList.toggle('sel', i === sel)); e.preventDefault();
    });
    sRes.addEventListener('click', () => { sRes.classList.add('hidden'); sIn.value = ''; });
  }

  function itemHref(it) {
    if (it.screen) return `#/s/${it.screen}`;
    const p = {}; if (it.filters) p.filters = it.filters; if (it.self) p.self = 1;
    if (it.params) Object.assign(p, parseQs(it.params));
    const q = qs(p);
    return `#/m/${it.model}${q ? '?' + q : ''}`;
  }
  function appHome(a) { return itemHref(a.sections[0].items[0]); }
  K.itemHref = itemHref;

  function appOf(hash) {
    for (const a of ME.menu) for (const s of a.sections) for (const it of s.items) if (itemHref(it) === hash) return a.app;
    const m = hash.match(/^#\/(m|s)\/([a-z_]+)/);
    if (!m) return null;
    if (currentApp) { const ca = ME.menu.find(a => a.app === currentApp); if (ca && ca.sections.some(s => s.items.some(it => it.model === m[2] || it.screen === m[2]))) return currentApp; }
    for (const a of ME.menu) for (const s of a.sections) for (const it of s.items) if (it.model === m[2] || it.screen === m[2]) return a.app;
    if (m[1] === 'm' && K.meta[m[2]]) return K.meta[m[2]].app;
    return currentApp;
  }
  function renderSidebar(hash) {
    const app = appOf(hash);
    if (app) currentApp = app;
    const a = ME.menu.find(x => x.app === currentApp);
    $$('#apps a[data-app], #moreDd a[data-app]').forEach(el => el.classList.toggle('active', el.dataset.app === currentApp));
    const sb = $('#sidebar');
    if (!a) { sb.innerHTML = `<h4>Accueil</h4><a href="#/" class="active">🏠 Tableau de bord</a>` + ME.menu.map(x => `<a href="${appHome(x)}">${x.icon} ${esc(x.label)}</a>`).join(''); return; }
    const base = hash.split('?')[0];
    sb.innerHTML = `<a href="#/">🏠 Accueil</a><h4 style="margin-top:8px">${a.icon} ${esc(a.label)}</h4>` + a.sections.map(s => `<h4>${esc(s.label)}</h4>${s.items.map(it => { const h = itemHref(it); return `<a href="${h}" class="${h === hash || (h.split('?')[0] === base && !hash.includes('?') && !h.includes('?')) ? 'active' : ''}">${esc(it.label)}</a>`; }).join('')}`).join('');
    sb.classList.remove('open');
  }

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
  function clearTimers() { while (timers.length) clearInterval(timers.pop()); if (K._map) { try { K._map.remove(); } catch (e) { /* */ } K._map = null; } }
  K.every = (fn, ms) => { timers.push(setInterval(fn, ms)); };
  async function route() {
    if (!ME) return;
    clearTimers();
    const hash = location.hash || '#/';
    renderSidebar(hash);
    const [path, query] = hash.slice(1).split('?');
    const q = parseQs(query);
    const parts = path.split('/').filter(Boolean);
    const main = $('#main');
    main.innerHTML = '<p class="muted">Chargement…</p>';
    window.scrollTo(0, 0);
    try {
      if (!parts.length) await K.screens.home(main, q);
      else if (parts[0] === 'm' && parts.length === 2) await renderList(main, parts[1], q);
      else if (parts[0] === 'm' && parts[2] === 'new') await renderForm(main, parts[1], null, q);
      else if (parts[0] === 'm' && parts.length === 3) await renderForm(main, parts[1], Number(parts[2]), q);
      else if (parts[0] === 's' && K.screens[parts[1]]) await K.screens[parts[1]](main, q);
      else main.innerHTML = '<h1 class="title">Page introuvable</h1>';
      if (parts[0] === 'm') renderSidebar(hash);
    } catch (e) {
      main.innerHTML = `<div class="card"><h3>${e.status === 403 ? '⛔ ' : ''}${esc(e.message)}</h3><p class="muted">${e.status === 403 ? 'Votre profil ne donne pas accès à cette page.' : ''}</p><a class="btn" href="#/">Retour à l'accueil</a></div>`;
    }
  }
  K.route = route;
  K.go = h => { if (location.hash === h) route(); else location.hash = h; };
  window.addEventListener('hashchange', route);

  // ───────── Vue liste ─────────
  const PAGE = 80;
  async function renderList(main, model, q) {
    const m = await getMeta(model);
    const cols = m.list.map(c => m.fields.find(f => f.name === c)).filter(Boolean);
    const view = q.view || (localStorage.getItem('kode_view_' + model) || 'list');
    const offset = Number(q.offset) || 0;
    const params = { ...q }; delete params.view; delete params.offset;
    const setQ = patch => { const n = { ...q, ...patch }; for (const k of Object.keys(n)) if (n[k] === '' || n[k] == null) delete n[k]; K.go(`#/m/${model}${Object.keys(n).length ? '?' + qs(n) : ''}`); };
    const activeFilters = String(q.filters || '').split(',').filter(Boolean);
    const conds = q.cond ? JSON.parse(q.cond) : [];
    const fcols = Object.keys(q).filter(k => k.startsWith('f_'));
    const canCreate = (m.canWrite || m.self) && !m.readonly;
    const groupable = m.fields.filter(f => ['sel', 'ref', 'bool', 'date'].includes(f.type) || f.name === 'period' || f.name === 'journal');
    const title = q.self ? (model === 'leaves' ? 'Mes congés & absences' : 'Mes notes de frais') : m.plural;
    main.innerHTML = `<div class="toolbar">
      <h1>${esc(title)}</h1>
      ${canCreate ? `<a class="btn primary" href="#/m/${model}/new${fcols.length ? '?' + qs(Object.fromEntries(fcols.map(k => [k, q[k]]))) : ''}">+ Nouveau</a>` : ''}
      <input class="ctl" id="lq" placeholder="Rechercher…" value="${esc(q.q || '')}" style="width:220px">
      <span class="btn-group" style="position:relative"><button class="btn" id="fBtn">Filtres ▾</button><div class="dropdown hidden" id="fDd" style="min-width:300px">
        ${m.filters.map(f => `<button class="item" data-f="${f.key}">${activeFilters.includes(f.key) ? '✔ ' : ''}${esc(f.label)}</button>`).join('') || '<p class="muted" style="padding:0 14px">Aucun filtre prédéfini</p>'}
        <div class="sep"></div><button class="item" id="customF">➕ Filtre personnalisé…</button>
      </div></span>
      <select class="ctl" id="grp" style="width:auto"><option value="">Regrouper par…</option>${groupable.map(f => `<option value="${f.name}" ${q.group === f.name ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
      ${m.kanban ? `<span class="btn-group"><button class="btn ${view === 'list' ? 'primary' : ''}" data-view="list">Liste</button><button class="btn ${view === 'kanban' ? 'primary' : ''}" data-view="kanban">Kanban</button></span>` : ''}
      <span class="spacer"></span>
      <span class="btn-group" style="position:relative"><button class="btn" id="xBtn">Exporter ▾</button><div class="dropdown hidden" id="xDd" style="left:auto;right:0">
        <a href="#" data-x="xlsx">📊 Excel (.xlsx)</a><a href="#" data-x="csv">📄 CSV</a><a href="#" data-x="pdf">📕 PDF</a><a href="#" id="printBtn">🖨️ Imprimer</a>
        ${m.canWrite && !m.readonly && !m.parent ? `<div class="sep"></div><a href="#/s/import?model=${model}">⬆️ Importer…</a>` : ''}
      </div></span>
    </div>
    <div class="filters-bar">${activeFilters.map(k => { const f = m.filters.find(x => x.key === k); return `<span class="chip">${esc(f ? f.label : k)} <button data-rmf="${k}">×</button></span>`; }).join('')}
      ${conds.map((c, i) => { const f = m.fields.find(x => x.name === c.field); return `<span class="chip">${esc(f ? f.label : c.field)} ${esc(OPLABEL[c.op] || c.op)} ${esc(c.value || '')} <button data-rmc="${i}">×</button></span>`; }).join('')}
      ${fcols.map(k => { const f = m.fields.find(x => x.name === k.slice(2)); return `<span class="chip">${esc(f ? f.label : k.slice(2))} = ${esc(q['n_' + k.slice(2)] || q[k])} <button data-rmk="${k}">×</button></span>`; }).join('')}
      ${q.self ? '<span class="chip">Mes données uniquement</span>' : ''}
    </div>
    <div id="lbody"><p class="muted">Chargement…</p></div>`;
    // Interactions barre d'outils
    const dd = (b, d) => { $(b).onclick = e => { e.stopPropagation(); $(d).classList.toggle('hidden'); }; };
    dd('#fBtn', '#fDd'); dd('#xBtn', '#xDd');
    let lqT; $('#lq').addEventListener('input', e => { clearTimeout(lqT); lqT = setTimeout(() => setQ({ q: e.target.value, offset: '' }), 450); });
    $$('[data-f]', main).forEach(b => b.onclick = () => { const s = new Set(activeFilters); s.has(b.dataset.f) ? s.delete(b.dataset.f) : s.add(b.dataset.f); setQ({ filters: [...s].join(','), offset: '' }); });
    $$('[data-rmf]', main).forEach(b => b.onclick = () => setQ({ filters: activeFilters.filter(x => x !== b.dataset.rmf).join(','), offset: '' }));
    $$('[data-rmc]', main).forEach(b => b.onclick = () => { const c = conds.filter((_, i) => i !== Number(b.dataset.rmc)); setQ({ cond: c.length ? JSON.stringify(c) : '' }); });
    $$('[data-rmk]', main).forEach(b => b.onclick = () => setQ({ [b.dataset.rmk]: '', ['n_' + b.dataset.rmk.slice(2)]: '' }));
    $('#grp').onchange = e => setQ({ group: e.target.value, offset: '' });
    $$('[data-view]', main).forEach(b => b.onclick = () => { localStorage.setItem('kode_view_' + model, b.dataset.view); setQ({ view: b.dataset.view }); });
    $('#customF').onclick = async () => {
      const fields = m.fields.filter(f => !['json', 'sig'].includes(f.type));
      const p = await paramsDialog('Filtre personnalisé', [
        { name: 'field', label: 'Champ', type: 'sel', req: 1, options: fields.map(f => ({ value: f.name, label: f.label })) },
        { name: 'op', label: 'Condition', type: 'sel', req: 1, options: Object.entries(OPLABEL).map(([value, label]) => ({ value, label })) },
        { name: 'value', label: 'Valeur (dates AAAA-MM-JJ, listes : code)', type: 'text' }], 'Appliquer');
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

    const body = $('#lbody');
    if (view === 'kanban' && m.kanban) return renderKanban(body, m, params);
    const r = await get(`/api/m/${model}?${qs({ ...params, limit: PAGE, offset })}`);
    if (r.groups && !q['f_' + q.group]) {
      const gf = m.fields.find(f => f.name === q.group);
      const sumF = m.fields.filter(f => f.type === 'money' && !f.virtual).slice(0, 3).filter(f => r.groups.some(g => g.sums && g.sums[f.name] != null));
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
    body.innerHTML = (r.rows.length ? tableHtml(model, cols, r.rows, q.sort) : '<div class="card"><p class="muted">Aucun enregistrement.</p></div>') +
      `<div class="pager"><span class="muted">${r.total ? `${offset + 1}–${Math.min(offset + PAGE, r.total)} sur ${r.total}` : '0 enregistrement'}</span>
       <button class="btn sm" id="prev" ${offset <= 0 ? 'disabled' : ''}>‹ Précédent</button><button class="btn sm" id="next" ${offset + PAGE >= r.total ? 'disabled' : ''}>Suivant ›</button></div>`;
    bindRows(body, model);
    $('#prev').onclick = () => setQ({ offset: Math.max(0, offset - PAGE) || '' });
    $('#next').onclick = () => setQ({ offset: offset + PAGE });
    $$('th[data-sort]', body).forEach(th => th.onclick = () => { const cur = q.sort || ''; const s = th.dataset.sort; setQ({ sort: cur === s + ':asc' ? s + ':desc' : s + ':asc' }); });
  }
  const OPLABEL = { eq: 'est égal à', ne: 'est différent de', gt: 'est supérieur à', gte: 'est supérieur ou égal à', lt: 'est inférieur à', lte: 'est inférieur ou égal à', like: 'contient', null: 'n\'est pas renseigné', notnull: 'est renseigné' };
  function tableHtml(model, cols, rows, sort) {
    const [sf, sd] = String(sort || '').split(':');
    return `<div class="table-wrap"><table class="list"><thead><tr>${cols.map(c => `<th class="${isNum(c) ? 'num' : ''}" data-sort="${c.name}" style="cursor:pointer">${esc(c.label)}${sf === c.name ? (sd === 'desc' ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr class="clickable" data-href="#/m/${model}/${r.id}">${cols.map(c => `<td class="${isNum(c) ? 'num' : ''}">${fmt(c, r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  K.tableHtml = tableHtml;
  function bindRows(root, model) { $$('tr[data-href]', root).forEach(tr => tr.onclick = e => { if (e.target.closest('a,button,input,select')) return; location.hash = tr.dataset.href; }); }
  K.bindRows = bindRows;

  async function renderKanban(body, m, params) {
    const sf = m.fields.find(f => f.name === m.kanban);
    const r = await get(`/api/m/${m.name}?${qs({ ...params, limit: 1000 })}`);
    const cardFields = m.list.map(c => m.fields.find(f => f.name === c)).filter(f => f && f.name !== m.kanban && f.name !== m.title).slice(0, 3);
    const titleF = m.fields.find(f => f.name === m.title) || { name: m.title, type: 'text' };
    body.innerHTML = `<div class="kanban">${(sf.options || []).map(o => { const rows = r.rows.filter(x => String(x[m.kanban]) === String(o.value)); return `<div class="kcol" data-v="${esc(o.value)}"><h4>${esc(o.label)} <span class="muted">(${rows.length})</span></h4>${rows.slice(0, 200).map(x => `<div class="kcard" draggable="${m.canWrite && !sf.ro && !m.lockStatus ? 'true' : 'false'}" data-id="${x.id}"><b>${fmt(titleF, x) || x.id}</b>${cardFields.map(f => `<div class="muted" style="font-size:12px">${fmt(f, x)}</div>`).join('')}</div>`).join('')}</div>`; }).join('')}</div>
      ${r.total > r.rows.length ? `<p class="muted">${r.rows.length} cartes affichées sur ${r.total}</p>` : ''}`;
    $$('.kcard', body).forEach(c => { c.onclick = () => { location.hash = `#/m/${m.name}/${c.dataset.id}`; }; c.ondragstart = e => e.dataTransfer.setData('text/plain', c.dataset.id); });
    $$('.kcol', body).forEach(col => {
      col.ondragover = e => { e.preventDefault(); col.classList.add('drop'); };
      col.ondragleave = () => col.classList.remove('drop');
      col.ondrop = async e => { e.preventDefault(); col.classList.remove('drop'); const id = e.dataTransfer.getData('text/plain'); try { await api('PUT', `/api/m/${m.name}/${id}`, { [m.kanban]: col.dataset.v }); toast('Statut mis à jour'); route(); } catch (err) { fail(err); } };
    });
  }

  // ───────── Fiche ─────────
  async function renderForm(main, model, id, q = {}) {
    const m = await getMeta(model);
    let rec, editing = !id;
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
    const draw = () => {
      const statusF = m.status && m.fields.find(f => f.name === m.status);
      const visible = m.fields.filter(f => !(editing && !id && f.ro && (rec[f.name] == null || rec[f.name] === '')) && !(f.virtual && !id));
      const acts = rec._actions || [];
      main.innerHTML = `<div class="toolbar">
        <h1><a href="#/m/${model}" class="muted" style="font-weight:400">${esc(m.plural)}</a> / ${esc(id ? rec._title || ('#' + id) : 'Nouveau')}</h1>
        ${editing ? `<button class="btn primary" id="save">Enregistrer</button><button class="btn" id="cancel">Annuler</button>`
          : `${rec._canWrite && !m.readonly ? '<button class="btn" id="edit">✏️ Modifier</button>' : ''}${acts.map(a => `<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}" data-act="${a.name}">${esc(a.label)}</button>`).join('')}`}
        <span class="spacer"></span>
        ${id && !editing ? `<span class="btn-group" style="position:relative"><button class="btn" id="moreBtn">Plus d'actions ▾</button><div class="dropdown hidden" id="moreDd2" style="left:auto;right:0">
          ${m.canWrite && !m.readonly ? `<a href="#/m/${model}/new?copy=${id}">📄 Dupliquer</a>` : ''}
          <a href="/api/m/${model}/${id}/pdf" target="_blank">🖨️ Imprimer / PDF</a>
          ${m.canWrite && !m.readonly ? '<div class="sep"></div><button class="item" id="delBtn" style="color:var(--danger)">🗑️ Supprimer</button>' : ''}</div></span>` : ''}
        ${statusF ? `<div class="statusbar">${(statusF.options || []).filter(o => !['annulee', 'refusee', 'echec'].includes(o.value) || o.value === rec[m.status]).map(o => `<span class="${String(o.value) === String(rec[m.status]) ? 'on' : ''}">${esc(o.label)}</span>`).join('')}</div>` : ''}
      </div>
      ${rec.warnings ? `<div class="card" style="border-left:4px solid var(--warn,#f39c12)">⚠️ ${esc(rec.warnings).replace(/\n|; /g, '<br>')}</div>` : ''}
      ${rec.three_way_detail ? `<div class="card" style="border-left:4px solid ${rec.three_way === 'ecart' ? 'var(--danger)' : 'var(--ok,#27ae60)'}"><b>Contrôle à 3 voies</b><br>${esc(rec.three_way_detail).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="card"><form id="recForm" class="form-grid" onsubmit="return false">${visible.map(f => fieldHtml(f)).join('')}</form></div>
      <div id="tabsZone"></div>
      ${id ? '<div class="feed card" id="feed"></div>' : ''}`;
      function fieldHtml(f) {
        const wide = ['longtext', 'json', 'sig'].includes(f.type) ? 'wide' : '';
        let inner;
        const locked = (f.name === m.status && m.lockStatus) || (f.name === 'employee_id' && m.self && ME.rights.apps[m.app] !== 'w');
        if (editing && !f.ro && !f.virtual && !locked && !(f.type === 'enc' && rec[f.name] && String(rec[f.name]).includes('•'))) {
          const p = { ...f, refName: rec[f.name + '__name'] };
          inner = f.type === 'json' ? `<div class="val">${fmt(f, rec)}</div>` : f.type === 'sig' ? `<div class="val">${fmt(f, rec)}</div>` : inputFor(p, rec[f.name] == null ? '' : rec[f.name]);
        } else {
          let v = fmt(f, rec);
          if (f.type === 'ref' && rec[f.name]) v = `<a href="#/m/${f.ref}/${rec[f.name]}">${v}</a>`;
          inner = `<div class="val">${v || '<span class="muted">—</span>'}</div>`;
        }
        return `<div class="field ${wide}"><label>${esc(f.label)}${f.req && editing ? ' <span class="req">*</span>' : ''}${f.custom ? ' <span class="muted">(perso.)</span>' : ''}</label>${inner}</div>`;
      }
      bindLookups(main);
      const fm = $('#recForm');
      for (const f of m.fields.filter(x => x.upper)) { const el = $(`[name="${f.name}"]`, fm); if (el) el.addEventListener('input', () => { const p = el.selectionStart; el.value = el.value.toUpperCase(); el.setSelectionRange(p, p); }); }
      if ($('#edit')) $('#edit').onclick = () => { editing = true; draw(); };
      if ($('#cancel')) $('#cancel').onclick = () => { if (!id) history.back(); else { editing = false; draw(); } };
      if ($('#save')) $('#save').onclick = async () => {
        const data = await readInputs(fm);
        if (!id && m.self && rec.employee_id && data.employee_id === undefined) data.employee_id = rec.employee_id;
        for (const f of m.fields) if (f.type === 'enc' && data[f.name] !== undefined && String(rec[f.name] || '').includes('•') && data[f.name] === rec[f.name]) delete data[f.name];
        const missing = m.fields.filter(f => f.req && !f.ro && data[f.name] !== undefined && String(data[f.name]).trim() === '');
        if (missing.length) return toast('Champs obligatoires : ' + missing.map(f => f.label).join(', '), true);
        try {
          if (id) { rec = await api('PUT', `/api/m/${model}/${id}`, data); editing = false; toast('Enregistré'); draw(); }
          else { const r = await post(`/api/m/${model}`, data); toast('Enregistré'); location.hash = `#/m/${model}/${r.id}`; }
        } catch (e) { fail(e); }
      };
      if ($('#moreBtn')) $('#moreBtn').onclick = e => { e.stopPropagation(); $('#moreDd2').classList.toggle('hidden'); };
      if ($('#delBtn')) $('#delBtn').onclick = async () => { if (!await confirmBox('Supprimer définitivement cet enregistrement ?', 'Supprimer', true)) return; try { await api('DELETE', `/api/m/${model}/${id}`); toast('Supprimé'); location.hash = `#/m/${model}`; } catch (e) { fail(e); } };
      $$('[data-act]', main).forEach(b => b.onclick = () => runAction(model, id, acts.find(a => a.name === b.dataset.act), async () => { rec = await get(`/api/m/${model}/${id}`); draw(); }, rec));
      if (id) { renderTabs($('#tabsZone'), m, rec, async () => { rec = await get(`/api/m/${model}/${id}`); draw(); }); renderFeed($('#feed'), model, id); }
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
    el.innerHTML = `<h3>Fil d'activité</h3>
      <div class="toolbar"><input class="ctl" id="note" placeholder="Ajouter une note…" style="flex:1"><button class="btn" id="noteBtn">Publier</button>
      <label class="btn">📎 Joindre<input type="file" id="attIn" class="hidden"></label></div>
      ${items.map(a => `<div class="entry"><div class="meta">${date(a.ts)} · ${esc(a.user_login || 'KODE')} ${a.kind === 'note' ? '· 📝 note' : a.kind === 'action' ? '· ⚙️ action' : ''}</div>${esc(a.body)}${a.attachment_id ? ` — <a href="/api/attachments/${a.attachment_id}" target="_blank">${esc(a.att_name)}</a> ${/^image\//.test(a.att_mime || '') ? `<br><img src="/api/attachments/${a.attachment_id}" style="max-width:220px;max-height:160px;margin-top:4px;border-radius:4px">` : ''}` : ''}</div>`).join('') || '<p class="muted">Aucune activité.</p>'}`;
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
