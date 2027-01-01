// Stockage local : un fichier JSON (data/db.json), écrit de façon atomique. Sert au mode « sur mon PC » et aux tests.
// Même interface (asynchrone) que store/supabase.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chiffresTel, relanceDue } from '../rules.js';

// latence (tests) : durée d'attente en millisecondes, tirée à chaque accès. Les lectures et les écritures ne sont alors
// plus instantanées, comme avec la base en ligne : deux fonctions qui modifient la même fiche se croisent vraiment.
export function createMemoryStore(dataDir, { latence = null } = {}) {
  const file = dataDir ? path.join(dataDir, 'db.json') : null;
  let s = null;
  const load = () => {
    if (s) return s;
    if (file && fs.existsSync(file)) s = JSON.parse(fs.readFileSync(file, 'utf8'));
    else s = {};
    s.prospects ||= []; s.clients ||= []; s.documents ||= []; s.compteurs ||= {}; s.kv ||= {}; s.opposition ||= []; s.corrections ||= []; s.journal ||= []; s.envois ||= {}; s.jobs ||= []; s.locks ||= {};
    // Ancien format (avant Supabase) : réglages à la racine.
    if (s.settings && !s.kv.settings) { s.kv.settings = s.settings; delete s.settings; }
    return s;
  };
  let timer = null;
  const flush = () => {
    clearTimeout(timer);
    if (!s || !file) return;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 1));
    fs.renameSync(`${file}.tmp`, file);
  };
  const save = () => { clearTimeout(timer); timer = setTimeout(flush, 50); };
  if (file) process.on('exit', flush);
  const clone = (x) => (x == null ? x : structuredClone(x));
  const attendre = () => (latence ? new Promise((r) => { setTimeout(r, latence()); }) : null);
  // Lit, laisse passer les autres, puis n'écrit que si rien n'a bougé entre-temps (comme store/supabase.js).
  async function lireEtEcrire(lire, version, changer) {
    for (;;) {
      const vu = version(); const cur = lire();
      if (latence) await attendre();
      const suite = changer(cur);
      if (latence) await attendre();
      if (version() === vu) return suite();
    }
  }
  const versions = new Map();
  const bouge = (cle) => versions.set(cle, (versions.get(cle) || 0) + 1);
  const lc = (x) => (x || '').toLowerCase();
  const asArr = (x) => (Array.isArray(x) ? x : [x]);

  function match(p, f) {
    if (f.statut != null && !asArr(f.statut).includes(p.statut)) return false;
    if (f.secteur && p.secteur !== f.secteur) return false;
    if (f.secteurs && !f.secteurs.includes(p.secteur)) return false;
    if (f.canal && p.canal !== f.canal) return false;
    if (f.a_repondu != null && !!p.a_repondu !== f.a_repondu) return false;
    if (f.envoye != null && !!p.date_envoi !== f.envoye) return false;
    if (f.envoye_avant && (!p.date_envoi || new Date(p.date_envoi) > new Date(f.envoye_avant))) return false;
    if (f.envoye_apres && (!p.date_envoi || new Date(p.date_envoi) < new Date(f.envoye_apres))) return false;
    if (f.ecrit_apres && !(p.ecrit_le >= f.ecrit_apres)) return false;
    if (f.siren && !asArr(f.siren).includes(p.siren)) return false;
    if (f.email && lc(p.email) !== lc(f.email)) return false;
    if (f.email_domain && !lc(p.email).endsWith(`@${lc(f.email_domain)}`)) return false;
    if (f.site_domain && p.site_domain !== f.site_domain) return false;
    if (f.linkedin_statut && !asArr(f.linkedin_statut).includes(p.linkedin_statut)) return false;
    if (f.has_linkedin != null && !!p.linkedin_url !== f.has_linkedin) return false;
    if (f.not_id && p.id === f.not_id) return false;
    if (f.q) {
      const n = lc(f.q); const tel = chiffresTel(f.q);
      if (![p.nom, p.ville, p.email, p.site, p.siren, p.dirigeant?.nom].some((v) => lc(v).includes(n)) && !(tel && (chiffresTel(p.telephone)?.includes(tel) || p.siren === tel))) return false;
    }
    return true;
  }

  const ORDERS = {
    score: (a, b) => (b.score || 0) - (a.score || 0),
    date_envoi: (a, b) => new Date(b.date_envoi || 0) - new Date(a.date_envoi || 0),
    recent: (a, b) => new Date(b.date_ajout || 0) - new Date(a.date_ajout || 0),
  };

  return {
    kind: 'local',
    flush,
    async pList(f = {}) {
      if (latence) await attendre();
      let list = load().prospects.filter((p) => match(p, f));
      list = list.sort(ORDERS[f.order || 'recent']);
      if (f.asc) {
        // Comme la base en ligne : ordre croissant, fiches sans valeur à la fin.
        const cle = { score: 'score', date_envoi: 'date_envoi', recent: 'date_ajout' }[f.order || 'recent'];
        list.reverse();
        list = [...list.filter((p) => p[cle] != null), ...list.filter((p) => p[cle] == null)];
      }
      if (f.offset) list = list.slice(f.offset);
      if (f.limit) list = list.slice(0, f.limit);
      return list.map((p) => {
        const c = clone(p);
        if (f.light) {
          const a = c.audit || {};
          Object.assign(c, { apercu_desc: a.metaDescription ?? null, apercu_titre: a.title ?? null, apercu_h1: a.h1 ?? null, apercu_linkedin: a.linkedinUrl ?? null });
          delete c.audit; delete c.historique;
        }
        return c;
      });
    },
    async pCount(f = {}) { return load().prospects.filter((p) => match(p, f)).length; },
    async pGet(id) {
      const p = clone(load().prospects.find((x) => x.id === id) || null);
      if (latence) await attendre();
      return p;
    },
    async pInsert(p) {
      const row = { id: crypto.randomUUID(), ...p };
      load().prospects.unshift(row);
      save();
      return clone(row);
    },
    async pUpdate(id, patch, { action = null } = {}) {
      const trouver = () => load().prospects.find((x) => x.id === id) || null;
      return lireEtEcrire(() => clone(trouver()), () => versions.get(id), (cur) => {
        const voulu = cur && (typeof patch === 'function' ? patch(cur) : patch);
        return () => {
          const p = trouver();
          if (!p || !voulu) return clone(p);
          Object.assign(p, clone(voulu));
          if (action) p.historique = [...(p.historique || []), { date: new Date().toISOString(), action }].slice(-50);
          bouge(id);
          save();
          return clone(p);
        };
      });
    },
    async pDelete(id) { const st = load(); st.prospects = st.prospects.filter((p) => p.id !== id); save(); },
    async stats(now = new Date()) {
      const list = load().prospects;
      const count = (fn) => list.filter(fn).length;
      const today = now.toISOString().slice(0, 10);
      return {
        total: list.length,
        aValider: count((p) => p.statut === 'a_valider'),
        aAppeler: count((p) => p.statut === 'a_appeler'),
        approuves: count((p) => p.statut === 'approuve'),
        envoyes: count((p) => p.date_envoi),
        repondus: count((p) => p.a_repondu),
        rdv: count((p) => ['rdv', 'devis', 'signe'].includes(p.statut)),
        signes: count((p) => p.statut === 'signe'),
        relancesDues: count((p) => relanceDue(p, now) > 0),
        erreurs: count((p) => p.statut === 'erreur'),
        linkedinAInviter: count((p) => p.linkedin_statut === 'a_inviter' && !['stop', 'refuse', 'signe', 'erreur'].includes(p.statut)),
        linkedinConnectes: count((p) => p.linkedin_statut === 'connecte'),
        linkedinInvitesAujourdhui: count((p) => (p.linkedin_invite_at || '').startsWith(today)),
      };
    },

    async kvGet(key) {
      const v = clone(load().kv[key] ?? null);
      if (latence) await attendre();
      return v;
    },
    async kvSet(key, value) {
      if (latence) await attendre();
      load().kv[key] = clone(value);
      bouge(`kv:${key}`);
      save();
    },
    async kvPatch(key, fn) {
      return lireEtEcrire(() => clone(load().kv[key] ?? null), () => versions.get(`kv:${key}`), (cur) => {
        const value = fn(cur);
        return () => {
          if (value == null) return clone(load().kv[key] ?? null);
          load().kv[key] = clone(value);
          bouge(`kv:${key}`);
          save();
          return clone(value);
        };
      });
    },

    async oppList() { return [...load().opposition]; },
    async oppAdd(v) { const st = load(); if (!st.opposition.includes(v)) st.opposition.push(v); save(); },
    async oppRemove(v) { const st = load(); st.opposition = st.opposition.filter((o) => o !== v); save(); },

    async corrAdd(c) { const st = load(); st.corrections.unshift({ date: new Date().toISOString(), ...c }); st.corrections = st.corrections.slice(0, 200); save(); },
    async corrList(groupe, limit) { return clone(load().corrections.filter((c) => !groupe || c.groupe === groupe).slice(0, limit)); },

    async logAdd(msg, level, agent = null) {
      const st = load();
      st.journalSeq = (st.journalSeq || st.journal.length) + 1;
      st.journal.unshift({ id: st.journalSeq, date: new Date().toISOString(), msg, level, agent });
      st.journal = st.journal.slice(0, 1000);
      save();
    },
    // after : seulement les lignes plus récentes que cet identifiant (fil d'activité en direct).
    async logPrune(avant) { const st = load(); st.journal = st.journal.filter((j) => j.date >= avant); save(); },
    async logList(limit, { after = 0, agents = false } = {}) {
      return clone(load().journal.filter((j) => (j.id || 0) > after && (!agents || j.agent)).slice(0, limit));
    },

    async sendGet(day, canal) { const v = load().envois[day]; return typeof v === 'number' ? (canal === 'email' ? v : 0) : v?.[canal] || 0; },
    async sendInc(day, canal) {
      const st = load();
      const v = st.envois[day];
      const c = typeof v === 'number' ? { email: v } : { ...v };
      c[canal] = (c[canal] || 0) + 1;
      st.envois[day] = c;
      save();
    },
    async sendDays(beforeDay, canal = 'email') {
      return Object.entries(load().envois).filter(([d, v]) => d < beforeDay && (typeof v === 'number' ? (canal === 'email' ? v : 0) : v[canal] || 0) > 0).length;
    },

    // Coût de l'IA : une ligne par jour, tâche et modèle (mêmes colonnes que la table ia_couts).
    async iaAdd(r) {
      const st = load();
      st.iaCouts ||= [];
      let row = st.iaCouts.find((x) => x.jour === r.jour && x.tache === r.tache && x.modele === r.modele);
      if (!row) st.iaCouts.push(row = { jour: r.jour, tache: r.tache, modele: r.modele, appels: 0, entree: 0, sortie: 0, cache: 0, recherches: 0, micro_usd: 0, essais: 0, succes: 0 });
      for (const k of ['appels', 'entree', 'sortie', 'cache', 'recherches', 'micro_usd', 'essais', 'succes']) row[k] += r[k] || 0;
      save();
    },
    async iaList(depuis) { return clone((load().iaCouts || []).filter((x) => x.jour >= depuis)); },

    async jobsAdd(items) {
      const st = load();
      for (const it of items) st.jobs.push({ id: crypto.randomUUID(), status: 'pending', priority: 0, attempts: 0, created_at: new Date().toISOString(), ...it });
      save();
    },
    async jobClaim() {
      const st = load();
      const stale = Date.now() - 10 * 60_000;
      const j = st.jobs
        .filter((x) => x.status === 'pending' || (x.status === 'running' && new Date(x.started_at) < stale && x.attempts < 3))
        .sort((a, b) => b.priority - a.priority || new Date(a.created_at) - new Date(b.created_at))[0];
      if (!j) return null;
      Object.assign(j, { status: 'running', started_at: new Date().toISOString(), attempts: j.attempts + 1 });
      save();
      return clone(j);
    },
    async jobDone(id, error = null) {
      const st = load();
      const j = st.jobs.find((x) => x.id === id);
      if (j) Object.assign(j, { status: error ? 'failed' : 'done', error, finished_at: new Date().toISOString() });
      st.jobs = st.jobs.filter((x) => x.status === 'pending' || x.status === 'running' || Date.now() - new Date(x.finished_at) < 86400_000);
      save();
    },
    async jobsPending(type) {
      const fresh = Date.now() - 10 * 60_000;
      return load().jobs.filter((x) => (x.status === 'pending' || (x.status === 'running' && new Date(x.started_at) > fresh)) && (!type || x.type === type)).length;
    },
    async jobsEnAttente(types) { for (const t of types) if (await this.jobsPending(t)) return t; return null; },
    async jobsCancel(type) { const st = load(); st.jobs = st.jobs.filter((x) => !(x.status === 'pending' && x.type === type)); save(); },

    async lock(name, ttlSec) {
      const st = load();
      const now = Date.now();
      if (st.locks[name] && st.locks[name] > now) return false;
      st.locks[name] = now + ttlSec * 1000;
      return true;
    },
    async unlock(name) { delete load().locks[name]; },

    // ---------- Gestion : clients, documents (devis, contrats, factures), numérotation ----------
    async cliList() { return clone([...load().clients].sort((a, b) => (a.nom || '').localeCompare(b.nom || ''))); },
    async cliGet(id) { return clone(load().clients.find((c) => c.id === id) || null); },
    async cliInsert(c) { const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...c }; load().clients.push(row); save(); return clone(row); },
    async cliUpdate(id, patch) { const c = load().clients.find((x) => x.id === id); if (!c) return null; Object.assign(c, clone(patch)); save(); return clone(c); },
    async docList(f = {}) {
      return clone(load().documents.filter((d) => (!f.type || d.type === f.type) && (!f.client_id || d.client_id === f.client_id)
        && (!f.devis_id || d.devis_id === f.devis_id) && (!f.statut || (Array.isArray(f.statut) ? f.statut : [f.statut]).includes(d.statut)))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
    },
    async docGet(id) { return clone(load().documents.find((d) => d.id === id) || null); },
    async docByToken(token) { return clone(load().documents.find((d) => d.token && d.token === token) || null); },
    async docInsert(d) { const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...d }; load().documents.unshift(row); save(); return clone(row); },
    async docUpdate(id, patch) { const d = load().documents.find((x) => x.id === id); if (!d) return null; Object.assign(d, clone(patch)); save(); return clone(d); },
    async nextNumero(cle) { const st = load(); st.compteurs[cle] = (st.compteurs[cle] || 0) + 1; save(); return st.compteurs[cle]; },
  };
}
