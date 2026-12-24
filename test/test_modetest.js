/* Tests du mode test : dossiers distincts, copie de la production, purge */
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Store } = require('../src/main/db');
const seed = require('../src/main/seed');
const MT = require('../src/main/modetest');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const ROOT = path.join(__dirname, '..', 'src');

(async () => {
  /* dossiers : ceux de la production sont refusés */
  const prodC = { resultats: 'C:\\APA\\Export', definitif: 'C:\\APA\\Export\\Definitif', depistage: 'C:\\APA\\Export\\Depistage', autre: 'C:\\APA\\Export\\Autre', rapports: 'C:\\APA\\Rapports', xml: 'C:\\SARA', erreur: 'C:\\APA\\Erreurs' };
  const P = p => path.posix.join('/', ...p.split('\\').slice(1)).replace(/^\/?/, '/');   // chemins Windows → POSIX pour le test
  const prod = Object.fromEntries(Object.entries(prodC).map(([k, v]) => [k, P(v)]));
  const test = { resultats: '/TEST/Export', definitif: '/TEST/Def', depistage: '/TEST/Dep', autre: '/TEST/Autre', rapports: '/TEST/Rapports', xml: '/TEST/SARA', erreur: '/TEST/Err' };
  eq(MT.conflits(test, prod), [], 'dossiers de test distincts : aucun conflit');
  ok(MT.conflits(Object.assign({}, test, { rapports: '/APA/Rapports/' }), prod)[0].startsWith('Rapports PDF : même dossier'), 'même dossier que la production refusé (séparateur final ignoré)');
  ok(MT.conflits(Object.assign({}, test, { xml: '/SARA/test' }), prod).some(c => /intérieur du dossier SARA/.test(c)), 'dossier SARA de test dans le dossier SARA de production refusé');
  ok(MT.conflits(Object.assign({}, test, { erreur: '/apa/export' }), prod).length === 1, 'casse ignorée');
  ok(MT.conflits(Object.assign({}, test, { resultats: '/APA/Export' }), prod).some(c => /^Résultats des compteurs : même dossier/.test(c)), 'dossier des compteurs de production refusé');
  eq(MT.manquants({ resultats: '/x' }).length, 6, 'dossiers non configurés listés');

  /* copie de la production, purge */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-mt-'));
  const A = new Store({ localPath: path.join(tmp, 'prod.sqlite'), deviceId: 'P', netPath: '' });
  await A.open(s => seed.run(s, ROOT));
  A.save('destinataires', { installation: 'INB 35', prenom: 'Jean', nom: 'Dupont', email: 'jean.dupont@exemple.fr', actif: 1 });
  A.save('params', { id: 'admin_mdp', valeur: { sel: 's', hash: 'h' } });
  A.save('params', { id: 'traitement', valeur: Object.assign({}, A.getParam('traitement'), { emailSara: 'sara@exemple.fr' }) });
  A.save('lots', { fichier: 'prod.csv', type: 'definitif' });
  const f = path.join(tmp, MT.NOM_BASE);
  const ouvrir = async garder => { const T = new Store({ localPath: f, deviceId: 'P', netPath: '' }); await T.open(s => { MT.copierProduction(A, s, garder); seed.run(s, ROOT); }); return T; };
  let T = await ouvrir(null);
  eq([T.list('apa').length, T.list('destinataires').length, T.list('lots').length], [156, 1, 0], 'base de test : référentiel et destinataires copiés, aucun fichier traité');
  ok(T.getParam('admin_mdp').hash === 'h' && T.getParam('traitement').emailSara === 'sara@exemple.fr', 'mot de passe et réglages copiés');
  eq(Object.values(T.getParam('chemins')).filter(Boolean), [], 'dossiers de test vides (jamais ceux de la production)');
  T.save('params', { id: 'chemins', valeur: Object.assign({}, MT.CHEMINS_VIDES, test) });
  T.save('lots', { fichier: 't.csv', type: 'definitif' }); T.saveMany('mesures', [{ nom: 'x' }, { nom: 'y' }]); T.flush();
  eq(MT.purgerMesures(T), { lots: 1, mesures: 2 }, 'purge : nombre effacé');
  eq([T.list('lots').length, T.list('mesures').length, T.historique({}).length, T.list('apa').length], [0, 0, 0, 156], 'purge : fichiers traités, mesures et historique effacés, référentiel conservé');
  T.flush(); T = await ouvrir(null);
  eq(T.list('lots').length, 0, 'purge enregistrée sur le disque');
  // réinitialisation complète : nouvelle copie, dossiers de test conservés ; modifications de test effacées
  T.save('apa', { installation: 'TEST', nom: 'Filtre de test', sara_id: 1, actif: 1 });
  const garder = T.getParam('chemins'); T.flush(); MT.supprimerBase(f);
  A.save('apa', { installation: 'INB 99', nom: 'Nouveau en production', sara_id: 2, actif: 1 });
  T = await ouvrir(garder);
  ok(!T.list('apa').some(a => a.nom === 'Filtre de test') && T.list('apa').some(a => a.nom === 'Nouveau en production'), 'réinitialisation : nouvelle copie de la production');
  eq(T.getParam('chemins').resultats, '/TEST/Export', 'réinitialisation : dossiers de test conservés');
  eq(A.list('lots').length, 1, 'base de production intacte');
  T.flush(); A.flush(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`✓ ${n} vérifications réussies (mode test)`);
})().catch(e => { console.error(e); process.exit(1); });
