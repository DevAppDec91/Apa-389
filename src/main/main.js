'use strict';
/* APA Comptage : traitement des comptages des aérosols prélevés sur filtre (APA) mesurés sur les LB5500,
   remplaçant du classeur APA-V3.xlsm. Même architecture que SPRE Terrain : application portable, données à côté
   du programme, base SQLite locale synchronisée avec une base réseau, mise à jour signée par app.asar. */
const { app, BrowserWindow, ipcMain, protocol, net, session, dialog, shell, Menu, screen, utilityProcess } = require('electron');
if (!app.requestSingleInstanceLock()) { app.exit(0); process.exit(0); }
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { Store, uuid } = require('./db');
const seed = require('./seed');
const maj = require('./updater');
const Trt = require('./traitement');
const MT = require('./modetest');
const Cles = require('./cles');
const Mail = require('./mail');
const Ews = require('./ews');
const Calc = require('../shared/calc');
const Droits = require('../shared/droits');
const Rapport = require('../shared/rapport');

const ROOT = path.join(__dirname, '..');           // src/
const UI = path.join(ROOT, 'renderer');
const SHARED = path.join(ROOT, 'shared');
const AIDE = path.join(ROOT, 'aide');

/* ---------- Dossier de données : à côté du programme s'il est modifiable, sinon profil utilisateur ---------- */
function pickDataDir() {
  if (process.env.APA_DATA_DIR) return process.env.APA_DATA_DIR;
  if (app.isPackaged) {
    const d = path.join(path.dirname(process.execPath), 'APA_Comptage_donnees');
    try { fs.mkdirSync(d, { recursive: true }); const t = path.join(d, '.ecriture'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); return d; } catch (e) { /* dossier protégé */ }
  }
  return path.join(app.getPath('userData'), 'donnees');
}
const DATA_DIR = pickDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const LOG_FILE = path.join(DATA_DIR, 'journal.log');

const DEFAULT_CONFIG = {
  deviceName: os.hostname(), deviceId: null,
  netDbPath: '',                 // ex. \\alba\spr\PARTAGES\...\APA\apa_comptage.sqlite
  syncIntervalSec: 60,
  fullscreen: false, zoom: 'auto',
  majSource: 'github', majDossier: '', majAuto: true,
  modeTest: false                // mode test : base et dossiers distincts (voir modetest.js)
};
let CONFIG = Object.assign({}, DEFAULT_CONFIG);
try { Object.assign(CONFIG, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))); } catch (e) { /* première ouverture */ }
if (!CONFIG.deviceId) CONFIG.deviceId = 'P-' + uuid().slice(0, 8);
function saveConfig() { fs.writeFileSync(CONFIG_FILE, JSON.stringify(CONFIG, null, 2)); }
saveConfig();

/* ---------- Journal ---------- */
const LOG = [];
function log(msg) {
  const line = new Date().toLocaleString('fr-FR') + ' · ' + msg;
  LOG.push(line); if (LOG.length > 300) LOG.shift();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 2 * 1048576) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    fs.appendFileSync(LOG_FILE, line + os.EOL);
  } catch (e) {}
  send('log', line);
}

/* ---------- Protocole app:// ---------- */
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
function inside(base, p) { const r = path.relative(base, p); return r && !r.startsWith('..') && !path.isAbsolute(r); }
function registerProtocol() {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (u.host === 'aide') {
      // pages de l'aide (affichage intégré quand le fichier .chm ne peut pas être ouvert) : HTML et CSS uniquement
      const b = path.join(AIDE, 'pages'), f = path.join(b, rel || 'index.html');
      if (!inside(b, f) || !/\.(html|css)$/.test(f) || !fs.existsSync(f)) return new Response('Introuvable', { status: 404 });
      return net.fetch(pathToFileURL(f).toString());
    }
    const base = u.host === 'ui' ? UI : u.host === 'shared' ? SHARED : null;
    if (!base) return new Response('', { status: 404 });
    const f = path.join(base, rel || 'index.html');
    if (!inside(base, f) || !fs.existsSync(f)) return new Response('Introuvable', { status: 404 });
    return net.fetch(pathToFileURL(f).toString());
  });
}

/* ---------- Base de données ---------- */
let win = null;
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }
const COMPTE = String(process.env.APA_UTILISATEUR || (() => { try { return os.userInfo().username; } catch (e) { return process.env.USERNAME || ''; } })()).trim();
let adminJusqua = 0, adminEchecs = 0, adminBloqueJusqua = 0;
const ADMIN_DUREE = 30 * 60 * 1000;
const adminActif = () => Date.now() < adminJusqua;
const auteur = () => (COMPTE || '?') + (adminActif() ? ' (administrateur)' : roleActuel() === 'gestionnaire' ? ' (gestionnaire)' : '');
function creerStore(localPath, netPath) {
  const st = new Store({
    localPath, deviceId: CONFIG.deviceId, netPath,
    onStatus: s => { if (store === st) send('status', { db: s }); },   // seule la base active met à jour l'écran
    onData: () => { if (st === prodStore) { copieLocaleDroits(); envoyerDroits(); } if (store === st) send('data-changed', {}); },   // droits reçus d'un autre poste : appliqués aussitôt
    log, auteur
  });
  return st;
}
/* base de production (synchronisée avec la base réseau) et base de test (locale au poste) ; « store » = base active */
const prodStore = creerStore(path.join(DATA_DIR, 'apa_comptage_local.sqlite'), CONFIG.netDbPath);
const FICHIER_TEST = path.join(DATA_DIR, MT.NOM_BASE);
let testStore = null;
let store = prodStore;
const modeTest = () => store === testStore && !!testStore;
async function ouvrirTest(cheminsTest) {
  const t = creerStore(FICHIER_TEST, '');
  await t.open(s => { MT.copierProduction(prodStore, s, cheminsTest); seed.run(s, ROOT); });
  return t;
}
let checkTimer = null, syncTimer = null;
function startLoops() {
  clearInterval(checkTimer); clearInterval(syncTimer);
  checkTimer = setInterval(() => store.check(), 10000);
  syncTimer = setInterval(() => { if (store.status.reachable) store.sync('périodique'); }, Math.max(15, +CONFIG.syncIntervalSec || 60) * 1000);
}

