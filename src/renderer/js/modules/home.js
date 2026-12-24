/* Accueil : rectangles cliquables, derniers fichiers traités */
'use strict';
App.route('home', {
  title: 'APA Comptage',
  async render(v) {
    const [apa, dest, lots] = await Promise.all([api.list('apa'), api.list('destinataires'), api.list('lots')]);
    const actifs = apa.filter(a => a.actif !== 0 && a.actif !== false).length;
    lots.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    const d = App.status.db || {};
    const T = (route, ic, tt, st, c, bdg, params) => `<button class="tile" style="--tc:var(${c})" data-go="${route}" ${params ? `data-p='${esc(JSON.stringify(params))}'` : ''}>
        ${bdg ? `<span class="bdg">${esc(bdg)}</span>` : ''}<div><div class="ic">${ic}</div><div class="tt">${tt}</div></div><div class="st">${st}</div></button>`;
    v.innerHTML = `<div class="wrap">
      <h2 class="sec">Comptages</h2>
      <div class="tiles big">
        ${T('traitement', '☢️', 'Traiter les comptages', 'Lecture des fichiers LB5500-1 et LB5500-2 · aperçu · rapports PDF · fichiers SARA · envoi aux installations', '--c1', '')}
        ${T('historique', '📈', 'Historique des mesures', 'Fichiers traités, activités par APA, réédition des rapports, export Excel', '--c2', lots.length + ' fichier(s)')}
      </div>
      ${App.gest ? `<h2 class="sec">Référentiel et réglages</h2>
      <div class="tiles">
        ${T('referentiel', '🧾', 'APA et destinataires', 'Filtres par installation, identifiants SARA, destinataires des rapports', '--c3', actifs + ' APA · ' + dest.length + ' dest.')}
        ${T('etalonnage', '⚖️', 'Étalonnage LB5500', 'Temps de comptage, rendements, bruits de fond, seuils de décision', '--c4', '')}
        ${App.admin ? T('config', '⚙️', 'Configuration', 'Dossiers, format des fichiers, numérotation des semaines, mails, base réseau, droits, administrateur', '--c6', '') : ''}
        ${T('config', '⬆️', 'Mise à jour', App.majDispo ? 'Version ' + App.majDispo + ' disponible' : 'Version installée : ' + App.version, App.majDispo ? '--c1' : '--c6', App.majDispo ? 'Nouvelle version' : '', { tab: 'maj' })}
        ${App.admin ? T('config', '🔄', 'Base de données', d.lastSync ? 'Dernière synchronisation : ' + UI.dateTime(d.lastSync) : d.netPath ? 'Jamais synchronisée' : 'Base locale uniquement', '--c6', d.mode === 'reseau' ? 'Réseau' : 'Local', { tab: 'base' }) : ''}
      </div>` : ''}
      <h2 class="sec">Derniers fichiers traités</h2>
      ${UI.table([
        { l: 'Traité le', f: l => UI.dateTime(l.updated_at) }, { l: 'Fichier', f: l => esc(l.fichier) }, { l: 'Compteur', k: 'lb' }, { l: 'Type', f: l => App.badgeType(l.type) },
        { l: 'Semaine', f: l => l.annee ? `${l.semaine} / ${l.annee}` : '—' }, { l: 'Installations', f: l => (l.installations || []).map(i => `<span class="tag">${esc(i)}</span>`).join('') },
        { l: 'Lignes', n: 1, f: l => l.nb_lignes ?? '' }, { l: 'Non transmises', n: 1, f: l => l.nb_erreurs ? `<span class="badge b-bad">${l.nb_erreurs}</span>` : '0' }, { l: 'Par', f: l => esc(l.operateur || '') }
      ], lots.slice(0, 8), { click: true, empty: 'Aucun fichier traité pour le moment.' })}
    </div>`;
    v.onclick = e => {
      const tr = e.target.closest('tr.click'); if (tr) return App.go('historique', { lot: lots[+tr.dataset.i].id });
      const t = e.target.closest('[data-go]'); if (!t) return;
      App.go(t.dataset.go, t.dataset.p ? JSON.parse(t.dataset.p) : {});
    };
  },
  onData() { if (!App.occupe) App.render(); }
});
