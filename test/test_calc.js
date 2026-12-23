/* Tests des calculs APA : semaines, dates de pose/retrait, activités, seuils de décision, lecture du fichier LB5500, XML SARA */
'use strict';
const assert = require('assert');
const C = require('../src/shared/calc');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };
const near = (a, b, m, eps = 1e-9) => ok(Math.abs(a - b) < eps, `${m} : ${a} ≠ ${b}`);

/* ---- nombres ---- */
eq(C.num('600.00'), 600, 'point décimal'); eq(C.num('0,35'), 0.35, 'virgule décimale'); eq(C.num(''), null, 'vide');
eq(C.num('12abc'), null, 'texte : illisible (Val() du classeur donnait 12)'); eq(C.num(' 1 234 '), 1234, 'espaces');
eq(C.roundVBA(0.12345, 4), 0.1234, 'Round VBA : égalité vers le pair (bas)'); eq(C.roundVBA(0.12355, 4), 0.1236, 'Round VBA : égalité vers le pair (haut)');
eq(C.roundVBA(0.123456, 4), 0.1235, 'Round VBA ordinaire'); eq(C.roundVBA(-0.00004, 4), -0, 'Round VBA négatif');

/* ---- semaines : NO.SEMAINE d'Excel (type 1) et ISO, valeurs de référence calculées à part ---- */
for (const [d, w] of [['2026-01-01', 1], ['2026-01-03', 1], ['2026-01-04', 2], ['2026-12-03', 49], ['2026-12-31', 53], ['2027-01-02', 1], ['2027-01-03', 2], ['2027-03-11', 11], ['2028-12-31', 54], ['2023-01-01', 1], ['2023-01-07', 1], ['2023-01-08', 2]])
  eq(C.semaineExcel(d), w, 'NO.SEMAINE ' + d);
for (const [d, a, w] of [['2026-12-31', 2026, 53], ['2027-01-02', 2026, 53], ['2027-03-11', 2027, 10], ['2028-12-31', 2028, 52], ['2023-01-01', 2022, 52]])
  eq(C.semaineIso(d), { annee: a, semaine: w }, 'ISO ' + d);

/* ---- dates du prélèvement ---- */
// comptage le mardi 8/12/2026 : retrait le jeudi 3/12 (semaine 49), pose 7 jours avant
eq(C.datesLot('2026-12-08T14:00:00'), { date_retrait: '2026-12-03', date_pose: '2026-11-26', semaine: 49, annee: 2026 }, 'cas courant');
eq(C.datesLot('2026-12-08', { dureePose: 14 }).date_pose, '2026-11-19', 'pose 14 jours');
eq(C.datesLot('2026-12-08', { semaine: 'iso' }), { date_retrait: '2026-12-03', date_pose: '2026-11-26', semaine: 49, annee: 2026 }, 'ISO cas courant');
// identique au classeur hors changement d'année
for (const d of ['2026-03-10', '2026-06-18', '2026-09-25', '2026-11-30', '2025-05-07']) {
  const a = C.datesLot(d), b = C.datesClasseurV3(d, +d.slice(0, 4));
  eq([a.date_retrait, a.date_pose, a.semaine, a.annee], [b.date_retrait, b.date_pose, b.semaine, b.annee], 'conforme au classeur ' + d);
}
// changement d'année : le classeur donnait « semaine 0 » de l'année choisie et reculait le retrait d'une semaine de trop
const v3 = C.datesClasseurV3('2027-01-01', 2027);
eq([v3.semaine, v3.date_retrait], [0, '2026-12-17'], 'classeur : semaine 0, retrait 17/12');
eq(C.datesLot('2027-01-01'), { date_retrait: '2026-12-24', date_pose: '2026-12-17', semaine: 52, annee: 2026 }, 'corrigé : semaine 52 de 2026, retrait jeudi 24/12');
const v3b = C.datesClasseurV3('2027-01-05', 2027);
eq([v3b.semaine, v3b.annee, v3b.date_retrait], [1, 2027, '2026-12-31'], 'classeur : « 2027 semaine 1 » pour un retrait en 2026');
eq(C.datesLot('2027-01-05'), { date_retrait: '2026-12-31', date_pose: '2026-12-24', semaine: 53, annee: 2026 }, 'corrigé : semaine 53 de 2026');
eq(C.datesLot('2027-01-05', { semaine: 'iso' }).semaine, 53, 'ISO : semaine 53 de 2026');
// comptage un dimanche (semaine Excel : du dimanche au samedi)
eq(C.datesLot('2026-12-13').date_retrait, '2026-12-10', 'dimanche (Excel) : jeudi précédent de 3 jours');
eq(C.datesLot('2026-12-13', { semaine: 'iso' }).date_retrait, '2026-12-03', 'dimanche (ISO) : jeudi de la semaine précédente');

