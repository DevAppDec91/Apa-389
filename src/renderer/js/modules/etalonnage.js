/* Étalonnage des compteurs LB5500 et seuils de décision (feuille Config du classeur, cellules G1:H18) */
'use strict';
App.route('etalonnage', {
  title: 'Étalonnage LB5500',
  sub: 'Activité (Bq/filtre) = (coups / temps − BDF / temps BDF) / rendement',
  CH: [['tps', 'Temps de comptage (s)'], ['rdtA', 'Rendement α'], ['bdfA', 'Bruit de fond α (coups)'], ['rdtB', 'Rendement β'], ['bdfB', 'Bruit de fond β (coups)'], ['tpsBdf', 'Temps du bruit de fond (s)']],
  async render(v) {
    const P = await api.params(), E = P.etalonnage, SD = P.sd, dis = App.gest ? '' : 'disabled';
    const inp = (k, val) => `<input data-e="${k}" value="${esc(val === null || val === undefined ? '' : String(val).replace('.', ','))}" ${dis} inputmode="decimal">`;
    const tableLb = lb => `<div class="card"><h3>${lb}</h3><table class="t et"><thead><tr><th></th><th class="n">Définitif</th><th class="n">Dépistage</th></tr></thead><tbody>
      ${this.CH.map(([k, l]) => `<tr><td>${l}</td><td class="n">${inp(`${lb}|definitif|${k}`, (E[lb] || {}).definitif?.[k])}</td><td class="n">${inp(`${lb}|depistage|${k}`, (E[lb] || {}).depistage?.[k])}</td></tr>`).join('')}</tbody></table></div>`;
    v.innerHTML = `<div class="wrap">${App.gest ? '' : App.bandeauGest()}
      <ul class="alerts"><li>Le type de mesure d'un fichier est reconnu par son temps de comptage : définitif (${E['LB5500-1'].definitif.tps} s) ou dépistage (${E['LB5500-1'].depistage.tps} s) ; tout autre temps range le fichier dans « Autre » sans le traiter. Le bruit de fond est le nombre de coups mesuré pendant le temps du bruit de fond.</li></ul>
      <div class="grid2">${Calc.LBS.map(tableLb).join('')}</div>
      <div class="card"><h3>Seuils de décision (Bq/filtre)</h3><p class="muted small" style="margin-top:0">Une activité inférieure au SD est remplacée par la valeur du SD (rapport : « &lt; SD », SARA : valeur du SD), comme dans le classeur.</p>
        <table class="t et" style="max-width:560px"><thead><tr><th></th><th class="n">α</th><th class="n">β</th></tr></thead><tbody>
        <tr><td>Définitif</td><td class="n">${inp('sd|definitif|a', SD.definitif.a)}</td><td class="n">${inp('sd|definitif|b', SD.definitif.b)}</td></tr>
        <tr><td>Dépistage</td><td class="n">${inp('sd|depistage|a', SD.depistage.a)}</td><td class="n">${inp('sd|depistage|b', SD.depistage.b)}</td></tr></tbody></table></div>
      <div class="card"><h3>Calcul de contrôle</h3><div class="bar"><select id="c-lb">${Calc.LBS.map(l => `<option>${l}</option>`).join('')}</select><select id="c-ty"><option value="definitif">Définitif</option><option value="depistage">Dépistage</option></select>
        <label>Coups α <input id="c-a" value="100" style="width:100px;min-height:44px;border:1px solid var(--line);border-radius:9px;padding:0 8px"></label>
        <label>Coups β <input id="c-b" value="2000" style="width:100px;min-height:44px;border:1px solid var(--line);border-radius:9px;padding:0 8px"></label><b id="c-r"></b></div></div>
      <div class="bar">${App.gest ? '<button class="btn pri" id="e-save">Enregistrer</button>' : ''}<button class="btn" id="e-histo">Historique des modifications</button></div></div>`;
    const lire = () => {
      const e = JSON.parse(JSON.stringify(E)), sd = JSON.parse(JSON.stringify(SD));
      $$('[data-e]', v).forEach(i => { const [a, b, c] = i.dataset.e.split('|'); const n = Calc.num(i.value); if (a === 'sd') sd[b][c] = n; else { e[a] = e[a] || {}; e[a][b] = e[a][b] || {}; e[a][b][c] = n; } });
      return { e, sd };
    };
    const ctrl = () => {
      const { e, sd } = lire(), lb = $('#c-lb', v).value, ty = $('#c-ty', v).value, x = Calc.etalonnageDe(e, lb, ty), pb = Calc.controleEtalonnage(x);
      if (pb.length) { $('#c-r', v).innerHTML = `<span style="color:var(--bad)">${esc(pb.join(', '))}</span>`; return; }
      const a = Calc.activite(Calc.num($('#c-a', v).value), x.tps, x.bdfA, x.tpsBdf, x.rdtA), b = Calc.activite(Calc.num($('#c-b', v).value), x.tps, x.bdfB, x.tpsBdf, x.rdtB);
      const f = (y, s) => y === null ? '—' : y < s ? `${UI.fmt(y, 4)} → &lt; ${UI.fmt(s, 4)}` : UI.fmt(y, 4);
      $('#c-r', v).innerHTML = `α : ${f(a, sd[ty].a)} Bq/filtre · β : ${f(b, sd[ty].b)} Bq/filtre`;
    };
    const w = $('.wrap', v); w.oninput = ctrl; w.onchange = ctrl; ctrl();
    $('#e-histo', v).onclick = async () => { const L = (await api.historique({ table: 'params' })).filter(h => ['etalonnage', 'sd'].includes(h.ligne_id)); UI.modal({ title: 'Historique · étalonnage et SD', wide: true, body: UI.histoTable(L), buttons: [{ label: 'Fermer', cls: 'pri' }] }); };
    if ($('#e-save', v)) $('#e-save', v).onclick = async () => {
      const { e, sd } = lire();
      const pb = []; for (const lb of Calc.LBS) for (const t of ['definitif', 'depistage']) { const x = Calc.controleEtalonnage(Calc.etalonnageDe(e, lb, t)); if (x.length) pb.push(`${lb} ${t} : ${x.join(', ')}`); }
      for (const t of ['definitif', 'depistage']) for (const k of ['a', 'b']) if (!(sd[t][k] >= 0)) pb.push(`SD ${t} ${k === 'a' ? 'α' : 'β'} manquant`);
      for (const lb of Calc.LBS) if (e[lb].definitif.tps === e[lb].depistage.tps) pb.push(`${lb} : temps définitif et dépistage identiques (type de mesure indiscernable)`);
      if (pb.length) { UI.info('Valeurs à corriger', `<ul class="alerts">${pb.map(x => `<li class="bad">${esc(x)}</li>`).join('')}</ul>`); return; }
      const motif = await UI.motif('Modifier l\'étalonnage', 'Les fichiers déjà traités gardent l\'étalonnage utilisé lors de leur traitement.'); if (!motif) return;
      await api.setParam('etalonnage', e, motif); await api.setParam('sd', sd, motif);
      UI.toast('Étalonnage enregistré.', 'ok'); App.render();
    };
  }
});