/* ---------- Fenêtre (taille d'affichage automatique, comme SPRE Terrain) ---------- */
function facteurZoom() {
  const z = CONFIG.zoom;
  if (z !== 'auto' && z !== undefined && z !== null && +z > 0) return +z;
  if (!win || win.isDestroyed()) return 1;
  const [w, h] = win.getContentSize();
  return Math.round(Math.max(0.75, Math.min(1.6, Math.min(w / 1280, h / 800))) * 100) / 100;
}
function appliquerZoom() { if (win && !win.isDestroyed()) win.webContents.setZoomFactor(facteurZoom()); }
function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1400, width), height: Math.min(900, height), minWidth: 900, minHeight: 600,
    title: 'APA Comptage', backgroundColor: '#eef0f3', show: false, autoHideMenuBar: true, fullscreen: !!CONFIG.fullscreen,
    icon: path.join(UI, 'img', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false }
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => { win.show(); if (!CONFIG.fullscreen) win.maximize(); });
  win.webContents.on('did-finish-load', appliquerZoom);
  let tz = null; win.on('resize', () => { clearTimeout(tz); tz = setTimeout(appliquerZoom, 150); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) e.preventDefault(); });
  win.loadURL('app://ui/index.html');
}

/* ---------- IPC ---------- */
function h(ch, fn) { ipcMain.handle(ch, async (e, ...a) => { try { return await fn(...a); } catch (err) { log('Erreur ' + ch + ' : ' + err.message); throw err; } }); }

/* ---------- Mode administrateur (mot de passe partagé par la base, haché) ----------
   Le classeur APA-V3 contenait le mot de passe en clair dans la macro. Ici il est dérivé (PBKDF2, sel aléatoire). */
const mdpHash = (mdp, sel) => crypto.pbkdf2Sync(String(mdp), 'apa-admin:' + sel, 200000, 32, 'sha256').toString('hex');
/* ---------- Rôles : utilisateur (par défaut), gestionnaire (nommé par l'administrateur), administrateur ----------
   La liste des gestionnaires est dans la base de production (paramètre « droits », synchronisé entre postes)
   et recopiée en local (droits.json du dossier des données), utilisée seulement si la base n'en a pas encore.
   Seul l'administrateur l'écrit. */
const DROITS_LOCAL = path.join(DATA_DIR, 'droits.json');
/* La liste n'est reconnue que si elle est signée par l'administrateur (cles.js) : une liste modifiée hors de
   l'application, dans la base ou dans droits.json, ne donne aucun droit. Le mot de passe et la clé sont ceux de la base
   de production, y compris en mode test. */
let adminCle = null;              // clé privée de signature, en mémoire pendant le mode administrateur seulement
let etatDroitsVu = null;
function lireDroitsLocal() { try { return JSON.parse(fs.readFileSync(DROITS_LOCAL, 'utf8')); } catch (e) { return null; } }
function droitsReconnus() {
  const adminMdp = prodStore.getParam('admin_mdp', null);
  const pub = adminMdp && adminMdp.cle && adminMdp.cle.pub;
  if (pub && !CONFIG.cleDroits) { CONFIG.cleDroits = Cles.empreinte(pub); saveConfig(); }   // première clé vue par ce poste
  const droits = prodStore.getParam('droits', null) || lireDroitsLocal();
  const r = Cles.listeReconnue({ droits, adminMdp, epingle: CONFIG.cleDroits || null });
  if (r.etat !== etatDroitsVu) {
    etatDroitsVu = r.etat;
    if (r.etat === 'non-signee' && r.brute.length) log('ATTENTION : liste des gestionnaires non signée ou modifiée hors de l\'application — aucun gestionnaire reconnu tant qu\'un administrateur ne l\'a pas vérifiée et enregistrée.');
    if (r.etat === 'cle-inconnue') log('ATTENTION : la clé de signature des droits de la base diffère de celle connue de ce poste — aucun gestionnaire reconnu (à vérifier par un administrateur).');
  }
  return r;
}
const gestionnaires = () => droitsReconnus().liste;
/* copie locale, protégée en lecture seule (attribut levé le temps de l'écriture) */
function copieLocaleDroits() {
  const v = prodStore.getParam('droits', null);
  if (!v || !Array.isArray(v.gestionnaires)) return;
  const contenu = { gestionnaires: v.gestionnaires, signature: v.signature || null, cle: v.cle || null, copie_le: new Date().toISOString(),
    note: 'Copie locale, en lecture seule. La référence est la base de données ; seule une liste signée par l\'administrateur est reconnue.' };
  try {
    const old = lireDroitsLocal();
    if (!old || JSON.stringify(old.gestionnaires) !== JSON.stringify(v.gestionnaires) || old.signature !== contenu.signature) {
      if (fs.existsSync(DROITS_LOCAL)) fs.chmodSync(DROITS_LOCAL, 0o666);
      fs.writeFileSync(DROITS_LOCAL, JSON.stringify(contenu, null, 2));
    }
    fs.chmodSync(DROITS_LOCAL, 0o444);
  } catch (e) { log('Copie locale des droits impossible : ' + e.message); }
}
const roleActuel = () => Droits.role(COMPTE, gestionnaires(), adminActif());
function identite() { const role = roleActuel(); return { compte: COMPTE, role, libelle: Droits.LIBELLE[role], admin: adminActif(), adminJusqua, adminDefini: !!prodStore.getParam('admin_mdp', null), poste: CONFIG.deviceName }; }
function exiger(action, quoi) {
  const role = roleActuel();
  if (Droits.peut(role, action)) { if (role === 'administrateur') adminJusqua = Date.now() + ADMIN_DUREE; return; }
  const min = Droits.ACTIONS[action] || 'administrateur';
  log(`Action refusée (${quoi}) : rôle ${Droits.LIBELLE[min].toLowerCase()} requis — compte ${COMPTE} (${Droits.LIBELLE[role].toLowerCase()}).`);
  throw new Error(min === 'gestionnaire' ? `Rôle gestionnaire requis pour ${quoi} (à demander à l'administrateur).` : `Mode administrateur requis pour ${quoi} (bouton 🔑 en haut à droite).`);
}
function exigerAdmin(quoi) {
  if (adminActif()) { adminJusqua = Date.now() + ADMIN_DUREE; return; }
  log(`Action refusée (${quoi}) : mode administrateur requis — compte ${COMPTE}.`);
  throw new Error(`Mode administrateur requis pour ${quoi} (bouton 🔑 en haut à droite).`);
}
let notifDroits = '';
function envoyerDroits() { const d = identite(); const k = JSON.stringify(d); if (k !== notifDroits) { notifDroits = k; send('droits', d); } }
setInterval(() => { if (adminJusqua && !adminActif()) { adminJusqua = 0; adminCle = null; log('Mode administrateur terminé (inactivité).'); } envoyerDroits(); }, 15000);
h('droits:get', () => identite());
h('admin:connexion', (mdp) => {
  if (Date.now() < adminBloqueJusqua) throw new Error('Trop d\'essais : réessayez dans quelques secondes.');
  const enr = prodStore.getParam('admin_mdp', null);
  if (!enr) throw new Error('Aucun mot de passe administrateur n\'est encore défini.');
  const ok = crypto.timingSafeEqual(Buffer.from(enr.hash, 'hex'), Buffer.from(mdpHash(mdp || '', enr.sel), 'hex'));
  if (!ok) { if (++adminEchecs >= 5) { adminBloqueJusqua = Date.now() + 30000; adminEchecs = 0; } log(`Mot de passe administrateur erroné (compte ${COMPTE}).`); return false; }
  adminEchecs = 0; adminJusqua = Date.now() + ADMIN_DUREE; log(`Mode administrateur ouvert (compte ${COMPTE}).`);
  // clé de signature des droits : ouverte avec le mot de passe ; créée si le mot de passe date d'avant la version 1.0.5
  try {
    if (enr.cle) adminCle = Cles.ouvrirCle(enr.cle, mdp);
    else {
      const cle = Cles.creerCle(mdp); adminCle = Cles.ouvrirCle(cle, mdp);
      prodStore.save('params', { id: 'admin_mdp', valeur: Object.assign({}, enr, { cle }) }, { motif: 'clé de signature des droits créée' });
      CONFIG.cleDroits = Cles.empreinte(cle.pub); saveConfig();
      log('Clé de signature des droits créée : la liste des gestionnaires est à réenregistrer (Configuration → Droits de modification).');
    }
  } catch (e) { adminCle = null; log('Clé de signature des droits illisible : ' + e.message); }
  envoyerDroits(); return true;
});
h('admin:deconnexion', () => { adminJusqua = 0; adminCle = null; log('Mode administrateur fermé.'); envoyerDroits(); return true; });
h('admin:definir', (mdp) => {
  const ancien = prodStore.getParam('admin_mdp', null);
  if (ancien) exigerAdmin('changer le mot de passe administrateur');
  if (String(mdp || '').length < 8) throw new Error('le mot de passe doit comporter au moins 8 caractères');
  const sel = crypto.randomBytes(16).toString('hex');
  // même clé de signature, rechiffrée avec le nouveau mot de passe (les droits signés restent valables) ; sinon nouvelle clé
  let cle;
  if (ancien && ancien.cle && adminCle) cle = { pub: ancien.cle.pub, priv: Cles.chiffrer(adminCle, mdp) };
  else { cle = Cles.creerCle(mdp); adminCle = Cles.ouvrirCle(cle, mdp); if (!ancien || !ancien.cle) { CONFIG.cleDroits = Cles.empreinte(cle.pub); saveConfig(); } }
  prodStore.save('params', { id: 'admin_mdp', valeur: { sel, hash: mdpHash(mdp, sel), cle } }, { motif: 'mot de passe administrateur défini' });
  adminJusqua = Date.now() + ADMIN_DUREE; log(`Mot de passe administrateur défini (compte ${COMPTE}).`); envoyerDroits(); return true;
});