/* ---- dates lues ---- */
eq(C.parseDate('08/12/2026 14:32:10'), '2026-12-08T14:32:10', 'jj/mm/aaaa hh:mm:ss');
eq(C.parseDate('08/12/2026', 'mja'), '2026-08-12T00:00:00', 'mm/jj/aaaa');
eq(C.parseDate('2026-12-08 09:05'), '2026-12-08T09:05:00', 'ISO');
eq(C.parseDate('31/02/2026'), null, 'date impossible'); eq(C.parseDate('Date'), null, 'texte');

/* ---- activité (formule du classeur) ---- */
const E1 = C.etalonnageDe(null, 'LB5500-1', 'definitif');
near(C.activite(100, 600, 0.3, 60, 0.3807), C.roundVBA((100 / 600 - 0.3 / 60) / 0.3807, 4), 'activité α');
eq(C.activite(100, 600, 0.3, 60, 0.3807), 0.4247, 'activité α arrondie');
eq(C.activite(null, 600, 0.3, 60, 0.3807), null, 'comptage illisible');
eq(E1.tps, 600, 'étalonnage par défaut'); eq(C.controleEtalonnage(E1), [], 'étalonnage complet');
ok(C.controleEtalonnage({ tps: 600, tpsBdf: 0, rdtA: 1.2, rdtB: 0.5, bdfA: 0.3, bdfB: null }).length === 3, 'étalonnage incomplet signalé');

/* ---- fichier LB5500 synthétique ---- */
const apas = [
  { id: 'a1', installation: 'INB 35', nom: 'A01 Bat 387 Hall camion', sara_id: 36, actif: 1 },
  { id: 'a2', installation: 'INB 35', nom: 'A02 Bat387 Pièce 15A couloir', sara_id: 37, actif: 1 },
  { id: 'a3', installation: 'INB 72', nom: 'A02 Bat 108 Pièce 2 MASSIF', sara_id: 240, actif: 1 },
  { id: 'a4', installation: 'INB 72', nom: 'Ancien', sara_id: 1, actif: 0 }
];
const csv = (temps, lignes) => ['Rapport LB5500;08/12/2026 14:32:10;;Temps;;Alpha;Beta', ...lignes.map(([nom, a, b, t]) => `${nom};1;;${t || temps};;${a};${b}`)].join('\r\n') + '\r\n';
let lot = C.analyser(csv('600.00', [['A01 Bat 387 Hall camion', 100, 2000], ['a02  bat387 pièce 15A couloir ', 1, 1], ['A02 Bat 108 Pièce 2 MASSIF', 50, 900], ['Inconnu', 3, 4], ['Ancien', 5, 5]]),
  { fichier: 'f.csv', lb: 'LB5500-1', apas });
eq(lot.type, 'definitif', 'type définitif (600 s)'); eq(lot.semaine, 49, 'semaine'); eq(lot.erreurs, [], 'pas d\'erreur');
eq(lot.lignes.length, 5, '5 lignes'); eq(lot.lignes[0].act_a, 0.4247, 'α ligne 1');
near(lot.lignes[0].act_b, C.roundVBA((2000 / 600 - 3.16 / 60) / 0.5504, 4), 'β ligne 1');
ok(lot.lignes[1].correspondance && lot.lignes[1].nom === 'A02 Bat387 Pièce 15A couloir', 'nom avec espaces en trop et casse différente reconnu');
ok(lot.lignes[1].inf_a && lot.lignes[1].act_a === 0.02 && lot.lignes[1].inf_b && lot.lignes[1].act_b === 0.035, 'sous le SD : SD définitif retenu');
ok(!lot.lignes[3].correspondance && !lot.lignes[3].transmise, 'ligne inconnue non transmise');
ok(!lot.lignes[4].correspondance, 'APA désactivé : pas de correspondance');
eq(lot.groupes.map(g => [g.installation, g.lignes.length, g.orphelines.length]), [['INB 35', 2, 2], ['INB 72', 1, 2]], 'un groupe par installation, lignes inconnues dans chaque rapport');
ok(lot.alertes.some(a => /2 installations/.test(a)), 'alerte : plusieurs installations');

