// Accès aux données, indépendant du stockage :
// Supabase en ligne (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY), sinon fichier local data/db.json.
import { adressesNues, domainePartage } from './adresses.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SENDER } from './rules.js';
import { TRANCHES_DEFAUT, SECTEURS } from './sectors.js';
import { FREE_MAIL } from './adresses.js';
import { createMemoryStore } from './store/memory.js';
import { createSupabaseStore } from './store/supabase.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.SKP_DATA_DIR || path.resolve(here, '..', 'data');

export const STATUTS = ['a_valider', 'a_appeler', 'approuve', 'envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop', 'ecarte', 'erreur'];

export const DEFAULT_SETTINGS = {
  sender: DEFAULT_SENDER,
  // Envoi automatique : les messages qui passent le validateur partent seuls, relances comprises.
  dryRun: false,
  autoApprove: true,
  autoRelance: true,
  // Trois e-mails sans réponse et un téléphone connu : la fiche passe dans « À appeler » (script de rappel).
  appelApresSequence: true,
  // Montée en charge (délivrabilité) : 10 nouveaux e-mails le premier jour d'envoi, +5 par jour, jusqu'à dailyCap.
  warmup: true,
  // Plafonds du jour, chacun le sien : les nouveaux e-mails (premier message d'une conversation) et les relances.
  dailyCap: 40,
  relanceCap: 40,
  minDelayMin: 3,
  maxDelayMin: 8,
  activeFrom: 9,
  activeTo: 18,
  joursOuvres: true,
  // Fuseau des heures de bureau (les serveurs Netlify sont en UTC).
  timezone: 'Europe/Paris',
  // SMS (Brevo) pour les entreprises sans e-mail mais avec un portable. Désactivé tant que BREVO_API_KEY manque.
  sms: false,
  smsDailyCap: 20,
  // LinkedIn (semi-automatique) : invitations à envoyer par jour (rester sous ~100 par semaine).
  linkedinDaily: 15,
  // Sécurité : pause automatique si trop d'e-mails reviennent en erreur (adresse inexistante).
  maxBounceRate: 0.08,
  // Budget de l'IA par mois, en dollars (facture Claude) : la chasse quotidienne se règle pour ne pas le dépasser. 0 : pas de limite.
  budgetIA: 70,
  // Chasse
  minScore: 30,
  hunt: { secteurs: ['maconnerie', 'electricite', 'plomberie', 'agence_immo'], zones: ['76'], tranches: TRANCHES_DEFAUT, max: 25 },
  dailyHunt: { enabled: true, hour: 8, adaptee: true },
  // Disponibilités pour un appel, proposées dans les réponses aux prospects (ex. « mardi et jeudi, 14 h–17 h »).
  // Vide : les réponses demandent au prospect son meilleur moment, sans inventer de créneau.
  disponibilites: '',
  // Prix affichés dans Closing (laissés vides tant que SK Automation ne les a pas fixés).
  prix: { site: '', crm: '', automation: '' },
  // Alertes graves et résumé du soir par e-mail (adresse vide : la boîte d'envoi elle-même).
  alertes: { email: '', parEmail: true, resume: true, appelant: '' },
  // Aperçu envoyé aux prospects (server/apercu.js). base : adresse publique (https://skautomation.fr/apercu), vide tant
  // que le site ne la relaie pas ; actif : les relances et les réponses d'Inès peuvent contenir le lien.
  apercu: { actif: true, base: '' },
};

let current = null;
export function store() {
  if (current) return current;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  current = url && key ? createSupabaseStore({ url, key }) : createMemoryStore(DATA_DIR);
  return current;
}
// Tests : stockage en mémoire, sans fichier.
export const useStore = (s) => { current = s; settingsCache = null; };
export const storeKind = () => store().kind;
export const flush = () => store().flush();

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const domainOfUrl = (u) => {
  try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; }
};
const domainOfEmail = (e) => (e || '').split('@')[1]?.toLowerCase() || null;

