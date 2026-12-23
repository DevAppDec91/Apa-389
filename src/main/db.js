/* Base SQLite (reprise de SPRE Terrain) (sql.js / WebAssembly : aucune compilation native, fonctionne en appli portable).
   - Une base locale (toujours utilisée pour lire/écrire : l'appli reste utilisable hors réseau)
   - Une base réseau (fichier .sqlite sur un partage) synchronisée avec la base locale :
     fusion ligne par ligne, la modification la plus récente gagne (champ updated_at),
     suppressions logiques (deleted = 1) pour qu'elles se propagent.
   - Verrou fichier (.lock) pendant l'écriture réseau pour que deux postes n'écrasent pas la base en même temps. */
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

/* Schéma : colonnes métier de chaque table (les colonnes id, updated_at, deleted, origin sont communes).
   json : colonnes contenant des objets / tableaux (sérialisés en texte). */
const SCHEMA = {
  /* référentiel : un APA (filtre) = installation + nom du filtre dans le fichier du LB5500 + identifiant du point de contrôle SARA */
  apa:           { cols: ['installation', 'nom', 'sara_id', 'actif', 'commentaire'], json: [] },
  /* destinataires des rapports, par installation */
  destinataires: { cols: ['installation', 'prenom', 'nom', 'email', 'actif'], json: [] },
  /* un fichier de comptage traité (lot) et ses mesures */
  lots:          { cols: ['fichier', 'sha', 'lb', 'type', 'date_comptage', 'annee', 'semaine', 'date_pose', 'date_retrait', 'installations',
                          'nb_lignes', 'nb_erreurs', 'sorties', 'etalonnage', 'operateur', 'poste', 'alertes'], json: ['installations', 'sorties', 'etalonnage', 'alertes'] },
  mesures:       { cols: ['lot_id', 'type', 'annee', 'semaine', 'date_pose', 'date_retrait', 'installation', 'apa_id', 'nom', 'sara_id', 'num',
                          'temps', 'coups_a', 'coups_b', 'brut_a', 'brut_b', 'act_a', 'act_b', 'sd_a', 'sd_b', 'correspondance'], json: [] },
  params:        { cols: ['valeur'], json: ['valeur'] },
  /* Historique des modifications (traçabilité) : jamais modifié ensuite */
  historique:    { cols: ['table_nom', 'ligne_id', 'action', 'auteur', 'poste', 'motif', 'avant', 'apres'], json: ['avant', 'apres'] }
};
const SANS_HISTORIQUE = new Set(['historique', 'mesures']);   // mesures : écrites une fois par le traitement (le lot est tracé)
const META = ['id', 'updated_at', 'deleted', 'origin'];

let SQL = null;
async function initSql() {
  if (SQL) return SQL;
  const initSqlJs = require('sql.js/dist/sql-wasm.js');
  const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  SQL = await initSqlJs({ wasmBinary });
  return SQL;
}

