/* Droits de modification : trois rôles, du moins au plus étendu.
   - utilisateur    : toute personne qui ouvre l'application (rôle par défaut) ;
   - gestionnaire   : compte Windows nommé par l'administrateur (Configuration → Droits de modification) ;
   - administrateur : mode administrateur ouvert par mot de passe (bouton 🔑).
   Table partagée par l'interface (écrans visibles) et le processus principal (contrôle de chaque écriture). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Droits = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NIVEAU = { utilisateur: 0, gestionnaire: 1, administrateur: 2 };
  const LIBELLE = { utilisateur: 'Utilisateur', gestionnaire: 'Gestionnaire', administrateur: 'Administrateur' };

  /* écrans (et onglets de Configuration) : rôle minimal pour y accéder */
  const ECRANS = { home: 'utilisateur', aide: 'utilisateur', traitement: 'utilisateur', historique: 'utilisateur',
    referentiel: 'gestionnaire', etalonnage: 'gestionnaire', config: 'gestionnaire' };
  const ONGLETS_CONFIG = { maj: 'gestionnaire' };                 // tous les autres onglets : administrateur

  /* actions : rôle minimal */
  const ACTIONS = {
    'referentiel:modifier': 'gestionnaire',     // APA et destinataires : ajout, modification, import des adresses
    'referentiel:supprimer': 'administrateur',  // toute suppression de données dans la base
    'etalonnage:modifier': 'gestionnaire',
    'maj:installer': 'gestionnaire',
    'adresse-sara:modifier': 'gestionnaire',    // par l'import Excel des adresses
    'reglages:modifier': 'administrateur',      // dossiers, traitement, format, rapport, poste, base
    'droits:modifier': 'administrateur',
    'test:gerer': 'administrateur'
  };

  /* compte Windows normalisé : « DOMAINE\Matricule » ou « matricule@domaine » -> « matricule », minuscules */
  function compte(c) {
    let s = String(c || '').trim();
    if (s.includes('\\')) s = s.slice(s.lastIndexOf('\\') + 1);
    if (s.includes('@')) s = s.slice(0, s.indexOf('@'));
    return s.toLowerCase();
  }
  const valide = c => /^[a-z0-9._$-]{1,64}$/.test(compte(c));

  /* rôle d'un compte : administrateur si le mode est ouvert, gestionnaire s'il est nommé, sinon utilisateur */
  function role(c, gestionnaires, admin) {
    if (admin) return 'administrateur';
    const k = compte(c);
    return k && (gestionnaires || []).some(g => compte(g.compte) === k) ? 'gestionnaire' : 'utilisateur';
  }
  const atteint = (r, min) => (NIVEAU[r] ?? -1) >= (NIVEAU[min] ?? 99);
  const peut = (r, action) => atteint(r, ACTIONS[action] || 'administrateur');
  function ecran(r, nom, onglet) {
    if (!atteint(r, ECRANS[nom] || 'administrateur')) return false;
    if (nom === 'config' && r !== 'administrateur') return !!onglet && atteint(r, ONGLETS_CONFIG[onglet] || 'administrateur');
    return true;
  }

  /* liste des gestionnaires : contrôlée, sans doublon, triée */
  function nettoyer(liste) {
    const vus = new Set(), out = [], erreurs = [];
    for (const g of liste || []) {
      const k = compte(g && g.compte);
      if (!k) continue;
      if (!valide(k)) { erreurs.push(`compte invalide : ${g.compte}`); continue; }
      if (vus.has(k)) continue;
      vus.add(k);
      out.push({ compte: k, nom: String((g && g.nom) || '').trim().slice(0, 80), ajoute_le: (g && g.ajoute_le) || null, par: (g && g.par) || null });
    }
    out.sort((a, b) => a.compte.localeCompare(b.compte, 'fr'));
    return { liste: out, erreurs };
  }

  return { NIVEAU, LIBELLE, ECRANS, ONGLETS_CONFIG, ACTIONS, compte, valide, role, atteint, peut, ecran, nettoyer };
});
