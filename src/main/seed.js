/* Données initiales : référentiel des APA et réglages repris du classeur APA-V3.xlsm (feuille Config).
   Aucune adresse ni aucun nom de personne : les destinataires se chargent par l'import Excel des adresses.
   Horodatage fixe très ancien et identifiants fixes : toute modification réelle (sur n'importe quel poste)
   reste prioritaire lors de la synchronisation. Une donnée supprimée n'est pas recréée. */
'use strict';
const path = require('path');
const fs = require('fs');
const Calc = require('../shared/calc');
const SEED_TIME = '2000-01-01T00:00:00.000Z';

function put(store, table, obj) {
  if (store.get(table, obj.id)) return false;   // existe (ou supprimée) : on ne touche pas
  const def = require('./db').SCHEMA[table];
  const row = { id: obj.id, updated_at: SEED_TIME, deleted: 0, origin: 'initial' };
  for (const c of def.cols) { const v = obj[c]; row[c] = v === undefined ? null : def.json.includes(c) ? JSON.stringify(v) : v; }
  store.db.run(`INSERT INTO ${table} (${Object.keys(row).map(c => `"${c}"`).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`, Object.values(row));
  return true;
}

function run(store, root) {
  const S = JSON.parse(fs.readFileSync(path.join(root, 'main', 'seed_apa_v3.json'), 'utf8'));
  const D = Calc.DEFAUTS;
  let n = 0;
  for (const a of S.apa) n += put(store, 'apa', a);
  n += put(store, 'params', { id: 'etalonnage', valeur: S.etalonnage });
  n += put(store, 'params', { id: 'sd', valeur: S.sd });
  n += put(store, 'params', { id: 'chemins', valeur: Object.assign({}, D.chemins, S.chemins) });
  n += put(store, 'params', { id: 'csv', valeur: D.csv });
  n += put(store, 'params', { id: 'traitement', valeur: D.traitement });
  return n;
}
module.exports = { run, put, SEED_TIME };