/* ---------- Données ---------- */
const MODIFIABLES = new Set(['apa', 'destinataires']);                   // lots et mesures : écrits uniquement par le traitement
const LISIBLES = new Set(['apa', 'destinataires', 'lots', 'mesures']);
const PARAMS = ['etalonnage', 'sd', 'chemins', 'csv', 'traitement', 'rapport'];
function lisible(t) { if (!LISIBLES.has(t)) throw new Error('table non accessible : ' + t); }
h('db:list', (t, o) => { lisible(t); return store.list(t, o); });
h('db:get', (t, id) => { lisible(t); return store.get(t, id); });
h('db:save', (t, o, ctx) => { if (!MODIFIABLES.has(t)) throw new Error('table non modifiable : ' + t); exiger('referentiel:modifier', 'modifier le référentiel'); return store.save(t, o, ctx); });
h('db:saveMany', (t, l, ctx) => { if (!MODIFIABLES.has(t)) throw new Error('table non modifiable : ' + t); exiger('referentiel:modifier', 'modifier le référentiel'); return store.saveMany(t, l || [], ctx); });
h('db:remove', (t, id, ctx) => { if (!MODIFIABLES.has(t)) throw new Error('table non modifiable : ' + t); exiger('referentiel:supprimer', 'supprimer des données de la base'); return store.remove(t, id, ctx); });
/* historique : jamais le hachage du mot de passe administrateur ; le mot de passe SMTP (chiffré) est masqué */
const sansSecret = v => v && v.valeur && v.valeur.mdp ? Object.assign({}, v, { valeur: Object.assign({}, v.valeur, { mdp: '(chiffré)' }) }) : v;
h('db:historique', (o) => store.historique(o).filter(x => !(x.table_nom === 'params' && x.ligne_id === 'admin_mdp'))
  .map(x => x.table_nom === 'params' && (x.ligne_id === 'ews' || x.ligne_id === 'smtp') ? Object.assign({}, x, { avant: sansSecret(x.avant), apres: sansSecret(x.apres) }) : x));
