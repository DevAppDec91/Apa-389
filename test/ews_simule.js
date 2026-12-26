/* Serveur Exchange EWS simulé pour les tests : CreateItem / CreateAttachment / SendItem, authentification Basic ou NTLM.
   NTLM : échange complet négociation → défi → réponse sur la même connexion ; le compte (domaine\identifiant) est lu
   dans la réponse du client. Le mot de passe NTLM n'est pas recalculé (le test Basic vérifie le mot de passe). */
'use strict';
const http = require('http');
const crypto = require('crypto');

const u16 = s => Buffer.from(s, 'utf16le');
function defiNtlm() {
  const cible = u16('TEST');
  const av = Buffer.concat([Buffer.from([2, 0]), Buffer.from([8, 0]), cible, Buffer.from([1, 0]), Buffer.from([6, 0]), u16('SRV'),
    Buffer.from([7, 0, 8, 0]), Buffer.alloc(8), Buffer.from([0, 0, 0, 0])]);
  const h = Buffer.alloc(56); h.write('NTLMSSP\0', 0, 'latin1'); h.writeUInt32LE(2, 8);
  h.writeUInt16LE(cible.length, 12); h.writeUInt16LE(cible.length, 14); h.writeUInt32LE(56, 16);
  h.writeUInt32LE((0x1 | 0x4 | 0x200 | 0x8000 | 0x10000 | 0x80000 | 0x800000 | 0x2000000 | 0x20000000 | 0x80000000) >>> 0, 20);
  crypto.randomBytes(8).copy(h, 24);
  h.writeUInt16LE(av.length, 40); h.writeUInt16LE(av.length, 42); h.writeUInt32LE(56 + cible.length, 44);
  h.writeUInt8(10, 48); h.writeUInt16LE(19041, 50); h.writeUInt8(15, 55);
  return Buffer.concat([h, cible, av]).toString('base64');
}
function lireType3(b) {
  const champ = o => { const l = b.readUInt16LE(o), off = b.readUInt32LE(o + 4); return b.subarray(off, off + l).toString('utf16le'); };
  return { domaine: champ(28), utilisateur: champ(36) };
}
const rep = (corps) => `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${corps}</s:Body></s:Envelope>`;
const ok = (op, inner) => rep(`<m:${op}Response xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><m:ResponseMessages><m:${op}ResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode>${inner}</m:${op}ResponseMessage></m:ResponseMessages></m:${op}Response>`);
const erreur = (op, code, texte) => rep(`<m:${op}Response xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"><m:ResponseMessages><m:${op}ResponseMessage ResponseClass="Error"><m:MessageText>${texte}</m:MessageText><m:ResponseCode>${code}</m:ResponseCode></m:${op}ResponseMessage></m:ResponseMessages></m:${op}Response>`);
const balise = (x, n) => { const m = new RegExp(`<t:${n}>([\\s\\S]*?)</t:${n}>`).exec(x); return m ? m[1] : ''; };
const dex = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/* opts : { auth: 'basic'|'ntlm', utilisateur, mdp, domaine?, boites: [adresses autorisées en expéditeur] } */
function demarrer(opts) {
  const envoyes = [], brouillons = new Map(), journal = [];
  const authSock = new WeakMap();
  const srv = http.createServer((req, res) => {
    let corps = ''; req.setEncoding('utf8'); req.on('data', d => { corps += d; });
    req.on('end', () => {
      const a = req.headers.authorization || '', sock = req.socket;
      const refus = (h) => { res.writeHead(401, Object.assign({ 'Content-Length': 0 }, h)); res.end(); };
      if (opts.auth === 'basic') {
        if (!/^Basic /.test(a)) return refus({ 'WWW-Authenticate': 'Basic realm="ews"' });
        const [u, ...p] = Buffer.from(a.slice(6), 'base64').toString().split(':');
        if (u !== opts.utilisateur || p.join(':') !== opts.mdp) { journal.push('refus ' + u); return refus({ 'WWW-Authenticate': 'Basic realm="ews"' }); }
        authSock.set(sock, u);
      } else if (!authSock.get(sock)) {
        if (!/^NTLM /.test(a)) return refus({ 'WWW-Authenticate': 'NTLM' });
        const b = Buffer.from(a.slice(5), 'base64'), type = b.readUInt32LE(8);
        if (type === 1) return refus({ 'WWW-Authenticate': 'NTLM ' + defiNtlm() });
        const t3 = lireType3(b), qui = (t3.domaine ? t3.domaine + '\\' : '') + t3.utilisateur;
        journal.push('ntlm ' + qui);
        if (qui.toLowerCase() !== opts.utilisateur.toLowerCase()) return refus({ 'WWW-Authenticate': 'NTLM' });
        authSock.set(sock, qui);
      }
      const r = (x) => { res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' }); res.end(x); };
      if (!/<t:RequestServerVersion Version="Exchange2010_SP2"\/>/.test(corps)) return r(rep('<s:Fault><faultcode>s:Client</faultcode><faultstring>version manquante</faultstring></s:Fault>'));
      if (/<m:CreateItem /.test(corps)) {
        const de = (/<t:From><t:Mailbox><t:EmailAddress>([^<]+)</.exec(corps) || [])[1];
        if (!opts.boites.includes(de)) return r(erreur('CreateItem', 'ErrorSendAsDenied', 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.'));
        const m = { de, objet: dex(balise(corps, 'Subject')), html: dex(balise(corps, 'Body').replace(/^<t:Body[^>]*>/, '')), a: [...balise(corps, 'ToRecipients').matchAll(/<t:EmailAddress>([^<]+)</g)].map(x => x[1]),
          pieces: [], compte: authSock.get(sock), dossier: (/<m:SavedItemFolderId><t:DistinguishedFolderId Id="(\w+)"/.exec(corps) || [])[1] };
        const html = /<t:Body BodyType="HTML">([\s\S]*?)<\/t:Body>/.exec(corps); if (html) m.html = dex(html[1]);
        if (/MessageDisposition="SendAndSaveCopy"/.test(corps)) { envoyes.push(m); return r(ok('CreateItem', '<m:Items/>')); }
        const id = 'AAMk' + crypto.randomBytes(6).toString('hex'); brouillons.set(id, m);
        return r(ok('CreateItem', `<m:Items><t:Message><t:ItemId Id="${id}" ChangeKey="CQ1"/></t:Message></m:Items>`));
      }
      if (/<m:CreateAttachment>/.test(corps)) {
        const id = /<m:ParentItemId Id="([^"]+)" ChangeKey="CQ1"/.exec(corps), m = id && brouillons.get(id[1]);
        if (!m) return r(erreur('CreateAttachment', 'ErrorItemNotFound', 'introuvable'));
        for (const p of corps.matchAll(/<t:FileAttachment><t:Name>([^<]*)<\/t:Name><t:Content>([^<]*)<\/t:Content>/g)) m.pieces.push({ nom: dex(p[1]), contenu: Buffer.from(p[2], 'base64') });
        return r(ok('CreateAttachment', `<m:Attachments><t:FileAttachment><t:AttachmentId Id="att1" RootItemId="${id[1]}" RootItemChangeKey="CQ2"/></t:FileAttachment></m:Attachments>`));
      }
      if (/<m:SendItem /.test(corps)) {
        const id = /<t:ItemId Id="([^"]+)" ChangeKey="CQ2"\/>/.exec(corps), m = id && brouillons.get(id[1]);
        if (!m) return r(erreur('SendItem', 'ErrorStaleObject', 'clé de modification périmée'));
        brouillons.delete(id[1]); m.dossier = (/<m:SavedItemFolderId><t:DistinguishedFolderId Id="(\w+)"/.exec(corps) || [])[1]; envoyes.push(m);
        return r(ok('SendItem', ''));
      }
      r(rep('<s:Fault><faultcode>s:Client</faultcode><faultstring>opération inconnue</faultstring></s:Fault>'));
    });
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res({ srv, envoyes, journal, port: srv.address().port, url: `http://127.0.0.1:${srv.address().port}/EWS/Exchange.asmx`, fermer: () => new Promise(r => srv.close(r)) })));
}
module.exports = { demarrer };
