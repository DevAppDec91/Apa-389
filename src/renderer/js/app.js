/* Coquille de l'application : navigation, barre d'état (base), compte Windows et mode administrateur */
'use strict';
const App = {
  routes: {}, stack: [], cur: null, config: {}, status: { db: {} }, modalOpen: 0, droits: { admin: false },

  route(name, def) { this.routes[name] = def; },

  /* aide : page du fichier .chm correspondant à l'écran (et à l'onglet) en cours */
  pageAide() {
    const c = this.cur || { name: 'home', params: {} }, t = (c.params || {}).tab;
    if (c.name === 'referentiel') return t === 'import' ? 'adresses' : 'referentiel';
    if (c.name === 'config') return { maj: 'maj', base: 'synchro', admin: 'administrateur', droits: 'administrateur', test: 'modetest', fichier: 'format', histo: 'tracabilite', traitement: 'mails' }[t] || 'configuration';
    return { home: 'accueil', traitement: 'traitement', historique: 'historique', etalonnage: 'etalonnage' }[c.name] || 'index';
  },
  async aide(page) {
    page = page || this.pageAide();
    let r = { chm: false };
    try { r = await api.aide(page); } catch (e) { /* affichage intégré */ }
    if (r.chm) return;
    // hors Windows ou fichier .chm absent : mêmes pages affichées dans l'application
    const m = UI.modal({ title: "Aide d'APA Comptage", wide: true, body: `<iframe src="app://aide/${page}.html" style="width:100%;height:72vh;border:0;background:#fff"></iframe>`,
      buttons: [{ label: 'Sommaire', onClick: () => { m.el.querySelector('iframe').src = 'app://aide/index.html'; return false; } }, '|', { label: 'Fermer', cls: 'pri' }] });
  },
  get admin() { return !!this.droits.admin; },
  get role() { return this.droits.role || 'utilisateur'; },
  get gest() { return Droits.atteint(this.role, 'gestionnaire'); },
  peut(action) { return Droits.peut(this.role, action); },
  /* écran accessible au rôle actuel ? (onglet de Configuration compris) */
  accessible(name, params = {}) { return Droits.ecran(this.role, name, name === 'config' ? (params.tab || (this.admin ? 'dossiers' : 'maj')) : undefined); },

  async start() {
    const s = await api.status();
    this.config = s.config; this.status.db = s.db; this.version = s.version; this.dataDir = s.dataDir; this.modeTest = !!s.modeTest;
    document.body.classList.toggle('mode-test', this.modeTest);
    if (this.modeTest) document.title = 'APA Comptage — MODE TEST';
    this.majDroits(await api.droits());
    $('#b-home').onclick = () => this.home();
    $('#b-back').onclick = () => this.back();
    $('#b-quit').onclick = async () => { if (!this.occupe && await UI.confirm("Quitter l'application ?", { ok: 'Quitter', title: 'Quitter APA Comptage' })) api.quit(); };
    $('#b-aide').onclick = () => this.aide();
    document.addEventListener('keydown', e => { if (e.key === 'F1') { e.preventDefault(); this.aide(); } });
    $('#st-db').onclick = () => this.go('config', { tab: 'base' });
    $('#b-ident').onclick = () => UI.info('Compte et droits', `<p>Compte Windows : <b>${esc(this.droits.compte || '?')}</b><br>Poste : <b>${esc(this.droits.poste || '')}</b></p>
      <p>Rôle : <b>${esc(this.droits.libelle || 'Utilisateur')}</b></p>
      <table class="t"><thead><tr><th>Rôle</th><th>Accès</th></tr></thead><tbody>
      <tr><td>Utilisateur (tout le monde)</td><td>Traiter les comptages, Historique des mesures</td></tr>
      <tr><td>Gestionnaire (nommé par l'administrateur)</td><td>+ APA et destinataires, Étalonnage LB5500, Mise à jour (ajouts et modifications, pas de suppression)</td></tr>
      <tr><td>Administrateur (mot de passe, bouton 🔑)</td><td>Tout : configuration, droits de modification, suppressions, mode test</td></tr></tbody></table>`);
    $('#b-admin').onclick = () => this.basculerAdmin();
    api.on('droits', d => this.majDroits(d));
    api.on('trt-progress', p => { if (this._pg) this._pg(p); });
    api.on('status', p => { Object.assign(this.status, p); this.paintStatus(); if (this._cfgPaint) try { this._cfgPaint(); } catch (e) {} });
    api.on('data-changed', () => { if (this.cur && this.routes[this.cur.name].onData && !this.modalOpen) this.routes[this.cur.name].onData(); });
    api.on('maj-progress', p => { if (this._majProgress) this._majProgress(p); });
    api.on('maj-dispo', r => { this.majDispo = r.dispo.version; UI.toast(`Mise à jour ${r.dispo.version} disponible : Configuration → Mise à jour.`, '', 8000); });
    window.addEventListener('unhandledrejection', e => { e.preventDefault(); UI.toast(UI.errMsg(e.reason), 'bad', 7000); });
    this.paintStatus();
    this.go('home');
    api.pret();
  },

  majDroits(d, force) {
    const avant = force ? null : this.droits.admin;
    this.droits = d;
    $('#b-ident').textContent = (d.admin ? '🔑 ' : d.role === 'gestionnaire' ? '🛠 ' : '👤 ') + (d.compte || '?');
    $('#b-ident').title = `${d.compte || '?'} · ${d.libelle || 'Utilisateur'}`;
    $('#b-ident').className = 'op-sel' + (d.admin ? ' admin' : '');
    $('#b-admin').classList.toggle('on', !!d.admin);
    $('#b-admin').title = d.admin ? 'Quitter le mode administrateur' : 'Mode administrateur';
    const roleAvant = force ? null : this._role; this._role = d.role;
    if (this.cur && (avant !== d.admin || roleAvant !== d.role) && this.modalOpen) this.aRedessiner = true;   // redessiné à la fermeture de la fenêtre
    else if (this.cur && (avant !== d.admin || roleAvant !== d.role)) {
      if (!this.accessible(this.cur.name, this.cur.params)) { this.stack = []; this.cur = { name: 'home', params: {} }; }
      this.render();
    }
  },
  async basculerAdmin() {
    const d = this.droits;
    if (d.admin) { if (await UI.confirm('Quitter le mode administrateur ?', { ok: 'Quitter le mode admin' })) { await api.adminDeconnexion(); this.majDroits(await api.droits()); } return; }
    if (!d.adminDefini) return this.definirMdp(true);
    const m = UI.modal({ title: 'Mode administrateur', body: `<div class="fld"><label for="ad-m">Mot de passe</label><input id="ad-m" type="password" autocomplete="off"></div>`,
      buttons: ['|', { label: 'Annuler' }, { label: 'Ouvrir', cls: 'pri', onClick: async mm => {
        try { if (!await api.adminConnexion($('#ad-m', mm.body).value)) { UI.toast('Mot de passe incorrect.', 'bad'); return false; } }
        catch (e) { UI.toast(UI.errMsg(e), 'bad'); return false; }
        UI.toast('Mode administrateur ouvert (30 min, prolongé à chaque modification).', 'ok'); this.majDroits(await api.droits());
      } }] });
    const i = $('#ad-m', m.body); setTimeout(() => i.focus(), 50);
    i.addEventListener('keydown', e => { if (e.key === 'Enter') $('.mf .pri', m.el).click(); });
  },
  definirMdp(premier) {
    UI.modal({ title: premier ? 'Définir le mot de passe administrateur' : 'Changer le mot de passe administrateur',
      body: `${premier ? '<p class="muted" style="margin-top:0">Aucun mot de passe administrateur n\'existe encore. Il sera commun à tous les postes (base réseau) et conservé sous forme chiffrée (le classeur APA-V3 le gardait en clair dans la macro).</p>' : ''}
      <div class="form"><div class="fld"><label for="ad-a">Nouveau mot de passe (8 caractères au moins)</label><input id="ad-a" type="password" autocomplete="off"></div><div class="fld"><label for="ad-b">Confirmation</label><input id="ad-b" type="password" autocomplete="off"></div></div>`,
      buttons: ['|', { label: 'Annuler' }, { label: 'Enregistrer', cls: 'pri', onClick: async mm => {
        const x = $('#ad-a', mm.body).value, y = $('#ad-b', mm.body).value;
        if (x.length < 8) { UI.toast('Au moins 8 caractères.', 'bad'); return false; }
        if (x !== y) { UI.toast('Les deux saisies diffèrent.', 'bad'); return false; }
        try { await api.adminDefinir(x); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); return false; }
        UI.toast('Mot de passe enregistré. Mode administrateur ouvert.', 'ok'); this.majDroits(await api.droits());
      } }] });
  },
  /* bandeau des écrans modifiables seulement en mode administrateur */
  bandeauGest() { return this.gest ? (this.admin ? '' : '<ul class="alerts"><li>Rôle <b>gestionnaire</b> : ajouts et modifications possibles ; les suppressions demandent le mode administrateur (bouton 🔑).</li></ul>') : '<ul class="alerts"><li>Consultation seule.</li></ul>'; },
  bandeauAdmin() { return this.admin ? '' : '<ul class="alerts"><li>Consultation : les modifications demandent le <b>mode administrateur</b> (bouton 🔑 en haut à droite).</li></ul>'; },

  /* ---------- navigation ---------- */
  go(name, params = {}) {
    if (name === 'config' && !params.tab && !this.admin) params = Object.assign({}, params, { tab: 'maj' });
    if (!this.accessible(name, params)) { UI.toast(`Accès réservé ${Droits.atteint('gestionnaire', Droits.ECRANS[name] || 'administrateur') ? 'aux gestionnaires' : 'à l\'administrateur'}.`, 'bad'); return; }
    if (this.cur) this.stack.push(this.cur); this.cur = { name, params }; this.render();
  },
  back() { if (this.occupe) return; this.cur = this.stack.pop() || { name: 'home', params: {} }; this.render(); },
  home() { if (this.occupe) return; this.stack = []; this.cur = { name: 'home', params: {} }; this.render(); },
  setParams(p) { if (this.cur) Object.assign(this.cur.params, p); },
  async render() {
    if (!this.accessible(this.cur.name, this.cur.params)) { this.stack = []; this.cur = { name: 'home', params: {} }; }
    const r = this.routes[this.cur.name]; const v = $('#view');
    v.onclick = null; v.oninput = null; v.onchange = null; v.scrollTop = 0;   // aucun gestionnaire d'un écran précédent
    const title = typeof r.title === 'function' ? r.title(this.cur.params) : r.title;
    $('#t-title').innerHTML = `<span class="logo-dot"></span>${esc(title || 'APA Comptage')}`;
    $('#t-sub').textContent = (this.modeTest ? 'MODE TEST · ' : '') + (r.sub || (this.cur.name === 'home' ? `Comptage des aérosols prélevés sur filtre · LB5500 · v${this.version}` : 'APA Comptage'));
    $('#b-back').hidden = this.cur.name === 'home';
    try { await r.render(v, this.cur.params || {}); }
    catch (e) { console.error(e); v.innerHTML = `<div class="wrap"><ul class="alerts"><li class="bad">Erreur d'affichage : ${esc(UI.errMsg(e))}</li></ul></div>`; }
  },
  paintStatus() {
    const d = this.status.db || {}, cd = $('#st-db'), net = d.mode === 'reseau';
    cd.className = 'chip-st ' + (d.syncing ? 'syncing ' : '') + (!d.netPath ? 'warn' : net ? (d.pending ? 'warn' : 'ok') : 'bad');
    if (this.modeTest) { cd.className = 'chip-st warn'; $('.txt', cd).textContent = 'Base de test'; cd.title = 'Mode test : base locale à ce poste, non synchronisée'; return; }
    $('.txt', cd).textContent = !d.netPath ? 'Base locale' : net ? (d.pending ? 'Réseau · envoi…' : 'Réseau') : `Local${d.pending ? ' · modifs en attente' : ''}`;
    cd.title = (d.error || '') + (d.lastSync ? '\nDernière synchro : ' + UI.dateTime(d.lastSync) : '');
  },

  /* utilitaires communs */
  badgeType(t) { return `<span class="badge ${t === 'definitif' ? 'b-def' : t === 'depistage' ? 'b-dep' : 'b-aut'}">${t === 'definitif' ? 'Définitif' : t === 'depistage' ? 'Dépistage' : 'Autre'}</span>`; },
  act(v, inf, sd) { return v === null || v === undefined ? '<span class="badge b-bad">illisible</span>' : inf ? `<span class="inf">&lt; ${UI.fmt(sd, 4)}</span>` : UI.fmt(v, 4); },
  async ouvrir(p) { try { const r = await api.openPath(p); if (r) UI.toast(r, 'bad'); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); } }
};