function params() {
  const D = Calc.DEFAUTS, P = {};
  for (const k of PARAMS) { const v = store.getParam(k, null); P[k] = v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({}, D[k], v) : (v ?? D[k]); }
  if (P.traitement.mail === 'smtp') P.traitement.mail = 'exchange';   // mode SMTP de la 1.0.6 remplacé par Exchange (EWS)
  return P;
}
h('param:all', () => params());
h('param:set', (k, v, motif) => {
  if (!PARAMS.includes(k)) throw new Error('paramètre inconnu : ' + k);
  if (k === 'etalonnage' || k === 'sd') exiger('etalonnage:modifier', 'modifier l\'étalonnage'); else exiger('reglages:modifier', 'modifier les réglages');
  return store.save('params', { id: k, valeur: v }, { motif: motif || null });
});
/* adresse SARA seule (import Excel des adresses) : ouverte aux gestionnaires */
h('param:emailSara', (email, motif) => {
  exiger('adresse-sara:modifier', 'changer l\'adresse SARA');
  if (!Calc.emailValide(email)) throw new Error('adresse SARA invalide');
  const T = Object.assign({}, Calc.DEFAUTS.traitement, store.getParam('traitement', {}) || {}, { emailSara: String(email).trim() });
  return store.save('params', { id: 'traitement', valeur: T }, { motif: motif || 'adresse SARA' });
});
/* droits de modification : liste des gestionnaires (administrateur) */
h('droits:liste', () => {
  exiger('droits:modifier', 'consulter les droits');
  const r = droitsReconnus();
  return { gestionnaires: r.etat === 'signee' ? r.liste : r.brute, etat: r.etat, signable: !!adminCle, local: DROITS_LOCAL, enBase: !!prodStore.getParam('droits', null) };
});
h('droits:accepterCle', () => {
  exiger('droits:modifier', 'accepter la clé de signature');
  const adminMdp = prodStore.getParam('admin_mdp', null);
  if (!adminMdp || !adminMdp.cle) throw new Error('aucune clé de signature dans la base');
  CONFIG.cleDroits = Cles.empreinte(adminMdp.cle.pub); saveConfig(); etatDroitsVu = null;
  log(`Clé de signature des droits acceptée sur ce poste par ${COMPTE} (${CONFIG.cleDroits}).`);
  notifDroits = ''; envoyerDroits();
  return true;
});
h('droits:definir', (liste, motif) => {
  exiger('droits:modifier', 'modifier les droits');
  if (!adminCle) throw new Error('clé de signature indisponible : fermez puis rouvrez le mode administrateur (bouton 🔑) pour enregistrer les droits');
  const avant = new Map(droitsReconnus().brute.map(g => [Droits.compte(g.compte), g]));
  const n = Droits.nettoyer(liste);
  if (n.erreurs.length) throw new Error(n.erreurs.join(' ; '));
  const maintenant = new Date().toISOString();
  const L = n.liste.map(g => { const a = avant.get(g.compte); return Object.assign(g, { ajoute_le: a ? a.ajoute_le : maintenant, par: a ? a.par : COMPTE }); });
  const adminMdp = prodStore.getParam('admin_mdp', null);
  prodStore.save('params', { id: 'droits', valeur: { gestionnaires: L, signature: Cles.signer(L, adminCle), cle: Cles.empreinte(adminMdp && adminMdp.cle && adminMdp.cle.pub) } }, { motif: motif || 'droits de modification' });
  copieLocaleDroits();
  log(`Droits modifiés par ${COMPTE} : gestionnaires = ${L.map(g => g.compte).join(', ') || '(aucun)'}.`);
  notifDroits = ''; envoyerDroits();
  return { gestionnaires: L };
});
h('sync:now', () => modeTest() ? { ok: false, msg: 'Mode test : la base de test est locale à ce poste, elle n\'est pas synchronisée.' } : store.status.reachable || CONFIG.netDbPath ? store.sync('manuelle') : { ok: false, msg: 'Aucun emplacement réseau configuré.' });
h('status:get', () => ({ db: store.status, modeTest: modeTest(), config: CONFIG, dataDir: DATA_DIR, version: app.getVersion(), log: LOG.slice(-150) }));
const CONFIG_MODIFIABLE = ['deviceName', 'netDbPath', 'syncIntervalSec', 'fullscreen', 'zoom', 'majSource', 'majDossier', 'majAuto'];
h('config:set', async (patch) => {
  exigerAdmin('modifier la configuration du poste');
  const before = Object.assign({}, CONFIG);
  patch = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => CONFIG_MODIFIABLE.includes(k)));
  Object.assign(CONFIG, patch); saveConfig();
  if (patch.netDbPath !== undefined && patch.netDbPath !== before.netDbPath) { log('Emplacement de la base réseau : ' + (CONFIG.netDbPath || '(aucun)')); await prodStore.setNetPath(CONFIG.netDbPath); }
  if (patch.syncIntervalSec !== undefined) startLoops();
  if (patch.fullscreen !== undefined && win) win.setFullScreen(!!CONFIG.fullscreen);
  if (patch.zoom !== undefined) appliquerZoom();
  return CONFIG;
});
h('net:test', async (p) => {
  const dir = path.dirname(p || '');
  const ok = await Trt.dossierOk(dir);
  let writable = false, exists = false;
  if (ok) {
    exists = fs.existsSync(p);
    const probe = path.join(dir, '.apa_test_' + CONFIG.deviceId);
    writable = await fsp.writeFile(probe, 'ok').then(() => fsp.unlink(probe)).then(() => true).catch(() => false);
  }
  return { ok, writable, exists };
});
h('dossiers:tester', (C) => Trt.testerDossiers(C || params().chemins));
h('dialog:openDir', async (opts = {}) => {
  const r = await dialog.showOpenDialog(win, { title: opts.title || 'Choisir un dossier', defaultPath: opts.defaultPath, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

/* fichiers ouvrables depuis l'application : dossiers configurés, dossier des données, fichiers produits ; jamais un programme */
const PRODUITS = new Set();
const EXECUTABLES = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|hta|cpl|lnk|url|jar|reg|pif|appref-ms)$/i;
h('shell:open', (p) => {
  const f = path.resolve(String(p || ''));
  const bases = Object.values(params().chemins || {}).filter(Boolean).map(d => path.resolve(d)).concat([path.resolve(DATA_DIR)]);
  const ok = PRODUITS.has(f) || bases.some(b => b === f || inside(b, f));
  if (!ok) throw new Error('ouverture non autorisée : ' + f);
  if (EXECUTABLES.test(f)) throw new Error('ouverture des programmes et scripts refusée : ' + path.basename(f));
  return shell.openPath(f);
});

/* ---------- Excel (processus isolé, comme SPRE Terrain) ---------- */
function excelIsole(msg, delai = 60000) {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, 'excel_worker.js'), [], { serviceName: 'APA Comptage - Excel' });
    const t = setTimeout(() => { child.kill(); reject(new Error('traitement du fichier Excel trop long (arrêté après ' + delai / 1000 + ' s)')); }, delai);
    child.once('message', m => { clearTimeout(t); child.kill(); m.ok ? resolve(m.data) : reject(new Error(m.error)); });
    child.once('exit', code => { clearTimeout(t); reject(new Error('le traitement du fichier Excel s\'est arrêté (code ' + code + ')')); });
    child.postMessage(msg);
  });
}
h('excel:read', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Classeur APA (feuille Config)', properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsm', 'xlsx', 'xls'] }] });
  if (r.canceled) return null;
  return excelIsole({ op: 'read', file: r.filePaths[0] });
});
h('excel:write', async (defaultName, sheets) => {
  const r = await dialog.showSaveDialog(win, { title: 'Exporter en Excel', defaultPath: path.join(app.getPath('documents'), path.basename(String(defaultName))), filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
  if (r.canceled) return null;
  await excelIsole({ op: 'write', file: r.filePath, sheets });
  PRODUITS.add(path.resolve(r.filePath)); log('Export Excel : ' + r.filePath); shell.openPath(r.filePath);
  return r.filePath;
});

/* ---------- Rapport PDF : page HTML autonome imprimée dans une fenêtre cachée (scripts désactivés) ---------- */
function logoDataUrl() { const f = path.join(DATA_DIR, 'logo.png'); try { return 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'); } catch (e) { return ''; } }
async function pdfDeHtml(html, file) {
  const w = new BrowserWindow({ show: false, width: 900, height: 1270, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => cb({ cancel: true }));   // rapport hors ligne
  const tmp = path.join(app.getPath('temp'), `apa_rapport_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.html`);
  try {
    await fsp.writeFile(tmp, html, 'utf8');
    await w.loadFile(tmp);
    const buf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
    await fsp.writeFile(file, buf, { flag: 'wx' });
    PRODUITS.add(path.resolve(file));
  } finally { w.destroy(); fsp.unlink(tmp).catch(() => {}); }
}
function rapportDe(P) {
  const logo = logoDataUrl(), R = Object.assign({}, Calc.DEFAUTS.rapport, P.rapport || {});
  const genere = { le: new Date().toLocaleString('fr-FR'), par: COMPTE, poste: CONFIG.deviceName, version: app.getVersion(), test: modeTest() };
  return (lot, groupe) => Rapport.html({ lot, groupe, entete: R.entete, titre: R.titre, logo, genere });
}

/* ---------- Traitement des comptages ---------- */
const LOTS = new Map();   // aperçu en cours : id -> lot analysé
const publicLot = l => { const o = Object.assign({}, l); delete o.chemin; return o; };
function verifierModeTest(P) {
  if (!modeTest()) return;
  const C = Object.assign({}, Calc.DEFAUTS.chemins, prodStore.getParam('chemins', {}) || {});
  const c = MT.conflits(P.chemins, C);
  if (c.length) throw new Error('Mode test : dossiers de la production interdits — ' + c.join(' ; ') + ' (Configuration → Dossiers)');
}
h('trt:analyser', async () => {
  const P = params();
  verifierModeTest(P);
  const deja = new Map(store.list('lots').filter(l => l.sha).map(l => [l.sha, l]));
  const r = await Trt.analyserDossiers(P, store.list('apa'), deja);
  LOTS.clear(); for (const l of r.lots) LOTS.set(l.id, l);
  log(`Analyse : ${r.lots.length} fichier(s) trouvé(s).`);
  return { lots: r.lots.map(publicLot), dossiers: r.dossiers, params: P };
});
h('trt:dates', (id, d) => {
  const l = LOTS.get(id); if (!l) throw new Error('lot inconnu : relancer l\'analyse');
  if (d.recalculer) Object.assign(l, Calc.datesLot(l.date_comptage, { semaine: d.semaine_mode || params().traitement.semaine, dureePose: d.dureePose }));
  else Calc.appliquerDates(l, d);
  l.dates_modifiees = !d.recalculer;
  l.alertes = l.alertes.filter(a => !/^Déjà présent/.test(a));
  Trt.verifierSorties(l, params());
  return publicLot(l);
});
/* ---------- envoi par la boîte commune Exchange (EWS) : réglages communs (base de production), mot de passe jamais renvoyé à l'interface ---------- */
const ewsConf = () => Ews.complet(prodStore.getParam('ews', null));
/* transport HTTP par le réseau de Chromium : NTLM / Negotiate / Basic avec le compte commun, certificats du magasin Windows.
   Session dédiée, sans les identifiants Windows de la personne connectée (liste blanche NTLM volontairement sans correspondance). */
let sesEws = null;
function requeteEws(c, mdp) {
  if (!sesEws) { sesEws = session.fromPartition('apa-ews'); sesEws.allowNTLMCredentialsForDomains('apa-comptage.invalid'); }
  return xml => new Promise((res, rej) => {
    const rq = net.request({ method: 'POST', url: c.url, session: sesEws, credentials: 'include', useSessionCookies: true, redirect: 'error' });
    let essais = 0, fini = false;
    const t = setTimeout(() => { if (!fini) { fini = true; rq.abort(); rej(new Error('net::ERR_TIMED_OUT')); } }, 60000);
    rq.on('login', (info, cb) => { if (info.isProxy || ++essais > 1) return cb(); cb(c.utilisateur, mdp); });   // un seul essai : pas de verrouillage du compte
    rq.setHeader('Content-Type', 'text/xml; charset=utf-8');
    rq.on('response', r => {
      const ch = []; r.on('data', d => ch.push(d));
      r.on('end', () => { if (!fini) { fini = true; clearTimeout(t); res({ status: r.statusCode, body: Buffer.concat(ch).toString('utf8') }); } });
      r.on('error', e => { if (!fini) { fini = true; clearTimeout(t); rej(e); } });
    });
    rq.on('error', e => { if (!fini) { fini = true; clearTimeout(t); rej(e); } });
    rq.end(xml);
  });
}
async function envoyerEws(m, c) {
  if (sesEws) await sesEws.clearAuthCache();   // mot de passe éventuellement changé depuis le dernier envoi
  let mdp; try { mdp = Ews.dechiffrerMdp(c.mdp); } catch (e) { return { ok: false, msg: 'Exchange : mot de passe enregistré illisible, le ressaisir' }; }
  return Ews.envoyer(m, c, requeteEws(c, mdp));
}
h('ews:get', () => Ews.public(prodStore.getParam('ews', null)));
h('ews:set', (v = {}, motif) => {
  exiger('reglages:modifier', 'modifier l\'envoi Exchange');
  const a = ewsConf(), n = {};
  for (const k of ['utilisateur', 'expediteur', 'adresseTest']) n[k] = String(v[k] ?? a[k] ?? '').trim();
  n.url = Ews.normUrl(v.url ?? a.url);
  n.mdp = v.effacerMdp ? null : v.mdp ? Ews.chiffrerMdp(v.mdp) : a.mdp;
  const pb = Ews.controler(Object.assign({}, Ews.DEFAUT, n), { pourEnvoi: false });
  if (pb.length) throw new Error(pb.join(', '));
  prodStore.save('params', { id: 'ews', valeur: n }, { motif: motif || 'réglages Exchange' + (v.mdp ? ' (nouveau mot de passe)' : '') });
  log(`Réglages Exchange modifiés : ${n.url}, compte ${n.utilisateur}, boîte ${n.expediteur}${v.mdp ? ', mot de passe remplacé' : ''}.`);
  return Ews.public(n);
});
h('ews:tester', async (adresse) => {
  exiger('reglages:modifier', 'tester l\'envoi Exchange');
  const c = ewsConf(), to = String(adresse || c.adresseTest || c.expediteur).trim();
  if (!Calc.emailValide(to)) throw new Error('adresse du message d\'essai invalide');
  const r = await envoyerEws({ to, subject: '[ESSAI] APA Comptage — envoi par la boîte commune',
    html: `<p>Message d'essai envoyé par APA Comptage depuis le poste ${Mail.esc(CONFIG.deviceName)} (compte Windows ${Mail.esc(COMPTE)}), le ${new Date().toLocaleString('fr-FR')}.</p><p>Si vous le recevez, l'envoi des rapports par ${Mail.esc(c.expediteur)} fonctionne.</p>`, pieces: [] }, c);
  log(`Essai Exchange → ${to} : ${r.msg}`);
  return Object.assign({ to }, r);
});
function destinatairesDe(installation) {
  return store.list('destinataires').filter(d => Calc.norm(d.installation) === Calc.norm(installation) && d.actif !== 0 && d.actif !== false && Calc.emailValide(d.email)).map(d => d.email.trim());
}
async function envoyerMails(lot, sorties, T) {
  const res = [];
  for (const p of sorties.pdfs) {
    const to = p.installation ? destinatairesDe(p.installation) : [];
    if (!to.length) { res.push({ installation: p.installation, ok: false, msg: 'aucun destinataire' }); continue; }
    const m = Mail.message({ destinataires: to, pdf: p.chemin, nomFichier: path.basename(p.chemin), signature: T.signature || COMPTE, joindre: !!T.joindrePdf });
    // mode test : jamais d'envoi aux vrais destinataires. Outlook → message ouvert (brouillon) ; Exchange → envoyé à l'adresse de test (boîte commune par défaut)
    if (modeTest()) { m.subject = '[TEST] ' + m.subject; m.html = '<p style="color:#b45309;font-weight:bold">MODE TEST — rapport sans valeur, ne pas diffuser.</p>' + m.html; }
    let r;
    if (T.mail === 'exchange') {
      const c = ewsConf();
      if (modeTest()) { const vrais = m.to; m.to = c.adresseTest || c.expediteur; m.html = `<p style="color:#b45309">Destinataires réels (non contactés en mode test) : ${Mail.esc(vrais)}</p>` + m.html; }
      r = m.to ? await envoyerEws(m, c) : { ok: false, msg: 'Exchange : boîte commune non configurée (Configuration > Traitement et mails)' };
    } else r = await Mail.envoyer(m, modeTest() && T.mail === 'outlook' ? 'brouillon' : T.mail, app.getPath('temp'));
    res.push({ installation: p.installation, to: m.to, ok: r.ok, msg: r.msg });
    log(`Mail ${path.basename(p.chemin)} → ${m.to} : ${r.msg}`);
  }
  return res;
}
h('trt:valider', async (ids, opts = {}) => {
  const P = params(), T = Object.assign({}, Calc.DEFAUTS.traitement, P.traitement);
  verifierModeTest(P);
  if (!P.chemins.resultats) throw new Error('dossier des résultats non configuré');
  const libere = await Trt.verrou(P.chemins.resultats, `${CONFIG.deviceName} (${COMPTE})`);
  const resultats = [];
  try {
    const rapport = rapportDe(P);
    for (const [i, id] of (ids || []).entries()) {
      const lot = LOTS.get(id);
      send('trt-progress', { i, n: ids.length, fichier: lot ? lot.fichier : id });
      if (!lot) { resultats.push({ id, ok: false, msg: 'lot inconnu : relancer l\'analyse' }); continue; }
      try {
        const { sorties } = await Trt.valider(lot, { P, pdf: pdfDeHtml, rapport, log });
        LOTS.delete(id);
        // fichiers produits et fichier du compteur archivé : on enregistre tout de suite (avant les mails, qui peuvent être longs)
        let rec = null;
        try {
          rec = store.save('lots', { fichier: lot.fichier, sha: lot.sha, lb: lot.lb, type: lot.type, date_comptage: lot.date_comptage, annee: lot.annee || null, semaine: lot.semaine || null,
            date_pose: lot.date_pose || null, date_retrait: lot.date_retrait || null, installations: lot.groupes.map(g => g.installation).filter(Boolean),
            nb_lignes: lot.lignes.length, nb_erreurs: lot.lignes.filter(l => !l.transmise).length, sorties, etalonnage: lot.type === 'autre' ? null : { e: lot.etalonnage, sd: lot.sd },
            operateur: COMPTE, poste: CONFIG.deviceName, alertes: lot.alertes.concat(lot.dates_modifiees ? ['Dates modifiées à la main avant validation.'] : []) },
            { motif: `traitement de ${lot.fichier}` });
          if (lot.lignes.length && lot.type !== 'autre') store.saveMany('mesures', lot.lignes.map(l => ({ lot_id: rec.id, type: lot.type, annee: lot.annee, semaine: lot.semaine, date_pose: lot.date_pose, date_retrait: lot.date_retrait,
            installation: l.installation, apa_id: l.apa_id, nom: l.nom, sara_id: l.sara_id, num: l.ligne, temps: lot.etalonnage.tps, coups_a: l.coups_a, coups_b: l.coups_b,
            brut_a: l.brut_a, brut_b: l.brut_b, act_a: l.act_a, act_b: l.act_b, sd_a: lot.sd.a, sd_b: lot.sd.b, correspondance: l.correspondance ? 1 : 0 })));
        } catch (e) {
          log(`ATTENTION : ${lot.fichier} traité (fichiers produits, archivé) mais non enregistré dans l'historique : ${e.message}`);
          sorties.historique = 'non enregistré : ' + e.message;
        }
        if (opts.mail !== false && lot.type !== 'autre' && T.mail !== 'aucun') {
          sorties.mails = await envoyerMails(lot, sorties, T);
          if (rec) try { store.save('lots', { id: rec.id, sorties }, { motif: 'envoi des rapports' }); } catch (e) { log('Résultat des envois non enregistré : ' + e.message); }
        }
        log(`Traité : ${lot.fichier} (${lot.lb}, ${Calc.TYPES[lot.type]}${lot.annee ? `, ${lot.annee} S${lot.semaine}` : ''}) — ${sorties.pdfs.length} rapport(s), ${sorties.xmls.length} XML.`);
        resultats.push({ id, ok: true, fichier: lot.fichier, type: lot.type, sorties, lot_id: rec && rec.id });
      } catch (e) {
        log(`Échec du traitement de ${lot.fichier} : ${e.message}`);
        resultats.push({ id, ok: false, fichier: lot.fichier, msg: e.message });
      }
    }
  } finally { await libere(); send('trt-progress', null); }
  return resultats;
});

/* lot enregistré -> lot recalculé pour rééditer le rapport (valeurs stockées, pas de nouveau calcul) */
function lotEnregistre(id) {
  const r = store.get('lots', id); if (!r) throw new Error('lot introuvable');
  const et = r.etalonnage || {};
  const lot = Object.assign({}, r, { etalonnage: et.e || {}, sd: et.sd || { a: 0, b: 0 }, alertes: [], erreurs: [] });
  lot.lignes = store.list('mesures', { where: { lot_id: id } }).sort((a, b) => a.num - b.num).map(m => ({
    ligne: m.num, nom: m.nom, apa_id: m.apa_id, installation: m.installation, sara_id: m.sara_id, coups_a: m.coups_a, coups_b: m.coups_b, brut_a: m.brut_a, brut_b: m.brut_b,
    act_a: m.act_a, act_b: m.act_b, inf_a: m.brut_a !== null && m.brut_a < m.sd_a, inf_b: m.brut_b !== null && m.brut_b < m.sd_b,
    correspondance: !!m.correspondance, transmise: !!m.correspondance && m.act_a !== null && m.act_b !== null, problemes: [] }));
  Calc.regrouper(lot);
  return lot;
}
h('lots:rapport', async (id) => {
  const lot = lotEnregistre(id), P = params();
  const r = await dialog.showOpenDialog(win, { title: 'Dossier où enregistrer le(s) rapport(s) réédité(s)', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  const f = [], rapport = rapportDe(P);
  for (const g of lot.groupes) { const file = Trt.nomLibre(r.filePaths[0], Calc.nomsSorties(lot, g.installation).pdf.replace(/\.pdf$/, '-reedition.pdf')); await pdfDeHtml(rapport(lot, g), file); f.push(file); }
  log(`Rapport réédité : ${lot.fichier} → ${f.join(', ')}`);
  if (f[0]) shell.openPath(f[0]);
  return f;
});
h('lots:mail', async (id) => {
  const r = store.get('lots', id); if (!r || !r.sorties) throw new Error('lot introuvable');
  const T = Object.assign({}, Calc.DEFAUTS.traitement, params().traitement);
  if (T.mail === 'aucun') throw new Error('envoi des mails désactivé (Configuration → Traitement)');
  const manquants = r.sorties.pdfs.filter(p => !fs.existsSync(p.chemin));
  if (manquants.length) throw new Error('rapport introuvable : ' + manquants.map(p => p.chemin).join(', '));
  const mails = await envoyerMails(r, r.sorties, T);
  store.save('lots', { id, sorties: Object.assign({}, r.sorties, { mails }) }, { motif: 'nouvel envoi des rapports' });
  return mails;
});

/* ---------- Mode test ---------- */
function etatTest() {
  const prodC = Object.assign({}, Calc.DEFAUTS.chemins, prodStore.getParam('chemins', {}) || {});
  const T = testStore || null;
  const testC = T ? Object.assign({}, Calc.DEFAUTS.chemins, T.getParam('chemins', {}) || {}) : null;
  let taille = 0; try { taille = fs.statSync(FICHIER_TEST).size; } catch (e) {}
  return { actif: modeTest(), fichier: FICHIER_TEST, existe: fs.existsSync(FICHIER_TEST), taille,
    lots: T ? T.list('lots').length : null, mesures: T ? T.list('mesures').length : null,
    conflits: testC ? MT.conflits(testC, prodC) : [], manquants: testC ? MT.manquants(testC) : [] };
}
async function basculer(test) {
  if (test === modeTest()) return etatTest();
  store.flush(); LOTS.clear(); adminJusqua = Date.now() + ADMIN_DUREE;
  if (test) { if (!testStore) testStore = await ouvrirTest(null); store = testStore; }
  else store = prodStore;
  CONFIG.modeTest = test; saveConfig(); startLoops(); store.check();
  log(test ? `MODE TEST activé (compte ${COMPTE}) : base ${FICHIER_TEST}` : `Retour au mode normal (compte ${COMPTE}).`);
  if (win) win.webContents.reload();
  return etatTest();
}
h('test:etat', () => etatTest());
h('test:activer', () => { exigerAdmin('activer le mode test'); return basculer(true); });
h('test:desactiver', () => { exigerAdmin('quitter le mode test'); return basculer(false); });
h('test:purger', async (mode) => {
  exigerAdmin('purger la base de test');
  if (!modeTest()) throw new Error('la purge ne s\'applique qu\'en mode test');
  if (mode === 'complet') {
    const garder = testStore.getParam('chemins', null);
    testStore.flush(); MT.supprimerBase(FICHIER_TEST);
    testStore = await ouvrirTest(garder); store = testStore; LOTS.clear(); startLoops();
    log(`Base de test réinitialisée (nouvelle copie du référentiel de production, dossiers de test conservés) — compte ${COMPTE}.`);
    if (win) win.webContents.reload();
    return etatTest();
  }
  const nb = MT.purgerMesures(testStore); LOTS.clear();
  log(`Base de test purgée : ${nb.lots} fichier(s) traité(s), ${nb.mesures} mesure(s) effacés — compte ${COMPTE}.`);
  send('data-changed', {});
  return Object.assign(etatTest(), { purge: nb });
});

/* ---------- Aide ----------
   Le fichier .chm est dans app.asar (mis à jour avec l'application) ; il est écrit dans le dossier des données
   pour que le visualiseur d'aide de Windows (hh.exe) puisse le lire, puis ouvert à la page de l'écran en cours. */
h('aide:ouvrir', (page) => {
  page = /^[a-z0-9_-]{1,40}$/.test(String(page || '')) ? page : 'index';
  const src = path.join(AIDE, 'APA_Comptage_aide.chm');
  const hh = path.join(process.env.SystemRoot || 'C:\\Windows', 'hh.exe');
  if (process.platform !== 'win32' || !fs.existsSync(src) || !fs.existsSync(hh)) return { chm: false };
  const dir = path.join(DATA_DIR, 'aide'), dest = path.join(dir, 'APA_Comptage_aide.chm');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const buf = fs.readFileSync(src);
    // écrit (et non copié) : pas de marque « fichier venant d'Internet » qui bloquerait l'affichage des pages
    if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(buf)) fs.writeFileSync(dest, buf);
  } catch (e) { if (!fs.existsSync(dest)) { log('Aide : copie impossible (' + e.message + ')'); return { chm: false }; } }   // aide déjà ouverte : fichier verrouillé
  require('child_process').spawn(hh, [`ms-its:${dest}::/${page}.html`], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return { chm: true };
});

/* ---------- Divers ---------- */
h('db:exportCopy', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'Copie de la base locale', defaultPath: path.join(app.getPath('documents'), 'apa_comptage_' + new Date().toISOString().slice(0, 10) + '.sqlite'), filters: [{ name: 'SQLite', extensions: ['sqlite'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, store.exportBuffer()); PRODUITS.add(path.resolve(r.filePath));
  return r.filePath;
});
h('logo:set', async () => {
  exigerAdmin('changer le logo');
  const r = await dialog.showOpenDialog(win, { title: 'Logo des rapports (PNG)', properties: ['openFile'], filters: [{ name: 'Image PNG', extensions: ['png'] }] });
  if (r.canceled) return null;
  fs.copyFileSync(r.filePaths[0], path.join(DATA_DIR, 'logo.png'));
  return true;
});
h('app:openDataDir', () => shell.openPath(DATA_DIR));
h('app:quit', () => app.quit());
const MARQUEUR = path.join(DATA_DIR, 'demarrage_ok.txt');
h('app:pret', () => { try { fs.writeFileSync(MARQUEUR, app.getVersion() + ' ' + new Date().toISOString()); } catch (e) {} return true; });

/* ---------- Mise à jour de l'application (même mécanisme que SPRE Terrain) ---------- */
const MAJ_DIR = path.join(DATA_DIR, 'maj');
const ELECTRON_V = process.versions.electron;
let majPrete = null, majDispo = null;
const majCache = {};
function majInfoBase() {
  const res = process.resourcesPath, bak = path.join(res, 'app.asar.bak');
  let bakVersion = null;
  try { if (fs.existsSync(bak)) bakVersion = maj.asarPackage(fs.readFileSync(bak)).version; } catch (e) {}
  return { actuelle: app.getVersion(), electron: ELECTRON_V, installable: app.isPackaged && process.platform === 'win32',
    ecriture: app.isPackaged ? maj.canWrite(res) : false, dossierProgramme: path.dirname(process.execPath), precedente: bakVersion, prete: majPrete ? majPrete.version : null };
}
async function majCheck() {
  const base = majInfoBase();
  try {
    let dispo = null;
    if (CONFIG.majSource === 'dossier') {
      if (!CONFIG.majDossier) throw new Error('aucun dossier de mise à jour configuré');
      dispo = await Promise.race([maj.checkDir(CONFIG.majDossier), new Promise((_, r) => setTimeout(() => r(new Error('dossier inaccessible')), 8000))]);
    } else dispo = await maj.checkGithub(net.fetch, majCache);
    majDispo = dispo;
    return Object.assign(base, { dispo, nouvelle: !!dispo && maj.cmpVer(dispo.version, base.actuelle) > 0, source: CONFIG.majSource });
  } catch (e) { return Object.assign(base, { erreur: e.message, source: CONFIG.majSource }); }
}
h('maj:etat', () => majInfoBase());
h('maj:check', () => majCheck());
h('maj:telecharger', async () => {
  exiger('maj:installer', 'mettre à jour l\'application');
  const info = majDispo;
  if (!info) throw new Error("rechercher d'abord une mise à jour");
  await fsp.mkdir(MAJ_DIR, { recursive: true });
  const zip = path.join(MAJ_DIR, path.basename(info.nom));
  if (info.source === 'github') await maj.fetchTo(net.fetch, info.url, zip, (d, t) => send('maj-progress', { d, t }));
  else { send('maj-progress', { d: 0, t: info.taille }); await fsp.copyFile(info.chemin, zip); send('maj-progress', { d: info.taille, t: info.taille }); }
  const sha = await maj.shaOf(net.fetch, info);
  const r = await maj.prepare(zip, { current: app.getVersion(), electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR, signature: () => maj.sigOf(net.fetch, info) });
  fsp.unlink(zip).catch(() => {});
  majPrete = r; log(`Mise à jour ${r.version} téléchargée et contrôlée${sha ? ' (SHA-256 vérifié)' : ''}.`);
  return Object.assign({ sha: !!sha }, r);
});
h('maj:fichier', async () => {
  exiger('maj:installer', 'mettre à jour l\'application');
  const d = await dialog.showOpenDialog(win, { title: 'Zip de mise à jour APA Comptage', properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] });
  if (d.canceled) return null;
  const f = d.filePaths[0];
  let sha = null; try { const m = /([0-9a-f]{64})/i.exec(fs.readFileSync(f + '.sha256', 'utf8')); sha = m ? m[1] : null; } catch (e) {}
  const sigFichier = v => { for (const c of [path.join(path.dirname(f), maj.nomSig(v)), f + '.sig']) { try { return fs.readFileSync(c, 'utf8'); } catch (e) {} } return null; };
  const r = await maj.prepare(f, { current: app.getVersion(), electron: ELECTRON_V, expectedSha: sha, outDir: MAJ_DIR, signature: sigFichier });
  majPrete = r; log(`Mise à jour ${r.version} préparée depuis ${f}.`);
  return Object.assign({ sha: !!sha }, r);
});
function lancerScript(opts) {
  const base = majInfoBase();
  if (!base.installable) return { ok: false, msg: "Installation possible uniquement depuis l'application Windows (APA_Comptage.exe)." };
  if (!base.ecriture) return { ok: false, msg: `Le dossier du programme (${base.dossierProgramme}) n'est pas modifiable par cet utilisateur.` };
  const script = path.join(app.getPath('temp'), 'apa_comptage_maj_' + Date.now() + '.cmd');
  fs.writeFileSync(script, maj.installScript(Object.assign({ pid: process.pid, exe: process.execPath, resources: process.resourcesPath, marqueur: MARQUEUR }, opts)));
  const l = maj.lanceur(script);
  require('child_process').spawn(l.cmd, l.args, l.opts).unref();
  setTimeout(() => app.quit(), 300);
  return { ok: true };
}
h('maj:installer', () => {
  exiger('maj:installer', 'mettre à jour l\'application');
  if (!majPrete || !fs.existsSync(majPrete.file)) return { ok: false, msg: "Aucune mise à jour prête : la télécharger d'abord." };
  log(`Installation de la version ${majPrete.version} (redémarrage).`);
  return lancerScript({ newAsar: majPrete.file });
});
h('maj:retour', () => {
  exiger('maj:installer', 'revenir à la version précédente');
  if (!fs.existsSync(path.join(process.resourcesPath, 'app.asar.bak'))) return { ok: false, msg: 'Aucune version précédente conservée.' };
  log('Retour à la version précédente (redémarrage).');
  return lancerScript({ restore: true });
});
async function majAuto() {
  if (!CONFIG.majAuto) return;
  const r = await majCheck();
  if (r.nouvelle) { log(`Mise à jour disponible : version ${r.dispo.version}.`); send('maj-dispo', r); }
}

/* ---------- Démarrage ---------- */
app.commandLine.appendSwitch('lang', 'fr-FR');
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
if (process.platform === 'win32') app.setAppUserModelId('fr.spre.apa');
app.whenReady().then(async () => {
  registerProtocol();
  await prodStore.open(s => seed.run(s, ROOT));
  copieLocaleDroits();
  if (CONFIG.modeTest) { testStore = await ouvrirTest(null); store = testStore; log('MODE TEST actif : base ' + FICHIER_TEST); }
  log(`Démarrage APA Comptage ${app.getVersion()} · poste ${CONFIG.deviceName} (${CONFIG.deviceId}) · compte ${COMPTE} · données : ${DATA_DIR}`);
  createWindow();
  store.check();
  startLoops();
  setTimeout(majAuto, 20000); setInterval(majAuto, 6 * 3600 * 1000);
});
let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting) return;
  e.preventDefault(); quitting = true;
  clearInterval(checkTimer); clearInterval(syncTimer);
  try { if (testStore) testStore.flush(); prodStore.flush(); if (prodStore.status.reachable && prodStore.status.pending) await Promise.race([prodStore.sync('fermeture'), new Promise(r => setTimeout(r, 8000))]); } catch (err) {}
  prodStore.flush(); if (testStore) testStore.flush();
  app.exit(0);
});
app.on('window-all-closed', () => app.quit());
