/* Tests de la base : données initiales reprises d'APA-V3, synchronisation entre deux postes via la base réseau */
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Store } = require('../src/main/db');
const seed = require('../src/main/seed');
const Calc = require('../src/shared/calc');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const ROOT = path.join(__dirname, '..', 'src');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-base-'));
  const net = path.join(tmp, 'reseau', 'apa_comptage.sqlite'); fs.mkdirSync(path.dirname(net));
  const A = new Store({ localPath: path.join(tmp, 'a.sqlite'), deviceId: 'P-A', netPath: net });
  await A.open(s => seed.run(s, ROOT));
  ok(A.list('apa').length === 156, '156 APA repris du classeur');
  ok(A.list('destinataires').length === 0, 'aucun destinataire dans les données initiales (import Excel)');
  ok(!/@/.test(fs.readFileSync(path.join(ROOT, 'main', 'seed_apa_v3.json'), 'utf8')) && A.getParam('traitement').emailSara === '', 'aucune adresse électronique dans les données initiales');
  ok(A.getParam('etalonnage').LB5500_2 === undefined && A.getParam('etalonnage')['LB5500-2'].definitif.rdtA === 0.3956, 'étalonnage LB5500-2 repris');
  ok(A.getParam('sd').definitif.a === 0.02 && A.getParam('sd').depistage.b === 0.135, 'seuils de décision repris');
  ok(/SARA\\APA\\Export\\$/.test(A.getParam('chemins').resultats), 'chemins repris');
  // une seconde ouverture ne recrée pas ce qui a été supprimé
  const a0 = A.list('apa')[0]; A.remove('apa', a0.id, { motif: 'test' });
  seed.run(A, ROOT); ok(!A.list('apa').some(x => x.id === a0.id), 'donnée supprimée non recréée');

  // synchronisation : modification sur A, lecture sur B
  A.save('apa', { installation: 'INB 99', nom: 'Nouveau', sara_id: 999, actif: 1 });
  await A.check(); await A.sync('test');
  const B = new Store({ localPath: path.join(tmp, 'b.sqlite'), deviceId: 'P-B', netPath: net });
  await B.open(s => seed.run(s, ROOT)); await B.check(); await B.sync('test');
  ok(B.list('apa').some(x => x.nom === 'Nouveau') && !B.list('apa').some(x => x.id === a0.id), 'synchronisation : ajout et suppression transmis');
  ok(B.historique({ table: 'apa' }).some(h => h.action === 'suppression' && h.motif === 'test'), 'historique transmis');
  A.flush(); B.flush();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`✓ ${n} vérifications réussies (base)`);
})().catch(e => { console.error(e); process.exit(1); });