lot = C.analyser(csv('60.00', [['A01 Bat 387 Hall camion', 10, 200]]), { fichier: 'g.csv', lb: 'LB5500-2', apas });
eq(lot.type, 'depistage', 'type dépistage (60 s)'); eq(lot.lignes[0].act_a, Math.max(0.1, C.activite(10, 60, 0.41, 60, 0.3956)), 'dépistage : étalonnage LB5500-2, SD dépistage');
lot = C.analyser(csv('300.00', [['A01 Bat 387 Hall camion', 10, 200]]), { fichier: 'h.csv', lb: 'LB5500-1', apas });
eq(lot.type, 'autre', 'autre temps : non traité');
lot = C.analyser('x;pas une date\r\nA;1;;600;;1;1', { fichier: 'i.csv', lb: 'LB5500-1', apas });
ok(lot.erreurs.some(e => /date du comptage illisible/.test(e)), 'date illisible signalée');
lot = C.analyser(csv('600', [['A01 Bat 387 Hall camion', 'x', 3], ['A02 Bat 108 Pièce 2 MASSIF', 3, 3, '60']]), { fichier: 'j.csv', lb: 'LB5500-1', apas });
ok(lot.lignes[0].problemes.includes('comptage illisible') && !lot.lignes[0].transmise, 'comptage illisible : non transmis');
ok(lot.lignes[1].problemes.some(p => /différent du temps configuré/.test(p)), 'temps de ligne différent signalé');
lot = C.analyser(csv('600', [['A01 Bat 387 Hall camion', 1, 1]]), { fichier: 'k.csv', lb: 'LB5500-1', apas, etalonnage: { 'LB5500-1': { definitif: { tps: 600, rdtA: 0, tpsBdf: 60, bdfA: 0.3, rdtB: 0.5, bdfB: 3 } } } });
ok(lot.erreurs.some(e => /rendement α/.test(e)), 'étalonnage faux : traitement bloqué');

/* ---- noms des sorties ---- */
lot = C.analyser(csv('600', [['A01 Bat 387 Hall camion', 100, 2000]]), { fichier: 'f.csv', lb: 'LB5500-1', apas });
eq(C.nomsSorties(lot, 'INB 35'), { pdf: 'APA-definitif-INB 35-2026-S49.pdf', xml: 'APA-INB 35-2026-49.xml', erreur: 'Erreur-2026-49.txt', archive: '2026-49' }, 'noms comme le classeur');
eq(C.nomsSorties(lot, 'I17 Bt 524/388').pdf, 'APA-definitif-I17 Bt 524_388-2026-S49.pdf', 'caractère interdit remplacé');

/* ---- XML SARA ---- */
const x = C.xmlSara({ email: 'sara@exemple.fr', annee: 2026, semaine: 49, date_pose: '2026-11-26', date_retrait: '2026-12-03', lignes: lot.groupes[0].lignes });
ok(x.startsWith('<?xml version="1.0" encoding="UTF-8"?>\r\n<SARA_XML>\r\n\t<NomApp>APA</NomApp>\r\n\t<Email>sara@exemple.fr</Email>\r\n\t<Annee>2026</Annee>\r\n\t<Semaine>49</Semaine>\r\n<ID_MESURE>\r\n\t<NumMesure>1</NumMesure>'), 'XML : en-tête');
ok(x.includes('\t<IdPtCtrlApa>36</IdPtCtrlApa>\r\n\t<DatePose>2026-11-26</DatePose>\r\n\t<DatePrelevement>2026-12-03</DatePrelevement>\r\n\t<MesureRadioElt1>0.4247</MesureRadioElt1>'), 'XML : mesure');
ok(x.endsWith('\t<MesureRadioElt3>0</MesureRadioElt3>\r\n</ID_MESURE>\r\n</SARA_XML>\r\n'), 'XML : fin');
ok(C.xmlSara({ email: 'x<y', annee: 1, semaine: 1, lignes: [] }).includes('x&lt;y'), 'XML : caractères échappés');

/* ---- adresses ---- */
eq(C.emailDe('jean ', 'DUPONT', 'exemple.fr'), 'jean.dupont@exemple.fr', 'espace en trop retiré'); eq(C.emailDe('Élodie', 'LE GALL', 'exemple.fr'), 'elodie.le-gall@exemple.fr', 'accents et espaces');
ok(C.emailValide('jean.dupont@exemple.fr') && !C.emailValide('jean .DUPONT@exemple.fr'), 'contrôle des adresses');
eq(C.DEFAUTS.traitement.emailSara, '', 'aucune adresse SARA dans le programme');

