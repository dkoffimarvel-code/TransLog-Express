'use strict';
// Proxy de tuiles cartographiques : essaie OpenStreetMap et met les tuiles en cache mémoire.
// Le cache évite de re-télécharger la même tuile à chaque requête (max 500 tuiles, LRU simple).
const https = require('https');
const fs = require('fs');
const path = require('path');

const CACHE_MAX = 500;
const cache = new Map(); // key => Buffer

function lru(key, buf) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, buf);
}

function fetchTile(z, x, y) {
  const sub = ['a', 'b', 'c'][Math.abs(x + y) % 3];
  const url = `https://${sub}.tile.openstreetmap.org/${z}/${x}/${y}.png`;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'TransLogExpress/1.0 tilecache' } }, res => {
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// Tuile PNG 256×256 neutre (gris clair) chargée depuis le fichier pré-généré
const BLANK_TILE = (() => { try { return fs.readFileSync(path.join(__dirname, 'blank_tile.png')); } catch { return Buffer.alloc(0); } })();

async function serveTile(req, res) {
  const z = parseInt(req.params.z, 10);
  const x = parseInt(req.params.x, 10);
  const y = parseInt(req.params.y, 10);
  if (isNaN(z) || isNaN(x) || isNaN(y) || z < 0 || z > 19) return res.status(400).end();
  const key = `${z}/${x}/${y}`;
  if (cache.has(key)) {
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.end(cache.get(key));
  }
  try {
    const buf = await fetchTile(z, x, y);
    lru(key, buf);
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  } catch {
    // Renvoie une tuile vide sans casser le fond de carte
    res.set('Content-Type', 'image/png');
    res.end(BLANK_TILE);
  }
}

module.exports = { serveTile };
