/* Envoi des rapports par la boîte commune d'un serveur Exchange de l'entreprise, via EWS (Exchange Web Services).
   - Le compte de la boîte commune (identifiant + mot de passe) ouvre la session EWS : le message part de la boîte commune
     et sa copie est rangée dans ses « Éléments envoyés », quel que soit le compte Windows ouvert. Outlook n'est pas utilisé.
   - Ce module ne fait que construire et lire les messages SOAP ; le transport HTTP (authentification NTLM/Negotiate/Basic,
     certificats du magasin Windows) est fourni par l'appelant : main.js utilise le réseau de Chromium (Electron net).
   - Mot de passe chiffré dans la base (AES-256-GCM). La clé est dérivée d'une constante du programme et d'un sel aléatoire :
     cela empêche la lecture directe dans la base ou l'historique, mais ce n'est pas un coffre-fort (toute personne disposant
     de la base et du code pourrait le déchiffrer). Utiliser un compte dédié, et protéger le partage de la base. */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAUT = { url: '', utilisateur: '', expediteur: '', adresseTest: '', mdp: null };

/* ---------- mot de passe ---------- */
const cle = sel => crypto.scryptSync('apa-comptage-messagerie\u0000v1', 'apa-ews:' + sel, 32);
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

/* ---------- réglages ---------- */
const complet = v => Object.assign({}, DEFAUT, v || {});
function public_(v) { const c = complet(v); const o = Object.assign({}, c, { mdpEnregistre: !!c.mdp }); delete o.mdp; return o; }
const emailOk = e => /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[a-z]{2,}$/i.test(String(e || '').trim());
/* adresse EWS : https obligatoire (le mot de passe y circule), sauf sur la machine elle-même (tests) */
function urlOk(u) {
  try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)); }
  catch (e) { return false; }
}
/* « serveur » ou « https://serveur » → adresse EWS complète */
function normUrl(u) {
  u = String(u || '').trim(); if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); if (x.pathname === '/' || x.pathname === '') x.pathname = '/EWS/Exchange.asmx'; return x.toString(); } catch (e) { return u; }
}
function controler(c, { pourEnvoi = true } = {}) {
  const pb = [];
  if (!urlOk(c.url)) pb.push('adresse EWS manquante ou invalide (https://serveur/EWS/Exchange.asmx)');
  if (!emailOk(c.expediteur)) pb.push('adresse de la boîte commune invalide');
  if (c.adresseTest && !emailOk(c.adresseTest)) pb.push('adresse de test invalide');
  if (!String(c.utilisateur || '').trim()) pb.push('identifiant du compte manquant');
  if (pourEnvoi && !c.mdp) pb.push('mot de passe du compte non enregistré');
  return pb;
}

/* ---------- messages SOAP ---------- */
const xe = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const enveloppe = corps => `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
<soap:Header><t:RequestServerVersion Version="Exchange2010_SP2"/></soap:Header>
<soap:Body>${corps}</soap:Body></soap:Envelope>`;
const dossier = (id, boite) => `<t:DistinguishedFolderId Id="${id}"><t:Mailbox><t:EmailAddress>${xe(boite)}</t:EmailAddress></t:Mailbox></t:DistinguishedFolderId>`;
const adresses = l => l.map(a => `<t:Mailbox><t:EmailAddress>${xe(a)}</t:EmailAddress></t:Mailbox>`).join('');

/* message enregistré dans les Brouillons de la boîte commune (avec pièces jointes) ou envoyé directement (sans) */
function creer(msg, boite, envoyerDirect) {
  return enveloppe(`<m:CreateItem MessageDisposition="${envoyerDirect ? 'SendAndSaveCopy' : 'SaveOnly'}">
<m:SavedItemFolderId>${dossier(envoyerDirect ? 'sentitems' : 'drafts', boite)}</m:SavedItemFolderId>
<m:Items><t:Message><t:Subject>${xe(msg.subject)}</t:Subject><t:Body BodyType="HTML">${xe(msg.html)}</t:Body>
<t:ToRecipients>${adresses(msg.dest)}</t:ToRecipients>
<t:From><t:Mailbox><t:EmailAddress>${xe(boite)}</t:EmailAddress></t:Mailbox></t:From></t:Message></m:Items></m:CreateItem>`);
}
const joindre = (id, cleChg, pieces) => enveloppe(`<m:CreateAttachment><m:ParentItemId Id="${xe(id)}" ChangeKey="${xe(cleChg)}"/><m:Attachments>${
  pieces.map(p => `<t:FileAttachment><t:Name>${xe(p.nom)}</t:Name><t:Content>${p.contenu.toString('base64')}</t:Content></t:FileAttachment>`).join('')}</m:Attachments></m:CreateAttachment>`);
const expedier = (id, cleChg, boite) => enveloppe(`<m:SendItem SaveItemToFolder="true"><m:ItemIds><t:ItemId Id="${xe(id)}" ChangeKey="${xe(cleChg)}"/></m:ItemIds>
<m:SavedItemFolderId>${dossier('sentitems', boite)}</m:SavedItemFolderId></m:SendItem>`);

