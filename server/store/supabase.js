// Stockage en ligne : Supabase (Postgres), avec la clé serveur (service_role). Schéma : supabase/schema.sql.
// Même interface que store/memory.js.
import { createClient } from '@supabase/supabase-js';
import { chiffresTel } from '../rules.js';

// Colonnes réelles (filtres, tri) ; le reste de la fiche va dans `data` (JSON), l'audit et l'historique à part.
const COLS = ['siren', 'statut', 'secteur', 'canal', 'score', 'email', 'site_domain', 'date_envoi', 'linkedin_statut', 'a_repondu'];
// Listes allégées : sans l'audit complet, mais avec un aperçu du site (résumé d'activité, page LinkedIn de l'entreprise).
const APERCU = 'apercu_desc:audit->>metaDescription,apercu_titre:audit->>title,apercu_h1:audit->>h1,apercu_linkedin:audit->>linkedinUrl';
const LIGHT = `id,${COLS.join(',')},data,created_at,${APERCU}`;
const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRow(p) {
  const { id, audit, historique, ...rest } = p;
  const row = { data: {} };
  for (const [k, v] of Object.entries(rest)) {
    if (k.startsWith('apercu_')) continue; // aperçu calculé à la lecture, jamais enregistré
    if (COLS.includes(k)) row[k] = v ?? null;
    else if (k !== 'created_at' && k !== 'updated_at') row.data[k] = v;
  }
  if (row.email) row.email = row.email.toLowerCase();
  if ('a_repondu' in row) row.a_repondu = !!row.a_repondu;
  if (audit !== undefined) row.audit = audit;
  if (historique !== undefined) row.historique = historique || [];
  if (id) row.id = id;
  return row;
}

function fromRow(r) {
  if (!r) return null;
  const { data, created_at, updated_at, ...cols } = r;
  return { ...(data || {}), ...cols, date_ajout: data?.date_ajout || created_at };
}

function check({ data, error, count }) {
  if (error) {
    if (error.code === '23505') throw Object.assign(new Error(/documents_/.test(error.message || '') ? 'Ce numéro de document existe déjà : réessaie' : 'Déjà dans la base (même SIREN)'), { status: 409 });
    if (/relation .* does not exist|schema cache/i.test(error.message)) throw new Error("Tables absentes : exécute supabase/schema.sql dans l'éditeur SQL de Supabase");
    throw new Error(`Base de données : ${error.message}`);
  }
  return count ?? data;
}

// Écriture « seulement si rien n'a changé depuis ma lecture » : nombre d'essais, et repère toujours plus récent que le précédent.
const ESSAIS = 10;
const apresCelle = (avant) => new Date(Math.max(Date.now(), (avant ? new Date(avant).getTime() : 0) + 1)).toISOString();

const clean = (q) => String(q).replace(/[%*,()\\]/g, ' ').trim();

