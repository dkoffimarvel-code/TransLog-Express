'use strict';
// Charge le fichier .env à la racine du projet s'il existe (les variables déjà définies sont prioritaires).
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
