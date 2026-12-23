/* Traitement des fichiers de comptage du LB5500 (côté fichiers) :
   1. analyse (aperçu) : lecture des CSV des dossiers LB5500-1 et LB5500-2, sans rien déplacer ni écrire ;
   2. validation d'un lot : rapports PDF, XML SARA, fichier d'erreurs, puis archivage du CSV (copie contrôlée, puis effacement).
   Le classeur APA-V3 effaçait le CSV au fil du traitement, sans aperçu, et écrasait un rapport ou un XML de même nom. */
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const Calc = require('../shared/calc');

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error(msg || 'délai dépassé')), ms))]);
async function dossierOk(d, ms = 6000) { if (!d) return false; return withTimeout(fsp.stat(d).then(s => s.isDirectory()), ms).catch(() => false); }

/* texte du fichier : UTF-8 s'il est valide, sinon Windows-1252 (export Windows habituel, « Pièce ») */
function decoder(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

/* nom libre dans un dossier : « nom.ext », sinon « nom-2.ext », « nom-3.ext »… */
function nomLibre(dir, nom) {
  const ext = path.extname(nom), base = nom.slice(0, nom.length - ext.length);
  let f = path.join(dir, nom), i = 2;
  while (fs.existsSync(f)) f = path.join(dir, `${base}-${i++}${ext}`);
  return f;
}

/* ---------- 1. analyse ---------- */
const RECENT_MS = 60000;
async function analyserFichier(chemin, lb, P, apas, dejaTraites) {
  const buf = await withTimeout(fsp.readFile(chemin), 20000, 'lecture trop longue');
  const st = await fsp.stat(chemin);
  const lot = Calc.analyser(decoder(buf), { fichier: path.basename(chemin), lb, csv: P.csv, etalonnage: P.etalonnage, sd: P.sd, apas, traitement: P.traitement });
  lot.id = lb + ':' + path.basename(chemin);
  lot.chemin = chemin; lot.sha = sha256(buf); lot.taille = st.size; lot.mtimeMs = st.mtimeMs;
  if (Date.now() - st.mtimeMs < RECENT_MS) { lot.recent = true; lot.alertes.unshift('Fichier modifié il y a moins d\'une minute : le compteur est peut-être encore en train de l\'écrire. Relancer l\'analyse dans un instant.'); }
  const d = dejaTraites && dejaTraites.get(lot.sha);
  if (d) lot.alertes.unshift(`Fichier identique déjà traité le ${new Date(d.updated_at).toLocaleString('fr-FR')} (${d.fichier}) : il serait traité une seconde fois.`);
  if (lot.type === 'definitif' && !Calc.emailValide((P.traitement || {}).emailSara))
    lot.erreurs.push('adresse SARA non configurée (Configuration → Traitement et mails, ou APA et destinataires → Import des adresses)');
  verifierSorties(lot, P);
  return lot;
}
/* rapports / XML de même nom déjà présents (cas d'un second comptage de la même semaine) */
function verifierSorties(lot, P) {
  lot.existants = [];
  if (lot.type === 'autre' || lot.erreurs.length || !lot.annee) return;
  const C = P.chemins || {};
  for (const g of lot.groupes) {
    const n = Calc.nomsSorties(lot, g.installation);
    if (C.rapports && fs.existsSync(path.join(C.rapports, n.pdf))) lot.existants.push(n.pdf);
    if (n.xml && C.xml && fs.existsSync(path.join(C.xml, n.xml))) lot.existants.push(n.xml);
  }
  if (lot.existants.length) lot.alertes.push(`Déjà présent(s) pour cette semaine : ${lot.existants.join(', ')}. Les nouveaux fichiers seront numérotés (-2, -3…) : rien n'est écrasé.`);
}
async function analyserDossiers(P, apas, dejaTraites) {
  const C = P.chemins || {};
  const res = { lots: [], dossiers: [] };
  for (const lb of Calc.LBS) {
    const dir = path.join(C.resultats || '', lb);
    const ok = C.resultats && await dossierOk(dir);
    res.dossiers.push({ lb, dir, ok });
    if (!ok) continue;
    const L = (await fsp.readdir(dir)).filter(f => /\.csv$/i.test(f)).sort((a, b) => a.localeCompare(b, 'fr'));
    for (const f of L) {
      try { res.lots.push(await analyserFichier(path.join(dir, f), lb, P, apas, dejaTraites)); }
      catch (e) { res.lots.push({ id: lb + ':' + f, fichier: f, lb, chemin: path.join(dir, f), type: 'autre', lignes: [], groupes: [], alertes: [], erreurs: ['lecture impossible : ' + e.message] }); }
    }
  }
  return res;
}

/* ---------- verrou : un seul poste traite les fichiers à la fois ----------
   Le verrou est « rafraîchi » toutes les minutes pendant le traitement : un traitement long (mails) n'est pas pris
   pour un verrou abandonné. Un verrou abandonné est renommé avant d'être effacé : deux postes ne peuvent pas le reprendre ensemble. */
async function verrou(dir, qui, dureeMax = 15 * 60000, rafraichir = 60000) {
  const f = path.join(dir, '.apa_comptage.verrou');
  for (let i = 0; i < 2; i++) {
    try {
      const h = await fsp.open(f, 'wx'); await h.writeFile(`${qui}\n${new Date().toISOString()}\n`); await h.close();
      const t = setInterval(() => { const d = new Date(); fsp.utimes(f, d, d).catch(() => {}); }, rafraichir);
      if (t.unref) t.unref();
      return async () => { clearInterval(t); await fsp.unlink(f).catch(() => {}); };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const st = await fsp.stat(f).catch(() => null);
      if (st && Date.now() - st.mtimeMs > dureeMax) {
        const ancien = f + '.' + process.pid + '.' + Date.now();
        if (await fsp.rename(f, ancien).then(() => true).catch(() => false)) await fsp.unlink(ancien).catch(() => {});
        continue;
      }
      const txt = await fsp.readFile(f, 'utf8').catch(() => '');
      throw new Error(`traitement en cours sur un autre poste (${txt.split('\n')[0] || 'inconnu'}) : réessayer dans quelques minutes`);
    }
  }
  throw new Error('verrou impossible');
}

/* ---------- 2. validation d'un lot ---------- */
async function archiver(src, dir) {
  await fsp.mkdir(dir, { recursive: true });
  const dest = nomLibre(dir, path.basename(src));
  await fsp.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
  const [a, b] = await Promise.all([fsp.stat(src), fsp.stat(dest)]);
  if (a.size !== b.size) throw new Error('copie incomplète de ' + path.basename(src));
  await fsp.unlink(src);
  return dest;
}
function exiger(C, cles) {
  const manque = cles.filter(k => !C[k]);
  if (manque.length) throw new Error('dossier(s) non configuré(s) : ' + manque.join(', ') + ' (Configuration → Dossiers)');
}

/* ctx : { P, pdf: async (html, fichier), rapport: (lot, groupe) => html, log, horodatage }
   Tout ou rien : rapports, copie d'archive et XML provisoires (.tmp) d'abord ; puis effacement du fichier du compteur ;
   puis renommage des XML (opération atomique : SARA ne voit jamais un fichier à moitié écrit). En cas d'échec, tout ce qui
   a été créé est retiré et le fichier du compteur est remis en place : relancer le traitement ne crée pas de doublon dans SARA.
   (Le classeur, et la version 1.0.0, pouvaient laisser un XML écrit pour une installation et le fichier à traiter.) */
async function valider(lot, ctx) {
  const P = ctx.P, C = P.chemins || {}, T = Object.assign({}, Calc.DEFAUTS.traitement, P.traitement || {});
  const log = ctx.log || (() => {});
  const buf = await withTimeout(fsp.readFile(lot.chemin), 30000, 'lecture du fichier trop longue (réseau ?)');
  if (sha256(buf) !== lot.sha) throw new Error('le fichier a changé depuis l\'aperçu : relancer l\'analyse');
  const sorties = { pdfs: [], xmls: [], archive: null, erreur: null };

  if (lot.type === 'autre') {
    exiger(C, ['autre']);
    const sous = lot.annee ? `${lot.annee}-${lot.semaine}` : 'sans-date';
    sorties.archive = await archiver(lot.chemin, path.join(C.autre, sous));
    return { sorties };
  }
  if (lot.erreurs.length) throw new Error(lot.erreurs.join(' ; '));
  exiger(C, ['rapports', 'erreur', lot.type].concat(lot.type === 'definitif' ? ['xml'] : []));
  for (const k of ['rapports', 'erreur', lot.type].concat(lot.type === 'definitif' ? ['xml'] : []))
    if (!await dossierOk(C[k])) throw new Error(`dossier inaccessible : ${C[k]}`);

  const crees = [];                 // fichiers à retirer en cas d'échec
  const xmls = [];                  // { tmp, final, installation, mesures }
  let sourceEffacee = false;
  try {
    // 1. rapports PDF (un par installation) et XML provisoires
    for (const g of lot.groupes) {
      const n = Calc.nomsSorties(lot, g.installation);
      const fpdf = nomLibre(C.rapports, n.pdf);
      await ctx.pdf(ctx.rapport(lot, g), fpdf); crees.push(fpdf);
      sorties.pdfs.push({ installation: g.installation, chemin: fpdf });
      const tx = g.lignes.filter(l => l.transmise);
      if (n.xml && tx.length) {
        const final = nomLibre(C.xml, n.xml), tmp = final + '.tmp';
        await fsp.writeFile(tmp, Calc.xmlSara({ nomApp: T.nomApp, email: T.emailSara, annee: lot.annee, semaine: lot.semaine, date_pose: lot.date_pose, date_retrait: lot.date_retrait, lignes: tx }), { flag: 'wx' });
        crees.push(tmp);
        xmls.push({ tmp, final, installation: g.installation, mesures: tx.length });
      }
    }
    // 2. copie d'archive contrôlée, puis effacement du fichier du compteur
    const dArch = path.join(C[lot.type], `${lot.annee}-${lot.semaine}`);
    await fsp.mkdir(dArch, { recursive: true });
    const arch = nomLibre(dArch, path.basename(lot.chemin));
    await fsp.copyFile(lot.chemin, arch, fs.constants.COPYFILE_EXCL); crees.push(arch);
    if (sha256(await fsp.readFile(arch)) !== lot.sha) throw new Error('copie d\'archive incorrecte de ' + lot.fichier);
    await fsp.unlink(lot.chemin); sourceEffacee = true;
    sorties.archive = arch;
    // 3. publication des XML pour SARA
    for (const x of xmls) {
      if (fs.existsSync(x.final)) throw new Error('fichier SARA apparu entre-temps : ' + path.basename(x.final));
      await fsp.rename(x.tmp, x.final);
      crees.splice(crees.indexOf(x.tmp), 1, x.final);
      sorties.xmls.push({ installation: x.installation, chemin: x.final, mesures: x.mesures });
    }
  } catch (e) {
    for (const f of crees) await fsp.unlink(f).catch(() => {});
    if (sourceEffacee) {
      const ok = await fsp.copyFile(sorties.archive, lot.chemin, fs.constants.COPYFILE_EXCL).then(() => true)
        .catch(() => fsp.writeFile(lot.chemin, buf, { flag: 'wx' }).then(() => true).catch(() => false));
      if (!ok) log('ATTENTION : fichier du compteur non remis en place : ' + lot.chemin);
    }
    throw e;
  }
  // 4. lignes non transmises : fichier d'erreurs de la semaine (ajout ; un échec ici n'annule pas le traitement)
  const nt = lot.lignes.filter(l => !l.transmise);
  if (nt.length) {
    const fe = path.join(C.erreur, Calc.nomsSorties(lot, null).erreur);
    const h = ctx.horodatage || new Date().toLocaleString('fr-FR');
    try {
      await fsp.appendFile(fe, nt.map(l => `${h} · ${l.correspondance ? 'Ligne non transmise' : 'Aucune correspondance trouvée'} pour la ligne ${l.ligne} du fichier: ${lot.fichier} (${lot.lb}, ${Calc.TYPES[lot.type].toLowerCase()}); Filtre:${l.nom}; ${l.problemes.join(', ')}`).join('\r\n') + '\r\n');
      sorties.erreur = fe;
    } catch (e) { log('Fichier d\'erreurs non écrit (' + fe + ') : ' + e.message); sorties.erreurEcriture = e.message; }
  }
  return { sorties };
}

/* test d'accès aux dossiers configurés (lecture / écriture) */
async function testerDossiers(C) {
  const out = {};
  for (const [k, d] of Object.entries(C || {})) {
    if (!d) { out[k] = { ok: false, msg: 'non configuré' }; continue; }
    const ok = await dossierOk(d);
    if (!ok) { out[k] = { ok: false, msg: 'inaccessible' }; continue; }
    const t = path.join(d, '.apa_test_' + process.pid);
    const w = await withTimeout(fsp.writeFile(t, 'ok').then(() => fsp.unlink(t)).then(() => true), 6000).catch(() => false);
    out[k] = { ok: w, msg: w ? 'accessible' : 'lecture seule' };
  }
  for (const lb of Calc.LBS) if (C && C.resultats) out[lb] = (await dossierOk(path.join(C.resultats, lb))) ? { ok: true, msg: 'accessible' } : { ok: false, msg: 'dossier ' + lb + ' absent' };
  return out;
}

module.exports = { decoder, sha256, nomLibre, analyserFichier, analyserDossiers, verifierSorties, verrou, valider, archiver, testerDossiers, dossierOk };
