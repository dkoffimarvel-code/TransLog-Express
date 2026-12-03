'use strict';
// Fil d'exécution PostgreSQL : reçoit les requêtes du fil principal, les exécute sur une connexion
// dédiée (les transactions restent donc cohérentes) et rend la main via Atomics.
const { workerData } = require('worker_threads');
const pg = require('pg');

// Entiers 64 bits et numériques convertis en nombres JavaScript
pg.types.setTypeParser(20, v => Number(v));      // int8 (COUNT, BIGINT)
pg.types.setTypeParser(1700, v => Number(v));    // numeric (SUM, ROUND)

const { url, port, signal } = workerData;
const client = new pg.Client({ connectionString: url, application_name: 'translog-express' });
let ready = null;

function reply(msg) {
  port.postMessage(msg);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
}

port.on('message', async msg => {
  try {
    if (!ready) ready = client.connect().then(() => client.query("SET TIME ZONE 'Europe/Paris'; SET client_min_messages TO WARNING"));
    await ready;
    if (msg.op === 'init') return reply({ ok: true });
    if (msg.op === 'end') { await client.end(); return reply({ ok: true }); }
    const r = msg.values && msg.values.length ? await client.query({ text: msg.text, values: msg.values }) : await client.query(msg.text);
    const last = Array.isArray(r) ? r[r.length - 1] : r;
    reply({ ok: true, rows: last.rows || [], rowCount: last.rowCount });
  } catch (e) {
    reply({ ok: false, error: { message: e.message, code: e.code, detail: e.detail } });
  }
});
client.on('error', () => { /* la prochaine requête remontera l'erreur */ });