/* ---- fichier Excel des adresses ---- */
const wb = { name: 'adresses.xlsx', sheets: [
  { name: 'Notes', rows: [['Liste des destinataires APA']] },
  { name: 'Destinataires', rows: [['Titre'], ['Installation', 'Prénom', 'Nom', 'Adresse mail', 'Actif'],
    ['INB 35', 'Jean', 'Dupont', 'Jean.Dupont@exemple.fr', 'oui'], ['INB 35', 'Élodie', 'Le Gall', '', ''], ['INB 72', 'Paul', 'Martin', 'pas-une-adresse', ''],
    ['', 'Sans', 'Installation', 'sans.inst@exemple.fr', ''], ['INB 35', 'Jean', 'Dupont', 'jean.dupont@exemple.fr', ''], ['INB 72', 'Luc', 'Bernard', 'mailto:luc.bernard@exemple.fr', 'non'], [null, null, null, null, null]] },
  { name: 'Paramètres', rows: [['Paramètre', 'Valeur'], ['Adresse SARA', 'sara@exemple.fr']] }] };
const lu = C.lireAdresses(wb, { domaine: 'exemple.fr' });
eq([lu.feuille, lu.emailSara, lu.lignes.length], ['Destinataires', 'sara@exemple.fr', 6], 'feuille trouvée (en-têtes en ligne 2), adresse SARA lue, ligne vide ignorée');
eq(lu.lignes[0].email, 'jean.dupont@exemple.fr', 'adresse en minuscules');
ok(lu.lignes[1].deduite && lu.lignes[1].email === 'elodie.le-gall@exemple.fr', 'adresse vide : déduite du prénom et du nom');
ok(lu.lignes[2].erreurs[0].startsWith('adresse invalide') && lu.lignes[3].erreurs.includes('installation manquante'), 'erreurs signalées');
ok(/en double \(ligne 3\)/.test(lu.lignes[4].erreurs[0]), 'doublon signalé');
ok(lu.lignes[5].actif === 0 && lu.lignes[5].email === 'luc.bernard@exemple.fr', 'Actif « non » et préfixe mailto: retiré');
const cmp = C.comparerAdresses([{ id: 'd1', installation: 'INB 35', prenom: 'Jean', nom: 'DUPONT', email: 'jean.dupont@exemple.fr', actif: 1 }, { id: 'd2', installation: 'INB 99', prenom: 'X', nom: 'Y', email: 'x.y@exemple.fr', actif: 1 }], lu.lignes);
eq([cmp.nouveaux.length, cmp.modifies.length, cmp.identiques.length, cmp.erreurs.length, cmp.absents.map(d => d.id)], [2, 1, 0, 3, ['d2']], 'comparaison : nouveaux, modifié (nom), erreurs, absent');
ok(C.lireAdresses({ sheets: [{ name: 'X', rows: [['a', 'b']] }] }).erreurs.length === 1, 'fichier sans colonnes reconnues : erreur');

/* ---- corrections de l'audit ---- */
lot = C.analyser(csv('600', [['A01 Bat 387 Hall camion', 10, 20, '60'], ['A02 Bat 108 Pièce 2 MASSIF', 10, 20], ['', 5, 6], ['A02 Bat 108 Pièce 2 MASSIF', 11, 21]]), { fichier: 'm.csv', lb: 'LB5500-1', apas });
ok(lot.type === 'definitif' && !lot.lignes[0].transmise && lot.alertes.some(a => /mélange des temps/.test(a)), 'type selon la majorité des lignes ; ligne à 60 s non transmise');
ok(lot.alertes.some(a => /Ligne\(s\) 4 : comptages sans nom/.test(a)), 'comptages sans nom signalés');
ok(lot.alertes.some(a => /Même filtre présent plusieurs fois.*lignes 3, 5/.test(a)), 'filtre en double dans le fichier signalé');
lot = C.analyser(csv('600', [['A01 Bat 387 Hall camion', 10, 20]]), { fichier: 'n.csv', lb: 'LB5500-1', apas: [{ id: 'x', installation: 'INB 35', nom: 'A01 Bat 387 Hall camion', sara_id: null, actif: 1 }] });
ok(!lot.lignes[0].transmise && lot.lignes[0].problemes.includes('identifiant SARA manquant dans le référentiel'), 'identifiant SARA manquant : non transmise (XML sans IdPtCtrlApa évité)');

console.log(`✓ ${n} vérifications réussies (calculs)`);
