/* Tests des droits de modification : rôles, écrans, actions, liste des gestionnaires */
'use strict';
const assert = require('assert');
const D = require('../src/shared/droits');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

eq([D.compte('CEA\\AB123456'), D.compte('ab123456@cea.fr'), D.compte('  Ab123456 ')], ['ab123456', 'ab123456', 'ab123456'], 'compte Windows normalisé (domaine retiré, minuscules)');
ok(D.valide('ab123456') && !D.valide('a b') && !D.valide(''), 'contrôle du compte');
const G = [{ compte: 'AB123456' }];
eq([D.role('cea\\ab123456', G, false), D.role('cd789', G, false), D.role('cd789', G, true), D.role('', G, false)], ['gestionnaire', 'utilisateur', 'administrateur', 'utilisateur'], 'rôles : nommé, par défaut, mode administrateur');

/* écrans */
const E = (r, e, t) => D.ecran(r, e, t);
eq(['home', 'traitement', 'historique', 'referentiel', 'etalonnage'].map(e => E('utilisateur', e)), [true, true, true, false, false], 'utilisateur : traitement et historique seulement');
eq(['referentiel', 'etalonnage'].map(e => E('gestionnaire', e)), [true, true], 'gestionnaire : référentiel et étalonnage');
eq([E('gestionnaire', 'config', 'maj'), E('gestionnaire', 'config', 'dossiers'), E('gestionnaire', 'config', 'droits'), E('utilisateur', 'config', 'maj')], [true, false, false, false], 'configuration : gestionnaire limité à Mise à jour');
ok(['dossiers', 'droits', 'test', 'maj', 'histo'].every(t => E('administrateur', 'config', t)), 'administrateur : tous les onglets');

/* actions */
eq(['referentiel:modifier', 'etalonnage:modifier', 'maj:installer', 'adresse-sara:modifier'].map(a => D.peut('gestionnaire', a)), [true, true, true, true], 'gestionnaire : modifications du référentiel, étalonnage, mise à jour');
eq(['referentiel:supprimer', 'droits:modifier', 'reglages:modifier', 'test:gerer'].map(a => D.peut('gestionnaire', a)), [false, false, false, false], 'gestionnaire : ni suppression, ni droits, ni réglages');
ok(!D.peut('utilisateur', 'referentiel:modifier') && D.peut('administrateur', 'referentiel:supprimer') && D.peut('administrateur', 'droits:modifier'), 'utilisateur sans écriture ; administrateur complet');
ok(!D.peut('gestionnaire', 'action-inconnue'), 'action inconnue : administrateur requis');

/* liste */
const l = D.nettoyer([{ compte: 'CEA\\ZZ1' }, { compte: 'ab123456', nom: ' Jean Dupont ' }, { compte: 'zz1' }, { compte: 'pas valide!' }, { compte: '' }]);
eq(l.liste.map(g => [g.compte, g.nom]), [['ab123456', 'Jean Dupont'], ['zz1', '']], 'liste : normalisée, sans doublon, triée');
eq(l.erreurs, ['compte invalide : pas valide!'], 'liste : compte invalide signalé');
console.log(`✓ ${n} vérifications réussies (droits)`);