// ---------- Réglages ----------
let settingsCache = null;
const merge = (v) => ({
  ...DEFAULT_SETTINGS, ...v,
  sender: { ...DEFAULT_SETTINGS.sender, ...v?.sender },
  hunt: { ...DEFAULT_SETTINGS.hunt, ...v?.hunt },
  dailyHunt: { ...DEFAULT_SETTINGS.dailyHunt, ...v?.dailyHunt },
  prix: { ...DEFAULT_SETTINGS.prix, ...v?.prix },
  alertes: { ...DEFAULT_SETTINGS.alertes, ...v?.alertes },
  apercu: { ...DEFAULT_SETTINGS.apercu, ...v?.apercu },
});
export async function settings() {
  if (settingsCache && Date.now() - settingsCache.at < 3000) return settingsCache.value;
  const value = merge(await store().kvGet('settings'));
  settingsCache = { at: Date.now(), value };
  return value;
}
export async function updateSettings(patch) {
  const s = merge(await store().kvGet('settings'));
  const next = merge({ ...s, ...patch, sender: { ...s.sender, ...patch.sender }, hunt: { ...s.hunt, ...patch.hunt }, dailyHunt: { ...s.dailyHunt, ...patch.dailyHunt }, prix: { ...s.prix, ...patch.prix }, alertes: { ...s.alertes, ...patch.alertes }, apercu: { ...s.apercu, ...patch.apercu } });
  next.apercu.base = String(next.apercu.base || '').trim().replace(/\/+$/, '');
  if (next.apercu.base && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[\w-]+)*$/i.test(next.apercu.base)) throw Object.assign(new Error("L'adresse des aperçus doit commencer par https:// (exemple : https://skautomation.fr/apercu)"), { status: 400 });
  next.dailyCap = Math.max(1, Math.min(80, +next.dailyCap || 40));
  next.relanceCap = Math.max(0, Math.min(120, Number.isFinite(+next.relanceCap) ? Math.round(+next.relanceCap) : 40));
  next.smsDailyCap = Math.max(0, Math.min(100, +next.smsDailyCap || 0));
  next.linkedinDaily = Math.max(1, Math.min(40, +next.linkedinDaily || 15));
  next.budgetIA = Math.max(0, Math.min(2000, Number.isFinite(+next.budgetIA) ? Math.round(+next.budgetIA) : 70));
  await store().kvSet('settings', next);
  settingsCache = { at: Date.now(), value: next };
  return next;
}

// ---------- État (autopilote, chasse) ----------
export const getState = async (key) => (await store().kvGet(key)) || {};
// patch : objet, ou fonction qui reçoit l'état frais (null : rien à changer). Une autre fonction peut écrire au même
// moment (tâche planifiée, worker, écran) : chacune garde ses changements.
export const setState = (key, patch) => store().kvPatch(key, (cur) => {
  const p = typeof patch === 'function' ? patch(cur || {}) : patch;
  return p ? { ...cur, ...p } : null;
}).then((v) => v || {});

// ---------- Prospects ----------
export const listProspects = (f) => store().pList(f);
export const countProspects = (f) => store().pCount(f);
export const getProspect = (id) => store().pGet(id);
export const deleteProspect = (id) => store().pDelete(id);
export const stats = () => store().stats();

export async function addProspect(data) {
  const p = {
    statut: 'a_valider',
    relances: [],
    historique: [{ date: now(), action: 'Ajouté' }],
    date_ajout: now(),
    ...data,
  };
  p.site_domain = p.site ? domainOfUrl(p.site) : null;
  return store().pInsert(p);
}

// patch : objet, ou fonction qui reçoit la fiche fraîche et renvoie ce qui change (null : rien, la fiche revient telle quelle).
export async function updateProspect(id, patch, action = null) {
  const complet = (x) => (x && 'site' in x ? { ...x, site_domain: x.site ? domainOfUrl(x.site) : null } : x);
  const p = await store().pUpdate(id, typeof patch === 'function' ? (cur) => complet(patch(cur)) : complet(patch), { action });
  if (!p) throw Object.assign(new Error('Fiche introuvable'), { status: 404 });
  return p;
}

// Doublon : même SIREN, même site ou même adresse e-mail.
export async function findDuplicate({ siren, site, email }, exceptId = null) {
  const base = { light: true, limit: 1, ...(exceptId ? { not_id: exceptId } : {}) };
  if (siren) { const [p] = await store().pList({ ...base, siren }); if (p) return p; }
  const d = site && domainOfUrl(site);
  if (d && !domainePartage(d)) { const [p] = await store().pList({ ...base, site_domain: d }); if (p) return p; }
  if (email) { const [p] = await store().pList({ ...base, email }); if (p) return p; }
  return null;
}

// SIREN déjà en base parmi une liste.
export async function knownSirens(sirens) {
  const out = new Set();
  for (let i = 0; i < sirens.length; i += 200) {
    const rows = await store().pList({ siren: sirens.slice(i, i + 200), light: true, limit: 1000 });
    for (const r of rows) out.add(r.siren);
  }
  return out;
}

// Un seul message par domaine : on n'écrit pas à deux personnes de la même entreprise. Adresse d'une messagerie grand
// public (Gmail, Orange, AOL…) : c'est l'adresse exacte qui compte (deux sociétés du même artisan, par exemple).
export async function domainAlreadyContacted(email, exceptId) {
  const d = domainOfEmail(email);
  if (!d) return false;
  const meme = FREE_MAIL.test(`@${d}`) ? { email } : { email_domain: d };
  return (await store().pCount({ ...meme, envoye: true, not_id: exceptId })) > 0;
}

