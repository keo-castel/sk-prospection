// Base locale en fichier JSON (data/db.json), écrite de façon atomique.
// À sauvegarder de temps en temps : c'est tout l'historique de prospection.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SENDER } from './rules.js';
import { TRANCHES_DEFAUT } from './sectors.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.SKP_DATA_DIR || path.resolve(here, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

export const STATUTS = ['a_valider', 'a_appeler', 'approuve', 'envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop', 'ecarte', 'erreur'];

export const DEFAULT_SETTINGS = {
  sender: DEFAULT_SENDER,
  // Envoi automatique : les messages qui passent le validateur partent seuls, relances comprises.
  dryRun: false,
  autoApprove: true,
  autoRelance: true,
  // Montée en charge (délivrabilité) : 10 e-mails le premier jour d'envoi, +5 par jour, jusqu'à dailyCap.
  warmup: true,
  dailyCap: 40,
  minDelayMin: 3,
  maxDelayMin: 8,
  activeFrom: 9,
  activeTo: 18,
  joursOuvres: true,
  // SMS (Brevo) pour les entreprises sans e-mail mais avec un portable. Désactivé tant que BREVO_API_KEY manque.
  sms: false,
  smsDailyCap: 20,
  // LinkedIn (semi-automatique) : invitations à envoyer par jour (rester sous ~100 par semaine).
  linkedinDaily: 15,
  // Sécurité : pause automatique si trop d'e-mails reviennent en erreur (adresse inexistante).
  maxBounceRate: 0.15,
  // Chasse
  minScore: 30,
  hunt: { secteurs: ['maconnerie', 'electricite', 'plomberie', 'agence_immo'], zones: ['76'], tranches: TRANCHES_DEFAUT, max: 25 },
  dailyHunt: { enabled: true, hour: 8 },
  // Prix affichés dans Closing (laissés vides tant que SK Automation ne les a pas fixés).
  prix: { site: '', crm: '', automation: '' },
};

let cache = null;

function load() {
  if (cache) return cache;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    cache = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } else {
    cache = { prospects: [], settings: {}, opposition: [], corrections: [], journal: [], envois: {} };
  }
  cache.settings = { ...DEFAULT_SETTINGS, ...cache.settings, sender: { ...DEFAULT_SETTINGS.sender, ...cache.settings?.sender }, hunt: { ...DEFAULT_SETTINGS.hunt, ...cache.settings?.hunt }, dailyHunt: { ...DEFAULT_SETTINGS.dailyHunt, ...cache.settings?.dailyHunt }, prix: { ...DEFAULT_SETTINGS.prix, ...cache.settings?.prix } };
  for (const k of ['prospects', 'opposition', 'corrections', 'journal']) cache[k] ||= [];
  cache.envois ||= {};
  return cache;
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 50);
}
export function flush() {
  clearTimeout(saveTimer);
  if (!cache) return;
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 1));
  fs.renameSync(tmp, DB_FILE);
}
process.on('exit', flush);

const now = () => new Date().toISOString();

// ---------- Prospects ----------
export const prospects = () => load().prospects;
export const getProspect = (id) => load().prospects.find((p) => p.id === id) || null;

const domainOfEmail = (e) => (e || '').split('@')[1]?.toLowerCase() || null;
const domainOfUrl = (u) => {
  try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; }
};

// Doublon : même SIREN, même site ou même adresse e-mail.
export function findDuplicate({ siren, site, email }, exceptId = null) {
  const d = site && domainOfUrl(site);
  return load().prospects.find((p) => p.id !== exceptId && (
    (siren && p.siren === siren)
    || (d && p.site && domainOfUrl(p.site) === d)
    || (email && p.email && p.email.toLowerCase() === email.toLowerCase())
  )) || null;
}

export const knownSirens = () => new Set(load().prospects.map((p) => p.siren).filter(Boolean));

export function addProspect(data) {
  const p = {
    id: crypto.randomUUID(),
    statut: 'a_valider',
    relances: [],
    historique: [{ date: now(), action: 'Ajouté' }],
    date_ajout: now(),
    ...data,
  };
  load().prospects.unshift(p);
  save();
  return p;
}

