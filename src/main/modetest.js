/* Mode test : mêmes fonctions que l'application, avec une base et des dossiers distincts.
   - base de test locale au poste (APA_Comptage_donnees/apa_comptage_test.sqlite), jamais synchronisée avec la base réseau ;
   - à sa création, elle reçoit une copie du référentiel et des réglages de production (APA, destinataires, étalonnage,
     seuils, format, traitement, rapport, mot de passe administrateur), mais PAS les dossiers : ceux du mode test
     sont vides tant qu'ils ne sont pas configurés, et ne peuvent pas être ceux de la production ;
   - purge : effacement des fichiers traités et des mesures, ou réinitialisation complète (nouvelle copie de la production). */
'use strict';
const fs = require('fs');
const path = require('path');
const seed = require('./seed');
const Calc = require('../shared/calc');

const CHEMINS_VIDES = Object.fromEntries(Object.keys(Calc.DEFAUTS.chemins).map(k => [k, '']));
const NOM_BASE = 'apa_comptage_test.sqlite';
const LIB = { resultats: 'Résultats des compteurs', definitif: 'Archive définitifs', depistage: 'Archive dépistage', autre: 'Archive autres', rapports: 'Rapports PDF', xml: 'Fichiers SARA', erreur: 'Fichiers d\'erreurs' };

/* comparaison de chemins insensible à la casse et aux séparateurs (Windows, partages réseau) */
const canon = p => path.resolve(String(p || '')).replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
const dedans = (a, b) => a === b || a.startsWith(b + '/');

/* Dossiers du mode test qui reprennent ceux de la production : traitement refusé.
   Un dossier SARA de test placé dans le dossier SARA de production est aussi refusé (SARA pourrait l'importer). */
function conflits(test, prod) {
  const out = [];
  const P = Object.entries(prod || {}).filter(([, v]) => v).map(([k, v]) => [k, canon(v)]);
  for (const [k, v] of Object.entries(test || {})) {
    if (!v) continue;
    const c = canon(v);
    for (const [kp, p] of P) if (c === p) out.push(`${LIB[k] || k} : même dossier que « ${LIB[kp] || kp} » de la production (${v})`);
    if (k === 'xml' && prod && prod.xml && c !== canon(prod.xml) && dedans(c, canon(prod.xml))) out.push(`Fichiers SARA : le dossier de test est à l'intérieur du dossier SARA de production (${v})`);
  }
  return [...new Set(out)];
}
const manquants = test => Object.keys(CHEMINS_VIDES).filter(k => !(test || {})[k]).map(k => LIB[k] || k);

/* copie de la production dans une base de test vide (appelée à l'ouverture de la base de test) */
function copierProduction(prod, test, cheminsTest) {
  let n = 0;
  seed.put(test, 'params', { id: 'chemins', valeur: Object.assign({}, CHEMINS_VIDES, cheminsTest || {}) });
  for (const t of ['apa', 'destinataires']) for (const r of prod.list(t)) n += seed.put(test, t, r);
  for (const r of prod.list('params')) if (r.id !== 'chemins') n += seed.put(test, 'params', r);
  return n;
}

/* purge : 'mesures' (fichiers traités, mesures, historique) — la réinitialisation complète supprime le fichier de la base */
function purgerMesures(test) {
  const nb = { lots: test.list('lots').length, mesures: test.list('mesures').length };
  for (const t of ['lots', 'mesures', 'historique']) test.db.run(`DELETE FROM ${t}`);
  test.flush();
  return nb;
}
function supprimerBase(fichier) {
  // la base est en lecture seule (attribut Windows) : l'attribut est levé avant l'effacement
  for (const f of [fichier, fichier + '.tmp']) { try { fs.chmodSync(f, 0o666); fs.unlinkSync(f); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}

module.exports = { CHEMINS_VIDES, NOM_BASE, conflits, manquants, copierProduction, purgerMesures, supprimerBase, canon };
