/* Tests de la signature des droits : clé protégée par le mot de passe, liste signée, liste ou clé altérées */
'use strict';
const assert = require('assert');
const K = require('../src/main/cles');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

const cle = K.creerCle('motdepasse1');
ok(cle.pub && cle.priv.data && !JSON.stringify(cle).includes('motdepasse1'), 'clé créée ; clé privée chiffrée');
const priv = K.ouvrirCle(cle, 'motdepasse1');
assert.throws(() => K.ouvrirCle(cle, 'mauvais'), 'mot de passe faux refusé'); n++;
const L = [{ compte: 'ab123456', nom: 'Jean Dupont', ajoute_le: '2026-12-24T10:00:00Z', par: 'admin' }, { compte: 'cd789', nom: '', ajoute_le: '2026-12-24T10:00:00Z', par: 'admin' }];
const sig = K.signer(L, priv);
ok(K.verifier(L, sig, cle.pub) && K.verifier(L.slice().reverse(), sig, cle.pub), 'liste signée vérifiée (ordre indifférent)');
ok(!K.verifier(L.concat([{ compte: 'pirate' }]), sig, cle.pub), 'compte ajouté hors de l\'application : refusé');
ok(!K.verifier([Object.assign({}, L[0], { compte: 'pirate' }), L[1]], sig, cle.pub), 'compte modifié : refusé');
ok(!K.verifier(L, sig, K.creerCle('x').pub) && !K.verifier(L, '', cle.pub) && !K.verifier(L, 'abc', 'xyz'), 'autre clé, signature vide ou invalide : refusé');
// changement de mot de passe : même clé, rechiffrée
const cle2 = { pub: cle.pub, priv: K.chiffrer(priv, 'nouveau-mdp') };
ok(K.verifier(L, K.signer(L, K.ouvrirCle(cle2, 'nouveau-mdp')), cle.pub), 'mot de passe changé : même clé, signatures toujours valides');
assert.throws(() => K.ouvrirCle(cle2, 'motdepasse1')); n++;

/* liste reconnue sur un poste */
const adminMdp = { sel: 's', hash: 'h', cle };
const E = K.empreinte(cle.pub);
eq(K.listeReconnue({ droits: { gestionnaires: L, signature: sig }, adminMdp, epingle: E }).etat, 'signee', 'liste signée : reconnue');
eq(K.listeReconnue({ droits: { gestionnaires: L, signature: sig }, adminMdp, epingle: null }).liste.length, 2, 'poste neuf (aucune empreinte retenue) : reconnue');
const pirate = K.listeReconnue({ droits: { gestionnaires: L.concat([{ compte: 'pirate' }]), signature: sig }, adminMdp, epingle: E });
eq([pirate.etat, pirate.liste, pirate.brute.length], ['non-signee', [], 3], 'liste modifiée : aucun gestionnaire, liste brute montrée à l\'administrateur');
eq(K.listeReconnue({ droits: { gestionnaires: L }, adminMdp, epingle: E }).etat, 'non-signee', 'liste sans signature (version 1.0.4) : à réenregistrer');
// clé remplacée dans la base avec une liste « signée » par un tiers
const autre = K.creerCle('tiers'), sigTiers = K.signer(L.concat([{ compte: 'pirate' }]), K.ouvrirCle(autre, 'tiers'));
eq(K.listeReconnue({ droits: { gestionnaires: L.concat([{ compte: 'pirate' }]), signature: sigTiers }, adminMdp: { cle: autre }, epingle: E }).etat, 'cle-inconnue', 'clé remplacée dans la base : refusée par les postes qui connaissent l\'ancienne');
eq(K.listeReconnue({ droits: null, adminMdp, epingle: E }).etat, 'aucune', 'aucune liste');
eq(K.listeReconnue({ droits: { gestionnaires: L, signature: sig }, adminMdp: { sel: 's', hash: 'h' }, epingle: null }).etat, 'sans-cle', 'pas encore de clé (mot de passe défini en 1.0.4)');
console.log(`✓ ${n} vérifications réussies (signature des droits)`);
