/* Envoi des rapports par Outlook (Windows), comme la macro envoiMail du classeur.
   Le message est préparé dans un fichier JSON lu par un petit script PowerShell (aucune donnée dans la ligne de commande).
   Modes : « outlook » (envoi direct), « brouillon » (message ouvert dans Outlook pour vérification), « aucun ». */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* lien vers le fichier : \\serveur\partage\f.pdf -> file://serveur/partage/f.pdf ; C:\d\f.pdf -> file:///C:/d/f.pdf */
function fileUrl(p) {
  const s = String(p).replace(/\\/g, '/');
  const enc = x => x.split('/').map(encodeURIComponent).join('/');
  if (s.startsWith('//')) return 'file://' + enc(s.slice(2));
  return 'file:///' + enc(s.replace(/^\/+/, '')).replace(/^([A-Za-z])%3A/, '$1:');
}

/* message : mêmes textes que le classeur (lien vers le rapport sur le partage) */
function message({ destinataires, pdf, nomFichier, signature, joindre }) {
  return {
    to: destinataires.join('; '),
    subject: 'Mise à disposition du rapport des APA : ' + nomFichier,
    html: `<p>Bonjour,</p><p>Le rapport de comptage des APA est disponible.</p><p><a href="${esc(fileUrl(pdf))}">Accéder au rapport</a><br><span style="color:#666;font-size:90%">${esc(pdf)}</span></p><p>Cordialement,</p><p>${esc(signature || '')}</p>`,
    pieces: joindre ? [pdf] : []
  };
}

const SCRIPT = `param([string]$f)
$ErrorActionPreference = 'Stop'
try {
  $d = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
  try { $o = New-Object -ComObject Outlook.Application } catch { Write-Output ('ERREUR Outlook indisponible : ' + $_.Exception.Message); exit 2 }
  $m = $o.CreateItem(0)
  $m.To = $d.to
  $m.Subject = $d.subject
  $m.HTMLBody = $d.html
  foreach ($p in $d.pieces) { [void]$m.Attachments.Add([string]$p) }
  if ($d.mode -eq 'brouillon') { $m.Display() } else { $m.Send() }
  Write-Output 'OK'
} catch { Write-Output ('ERREUR ' + $_.Exception.Message); exit 1 }
`;

function envoyer(msg, mode, dir = os.tmpdir()) {
  return new Promise((resolve) => {
    if (mode === 'aucun') return resolve({ ok: true, msg: 'envoi désactivé' });
    if (process.platform !== 'win32') return resolve({ ok: false, msg: 'envoi par Outlook disponible uniquement sous Windows' });
    if (!msg.to) return resolve({ ok: false, msg: 'aucun destinataire' });
    const id = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const fj = path.join(dir, `apa_mail_${id}.json`), fs1 = path.join(dir, `apa_mail_${id}.ps1`);
    fs.writeFileSync(fj, JSON.stringify(Object.assign({ mode }, msg)), 'utf8');
    fs.writeFileSync(fs1, '\ufeff' + SCRIPT, 'utf8');
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    execFile(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fs1, fj], { windowsHide: true, timeout: 90000 }, (err, stdout) => {
      for (const f of [fj, fs1]) fs.unlink(f, () => {});
      const out = String(stdout || '').trim();
      if (/^OK/m.test(out)) resolve({ ok: true, msg: mode === 'brouillon' ? 'message ouvert dans Outlook' : 'envoyé' });
      else resolve({ ok: false, msg: (out.replace(/^ERREUR\s*/m, '') || (err && err.message) || 'échec').slice(0, 300) });
    });
  });
}
module.exports = { message, envoyer, fileUrl, esc, SCRIPT };