export function createSupabaseStore({ url, key }) {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  function filtered(query, f) {
    const arr = (x) => (Array.isArray(x) ? x : [x]);
    if (f.statut != null) query = Array.isArray(f.statut) ? query.in('statut', f.statut) : query.eq('statut', f.statut);
    if (f.secteur) query = query.eq('secteur', f.secteur);
    if (f.secteurs) query = query.in('secteur', f.secteurs);
    if (f.canal) query = query.eq('canal', f.canal);
    if (f.a_repondu != null) query = query.eq('a_repondu', f.a_repondu);
    if (f.envoye === true) query = query.not('date_envoi', 'is', null);
    if (f.envoye === false) query = query.is('date_envoi', null);
    if (f.envoye_avant) query = query.lte('date_envoi', f.envoye_avant);
    if (f.envoye_apres) query = query.gte('date_envoi', f.envoye_apres);
    if (f.ecrit_apres) query = query.gte('data->>ecrit_le', f.ecrit_apres); // confirmation de RDV, accusé de réception
    if (f.siren) query = query.in('siren', arr(f.siren));
    if (f.email) query = query.eq('email', f.email.toLowerCase());
    if (f.email_domain) query = query.ilike('email', `%@${clean(f.email_domain)}`);
    if (f.site_domain) query = query.eq('site_domain', f.site_domain);
    if (f.linkedin_statut) query = query.in('linkedin_statut', arr(f.linkedin_statut));
    if (f.has_linkedin === true) query = query.not('data->>linkedin_url', 'is', null);
    if (f.has_linkedin === false) query = query.is('data->>linkedin_url', null);
    if (f.not_id) query = query.neq('id', f.not_id);
    if (f.q && clean(f.q)) {
      const q = clean(f.q);
      // Numéro de téléphone : mêmes chiffres dans le même ordre, avec ou sans espaces dans la fiche.
      const tel = chiffresTel(f.q);
      query = query.or(`data->>nom.ilike.*${q}*,data->>ville.ilike.*${q}*,email.ilike.*${q}*,siren.ilike.*${q}*,data->>site.ilike.*${q}*,data->dirigeant->>nom.ilike.*${q}*${tel ? `,data->>telephone.ilike.*${[...tel].join('*')}*,siren.eq.${tel}` : ''}`);
    }
    return query;
  }

  return {
    kind: 'supabase',
    flush() {},
    // La base ne renvoie que 1 000 lignes par requête : au-delà, la liste est lue par pages (f.limit = plafond voulu).
    async pList(f = {}) {
      const order = { score: 'score', date_envoi: 'date_envoi', recent: 'created_at' }[f.order || 'recent'];
      const voulu = f.limit || 1000;
      const out = [];
      for (let de = f.offset || 0; out.length < voulu; de += PAGE) {
        const n = Math.min(PAGE, voulu - out.length);
        const q = filtered(sb.from('prospects').select(f.light ? LIGHT : '*'), f)
          .order(order, { ascending: !!f.asc, nullsFirst: false }).order('id').range(de, de + n - 1);
        const page = check(await q);
        out.push(...page);
        if (page.length < n) break;
      }
      return out.map(fromRow);
    },
    async pCount(f = {}) {
      return check(await filtered(sb.from('prospects').select('id', { count: 'exact', head: true }), f)) || 0;
    },
    async pGet(id) {
      if (!UUID.test(id || '')) return null;
      return fromRow(check(await sb.from('prospects').select('*').eq('id', id).maybeSingle()));
    },
    async pInsert(p) {
      return fromRow(check(await sb.from('prospects').insert(toRow(p)).select('*').single()));
    },
    // Seuls les champs modifiés sont écrits. Les colonnes partent directement ; le reste de la fiche (`data`) et
    // l'historique sont relus juste avant, puis écrits seulement si personne n'a touché la fiche entre-temps (repère :
    // updated_at). Sinon on relit et on recommence : deux écritures au même instant (autopilote, écran, page d'aperçu)
    // gardent chacune leur changement, au lieu que la seconde remette l'ancienne version de toute la fiche.
    // patch : objet, ou fonction qui reçoit la fiche fraîche (null : rien à changer). action : ligne d'historique.
    async pUpdate(id, patch, { action = null } = {}) {
      if (!UUID.test(id || '')) return null;
      const calcule = typeof patch === 'function';
      for (let essai = 0; essai < ESSAIS; essai += 1) {
        const row = calcule ? null : toRow(patch);
        const lire = calcule || action || Object.keys(row.data).length;
        const cur = lire ? check(await sb.from('prospects').select(calcule ? '*' : 'data,historique,updated_at').eq('id', id).maybeSingle()) : null;
        if (lire && !cur) return null;
        const voulu = calcule ? patch(fromRow(cur)) : patch;
        if (!voulu) return fromRow(cur);
        const { data, ...ecrit } = calcule ? toRow(voulu) : row;
        if (Object.keys(data).length) ecrit.data = { ...cur.data, ...data };
        if (action) ecrit.historique = [...(ecrit.historique || cur.historique || []), { date: new Date().toISOString(), action }].slice(-50);
        delete ecrit.id;
        ecrit.updated_at = apresCelle(cur?.updated_at);
        let q = sb.from('prospects').update(ecrit).eq('id', id);
        if (cur) q = q.eq('updated_at', cur.updated_at);
        const fait = check(await q.select('*').maybeSingle());
        if (fait || !cur) return fromRow(fait);
        await new Promise((r) => { setTimeout(r, 10 + Math.random() * 60 * (essai + 1)); });
      }
      throw new Error("Base de données : fiche modifiée par ailleurs plusieurs fois de suite, réessaie");
    },
    async pDelete(id) {
      if (UUID.test(id || '')) check(await sb.from('prospects').delete().eq('id', id));
    },
    async stats() { return check(await sb.rpc('prospect_stats')); },

    async kvGet(key) { return check(await sb.from('kv').select('value').eq('key', key).maybeSingle())?.value ?? null; },
    async kvSet(key, value) { check(await sb.from('kv').upsert({ key, value, updated_at: new Date().toISOString() })); },
    // Modifie une valeur à partir de sa version fraîche, sans perdre ce qu'une autre fonction écrit au même moment.
    async kvPatch(key, fn) {
      for (let essai = 0; essai < ESSAIS; essai += 1) {
        const cur = check(await sb.from('kv').select('value,updated_at').eq('key', key).maybeSingle());
        const value = fn(cur?.value ?? null);
        if (value == null) return cur?.value ?? null;
        const ligne = { value, updated_at: apresCelle(cur?.updated_at) };
        const fait = cur
          ? check(await sb.from('kv').update(ligne).eq('key', key).eq('updated_at', cur.updated_at).select('key'))
          : check(await sb.from('kv').upsert({ key, ...ligne }, { ignoreDuplicates: true }).select('key'));
        if (fait?.length) return value;
        await new Promise((r) => { setTimeout(r, 10 + Math.random() * 60 * (essai + 1)); });
      }
      throw new Error(`Base de données : « ${key} » modifié par ailleurs plusieurs fois de suite, réessaie`);
    },

    // Paginée : au-delà de 1 000 adresses, la base ne renverrait que les 1 000 premières (les plus anciennes).
    async oppList() {
      const out = [];
      for (let de = 0; ; de += PAGE) {
        const page = check(await sb.from('opposition').select('value').order('created_at').order('value').range(de, de + PAGE - 1));
        out.push(...page.map((r) => r.value));
        if (page.length < PAGE) return out;
      }
    },
    async oppAdd(v) { check(await sb.from('opposition').upsert({ value: v }, { ignoreDuplicates: true })); },
    async oppRemove(v) { check(await sb.from('opposition').delete().eq('value', v)); },

    async corrAdd(c) { check(await sb.from('corrections').insert({ groupe: c.groupe, avant: c.avant, apres: c.apres, raisons: c.raisons || [] })); },
    async corrList(groupe, limit) {
      let q = sb.from('corrections').select('*').order('created_at', { ascending: false }).limit(limit);
      if (groupe) q = q.eq('groupe', groupe);
      return check(await q).map((r) => ({ date: r.created_at, groupe: r.groupe, avant: r.avant, apres: r.apres, raisons: r.raisons }));
    },

    async logAdd(msg, level, agent = null) { check(await sb.from('journal').insert({ msg, level, agent })); },
    async logPrune(avant) { check(await sb.from('journal').delete().lt('created_at', avant)); },
    // after : seulement les lignes plus récentes que cet identifiant (fil d'activité en direct).
    async logList(limit, { after = 0, agents = false } = {}) {
      let q = sb.from('journal').select('*').gt('id', after).order('id', { ascending: false }).limit(limit);
      if (agents) q = q.not('agent', 'is', null);
      return check(await q).map((r) => ({ id: r.id, date: r.created_at, msg: r.msg, level: r.level, agent: r.agent }));
    },

    async sendGet(day, canal) { return check(await sb.from('envois').select('n').eq('jour', day).eq('canal', canal).maybeSingle())?.n || 0; },
    async sendInc(day, canal) { check(await sb.rpc('inc_envoi', { p_jour: day, p_canal: canal })); },
    async sendDays(beforeDay, canal = 'email') {
      return check(await sb.from('envois').select('jour', { count: 'exact', head: true }).eq('canal', canal).gt('n', 0).lt('jour', beforeDay)) || 0;
    },

    // Coût de l'IA : ajout atomique (plusieurs fonctions peuvent appeler l'IA en même temps).
    async iaAdd(r) {
      check(await sb.rpc('add_cout_ia', { p_jour: r.jour, p_tache: r.tache, p_modele: r.modele, p_appels: r.appels || 0, p_entree: r.entree || 0, p_sortie: r.sortie || 0, p_cache: r.cache || 0, p_recherches: r.recherches || 0, p_micro_usd: r.micro_usd || 0, p_essais: r.essais || 0, p_succes: r.succes || 0 }));
    },
    async iaList(depuis) { return check(await sb.from('ia_couts').select('*').gte('jour', depuis)) || []; },

    async jobsAdd(items) {
      if (items.length) check(await sb.from('jobs').insert(items.map((it) => ({ type: it.type, payload: it.payload, priority: it.priority || 0 }))));
    },
    async jobClaim() { return check(await sb.rpc('claim_job'))?.[0] || null; },
    async jobDone(id, error = null) {
      check(await sb.from('jobs').update({ status: error ? 'failed' : 'done', error, finished_at: new Date().toISOString() }).eq('id', id));
      await sb.from('jobs').delete().in('status', ['done', 'failed']).lt('finished_at', new Date(Date.now() - 86400_000).toISOString());
    },
    async jobsPending(type) {
      const fresh = new Date(Date.now() - 10 * 60_000).toISOString();
      let q = sb.from('jobs').select('id', { count: 'exact', head: true }).or(`status.eq.pending,and(status.eq.running,started_at.gt."${fresh}")`);
      if (type) q = q.eq('type', type);
      return check(await q) || 0;
    },
    async jobsEnAttente(types) {
      const fresh = new Date(Date.now() - 10 * 60_000).toISOString();
      return check(await sb.from('jobs').select('type').in('type', types).or(`status.eq.pending,and(status.eq.running,started_at.gt."${fresh}")`).limit(1))?.[0]?.type || null;
    },
    async jobsCancel(type) { check(await sb.from('jobs').delete().eq('status', 'pending').eq('type', type)); },

    async lock(name, ttlSec) { return !!check(await sb.rpc('try_lock', { p_name: name, p_ttl: ttlSec })); },
    async unlock(name) { check(await sb.from('locks').delete().eq('name', name)); },

    // ---------- Gestion : clients, documents (devis, contrats, factures), numérotation ----------
    async cliList() { return check(await sb.from('clients').select('*').order('nom')).map(cliFrom); },
    async cliGet(id) { return UUID.test(id || '') ? cliFrom(check(await sb.from('clients').select('*').eq('id', id).maybeSingle())) : null; },
    async cliInsert(c) { return cliFrom(check(await sb.from('clients').insert(cliTo(c)).select('*').single())); },
    async cliUpdate(id, patch) {
      const cur = await this.cliGet(id);
      if (!cur) return null;
      const row = cliTo({ ...cur, ...patch });
      delete row.id;
      return cliFrom(check(await sb.from('clients').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()));
    },
    async docList(f = {}) {
      // Par pages : la base rend 1 000 lignes au plus par lecture, et un total calculé sur une partie serait faux.
      const out = [];
      for (let de = 0; ; de += PAGE) {
        let q = sb.from('documents').select('*').order('created_at', { ascending: false }).order('id').range(de, de + PAGE - 1);
        if (f.type) q = q.eq('type', f.type);
        if (f.client_id) q = q.eq('client_id', f.client_id);
        if (f.devis_id) q = q.eq('devis_id', f.devis_id);
        if (f.statut) q = Array.isArray(f.statut) ? q.in('statut', f.statut) : q.eq('statut', f.statut);
        const page = check(await q).map(docFrom);
        out.push(...page);
        if (page.length < PAGE) return out;
      }
    },
    async docGet(id) { return UUID.test(id || '') ? docFrom(check(await sb.from('documents').select('*').eq('id', id).maybeSingle())) : null; },
    async docByToken(token) { return /^[A-Za-z0-9_-]{20,}$/.test(token || '') ? docFrom(check(await sb.from('documents').select('*').eq('token', token).maybeSingle())) : null; },
    async docInsert(d) { return docFrom(check(await sb.from('documents').insert(docTo(d)).select('*').single())); },
    async docUpdate(id, patch) {
      const cur = await this.docGet(id);
      if (!cur) return null;
      const row = docTo({ ...cur, ...patch });
      delete row.id;
      return docFrom(check(await sb.from('documents').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id).select('*').single()));
    },
    async nextNumero(cle) { return check(await sb.rpc('next_numero', { p_cle: cle })); },
  };
}

// Clients et documents : quelques colonnes réelles, le reste en JSON.
const CLI_COLS = ['id', 'prospect_id', 'nom'];
const DOC_COLS = ['id', 'type', 'numero', 'statut', 'client_id', 'devis_id', 'token', 'montant', 'date_doc', 'echeance'];
function split(obj, cols) {
  const row = { data: {} };
  for (const [k, v] of Object.entries(obj)) {
    if (cols.includes(k)) row[k] = v ?? null;
    else if (k !== 'created_at' && k !== 'updated_at') row.data[k] = v;
  }
  return row;
}
const join = (r) => (r ? { ...(r.data || {}), ...Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'data')) } : null);
const cliTo = (c) => split(c, CLI_COLS);
const cliFrom = join;
const docTo = (d) => split(d, DOC_COLS);
const docFrom = (r) => { const d = join(r); if (d && d.montant != null) d.montant = Number(d.montant); return d; };
