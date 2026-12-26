/* Envoi des rapports par un serveur SMTP avec le compte d'une boîte commune (au lieu de l'Outlook de la session Windows).
   - Réglages dans la base (paramètre « smtp »), modifiables par l'administrateur seul.
   - Mot de passe du compte commun chiffré dans la base (AES-256-GCM). La clé est dérivée d'une constante du programme et
     d'un sel aléatoire : cela empêche la lecture directe dans la base ou l'historique, mais ce n'est pas un coffre-fort
     (toute personne disposant de la base et du code pourrait le déchiffrer). Utiliser un compte dédié, limité à l'envoi.
   - Le mot de passe ne repasse jamais vers l'interface, l'historique ni le journal.
   - Certificats : ceux du programme + ceux du magasin Windows (autorité interne de l'entreprise), vérification toujours active. */
'use strict';
const crypto = require('crypto');
const tls = require('tls');

const DEFAUT = { hote: '', port: 587, securite: 'starttls', utilisateur: '', expediteur: '', nomExpediteur: 'APA Comptage', adresseTest: '', mdp: null };
const SECURITES = ['starttls', 'ssl', 'aucune'];

const cle = sel => crypto.scryptSync('apa-comptage-smtp\u0000v1', 'apa-smtp:' + sel, 32);
function chiffrerMdp(mdp) {
  const sel = crypto.randomBytes(16).toString('hex'), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cle(sel), iv);
  const data = Buffer.concat([c.update(String(mdp), 'utf8'), c.final()]);
  return { sel, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function dechiffrerMdp(e) {
  if (!e) return '';
  const d = crypto.createDecipheriv('aes-256-gcm', cle(e.sel), Buffer.from(e.iv, 'base64'));
  d.setAuthTag(Buffer.from(e.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8');
}

/* réglages complets, et version sans secret pour l'interface */
const complet = v => Object.assign({}, DEFAUT, v || {});
function public_(v) { const c = complet(v); const o = Object.assign({}, c, { mdpEnregistre: !!c.mdp }); delete o.mdp; return o; }
/* contrôle des réglages ; renvoie la liste des problèmes */
function controler(c, { pourEnvoi = true } = {}) {
  const pb = [], emailOk = e => /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[a-z]{2,}$/i.test(String(e || '').trim());
  if (!c.hote || !/^[a-z0-9.-]+$/i.test(c.hote)) pb.push('serveur SMTP manquant ou invalide');
  if (!(Number.isInteger(+c.port) && +c.port > 0 && +c.port < 65536)) pb.push('port invalide');
  if (!SECURITES.includes(c.securite)) pb.push('sécurité inconnue');
  if (!emailOk(c.expediteur)) pb.push('adresse de la boîte commune (expéditeur) invalide');
  if (c.adresseTest && !emailOk(c.adresseTest)) pb.push('adresse de test invalide');
  if (pourEnvoi && c.utilisateur && !c.mdp) pb.push('mot de passe du compte non enregistré');
  return pb;
}

function autorites() {
  try { const a = tls.getCACertificates('default'), s = tls.getCACertificates('system'); return [...new Set(a.concat(s))]; }
  catch (e) { return undefined; }   // Node sans magasin système : certificats du programme seulement
}
function transport(c) {
  const o = { host: c.hote, port: +c.port, secure: c.securite === 'ssl', requireTLS: c.securite === 'starttls', ignoreTLS: c.securite === 'aucune',
    connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 60000, tls: { servername: c.hote, minVersion: 'TLSv1.2' } };
  const ca = autorites(); if (ca) o.tls.ca = ca;
  if (c._tlsTest) Object.assign(o.tls, c._tlsTest);   // tests uniquement : autorité du serveur de test
  if (c.utilisateur) o.auth = { user: c.utilisateur, pass: dechiffrerMdp(c.mdp) };
  return o;
}

/* msg : { to, subject, html, pieces[] } (mail.js : message) */
async function envoyer(msg, v, nodemailer = require('nodemailer')) {
  const c = complet(v), pb = controler(c);
  if (pb.length) return { ok: false, msg: 'SMTP : ' + pb.join(', ') };
  if (!msg.to) return { ok: false, msg: 'aucun destinataire' };
  const t = nodemailer.createTransport(transport(c));
  try {
    const nom = String(c.nomExpediteur || '').replace(/["\r\n]/g, '').trim();
    const r = await t.sendMail({ from: nom ? { name: nom, address: c.expediteur } : c.expediteur, to: msg.to.split(/;\s*/).filter(Boolean), subject: msg.subject, html: msg.html,
      attachments: (msg.pieces || []).map(p => ({ path: p })) });
    return { ok: true, msg: `envoyé par ${c.expediteur}`, id: r.messageId };
  } catch (e) {
    const m = String(e && (e.response || e.message) || e).replace(/\s+/g, ' ').slice(0, 300);
    const t_ = ((e && e.code) || '') + ' ' + m;
    const code = e && e.code === 'EAUTH' ? 'identifiant ou mot de passe refusé par le serveur'
      : /CERT|SELF.SIGNED|UNABLE_TO_VERIFY|self-signed|certificate/i.test(t_) ? 'certificat du serveur non reconnu'
      : /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ESOCKET|ECONNECTION|EDNS/.test(t_) ? 'serveur injoignable' : '';
    return { ok: false, msg: 'SMTP : ' + (code ? code + ' — ' : '') + m };
  } finally { t.close(); }
}

module.exports = { DEFAUT, SECURITES, chiffrerMdp, dechiffrerMdp, complet, public: public_, controler, transport, envoyer };
