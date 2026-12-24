'use strict';
/* Compile l'aide HTML (src/aide/pages) en fichier d'aide Windows src/aide/APA_Comptage_aide.chm.
   Compilateur : chmcmd (Free Pascal, paquet « fp-utils » sous Linux, utilisé par la CI)
   ou hhc.exe (Microsoft HTML Help Workshop) sous Windows.
   Usage : node tools/build_aide.js            (variable CHMCMD pour un autre chemin du compilateur) */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');

const SRC = path.join(__dirname, '..', 'src', 'aide', 'pages');
const OUT = path.join(__dirname, '..', 'src', 'aide', 'APA_Comptage_aide.chm');
const VERSION = require('../package.json').version;

/* Sommaire : [page, titre, sous-pages] */
const SOMMAIRE = [
  ['index', 'Bienvenue'],
  ['demarrage', 'Premiers pas'],
  ['accueil', "Page d'accueil"],
  ['', 'Traitement des comptages', [['traitement', 'Traiter les comptages'], ['dates', 'Dates et semaines'], ['calcul', 'Calcul des activités'], ['sorties', 'Rapports, SARA et archives'], ['mails', 'Envoi des rapports']]],
  ['historique', 'Historique des mesures'],
  ['', 'Référentiel', [['referentiel', 'APA et destinataires'], ['adresses', 'Import des adresses (Excel)'], ['etalonnage', 'Étalonnage LB5500']]],
  ['', 'Système', [['configuration', 'Configuration'], ['format', 'Format du fichier du LB5500'], ['synchro', 'Base de données et synchronisation'], ['administrateur', 'Droits et mode administrateur'], ['modetest', 'Mode test'], ['maj', "Mise à jour de l'application"], ['tracabilite', 'Traçabilité']]],
  ['depannage', 'Questions fréquentes et dépannage']
];

/* Le moteur d'aide de Windows lit le sommaire et l'index en Windows-1252 : caractères hors ASCII en entités */
const ent = s => String(s).replace(/[^\x20-\x7e\n\r\t]/g, c => '&#' + c.codePointAt(0) + ';');
const attr = s => ent(String(s).replace(/"/g, '&quot;'));
const objet = (nom, page) => `<LI> <OBJECT type="text/sitemap">\n<param name="Name" value="${attr(nom)}">${page ? `\n<param name="Local" value="${page}.html">` : ''}\n</OBJECT>\n`;

function pages() { return fs.readdirSync(SRC).filter(f => f.endsWith('.html')).sort(); }

function verifier() {
  const noms = new Set(pages().map(f => f.replace(/\.html$/, '')));
  const cites = SOMMAIRE.flatMap(([p, , s]) => [p, ...(s || []).map(x => x[0])]).filter(Boolean);
  const err = [];
  for (const c of cites) if (!noms.has(c)) err.push('page du sommaire absente : ' + c);
  for (const n of noms) if (!cites.includes(n)) err.push('page hors sommaire : ' + n);
  for (const f of pages()) {
    const h = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const m of h.matchAll(/href="([^"#:]+\.html)/g)) if (!noms.has(m[1].replace(/\.html$/, ''))) err.push(`${f} : lien cassé vers ${m[1]}`);
    if (/<script/i.test(h)) err.push(`${f} : script interdit dans l'aide`);
  }
  return err;
}

function construire() {
  const err = verifier();
  if (err.length) { console.error(err.join('\n')); process.exit(1); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apa-aide-'));
  // pages : caractères accentués en entités (affichage sûr quel que soit le moteur), titre de version
  for (const f of fs.readdirSync(SRC)) {
    let t = fs.readFileSync(path.join(SRC, f), 'utf8');
    if (f.endsWith('.html')) t = ent(t.replace('<meta charset="utf-8">', '<meta http-equiv="Content-Type" content="text/html; charset=windows-1252">'));
    fs.writeFileSync(path.join(tmp, f), t, 'latin1');
  }
  let hhc = '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD></HEAD><BODY>\n<UL>\n';
  for (const [p, t, sous] of SOMMAIRE) {
    hhc += objet(t, p);
    if (sous) hhc += '<UL>\n' + sous.map(([sp, st]) => objet(st, sp)).join('') + '</UL>\n';
  }
  hhc += '</UL>\n</BODY></HTML>\n';
  fs.writeFileSync(path.join(tmp, 'sommaire.hhc'), hhc, 'latin1');
  // index : mots-clés des balises <meta name="keywords">
  const motsCles = new Map();
  for (const f of pages()) {
    const h = fs.readFileSync(path.join(SRC, f), 'utf8');
    const titre = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || f;
    const mk = (h.match(/<meta name="keywords" content="([^"]*)"/) || [])[1] || '';
    for (const k of mk.split(';').map(s => s.trim()).filter(Boolean)) {
      const cle = k.charAt(0).toUpperCase() + k.slice(1);
      if (!motsCles.has(cle)) motsCles.set(cle, []);
      motsCles.get(cle).push([titre, f]);
    }
  }
  let hhk = '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD></HEAD><BODY>\n<UL>\n';
  for (const [k, refs] of [...motsCles].sort((a, b) => a[0].localeCompare(b[0], 'fr'))) {
    hhk += `<LI> <OBJECT type="text/sitemap">\n<param name="Name" value="${attr(k)}">\n` + refs.map(([t, f]) => `<param name="Name" value="${attr(t)}">\n<param name="Local" value="${f}">\n`).join('') + '</OBJECT>\n';
  }
  hhk += '</UL>\n</BODY></HTML>\n';
  fs.writeFileSync(path.join(tmp, 'index.hhk'), hhk, 'latin1');
  const hhp = ['[OPTIONS]', 'Compatibility=1.1 or later', 'Compiled file=APA_Comptage_aide.chm', 'Contents file=sommaire.hhc', 'Index file=index.hhk',
    'Default topic=index.html', 'Default Window=principale', 'Display compile progress=No', 'Full-text search=Yes', 'Binary TOC=No', 'Binary Index=Yes',
    'Language=0x40c French (France)', `Title=Aide d'APA Comptage ${VERSION}`, '',
    '[WINDOWS]', `principale="Aide d'APA Comptage ${VERSION}","sommaire.hhc","index.hhk","index.html","index.html",,,,,0x63520,240,0x10184e,[60,40,1100,800],,,,,,,0`, '',
    '[FILES]', ...fs.readdirSync(tmp).filter(f => /\.(html|css)$/.test(f)).sort(), ''].join('\r\n');
  fs.writeFileSync(path.join(tmp, 'aide.hhp'), hhp, 'latin1');

  const windows = process.platform === 'win32';
  const cmd = process.env.CHMCMD || (windows ? 'C:\\Program Files (x86)\\HTML Help Workshop\\hhc.exe' : 'chmcmd');
  const r = spawnSync(cmd, windows && !process.env.CHMCMD ? ['aide.hhp'] : ['aide.hhp'], { cwd: tmp, encoding: 'utf8' });
  const sortie = path.join(tmp, 'APA_Comptage_aide.chm');
  if (r.error || !fs.existsSync(sortie)) {
    console.error('Compilation impossible (' + cmd + ') : ' + (r.error ? r.error.message : (r.stdout || '') + (r.stderr || '')));
    console.error('Sous Linux : sudo apt-get install fp-utils (chmcmd).');
    process.exit(1);
  }
  fs.copyFileSync(sortie, OUT);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`aide compilée : ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} Ko, ${pages().length} pages)`);
}

if (require.main === module) construire();
module.exports = { SOMMAIRE, verifier };
