/* Test d'interface de bout en bout (Electron + Playwright, sous Xvfb) : npm run test:ui */
'use strict';
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
const OUT = process.env.SHOTS || '/tmp/apa_shots'; fs.mkdirSync(OUT, { recursive: true });
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-ui-'));
const W = path.join(DATA, 'partage'); const C = {};
for (const k of ['resultats', 'definitif', 'depistage', 'autre', 'rapports', 'xml', 'erreur']) { C[k] = path.join(W, k); fs.mkdirSync(C[k], { recursive: true }); }
for (const lb of ['LB5500-1', 'LB5500-2']) fs.mkdirSync(path.join(C.resultats, lb));
const l1 = 'Rapport;08/12/2026 14:32:10;;Temps;;Alpha;Beta\r\n';
fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'S49_def.csv'), Buffer.from(l1 + ['A01 Bat 387 Hall camion;1;;600.00;;100;2000', 'A02 Bat387 Pièce 15A couloir;2;;600.00;;2;30', 'A02 Bat 108 Pièce 2 MASSIF;3;;600.00;;45;900', 'Filtre inconnu;4;;600.00;;3;40'].join('\r\n') + '\r\n', 'latin1'));
fs.writeFileSync(path.join(C.resultats, 'LB5500-2', 'S49_dep.csv'), l1 + 'A01 Bat 459 p7.13 C7 paillasse;1;;60.00;;8;200\r\n');
const vieillir = f => { const d = new Date(Date.now() - 3600000); fs.utimesSync(f, d, d); };   // export terminé depuis une heure
for (const f of [path.join(C.resultats, 'LB5500-1', 'S49_def.csv'), path.join(C.resultats, 'LB5500-2', 'S49_dep.csv')]) vieillir(f);
const errors = [];
const eq_ = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' — ' + JSON.stringify(a));
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('  ✓ ' + m); };
/* serveur Exchange EWS simulé (authentification NTLM) : reçoit les envois de la « boîte commune » */
let EX;
(async () => {
  EX = await require('./ews_simule').demarrer({ auth: 'ntlm', utilisateur: 'EXEMPLE\\apa.commun', boites: ['apa.commun@exemple.fr'] });
  const recus = EX.envoyes;
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ fullscreen: false, deviceName: 'TEST', majAuto: false }));
  const app = await electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox'], env: Object.assign({}, process.env, { APA_DATA_DIR: DATA, APA_UTILISATEUR: 'mcurie' }) });
  const win = await app.firstWindow(); global.W = win;
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); });
  win.on('pageerror', e => errors.push('pageerror: ' + e.message));
  await app.evaluate(({ BrowserWindow, shell }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1366, 860); shell.openPath = async () => ''; });
  const shot = async n => { await win.waitForTimeout(450); await win.screenshot({ path: path.join(OUT, n + '.png') }); };
  await win.waitForSelector('.tile'); await shot('01_accueil');
  const tuiles = async () => (await win.$$eval('.tile', b => b.map(x => x.dataset.go + (x.dataset.p ? JSON.parse(x.dataset.p).tab : ''))));
  eq_(await tuiles(), ['traitement', 'historique'], 'premier lancement : rôle utilisateur par défaut (traitement et historique)');

  // mot de passe administrateur
  await win.click('#b-admin'); await win.waitForSelector('.modal #ad-a');
  await win.fill('#ad-a', 'motdepasse1'); await win.fill('#ad-b', 'motdepasse1'); await win.click('.modal .btn.pri');
  await win.waitForSelector('#b-ident.admin'); ok(true, 'mode administrateur ouvert');
  await win.waitForSelector('[data-go=referentiel]');
  ok(/156 APA · 0 dest/.test(await win.textContent('#view')), 'référentiel repris du classeur (156 APA), aucun destinataire dans le programme');

  // dossiers
  await win.click('[data-go=config]'); await win.waitForSelector('[data-k=resultats]');
  for (const [k, d] of Object.entries(C)) await win.fill(`[data-k=${k}]`, d);
  await win.click('#d-test'); await win.waitForSelector('#d-res .alerts'); await shot('02_dossiers');
  ok(!(await win.$$('#d-res li.bad')).length, 'test des dossiers : tous accessibles');
  await win.click('#d-save'); await win.waitForTimeout(400);
  await win.click('.tabs button[data-t=traitement]'); await win.waitForSelector('[data-fld=mail]'); await shot('03_traitement_reglages');
  // un second clic sur le choix sélectionné ne doit plus le vider (sinon « Pas d'envoi » redevenait « Envoi par Outlook »)
  await win.click('[data-k=mail] button[data-v=aucun]'); await win.click('[data-k=mail] button[data-v=aucun]'); await win.click('#t-save'); await win.waitForTimeout(300);
  await win.click('.tabs button[data-t=dossiers]'); await win.waitForSelector('[data-k=resultats]'); await win.click('.tabs button[data-t=traitement]'); await win.waitForSelector('[data-k=mail]');
  ok(await win.getAttribute('[data-k=mail]', 'data-v') === 'aucun', 'réglage « Pas d\'envoi » conservé après un double clic');
  // envoi par la boîte commune Exchange (EWS, NTLM)
  await win.waitForSelector('#ews-card'); await win.fill('[data-k=url]', EX.url); await win.fill('[data-k=expediteur]', 'apa.commun@exemple.fr');
  await win.fill('[data-k=utilisateur]', 'EXEMPLE\\apa.commun'); await win.fill('[data-k=mdp]', 'Secret-Commun!'); await win.fill('[data-k=adresseTest]', 'controle@exemple.fr');
  await win.click('#s-save'); await win.waitForSelector('#ews-card .badge.b-ok'); await shot('03c_exchange');
  ok(await win.inputValue('[data-k=mdp]') === '' && await win.inputValue('[data-k=url]') === EX.url, 'Exchange : réglages enregistrés, mot de passe jamais réaffiché');
  const pub = await win.evaluate(() => api.ews());
  ok(pub.mdpEnregistre && !('mdp' in pub) && !JSON.stringify(await win.evaluate(() => api.params())).includes('Secret'), 'Exchange : le mot de passe ne revient pas vers l\'interface');
  const hist = JSON.stringify(await win.evaluate(() => api.historique({})));
  ok(/\(chiffré\)/.test(hist) && !/"tag"/.test(hist), 'Exchange : mot de passe masqué dans l\'historique');
  await win.click('#s-essai'); await win.waitForSelector('.modal #pr-x'); await win.fill('.modal #pr-x', 'essai@exemple.fr'); await win.click('.modal .btn.pri');
  await win.waitForFunction(() => !/Envoi…/.test(document.querySelector('#s-essai').textContent), null, { timeout: 30000 });
  ok(recus.length === 1 && recus[0].de === 'apa.commun@exemple.fr' && recus[0].a[0] === 'essai@exemple.fr' && /EXEMPLE\\apa\.commun/i.test(recus[0].compte) && recus[0].dossier === 'sentitems',
    `Exchange : essai envoyé par la boîte commune, session NTLM du compte commun (${EX.journal.join(', ')})`);
  // mauvais identifiant : refus net, sans boucle d'authentification
  await win.fill('[data-k=utilisateur]', 'EXEMPLE\\autre'); await win.click('#s-save'); await win.waitForSelector('#ews-card .badge.b-ok');
  await win.click('#s-essai'); await win.waitForSelector('.modal #pr-x'); await win.click('.modal .btn.pri');
  await win.waitForSelector('.toast.bad', { timeout: 30000 });
  ok(/identifiant ou mot de passe refusé/.test(await win.textContent('.toast.bad')) && recus.length === 1, 'Exchange : compte refusé signalé clairement');
  await win.fill('[data-k=utilisateur]', 'EXEMPLE\\apa.commun'); await win.click('#s-save'); await win.waitForTimeout(400);

  // import Excel des adresses (destinataires et adresse SARA)
  const XLSX = require('xlsx'), fx = path.join(DATA, 'adresses.xlsx'), wbx = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wbx, XLSX.utils.aoa_to_sheet([['Installation', 'Prénom', 'Nom', 'Adresse', 'Actif'], ['INB 35', 'Jean', 'Dupont', 'jean.dupont@exemple.fr', 'oui'],
    ['INB 72', 'Paul', 'Martin', 'paul.martin@exemple.fr', ''], ['INB 72', 'Faux', 'Adresse', 'faux@', '']]), 'Destinataires');
  XLSX.utils.book_append_sheet(wbx, XLSX.utils.aoa_to_sheet([['Paramètre', 'Valeur'], ['Adresse SARA', 'sara@exemple.fr']]), 'Paramètres');
  XLSX.writeFile(wbx, fx);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, fx);
  await win.click('#b-home'); await win.click('[data-go=referentiel]'); await win.click('.tabs button[data-t=import]'); await win.waitForSelector('#i-go');
  ok(/non configurée/.test(await win.textContent('#pane')), 'import : adresse SARA signalée non configurée');
  await win.click('#i-go'); await win.waitForSelector('#i-ok'); await shot('03b_import_adresses');
  const ti = await win.textContent('#i-res');
  ok(/2 nouveau\(x\)/.test(ti) && /1 ligne\(s\) en erreur/.test(ti) && /sara@exemple\.fr/.test(ti), 'import : aperçu (2 nouveaux, 1 erreur, adresse SARA)');
  await win.click('#i-ok'); await win.click('.modal .btn.pri'); await win.waitForSelector('.tabs button[data-t=dest].on');
  ok(/Destinataires \(2\)/.test(await win.textContent('.tabs')), 'import : 2 destinataires enregistrés');

  // traitement
  await win.click('#b-home'); await win.click('[data-go=traitement]'); await win.waitForSelector('.lot');
  await shot('04_apercu');
  const txt = await win.textContent('#view');
  ok(/S49_def\.csv/.test(txt) && /S49_dep\.csv/.test(txt) && /Définitif/.test(txt) && /Dépistage/.test(txt), 'aperçu : deux fichiers, types reconnus');
  ok(/1 non transmise/.test(txt) && /2 installations/.test(txt), 'aperçu : ligne inconnue et deux installations signalées');
  ok(fs.existsSync(path.join(C.resultats, 'LB5500-1', 'S49_def.csv')), 'aperçu : rien de déplacé');
  await win.click('[data-dates]'); await win.waitForSelector('.modal [data-k=semaine]'); await shot('05_dates');
  await win.fill('.modal [data-k=date_pose]', '2026-11-25'); await win.click('.modal .btn.pri'); await win.waitForTimeout(300);
  ok(/modifiée/.test(await win.textContent('.lot')), 'dates corrigées à la main');
  // réaffichage (sortie du mode administrateur) : l'aperçu et la correction sont conservés
  await win.evaluate(() => App.render()); await win.waitForSelector('.lot'); await win.waitForTimeout(300);
  ok(/modifiée/.test(await win.textContent('.lot')) && /25\/11\/2026/.test(await win.textContent('.lot')), 'réaffichage : correction des dates conservée');
  await win.click('#t-go'); await win.click('.modal .btn.pri');
  await win.waitForSelector('.modal .subcard', { timeout: 60000 }); await shot('06_resultat');
  const pdfs = fs.readdirSync(C.rapports), xmls = fs.readdirSync(C.xml);
  ok(pdfs.includes('APA-definitif-INB 35-2026-S49.pdf') && pdfs.includes('APA-definitif-INB 72-2026-S49.pdf') && pdfs.some(f => /depistage-INB 49/.test(f)), 'rapports PDF par installation : ' + pdfs.join(', '));
  ok(fs.readFileSync(path.join(C.rapports, pdfs[0])).slice(0, 4).toString() === '%PDF', 'PDF valide');
  ok(xmls.length === 2 && xmls.includes('APA-INB 35-2026-49.xml'), 'XML SARA : ' + xmls.join(', '));
  ok(fs.existsSync(path.join(C.definitif, '2026-49', 'S49_def.csv')) && fs.existsSync(path.join(C.depistage, '2026-49', 'S49_dep.csv')), 'fichiers archivés');
  ok(fs.existsSync(path.join(C.erreur, 'Erreur-2026-49.txt')), 'fichier d\'erreurs');
  await win.click('.modal .btn.pri');
  // historique
  await win.click('#b-home'); await win.waitForSelector('.tile'); await shot('08_accueil_apres');
  await win.click('[data-go=historique]'); await win.waitForSelector('#liste tr.click'); await win.click('#liste tr.click'); await win.waitForSelector('.modal .kv'); await shot('09_detail_lot');
  await win.click('.modal [data-x]'); await win.click('.tabs button[data-t=mesures]'); await win.waitForSelector('#liste table'); await shot('10_mesures');
  ok((await win.$$('#liste tbody tr')).length === 5, 'historique : 5 mesures');
  // référentiel, étalonnage
  await win.click('#b-home'); await win.click('[data-go=referentiel]'); await win.waitForSelector('#liste table'); await shot('11_referentiel');
  await win.click('.tabs button[data-t=ctrl]'); await win.waitForSelector('.card .alerts'); await shot('12_controles');
  ok(/Installations sans destinataire/.test(await win.textContent('#pane')) && !/Installations sans destinataire[^;]*INB 35,/.test(await win.textContent('#pane')), 'contrôle : installations sans destinataire signalées');
  await win.click('#b-home'); await win.click('[data-go=etalonnage]'); await win.waitForSelector('table.et'); await shot('13_etalonnage');
  ok(/α : 0,4247/.test(await win.textContent('#c-r')), 'calcul de contrôle : 0,4247 Bq/filtre');
  await win.click('#b-home'); await win.click('[data-go=config]'); await win.click('.tabs button[data-t=maj]'); await win.waitForSelector('#mj-chk'); await shot('14_maj');
  await win.click('#b-aide'); await win.waitForSelector('.modal iframe'); await win.waitForTimeout(600); await shot('15_aide');
  ok(/app:\/\/aide\/maj\.html$/.test(await win.getAttribute('.modal iframe', 'src')), 'aide : page de l\'écran en cours (mise à jour)');
  const fa = win.frames().find(f => /aide\/maj\.html/.test(f.url()));
  ok(fa && /Mise à jour de l'application/.test(await fa.textContent('h1')), 'aide : page affichée dans l\'application');
  await win.click('.modal .btn.pri');
  // second traitement de la même semaine : rien n'est écrasé
  fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'S49_bis.csv'), l1 + 'A01 Bat 387 Hall camion;1;;600.00;;150;2000\r\n');
  await win.click('#b-home'); await win.click('[data-go=traitement]'); await win.waitForSelector('.lot');
  ok(/Déjà présent/.test(await win.textContent('#view')), 'aperçu : rapport déjà présent signalé');
  ok(/en train de l'écrire/.test(await win.textContent('#view')) && !(await win.isChecked('[data-sel]')), 'fichier tout juste écrit : signalé et non coché');
  await win.click('[data-sel]');
  await win.click('#t-go'); await win.click('.modal .btn.pri'); await win.waitForSelector('.modal .subcard', { timeout: 60000 });
  ok(fs.readdirSync(C.rapports).includes('APA-definitif-INB 35-2026-S49-2.pdf'), 'second rapport numéroté -2');
  // ---------- mode test ----------
  await win.click('.modal .btn.pri');   // fenêtre de résultat du traitement précédent
  const nbProd = fs.readdirSync(C.rapports).length;
  await win.click('#b-home'); await win.click('[data-go=config]'); await win.click('.tabs button[data-t=test]'); await win.waitForSelector('#mt-on');
  await win.click('#mt-on'); await win.click('.modal .btn.pri');
  await win.waitForFunction(() => document.body.classList.contains('mode-test') && document.querySelector('.tile'), null, { timeout: 20000 });
  await shot('16_mode_test_accueil');
  ok(/Base de test/.test(await win.textContent('#st-db')), 'mode test : bandeau et base de test');
  // dossiers de production refusés
  await win.click('[data-go=config]'); await win.waitForSelector('[data-k=resultats]');
  ok(await win.inputValue('[data-k=resultats]') === '', 'mode test : dossiers vides au départ');
  await win.fill('[data-k=resultats]', C.resultats); await win.click('#d-save'); await win.waitForTimeout(300);
  await win.click('#b-home'); await win.click('[data-go=traitement]'); await win.waitForSelector('#t-res .alerts');
  ok(/dossiers de la production interdits/.test(await win.textContent('#t-res')), 'mode test : dossiers de la production refusés');
  // dossiers de test
  const CT = {}; for (const k of Object.keys(C)) { CT[k] = path.join(DATA, 'test_' + k); fs.mkdirSync(CT[k], { recursive: true }); }
  for (const lb of ['LB5500-1', 'LB5500-2']) fs.mkdirSync(path.join(CT.resultats, lb));
  const ft = path.join(CT.resultats, 'LB5500-1', 'essai.csv'); fs.writeFileSync(ft, l1 + 'A01 Bat 387 Hall camion;1;;600.00;;100;2000\r\n'); vieillir(ft);
  await win.click('#b-home'); await win.click('[data-go=config]'); await win.waitForSelector('[data-k=resultats]');
  for (const [k, d] of Object.entries(CT)) await win.fill(`[data-k=${k}]`, d);
  await win.click('#d-save'); await win.waitForTimeout(300);
  await win.click('.tabs button[data-t=traitement]'); await win.waitForSelector('[data-k=mail]'); await win.click('[data-k=mail] button[data-v=exchange]'); await win.click('#t-save'); await win.waitForTimeout(300);
  const nbRecus = recus.length;
  await win.click('#b-home'); await win.click('[data-go=traitement]'); await win.waitForSelector('.lot');
  await win.click('#t-go'); await win.click('.modal .btn.pri'); await win.waitForSelector('.modal .subcard', { timeout: 60000 }); await win.click('.modal .btn.pri');
  const rt = recus.slice(nbRecus);
  ok(rt.length >= 1 && rt.every(m => m.a.join() === 'controle@exemple.fr' && m.de === 'apa.commun@exemple.fr' && /MODE TEST/.test(m.html) && /^\[TEST\]/.test(m.objet)), `mode test + Exchange : ${rt.length} message(s) [TEST] envoyé(s) à l'adresse de test seulement`);
  const pt = fs.readdirSync(CT.rapports);
  ok(pt.length === 1 && fs.readdirSync(CT.xml).length === 1 && fs.readdirSync(C.rapports).length === nbProd, 'mode test : rapport et XML dans les dossiers de test, production inchangée');
  await win.click('#b-home'); await win.waitForSelector('.tile');
  ok(/1 fichier\(s\)/.test(await win.textContent('[data-go=historique]')), 'mode test : historique de la base de test');
  // purge
  await win.click('[data-go=config]'); await win.click('.tabs button[data-t=test]'); await win.waitForSelector('#mt-pm'); await shot('17_mode_test_config');
  await win.click('#mt-pm'); await win.click('.modal .btn.danger, .modal .btn.pri'); await win.waitForTimeout(500);
  ok(/0 fichier\(s\) traité\(s\) · 0 mesure/.test(await win.textContent('#pane')), 'purge de la base de test');
  // retour au mode normal : production intacte
  await win.click('#mt-off'); await win.click('.modal .btn.pri');
  await win.waitForFunction(() => !document.body.classList.contains('mode-test') && document.querySelector('.tile'), null, { timeout: 20000 });
  ok(/3 fichier\(s\)/.test(await win.textContent('[data-go=historique]')), 'retour au mode normal : historique de production intact');
  // ---------- droits de modification ----------
  await win.click('#b-home'); await win.click('[data-go=config]'); await win.click('.tabs button[data-t=droits]'); await win.waitForSelector('#g-c');
  await win.fill('#g-c', 'CEA\\MCurie'); await win.fill('#g-n', 'Marie Curie'); await win.click('#g-add');
  await win.click('#g-save'); await win.fill('.modal #mt-x', 'nomination pour le test'); await win.click('.modal .btn.pri'); await win.waitForTimeout(500);
  await shot('18_droits');
  ok(/mcurie/.test(await win.textContent('#pane')) && /Marie Curie/.test(await win.textContent('#pane')), 'droits : gestionnaire nommé (domaine retiré)');
  const dj = JSON.parse(fs.readFileSync(path.join(DATA, 'droits.json'), 'utf8'));
  ok(dj.gestionnaires[0].compte === 'mcurie' && dj.signature && (fs.statSync(path.join(DATA, 'droits.json')).mode & 0o222) === 0, 'droits : copie locale signée, en lecture seule');
  ok(/Liste signée par l'administrateur/.test(await win.textContent('#pane')), 'droits : liste signée reconnue');
  // sortie du mode administrateur : rôle gestionnaire
  await win.click('#b-admin'); await win.click('.modal .btn.pri');
  await win.waitForFunction(() => /🛠/.test(document.querySelector('#b-ident').textContent));
  await win.waitForSelector('.tile'); await win.waitForTimeout(300);
  eq_(await tuiles(), ['traitement', 'historique', 'referentiel', 'etalonnage', 'configmaj'], 'gestionnaire : traitement, historique, APA, étalonnage, mise à jour');
  await win.click('[data-go=referentiel]'); await win.waitForSelector('#liste tr.click'); await win.click('#liste tr.click'); await win.waitForSelector('.modal');
  const bg = await win.$$eval('.modal .mf button', b => b.map(x => x.textContent));
  ok(bg.includes('Enregistrer') && !bg.includes('Supprimer'), 'gestionnaire : modifier oui, supprimer non');
  await win.click('.modal [data-x]');
  await win.click('#b-home'); await win.click('[data-p*=maj]'); await win.waitForSelector('#mj-chk');
  eq_(await win.$$eval('.tabs button', b => b.map(x => x.dataset.t)), ['maj'], 'gestionnaire : Configuration limitée à Mise à jour');
  ok(await win.evaluate(() => api.remove('apa', 'x', { motif: 'test' }).then(() => false, e => /Mode administrateur requis/.test(e.message))), 'gestionnaire : suppression refusée par le programme');
  ok(await win.evaluate(() => api.droitsDefinir([], 'test').then(() => false, () => true)), 'gestionnaire : droits non modifiables');
  // l'administrateur retire le gestionnaire : rôle utilisateur
  await win.click('#b-admin'); await win.fill('#ad-m', 'motdepasse1'); await win.click('.modal .btn.pri'); await win.waitForSelector('#b-ident.admin');
  await win.click('#b-home'); await win.click('[data-go=config]'); await win.click('.tabs button[data-t=droits]'); await win.waitForSelector('[data-retirer]');
  await win.click('[data-retirer]'); await win.click('#g-save'); await win.fill('.modal #mt-x', 'fin du test'); await win.click('.modal .btn.pri'); await win.waitForTimeout(500);
  await win.click('#b-admin'); await win.click('.modal .btn.pri');
  await win.waitForFunction(() => /👤/.test(document.querySelector('#b-ident').textContent));
  await win.waitForSelector('.tile'); await win.waitForTimeout(300); await shot('19_utilisateur');
  eq_(await tuiles(), ['traitement', 'historique'], 'utilisateur : traitement et historique seulement');
  await win.evaluate(() => App.go('etalonnage')); await win.waitForTimeout(300);
  ok(await win.evaluate(() => App.cur.name) === 'home', 'utilisateur : écran Étalonnage inaccessible');
  ok(await win.evaluate(() => api.save('apa', { nom: 'x' }).then(() => false, e => /gestionnaire requis/.test(e.message))), 'utilisateur : modification refusée par le programme');
  ok(!errors.length, 'aucune erreur dans la console' + (errors.length ? ' : ' + errors.join(' | ') : ''));
  await app.close(); await EX.fermer();
  console.log('✓ test d\'interface réussi — captures : ' + OUT);
})().catch(async e => { console.error(e.message || e); try { await (global.W || {}).screenshot({ path: OUT + '/zz_echec.png' }); } catch (x) {} console.error(errors.join('\n')); process.exit(1); });
