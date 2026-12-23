# APA 389 — APA Comptage

Application Windows (Electron) de traitement des comptages des aérosols prélevés sur filtre (APA) mesurés sur les compteurs LB5500 n°1 et n°2.
Elle remplace le classeur **APA-V3.xlsm** : activités α/β, rapports PDF par installation, fichiers XML pour SARA, envoi des rapports aux installations, archivage et historique des mesures.

- Installation, utilisation, corrections par rapport au classeur et journal des versions : [LISEZMOI.md](LISEZMOI.md)
- Releases : tag `apa389-vX.Y.Z` (workflow [`apa-comptage.yml`](.github/workflows/apa-comptage.yml))

```
npm ci
npm test          # calculs, traitement des fichiers, base, mises à jour
npm run test:ui   # interface de bout en bout (Linux, Xvfb)
npm start
```
