/* Signature de la liste des gestionnaires par l'administrateur.
   - Une paire de clés Ed25519 est créée avec le mot de passe administrateur. La clé publique est stockée en clair dans la base
     (paramètre admin_mdp.cle.pub) ; la clé privée y est stockée chiffrée (AES-256-GCM, clé dérivée du mot de passe par PBKDF2).
   - Seul l'administrateur, mot de passe saisi, peut donc signer la liste ; chaque poste la vérifie avec la clé publique.
   - Une liste modifiée hors de l'application (base SQLite ou droits.json) n'est plus signée : aucun gestionnaire n'est reconnu.
   - Chaque poste retient l'empreinte de la clé publique vue la première fois (config.json) : une clé remplacée dans la base
     est signalée et la liste refusée jusqu'à ce qu'un administrateur l'accepte sur ce poste.
   Limite : un utilisateur qui maîtrise le format pourrait remplacer à la fois la clé et la liste sur son propre poste ;
   la protection complète passe par les droits du partage réseau (modification réservée aux administrateurs). */
'use strict';
const crypto = require('crypto');

const ITER = 200000;
const derive = (mdp, sel) => crypto.pbkdf2Sync(String(mdp), 'apa-cle:' + sel, ITER, 32, 'sha256');

function creerCle(mdp) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: chiffrer(privateKey, mdp) };
}
function chiffrer(privateKey, mdp) {
  const sel = crypto.randomBytes(16).toString('hex'), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(mdp, sel), iv);
  const data = Buffer.concat([c.update(privateKey.export({ type: 'pkcs8', format: 'der' })), c.final()]);
  return { sel, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
/* clé privée (KeyObject) ; erreur si le mot de passe est faux ou la clé altérée */
function ouvrirCle(cle, mdp) {
  const p = cle.priv, d = crypto.createDecipheriv('aes-256-gcm', derive(mdp, p.sel), Buffer.from(p.iv, 'base64'));
  d.setAuthTag(Buffer.from(p.tag, 'base64'));
  const der = Buffer.concat([d.update(Buffer.from(p.data, 'base64')), d.final()]);
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}
const empreinte = pub => crypto.createHash('sha256').update(String(pub || '')).digest('hex').slice(0, 16);

/* texte signé : la liste, dans un ordre et une forme fixes */
function canonique(liste) {
  const L = (liste || []).map(g => [String(g.compte || ''), String(g.nom || ''), String(g.ajoute_le || ''), String(g.par || '')]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return Buffer.from('apa-comptage-droits\n' + JSON.stringify(L));
}
const signer = (liste, privateKey) => crypto.sign(null, canonique(liste), privateKey).toString('base64');
function verifier(liste, signature, pub) {
  try { return !!signature && !!pub && crypto.verify(null, canonique(liste), crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(signature, 'base64')); }
  catch (e) { return false; }
}

/* Liste des gestionnaires reconnue sur ce poste.
   droits = paramètre « droits » (ou copie locale), adminMdp = paramètre « admin_mdp », epingle = empreinte retenue par ce poste.
   Renvoie { liste, etat, brute } ; etat : 'signee' | 'aucune' | 'sans-cle' | 'non-signee' | 'cle-inconnue'. */
function listeReconnue({ droits, adminMdp, epingle }) {
  const brute = droits && Array.isArray(droits.gestionnaires) ? droits.gestionnaires : [];
  if (!droits) return { liste: [], etat: 'aucune', brute };
  const pub = adminMdp && adminMdp.cle && adminMdp.cle.pub;
  if (!pub) return { liste: [], etat: 'sans-cle', brute };
  if (epingle && epingle !== empreinte(pub)) return { liste: [], etat: 'cle-inconnue', brute };
  if (!verifier(brute, droits.signature, pub)) return { liste: [], etat: 'non-signee', brute };
  return { liste: brute, etat: 'signee', brute };
}

module.exports = { creerCle, chiffrer, ouvrirCle, empreinte, canonique, signer, verifier, listeReconnue };
