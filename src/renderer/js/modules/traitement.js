/* Traitement des comptages : analyse des dossiers LB5500-1 / LB5500-2, aperçu, corrections, validation */
'use strict';
App.route('traitement', {
  title: 'Traiter les comptages',
  sub: 'Aperçu avant traitement : rien n\'est déplacé ni envoyé avant la validation',
  res: null, sel: new Set(),

  async render(v, p) {
    v.innerHTML = `<div class="wrap"><div class="bar"><button class="btn pri" id="t-an">🔍 Analyser les dossiers</button><span class="sp"></span><span class="muted" id="t-info"></span></div><div id="t-res"><div class="empty">Chargement…</div></div></div>`;
    $('#t-an', v).onclick = () => this.analyser(v);
    // nouvelle analyse à l'ouverture de l'écran ; un simple réaffichage (mode administrateur, retour) garde l'aperçu et les dates corrigées
    if (!p.vu || !this.res) { App.setParams({ vu: true }); await this.analyser(v); } else this.dessiner(v);
  },
  async analyser(v) {
    $('#t-res', v).innerHTML = '<div class="empty">Lecture des dossiers des compteurs…</div>';
    try { this.res = await api.analyser(); }
    catch (e) { $('#t-res', v).innerHTML = `<ul class="alerts"><li class="bad">${esc(UI.errMsg(e))}</li></ul>`; return; }
    this.sel = new Set(this.res.lots.filter(l => !l.erreurs.length && !l.recent && !l.alertes.some(a => /^Fichier identique déjà traité/.test(a))).map(l => l.id));
    this.dessiner(v);
  },

  dessiner(v) {
    const R = this.res, P = R.params, T = P.traitement;
    $('#t-info', v).textContent = `Semaines : ${T.semaine === 'iso' ? 'ISO 8601' : 'NO.SEMAINE Excel (comme APA-V3)'} · mails : ${{ exchange: 'boîte commune (Exchange)', smtp: 'boîte commune (Exchange)', outlook: 'envoi Outlook', brouillon: 'brouillon Outlook', aucun: 'désactivés' }[T.mail] || T.mail}`;
    const dos = R.dossiers.map(d => `<li class="${d.ok ? 'ok' : 'bad'}">${esc(d.lb)} : ${d.ok ? 'dossier lu' : 'dossier inaccessible'} — <span class="mono">${esc(d.dir)}</span></li>`).join('');
    const n = R.lots.length;
    const duree = this.duree || T.dureePose || 7;
    $('#t-res', v).innerHTML = `<ul class="alerts">${dos}</ul>
      ${!P.chemins.resultats ? '<ul class="alerts"><li class="bad">Dossier des résultats non configuré : Configuration → Dossiers.</li></ul>' : ''}
      ${n ? `<div class="bar"><b>${n} fichier(s)</b><span class="sp"></span><span class="muted">Durée de pose</span>
        <div class="seg" id="t-duree">${[7, 14].map(j => `<button data-j="${j}" class="${+duree === j ? 'on' : ''}">${j} jours</button>`).join('')}</div>
        <button class="btn sm" id="t-tous">Tout cocher</button><button class="btn sm" id="t-aucun">Tout décocher</button></div>` : '<div class="empty">Aucun fichier à traiter dans les dossiers des compteurs.</div>'}
      <div id="t-lots">${R.lots.map(l => this.carte(l, P)).join('')}</div>
      ${n ? `<div class="footer-bar"><label class="chk"><input type="checkbox" id="t-mail" ${T.mail === 'aucun' ? 'disabled' : 'checked'}> Envoyer les rapports aux destinataires</label><span class="sp"></span>
        <span class="muted" id="t-nsel"></span><button class="btn pri" id="t-go">✔ Valider et traiter</button></div>` : ''}`;
    this.majSel(v);
    v.onclick = async e => {
      const c = e.target.closest('[data-sel]');
      if (c) { c.checked ? this.sel.add(c.dataset.sel) : this.sel.delete(c.dataset.sel); this.majSel(v); return; }
      const d = e.target.closest('[data-dates]'); if (d) return this.modifierDates(v, d.dataset.dates);
      const j = e.target.closest('#t-duree button'); if (j) return this.changerDuree(v, +j.dataset.j);
      if (e.target.closest('#t-tous')) { R.lots.forEach(l => { if (!l.erreurs.length) this.sel.add(l.id); }); return this.dessiner(v); }
      if (e.target.closest('#t-aucun')) { this.sel.clear(); return this.dessiner(v); }
      if (e.target.closest('#t-go')) return this.valider(v);
    };
  },
  majSel(v) {
    $$('.lot', v).forEach(el => el.classList.toggle('off', !this.sel.has(el.dataset.id)));
    const s = $('#t-nsel', v); if (s) s.textContent = `${this.sel.size} fichier(s) sélectionné(s)`;
    const b = $('#t-go', v); if (b) b.disabled = !this.sel.size;
  },

  carte(l, P) {
    const tx = l.lignes.filter(x => x.transmise).length, nt = l.lignes.length - tx;
    const bloque = l.erreurs.length > 0;
    const dates = l.annee ? `<span>Comptage <b>${UI.date(l.date_comptage)} ${esc(String(l.date_comptage).slice(11, 16))}</b></span><span>Pose <b>${UI.date(l.date_pose)}</b></span><span>Retrait <b>${UI.date(l.date_retrait)}</b></span><span>Semaine <b>${l.semaine} / ${l.annee}</b>${l.dates_modifiees ? ' <span class="badge b-warn">modifiée</span>' : ''}</span>` : '';
    const ligne = x => `<tr class="${x.transmise ? '' : 'rouge'}"><td class="n">${x.ligne}</td><td>${esc(x.nom)}</td><td>${esc(x.installation || '—')}</td><td class="n">${esc(x.sara_id ?? '—')}</td>
      <td class="n">${x.coups_a ?? '—'}</td><td class="n">${App.act(x.act_a, x.inf_a, l.sd && l.sd.a)}</td><td class="n">${x.coups_b ?? '—'}</td><td class="n">${App.act(x.act_b, x.inf_b, l.sd && l.sd.b)}</td>
      <td>${x.transmise ? '<span class="badge b-ok">SARA</span>' : `<span class="badge b-bad">non transmise</span> <span class="small">${esc(x.problemes.join(', '))}</span>`}</td></tr>`;
    const sorties = l.type === 'autre' ? `<span>Sera rangé dans <b>Autre\\${l.annee ? l.annee + '-' + l.semaine : 'sans-date'}</b> sans traitement</span>`
      : `<span>${l.groupes.length} rapport(s)${l.type === 'definitif' ? ` · ${l.groupes.filter(g => g.lignes.some(x => x.transmise)).length} fichier(s) SARA` : ' · pas de fichier SARA (dépistage)'}</span>`;
    return `<div class="lot" data-id="${esc(l.id)}"><div class="lh">
      <label class="chk"><input type="checkbox" data-sel="${esc(l.id)}" ${this.sel.has(l.id) ? 'checked' : ''} ${bloque ? 'disabled' : ''}></label>
      <div class="info"><b>${esc(l.fichier)}</b> <span class="tag">${esc(l.lb)}</span> ${App.badgeType(l.type)}
        ${l.groupes.filter(g => g.installation).map(g => `<span class="tag">${esc(g.installation)}</span>`).join('')}
        <div class="meta">${dates}</div>
        <div class="meta">${l.type !== 'autre' && !bloque ? `<span><b>${l.lignes.length}</b> ligne(s) · <b>${tx}</b> transmise(s)${nt ? ` · <b style="color:var(--bad)">${nt}</b> non transmise(s)` : ''}</span>` : ''}${sorties}</div></div>
      ${l.annee ? `<button class="btn sm" data-dates="${esc(l.id)}">Modifier les dates</button>` : ''}</div>
      ${l.erreurs.length || l.alertes.length ? `<ul class="alerts">${l.erreurs.map(x => `<li class="bad">${esc(x)}</li>`).join('')}${l.alertes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${l.lignes.length ? `<details ${nt ? 'open' : ''}><summary>Détail des ${l.lignes.length} ligne(s)${l.etalonnage ? ` · temps ${l.etalonnage.tps} s · SD α ${UI.fmt(l.sd.a, 4)} / β ${UI.fmt(l.sd.b, 4)} Bq/filtre` : ''}</summary>
        <div class="tbl-wrap"><table class="t"><thead><tr><th class="n">Ligne</th><th>Filtre</th><th>Installation</th><th class="n">Id SARA</th><th class="n">Coups α</th><th class="n">Activité α</th><th class="n">Coups β</th><th class="n">Activité β</th><th>Statut</th></tr></thead>
        <tbody>${l.lignes.map(ligne).join('')}</tbody></table></div></details>` : ''}</div>`;
  },

  async changerDuree(v, j) {
    this.duree = j;
    for (const l of this.res.lots) if (l.annee && !l.dates_modifiees) Object.assign(l, await api.dates(l.id, { recalculer: true, dureePose: j }));
    this.dessiner(v);
  },
  modifierDates(v, id) {
    const l = this.res.lots.find(x => x.id === id);
    const F = [{ k: 'date_pose', l: 'Date de pose', t: 'date' }, { k: 'date_retrait', l: 'Date de retrait (prélèvement)', t: 'date' }, { k: 'semaine', l: 'Semaine', t: 'num' }, { k: 'annee', l: 'Année', t: 'num' }];
    UI.modal({ title: 'Dates du prélèvement · ' + l.fichier, body: `<p class="muted" style="margin-top:0">Comptage du ${UI.date(l.date_comptage)}. Valeurs calculées : retrait le jeudi de la semaine précédant le comptage, pose ${this.duree || this.res.params.traitement.dureePose} jours avant. Elles figurent dans le rapport, le fichier SARA et les noms de fichiers.</p>${UI.form(F, l)}`,
      buttons: [{ label: 'Recalculer', onClick: async () => { Object.assign(l, await api.dates(id, { recalculer: true, dureePose: this.duree || this.res.params.traitement.dureePose })); this.dessiner(v); } }, '|', { label: 'Annuler' },
        { label: 'Appliquer', cls: 'pri', onClick: async m => {
          const o = UI.read(m.body, F);
          if (!o.date_pose || !o.date_retrait || !(o.semaine >= 1 && o.semaine <= 54) || !(o.annee > 2000)) { UI.toast('Dates, semaine (1 à 54) et année obligatoires.', 'bad'); return false; }
          if (o.date_pose > o.date_retrait) { UI.toast('La pose doit précéder le retrait.', 'bad'); return false; }
          Object.assign(l, await api.dates(id, o)); this.dessiner(v);
        } }] });
  },

  async valider(v) {
    const L = this.res.lots.filter(l => this.sel.has(l.id));
    const mail = $('#t-mail', v) && $('#t-mail', v).checked;
    const nb = t => L.filter(l => l.type === t).length;
    const msg = `Traiter ${L.length} fichier(s) : ${nb('definitif')} définitif(s), ${nb('depistage')} dépistage(s), ${nb('autre')} autre(s) ?<br><span class="muted" style="font-size:15px">Rapports PDF${nb('definitif') ? ' et fichiers SARA' : ''} écrits, fichiers des compteurs rangés dans les dossiers d'archive${mail ? ', rapports envoyés aux destinataires' : ''}.</span>`;
    if (!await UI.confirm(msg, { ok: 'Valider et traiter' })) return;
    App.occupe = true;
    const m = UI.modal({ title: 'Traitement en cours', body: `<p id="pg-t">Préparation…</p><div class="prog"><i id="pg-b"></i></div>` });
    $('[data-x]', m.el).hidden = true;
    App._pg = p => { if (!p) return; const t = $('#pg-t', m.el), b = $('#pg-b', m.el); if (t) t.textContent = `${p.i + 1} / ${p.n} · ${p.fichier}`; if (b) b.style.width = Math.round(100 * p.i / p.n) + '%'; };
    let res;
    try { res = await api.valider(L.map(l => l.id), { mail }); }
    catch (e) { App._pg = null; m.close(); App.occupe = false; UI.info('Traitement impossible', `<ul class="alerts"><li class="bad">${esc(UI.errMsg(e))}</li></ul>`); return; }
    App._pg = null; m.close(); App.occupe = false;
    this.resultat(res);
    this.res = null; App.setParams({ vu: false }); App.render();
  },
  resultat(res) {
    const lien = p => `<button class="btn sm" data-open="${esc(p)}">${esc(p.split(/[\\/]/).pop())}</button>`;
    const body = res.map(r => r.ok ? `<div class="subcard"><b>✔ ${esc(r.fichier)}</b> ${App.badgeType(r.type)}
        <div class="small" style="margin-top:6px">${r.sorties.pdfs.map(p => lien(p.chemin)).join(' ')} ${r.sorties.xmls.map(x => `<span class="tag">SARA : ${esc(x.chemin.split(/[\\/]/).pop())} (${x.mesures})</span>`).join(' ')}</div>
        ${(r.sorties.mails || []).map(x => `<div class="small">${x.ok ? '✉️' : '⚠️'} ${esc(x.installation || '')} : ${esc(x.to || '')} — ${esc(x.msg)}</div>`).join('')}
        <div class="small muted">Archivé : ${esc(r.sorties.archive || '')}${r.sorties.erreur ? ' · lignes non transmises notées dans ' + esc(r.sorties.erreur.split(/[\\/]/).pop()) : ''}</div>
        ${r.sorties.historique ? `<div class="small" style="color:var(--bad)">⚠️ Historique ${esc(r.sorties.historique)}</div>` : ''}${r.sorties.erreurEcriture ? `<div class="small" style="color:var(--bad)">⚠️ Fichier d'erreurs non écrit : ${esc(r.sorties.erreurEcriture)}</div>` : ''}</div>`
      : `<div class="subcard"><b style="color:var(--bad)">✖ ${esc(r.fichier || r.id)}</b><div class="small">${esc(r.msg)}</div><div class="small muted">Rien n'a été produit ni envoyé ; le fichier est resté dans le dossier du compteur.</div></div>`).join('');
    const m = UI.modal({ title: `Traitement terminé · ${res.filter(r => r.ok).length} / ${res.length} fichier(s)`, wide: true, body, buttons: [{ label: 'Fermer', cls: 'pri' }] });
    m.body.onclick = e => { const b = e.target.closest('[data-open]'); if (b) App.ouvrir(b.dataset.open); };
  }
});
