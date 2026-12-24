/* Rapport d'analyse PDF (reprise de la feuille « Resultat » du classeur APA-V3) : page HTML autonome, imprimée en PDF.
   Une page par installation ; les lignes sans correspondance dans le référentiel sont en rouge (non transmises à SARA). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calc'));
  else root.Rapport = factory(root.Calc);
})(typeof self !== 'undefined' ? self : this, function (Calc) {
  'use strict';
  const esc = s => s === null || s === undefined ? '' : String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const v = (x, inf, sd) => x === null || x === undefined ? '<span class="err">illisible</span>' : inf ? `&lt; ${Calc.fmt(sd)}` : Calc.fmt(x);

  /* opts : { lot, groupe, entete:[…], titre, logo (data URL), genere: { le, par, poste, version } } */
  function html({ lot, groupe, entete = Calc.DEFAUTS.rapport.entete, titre = Calc.DEFAUTS.rapport.titre, logo, genere = {} }) {
    const e = lot.etalonnage || {}, sd = lot.sd || { a: 0, b: 0 };
    const lignes = (groupe.lignes || []).concat(groupe.orphelines || []);
    const tr = l => `<tr class="${l.correspondance && l.act_a !== null && l.act_b !== null ? '' : 'rouge'}">
      <td class="g">${esc(l.nom)}</td><td>${esc(l.sara_id ?? '—')}</td><td>${Calc.fr(lot.date_pose)}</td><td>${Calc.fr(lot.date_retrait)}</td><td class="n">${esc(e.tps)}</td>
      <td class="n">${esc(l.coups_a ?? '—')}</td><td class="n">${v(l.act_a, l.inf_a, sd.a)}</td><td class="n">${esc(l.coups_b ?? '—')}</td><td class="n">${v(l.act_b, l.inf_b, sd.b)}</td></tr>`;
    const nbRouges = lignes.filter(l => !(l.correspondance && l.act_a !== null && l.act_b !== null)).length;
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>${genere.test ? '[TEST] ' : ''}${esc(titre)}</title><style>
@page{size:A4;margin:12mm 11mm 14mm}
body{font:10pt/1.35 "Segoe UI",Arial,sans-serif;color:#111;margin:0}
.ent{display:flex;gap:14px;align-items:center;border-bottom:2px solid #c8102e;padding-bottom:6px}
.ent img{height:46px}.ent div{flex:1}.ent p{margin:0}.ent p:first-child{font-weight:700}
h1{font-size:15pt;text-align:center;margin:12px 0 2px;letter-spacing:.04em}
h2{font-size:12pt;text-align:center;margin:0 0 10px;color:#c8102e}
.kv{display:grid;grid-template-columns:repeat(4,auto);gap:3px 14px;margin:0 0 10px;font-size:9.5pt}.kv b{font-weight:600}
table{width:100%;border-collapse:collapse;font-size:9pt}th,td{border:1px solid #999;padding:3px 5px;text-align:center}
th{background:#eceff3;font-weight:600}td.g{text-align:left}td.n{text-align:right;font-variant-numeric:tabular-nums}
tr{page-break-inside:avoid}tr.rouge td{color:#d00000}.err{color:#d00000;font-style:italic}
.note{color:#d00000;font-size:9pt;margin:6px 0}.pied{margin-top:10px;font-size:8pt;color:#555;display:flex;justify-content:space-between;gap:10px}
.etal{font-size:8pt;color:#444;margin-top:6px}
.test{border:2px solid #b45309;color:#b45309;text-align:center;font-weight:700;padding:4px;margin:0 0 8px;letter-spacing:.05em}
.filigrane{position:fixed;top:42%;left:0;right:0;text-align:center;font-size:72pt;font-weight:800;color:rgba(180,83,9,.12);transform:rotate(-28deg);z-index:-1}</style></head><body>
${genere.test ? '<div class="filigrane">MODE TEST</div><div class="test">MODE TEST — DOCUMENT SANS VALEUR, NE PAS DIFFUSER</div>' : ''}
<div class="ent">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<div>${entete.map(x => `<p>${esc(x)}</p>`).join('')}</div></div>
<h1>${esc(titre)}</h1><h2>${lot.type === 'definitif' ? 'Mesure Définitive' : 'Mesure Dépistage'}</h2>
<div class="kv"><span>Installation : <b>${esc(groupe.installation || 'non identifiée')}</b></span><span>Semaine : <b>${esc(lot.semaine)} / ${esc(lot.annee)}</b></span>
<span>Compteur : <b>${esc(lot.lb)}</b></span><span>Date du comptage : <b>${Calc.fr(lot.date_comptage)} ${esc(String(lot.date_comptage || '').slice(11, 16))}</b></span>
<span>Fichier : <b>${esc(lot.fichier)}</b></span><span>SD α : <b>${Calc.fmt(sd.a)} Bq/filtre</b></span><span>SD β : <b>${Calc.fmt(sd.b)} Bq/filtre</b></span><span>Temps de mesure : <b>${esc(e.tps)} s</b></span></div>
${nbRouges ? '<p class="note">Les lignes en rouge ne sont pas transmises dans SARA : il y a une erreur de correspondance (filtre absent du référentiel) ou un comptage illisible.</p>' : ''}
<table><thead><tr><th>Échantillon</th><th>Id SARA</th><th>Date de pose</th><th>Date de retrait</th><th>Temps de mesure (s)</th><th>Coups α</th><th>Activité α (Bq/filtre)</th><th>Coups β</th><th>Activité β (Bq/filtre)</th></tr></thead>
<tbody>${lignes.map(tr).join('')}</tbody></table>
<p class="etal">« &lt; SD » : résultat inférieur au seuil de décision, transmis à SARA à la valeur du SD. Étalonnage ${esc(lot.lb)} : rendement α ${Calc.fmt(e.rdtA)}, bruit de fond α ${Calc.fmt(e.bdfA)} / ${esc(e.tpsBdf)} s, rendement β ${Calc.fmt(e.rdtB)}, bruit de fond β ${Calc.fmt(e.bdfB)} / ${esc(e.tpsBdf)} s.</p>
<div class="pied"><span>Édité le ${esc(genere.le || '')}${genere.par ? ' par ' + esc(genere.par) : ''}${genere.poste ? ' (' + esc(genere.poste) + ')' : ''}</span><span>APA Comptage ${esc(genere.version || '')}</span></div>
</body></html>`;
  }
  return { html };
});