export function updateProspect(id, patch, action = null) {
  const p = getProspect(id);
  if (!p) throw Object.assign(new Error('Fiche introuvable'), { status: 404 });
  Object.assign(p, patch);
  if (action) p.historique = [...(p.historique || []), { date: now(), action }].slice(-50);
  save();
  return p;
}

export function deleteProspect(id) {
  const db = load();
  db.prospects = db.prospects.filter((p) => p.id !== id);
  save();
}

// Un seul message par domaine : on n'écrit pas à deux personnes de la même entreprise.
export function domainAlreadyContacted(email, exceptId) {
  const d = domainOfEmail(email);
  if (!d || /^(gmail|hotmail|outlook|yahoo|orange|wanadoo|free|sfr|laposte|icloud)\./.test(d)) return false;
  return load().prospects.some((p) => p.id !== exceptId && p.date_envoi && domainOfEmail(p.email) === d);
}

// ---------- Réglages ----------
export const settings = () => load().settings;
export function updateSettings(patch) {
  const db = load();
  const s = db.settings;
  db.settings = {
    ...s, ...patch,
    sender: { ...s.sender, ...patch.sender },
    hunt: { ...s.hunt, ...patch.hunt },
    dailyHunt: { ...s.dailyHunt, ...patch.dailyHunt },
    prix: { ...s.prix, ...patch.prix },
  };
  db.settings.dailyCap = Math.max(1, Math.min(80, +db.settings.dailyCap || 40));
  db.settings.smsDailyCap = Math.max(0, Math.min(100, +db.settings.smsDailyCap || 0));
  save();
  return db.settings;
}

// ---------- Liste d'opposition (RGPD) ----------
export const opposition = () => load().opposition;
export function addOpposition(value) {
  const v = String(value || '').trim().toLowerCase().replace(/^@/, '');
  if (!v) return;
  const db = load();
  if (!db.opposition.includes(v)) db.opposition.push(v);
  save();
}
export function removeOpposition(value) {
  const db = load();
  db.opposition = db.opposition.filter((o) => o !== value);
  save();
}
export const isOpposed = (email) => {
  const e = (email || '').toLowerCase();
  return !!e && load().opposition.some((o) => o === e || o === domainOfEmail(e));
};

// ---------- Corrections (apprentissage du style) ----------
export function addCorrection(c) {
  const db = load();
  db.corrections.unshift({ date: now(), ...c });
  db.corrections = db.corrections.slice(0, 200);
  save();
}
export const corrections = (groupe, limit = 3) => load().corrections.filter((c) => !groupe || c.groupe === groupe).slice(0, limit);

// Messages qui ont obtenu une réponse : les meilleurs exemples pour l'IA.
export const winningExamples = (groupe, secteurOf, limit = 2) => load().prospects
  .filter((p) => p.a_repondu && p.message && secteurOf(p.secteur)?.groupe === groupe)
  .slice(0, limit)
  .map((p) => ({ objet: p.objet, corps: p.message }));

// ---------- Journal & compteurs d'envoi ----------
export function log(msg, level = 'info') {
  const db = load();
  db.journal.unshift({ date: now(), msg, level });
  db.journal = db.journal.slice(0, 300);
  save();
}
export const journal = () => load().journal;

const today = () => new Date().toISOString().slice(0, 10);
// Compteurs par jour et par canal : envois[date] = { email, sms }.
const dayCount = (d) => {
  const v = load().envois[d];
  return typeof v === 'number' ? { email: v, sms: 0 } : { email: 0, sms: 0, ...v };
};
export const sentToday = (canal = 'email') => dayCount(today())[canal] || 0;
export function countSend(canal = 'email') {
  const db = load();
  const c = dayCount(today());
  c[canal] = (c[canal] || 0) + 1;
  db.envois[today()] = c;
  save();
}
// Nombre de jours où des e-mails sont déjà partis (pour la montée en charge).
export const sendingDays = () => Object.entries(load().envois).filter(([d, v]) => d !== today() && (typeof v === 'number' ? v : v.email) > 0).length;
