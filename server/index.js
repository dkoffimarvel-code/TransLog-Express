'use strict';
// Point d'entrée : base de données, jeu de démonstration au premier lancement, tâches planifiées, serveur HTTP.
const db = require('./lib/db');
const C = require('./core');
const L = require('./services/ledger');

function init() {
  if (db.ensureDatabase()) console.log(`Base PostgreSQL « ${db.dbName()} » créée.`);
  db.open();
  C.migrate();
  L.ensureAccounts();
  const app = require('./app');
  const empty = !db.val('SELECT COUNT(*) FROM users');
  if (empty) {
    if (process.env.KODE_NO_DEMO) {
      const A = require('./auth');
      db.insert('users', { login: 'admin', name: 'Administrateur', role: 'admin', active: 1, password_hash: A.hash(process.env.KODE_ADMIN_PASSWORD || 'admin1234'), created_at: C.nowIso() });
      console.log('Base vide créée : compte admin initial.');
    } else {
      console.log('Base vide : chargement du jeu de démonstration TransLog Express…');
      require('../scripts/seed').seed();
    }
  }
  return app;
}

function startSchedulers() {
  const CG = require('./modules/control');
  const AD = require('./modules/admin');
  const F = require('./modules/fleet');
  const SIM = require('./services/simulator');
  const safe = (name, fn) => () => { try { fn(); } catch (e) { console.error(`[${name}]`, e.message); } };
  setInterval(safe('rapports', CG.runDueReports), 60 * 1000).unref();
  const daily = safe('sauvegarde', () => { AD.dailyBackupIfNeeded(); F.refreshStates(); const keep = Number(C.settings().gps_history_days) || 90; db.run('DELETE FROM positions WHERE ts < ?', C.addDays(C.today(), -keep)); });
  setTimeout(daily, 5000).unref();
  setInterval(daily, 3600 * 1000).unref();
  setInterval(safe('simulateur GPS', () => { if (C.settings().gps_simulator) SIM.tick(); }), 5000).unref();
}

if (require.main === module) {
  const app = init();
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    console.log(`TransLog Express — KODE ERP démarré sur http://localhost:${port} (mobile : /mobile)`);
    console.log(`Base PostgreSQL : ${db.getPath()}`);
  });
  startSchedulers();
}

module.exports = { init, startSchedulers };
