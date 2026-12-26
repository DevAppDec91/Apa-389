/* Configuration : dossiers, traitement (semaines, mails), format du fichier LB5500, rapport, base, mise à jour, poste, administrateur, historique */
'use strict';
const ONGLETS_CFG = [['dossiers', 'Dossiers'], ['traitement', 'Traitement et mails'], ['fichier', 'Fichier du LB5500'], ['rapport', 'Rapport'], ['base', 'Base de données'],
  ['maj', 'Mise à jour'], ['poste', 'Poste et journal'], ['admin', 'Administrateur'], ['droits', 'Droits de modification'], ['test', 'Mode test'], ['histo', 'Historique']];
App.route('config', {
  title: 'Configuration',
  async render(v, p) {
    const onglets = ONGLETS_CFG.filter(([k]) => App.accessible('config', { tab: k }));   // gestionnaire : Mise à jour seulement
    const tab = onglets.some(([k]) => k === p.tab) ? p.tab : onglets[0][0];
    v.innerHTML = `<div class="wrap">${tab === 'maj' && App.gest ? '' : App.bandeauAdmin()}<div class="tabs">${onglets.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="pane"></div></div>`;
    $$('.tabs button', v).forEach(b => b.onclick = () => { App.setParams({ tab: b.dataset.t }); App.render(); });
    App._cfgPaint = null; App._majProgress = null;
    const [P, s] = await Promise.all([api.params(), api.status()]);
    App.config = s.config;
    await CFG[tab]($('#pane', v), P, s);
    if (!App.admin) $$('#pane input, #pane select, #pane textarea', v).forEach(i => { if (!i.dataset.libre) i.disabled = true; });
  }
});
const enregistrer = async (k, val, motif) => { try { await api.setParam(k, val, motif); UI.toast('Enregistré.', 'ok'); return true; } catch (e) { UI.toast(UI.errMsg(e), 'bad', 6000); return false; } };
const mo = n => n ? (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo' : '—';

const CFG = {
  /* ---------- dossiers (feuille Config, colonne J) ---------- */
  async dossiers(pane, P) {
    const F = [
      { k: 'resultats', l: 'Résultats des compteurs (contient LB5500-1 et LB5500-2)', t: 'dir', wide: true },
      { k: 'definitif', l: 'Archive des fichiers définitifs (sous-dossier année-semaine)', t: 'dir', wide: true },
      { k: 'depistage', l: 'Archive des fichiers de dépistage', t: 'dir', wide: true },
      { k: 'autre', l: 'Archive des autres fichiers (temps de comptage non reconnu)', t: 'dir', wide: true },
      { k: 'rapports', l: 'Rapports PDF', t: 'dir', wide: true },
      { k: 'xml', l: 'Fichiers XML pour SARA', t: 'dir', wide: true },
      { k: 'erreur', l: 'Fichiers d\'erreurs (lignes non transmises)', t: 'dir', wide: true }];
    pane.innerHTML = `${App.modeTest ? '<ul class="alerts"><li><b>Mode test</b> : dossiers propres au mode test, distincts de ceux de la production (vérifié avant chaque traitement).</li></ul>' : ''}<div class="card"><h3>Dossiers de travail${App.modeTest ? ' · mode test' : ''}</h3>${UI.form(F, P.chemins)}
      <div class="bar" style="margin-top:14px"><button class="btn" id="d-test" data-ro-ok="1">Tester l'accès</button><span class="sp"></span>${App.admin ? '<button class="btn pri" id="d-save">Enregistrer</button>' : ''}</div><div id="d-res"></div></div>`;
    UI.bind(pane);
    $('#d-test', pane).onclick = async () => {
      const r = await api.testerDossiers(UI.read(pane, F));
      $('#d-res', pane).innerHTML = `<ul class="alerts">${Object.entries(r).map(([k, x]) => `<li class="${x.ok ? 'ok' : 'bad'}">${esc((F.find(f => f.k === k) || { l: k }).l)} : ${esc(x.msg)}</li>`).join('')}</ul>`;
    };
    const s = $('#d-save', pane); if (s) s.onclick = () => enregistrer('chemins', Object.assign({}, P.chemins, UI.read(pane, F)), 'dossiers de travail');
  },

  /* ---------- traitement et mails ---------- */
  async traitement(pane, P) {
    const T = P.traitement;
    const F = [
      { k: 'semaine', l: 'Numérotation des semaines', t: 'seg', opts: [{ v: 'excel', l: 'NO.SEMAINE Excel (APA-V3)' }, { v: 'iso', l: 'ISO 8601' }], wide: true,
        hint: 'Semaine du jeudi de retrait. « Excel » : semaines du dimanche au samedi, numérotation du classeur APA-V3 (à garder pour la continuité dans SARA). « ISO » : lundi au dimanche, norme européenne. Les deux diffèrent certaines années (2027 : ISO = Excel − 1).' },
      { k: 'dureePose', l: 'Durée de pose par défaut', t: 'seg', opts: [{ v: '7', l: '7 jours' }, { v: '14', l: '14 jours' }] },
      { k: 'emailSara', l: 'Adresse déclarée dans les fichiers SARA (balise Email)', hint: 'Obligatoire pour traiter les mesures définitives. Se charge aussi par l\'import Excel des adresses.' },
      { k: 'nomApp', l: 'Nom d\'application SARA (balise NomApp)' },
      { k: 'mail', l: 'Envoi des rapports', t: 'seg', wide: true, opts: [{ v: 'smtp', l: 'Boîte commune (serveur SMTP)' }, { v: 'outlook', l: 'Envoi par Outlook de la session' }, { v: 'brouillon', l: 'Message ouvert dans Outlook (vérifier puis envoyer)' }, { v: 'aucun', l: 'Pas d\'envoi' }],
        hint: '« Boîte commune » : les rapports partent de l\'adresse commune réglée ci-dessous, quel que soit le compte Windows ouvert, sans Outlook. Les modes Outlook utilisent la messagerie de la personne connectée.' },
      { k: 'joindrePdf', l: 'Joindre le PDF au message (en plus du lien vers le partage)', t: 'check' },
      { k: 'domaine', l: 'Domaine des adresses proposées (prénom.nom@…)' },
      { k: 'signature', l: 'Signature des messages', ph: 'compte Windows si vide' }];
    const S = await api.smtp();
    const FS = [
      { k: 'hote', l: 'Serveur SMTP', ph: 'smtp.exemple.fr' }, { k: 'port', l: 'Port', t: 'num', ph: '587' },
      { k: 'securite', l: 'Sécurité', t: 'seg', wide: true, opts: [{ v: 'starttls', l: 'STARTTLS (port 587)' }, { v: 'ssl', l: 'SSL/TLS (port 465)' }, { v: 'aucune', l: 'Aucune (réseau interne, déconseillé)' }] },
      { k: 'expediteur', l: 'Adresse de la boîte commune (expéditeur)', ph: 'boite.commune@exemple.fr' },
      { k: 'nomExpediteur', l: 'Nom affiché de l\'expéditeur' },
      { k: 'utilisateur', l: 'Identifiant du compte commun', ph: 'vide = serveur sans authentification', hint: 'Souvent l\'adresse de la boîte commune, ou DOMAINE\\compte.' },
      { k: 'mdp', l: 'Mot de passe du compte commun', t: 'pwd', ph: S.mdpEnregistre ? '•••••••• enregistré — laisser vide pour le garder' : 'non enregistré',
        hint: 'Stocké chiffré dans la base, jamais affiché ni renvoyé à l\'écran. Utilisez un compte dédié à l\'envoi.' },
      { k: 'adresseTest', l: 'Adresse de test', ph: 'vide = la boîte commune', hint: 'Bouton « Envoyer un essai », et en mode test : tous les rapports y partent à la place des vrais destinataires.' }];
    pane.innerHTML = `<div class="card"><h3>Traitement</h3><div id="t-form">${UI.form(F, Object.assign({}, T, { dureePose: String(T.dureePose) }))}</div>
      <div class="bar" style="margin-top:14px"><span class="sp"></span>${App.admin ? '<button class="btn pri" id="t-save">Enregistrer</button>' : ''}</div></div>
      <div class="card" id="smtp-card"><h3>Envoi par la boîte commune (SMTP)</h3>
      <p class="muted" style="margin-top:0">Utilisé quand « Envoi des rapports » vaut « Boîte commune ». Réglages communs à tous les postes. ${S.mdpEnregistre ? '<span class="badge b-ok">mot de passe enregistré</span>' : '<span class="badge b-mut">aucun mot de passe enregistré</span>'}</p>
      <div id="s-form">${UI.form(FS, Object.assign({}, S, { port: String(S.port) }))}</div>
      <div class="bar" style="margin-top:14px">${App.admin ? '<button class="btn" id="s-essai">Envoyer un essai…</button>' + (S.mdpEnregistre ? '<button class="btn" id="s-eff">Effacer le mot de passe</button>' : '') : ''}<span class="sp"></span>${App.admin ? '<button class="btn pri" id="s-save">Enregistrer</button>' : ''}</div></div>`;
    UI.bind(pane);
    const s = $('#t-save', pane); if (s) s.onclick = () => {
      const o = UI.read($('#t-form', pane), F); o.dureePose = +o.dureePose || 7; o.semaine = o.semaine || 'excel'; o.mail = o.mail || 'outlook';
      if (o.emailSara && !Calc.emailValide(o.emailSara)) return UI.toast('Adresse SARA invalide.', 'bad');
      if (o.mail === 'smtp' && !S.hote) UI.toast('Pensez à régler le serveur SMTP de la boîte commune ci-dessous.', '', 6000);
      enregistrer('traitement', Object.assign({}, T, o), 'réglages du traitement');
    };
    const smtpEnreg = async (extra = {}) => {
      const o = Object.assign(UI.read($('#s-form', pane), FS), extra); o.port = +o.port || (o.securite === 'ssl' ? 465 : 587);
      if (o.expediteur && !Calc.emailValide(o.expediteur)) { UI.toast('Adresse de la boîte commune invalide.', 'bad'); return false; }
      if (o.adresseTest && !Calc.emailValide(o.adresseTest)) { UI.toast('Adresse de test invalide.', 'bad'); return false; }
      try { await api.setSmtp(o); UI.toast('Réglages SMTP enregistrés.', 'ok'); App.render(); return true; } catch (e) { UI.toast(UI.errMsg(e), 'bad', 7000); return false; }
    };
    const ss = $('#s-save', pane); if (ss) ss.onclick = () => smtpEnreg();
    const se = $('#s-eff', pane); if (se) se.onclick = async () => { if (await UI.confirm('Effacer le mot de passe enregistré du compte commun ? Les envois SMTP échoueront tant qu\'un nouveau mot de passe n\'est pas saisi.', { ok: 'Effacer', danger: true })) smtpEnreg({ effacerMdp: true, mdp: '' }); };
    const sx = $('#s-essai', pane); if (sx) sx.onclick = async () => {
      const a = await UI.prompt('Adresse qui recevra le message d\'essai (les réglages enregistrés sont utilisés : enregistrez d\'abord vos modifications).', S.adresseTest || S.expediteur || '', { title: 'Essai d\'envoi SMTP', ok: 'Envoyer' });
      if (!a) return;
      sx.disabled = true; sx.textContent = 'Envoi…';
      try { const r = await api.testerSmtp(a); UI.toast(r.ok ? `Essai envoyé à ${r.to}.` : r.msg, r.ok ? 'ok' : 'bad', 9000); }
      catch (e) { UI.toast(UI.errMsg(e), 'bad', 7000); }
      finally { sx.disabled = false; sx.textContent = 'Envoyer un essai…'; }
    };
  },

  /* ---------- format du fichier exporté par le LB5500 ---------- */
  async fichier(pane, P) {
    const C = P.csv;
    const F = [{ k: 'separateur', l: 'Séparateur', t: 'seg', opts: [{ v: ';', l: 'point-virgule' }, { v: ',', l: 'virgule' }, { v: '\t', l: 'tabulation' }] },
      { k: 'formatDate', l: 'Format de la date', t: 'seg', opts: [{ v: 'jma', l: 'jj/mm/aaaa' }, { v: 'mja', l: 'mm/jj/aaaa' }] },
      { k: 'ligneDate', l: 'Ligne de la date du comptage', t: 'num' }, { k: 'colDate', l: 'Colonne de la date', t: 'num' },
      { k: 'premiereLigne', l: 'Première ligne de mesure', t: 'num' }, { k: 'colNom', l: 'Colonne du nom du filtre', t: 'num' },
      { k: 'colTemps', l: 'Colonne du temps de comptage', t: 'num' }, { k: 'colA', l: 'Colonne des coups α', t: 'num' }, { k: 'colB', l: 'Colonne des coups β', t: 'num' }];
    pane.innerHTML = `<div class="card"><h3>Fichier exporté par le LB5500</h3><p class="muted" style="margin-top:0">Numéros à partir de 1 (colonne A = 1). Valeurs du classeur APA-V3 : date en B1, nom en A, temps en D, coups α en F, coups β en G, mesures à partir de la ligne 2.</p>
      ${UI.form(F, C)}<div class="bar" style="margin-top:14px"><button class="btn" id="f-def">Valeurs d'APA-V3</button><span class="sp"></span>${App.admin ? '<button class="btn pri" id="f-save">Enregistrer</button>' : ''}</div></div>`;
    UI.bind(pane);
    $('#f-def', pane).onclick = () => { if (App.admin) { pane.innerHTML = ''; CFG.fichier(pane, Object.assign({}, P, { csv: Calc.DEFAUTS.csv })); } };
    const s = $('#f-save', pane); if (s) s.onclick = () => {
      const o = UI.read(pane, F);
      for (const k of ['ligneDate', 'colDate', 'premiereLigne', 'colNom', 'colTemps', 'colA', 'colB']) if (!(o[k] >= 1 && Number.isInteger(o[k]))) return UI.toast('Numéros de ligne et de colonne : entiers à partir de 1.', 'bad');
      enregistrer('csv', Object.assign({}, C, o, { separateur: o.separateur || ';', formatDate: o.formatDate || 'jma' }), 'format du fichier LB5500');
    };
  },

  /* ---------- rapport PDF ---------- */
  async rapport(pane, P) {
    const R = P.rapport;
    pane.innerHTML = `<div class="card"><h3>En-tête du rapport</h3><div class="form">
      <div class="fld wide"><label for="r-e">Lignes de l'en-tête (une par ligne)</label><textarea id="r-e" rows="4">${esc((R.entete || []).join('\n'))}</textarea></div>
      <div class="fld wide"><label for="r-t">Titre</label><input id="r-t" value="${esc(R.titre || '')}"></div></div>
      <div class="bar" style="margin-top:14px">${App.admin ? '<button class="btn" id="r-logo">Logo (PNG)…</button>' : ''}<span class="sp"></span>${App.admin ? '<button class="btn pri" id="r-save">Enregistrer</button>' : ''}</div></div>`;
    const s = $('#r-save', pane); if (s) s.onclick = () => enregistrer('rapport', { entete: $('#r-e', pane).value.split('\n').map(x => x.trim()).filter(Boolean), titre: $('#r-t', pane).value.trim() || Calc.DEFAUTS.rapport.titre }, 'en-tête du rapport');
    const l = $('#r-logo', pane); if (l) l.onclick = async () => { if (await api.setLogo()) UI.toast('Logo enregistré : il figurera sur les prochains rapports.', 'ok'); };
  },

  /* ---------- base de données (comme SPRE Terrain) ---------- */
  async base(pane, P, s) {
    const cfg = s.config;
    pane.innerHTML = `<div class="card"><h3>Base réseau</h3>
      <p class="muted" style="margin-top:0">Fichier SQLite partagé (ex. <code>\\\\alba\\spr\\PARTAGES\\…\\APA\\apa_comptage.sqlite</code>) : référentiel, étalonnage, réglages et historique des mesures communs à tous les postes. Chaque poste travaille sur sa base locale et la synchronise dès que le partage est accessible.</p>
      <div class="form"><div class="fld wide"><label for="c-net">Fichier de la base réseau</label><div class="inrow"><input id="c-net" type="text" value="${esc(cfg.netDbPath || '')}" placeholder="\\\\serveur\\partage\\APA\\apa_comptage.sqlite"><button class="btn" id="c-browse">Choisir le dossier…</button></div></div>
      <div class="fld"><label for="c-int">Synchronisation périodique (s)</label><input id="c-int" type="text" inputmode="numeric" value="${esc(cfg.syncIntervalSec)}"></div></div>
      <div class="bar" style="margin-top:14px"><button class="btn" id="c-test" data-ro-ok="1">Tester l'emplacement</button><span id="c-tres"></span><span class="sp"></span>${App.admin ? '<button class="btn pri" id="c-save">Enregistrer</button>' : ''}</div></div>
      <div class="card"><h3>État</h3><div class="kv" id="c-st"></div>
      <div class="bar" style="margin-top:14px"><button class="btn pri" id="c-sync">Synchroniser maintenant</button><span class="sp"></span><button class="btn" id="c-exp">Copie de la base locale…</button></div></div>`;
    const paint = () => {
      const d = App.status.db || {};
      $('#c-st', pane).innerHTML = [['Mode', d.mode === 'reseau' ? '<span class="badge b-ok">Réseau</span>' : '<span class="badge b-warn">Local</span>'], ['Base réseau', d.netPath ? esc(d.netPath) : '<span class="muted">non configurée</span>'],
        ['Dernière synchronisation', UI.dateTime(d.lastSync)], ['Modifications locales en attente', d.pending ? '<span class="badge b-warn">Oui</span>' : '<span class="badge b-ok">Non</span>'],
        ['Message', esc(d.error || '—')], ['Horloge', d.horloge ? `<span class="badge b-bad">${esc(d.horloge)}</span>` : '<span class="badge b-ok">cohérente</span>'], ['Données locales', `<span class="mono">${esc(s.dataDir)}</span>`]
      ].map(([k, x]) => `<span>${k}</span><span>${x}</span>`).join('');
    };
    App._cfgPaint = paint; paint();
    $('#c-browse', pane).onclick = async () => { const d = await api.openDir({ title: 'Dossier réseau de la base' }); if (d) $('#c-net', pane).value = d.replace(/[\\/]+$/, '') + (d.includes('/') && !d.includes('\\') ? '/' : '\\') + 'apa_comptage.sqlite'; };
    $('#c-test', pane).onclick = async () => {
      const r = await api.netTest($('#c-net', pane).value.trim());
      $('#c-tres', pane).innerHTML = !r.ok ? '<span class="badge b-bad">Dossier inaccessible</span>' : !r.writable ? '<span class="badge b-warn">Lecture seule</span>' : `<span class="badge b-ok">OK · ${r.exists ? 'base existante' : 'la base sera créée'}</span>`;
    };
    const sv = $('#c-save', pane); if (sv) sv.onclick = async () => {
      const netDbPath = $('#c-net', pane).value.trim();
      if (netDbPath && !/\.(sqlite|db)$/i.test(netDbPath)) return UI.toast('Indiquer le chemin complet du fichier (…\\apa_comptage.sqlite).', 'bad');
      try { App.config = await api.setConfig({ netDbPath, syncIntervalSec: Math.max(15, Calc.num($('#c-int', pane).value) || 60) }); UI.toast('Configuration enregistrée.', 'ok'); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); }
    };
    $('#c-sync', pane).onclick = async () => { const r = await api.syncNow(); UI.toast(r && r.ok === false ? r.msg : 'Synchronisation effectuée.', r && r.ok === false ? 'bad' : 'ok'); };
    $('#c-exp', pane).onclick = async () => { const f = await api.exportDb(); if (f) UI.toast('Copie enregistrée.', 'ok'); };
  },

  /* ---------- mise à jour (même mécanisme que SPRE Terrain) ---------- */
  async maj(pane, P, s) {
    const cfg = s.config, e = await api.majEtat();
    pane.innerHTML = `<div class="card"><h3>Version installée</h3><div class="kv"><span>APA Comptage</span><span>${esc(e.actuelle)}</span><span>Moteur Electron</span><span>${esc(e.electron)}</span>
      <span>Dossier du programme</span><span>${esc(e.dossierProgramme)}</span>
      <span>Installation automatique</span><span>${e.installable ? (e.ecriture ? '<span class="badge b-ok">possible</span>' : '<span class="badge b-bad">dossier du programme en lecture seule</span>') : '<span class="badge b-mut">uniquement dans l\'application Windows</span>'}</span>
      <span>Version précédente conservée</span><span>${e.precedente ? esc(e.precedente) : '—'}</span></div></div>
      <div class="card"><h3>Où chercher les mises à jour</h3><div class="form">
      <div class="fld"><label>Source</label><div class="seg" id="mj-src"><button data-v="github" class="${cfg.majSource !== 'dossier' ? 'on' : ''}">GitHub (Internet)</button><button data-v="dossier" class="${cfg.majSource === 'dossier' ? 'on' : ''}">Dossier réseau</button></div></div>
      <div class="fld wide" id="mj-dir-f"><label for="mj-dir">Dossier contenant les fichiers APA_Comptage-x.y.z-mise-a-jour.zip (et .sha256, .sig)</label><div class="inrow"><input id="mj-dir" type="text" value="${esc(cfg.majDossier || '')}"><button class="btn" id="mj-dir-b">Parcourir…</button></div></div>
      <div class="fld"><span class="lbl">&nbsp;</span><label class="chk"><input type="checkbox" id="mj-auto" ${cfg.majAuto !== false ? 'checked' : ''}> Rechercher automatiquement au démarrage</label></div></div>
      ${App.admin ? '<div class="bar" style="margin-top:12px"><span class="sp"></span><button class="btn" id="mj-save">Enregistrer</button></div>' : ''}</div>
      <div class="card"><h3>Rechercher et installer</h3><div class="bar"><button class="btn pri" id="mj-chk" data-ro-ok="1">Rechercher une mise à jour</button>${App.gest ? '<button class="btn" id="mj-file">Installer depuis un fichier zip…</button>' : ''}<span class="sp"></span>${e.precedente && App.gest ? `<button class="btn danger" id="mj-back">Revenir à la version ${esc(e.precedente)}</button>` : ''}</div><div id="mj-res"></div></div>`;
    const src = () => $('#mj-src .on', pane).dataset.v;
    const showDir = () => { $('#mj-dir-f', pane).style.display = src() === 'dossier' ? '' : 'none'; };
    $$('#mj-src button', pane).forEach(b => b.onclick = () => { if (!App.admin) return; $$('#mj-src button', pane).forEach(x => x.classList.toggle('on', x === b)); showDir(); });
    showDir();
    $('#mj-dir-b', pane).onclick = async () => { const d = await api.openDir({ title: 'Dossier des mises à jour' }); if (d) $('#mj-dir', pane).value = d; };
    const save = async () => { if (App.admin) App.config = await api.setConfig({ majSource: src(), majDossier: $('#mj-dir', pane).value.trim(), majAuto: $('#mj-auto', pane).checked }); };
    if ($('#mj-save', pane)) $('#mj-save', pane).onclick = async () => { await save(); UI.toast('Réglages enregistrés.', 'ok'); };
    const res = $('#mj-res', pane);
    const pret = r => {
      res.innerHTML = `<ul class="alerts"><li class="ok">Version ${esc(r.version)} téléchargée et contrôlée (signature${r.sha ? ', empreinte SHA-256' : ''})${r.plusRecente ? '' : ' — elle n\'est pas plus récente que la version installée'}.</li></ul>
        <div class="bar"><span class="muted">L'application va se fermer, remplacer son code (app.asar ; le programme .exe et les données ne changent pas) puis redémarrer.</span><span class="sp"></span><button class="btn pri" id="mj-go">Installer et redémarrer</button></div>`;
      $('#mj-go', res).onclick = async () => { if (!await UI.confirm(`Installer la version ${esc(r.version)} et redémarrer ?`, { ok: 'Installer et redémarrer' })) return; const x = await api.majInstaller(); if (!x.ok) UI.info('Installation impossible', `<p>${esc(x.msg)}</p>`); };
    };
    App._majProgress = p => { const b = $('#mj-bar', pane); if (b) { b.style.width = (p.t ? Math.round(100 * p.d / p.t) : 0) + '%'; $('#mj-txt', pane).textContent = `${mo(p.d)} / ${mo(p.t)}`; } };
    $('#mj-chk', pane).onclick = async () => {
      await save().catch(() => {});
      res.innerHTML = '<div class="muted">Recherche…</div>';
      const r = await api.majCheck();
      if (r.erreur) { res.innerHTML = `<ul class="alerts"><li class="bad">Recherche impossible : ${esc(r.erreur)}</li></ul>`; return; }
      if (!r.dispo) { res.innerHTML = '<ul class="alerts"><li>Aucun fichier de mise à jour trouvé.</li></ul>'; return; }
      if (!r.nouvelle) { res.innerHTML = `<ul class="alerts"><li class="ok">APA Comptage est à jour (version ${esc(r.actuelle)}).</li></ul>`; return; }
      res.innerHTML = `<div class="subcard"><b>Version ${esc(r.dispo.version)} disponible</b> <span class="muted">(installée : ${esc(r.actuelle)}) · ${mo(r.dispo.taille)}</span>
        ${r.dispo.notes ? `<div class="small" style="white-space:pre-wrap;max-height:180px;overflow:auto;margin-top:8px">${esc(r.dispo.notes.replace(/[*#`]/g, '').trim())}</div>` : ''}
        ${App.gest ? '<div class="bar" style="margin:10px 0 0"><span class="sp"></span><button class="btn pri" id="mj-dl">Télécharger et vérifier</button></div>' : '<p class="muted">Installation : rôle gestionnaire ou administrateur.</p>'}</div>`;
      const dl = $('#mj-dl', res); if (dl) dl.onclick = async () => {
        res.innerHTML = `<div class="subcard"><b>Téléchargement…</b><div class="prog"><i id="mj-bar"></i></div><div class="small muted" id="mj-txt"></div></div>`;
        try { pret(await api.majTelecharger()); } catch (err) { res.innerHTML = `<ul class="alerts"><li class="bad">Échec : ${esc(UI.errMsg(err))}</li></ul>`; }
      };
    };
    const f = $('#mj-file', pane); if (f) f.onclick = async () => { try { const r = await api.majFichier(); if (r) pret(r); } catch (err) { res.innerHTML = `<ul class="alerts"><li class="bad">${esc(UI.errMsg(err))}</li></ul>`; } };
    const b = $('#mj-back', pane); if (b) b.onclick = async () => { if (!await UI.confirm(`Revenir à la version ${esc(e.precedente)} et redémarrer ?`, { ok: 'Revenir et redémarrer', danger: true })) return; const x = await api.majRetour(); if (!x.ok) UI.info('Retour impossible', `<p>${esc(x.msg)}</p>`); };
  },

  /* ---------- poste et journal ---------- */
  async poste(pane, P, s) {
    const cfg = s.config;
    pane.innerHTML = `<div class="card"><h3>Ce poste</h3><div class="form">
      <div class="fld"><label for="p-n">Nom du poste</label><input id="p-n" value="${esc(cfg.deviceName || '')}"></div>
      <div class="fld"><label for="p-z">Taille de l'affichage</label><select id="p-z">${[['auto', 'Automatique'], ['0.9', '90 %'], ['1', '100 %'], ['1.15', '115 %'], ['1.3', '130 %']].map(([x, l]) => `<option value="${x}" ${String(cfg.zoom) === x ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="fld"><span class="lbl">&nbsp;</span><label class="chk"><input type="checkbox" id="p-fs" ${cfg.fullscreen ? 'checked' : ''}> Plein écran</label></div></div>
      <div class="bar" style="margin-top:12px"><button class="btn" id="p-dir" data-ro-ok="1">Ouvrir le dossier des données</button><span class="sp"></span>${App.admin ? '<button class="btn pri" id="p-save">Enregistrer</button>' : ''}</div></div>
      <div class="card"><h3>Journal</h3><div class="journal">${esc((s.log || []).slice().reverse().join('\n'))}</div></div>`;
    $('#p-dir', pane).onclick = () => api.openDataDir();
    const sv = $('#p-save', pane); if (sv) sv.onclick = async () => {
      try { App.config = await api.setConfig({ deviceName: $('#p-n', pane).value.trim(), zoom: $('#p-z', pane).value === 'auto' ? 'auto' : +$('#p-z', pane).value, fullscreen: $('#p-fs', pane).checked }); UI.toast('Enregistré.', 'ok'); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); }
    };
  },

  /* ---------- administrateur ---------- */
  async admin(pane) {
    const d = App.droits;
    pane.innerHTML = `<div class="card"><h3>Mot de passe administrateur</h3>
      <p>Le mode administrateur (bouton 🔑) permet de modifier le référentiel, l'étalonnage et les réglages. Il se ferme après 30 minutes sans modification. Le mot de passe est commun à tous les postes et conservé sous forme chiffrée (PBKDF2) dans la base.</p>
      <p>État : ${d.adminDefini ? '<span class="badge b-ok">mot de passe défini</span>' : '<span class="badge b-warn">aucun mot de passe : à définir</span>'} ${d.admin ? '<span class="badge b-ok">mode administrateur ouvert</span>' : ''}</p>
      <div class="bar">${!d.adminDefini ? '<button class="btn pri" id="a-def" data-ro-ok="1">Définir le mot de passe</button>' : d.admin ? '<button class="btn" id="a-chg">Changer le mot de passe</button>' : ''}</div></div>`;
    const a = $('#a-def', pane) || $('#a-chg', pane); if (a) a.onclick = () => App.definirMdp(!d.adminDefini);
  },

  /* ---------- droits de modification (administrateur) ---------- */
  async droits(pane) {
    const lots = await api.list('lots'); let d = await api.droitsListe();
    let L = d.gestionnaires.map(g => Object.assign({}, g));
    const vus = [...new Set(lots.map(l => Droits.compte(l.operateur)).filter(Boolean).concat([Droits.compte(App.droits.compte)]))].sort();
    const ETAT = {
      signee: ['ok', 'Liste signée par l\'administrateur : reconnue sur ce poste.'],
      aucune: ['', 'Aucune liste enregistrée : tout le monde est utilisateur.'],
      'sans-cle': ['warn', 'Clé de signature pas encore créée : fermez puis rouvrez le mode administrateur, puis enregistrez la liste.'],
      'non-signee': ['bad', 'Liste non signée ou modifiée hors de l\'application : aucun gestionnaire n\'est reconnu. Vérifiez la liste ci-dessous puis enregistrez-la pour la signer.'],
      'cle-inconnue': ['bad', 'La clé de signature de la base n\'est pas celle que ce poste connaît : aucun gestionnaire n\'est reconnu. Si la clé a été recréée par un administrateur, acceptez-la ; sinon, la base a pu être modifiée hors de l\'application.']
    };
    const dessiner = () => {
      const [cls, txt] = ETAT[d.etat] || ['', d.etat];
      pane.innerHTML = `<ul class="alerts"><li class="${cls}">${esc(txt)}${d.etat === 'cle-inconnue' ? ' <button class="btn sm" id="g-cle">Accepter la clé de la base</button>' : ''}</li>
        ${d.signable ? '' : '<li class="bad">Clé de signature non ouverte dans cette session : fermez puis rouvrez le mode administrateur (bouton 🔑) pour enregistrer les droits.</li>'}</ul>
        <div class="card"><h3>Groupes</h3>
        <table class="t"><thead><tr><th>Groupe</th><th>Qui</th><th>Accès</th></tr></thead><tbody>
        <tr><td><b>Utilisateurs</b></td><td>Toute personne qui ouvre l'application (rôle par défaut)</td><td>Traiter les comptages · Historique des mesures</td></tr>
        <tr><td><b>Gestionnaires</b></td><td>Comptes Windows nommés ci-dessous</td><td>+ APA et destinataires · Étalonnage LB5500 · Mise à jour (ajouts et modifications)</td></tr>
        <tr><td><b>Administrateur</b></td><td>Mode administrateur (mot de passe, bouton 🔑)</td><td>Tout : configuration, droits, suppressions de données, mode test</td></tr></tbody></table>
        <p class="muted small">Seul l'administrateur modifie les droits et supprime des données. La liste est <b>signée</b> avec une clé protégée par le mot de passe administrateur : modifiée hors de l'application, elle n'est plus reconnue. Elle est enregistrée dans la base (partagée par tous les postes) et recopiée en lecture seule sur ce poste : <span class="mono">${esc(d.local)}</span>.</p></div>
        <div class="card"><h3>Gestionnaires (${L.length})</h3>
        ${L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Compte Windows (matricule)</th><th>Nom</th><th>Nommé le</th><th>Par</th><th></th></tr></thead><tbody>
          ${L.map((g, i) => `<tr><td class="mono">${esc(g.compte)}</td><td>${esc(g.nom || '')}</td><td>${g.ajoute_le ? UI.date(g.ajoute_le) : '<span class="badge b-warn">à enregistrer</span>'}</td><td>${esc(g.par || '')}</td><td><button class="btn sm danger" data-retirer="${i}">Retirer</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Aucun gestionnaire : tout le monde est utilisateur.</div>'}
        <datalist id="dl-comptes">${vus.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
        <div class="form" style="margin-top:12px"><div class="fld"><label for="g-c">Compte Windows (matricule)</label><input id="g-c" list="dl-comptes" placeholder="ex. ab123456" autocomplete="off"></div>
          <div class="fld"><label for="g-n">Nom (facultatif)</label><input id="g-n" autocomplete="off"></div>
          <div class="fld"><span class="lbl">&nbsp;</span><button class="btn" id="g-add">＋ Ajouter</button></div></div>
        <p class="muted small">Compte Windows de ce poste : <span class="mono">${esc(App.droits.compte || '?')}</span>. « DOMAINE\\matricule » est accepté (le domaine est retiré).</p>
        <div class="bar" style="margin-top:12px"><span class="sp"></span><button class="btn pri" id="g-save">Enregistrer les droits</button></div></div>`;
      $$('[data-retirer]', pane).forEach(b => b.onclick = () => { L.splice(+b.dataset.retirer, 1); dessiner(); });
      const gc = $('#g-cle', pane); if (gc) gc.onclick = async () => {
        if (!await UI.confirm('Accepter sur ce poste la clé de signature actuellement dans la base ?<br><span class="muted" style="font-size:15px">À faire seulement si un administrateur a recréé la clé (nouveau mot de passe défini après suppression de l\'ancien).</span>', { ok: 'Accepter la clé' })) return;
        try { await api.droitsAccepterCle(); d = await api.droitsListe(); L = d.gestionnaires.map(g => Object.assign({}, g)); dessiner(); } catch (e) { UI.toast(UI.errMsg(e), 'bad'); }
      };
      $('#g-add', pane).onclick = () => {
        const c = Droits.compte($('#g-c', pane).value);
        if (!Droits.valide(c)) return UI.toast('Compte Windows invalide (lettres, chiffres, . _ - $).', 'bad');
        if (L.some(g => Droits.compte(g.compte) === c)) return UI.toast('Déjà gestionnaire.', '');
        L.push({ compte: c, nom: $('#g-n', pane).value.trim() }); dessiner();
      };
      $('#g-save', pane).onclick = async () => {
        const motif = await UI.motif('Enregistrer les droits de modification', `${L.length} gestionnaire(s) : ${L.map(g => esc(g.compte)).join(', ') || 'aucun'}`);
        if (!motif) return;
        try { await api.droitsDefinir(L, motif); d = await api.droitsListe(); L = d.gestionnaires.map(g => Object.assign({}, g)); UI.toast('Droits enregistrés et signés.', 'ok'); dessiner(); } catch (e) { UI.toast(UI.errMsg(e), 'bad', 6000); }
      };
    };
    dessiner();
  },

  /* ---------- mode test ---------- */
  async test(pane) {
    const e = await api.testEtat();
    const mo2 = n => n ? (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo' : '—';
    pane.innerHTML = `<div class="card"><h3>Mode test</h3>
      <p style="margin-top:0">Le mode test reprend toutes les fonctions de l'application avec <b>une base de données distincte</b> et <b>des dossiers distincts</b>, pour essayer un fichier, un réglage ou une nouvelle version sans toucher aux données réelles.</p>
      <ul class="small"><li>Base de test locale à ce poste (jamais synchronisée avec la base réseau). À sa création, elle reçoit une copie du référentiel et des réglages de production : APA, destinataires, étalonnage, seuils, mot de passe administrateur.</li>
        <li>Dossiers de test à configurer (Configuration → Dossiers, une fois le mode test activé) ; le traitement est refusé s'ils reprennent un dossier de la production.</li>
        <li>Aucun mail aux vrais destinataires : avec Outlook, le message s'ouvre sans être envoyé ; avec la boîte commune, il part à l'adresse de test (la boîte commune par défaut). Il est marqué [TEST] et les rapports PDF portent la mention « MODE TEST ».</li></ul>
      <div class="kv"><span>État</span><span>${e.actif ? '<span class="badge b-warn">mode test actif</span>' : '<span class="badge b-ok">mode normal</span>'}</span>
        <span>Base de test</span><span class="mono">${esc(e.fichier)}${e.existe ? ' · ' + mo2(e.taille) : ' · pas encore créée'}</span>
        ${e.actif ? `<span>Contenu</span><span>${e.lots} fichier(s) traité(s) · ${e.mesures} mesure(s)</span>
        <span>Dossiers de test</span><span>${e.conflits.length ? `<span class="badge b-bad">${esc(e.conflits.join(' ; '))}</span>` : e.manquants.length ? `<span class="badge b-warn">à configurer : ${esc(e.manquants.join(', '))}</span>` : '<span class="badge b-ok">configurés, distincts de la production</span>'}</span>` : ''}</div>
      ${App.admin ? `<div class="bar" style="margin-top:14px">${e.actif ? '<button class="btn pri" id="mt-off">Revenir au mode normal</button>' : '<button class="btn pri" id="mt-on">Activer le mode test</button>'}<span class="sp"></span>
        ${e.actif ? '<button class="btn" id="mt-dos">Configurer les dossiers de test</button>' : ''}</div>` : '<p class="muted">Activation et purge : mode administrateur.</p>'}</div>
      ${e.actif && App.admin ? `<div class="card"><h3>Purger la base de test</h3>
        <div class="bar"><button class="btn danger" id="mt-pm">Effacer les fichiers traités et les mesures</button><span class="muted small">Référentiel, réglages et dossiers de test conservés.</span></div>
        <div class="bar"><button class="btn danger" id="mt-pc">Réinitialiser la base de test</button><span class="muted small">Base recréée avec une nouvelle copie du référentiel de production ; dossiers de test conservés.</span></div>
        <p class="muted small">La purge ne touche ni la base de production ni les fichiers déjà écrits dans les dossiers de test.</p></div>` : ''}`;
    const on = $('#mt-on', pane); if (on) on.onclick = async () => {
      if (!await UI.confirm('Activer le mode test sur ce poste ?<br><span class="muted" style="font-size:15px">L\'application redémarre son affichage sur la base de test. Pensez à configurer les dossiers de test avant tout traitement.</span>', { ok: 'Activer le mode test' })) return;
      try { await api.testActiver(); } catch (err) { UI.toast(UI.errMsg(err), 'bad'); }
    };
    const off = $('#mt-off', pane); if (off) off.onclick = async () => { if (await UI.confirm('Revenir au mode normal (base et dossiers de production) ?', { ok: 'Revenir au mode normal' })) { try { await api.testDesactiver(); } catch (err) { UI.toast(UI.errMsg(err), 'bad'); } } };
    const dos = $('#mt-dos', pane); if (dos) dos.onclick = () => { App.setParams({ tab: 'dossiers' }); App.render(); };
    const pm = $('#mt-pm', pane); if (pm) pm.onclick = async () => {
      if (!await UI.confirm(`Effacer de la base de test ${e.lots} fichier(s) traité(s) et ${e.mesures} mesure(s) ?`, { ok: 'Purger', danger: true })) return;
      try { const r = await api.testPurger('mesures'); UI.toast(`Base de test purgée : ${r.purge.lots} fichier(s), ${r.purge.mesures} mesure(s).`, 'ok'); App.render(); } catch (err) { UI.toast(UI.errMsg(err), 'bad'); }
    };
    const pc = $('#mt-pc', pane); if (pc) pc.onclick = async () => {
      if (!await UI.confirm('Réinitialiser complètement la base de test ?<br><span class="muted" style="font-size:15px">Tout son contenu est effacé, puis le référentiel et les réglages de production sont recopiés.</span>', { ok: 'Réinitialiser', danger: true })) return;
      try { await api.testPurger('complet'); } catch (err) { UI.toast(UI.errMsg(err), 'bad'); }
    };
  },

  /* ---------- historique des modifications ---------- */
  async histo(pane) {
    pane.innerHTML = `<div class="bar"><select id="h-t" data-libre="1"><option value="">Toutes les données</option>${Object.entries(UI.LIB_TABLES).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
      <select id="h-a" data-libre="1"><option value="">Toutes les actions</option><option value="création">Créations</option><option value="modification">Modifications</option><option value="suppression">Suppressions</option><option value="conflit">Conflits de synchronisation</option></select>
      <input type="search" id="h-q" data-libre="1" placeholder="Rechercher (opérateur, motif, valeur…)" style="min-height:48px;border:1px solid var(--line);border-radius:11px;padding:0 12px;min-width:280px"></div><div id="h-l"></div>`;
    let L = [];
    const load = async () => { L = await api.historique({ table: $('#h-t', pane).value || undefined, action: $('#h-a', pane).value || undefined, limite: 1500 }); paint(); };
    const paint = () => { const q = UI.norm($('#h-q', pane).value); $('#h-l', pane).innerHTML = UI.histoTable(L.filter(h => h.ligne_id !== 'admin_mdp').filter(h => !q || UI.norm([h.auteur, h.motif, h.poste, JSON.stringify(h.avant), JSON.stringify(h.apres)].join(' ')).includes(q)).slice(0, 500)); };
    $('#h-t', pane).onchange = load; $('#h-a', pane).onchange = load; $('#h-q', pane).oninput = paint;
    load();
  }
};
