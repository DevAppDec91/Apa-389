/* Tests du traitement des fichiers (sans Electron) : analyse des dossiers, validation, archivage, XML, erreurs, verrou, mails */
'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const T = require('../src/main/traitement');
const Mail = require('../src/main/mail');
const Calc = require('../src/shared/calc');
const Rapport = require('../src/shared/rapport');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-'));
  const C = {}; for (const k of ['resultats', 'definitif', 'depistage', 'autre', 'erreur', 'xml', 'rapports']) { C[k] = path.join(tmp, k); fs.mkdirSync(C[k]); }
  for (const lb of Calc.LBS) fs.mkdirSync(path.join(C.resultats, lb));
  const P = { chemins: C, csv: Calc.DEFAUTS.csv, traitement: Object.assign({}, Calc.DEFAUTS.traitement, { emailSara: 'sara@exemple.fr' }), etalonnage: Calc.DEFAUTS.etalonnage, sd: Calc.DEFAUTS.sd };
  const apas = [{ id: 'a1', installation: 'INB 35', nom: 'A03 Bat 387 Pièce 15C', sara_id: 38, actif: 1 }, { id: 'a2', installation: 'INB 72', nom: 'A02 Bat 108 Pièce 2 MASSIF', sara_id: 240, actif: 1 }];
  const ligne1 = 'Rapport;08/12/2026 14:32:10;;Temps;;Alpha;Beta\r\n';
  // fichier en Windows-1252 (« Pièce »)
  fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'def.csv'), Buffer.from(ligne1 + 'A03 Bat 387 Pièce 15C;1;;600.00;;100;2000\r\nInconnu;2;;600.00;;3;4\r\n', 'latin1'));
  fs.writeFileSync(path.join(C.resultats, 'LB5500-2', 'dep.csv'), ligne1 + 'A02 Bat 108 Pièce 2 MASSIF;1;;60.00;;10;300\r\n');
  fs.writeFileSync(path.join(C.resultats, 'LB5500-2', 'bruit.csv'), ligne1 + 'BDF;1;;3600.00;;10;300\r\n');
  fs.writeFileSync(path.join(C.resultats, 'LB5500-2', 'notes.txt'), 'pas un csv');

  let r = await T.analyserDossiers(P, apas, new Map());
  eq(r.dossiers.map(d => d.ok), [true, true], 'dossiers LB trouvés');
  eq(r.lots.map(l => [l.lb, l.fichier, l.type]).sort(), [['LB5500-1', 'def.csv', 'definitif'], ['LB5500-2', 'bruit.csv', 'autre'], ['LB5500-2', 'dep.csv', 'depistage']], 'trois fichiers, types reconnus');
  const def = r.lots.find(l => l.fichier === 'def.csv'), dep = r.lots.find(l => l.fichier === 'dep.csv'), aut = r.lots.find(l => l.fichier === 'bruit.csv');
  ok(def.lignes[0].correspondance, 'Windows-1252 : « Pièce » reconnu');
  ok(fs.existsSync(def.chemin), 'aperçu : rien n\'est déplacé');
  const sansSara = await T.analyserFichier(def.chemin, 'LB5500-1', Object.assign({}, P, { traitement: Calc.DEFAUTS.traitement }), apas, new Map());
  ok(sansSara.erreurs.some(e => /adresse SARA non configurée/.test(e)), 'sans adresse SARA : mesure définitive bloquée');

  // validation du fichier définitif
  const pdfs = [];
  const ctx = { P, pdf: async (html, f) => { pdfs.push(f); fs.writeFileSync(f, html, { flag: 'wx' }); }, rapport: (lot, g) => Rapport.html({ lot, groupe: g }), horodatage: 'H' };
  let v = await T.valider(def, ctx);
  ok(!fs.existsSync(def.chemin), 'CSV retiré du dossier du LB');
  ok(fs.existsSync(path.join(C.definitif, '2026-49', 'def.csv')), 'CSV archivé dans Definitif\\2026-49');
  eq(v.sorties.pdfs.map(p => path.basename(p.chemin)), ['APA-definitif-INB 35-2026-S49.pdf'], 'rapport PDF');
  const xml = fs.readFileSync(path.join(C.xml, 'APA-INB 35-2026-49.xml'), 'utf8');
  ok(xml.includes('<IdPtCtrlApa>38</IdPtCtrlApa>') && !xml.includes('Inconnu') && (xml.match(/<ID_MESURE>/g) || []).length === 1, 'XML : seule la ligne reconnue');
  const err = fs.readFileSync(path.join(C.erreur, 'Erreur-2026-49.txt'), 'utf8');
  ok(/Aucune correspondance trouvée pour la ligne 3 du fichier: def\.csv/.test(err), 'fichier d\'erreurs');
  ok(fs.readFileSync(pdfs[0], 'utf8').includes('class="rouge"'), 'ligne inconnue en rouge dans le rapport');

  // second comptage de la même semaine : rien n'est écrasé
  fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'def.csv'), Buffer.from(ligne1 + 'A03 Bat 387 Pièce 15C;1;;600.00;;120;2000\r\n', 'latin1'));
  r = await T.analyserDossiers(P, apas, new Map([[def.sha, { updated_at: new Date().toISOString(), fichier: 'def.csv' }]]));
  const def2 = r.lots.find(l => l.fichier === 'def.csv');
  ok(def2.alertes.some(a => /Déjà présent/.test(a)), 'aperçu : rapport et XML déjà présents signalés');
  v = await T.valider(def2, ctx);
  ok(fs.existsSync(path.join(C.xml, 'APA-INB 35-2026-49-2.xml')) && fs.existsSync(path.join(C.rapports, 'APA-definitif-INB 35-2026-S49-2.pdf')), 'nouveaux fichiers numérotés -2');
  ok(fs.existsSync(path.join(C.definitif, '2026-49', 'def-2.csv')), 'archive : pas d\'écrasement du CSV précédent');
  // fichier identique déjà traité
  fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'copie.csv'), Buffer.from(ligne1 + 'A03 Bat 387 Pièce 15C;1;;600.00;;120;2000\r\n', 'latin1'));
  r = await T.analyserDossiers(P, apas, new Map([[def2.sha, { updated_at: new Date().toISOString(), fichier: 'def.csv' }]]));
  ok(r.lots.find(l => l.fichier === 'copie.csv').alertes[0].startsWith('Fichier identique déjà traité'), 'doublon d\'un fichier déjà traité signalé');
  fs.unlinkSync(path.join(C.resultats, 'LB5500-1', 'copie.csv'));

  // dépistage : rapport, pas de XML
  v = await T.valider(dep, ctx);
  eq([v.sorties.pdfs.length, v.sorties.xmls.length], [1, 0], 'dépistage : rapport sans XML');
  ok(fs.existsSync(path.join(C.depistage, '2026-49', 'dep.csv')), 'dépistage archivé');
  // autre
  v = await T.valider(aut, ctx);
  ok(fs.existsSync(path.join(C.autre, '2026-49', 'bruit.csv')), 'autre : archivé sans traitement');

  // fichier modifié entre l'aperçu et la validation
  fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'm.csv'), ligne1 + 'A03 Bat 387 Pièce 15C;1;;600.00;;1;1\r\n');
  r = await T.analyserDossiers(P, apas, new Map());
  const m = r.lots[0]; fs.appendFileSync(m.chemin, 'x;1;;600;;1;1\r\n');
  await assert.rejects(T.valider(m, ctx), /a changé depuis l'aperçu/); n++;
  ok(fs.existsSync(m.chemin), 'fichier modifié : laissé en place');
  // dossier non configuré
  r = await T.analyserDossiers(P, apas, new Map());
  await assert.rejects(T.valider(r.lots[0], Object.assign({}, ctx, { P: Object.assign({}, P, { chemins: Object.assign({}, C, { xml: '' }) }) })), /non configuré\(s\) : xml/); n++;
  ok(fs.existsSync(r.lots[0].chemin), 'dossier manquant : fichier laissé en place');
  // échec de l'écriture du rapport : le CSV reste à traiter
  await assert.rejects(T.valider(r.lots[0], Object.assign({}, ctx, { pdf: async () => { throw new Error('imprimante'); } })), /imprimante/); n++;
  ok(fs.existsSync(r.lots[0].chemin), 'échec PDF : fichier laissé en place');

  // tout ou rien : échec sur la 2e installation -> aucun XML, aucun rapport, aucune archive, fichier remis en place
  {
    fs.writeFileSync(path.join(C.resultats, 'LB5500-1', 'deux.csv'), Buffer.from(ligne1 + 'A03 Bat 387 Pièce 15C;1;;600.00;;100;2000\r\nA02 Bat 108 Pièce 2 MASSIF;1;;600.00;;50;900\r\n', 'latin1'));
    const avant = { x: fs.readdirSync(C.xml).length, r: fs.readdirSync(C.rapports).length };
    r = await T.analyserDossiers(P, apas, new Map());
    const L2 = r.lots.find(l => l.fichier === 'deux.csv');
    ok(L2.recent && L2.alertes[0].startsWith('Fichier modifié il y a moins d\'une minute'), 'fichier en cours d\'écriture signalé');
    eq(L2.groupes.length, 2, 'deux installations');
    let k = 0;
    await assert.rejects(T.valider(L2, Object.assign({}, ctx, { pdf: async (h, f) => { if (++k === 2) throw new Error('PDF impossible'); fs.writeFileSync(f, h); } })), /PDF impossible/); n++;
    eq({ x: fs.readdirSync(C.xml).length, r: fs.readdirSync(C.rapports).length }, avant, 'échec : ni XML ni rapport laissés (pas de doublon SARA au nouvel essai)');
    ok(fs.existsSync(L2.chemin) && !fs.readdirSync(C.xml).some(f => f.endsWith('.tmp')), 'échec : fichier du compteur en place, pas de fichier provisoire');
    // échec après l'effacement du fichier du compteur : il est remis en place depuis l'archive
    k = 0;
    await assert.rejects(T.valider(L2, Object.assign({}, ctx, { pdf: async (h, f) => { fs.writeFileSync(f, h); if (++k === 2) fs.writeFileSync(path.join(C.xml, 'APA-INB 35-2026-49-3.xml'), 'concurrent'); } })), /apparu entre-temps/); n++;
    ok(fs.existsSync(L2.chemin) && T.sha256(fs.readFileSync(L2.chemin)) === L2.sha, 'échec tardif : fichier du compteur restauré à l\'identique');
    ok(!fs.existsSync(path.join(C.definitif, '2026-49', 'deux.csv')) && !fs.existsSync(path.join(C.xml, 'APA-INB 72-2026-49.xml')), 'échec tardif : archive et XML retirés');
    fs.unlinkSync(path.join(C.xml, 'APA-INB 35-2026-49-3.xml'));
    v = await T.valider(L2, ctx);
    eq(v.sorties.xmls.map(x => path.basename(x.chemin)), ['APA-INB 35-2026-49-3.xml', 'APA-INB 72-2026-49.xml'], 'nouvel essai : un XML par installation');
  }

  // verrou
  const lib = await T.verrou(C.resultats, 'poste A');
  await assert.rejects(T.verrou(C.resultats, 'poste B'), /autre poste \(poste A\)/); n++;
  await lib(); const lib2 = await T.verrou(C.resultats, 'poste B'); await lib2(); n++;
  // verrou rafraîchi pendant un long traitement, repris s'il est abandonné
  const fv = path.join(C.resultats, '.apa_comptage.verrou');
  const lib3 = await T.verrou(C.resultats, 'poste A', 15 * 60000, 50);
  const vieux = new Date(Date.now() - 3600000); fs.utimesSync(fv, vieux, vieux);
  await new Promise(res => setTimeout(res, 150));
  ok(Date.now() - fs.statSync(fv).mtimeMs < 5000, 'verrou rafraîchi pendant le traitement');
  await assert.rejects(T.verrou(C.resultats, 'poste B'), /poste A/); n++;
  await lib3();
  fs.writeFileSync(fv, 'poste C\n'); fs.utimesSync(fv, vieux, vieux);
  const lib4 = await T.verrou(C.resultats, 'poste B'); ok(fs.readFileSync(fv, 'utf8').startsWith('poste B'), 'verrou abandonné repris'); await lib4();

  // test des dossiers
  const td = await T.testerDossiers(Object.assign({}, C, { xml: path.join(tmp, 'absent') }));
  ok(td.rapports.ok && !td.xml.ok && td['LB5500-1'].ok, 'test des dossiers');

  // mail
  const msg = Mail.message({ destinataires: ['jean.dupont@exemple.fr', 'paul.martin@exemple.fr'], pdf: '\\\\alba\\spr\\Rapport\\APA-definitif-INB 35-2026-S49.pdf', nomFichier: 'APA-definitif-INB 35-2026-S49.pdf', signature: 'X' });
  eq(msg.to, 'jean.dupont@exemple.fr; paul.martin@exemple.fr', 'destinataires');
  ok(msg.html.includes('href="file://alba/spr/Rapport/APA-definitif-INB%2035-2026-S49.pdf"'), 'lien vers le rapport (partage réseau)');
  eq(Mail.fileUrl('C:\\Rapports\\a b.pdf'), 'file:///C:/Rapports/a%20b.pdf', 'lien vers un disque local');
  eq(await Mail.envoyer(msg, 'aucun'), { ok: true, msg: 'envoi désactivé' }, 'envoi désactivé');
  ok(/ConvertFrom-Json/.test(Mail.SCRIPT) && !/Invoke-Expression|iex /i.test(Mail.SCRIPT), 'script Outlook sans exécution de texte');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`✓ ${n} vérifications réussies (traitement des fichiers)`);
})().catch(e => { console.error(e); process.exit(1); });
