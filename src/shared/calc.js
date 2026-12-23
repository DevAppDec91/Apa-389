/* Calculs APA partagés (interface + processus principal + tests).
   Reprise des macros du classeur APA-V3.xlsm (UserForm1 : Importer_Click, TraiterFichiersCSV, CopierValeursPDF, Export_SARA)
   avec les corrections suivantes :
   - semaine et année déduites de la date de retrait (le classeur prenait l'année choisie dans la liste et donnait
     « semaine 0 » la première semaine de janvier, avec une date de retrait reculée d'une semaine de trop) ;
   - un rapport, un XML SARA et un envoi par installation présente dans le fichier (le classeur nommait tout d'après
     la dernière installation lue et n'écrivait qu'aux destinataires de celle-ci) ;
   - type de mesure reconnu d'après les temps de comptage configurés (et non le texte exact « 600.00 » / « 60.00 ») ;
   - comptages illisibles signalés (Val() du classeur les comptait 0) ; correspondance des noms insensible aux espaces
     en trop et à la casse. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  const LBS = ['LB5500-1', 'LB5500-2'];
  const TYPES = { definitif: 'Mesure définitive', depistage: 'Mesure de dépistage', autre: 'Autre (non traité)' };

  /* ---------- valeurs par défaut (valeurs du classeur APA-V3, feuille Config) ---------- */
  const DEFAUTS = {
    etalonnage: {
      'LB5500-1': { definitif: { tps: 600, rdtA: 0.3807, tpsBdf: 60, bdfA: 0.3, rdtB: 0.5504, bdfB: 3.16 },
                    depistage: { tps: 60, rdtA: 0.3807, tpsBdf: 60, bdfA: 0.3, rdtB: 0.5504, bdfB: 3.16 } },
      'LB5500-2': { definitif: { tps: 600, rdtA: 0.3956, tpsBdf: 60, bdfA: 0.41, rdtB: 0.5524, bdfB: 3.5 },
                    depistage: { tps: 60, rdtA: 0.3956, tpsBdf: 60, bdfA: 0.41, rdtB: 0.5524, bdfB: 3.5 } }
    },
    sd: { definitif: { a: 0.02, b: 0.035 }, depistage: { a: 0.1, b: 0.135 } },
    /* format du fichier exporté par le LB5500 (numéros de ligne et de colonne à partir de 1) */
    csv: { separateur: ';', ligneDate: 1, colDate: 2, formatDate: 'jma', colTemps: 4, premiereLigne: 2, colNom: 1, colA: 6, colB: 7 },
    traitement: { semaine: 'excel', dureePose: 7, emailSara: '', nomApp: 'APA', mail: 'outlook', domaine: 'cea.fr', joindrePdf: false, signature: '' },
    chemins: { resultats: '', definitif: '', depistage: '', autre: '', erreur: '', xml: '', rapports: '' },
    rapport: { entete: ['Direction du CEA/PARIS-SACLAY', 'Département de Sécurité Protection Santé', "Service de Protection contre les Rayonnements et de surveillance de l'Environnement"], titre: "RAPPORT D'ANALYSE" }
  };

  /* ---------- nombres et textes ---------- */
  function num(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = String(v).trim().replace(/\s|\u00a0/g, '');
    if (s === '') return null;
    if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');   // virgule décimale
    if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return null;
    return parseFloat(s);
  }
  const norm = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  /* arrondi de VBA (Round) : au plus proche, égalité vers le chiffre pair */
  function roundVBA(x, d = 4) {
    const f = Math.pow(10, d), y = x * f, r = Math.round(y);
    const ecart = Math.abs(y - Math.trunc(y));
    if (Math.abs(ecart - 0.5) < 1e-9) { const t = Math.trunc(y); return (t % 2 === 0 ? t : t + Math.sign(y)) / f; }
    return r / f;
  }

  /* ---------- CSV ---------- */
  function parseCsv(text, sep) {
    text = String(text || '').replace(/^\uFEFF/, '');
    if (!sep) { const l = text.split(/\r?\n/)[0] || ''; sep = l.includes(';') ? ';' : l.includes('\t') ? '\t' : ','; }
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
      if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every(x => String(x).trim() === '')) rows.pop();
    return rows.map(r => r.map(x => String(x).trim()));
  }
  const cellule = (rows, l, c) => ((rows[l - 1] || [])[c - 1] ?? '').trim();

  /* ---------- dates (dates « civiles » manipulées en UTC pour éviter les décalages d'heure d'été) ---------- */
  const ymd = d => d.toISOString().slice(0, 10);
  const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
  const plusJours = (iso, n) => ymd(new Date(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') + n * DAY));
  /* date lue dans le fichier : jj/mm/aaaa (ou mm/jj/aaaa selon le réglage), aaaa-mm-jj, heure facultative ;
     renvoie « aaaa-mm-jjThh:mm:ss » ou null */
  function parseDate(s, format = 'jma') {
    s = String(s || '').trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s), y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else {
      m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+(\d{1,2})[:h](\d{2})(?::(\d{2}))?)?/.exec(s);
      if (!m) return null;
      y = +m[3]; if (y < 100) y += 2000;
      [d, mo] = format === 'mja' ? [+m[2], +m[1]] : [+m[1], +m[2]];
    }
    const dt = utc(y, mo, d);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    const p = n => String(n || 0).padStart(2, '0');
    return `${ymd(dt)}T${p(m[4])}:${p(m[5])}:${p(m[6])}`;
  }
  /* NO.SEMAINE d'Excel (type 1) : semaines du dimanche au samedi, la semaine du 1er janvier est la semaine 1 */
  function semaineExcel(iso) {
    const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'), y = d.getUTCFullYear();
    const j1 = utc(y, 1, 1), doy = Math.round((d - j1) / DAY);
    return Math.floor((doy + j1.getUTCDay()) / 7) + 1;
  }
  /* semaine ISO 8601 (lundi au dimanche, la semaine du premier jeudi est la semaine 1) */
  function semaineIso(iso) {
    const d = new Date(iso.slice(0, 10) + 'T00:00:00Z');
    const jeudi = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * DAY);
    const y = jeudi.getUTCFullYear();
    return { semaine: 1 + Math.floor(Math.round((jeudi - utc(y, 1, 1)) / DAY) / 7), annee: y };
  }
  /* Dates du prélèvement d'après la date du comptage :
     retrait = jeudi de la semaine précédant le comptage ; pose = retrait - durée de pose ;
     semaine et année = celles du jeudi de retrait (numérotation Excel comme le classeur, ou ISO). */
  function datesLot(dateComptage, { semaine = 'excel', dureePose = 7 } = {}) {
    const d = new Date(dateComptage.slice(0, 10) + 'T00:00:00Z'), jour = d.getUTCDay();   // 0 = dimanche
    // jeudi de la semaine du comptage : lundi + 3 (ISO) ou dimanche + 4 (Excel), puis une semaine plus tôt
    const jeudi = semaine === 'iso' ? -((jour + 6) % 7) + 3 : -jour + 4;
    const retrait = plusJours(dateComptage, jeudi - 7);
    const pose = plusJours(retrait, -(+dureePose || 7));
    if (semaine === 'iso') { const s = semaineIso(retrait); return { date_retrait: retrait, date_pose: pose, semaine: s.semaine, annee: s.annee }; }
    return { date_retrait: retrait, date_pose: pose, semaine: semaineExcel(retrait), annee: +retrait.slice(0, 4) };
  }
  /* Ce que donnait le classeur APA-V3 (pour comparaison et pour l'aide) */
  function datesClasseurV3(dateComptage, anneeChoisie, dureePose = 7) {
    const sem = semaineExcel(dateComptage) - 1;
    const d = new Date(dateComptage.slice(0, 10) + 'T00:00:00Z');
    let retrait = plusJours(dateComptage, -d.getUTCDay() + 4 - 7);
    if (sem === 0) retrait = plusJours(retrait, -7);
    return { date_retrait: retrait, date_pose: plusJours(retrait, -dureePose), semaine: sem, annee: anneeChoisie };
  }

  /* ---------- activité ---------- */
  /* A (Bq/filtre) = ((coups / temps) - (BDF / temps BDF)) / rendement, arrondie à 4 décimales ;
     sous le seuil de décision (SD), c'est le SD qui est retenu (comme le classeur) */
  function activite(coups, tps, bdf, tpsBdf, rdt) {
    if (coups === null || !(tps > 0) || !(rdt > 0) || !(tpsBdf > 0)) return null;
    return roundVBA(((coups / tps) - (bdf / tpsBdf)) / rdt, 4);
  }
  function etalonnageDe(E, lb, type) {
    const e = ((E || DEFAUTS.etalonnage)[lb] || {})[type];
    if (!e) return null;
    return { tps: num(e.tps), rdtA: num(e.rdtA), tpsBdf: num(e.tpsBdf), bdfA: num(e.bdfA), rdtB: num(e.rdtB), bdfB: num(e.bdfB) };
  }
  function controleEtalonnage(e) {
    const err = [];
    if (!e) return ['étalonnage absent'];
    for (const [k, lib] of [['tps', 'temps de comptage'], ['tpsBdf', 'temps du bruit de fond'], ['rdtA', 'rendement α'], ['rdtB', 'rendement β']]) if (!(e[k] > 0)) err.push(lib + ' manquant ou nul');
    for (const [k, lib] of [['rdtA', 'rendement α'], ['rdtB', 'rendement β']]) if (e[k] > 1) err.push(lib + ' supérieur à 1');
    for (const [k, lib] of [['bdfA', 'bruit de fond α'], ['bdfB', 'bruit de fond β']]) if (e[k] === null || e[k] < 0) err.push(lib + ' manquant');
    return err;
  }

  /* ---------- analyse d'un fichier du LB5500 ---------- */
  /* type d'après la colonne « temps » : temps de comptage définitif ou de dépistage configuré le plus fréquent
     (le classeur prenait la première ligne : une seule ligne comptée 60 s en tête faisait passer tout le fichier en dépistage) */
  function typeFichier(rows, csv, E, lb) {
    const def = etalonnageDe(E, lb, 'definitif'), dep = etalonnageDe(E, lb, 'depistage');
    let nDef = 0, nDep = 0;
    for (let l = 1; l <= rows.length; l++) {
      const t = num(cellule(rows, l, csv.colTemps));
      if (t === null) continue;
      if (def && Math.abs(t - def.tps) < 1e-6) nDef++;
      else if (dep && Math.abs(t - dep.tps) < 1e-6) nDep++;
    }
    if (!nDef && !nDep) return { type: 'autre', temps: null };
    return nDef >= nDep ? { type: 'definitif', temps: def.tps, mixte: nDep > 0 } : { type: 'depistage', temps: dep.tps, mixte: nDef > 0 };
  }

  /* index du référentiel : nom du filtre (normalisé) -> APA actif */
  function indexApa(apas) {
    const ix = new Map(), doublons = [];
    for (const a of apas || []) {
      if (a.deleted || a.actif === 0 || a.actif === false) continue;
      const k = norm(a.nom); if (!k) continue;
      if (ix.has(k)) { doublons.push(a.nom); continue; }   // le classeur prenait la première ligne trouvée
      ix.set(k, a);
    }
    return { ix, doublons };
  }

  /* opts : { fichier, lb, csv, etalonnage, sd, apas, traitement } ; renvoie le « lot » à afficher puis à valider */
  function analyser(text, opts) {
    const csv = Object.assign({}, DEFAUTS.csv, opts.csv || {});
    const T = Object.assign({}, DEFAUTS.traitement, opts.traitement || {});
    const rows = parseCsv(text, csv.separateur);
    const lot = { fichier: opts.fichier, lb: opts.lb, type: 'autre', temps: null, date_comptage: null, lignes: [], groupes: [], alertes: [], erreurs: [] };
    const brute = cellule(rows, csv.ligneDate, csv.colDate);
    lot.date_comptage = parseDate(brute, csv.formatDate);
    if (!rows.length) { lot.erreurs.push('fichier vide'); return lot; }
    if (!lot.date_comptage) lot.erreurs.push(`date du comptage illisible (ligne ${csv.ligneDate}, colonne ${csv.colDate} : « ${brute} »)`);
    else Object.assign(lot, datesLot(lot.date_comptage, { semaine: T.semaine, dureePose: T.dureePose }));
    const tf = typeFichier(rows, csv, opts.etalonnage, opts.lb);
    lot.type = tf.type; lot.temps = tf.temps;
    if (lot.type === 'autre') return lot;
    if (tf.mixte) lot.alertes.push('Le fichier mélange des temps de comptage définitif et de dépistage : les lignes au temps minoritaire ne sont pas transmises.');

    const e = etalonnageDe(opts.etalonnage, opts.lb, lot.type);
    const pb = controleEtalonnage(e);
    if (pb.length) { lot.erreurs.push(`étalonnage ${opts.lb} (${TYPES[lot.type].toLowerCase()}) : ${pb.join(', ')}`); return lot; }
    lot.etalonnage = e;
    const sd = ((opts.sd || DEFAUTS.sd)[lot.type]) || { a: 0, b: 0 };
    lot.sd = { a: num(sd.a) || 0, b: num(sd.b) || 0 };
    const { ix, doublons } = indexApa(opts.apas);
    if (doublons.length) lot.alertes.push('Noms de filtres en double dans le référentiel (première fiche utilisée) : ' + [...new Set(doublons)].join(', '));

    const sansNom = [];
    for (let l = csv.premiereLigne; l <= rows.length; l++) {
      const nom = cellule(rows, l, csv.colNom);
      if (!nom) { if (num(cellule(rows, l, csv.colA)) !== null || num(cellule(rows, l, csv.colB)) !== null) sansNom.push(l); continue; }
      const ca = num(cellule(rows, l, csv.colA)), cb = num(cellule(rows, l, csv.colB)), tl = num(cellule(rows, l, csv.colTemps));
      const apa = ix.get(norm(nom)) || null;
      const L = { ligne: l, nom: apa ? apa.nom : nom, apa_id: apa ? apa.id : null, installation: apa ? apa.installation : null, sara_id: apa ? apa.sara_id : null,
        coups_a: ca, coups_b: cb, temps_ligne: tl, correspondance: !!apa, problemes: [] };
      if (!apa) L.problemes.push('aucune correspondance dans le référentiel');
      if (ca === null || cb === null) L.problemes.push('comptage illisible');
      // temps différent : l'activité calculée avec le temps configuré serait fausse (le classeur la transmettait quand même)
      const tempsFaux = tl !== null && Math.abs(tl - e.tps) > 1e-6;
      if (tempsFaux) L.problemes.push(`temps de mesure ${tl} s différent du temps configuré (${e.tps} s)`);
      const idSara = apa ? num(apa.sara_id) : null;
      if (apa && !(idSara > 0)) L.problemes.push('identifiant SARA manquant dans le référentiel');
      L.brut_a = activite(ca, e.tps, e.bdfA, e.tpsBdf, e.rdtA);
      L.brut_b = activite(cb, e.tps, e.bdfB, e.tpsBdf, e.rdtB);
      L.inf_a = L.brut_a !== null && L.brut_a < lot.sd.a; L.inf_b = L.brut_b !== null && L.brut_b < lot.sd.b;
      L.act_a = L.brut_a === null ? null : L.inf_a ? lot.sd.a : L.brut_a;
      L.act_b = L.brut_b === null ? null : L.inf_b ? lot.sd.b : L.brut_b;
      L.transmise = L.correspondance && L.act_a !== null && L.act_b !== null && !tempsFaux && idSara > 0;
      lot.lignes.push(L);
    }
    if (!lot.lignes.length) lot.erreurs.push('aucune ligne de mesure trouvée');
    if (sansNom.length) lot.alertes.push(`Ligne(s) ${sansNom.join(', ')} : comptages sans nom de filtre, ignorées.`);
    const vus = new Map();
    for (const L of lot.lignes) if (L.correspondance) vus.set(L.apa_id, (vus.get(L.apa_id) || []).concat([L.ligne]));
    const dbl = [...vus.values()].filter(v => v.length > 1);
    if (dbl.length) lot.alertes.push('Même filtre présent plusieurs fois dans le fichier (deux mesures transmises à SARA pour le même point) : '
      + dbl.map(v => `${lot.lignes.find(x => x.ligne === v[0]).nom} (lignes ${v.join(', ')})`).join(' ; '));
    regrouper(lot);
    return lot;
  }

  /* une sortie (rapport, XML, mail) par installation ; les lignes sans correspondance figurent en rouge dans chaque rapport */
  function regrouper(lot) {
    const inst = [...new Set(lot.lignes.filter(l => l.correspondance).map(l => l.installation))].sort((a, b) => String(a).localeCompare(String(b), 'fr'));
    lot.groupes = inst.map(i => ({ installation: i, lignes: lot.lignes.filter(l => l.installation === i) }));
    if (!lot.groupes.length && lot.lignes.length) lot.groupes = [{ installation: null, lignes: [] }];
    const orphelines = lot.lignes.filter(l => !l.correspondance);
    for (const g of lot.groupes) g.orphelines = orphelines;
    if (inst.length > 1) lot.alertes.push(`Le fichier contient ${inst.length} installations : un rapport, un fichier SARA et un envoi par installation.`);
    if (orphelines.length) lot.alertes.push(`${orphelines.length} ligne(s) sans correspondance dans le référentiel : affichées en rouge dans le rapport, non transmises à SARA.`);
    return lot;
  }

  /* modification manuelle des dates avant validation (aperçu) */
  function appliquerDates(lot, { date_pose, date_retrait, semaine, annee }) {
    if (date_retrait) lot.date_retrait = date_retrait;
    if (date_pose) lot.date_pose = date_pose;
    if (semaine) lot.semaine = +semaine;
    if (annee) lot.annee = +annee;
    return lot;
  }

  /* ---------- noms des fichiers produits ---------- */
  const propre = s => String(s ?? 'inconnue').replace(/[\\/:*?"<>|]/g, '_').trim();
  function nomsSorties(lot, installation) {
    const i = propre(installation || 'Installation inconnue');
    const t = lot.type === 'definitif' ? 'definitif' : 'depistage';
    return {
      pdf: `APA-${t}-${i}-${lot.annee}-S${lot.semaine}.pdf`,
      xml: lot.type === 'definitif' && installation ? `APA-${i}-${lot.annee}-${lot.semaine}.xml` : null,
      erreur: `Erreur-${lot.annee}-${lot.semaine}.txt`,
      archive: `${lot.annee}-${lot.semaine}`
    };
  }

  /* ---------- fichier XML pour SARA (même structure que Export_SARA du classeur) ---------- */
  const xe = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const nb = v => v === null || v === undefined ? '' : String(v).replace(',', '.');
  function xmlSara({ nomApp = 'APA', email, annee, semaine, date_pose, date_retrait, lignes }) {
    const CR = '\r\n', T = '\t';
    const el = (k, v) => `${T}<${k}>${xe(v)}</${k}>${CR}`;
    let s = `<?xml version="1.0" encoding="UTF-8"?>${CR}<SARA_XML>${CR}`;
    s += el('NomApp', nomApp) + el('Email', email) + el('Annee', annee) + el('Semaine', semaine);
    lignes.forEach((l, i) => {
      s += `<ID_MESURE>${CR}` + el('NumMesure', i + 1) + el('TypeDispositif', 'APA') + el('IdPtCtrlApa', l.sara_id) + el('DatePose', date_pose) + el('DatePrelevement', date_retrait)
        + el('MesureRadioElt1', nb(l.act_a)) + el('MesureRadioElt2', nb(l.act_b)) + el('MesureRadioElt3', '0') + '</ID_MESURE>';
    });
    return s + CR + '</SARA_XML>' + CR;
  }

  /* ---------- destinataires ---------- */
  function sansAccent(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  /* adresse prénom.nom@domaine (le classeur gardait les espaces en trop du prénom ou du nom dans l'adresse) */
  function emailDe(prenom, nom, domaine = 'cea.fr') {
    const p = sansAccent(prenom).trim().toLowerCase().replace(/\s+/g, '-'), n = sansAccent(nom).trim().toLowerCase().replace(/\s+/g, '-');
    return p && n ? `${p}.${n}@${String(domaine).replace(/^@/, '')}` : '';
  }
  const emailValide = e => /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[a-z]{2,}$/i.test(String(e || '').trim());

  /* ---------- fichier Excel de paramétrage des adresses ----------
     Feuille des destinataires : en-têtes Installation, Prénom, Nom, Adresse (ou Email, Mail, Courriel), Actif (facultatif).
     Feuille facultative « Paramètres » : une ligne « Adresse SARA » | adresse déclarée dans les fichiers SARA. */
  const cle = x => sansAccent(String(x ?? '')).toLowerCase().replace(/[^a-z]/g, '');
  const COLS = { installation: ['installation', 'inst', 'inb'], prenom: ['prenom', 'firstname'], nom: ['nom', 'name', 'lastname'],
    email: ['adresse', 'email', 'mail', 'courriel', 'adressemail', 'adresseelectronique', 'adressemel', 'mel'], actif: ['actif', 'active', 'etat'] };
  function colonnes(row) {
    const o = {};
    (row || []).forEach((h, i) => { const k = cle(h); for (const [c, L] of Object.entries(COLS)) if (o[c] === undefined && L.includes(k)) o[c] = i; });
    return o.installation !== undefined && (o.email !== undefined || o.nom !== undefined) ? o : null;
  }
  const NON = new Set(['non', 'no', '0', 'false', 'faux', 'inactif', 'desactive', 'desactivee', 'n']);
  function lireAdresses(classeur, { domaine = DEFAUTS.traitement.domaine } = {}) {
    const res = { feuille: null, lignes: [], emailSara: null, erreurs: [] };
    for (const sh of (classeur && classeur.sheets) || []) {
      for (const row of sh.rows || []) {
        const k = cle(row && row[0]);
        if (k.includes('sara') && row[1]) { const e = String(row[1]).trim(); if (emailValide(e)) res.emailSara = e; else res.erreurs.push(`Adresse SARA invalide (feuille ${sh.name}) : ${e}`); }
      }
    }
    let sh = null, cols = null, l0 = 0;
    for (const s of (classeur && classeur.sheets) || []) {
      for (let i = 0; i < Math.min(10, (s.rows || []).length) && !cols; i++) { const c = colonnes(s.rows[i]); if (c) { sh = s; cols = c; l0 = i; } }
      if (cols) break;
    }
    if (!cols) { if (!res.emailSara) res.erreurs.push('Aucune feuille avec les colonnes Installation et Adresse (ou Nom) n\'a été trouvée.'); return res; }
    res.feuille = sh.name;
    const vus = new Map();
    for (let i = l0 + 1; i < sh.rows.length; i++) {
      const r = sh.rows[i] || [], v = c => cols[c] === undefined ? '' : String(r[cols[c]] ?? '').trim();
      const o = { ligne: i + 1, installation: v('installation'), prenom: v('prenom'), nom: v('nom'), email: v('email').replace(/^mailto:/i, ''), actif: 1, erreurs: [], deduite: false };
      if (!o.installation && !o.nom && !o.email && !o.prenom) continue;
      if (cols.actif !== undefined && NON.has(cle(r[cols.actif]))) o.actif = 0;
      if (!o.email && o.nom) { o.email = emailDe(o.prenom, o.nom, domaine); o.deduite = true; }
      o.email = o.email.toLowerCase();
      if (!o.installation) o.erreurs.push('installation manquante');
      if (!emailValide(o.email)) o.erreurs.push(o.email ? 'adresse invalide : ' + o.email : 'adresse manquante');
      const k = norm(o.installation) + '|' + o.email;
      if (!o.erreurs.length && vus.has(k)) o.erreurs.push(`en double (ligne ${vus.get(k)})`);
      vus.set(k, vus.get(k) || o.ligne);
      res.lignes.push(o);
    }
    return res;
  }
  /* comparaison avec les destinataires enregistrés : clé installation + adresse */
  function comparerAdresses(existants, lignes) {
    const k = d => norm(d.installation) + '|' + String(d.email || '').trim().toLowerCase();
    const ex = new Map((existants || []).filter(d => !d.deleted).map(d => [k(d), d]));
    const out = { nouveaux: [], modifies: [], identiques: [], absents: [], erreurs: [] };
    const presents = new Set();
    for (const l of lignes) {
      if (l.erreurs.length) { out.erreurs.push(l); continue; }
      const d = ex.get(k(l)); presents.add(k(l));
      if (!d) out.nouveaux.push(l);
      else if (d.installation !== l.installation || (d.prenom || '') !== l.prenom || (d.nom || '') !== l.nom || (d.actif === 0 || d.actif === false ? 0 : 1) !== l.actif) out.modifies.push({ id: d.id, avant: d, apres: l });
      else out.identiques.push(l);
    }
    for (const [kk, d] of ex) if (!presents.has(kk)) out.absents.push(d);
    return out;
  }

  const fr = (iso) => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';
  const fmt = (v, d = 4) => v === null || v === undefined ? '—' : Number(v).toLocaleString('fr-FR', { maximumFractionDigits: d });

  return { DAY, LBS, TYPES, DEFAUTS, num, norm, roundVBA, parseCsv, parseDate, semaineExcel, semaineIso, datesLot, datesClasseurV3, plusJours,
    activite, etalonnageDe, controleEtalonnage, typeFichier, indexApa, analyser, regrouper, appliquerDates, nomsSorties, xmlSara, emailDe, emailValide, lireAdresses, comparerAdresses, fr, fmt, propre };
});