/* ---------- lecture des réponses ---------- */
const dex = s => String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, c) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[c.toLowerCase()] ??
  String.fromCodePoint(c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10))));
const balise = (xml, nom) => { const m = new RegExp(`<(?:[\\w]+:)?${nom}\\b[^>]*>([\\s\\S]*?)</(?:[\\w]+:)?${nom}>`).exec(xml); return m ? dex(m[1].trim()) : ''; };
/* {ok, code, texte, id, cle} pour la première réponse de l'opération */
function lire(xml) {
  const faute = balise(xml, 'faultstring');
  if (faute) return { ok: false, code: 'Fault', texte: faute };
  const m = /ResponseClass="(\w+)"/.exec(xml);
  if (!m) return { ok: false, code: 'Inattendu', texte: 'réponse non reconnue du serveur' };
  const id = /<(?:\w+:)?(?:ItemId|AttachmentId)\b[^>]*?\bRootItemId="([^"]+)"[^>]*?\bRootItemChangeKey="([^"]+)"/.exec(xml) || /<(?:\w+:)?ItemId\b[^>]*?\bId="([^"]+)"[^>]*?\bChangeKey="([^"]+)"/.exec(xml);
  return { ok: m[1] === 'Success' || m[1] === 'Warning', code: balise(xml, 'ResponseCode'), texte: balise(xml, 'MessageText'), id: id && dex(id[1]), cle: id && dex(id[2]) };
}

/* message clair pour l'utilisateur, à partir d'une erreur de transport ou d'une réponse EWS */
function libelle(r) {
  const t = `${r.code || ''} ${r.texte || ''} ${r.err || ''}`;
  if (r.status === 401 || /AUTH|ErrorAccessDenied|Unauthorized/i.test(t)) return 'identifiant ou mot de passe refusé par Exchange';
  if (/ErrorSendAsDenied/.test(t)) return 'ce compte n\'a pas le droit d\'envoyer au nom de la boîte commune';
  if (/ErrorNonExistentMailbox|ErrorInvalidSmtpAddress/.test(t)) return 'boîte commune introuvable sur le serveur';
  if (/CERT/i.test(t)) return 'certificat du serveur non reconnu par Windows';
  if (/NAME_NOT_RESOLVED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|TIMED_OUT|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/.test(t)) return 'serveur Exchange injoignable';
  if (r.status === 404) return 'adresse EWS introuvable sur ce serveur (vérifier …/EWS/Exchange.asmx)';
  if (/ErrorMessageSizeExceeded/.test(t)) return 'message trop volumineux pour le serveur';
  return '';
}

/* requete(xml) → Promise<{status, body}> ; rejet {code|message} si le serveur ne répond pas */
async function appeler(requete, xml) {
  let r;
  try { r = await requete(xml); }
  catch (e) { const err = String((e && (e.code || e.message)) || e); return { ok: false, err, msg: libelle({ err }) || err }; }
  if (r.status === 401 || r.status === 403) return { ok: false, status: r.status, msg: libelle({ status: 401 }) };
  const l = /<(?:\w+:)?Envelope\b/.test(r.body || '') ? lire(r.body) : { ok: false, code: 'HTTP ' + r.status, texte: String(r.body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160) };
  if (r.status >= 300 && l.ok) l.ok = false;
  l.status = r.status;
  if (!l.ok) l.msg = libelle(l) || [l.code, l.texte].filter(Boolean).join(' — ') || 'HTTP ' + r.status;
  return l;
}

/* msg : { to, subject, html, pieces[] } (mail.js : message). Une seule requête sans pièce jointe, trois avec. */
async function envoyer(msg, v, requete) {
  const c = complet(v), pb = controler(c);
  if (pb.length) return { ok: false, msg: 'Exchange : ' + pb.join(', ') };
  const dest = String(msg.to || '').split(/[;,]\s*/).map(s => s.trim()).filter(Boolean);
  if (!dest.length) return { ok: false, msg: 'aucun destinataire' };
  let pieces;
  try { pieces = (msg.pieces || []).map(p => ({ nom: path.basename(p), contenu: fs.readFileSync(p) })); }
  catch (e) { return { ok: false, msg: 'pièce jointe illisible : ' + e.message }; }
  const m = Object.assign({}, msg, { dest });
  const ko = r => ({ ok: false, msg: 'Exchange : ' + r.msg });
  if (!pieces.length) {
    const r = await appeler(requete, creer(m, c.expediteur, true));
    return r.ok ? { ok: true, msg: `envoyé par ${c.expediteur}` } : ko(r);
  }
  const a = await appeler(requete, creer(m, c.expediteur, false)); if (!a.ok) return ko(a);
  const b = await appeler(requete, joindre(a.id, a.cle, pieces)); if (!b.ok) return ko(b);
  const e = await appeler(requete, expedier(b.id || a.id, b.cle || a.cle, c.expediteur));
  return e.ok ? { ok: true, msg: `envoyé par ${c.expediteur}` } : ko(e);
}

module.exports = { DEFAUT, chiffrerMdp, dechiffrerMdp, complet, public: public_, controler, normUrl, urlOk, envoyer, lire, libelle, xe, creer, joindre, expedier };
