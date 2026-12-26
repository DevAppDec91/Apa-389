/* Tests de l'envoi par la boîte commune Exchange (EWS) contre un serveur EWS simulé (authentification Basic) */
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const E = require('../src/main/ews');
const Mail = require('../src/main/mail');
const { demarrer } = require('./ews_simule');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

/* transport de test : HTTP + Basic (l'application utilise le réseau de Chromium, NTLM compris) */
const requeteBasic = (c, mdp) => xml => new Promise((res, rej) => {
  const u = new URL(c.url);
  const q = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', Authorization: 'Basic ' + Buffer.from(c.utilisateur + ':' + mdp).toString('base64') } },
    r => { let b = ''; r.setEncoding('utf8'); r.on('data', d => { b += d; }); r.on('end', () => res({ status: r.statusCode, body: b })); });
  q.on('error', rej); q.end(xml);
});

(async () => {
  /* mot de passe chiffré, réglages */
  const e = E.chiffrerMdp('Secret-Commun!');
  ok(!JSON.stringify(e).includes('Secret-Commun') && E.dechiffrerMdp(e) === 'Secret-Commun!', 'mot de passe chiffré puis déchiffré');
  ok(JSON.stringify(E.chiffrerMdp('x')) !== JSON.stringify(E.chiffrerMdp('x')), 'sel aléatoire');
  assert.throws(() => E.dechiffrerMdp(Object.assign({}, e, { data: Buffer.from('altéré').toString('base64') }))); n++;
  const pub = E.public({ url: 'https://mail.exemple.fr/EWS/Exchange.asmx', mdp: e });
  ok(pub.mdpEnregistre && !('mdp' in pub), 'réglages pour l\'interface : sans le mot de passe');
  eq(E.normUrl('mail.exemple.fr'), 'https://mail.exemple.fr/EWS/Exchange.asmx', 'adresse EWS complétée');
  eq(E.normUrl('https://mail.exemple.fr/ews/exchange.asmx'), 'https://mail.exemple.fr/ews/exchange.asmx', 'adresse EWS complète conservée');
  ok(!E.urlOk('http://mail.exemple.fr/EWS/Exchange.asmx') && E.urlOk('http://127.0.0.1:8080/EWS/Exchange.asmx'), 'http refusé sauf sur la machine elle-même');
  eq(E.controler(E.complet({ url: 'ftp://x', expediteur: 'x' })).length, 4, 'réglages invalides signalés');
  ok(E.xe('<a & "b">') === '&lt;a &amp; &quot;b&quot;&gt;', 'échappement XML');
  ok(/Subject>R&amp;D &lt;test&gt;</.test(E.creer({ subject: 'R&D <test>', html: '<p>x</p>', dest: ['a@exemple.fr'] }, 'b@exemple.fr', true)), 'objet échappé dans le message SOAP');
  eq(E.lire('<s:Envelope><m:X ResponseClass="Error"><m:MessageText>a &amp; b</m:MessageText><m:ResponseCode>ErrorSendAsDenied</m:ResponseCode></m:X></s:Envelope>'), { ok: false, code: 'ErrorSendAsDenied', texte: 'a & b', id: null, cle: null }, 'lecture d\'une erreur EWS');

  /* serveur simulé */
  const S = await demarrer({ auth: 'basic', utilisateur: 'EXEMPLE\\apa.commun', mdp: 'Secret-Commun!', boites: ['apa.commun@exemple.fr'] });
  const base = { url: S.url, utilisateur: 'EXEMPLE\\apa.commun', mdp: E.chiffrerMdp('Secret-Commun!'), expediteur: 'apa.commun@exemple.fr' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-ews-'));
  const pdf = path.join(dir, 'APA-definitif-INB 35-2026-S49.pdf'); fs.writeFileSync(pdf, '%PDF-1.4 test é');
  const env = (c, mdp = 'Secret-Commun!') => requeteBasic(c, mdp);

  // sans pièce jointe : une seule requête, copie dans les Éléments envoyés
  let m = Mail.message({ destinataires: ['jean.dupont@exemple.fr', 'paul.martin@exemple.fr'], pdf, nomFichier: path.basename(pdf), signature: 'S & co', joindre: false });
  let r = await E.envoyer(m, base, env(base));
  ok(r.ok && /apa\.commun@exemple\.fr/.test(r.msg), 'envoi sans pièce jointe : ' + r.msg);
  let x = S.envoyes[0];
  eq([x.de, x.a, x.dossier, x.pieces.length], ['apa.commun@exemple.fr', ['jean.dupont@exemple.fr', 'paul.martin@exemple.fr'], 'sentitems', 0], 'expéditeur = boîte commune, deux destinataires, copie dans Éléments envoyés');
  ok(x.objet === m.subject && x.html === m.html, 'objet et texte HTML transmis à l\'identique (accents, &, liens)');

  // avec pièce jointe : brouillon → pièce jointe → envoi
  m = Mail.message({ destinataires: ['jean.dupont@exemple.fr'], pdf, nomFichier: path.basename(pdf), signature: '', joindre: true });
  r = await E.envoyer(m, base, env(base));
  x = S.envoyes[1];
  ok(r.ok && x.pieces.length === 1 && x.pieces[0].nom === path.basename(pdf) && x.pieces[0].contenu.equals(fs.readFileSync(pdf)) && x.dossier === 'sentitems', 'envoi avec le PDF joint, contenu identique');

  // erreurs
  r = await E.envoyer(m, base, env(base, 'faux'));
  ok(!r.ok && /identifiant ou mot de passe refusé/.test(r.msg), 'mot de passe refusé : ' + r.msg);
  r = await E.envoyer(m, Object.assign({}, base, { expediteur: 'autre@exemple.fr' }), env(base));
  ok(!r.ok && /pas le droit d'envoyer au nom de la boîte commune/.test(r.msg), 'droit d\'envoi refusé : ' + r.msg);
  const coupe = Object.assign({}, base, { url: 'http://127.0.0.1:1/EWS/Exchange.asmx' });
  r = await E.envoyer(m, coupe, env(coupe));
  ok(!r.ok && /injoignable/.test(r.msg), 'serveur injoignable : ' + r.msg);
  r = await E.envoyer(m, Object.assign({}, base, { mdp: null }), env(base));
  ok(!r.ok && /mot de passe du compte non enregistré/.test(r.msg), 'mot de passe absent : pas de tentative');
  r = await E.envoyer(Object.assign({}, m, { pieces: [path.join(dir, 'absent.pdf')] }), base, env(base));
  ok(!r.ok && /pièce jointe illisible/.test(r.msg), 'pièce jointe manquante signalée');
  r = await E.envoyer({ to: 'a@exemple.fr', subject: 's', html: 'h' }, base, async () => ({ status: 404, body: '<html>Not found</html>' }));
  ok(!r.ok && /adresse EWS introuvable/.test(r.msg), 'adresse EWS erronée (404) signalée');
  eq(S.envoyes.length, 2, 'aucun message parti lors des échecs');
  await S.fermer(); fs.rmSync(dir, { recursive: true, force: true });
  console.log(`✓ ${n} vérifications réussies (envoi Exchange EWS)`);
})().catch(e => { console.error(e); process.exit(1); });
