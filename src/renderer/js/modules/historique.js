/* Historique : fichiers traités (réédition, nouvel envoi) et mesures par APA (filtres, export Excel) */
'use strict';
App.route('historique', {
  title: 'Historique des mesures',
  async render(v, p) {
    const tab = p.tab || 'lots';
    v.innerHTML = `<div class="wrap"><div class="tabs">${[['lots', 'Fichiers traités'], ['mesures', 'Mesures par APA']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="pane"></div></div>`;
    $$('.tabs button', v).forEach(b => b.onclick = () => { App.setParams({ tab: b.dataset.t, lot: null }); App.render(); });
    const [lots, mesures] = await Promise.all([api.list('lots'), api.list('mesures')]);
    this.lots = lots.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    this.mesures = mesures;
    if (tab === 'lots') this.paneLots($('#pane', v), p); else this.paneMesures($('#pane', v), p);
    if (p.lot) { const l = this.lots.find(x => x.id === p.lot); App.setParams({ lot: null }); if (l) this.detail(l); }
  },
  filtres(p, annees, inst) {
    const o = (L, val, vide) => `<option value="">${vide}</option>` + L.map(x => `<option ${String(x) === String(val ?? '') ? 'selected' : ''}>${esc(x)}</option>`).join('');
    return `<div class="bar"><select id="f-an">${o(annees, p.an, 'Toutes les années')}</select><select id="f-in" style="max-width:320px">${o(inst, p.inst, 'Toutes les installations')}</select>
      <select id="f-ty">${o(['definitif', 'depistage', 'autre'].filter(t => !p.sansAutre || t !== 'autre'), p.ty, 'Tous les types')}</select>
      <input id="f-q" type="search" placeholder="Rechercher (fichier, filtre…)" value="${esc(p.q || '')}" style="min-height:48px;border:1px solid var(--line);border-radius:11px;padding:0 12px;min-width:240px"><span class="sp"></span><span id="f-n" class="muted"></span></div>`;
  },
  lierFiltres(root, fn) {
    const go = () => { App.setParams({ an: $('#f-an', root).value, inst: $('#f-in', root).value, ty: $('#f-ty', root).value, q: $('#f-q', root).value }); fn(); };
    ['#f-an', '#f-in', '#f-ty'].forEach(s => $(s, root).onchange = go);
    let t = null; $('#f-q', root).oninput = () => { clearTimeout(t); t = setTimeout(go, 250); };
  },

  paneLots(el, p) {
    const annees = [...new Set(this.lots.map(l => l.annee).filter(Boolean))].sort().reverse();
    const inst = [...new Set(this.lots.flatMap(l => l.installations || []))].sort((a, b) => a.localeCompare(b, 'fr'));
    el.innerHTML = this.filtres(p, annees, inst) + '<div id="liste"></div>';
    const dessiner = () => {
      const q = UI.norm(p.q);
      const L = this.lots.filter(l => (!p.an || String(l.annee) === p.an) && (!p.inst || (l.installations || []).includes(p.inst)) && (!p.ty || l.type === p.ty) && (!q || UI.norm(l.fichier + ' ' + (l.installations || []).join(' ')).includes(q)));
      $('#f-n', el).textContent = L.length + ' fichier(s)';
      $('#liste', el).innerHTML = UI.table([
        { l: 'Traité le', f: l => UI.dateTime(l.updated_at) }, { l: 'Fichier', f: l => esc(l.fichier) }, { l: 'Compteur', k: 'lb' }, { l: 'Type', f: l => App.badgeType(l.type) },
        { l: 'Semaine', f: l => l.annee ? `${l.semaine} / ${l.annee}` : '—' }, { l: 'Pose → retrait', f: l => l.date_pose ? `${UI.date(l.date_pose)} → ${UI.date(l.date_retrait)}` : '—' },
        { l: 'Installations', f: l => (l.installations || []).map(i => `<span class="tag">${esc(i)}</span>`).join('') },
        { l: 'Lignes', n: 1, f: l => l.nb_lignes ?? '' }, { l: 'Non transm.', n: 1, f: l => l.nb_erreurs ? `<span class="badge b-bad">${l.nb_erreurs}</span>` : '0' },
        { l: 'Mails', f: l => { const M = (l.sorties || {}).mails || []; return !M.length ? '<span class="muted">—</span>' : M.every(x => x.ok) ? '<span class="badge b-ok">envoyés</span>' : '<span class="badge b-warn">à vérifier</span>'; } },
        { l: 'Par', f: l => esc(l.operateur || '') }
      ], L, { click: true, empty: 'Aucun fichier traité.' });
      $('#liste', el).onclick = e => { const tr = e.target.closest('tr.click'); if (tr) this.detail(L[+tr.dataset.i]); };
    };
    this.lierFiltres(el, dessiner); dessiner();
  },

  detail(l) {
    const M = this.mesures.filter(m => m.lot_id === l.id).sort((a, b) => a.num - b.num);
    const S = l.sorties || {}, e = (l.etalonnage || {}).e || {}, sd = (l.etalonnage || {}).sd || {};
    const fichier = p => `<button class="btn sm" data-open="${esc(p)}">${esc(p.split(/[\\/]/).pop())}</button>`;
    const body = `<div class="kv"><span>Fichier</span><span>${esc(l.fichier)} (${esc(l.lb)}) ${App.badgeType(l.type)}</span>
      <span>Comptage</span><span>${UI.date(l.date_comptage)} ${esc(String(l.date_comptage || '').slice(11, 16))}</span>
      ${l.annee ? `<span>Prélèvement</span><span>pose ${UI.date(l.date_pose)} · retrait ${UI.date(l.date_retrait)} · semaine ${l.semaine} / ${l.annee}</span>` : ''}
      ${e.tps ? `<span>Étalonnage</span><span class="small">temps ${e.tps} s · Rdt α ${UI.fmt(e.rdtA, 4)} · BDF α ${UI.fmt(e.bdfA, 4)} · Rdt β ${UI.fmt(e.rdtB, 4)} · BDF β ${UI.fmt(e.bdfB, 4)} / ${e.tpsBdf} s · SD α ${UI.fmt(sd.a, 4)} · SD β ${UI.fmt(sd.b, 4)}</span>` : ''}
      <span>Traité</span><span>${UI.dateTime(l.updated_at)} par ${esc(l.operateur || '?')} (${esc(l.poste || '')})</span>
      <span>Rapports</span><span>${(S.pdfs || []).map(x => fichier(x.chemin)).join(' ') || '—'}</span>
      <span>SARA</span><span>${(S.xmls || []).map(x => fichier(x.chemin)).join(' ') || '—'}</span>
      <span>Archive</span><span>${S.archive ? fichier(S.archive) : '—'}</span></div>
      ${(S.mails || []).length ? `<h3>Envois</h3>${S.mails.map(x => `<div class="small">${x.ok ? '✉️' : '⚠️'} ${esc(x.installation || '')} : ${esc(x.to || '')} — ${esc(x.msg)}</div>`).join('')}` : ''}
      ${(l.alertes || []).length ? `<ul class="alerts" style="margin-top:12px">${l.alertes.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${M.length ? `<div class="tbl-wrap" style="margin-top:12px;max-height:44vh"><table class="t"><thead><tr><th class="n">Ligne</th><th>Filtre</th><th>Installation</th><th class="n">Id SARA</th><th class="n">Coups α</th><th class="n">Activité α</th><th class="n">Coups β</th><th class="n">Activité β</th></tr></thead><tbody>
        ${M.map(m => `<tr class="${m.correspondance ? '' : 'rouge'}"><td class="n">${m.num}</td><td>${esc(m.nom)}</td><td>${esc(m.installation || '—')}</td><td class="n">${esc(m.sara_id ?? '—')}</td><td class="n">${m.coups_a ?? '—'}</td>
        <td class="n">${App.act(m.act_a, m.brut_a !== null && m.brut_a < m.sd_a, m.sd_a)}</td><td class="n">${m.coups_b ?? '—'}</td><td class="n">${App.act(m.act_b, m.brut_b !== null && m.brut_b < m.sd_b, m.sd_b)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    const btn = l.type === 'autre' ? [] : [{ label: 'Rééditer le rapport', onClick: async () => { try { const f = await api.reediter(l.id); if (f) UI.toast('Rapport réédité.', 'ok'); } catch (err) { UI.toast(UI.errMsg(err), 'bad', 6000); } return false; } },
      { label: 'Renvoyer aux destinataires', onClick: async () => {
        if (!await UI.confirm('Envoyer de nouveau le(s) rapport(s) de ce fichier aux destinataires de l\'installation ?', { ok: 'Envoyer' })) return false;
        try { const r = await api.renvoyer(l.id); UI.toast(r.map(x => `${x.installation} : ${x.msg}`).join(' · '), r.every(x => x.ok) ? 'ok' : 'bad', 7000); } catch (err) { UI.toast(UI.errMsg(err), 'bad', 6000); }
        return false; } }];
    const m = UI.modal({ title: 'Fichier traité · ' + l.fichier, wide: true, body, buttons: btn.concat(['|', { label: 'Fermer', cls: 'pri' }]) });
    m.body.onclick = ev => { const b = ev.target.closest('[data-open]'); if (b) App.ouvrir(b.dataset.open); };
  },

  paneMesures(el, p) {
    p.sansAutre = true;
    const annees = [...new Set(this.mesures.map(m => m.annee).filter(Boolean))].sort().reverse();
    const inst = [...new Set(this.mesures.map(m => m.installation).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    el.innerHTML = this.filtres(p, annees, inst) + `<div class="bar"><span class="muted">Activités en Bq/filtre ; « &lt; SD » : inférieure au seuil de décision.</span><span class="sp"></span><button class="btn" id="x-xl">Exporter en Excel</button></div><div id="liste"></div>`;
    let L = [];
    const dessiner = () => {
      const q = UI.norm(p.q);
      L = this.mesures.filter(m => (!p.an || String(m.annee) === p.an) && (!p.inst || m.installation === p.inst) && (!p.ty || m.type === p.ty) && (!q || UI.norm(m.nom).includes(q)))
        .sort((a, b) => String(b.date_retrait).localeCompare(String(a.date_retrait)) || String(a.installation).localeCompare(String(b.installation)) || a.num - b.num);
      $('#f-n', el).textContent = L.length + ' mesure(s)';
      $('#liste', el).innerHTML = UI.table([
        { l: 'Retrait', f: m => UI.date(m.date_retrait) }, { l: 'Sem.', f: m => `${m.semaine}/${String(m.annee).slice(2)}` }, { l: 'Type', f: m => App.badgeType(m.type) },
        { l: 'Installation', f: m => esc(m.installation || '—') }, { l: 'Filtre', f: m => `<span class="${m.correspondance ? '' : 'rouge'}">${esc(m.nom)}</span>` }, { l: 'Id SARA', n: 1, f: m => esc(m.sara_id ?? '—') },
        { l: 'Activité α', n: 1, f: m => App.act(m.act_a, m.brut_a !== null && m.brut_a < m.sd_a, m.sd_a) }, { l: 'Activité β', n: 1, f: m => App.act(m.act_b, m.brut_b !== null && m.brut_b < m.sd_b, m.sd_b) }
      ], L.slice(0, 1500), { empty: 'Aucune mesure.' }) + (L.length > 1500 ? '<p class="muted small">Affichage limité aux 1 500 premières mesures : affiner les filtres ou exporter en Excel.</p>' : '');
    };
    this.lierFiltres(el, dessiner); dessiner();
    $('#x-xl', el).onclick = () => api.writeExcel(`APA_mesures_${p.an || 'toutes'}.xlsx`, [{ name: 'Mesures', cols: [12, 12, 8, 7, 11, 30, 34, 9, 10, 10, 12, 12, 10, 10, 8, 8, 12],
      rows: [['Date de pose', 'Date de retrait', 'Année', 'Semaine', 'Type', 'Installation', 'Filtre', 'Id SARA', 'Coups α', 'Coups β', 'Activité α brute', 'Activité β brute', 'Activité α retenue', 'Activité β retenue', 'SD α', 'SD β', 'Correspondance']]
        .concat(L.map(m => [m.date_pose, m.date_retrait, m.annee, m.semaine, m.type, m.installation, m.nom, m.sara_id, m.coups_a, m.coups_b, m.brut_a, m.brut_b, m.act_a, m.act_b, m.sd_a, m.sd_b, m.correspondance ? 'oui' : 'non'])) }]).catch(e => UI.toast(UI.errMsg(e), 'bad'));
  },
  onData() { if (!App.modalOpen) App.render(); }
});