function ensureSchema(db) {
  for (const [t, def] of Object.entries(SCHEMA)) {
    db.run(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, origin TEXT, ${def.cols.map(c => `"${c}"`).join(', ')})`);
    // colonnes ajoutées dans une version ultérieure
    const have = new Set(select(db, `PRAGMA table_info(${t})`).map(r => r.name));
    for (const c of def.cols) if (!have.has(c)) db.run(`ALTER TABLE ${t} ADD COLUMN "${c}"`);
  }
  db.run('CREATE TABLE IF NOT EXISTS meta_local (k TEXT PRIMARY KEY, v TEXT)');
}

function select(db, sql, params) {
  const st = db.prepare(sql);
  try {
    if (params) st.bind(params);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    return rows;
  } finally { st.free(); }
}

function uuid() { return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'); }

/* Horloge logique hybride : jamais en arrière par rapport au plus récent horodatage vu (local ou reçu d'une autre poste),
   pour qu'un poste en retard ne perde pas systématiquement les conflits. Les horodatages reçus de plus d'un jour
   dans le futur (poste mal réglé) ne sont pas suivis : ils sont signalés. */
let lastStamp = '';
const FUTUR_MAX = 24 * 3600 * 1000;
function stamp() {
  let s = new Date().toISOString();
  if (s <= lastStamp) s = new Date(Date.parse(lastStamp) + 1).toISOString();
  lastStamp = s;
  return s;
}
function observe(ts) {
  if (!ts || ts <= lastStamp) return true;
  if (Date.parse(ts) - Date.now() > FUTUR_MAX) return false;   // horodatage aberrant
  lastStamp = ts; return true;
}

function decode(table, row) {
  const def = SCHEMA[table];
  for (const c of def.json) {
    if (typeof row[c] === 'string' && row[c] !== '') { try { row[c] = JSON.parse(row[c]); } catch (e) { /* garde le texte */ } }
    else if (row[c] === '' || row[c] === undefined) row[c] = null;
  }
  return row;
}
function encodeVal(table, col, v) {
  if (v === undefined) return null;
  if (SCHEMA[table].json.includes(col)) return v === null ? null : JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

function upsertRaw(db, table, row) {
  const cols = META.concat(SCHEMA[table].cols);
  const sql = `INSERT OR REPLACE INTO ${table} (${cols.map(c => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
  db.run(sql, cols.map(c => row[c] === undefined ? null : row[c]));
}

/* Fusion bidirectionnelle a <-> b (la modification la plus récente gagne, ligne par ligne).
   opts.depuis : date de la dernière synchronisation de a. Si une ligne modifiée dans a depuis cette date est
   remplacée par une version plus récente de b, c'est un conflit : opts.onConflit(table, perdante, gagnante)
   permet de conserver la version écartée dans l'historique. Renvoie aussi les horodatages aberrants. */
function merge(a, b, opts = {}) {
  let toA = 0, toB = 0; const futurs = [];
  for (const t of Object.keys(SCHEMA)) {
    const ra = new Map(select(a, `SELECT * FROM ${t}`).map(r => [r.id, r]));
    const rb = new Map(select(b, `SELECT * FROM ${t}`).map(r => [r.id, r]));
    for (const [id, x] of ra) {
      const y = rb.get(id);
      if (!y || x.updated_at > y.updated_at) { upsertRaw(b, t, x); toB++; }
    }
    for (const [id, y] of rb) {
      const x = ra.get(id);
      if (!observe(y.updated_at)) futurs.push({ table: t, id, origin: y.origin, updated_at: y.updated_at });
      if (!x || y.updated_at > x.updated_at) {
        if (x && opts.depuis && x.updated_at > opts.depuis && x.origin !== y.origin && opts.onConflit && !SANS_HISTORIQUE.has(t)) opts.onConflit(t, x, y);
        upsertRaw(a, t, y); toA++;
      }
    }
  }
  return { toA, toB, futurs };
}

/* écart entre deux versions d'une ligne (colonnes métier) ; les images (signatures) sont résumées */
function resume(v) { return typeof v === 'string' && v.startsWith('data:image') ? '[image ' + Math.round(v.length / 1024) + ' Ko]' : v; }
function allege(o) { if (o === null || typeof o !== 'object') return resume(o); if (Array.isArray(o)) return o.map(allege); const r = {}; for (const [k, v] of Object.entries(o)) r[k] = allege(v); return r; }
function diff(table, avant, apres) {
  const a = {}, p = {};
  for (const c of SCHEMA[table].cols) {
    const x = avant ? avant[c] : undefined, y = apres ? apres[c] : undefined;
    if (JSON.stringify(x ?? null) !== JSON.stringify(y ?? null)) { a[c] = allege(x ?? null); p[c] = allege(y ?? null); }
  }
  return { avant: a, apres: p, vide: !Object.keys(p).length };
}

/* ---------------- Gestionnaire de base ---------------- */
class Store {
  constructor(opts) {
    this.localPath = opts.localPath;
    this.deviceId = opts.deviceId;
    this.netPath = opts.netPath || '';
    this.onStatus = opts.onStatus || (() => {});
    this.onData = opts.onData || (() => {});
    this.log = opts.log || (() => {});
    this.db = null;
    this.status = { mode: 'local', reachable: false, netPath: this.netPath, lastSync: null, pending: false, syncing: false, error: null, lastCheck: null, horloge: null, conflits: 0 };
    this.auteur = opts.auteur || (() => '');   // nom de l'opérateur connecté (traçabilité)
    this._netStat = null;
    this._saveTimer = null; this._syncTimer = null; this._syncing = null;
  }

  async open(seed) {
    await initSql();
    fs.mkdirSync(path.dirname(this.localPath), { recursive: true });
    if (fs.existsSync(this.localPath)) {
      try { this.db = new SQL.Database(fs.readFileSync(this.localPath)); }
      catch (e) {
        const bad = this.localPath + '.corrompu-' + Date.now();
        fs.renameSync(this.localPath, bad);
        this.log('Base locale illisible, mise de côté : ' + bad);
        this.db = new SQL.Database();
      }
    } else this.db = new SQL.Database();
    ensureSchema(this.db);
    const pend = select(this.db, "SELECT v FROM meta_local WHERE k='pending'")[0];
    this.status.pending = pend ? pend.v === '1' : false;
    const ls = select(this.db, "SELECT v FROM meta_local WHERE k='lastSync'")[0];
    this.status.lastSync = ls ? ls.v : null;
    // horloge : reprend le plus récent horodatage déjà enregistré
    for (const t of Object.keys(SCHEMA)) { const m = select(this.db, `SELECT MAX(updated_at) AS m FROM ${t}`)[0]; if (m && m.m) observe(m.m); }
    if (seed) seed(this);
    this._writeLocal();
  }

  setMeta(k, v) { this.db.run('INSERT OR REPLACE INTO meta_local (k,v) VALUES (?,?)', [k, String(v)]); }

  /* ---- accès données ---- */
  list(table, opts = {}) {
    if (!SCHEMA[table]) throw new Error('Table inconnue : ' + table);
    let sql = `SELECT * FROM ${table}`;
    const where = [], params = [];
    if (!opts.includeDeleted) where.push('deleted = 0');
    if (opts.where) for (const [k, v] of Object.entries(opts.where)) {
      if (!SCHEMA[table].cols.includes(k) && k !== 'id') throw new Error('Colonne inconnue : ' + k);
      where.push(`"${k}" = ?`); params.push(v);
    }
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    return select(this.db, sql, params).map(r => decode(table, r));
  }
  get(table, id) {
    if (!SCHEMA[table]) throw new Error('Table inconnue : ' + table);
    const r = select(this.db, `SELECT * FROM ${table} WHERE id = ?`, [id])[0];
    return r ? decode(table, r) : null;
  }
  save(table, obj, ctx = {}) {
    const def = SCHEMA[table];
    if (!def) throw new Error('Table inconnue : ' + table);
    if (table === 'historique') throw new Error("l'historique ne se modifie pas");
    const cur = obj.id ? this.get(table, obj.id) : null;
    const row = { id: obj.id || uuid(), updated_at: stamp(), deleted: 0, origin: this.deviceId };
    for (const c of def.cols) {
      const v = Object.prototype.hasOwnProperty.call(obj, c) ? obj[c] : (cur ? cur[c] : null);
      row[c] = encodeVal(table, c, v);
    }
    upsertRaw(this.db, table, row);
    const res = this.get(table, row.id);
    if (!SANS_HISTORIQUE.has(table)) {
      const d = diff(table, cur && !cur.deleted ? cur : null, res);
      if (!d.vide) this._histo(table, row.id, cur && !cur.deleted ? 'modification' : 'création', d.avant, d.apres, ctx.motif);
    }
    this._changed();
    return res;
  }
  _histo(table, id, action, avant, apres, motif) {
    const h = { id: uuid(), updated_at: stamp(), deleted: 0, origin: this.deviceId, table_nom: table, ligne_id: id, action,
      auteur: this.auteur() || null, poste: this.deviceId, motif: motif || null, avant: JSON.stringify(avant ?? null), apres: JSON.stringify(apres ?? null) };
    upsertRaw(this.db, 'historique', h);
  }
  historique(opts = {}) {
    const where = [], params = [];
    if (opts.table) { where.push('table_nom = ?'); params.push(opts.table); }
    if (opts.ligne) { where.push('ligne_id = ?'); params.push(opts.ligne); }
    if (opts.action) { where.push('action = ?'); params.push(opts.action); }
    const sql = `SELECT * FROM historique${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT ${Math.min(2000, +opts.limite || 500)}`;
    return select(this.db, sql, params).map(r => decode('historique', r));
  }
  saveMany(table, list, ctx) { return list.map(o => this.save(table, o, ctx)); }
  remove(table, id, ctx = {}) {
    const cur = this.get(table, id);
    if (!cur || cur.deleted) return false;
    if (table === 'historique') throw new Error("l'historique ne se modifie pas");
    this.db.run(`UPDATE ${table} SET deleted = 1, updated_at = ?, origin = ? WHERE id = ?`, [stamp(), this.deviceId, id]);
    if (!SANS_HISTORIQUE.has(table)) { const d = diff(table, cur, null); this._histo(table, id, 'suppression', d.avant, null, ctx.motif); }
    this._changed();
    return true;
  }
  getParam(key, def) {
    const r = this.get('params', key);
    return r && !r.deleted ? r.valeur : def;
  }
  setParam(key, valeur) { return this.save('params', { id: key, valeur }); }

  _changed() {
    this.status.pending = true;
    this.setMeta('pending', '1');
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._writeLocal(), 250);
    if (this.status.reachable) { clearTimeout(this._syncTimer); this._syncTimer = setTimeout(() => this.sync('modification'), 1500); }
    this._emit();
  }
  _writeLocal() {
    const tmp = this.localPath + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(this.db.export()));
    ouvrirEcriture(this.localPath);
    fs.renameSync(tmp, this.localPath);
    lectureSeule(this.localPath);
  }
  flush() { clearTimeout(this._saveTimer); if (this.db) this._writeLocal(); }
  _emit() { this.status.netPath = this.netPath; this.onStatus(Object.assign({}, this.status)); }

  setNetPath(p) { this.netPath = (p || '').trim(); this.status.reachable = false; this.status.mode = 'local'; this._emit(); return this.check(); }

  /* ---- surveillance de l'accès réseau ---- */
  async check() {
    const was = this.status.reachable;
    let ok = false;
    if (this.netPath) {
      const dir = path.dirname(this.netPath);
      ok = await withTimeout(fsp.stat(dir).then(s => s.isDirectory()), 5000).catch(() => false);
    }
    this.status.reachable = !!ok;
    this.status.mode = ok ? 'reseau' : 'local';
    this.status.lastCheck = new Date().toISOString();
    if (!ok && this.netPath) this.status.error = 'Emplacement réseau inaccessible : travail sur la base locale.';
    if (ok && !was) { this.log('Réseau retrouvé : synchronisation.'); await this.sync('reconnexion'); }
    else this._emit();
    return this.status;
  }

  /* ---- synchronisation ---- */
  sync(reason) {
    if (this._syncing) return this._syncing;
    this._syncing = this._doSync(reason).finally(() => { this._syncing = null; });
    return this._syncing;
  }
  async _doSync(reason) {
    if (!this.netPath) { this.status.error = null; this._emit(); return { ok: false, msg: 'Aucun emplacement réseau configuré.' }; }
    this.status.syncing = true; this._emit();
    const lock = this.netPath + '.lock';
    let locked = false;
    try {
      const dir = path.dirname(this.netPath);
      const okDir = await withTimeout(fsp.stat(dir).then(s => s.isDirectory()), 5000).catch(() => false);
      if (!okDir) throw new Error('Emplacement réseau inaccessible.');
      // synchronisation périodique sans modification locale : on ne relit la base réseau que si elle a changé
      if (reason === 'périodique' && !this.status.pending && this._netStat) {
        const st = await withTimeout(fsp.stat(this.netPath), 5000).catch(() => null);
        if (st && st.mtimeMs === this._netStat.mtimeMs && st.size === this._netStat.size) {
          this.status.reachable = true; this.status.mode = 'reseau'; this.status.error = null; this.status.lastCheck = new Date().toISOString();
          return { ok: true, recues: 0, envoyees: 0, inchangee: true };
        }
      }
      locked = await acquireLock(lock, this.deviceId);
      if (!locked) throw new Error('Base réseau verrouillée par un autre poste, nouvel essai plus tard.');
      // écart d'horloge avec le serveur de fichiers (date du fichier verrou qui vient d'être créé)
      const stl = await fsp.stat(lock).catch(() => null);
      if (stl) {
        const ecart = Date.now() - stl.mtimeMs;
        this.status.horloge = Math.abs(ecart) > 5 * 60000 ? `L'horloge de ce poste est décalée de ${Math.round(ecart / 60000)} min par rapport au serveur : régler la date et l'heure de Windows.` : null;
        if (this.status.horloge) this.log(this.status.horloge);
      }
      let net;
      const exists = await withTimeout(fsp.stat(this.netPath).then(() => true), 5000).catch(() => false);
      if (exists) {
        const buf = await withTimeout(fsp.readFile(this.netPath), 20000);
        net = new SQL.Database(buf);
      } else net = new SQL.Database();
      ensureSchema(net);
      let conflits = 0;
      const { toA, toB, futurs } = merge(this.db, net, { depuis: this.status.lastSync, onConflit: (t, perdante, gagnante) => {
        conflits++;
        const d = diff(t, decode(t, Object.assign({}, gagnante)), decode(t, Object.assign({}, perdante)));
        this._histo(t, perdante.id, 'conflit', d.avant, d.apres, `Modification faite sur ce poste le ${perdante.updated_at} remplacée par celle du poste ${gagnante.origin} (${gagnante.updated_at}). « après » = version écartée.`);
      } });
      if (conflits) { this.status.conflits += conflits; this.log(`${conflits} conflit(s) de synchronisation : versions écartées conservées dans l'historique.`); }
      if (futurs.length) this.log(`Attention : ${futurs.length} ligne(s) reçue(s) datée(s) de plus d'un jour dans le futur (poste ${[...new Set(futurs.map(f => f.origin))].join(', ')}) : horloge de ce poste à vérifier.`);
      if (conflits) { const h = merge(net, this.db); void h; }   // envoie aussi les lignes d'historique des conflits
      if (toB > 0 || conflits || !exists) {
        await backupDaily(this.netPath);
        const tmp = this.netPath + '.tmp-' + this.deviceId;
        await withTimeout(fsp.writeFile(tmp, Buffer.from(net.export())), 30000);
        await ouvrirEcritureAsync(this.netPath);
        await withTimeout(fsp.rename(tmp, this.netPath), 10000);
      }
      await lectureSeuleAsync(this.netPath);
      net.close();
      this._netStat = await withTimeout(fsp.stat(this.netPath), 5000).then(s => ({ mtimeMs: s.mtimeMs, size: s.size })).catch(() => null);
      this.status.lastSync = new Date().toISOString();
      this.status.pending = false; this.status.error = null;
      this.setMeta('pending', '0'); this.setMeta('lastSync', this.status.lastSync);
      this._writeLocal();
      this.status.reachable = true; this.status.mode = 'reseau';
      this.log(`Synchronisation (${reason || 'manuelle'}) : ${toA} ligne(s) reçue(s), ${toB} envoyée(s).`);
      if (toA > 0) this.onData();
      return { ok: true, recues: toA, envoyees: toB };
    } catch (e) {
      this.status.error = e.message;
      if (/inaccessible|ENOENT|EACCES|EPERM|délai/i.test(e.message)) { this.status.reachable = false; this.status.mode = 'local'; }
      this.log('Synchronisation impossible : ' + e.message);
      return { ok: false, msg: e.message };
    } finally {
      if (locked) await fsp.unlink(lock).catch(() => {});
      this.status.syncing = false; this._emit();
    }
  }

  exportBuffer() { return Buffer.from(this.db.export()); }
  async importDatabase(file) {
    // Fusionne une base externe (copie de sauvegarde, autre poste) dans la base locale
    const other = new SQL.Database(await fsp.readFile(file));
    ensureSchema(other);
    const r = merge(this.db, other);
    other.close();
    if (r.toA) this._changed();
    this.onData();
    return r;
  }
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('délai dépassé')), ms))]);
}
async function acquireLock(lock, who) {
  for (let i = 0; i < 12; i++) {
    try {
      const fh = await withTimeout(fsp.open(lock, 'wx'), 5000);
      await fh.writeFile(JSON.stringify({ poste: who, date: new Date().toISOString() }));
      await fh.close();
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const st = await fsp.stat(lock).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 120000) { await fsp.unlink(lock).catch(() => {}); continue; } // verrou abandonné
      await new Promise(r => setTimeout(r, 500));
    }
  }
  return false;
}
/* Fichiers de base en LECTURE SEULE (attribut Windows) : ni un autre logiciel ni une manipulation dans l'Explorateur
   ne peuvent les modifier ou les écraser par erreur. L'application lève l'attribut le temps de son propre
   enregistrement (remplacement atomique du fichier), puis le remet. */
