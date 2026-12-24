/* Référentiel : APA (filtres) et destinataires des rapports, contrôles de cohérence, reprise d'un classeur APA (feuille Config) */
'use strict';
App.route('referentiel', {
  title: 'APA et destinataires',
  async render(v, p) {
    const tab = p.tab || 'apa';
    const [apa, dest] = await Promise.all([api.list('apa'), api.list('destinataires')]);
    this.apa = apa.sort((a, b) => String(a.installation).localeCompare(String(b.installation), 'fr') || String(a.nom).localeCompare(String(b.nom), 'fr'));
    this.dest = dest.sort((a, b) => String(a.installation).localeCompare(String(b.installation), 'fr') || String(a.nom).localeCompare(String(b.nom), 'fr'));
    v.innerHTML = `<div class="wrap">${App.bandeauGest()}<div class="tabs">${[['apa', `APA (${apa.length})`], ['dest', `Destinataires (${dest.length})`], ['import', 'Import des adresses'], ['ctrl', 'Contrôles']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="pane"></div></div>`;
    $$('.tabs button', v).forEach(b => b.onclick = () => { App.setParams({ tab: b.dataset.t }); App.render(); });
    const el = $('#pane', v);
    if (tab === 'apa') this.paneApa(el, p); else if (tab === 'dest') this.paneDest(el, p); else if (tab === 'import') await this.paneImport(el); else this.paneCtrl(el);
  },
  installations() { return [...new Set(this.apa.map(a => a.installation).concat(this.dest.map(d => d.installation)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')); },
  barre(el, p, ajout) {
    el.innerHTML = `<datalist id="dl-inst">${this.installations().map(i => `<option value="${esc(i)}">`).join('')}</datalist>
      <div class="bar"><input id="r-q" type="search" placeholder="Rechercher" value="${esc(p.q || '')}" style="min-height:48px;border:1px solid var(--line);border-radius:11px;padding:0 12px;min-width:280px">
      <span class="sp"></span>${App.gest ? `<button class="btn" id="r-xl">Reprendre un classeur APA (feuille Config)…</button><button class="btn pri" id="r-add">＋ ${ajout}</button>` : ''}</div><div id="liste"></div>`;
  },

  paneApa(el, p) {
    this.barre(el, p, 'Nouvel APA');
    const dessiner = () => {
      const q = UI.norm($('#r-q', el).value);
      const L = this.apa.filter(a => !q || UI.norm(`${a.installation} ${a.nom} ${a.sara_id}`).includes(q));
      $('#liste', el).innerHTML = UI.table([{ l: 'Installation', k: 'installation' }, { l: 'Nom du filtre (fichier LB5500)', f: a => esc(a.nom) }, { l: 'Id SARA', n: 1, k: 'sara_id' },
        { l: 'État', f: a => a.actif === 0 || a.actif === false ? '<span class="badge b-mut">désactivé</span>' : '<span class="badge b-ok">actif</span>' }, { l: 'Commentaire', k: 'commentaire' }], L, { click: true });
      $('#liste', el).onclick = e => { const tr = e.target.closest('tr.click'); if (tr) this.ficheApa(L[+tr.dataset.i]); };
    };
    $('#r-q', el).oninput = () => { App.setParams({ q: $('#r-q', el).value }); dessiner(); };
    if ($('#r-add', el)) $('#r-add', el).onclick = () => this.ficheApa({ actif: 1 });
    if ($('#r-xl', el)) $('#r-xl', el).onclick = () => this.reprise();
    dessiner();
  },
  ficheApa(a) {
    const F = [{ k: 'installation', l: 'Installation', list: 'dl-inst' }, { k: 'nom', l: 'Nom du filtre (tel qu\'écrit par le LB5500)', wide: true }, { k: 'sara_id', l: 'Identifiant du point de contrôle SARA (IdPtCtrlApa)', t: 'num' },
      { k: 'actif', l: 'État', t: 'seg', opts: [{ v: '1', l: 'Actif' }, { v: '0', l: 'Désactivé' }] }, { k: 'commentaire', l: 'Commentaire', t: 'textarea' }];
    const val = Object.assign({}, a, { actif: a.actif === 0 || a.actif === false ? '0' : '1' });
    const btn = !App.gest ? [{ label: 'Fermer', cls: 'pri' }] : [
      ...(a.id ? [{ label: 'Historique', onClick: () => { UI.historique('apa', a.id, a.nom); return false; } }] : []),
      ...(a.id && App.admin ? [{ label: 'Supprimer', cls: 'danger', onClick: async () => {
        const motif = await UI.motif('Supprimer l\'APA « ' + a.nom + ' »', 'Les mesures déjà enregistrées sont conservées. Pour un APA retiré provisoirement, préférer « Désactivé ».'); if (!motif) return false;
        await api.remove('apa', a.id, { motif }); UI.toast('APA supprimé.'); App.render(); } }] : []), '|', { label: 'Annuler' },
      { label: 'Enregistrer', cls: 'pri', onClick: async m => {
        const o = UI.read(m.body, F); o.actif = o.actif === '0' ? 0 : 1;
        if (!o.installation || !o.nom) { UI.toast('Installation et nom obligatoires.', 'bad'); return false; }
        if (!(o.sara_id > 0)) { UI.toast('Identifiant SARA obligatoire.', 'bad'); return false; }
        const dn = this.apa.find(x => x.id !== a.id && Calc.norm(x.nom) === Calc.norm(o.nom)); if (dn) { UI.toast(`Nom déjà utilisé (${dn.installation}) : le fichier du LB5500 ne permettrait pas de les distinguer.`, 'bad', 6000); return false; }
        const ds = this.apa.find(x => x.id !== a.id && +x.sara_id === +o.sara_id); if (ds && !await UI.confirm(`L'identifiant SARA ${o.sara_id} est déjà attribué à « ${esc(ds.nom)} » (${esc(ds.installation)}). Enregistrer quand même ?`, { ok: 'Enregistrer' })) return false;
        await api.save('apa', Object.assign({ id: a.id }, o)); UI.toast('APA enregistré.', 'ok'); App.render();
      } }];
    const m = UI.modal({ title: a.id ? 'APA · ' + a.nom : 'Nouvel APA', body: `<datalist id="dl-inst">${this.installations().map(i => `<option value="${esc(i)}">`).join('')}</datalist>${UI.form(F, val)}`, buttons: btn });
    UI.bind(m.body);
  },

  paneDest(el, p) {
    this.barre(el, p, 'Nouveau destinataire');
    const dessiner = () => {
      const q = UI.norm($('#r-q', el).value);
      const L = this.dest.filter(d => !q || UI.norm(`${d.installation} ${d.prenom} ${d.nom} ${d.email}`).includes(q));
      $('#liste', el).innerHTML = UI.table([{ l: 'Installation', k: 'installation' }, { l: 'Prénom', k: 'prenom' }, { l: 'Nom', k: 'nom' },
        { l: 'Adresse', f: d => Calc.emailValide(d.email) ? esc(d.email) : `<span class="badge b-bad">${esc(d.email || 'absente')}</span>` },
        { l: 'État', f: d => d.actif === 0 || d.actif === false ? '<span class="badge b-mut">désactivé</span>' : '<span class="badge b-ok">actif</span>' }], L, { click: true });
      $('#liste', el).onclick = e => { const tr = e.target.closest('tr.click'); if (tr) this.ficheDest(L[+tr.dataset.i]); };
    };
    $('#r-q', el).oninput = () => { App.setParams({ q: $('#r-q', el).value }); dessiner(); };
    if ($('#r-add', el)) $('#r-add', el).onclick = () => this.ficheDest({ actif: 1 });
    if ($('#r-xl', el)) $('#r-xl', el).onclick = () => this.reprise();
    dessiner();
  },
  ficheDest(d) {
    const F = [{ k: 'installation', l: 'Installation', list: 'dl-inst', wide: true }, { k: 'prenom', l: 'Prénom' }, { k: 'nom', l: 'Nom' }, { k: 'email', l: 'Adresse électronique', wide: true, hint: 'Proposée d\'après prénom.nom@domaine ; modifiable.' },
      { k: 'actif', l: 'État', t: 'seg', opts: [{ v: '1', l: 'Actif' }, { v: '0', l: 'Désactivé' }] }];
    const val = Object.assign({}, d, { actif: d.actif === 0 || d.actif === false ? '0' : '1' });
    const btn = !App.gest ? [{ label: 'Fermer', cls: 'pri' }] : [
      ...(d.id && App.admin ? [{ label: 'Supprimer', cls: 'danger', onClick: async () => { const motif = await UI.motif('Supprimer le destinataire', `${esc(d.prenom)} ${esc(d.nom)} (${esc(d.installation)})`); if (!motif) return false; await api.remove('destinataires', d.id, { motif }); App.render(); } }] : []), '|', { label: 'Annuler' },
      { label: 'Enregistrer', cls: 'pri', onClick: async m => {
        const o = UI.read(m.body, F); o.actif = o.actif === '0' ? 0 : 1;
        if (!o.installation || !o.nom) { UI.toast('Installation et nom obligatoires.', 'bad'); return false; }
        if (!Calc.emailValide(o.email)) { UI.toast('Adresse électronique invalide.', 'bad'); return false; }
        await api.save('destinataires', Object.assign({ id: d.id }, o)); UI.toast('Destinataire enregistré.', 'ok'); App.render();
      } }];
    const m = UI.modal({ title: d.id ? 'Destinataire' : 'Nouveau destinataire', body: `<datalist id="dl-inst">${this.installations().map(i => `<option value="${esc(i)}">`).join('')}</datalist>${UI.form(F, val)}`, buttons: btn });
    UI.bind(m.body);
    const auto = async () => { const e = $('[data-k=email]', m.body); if (e.dataset.touche) return; const P = await api.params(); e.value = Calc.emailDe($('[data-k=prenom]', m.body).value, $('[data-k=nom]', m.body).value, P.traitement.domaine); };
    $('[data-k=email]', m.body).oninput = e => { e.target.dataset.touche = 1; };
    if (!d.id) { $('[data-k=prenom]', m.body).oninput = auto; $('[data-k=nom]', m.body).oninput = auto; }
  },

  /* ---------- import Excel des adresses (destinataires et adresse SARA) ---------- */
  async paneImport(el) {
    const P = await api.params();
    const nbDest = this.dest.length, sara = P.traitement.emailSara;
    el.innerHTML = `<div class="card"><h3>Fichier Excel des adresses</h3>
      <p style="margin-top:0">Les adresses électroniques ne sont pas dans le programme : elles se chargent ici, depuis un classeur Excel.</p>
      <ul class="small"><li>Feuille des destinataires, avec une ligne d'en-têtes : <b>Installation</b> · <b>Prénom</b> · <b>Nom</b> · <b>Adresse</b> · <b>Actif</b> (facultatif, « non » pour désactiver).
        L'installation s'écrit comme dans le référentiel des APA (ex. « INB 35 »). Sans adresse, elle est proposée sous la forme prénom.nom@${esc(P.traitement.domaine || 'domaine')}.</li>
        <li>Feuille facultative <b>Paramètres</b> : une ligne « Adresse SARA » suivie de l'adresse déclarée dans les fichiers XML pour SARA.</li></ul>
      <div class="kv"><span>Destinataires enregistrés</span><span>${nbDest}</span><span>Adresse SARA</span><span>${sara ? esc(sara) : '<span class="badge b-bad">non configurée : les mesures définitives ne peuvent pas être traitées</span>'}</span></div>
      <div class="bar" style="margin-top:14px"><button class="btn" id="i-mod">Télécharger le modèle${nbDest ? ' (avec les adresses actuelles)' : ''}</button><span class="sp"></span>
        ${App.gest ? '<button class="btn pri" id="i-go">Choisir le fichier Excel…</button>' : '<span class="muted">Import : rôle gestionnaire ou administrateur.</span>'}</div></div><div id="i-res"></div>`;
    $('#i-mod', el).onclick = () => {
      const inst = this.installations();
      const lignes = this.dest.length ? this.dest.map(d => [d.installation, d.prenom || '', d.nom || '', d.email || '', d.actif === 0 || d.actif === false ? 'non' : 'oui'])
        : [...new Set(this.apa.map(a => a.installation))].sort((a, b) => a.localeCompare(b, 'fr')).map(i => [i, '', '', '', 'oui']);
      api.writeExcel('APA_adresses.xlsx', [
        { name: 'Destinataires', cols: [34, 18, 22, 38, 8], rows: [['Installation', 'Prénom', 'Nom', 'Adresse', 'Actif']].concat(lignes) },
        { name: 'Paramètres', cols: [22, 40], rows: [['Paramètre', 'Valeur'], ['Adresse SARA', sara || '']] },
        { name: 'Installations', cols: [40], rows: [['Installations du référentiel des APA']].concat(inst.map(i => [i])) }
      ]).catch(e => UI.toast(UI.errMsg(e), 'bad'));
    };
    const go = $('#i-go', el); if (go) go.onclick = () => this.importer(el, P);
  },
  async importer(el, P) {
    let x; try { x = await api.readExcel(); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); return; }
    if (!x) return;
    const lu = Calc.lireAdresses(x, { domaine: P.traitement.domaine });
    const cmp = Calc.comparerAdresses(this.dest, lu.lignes);
    const instApa = new Set(this.apa.map(a => Calc.norm(a.installation)));
    const horsRef = lu.lignes.filter(l => !l.erreurs.length && !instApa.has(Calc.norm(l.installation)));
    const saraChange = lu.emailSara && lu.emailSara !== P.traitement.emailSara;
    const ligne = (l, etat, cls) => `<tr><td class="n">${l.ligne}</td><td>${esc(l.installation)}</td><td>${esc(l.prenom)}</td><td>${esc(l.nom)}</td><td>${esc(l.email)}${l.deduite ? ' <span class="badge b-warn">déduite</span>' : ''}</td><td>${l.actif ? 'oui' : 'non'}</td><td><span class="badge ${cls}">${etat}</span> <span class="small">${esc(l.erreurs.join(', '))}</span></td></tr>`;
    const res = $('#i-res', el);
    const rien = !cmp.nouveaux.length && !cmp.modifies.length && !saraChange;
    res.innerHTML = `<div class="card"><h3>Aperçu · ${esc(x.name)}${lu.feuille ? ' · feuille « ' + esc(lu.feuille) + ' »' : ''}</h3>
      <ul class="alerts">${lu.erreurs.map(e => `<li class="bad">${esc(e)}</li>`).join('')}
        <li class="${cmp.nouveaux.length || cmp.modifies.length ? '' : 'ok'}"><b>${cmp.nouveaux.length}</b> nouveau(x), <b>${cmp.modifies.length}</b> modifié(s), <b>${cmp.identiques.length}</b> identique(s), <b>${cmp.erreurs.length}</b> ligne(s) en erreur (ignorées), <b>${cmp.absents.length}</b> destinataire(s) enregistré(s) absent(s) du fichier.</li>
        ${saraChange ? `<li>Adresse SARA : <b>${esc(P.traitement.emailSara || '(aucune)')}</b> → <b>${esc(lu.emailSara)}</b></li>` : ''}
        ${horsRef.length ? `<li>Installations absentes du référentiel des APA (ces destinataires ne recevront rien) : ${[...new Set(horsRef.map(l => l.installation))].map(esc).join(', ')}</li>` : ''}
        ${lu.lignes.some(l => l.deduite) ? '<li>Adresses « déduites » : colonne Adresse vide, adresse construite d\'après le prénom et le nom. À vérifier.</li>' : ''}</ul>
      ${lu.lignes.length ? `<div class="tbl-wrap" style="max-height:44vh"><table class="t"><thead><tr><th class="n">Ligne</th><th>Installation</th><th>Prénom</th><th>Nom</th><th>Adresse</th><th>Actif</th><th>État</th></tr></thead><tbody>
        ${cmp.erreurs.map(l => ligne(l, 'erreur', 'b-bad')).join('')}${cmp.nouveaux.map(l => ligne(l, 'nouveau', 'b-ok')).join('')}${cmp.modifies.map(m => ligne(m.apres, 'modifié', 'b-warn')).join('')}${cmp.identiques.map(l => ligne(l, 'identique', 'b-mut')).join('')}
        ${cmp.absents.map(d => `<tr class="rouge"><td class="n">—</td><td>${esc(d.installation)}</td><td>${esc(d.prenom || '')}</td><td>${esc(d.nom || '')}</td><td>${esc(d.email || '')}</td><td></td><td><span class="badge b-mut">absent du fichier</span></td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="bar" style="margin-top:14px">${cmp.absents.length ? (App.admin ? `<label class="chk"><input type="checkbox" id="i-sup"> Supprimer les ${cmp.absents.length} destinataire(s) absent(s) du fichier</label>` : '<span class="muted small">Suppression des absents : administrateur.</span>') : ''}<span class="sp"></span>
        <button class="btn pri" id="i-ok" ${rien && !cmp.absents.length ? 'disabled' : ''}>Appliquer l'import</button></div></div>`;
    $('#i-ok', res).onclick = async () => {
      const sup = $('#i-sup', res) && $('#i-sup', res).checked;
      if (rien && !sup) { UI.toast('Rien à importer.', ''); return; }
      if (!await UI.confirm(`Importer ${cmp.nouveaux.length} nouveau(x) et ${cmp.modifies.length} modifié(s)${sup ? `, supprimer ${cmp.absents.length} absent(s)` : ''}${saraChange ? ', changer l\'adresse SARA' : ''} ?`, { ok: 'Importer' })) return;
      const motif = 'import des adresses : ' + x.name;
      const champs = l => ({ installation: l.installation, prenom: l.prenom, nom: l.nom, email: l.email, actif: l.actif });
      try {
        await api.saveMany('destinataires', cmp.nouveaux.map(champs).concat(cmp.modifies.map(m => Object.assign({ id: m.id }, champs(m.apres)))), { motif });
        if (sup) for (const d of cmp.absents) await api.remove('destinataires', d.id, { motif });
        if (saraChange) await api.setEmailSara(lu.emailSara, motif);
      } catch (e) { UI.toast(UI.errMsg(e), 'bad', 7000); return; }
      UI.toast('Adresses importées.', 'ok'); App.setParams({ tab: 'dest' }); App.render();
    };
  },

  paneCtrl(el) {
    const actifs = this.apa.filter(a => a.actif !== 0 && a.actif !== false);
    const grp = (L, k) => { const m = new Map(); for (const x of L) { const c = k(x); m.set(c, (m.get(c) || []).concat([x])); } return [...m.entries()].filter(([, v]) => v.length > 1); };
    const dnom = grp(actifs, a => Calc.norm(a.nom)), dsara = grp(actifs, a => String(a.sara_id));
    const instApa = new Set(actifs.map(a => a.installation)), instDest = new Set(this.dest.filter(d => d.actif !== 0).map(d => d.installation));
    const sansDest = [...instApa].filter(i => !instDest.has(i)).sort(), sansApa = [...instDest].filter(i => !instApa.has(i)).sort();
    const badMail = this.dest.filter(d => !Calc.emailValide(d.email));
    const li = (ok, txt) => `<li class="${ok ? 'ok' : ''}">${txt}</li>`;
    el.innerHTML = `<div class="card"><h3>Cohérence du référentiel</h3><ul class="alerts">
      ${li(!dnom.length, dnom.length ? `Noms de filtres en double (le fichier du LB5500 ne permet pas de les distinguer) : ${dnom.map(([, v]) => esc(v[0].nom) + ' — ' + v.map(x => esc(x.installation)).join(', ')).join(' ; ')}` : 'Aucun nom de filtre en double.')}
      ${li(!dsara.length, dsara.length ? `Identifiants SARA en double : ${dsara.map(([k, v]) => k + ' (' + v.map(x => esc(x.nom)).join(', ') + ')').join(' ; ')}` : 'Aucun identifiant SARA en double.')}
      ${li(!sansDest.length, sansDest.length ? `Installations sans destinataire (rapport produit mais envoyé à personne) : ${sansDest.map(esc).join(', ')}` : 'Toutes les installations ont au moins un destinataire.')}
      ${li(!sansApa.length, sansApa.length ? `Destinataires d'une installation sans APA (jamais destinataires d'un rapport, nom d'installation à vérifier) : ${sansApa.map(esc).join(', ')}` : 'Aucun destinataire orphelin.')}
      ${li(!badMail.length, badMail.length ? `Adresses invalides : ${badMail.map(d => esc(d.prenom + ' ' + d.nom)).join(', ')}` : 'Toutes les adresses sont valides.')}
      </ul></div>`;
  },

  /* reprise d'un classeur APA (feuille Config : A installation, B filtre, C id SARA ; L installation, M prénom, N nom) */
  async reprise() {
    let x; try { x = await api.readExcel(); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); return; }
    if (!x) return;
    const sh = x.sheets.find(s => /^config$/i.test(s.name));
    if (!sh) { UI.toast('Feuille « Config » absente de ce classeur.', 'bad'); return; }
    const P = await api.params();
    const apa = [], dest = [];
    sh.rows.slice(1).forEach(r => {
      if (r[0] && r[1]) apa.push({ installation: String(r[0]).trim(), nom: String(r[1]).trim(), sara_id: Calc.num(r[2]), actif: 1 });
      if (r[11] && r[13]) dest.push({ installation: String(r[11]).trim(), prenom: String(r[12] || '').trim(), nom: String(r[13]).trim(), email: Calc.emailDe(r[12], r[13], P.traitement.domaine), actif: 1 });
    });
    const cleA = a => Calc.norm(a.nom), cleD = d => Calc.norm(d.installation + '|' + d.prenom + '|' + d.nom);
    const exA = new Map(this.apa.map(a => [cleA(a), a])), exD = new Set(this.dest.map(cleD));
    const nouveauxA = apa.filter(a => !exA.has(cleA(a))), modifA = apa.filter(a => { const e = exA.get(cleA(a)); return e && (e.installation !== a.installation || +e.sara_id !== +a.sara_id); });
    const nouveauxD = dest.filter(d => !exD.has(cleD(d)));
    if (!nouveauxA.length && !modifA.length && !nouveauxD.length) { UI.info('Reprise du classeur', `<p>${apa.length} APA et ${dest.length} destinataires lus dans « ${esc(x.name)} » : rien de nouveau.</p>`); return; }
    const ok = await UI.confirm(`Classeur « ${esc(x.name)} » : <b>${nouveauxA.length}</b> nouvel(s) APA, <b>${modifA.length}</b> APA modifié(s) (installation ou id SARA), <b>${nouveauxD.length}</b> nouveau(x) destinataire(s).<br><span class="muted" style="font-size:14px">Rien n'est supprimé. ${modifA.slice(0, 6).map(a => esc(a.nom)).join(', ')}${modifA.length > 6 ? '…' : ''}</span>`, { ok: 'Reprendre' });
    if (!ok) return;
    const motif = 'reprise du classeur ' + x.name;
    await api.saveMany('apa', nouveauxA.concat(modifA.map(a => Object.assign({}, a, { id: exA.get(cleA(a)).id }))), { motif });
    await api.saveMany('destinataires', nouveauxD, { motif });
    UI.toast('Référentiel mis à jour.', 'ok'); App.render();
  }
});
