/* Aide intégrée */
'use strict';
App.route('aide', {
  title: 'Aide',
  render(v) {
    v.innerHTML = `<div class="wrap"><div class="card aide">
      <h3>Principe</h3><p>APA Comptage remplace le classeur APA-V3.xlsm. Il lit les fichiers exportés par les compteurs LB5500 n°1 et n°2 (dossiers <b>LB5500-1</b> et <b>LB5500-2</b> du dossier des résultats), calcule les activités α et β de chaque filtre, produit le rapport d'analyse PDF, le fichier XML pour SARA (mesures définitives), envoie le rapport aux destinataires de l'installation et range le fichier du compteur dans l'archive de la semaine.</p>
      <h3>Traiter les comptages</h3><ol>
        <li><b>Analyser les dossiers</b> : chaque fichier est lu et affiché, rien n'est encore déplacé ni envoyé.</li>
        <li>Vérifier le type (définitif 600 s, dépistage 60 s, autre), la semaine et les dates de pose et de retrait (retrait : jeudi de la semaine précédant le comptage ; pose : 7 ou 14 jours avant). « Modifier les dates » permet de les corriger.</li>
        <li>Les lignes en rouge ne sont pas transmises à SARA : filtre absent du référentiel ou comptage illisible. Corriger le référentiel puis relancer l'analyse si besoin.</li>
        <li><b>Valider et traiter</b> : rapports, XML, fichier d'erreurs de la semaine, envoi, archivage. Un fichier en erreur reste dans le dossier du compteur.</li></ol>
      <h3>Calcul</h3><p>Activité (Bq/filtre) = (coups / temps de comptage − bruit de fond / temps du bruit de fond) / rendement, arrondie à 4 décimales. Sous le seuil de décision, la valeur du SD est retenue (rapport : « &lt; SD »).</p>
      <h3>Différences avec le classeur APA-V3</h3><ul>
        <li>Aperçu avant traitement, dates modifiables ; rien n'est écrasé (rapports et XML d'une même semaine numérotés -2, -3…).</li>
        <li>Semaine et année prises sur la date de retrait (plus de « semaine 0 » en janvier ni d'année choisie à la main).</li>
        <li>Un rapport, un XML et un envoi par installation présente dans le fichier.</li>
        <li>Adresses des destinataires contrôlées (les espaces en trop sont retirés), mot de passe administrateur chiffré.</li>
        <li>Historique de toutes les mesures, réédition des rapports, export Excel, traçabilité des modifications.</li></ul>
      <h3>Administrateur</h3><p>Le référentiel, l'étalonnage et les réglages se modifient en mode administrateur (bouton 🔑). Les données sont partagées entre postes par la base réseau (Configuration → Base de données).</p>
    </div></div>`;
  }
});
