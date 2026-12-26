# APA Comptage

Traitement des comptages des aérosols prélevés sur filtre (APA) mesurés sur les compteurs LB5500 n°1 et n°2.
Remplace le classeur **APA-V3.xlsm** ; même architecture que **SPRE Terrain** (application portable, données à côté du programme,
base locale synchronisée avec une base réseau, mise à jour signée par `app.asar`).

## Installation
1. Décompresser `APA_Comptage-x.y.z-windows-x64.zip` dans un dossier (ex. `C:\Outils\APA_Comptage`), de préférence exclu de l'antivirus **avant** d'y copier le fichier.
2. Lancer `APA_Comptage.exe`. Les données sont créées dans `APA_Comptage_donnees` à côté du programme (conservé lors d'une mise à jour).
3. Bouton 🔑 : définir le mot de passe administrateur (commun à tous les postes).
4. Configuration → **Base de données** : fichier partagé, ex. `\\alba\spr\PARTAGES\R1 - Radioprotection des installations\SARA\APA\apa_comptage.sqlite`.
5. Configuration → **Dossiers** : vérifier les chemins (repris du classeur) puis « Tester l'accès ».
6. Configuration → **Traitement et mails** : numérotation des semaines, durée de pose, mode d'envoi (Outlook, brouillon, aucun).

Le référentiel des APA (156 filtres), l'étalonnage des deux LB5500, les seuils de décision et les chemins de la feuille *Config*
du classeur APA-V3 sont repris au premier lancement. **Aucune adresse électronique n'est dans le programme** : les destinataires
et l'adresse SARA se chargent avec un fichier Excel (APA et destinataires → **Import des adresses**).

### Fichier Excel des adresses
- Feuille des destinataires, une ligne d'en-têtes : `Installation` · `Prénom` · `Nom` · `Adresse` · `Actif` (facultatif : « non » pour désactiver).
  L'installation doit être écrite comme dans le référentiel des APA (ex. `INB 35`). Sans adresse, celle-ci est proposée sous la forme prénom.nom@domaine.
- Feuille facultative `Paramètres` : une ligne `Adresse SARA` | adresse déclarée dans les fichiers XML pour SARA.
- Bouton « Télécharger le modèle » : fichier prêt à remplir, avec les installations du référentiel et les adresses déjà enregistrées.
- Aperçu avant import (nouveaux, modifiés, erreurs) ; option pour supprimer les destinataires absents du fichier.

## Utilisation
Accueil → **Traiter les comptages** → *Analyser les dossiers* : aperçu de chaque fichier (type, dates, activités, lignes non reconnues),
corrections éventuelles des dates, puis **Valider et traiter** : rapports PDF, XML SARA, fichier d'erreurs, envoi, archivage.

## Corrections par rapport au classeur APA-V3
| Classeur APA-V3 | APA Comptage |
|---|---|
| Fichier effacé au fil du traitement, sans aperçu | Aperçu ; fichier archivé en dernier, laissé en place en cas d'erreur |
| Semaine 0 en début janvier, retrait reculé d'une semaine de trop, année choisie à la main | Semaine et année du jeudi de retrait |
| Rapport, XML et mail nommés d'après la dernière installation lue | Un rapport, un XML et un envoi par installation |
| Rapport / XML d'une même semaine écrasés | Nouveaux fichiers numérotés -2, -3… |
| Mot de passe administrateur en clair dans la macro | Mot de passe chiffré (PBKDF2), commun aux postes |
| Adresses construites avec les espaces en trop du prénom ou du nom | Adresses normalisées et contrôlées |
| Comptage illisible compté 0 (`Val`) | Ligne signalée, non transmise |
| Type reconnu sur le texte exact « 600.00 » / « 60.00 » | Type reconnu sur les temps configurés |
| Aucune trace des résultats | Historique des mesures, réédition, export Excel, traçabilité |

## Développement
```
npm ci
npm test          # calculs, traitement des fichiers, base, mises à jour
npm run test:ui   # interface de bout en bout (Xvfb)
npm run aide      # recompile l'aide src/aide/APA_Comptage_aide.chm (chmcmd ou hhc.exe)
npm start
npm run build:win
```
Dépôt : https://github.com/DevAppDec91/apa-389 (anciennement dossier `apa-comptage/` du dépôt `decmike91/suivi-tache`).
Release : tag `apa389-vX.Y.Z` (workflow `.github/workflows/apa-comptage.yml`). Secrets à déclarer dans ce dépôt : `SPRE_SIGN_KEY` (clé privée de signature des mises à jour, la même que pour les versions 1.0.x), SignPath facultatif.

## Droits de modification
| Rôle | Qui | Accès |
|---|---|---|
| Utilisateur | toute personne qui ouvre l'application (par défaut) | Traiter les comptages, Historique des mesures |
| Gestionnaire | comptes Windows nommés par l'administrateur | + APA et destinataires (dont import des adresses), Étalonnage LB5500, Mise à jour — ajouts et modifications, pas de suppression |
| Administrateur | mode administrateur (mot de passe, bouton 🔑) | tout : Configuration, droits, suppressions de données, mode test |

Les gestionnaires se nomment dans Configuration → **Droits de modification** (administrateur). Les droits sont enregistrés dans la base (partagés entre postes) et recopiés en local (`APA_Comptage_donnees\droits.json`). Le programme contrôle chaque modification selon le rôle, pas seulement l'affichage.
La liste des gestionnaires est **signée** avec une clé protégée par le mot de passe administrateur : modifiée hors de l'application (base ou `droits.json`), elle n'est plus reconnue. `droits.json` et les bases sont en lecture seule (attribut Windows levé par l'application le temps de ses écritures).

## Envoi des rapports par une boîte commune (Exchange)
Configuration → **Traitement et mails** → « Envoi des rapports » = **Boîte commune (Exchange)** : les rapports partent de la boîte commune du serveur Exchange de l'entreprise, quel que soit le compte Windows ouvert, sans Outlook. La copie reste dans les Éléments envoyés de la boîte commune.
- Carte **Envoi par la boîte commune (Exchange)** (administrateur) : adresse EWS (`https://<serveur>/EWS/Exchange.asmx`), adresse de la boîte commune, identifiant (`DOMAINE\compte`) et mot de passe du compte commun, adresse de test. Réglages communs à tous les postes (base de production). Bouton **Envoyer un essai…**.
- Authentification NTLM / Kerberos / Basic par le réseau de Chromium, avec le compte commun uniquement (jamais les identifiants Windows de la personne connectée) ; une seule tentative par envoi pour ne pas verrouiller le compte. Certificats du magasin Windows.
- Mot de passe chiffré (AES-256-GCM) dans la base, jamais renvoyé à l'interface, masqué dans l'historique. Ce chiffrement empêche la lecture directe, pas une personne qui disposerait de la base et du programme : partage protégé par les droits Windows.
- EWS reste disponible sur les serveurs Exchange de l'entreprise ; il est en cours d'arrêt sur Exchange Online (Microsoft 365). En cas de migration vers Microsoft 365, il faudra passer par Microsoft Graph.

## Mode test
Configuration → **Mode test** (mode administrateur) : mêmes fonctions que l'application, sans toucher aux données réelles.
- **Base distincte**, locale au poste (`APA_Comptage_donnees\apa_comptage_test.sqlite`), jamais synchronisée avec la base réseau. À sa création, elle reçoit une copie du référentiel et des réglages de production (APA, destinataires, étalonnage, seuils, mot de passe administrateur).
- **Dossiers distincts**, à configurer dans Configuration → Dossiers une fois le mode test activé. Le traitement est refusé si un dossier de test est celui de la production (ou si le dossier SARA de test est dans celui de la production).
- Aucun mail aux vrais destinataires : avec Outlook le message s'ouvre sans être envoyé ; avec la boîte commune Exchange il part vers l'adresse de test (la boîte commune par défaut). Objet préfixé `[TEST]`. Rapports PDF marqués « MODE TEST — document sans valeur ». Bandeau orange permanent dans l'application.
- **Purge** : « Effacer les fichiers traités et les mesures » (référentiel, réglages et dossiers de test conservés) ou « Réinitialiser la base de test » (nouvelle copie de la production, dossiers de test conservés). La purge ne touche ni la base de production ni les fichiers écrits dans les dossiers de test.
- « Revenir au mode normal » rebascule sur la base et les dossiers de production. Le mode reste actif au redémarrage tant qu'il n'est pas quitté.

## Versions
### 1.0.7
- La boîte commune passe par le **serveur Exchange de l'entreprise (EWS)** au lieu de SMTP : authentification NTLM/Kerberos/Basic avec le compte commun, copie dans les Éléments envoyés de la boîte commune, messages d'erreur explicites (mot de passe refusé, droit d'envoi refusé, adresse EWS introuvable, serveur injoignable, certificat).
- Mode SMTP retiré (un réglage « SMTP » enregistré en 1.0.6 devient « Boîte commune (Exchange) », à configurer).
- **Après la mise à jour** : l'administrateur règle la carte Exchange, envoie un essai, puis vérifie que « Envoi des rapports » vaut « Boîte commune (Exchange) ».

### 1.0.6
- Envoi des rapports depuis une **boîte commune** par serveur SMTP (sans Outlook, indépendant de la session Windows) : réglages, mot de passe chiffré, message d'essai, messages d'erreur explicites (mot de passe refusé, serveur injoignable, certificat).
- Mode test avec la boîte commune : rapports envoyés uniquement à l'adresse de test.
- **Après la mise à jour** : l'administrateur règle la carte SMTP, envoie un essai, puis choisit « Boîte commune » dans « Envoi des rapports ». Tant que ce n'est pas fait, l'envoi par Outlook continue comme avant.

### 1.0.5
- Liste des gestionnaires signée (Ed25519, clé chiffrée par le mot de passe administrateur) : une liste modifiée hors de l'application n'est plus reconnue ; clé de signature retenue par chaque poste.
- `droits.json` en lecture seule ; mot de passe et clé toujours lus dans la base de production (aussi en mode test).
- Réinitialisation de la base de test : attribut lecture seule levé avant l'effacement (échec possible sous Windows en 1.0.3–1.0.4).
- **Après la mise à jour** : l'administrateur ouvre le mode administrateur puis réenregistre la liste (Configuration → Droits de modification) ; d'ici là, personne n'est gestionnaire.

### 1.0.4
- Droits de modification : rôles Utilisateur (par défaut), Gestionnaire (comptes Windows nommés par l'administrateur) et Administrateur ; écrans et modifications selon le rôle ; seul l'administrateur modifie les droits et supprime des données.
- Onglet Configuration → Droits de modification ; droits enregistrés dans la base et recopiés en local.

### 1.0.3
- Mode test (Configuration → Mode test) : base et dossiers distincts, garde-fou contre les dossiers de production, mails jamais envoyés directement, rapports marqués, purge de la base de test.
- Aide Windows (.chm) : touche F1 ou bouton « ? », ouverte à la page de l'écran en cours (sommaire, index, recherche) ; les mêmes pages s'affichent dans l'application si le fichier ne peut pas être ouvert.

### 1.0.2
- Aucune adresse électronique ni aucun nom de destinataire dans le programme (dépôt public).
- Nouvel onglet **APA et destinataires → Import des adresses** : chargement des destinataires et de l'adresse SARA depuis un fichier Excel, avec aperçu (nouveaux, modifiés, erreurs, absents), modèle à télécharger et suppression facultative des destinataires absents du fichier.
- Mesures définitives bloquées tant que l'adresse SARA n'est pas configurée.
- Mises à jour recherchées dans le dépôt DevAppDec91/apa-389. **Postes en 1.0.1 : installer cette version une fois avec « Installer depuis un fichier zip… »** (ils cherchent dans l'ancien dépôt).
- Postes déjà installés : les destinataires et l'adresse SARA enregistrés dans la base sont conservés.

### 1.0.1 (audit du code)
- Validation « tout ou rien » : en cas d'échec (rapport, réseau…), aucun XML ni rapport n'est laissé et le fichier du compteur est remis en place. Un nouvel essai ne crée plus de doublon dans SARA.
- Fichiers SARA écrits sous un nom provisoire puis renommés : SARA ne lit jamais un fichier à moitié écrit.
- Type de mesure déterminé par la majorité des lignes (une ligne à 60 s en tête ne fait plus passer un fichier définitif en dépistage).
- Lignes non transmises à SARA : temps de mesure différent du temps configuré, identifiant SARA manquant dans le référentiel.
- Signalés : même filtre présent deux fois dans un fichier, comptages sans nom de filtre, fichier en cours d'écriture par le compteur (non coché).
- Verrou entre postes maintenu pendant un long traitement ; verrou abandonné repris sans conflit.
- Historique enregistré avant les envois de mails ; un échec d'enregistrement est signalé sans masquer le traitement réussi.
- Réglages : un second clic sur un choix ne le vide plus (« Pas d'envoi » cliqué deux fois redevenait « Envoi par Outlook »).
- Aperçu : les dates corrigées à la main ne sont plus perdues quand le mode administrateur se ferme.
- Écran Étalonnage : n'entraîne plus d'erreur sur les écrans ouverts ensuite.
- Destinataires retrouvés malgré une différence d'espaces ou de majuscules dans le nom de l'installation.
- Rapport PDF généré depuis un fichier temporaire (un logo volumineux faisait échouer le traitement) et sans accès réseau.