function lectureSeule(p) { try { if (fs.existsSync(p)) fs.chmodSync(p, 0o444); } catch (e) { /* partage sans gestion des attributs */ } }
function ouvrirEcriture(p) { try { if (fs.existsSync(p)) fs.chmodSync(p, 0o666); } catch (e) {} }
const lectureSeuleAsync = p => fsp.chmod(p, 0o444).catch(() => {});
const ouvrirEcritureAsync = p => fsp.chmod(p, 0o666).catch(() => {});
async function backupDaily(netPath) {
  try {
    if (!fs.existsSync(netPath)) return;
    const dir = path.join(path.dirname(netPath), 'sauvegardes');
    const d = new Date().toISOString().slice(0, 10);
    const dest = path.join(dir, path.basename(netPath, '.sqlite') + '_' + d + '.sqlite');
    if (fs.existsSync(dest)) return;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.copyFile(netPath, dest);
    await lectureSeuleAsync(dest);
    // conserve 30 sauvegardes
    const files = (await fsp.readdir(dir)).filter(f => f.endsWith('.sqlite')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 30))) { const x = path.join(dir, f); await ouvrirEcritureAsync(x); await fsp.unlink(x).catch(() => {}); }
  } catch (e) { /* sauvegarde facultative */ }
}

module.exports = { Store, SCHEMA, merge, ensureSchema, initSql, select, uuid, diff, observe, stamp };
