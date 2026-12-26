/* Tests de l'envoi par SMTP (compte commun) : serveur SMTP local de test, authentification, TLS, pièce jointe, erreurs */
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { SMTPServer } = require('smtp-server');
const S = require('../src/main/smtp');
const Mail = require('../src/main/mail');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

/* certificat de test auto-signé, fourni au client comme « autorité interne » */
function certificat() {
  const { execFileSync } = require('child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-smtp-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(d, 'k.pem'), '-out', path.join(d, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(d, 'k.pem')), cert: fs.readFileSync(path.join(d, 'c.pem')), dir: d };
}

(async () => {
  /* mot de passe chiffré */
  const e = S.chiffrerMdp('Secret-Commun!');
  ok(!JSON.stringify(e).includes('Secret-Commun') && S.dechiffrerMdp(e) === 'Secret-Commun!', 'mot de passe chiffré puis déchiffré');
  ok(JSON.stringify(S.chiffrerMdp('x')) !== JSON.stringify(S.chiffrerMdp('x')), 'chiffrement différent à chaque fois (sel aléatoire)');
  assert.throws(() => S.dechiffrerMdp(Object.assign({}, e, { data: Buffer.from('altéré').toString('base64') }))); n++;
  const pub = S.public({ hote: 'smtp.exemple.fr', mdp: e });
  ok(pub.mdpEnregistre && !('mdp' in pub) && !JSON.stringify(pub).includes(e.data), 'réglages pour l\'interface : sans le mot de passe');
  eq(S.controler(S.complet({ hote: 'smtp exemple', port: 0, expediteur: 'x', utilisateur: 'u' })).length, 4, 'réglages invalides signalés');

  /* serveur SMTP de test : STARTTLS + authentification */
  const C = certificat(), recus = [];
  const srv = new SMTPServer({ key: C.key, cert: C.cert, authMethods: ['PLAIN', 'LOGIN'], logger: false,
    onAuth(a, s, cb) { return a.username === 'apa.commun' && a.password === 'Secret-Commun!' ? cb(null, { user: a.username }) : cb(new Error('Invalid username or password')); },
    onData(stream, s, cb) { const ch = []; stream.on('data', d => ch.push(d)); stream.on('end', () => { recus.push({ from: s.envelope.mailFrom.address, to: s.envelope.rcptTo.map(r => r.address), user: s.user, tls: !!s.secure, data: Buffer.concat(ch).toString() }); cb(); }); } });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.server.address().port;
  const base = { hote: 'localhost', port, securite: 'starttls', utilisateur: 'apa.commun', mdp: S.chiffrerMdp('Secret-Commun!'), expediteur: 'apa.commun@exemple.fr', nomExpediteur: 'APA Comptage', _tlsTest: { ca: [C.cert] } };
  const pdf = path.join(C.dir, 'APA-definitif-INB 35-2026-S49.pdf'); fs.writeFileSync(pdf, '%PDF-1.4 test');
  const msg = Mail.message({ destinataires: ['jean.dupont@exemple.fr', 'paul.martin@exemple.fr'], pdf, nomFichier: path.basename(pdf), signature: 'X', joindre: true });

  let r = await S.envoyer(msg, base);
  ok(r.ok && /apa\.commun@exemple\.fr/.test(r.msg), 'envoi réussi : ' + r.msg);
  const m = recus[0];
  eq([m.from, m.to, m.user, m.tls], ['apa.commun@exemple.fr', ['jean.dupont@exemple.fr', 'paul.martin@exemple.fr'], 'apa.commun', true], 'expéditeur = boîte commune, deux destinataires, compte authentifié, TLS');
  ok(/From: APA Comptage <apa\.commun@exemple\.fr>/.test(m.data) && /Content-Disposition: attachment/.test(m.data) && /Mise =C3=A0 disposition|Mise à disposition|=\?UTF-8\?/.test(m.data), 'nom de l\'expéditeur, objet et pièce jointe');

  r = await S.envoyer(msg, Object.assign({}, base, { mdp: S.chiffrerMdp('faux') }));
  ok(!r.ok && /identifiant ou mot de passe refusé/.test(r.msg), 'mot de passe refusé : ' + r.msg);
  r = await S.envoyer(msg, Object.assign({}, base, { _tlsTest: undefined }));
  ok(!r.ok && /certificat du serveur non reconnu/.test(r.msg), 'certificat inconnu : refusé (vérification active) — ' + r.msg);
  r = await S.envoyer(msg, Object.assign({}, base, { port: 1 }));
  ok(!r.ok && /serveur injoignable/.test(r.msg), 'serveur injoignable : ' + r.msg);
  r = await S.envoyer(msg, Object.assign({}, base, { mdp: null }));
  ok(!r.ok && /mot de passe du compte non enregistré/.test(r.msg), 'mot de passe absent : pas de tentative');
  eq(recus.length, 1, 'aucun message parti lors des échecs');
  await new Promise(r2 => srv.close(r2));
  fs.rmSync(C.dir, { recursive: true, force: true });
  console.log(`✓ ${n} vérifications réussies (envoi SMTP)`);
})().catch(e => { console.error(e); process.exit(1); });