// ---------- Liste d'opposition (RGPD) ----------
export const opposition = () => store().oppList();
export async function addOpposition(value) {
  const v = String(value || '').trim().toLowerCase().replace(/^@/, '').replace(/\s/g, '');
  if (v) await store().oppAdd(v);
}
export const removeOpposition = (v) => store().oppRemove(v);
export async function isOpposed(emailOrPhone) {
  const brut = String(emailOrPhone || '').toLowerCase();
  if (!brut.trim()) return false;
  const list = await store().oppList();
  // « Paul <paul@exemple.fr> » ou une adresse décorée : c'est l'adresse à l'intérieur qui compte.
  return [brut.replace(/\s/g, ''), ...adressesNues(brut)].some((e) => list.some((o) => o === e || o === domainOfEmail(e)));
}

// ---------- Corrections et exemples (apprentissage du style) ----------
export const addCorrection = (c) => store().corrAdd(c);
export const corrections = (groupe, limit = 3) => store().corrList(groupe, limit);
export async function winningExamples(groupe, limit = 2) {
  const secteurs = SECTEURS.filter((s) => s.groupe === groupe).map((s) => s.id);
  if (!secteurs.length) return [];
  const rows = await store().pList({ a_repondu: true, secteurs, light: true, limit });
  return rows.filter((p) => p.message).map((p) => ({ objet: p.objet, corps: p.message }));
}

// ---------- Journal & compteurs d'envoi ----------
export async function log(msg, level = 'info') {
  try { await store().logAdd(msg, level); } catch (err) { console.error('journal :', err.message); }
}
export const journal = (limit = 150) => store().logList(limit);
export const pruneJournal = (jours = 90) => store().logPrune(new Date(Date.now() - jours * 86400_000).toISOString());

// Fil d'activité du « Bureau » : chaque agent raconte ce qu'il fait. Ne bloque jamais le travail en cas d'erreur.
export async function activity(agent, msg, level = 'info') {
  try { await store().logAdd(msg, level, agent); } catch (err) { console.error('activité :', err.message); }
}
export const activities = (after = 0, limit = 80) => store().logList(limit, { after, agents: true });
export const sentToday = (canal = 'email') => store().sendGet(today(), canal);
export const countSend = (canal = 'email') => store().sendInc(today(), canal);
// Jours (avant aujourd'hui) où ce compteur a bougé : 'email' (tous les e-mails), 'boite_sk' (la boîte de SK)…
export const sendingDays = (canal = 'email') => store().sendDays(today(), canal);
export const sentOn = (day, canal = 'email') => store().sendGet(day, canal);

// ---------- Coût de l'IA ----------
// Ne bloque jamais le travail : si le compteur est en panne (table absente…), la chasse continue.
let iaPanne = false;
export async function noterIA({ tache = 'autre', modele = '-', appels = 0, entree = 0, sortie = 0, cache = 0, recherches = 0, usd = 0, essais = 0, succes = 0 } = {}) {
  try {
    await store().iaAdd({ jour: today(), tache, modele, appels, entree, sortie, cache, recherches, micro_usd: Math.round(usd * 1e6), essais, succes });
    iaPanne = false;
  } catch (err) {
    if (!iaPanne) console.error('coût de l\'IA non enregistré :', err.message);
    iaPanne = true;
  }
}
// Lignes des derniers jours (jour UTC, comme la console Anthropic).
export const coutsIA = (jours = 62) => store().iaList(new Date(Date.now() - (jours - 1) * 86400_000).toISOString().slice(0, 10));
export const jourIA = () => today();

// ---------- File de travail & verrous ----------
export const addJobs = (items) => store().jobsAdd(items);
export const claimJob = () => store().jobClaim();
export const jobDone = (id, error) => store().jobDone(id, error);
export const jobsPending = (type) => store().jobsPending(type);
// Type d'un travail en attente parmi ceux demandés (null : rien), en une seule question à la base.
export const jobsEnAttente = (types) => store().jobsEnAttente(types);
export const cancelJobs = (type) => store().jobsCancel(type);
// Un verrou n'a pas de propriétaire en base : passé sa durée, une autre fonction a pu le reprendre. On ne libère donc
// que ceux pris ici et encore valables.
const pris = new Map();
export async function lock(name, ttlSec) {
  const ok = await store().lock(name, ttlSec);
  if (ok) pris.set(name, Date.now() + ttlSec * 1000);
  return ok;
}
export async function unlock(name) {
  const fin = pris.get(name);
  pris.delete(name);
  if (fin && Date.now() >= fin) return;
  await store().unlock(name);
}
