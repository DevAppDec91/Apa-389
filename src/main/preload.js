'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('api', {
  list: inv('db:list'), get: inv('db:get'), save: inv('db:save'), saveMany: inv('db:saveMany'), remove: inv('db:remove'), historique: inv('db:historique'),
  params: inv('param:all'), setParam: inv('param:set'), smtp: inv('smtp:get'), setSmtp: inv('smtp:set'), testerSmtp: inv('smtp:tester'), setEmailSara: inv('param:emailSara'), droitsListe: inv('droits:liste'), droitsDefinir: inv('droits:definir'), droitsAccepterCle: inv('droits:accepterCle'),
  droits: inv('droits:get'), adminConnexion: inv('admin:connexion'), adminDeconnexion: inv('admin:deconnexion'), adminDefinir: inv('admin:definir'),
  syncNow: inv('sync:now'), netTest: inv('net:test'), status: inv('status:get'), setConfig: inv('config:set'),
  testerDossiers: inv('dossiers:tester'), openDir: inv('dialog:openDir'), openPath: inv('shell:open'), aide: inv('aide:ouvrir'),
  readExcel: inv('excel:read'), writeExcel: inv('excel:write'),
  analyser: inv('trt:analyser'), dates: inv('trt:dates'), valider: inv('trt:valider'),
  testEtat: inv('test:etat'), testActiver: inv('test:activer'), testDesactiver: inv('test:desactiver'), testPurger: inv('test:purger'),
  reediter: inv('lots:rapport'), renvoyer: inv('lots:mail'),
  exportDb: inv('db:exportCopy'), setLogo: inv('logo:set'), openDataDir: inv('app:openDataDir'), quit: inv('app:quit'), pret: inv('app:pret'),
  majEtat: inv('maj:etat'), majCheck: inv('maj:check'), majTelecharger: inv('maj:telecharger'), majFichier: inv('maj:fichier'), majInstaller: inv('maj:installer'), majRetour: inv('maj:retour'),
  on: (ch, fn) => { const ok = ['status', 'data-changed', 'log', 'maj-progress', 'maj-dispo', 'droits', 'trt-progress']; if (!ok.includes(ch)) return; ipcRenderer.on(ch, (e, p) => fn(p)); }
});
