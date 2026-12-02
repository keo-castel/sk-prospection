// Autopilote : envoie seul les messages approuvés et les relances, lit les réponses, relance la chasse chaque jour.
// Garde-fous : plafond quotidien avec montée en charge, heures de bureau, délai aléatoire entre deux envois,
// liste d'opposition, un seul contact par entreprise, pause automatique si trop d'e-mails reviennent en erreur.
import * as db from './db.js';
import { sendEmail, smtpConfigured, imapConfigured, checkInbox, fromAddress } from './mailer.js';
import { sendSms, smsConfigured } from './sms.js';
import { relanceDue, relanceText, doitStopper, mobileOf } from './rules.js';
import { validate, runHunt, huntRunning } from './pipeline.js';

const TICK_MS = 30_000;
const INBOX_EVERY_MS = 10 * 60_000;
const state = { running: false, nextAt: null, pausedReason: null, lastAction: null, lastInbox: null, busy: false };
let timer = null;

const today = () => new Date().toISOString().slice(0, 10);
const rand = (a, b) => a + Math.random() * (b - a);

export function emailCap() {
  const s = db.settings();
  return s.warmup ? Math.min(s.dailyCap, 10 + 5 * db.sendingDays()) : s.dailyCap;
}

export function inWindow(now = new Date()) {
  const s = db.settings();
  const day = now.getDay();
  if (s.joursOuvres && (day === 0 || day === 6)) return false;
  const h = now.getHours() + now.getMinutes() / 60;
  return h >= s.activeFrom && h < s.activeTo;
}

export const autopilotState = () => {
  const s = db.settings();
  return {
    ...state,
    dryRun: s.dryRun,
    emailCap: emailCap(),
    sentToday: db.sentToday('email'),
    smsToday: db.sentToday('sms'),
    smsCap: s.smsDailyCap,
    inWindow: inWindow(),
    smtp: smtpConfigured(),
    imap: imapConfigured(),
    sms: s.sms && smsConfigured(),
    from: fromAddress(),
  };
};

export function start() {
  if (!smtpConfigured()) throw Object.assign(new Error("Configure d'abord la boîte d'envoi (SMTP) dans .env"), { status: 400 });
  state.running = true;
  state.pausedReason = null;
  state.nextAt ||= Date.now();
  db.updateSettings({ autopilotOn: true });
  db.log(`Autopilote démarré${db.settings().dryRun ? ' (mode test : les e-mails arrivent dans ta propre boîte)' : ''}`);
}

export function stop(reason = null) {
  state.running = false;
  state.pausedReason = reason;
  db.updateSettings({ autopilotOn: false });
  db.log(reason ? `Autopilote en pause : ${reason}` : 'Autopilote arrêté', reason ? 'error' : 'info');
}

// ---------- Envois ----------

const senderName = () => {
  const s = db.settings().sender;
  return [s.nom, s.societe].filter(Boolean).join(' · ');
};

// Premier message (e-mail ou SMS). force : envoi manuel immédiat (hors plages et délais, mais jamais hors règles).
export async function sendFirst(p, { force = false } = {}) {
  const s = db.settings();
  const validation = validate(p);
  if (!validation.ok) {
    db.updateProspect(p.id, { statut: 'a_valider', validation }, `Renvoyé en relecture : ${validation.errors[0]}`);
    throw new Error(`Message non conforme : ${validation.errors.join(' ; ')}`);
  }
  if (p.canal === 'sms') {
    const to = mobileOf(p);
    if (db.isOpposed(to)) throw new Error('Numéro dans la liste d\'opposition');
    if (s.dryRun && !force) {
      db.updateProspect(p.id, { test_at: new Date().toISOString() }, 'SMS simulé (mode test)');
      db.log(`[TEST] SMS pour ${p.nom} (${to}) : ${p.sms}`);
      return { test: true };
    }
    const r = await sendSms({ to, content: p.sms });
    db.countSend('sms');
    db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString(), message_id: r.messageId }, `SMS envoyé à ${to}`);
    db.log(`SMS envoyé à ${p.nom} (${to})`);
    return r;
  }
  if (db.isOpposed(p.email)) {
    db.updateProspect(p.id, { statut: 'stop' }, "Adresse dans la liste d'opposition");
    throw new Error("Adresse dans la liste d'opposition");
  }
  if (db.domainAlreadyContacted(p.email, p.id)) {
    db.updateProspect(p.id, { statut: 'ecarte', raison_ecart: 'Entreprise déjà contactée (même domaine)' }, 'Écarté : domaine déjà contacté');
    throw new Error('Une autre adresse de cette entreprise a déjà été contactée');
  }
  if (s.dryRun && !force) {
    await sendEmail({ to: fromAddress(), subject: `[TEST → ${p.email}] ${p.objet}`, text: p.message, senderName: senderName() });
    db.updateProspect(p.id, { test_at: new Date().toISOString() }, 'E-mail de test envoyé dans ta boîte');
    db.log(`[TEST] E-mail pour ${p.nom} envoyé dans ta boîte (${p.email} n'a rien reçu)`);
    return { test: true };
  }
  const r = await sendEmail({ to: p.email, subject: p.objet, text: p.message, senderName: senderName() });
  db.countSend('email');
  db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString(), message_id: r.messageId }, `E-mail envoyé à ${p.email}`);
  db.log(`E-mail envoyé à ${p.nom} (${p.email})`);
  return r;
}

export async function sendRelance(p) {
  const n = relanceDue(p) || (p.relances || []).length + 1;
  const s = db.settings();
  const text = relanceText(p, n, s.sender);
  if (db.isOpposed(p.email)) {
    db.updateProspect(p.id, { statut: 'stop' }, "Relance annulée : liste d'opposition");
    return null;
  }
  if (s.dryRun) {
    await sendEmail({ to: fromAddress(), subject: `[TEST relance ${n} → ${p.email}] Re: ${p.objet}`, text, senderName: senderName() });
    db.updateProspect(p.id, { test_at: new Date().toISOString() }, `Relance ${n} de test`);
    return { test: true };
  }
  const r = await sendEmail({ to: p.email, subject: `Re: ${p.objet}`, text, inReplyTo: p.message_id, senderName: senderName() });
  db.countSend('email');
  db.updateProspect(p.id, { statut: 'relance', relances: [...(p.relances || []), { date: new Date().toISOString(), message_id: r.messageId, texte: text }] }, `Relance ${n} envoyée`);
  db.log(`Relance ${n} envoyée à ${p.nom}`);
  return r;
}

const recentlyTested = (p) => p.test_at && Date.now() - new Date(p.test_at) < 20 * 3600_000;

// Prochaine action : relances dues d'abord (elles ont plus de chances d'aboutir), puis premiers e-mails, puis SMS.
export function nextAction() {
  const s = db.settings();
  const list = db.prospects();
  const emailRoom = db.sentToday('email') < emailCap();
  if (emailRoom && s.autoRelance) {
    const r = list.find((p) => relanceDue(p) && p.email && !recentlyTested(p));
    if (r) return { type: 'relance', p: r };
  }
  // Les meilleurs scores partent en premier.
  const approved = list.filter((p) => p.statut === 'approuve' && !recentlyTested(p)).sort((a, b) => (b.score || 0) - (a.score || 0));
  if (emailRoom) {
    const e = approved.find((p) => p.canal === 'email');
    if (e) return { type: 'email', p: e };
  }
  if (s.sms && smsConfigured() && db.sentToday('sms') < s.smsDailyCap) {
    const m = approved.find((p) => p.canal === 'sms');
    if (m) return { type: 'sms', p: m };
  }
  return null;
}

// ---------- Boîte de réception ----------
export async function syncInbox() {
  if (!imapConfigured()) return { replies: 0, bounces: 0 };
  const watched = db.prospects().filter((p) => ['envoye', 'relance'].includes(p.statut) && p.email && p.date_envoi && p.canal !== 'sms');
  const { replies, bounces } = await checkInbox(watched);
  for (const r of replies) {
    const p = db.getProspect(r.id);
    if (r.stop) {
      db.addOpposition(p.email);
      db.updateProspect(r.id, { statut: 'stop', a_repondu: true, date_reponse: new Date().toISOString(), reponse_extrait: r.extrait }, 'A demandé à ne plus être contacté');
    } else {
      db.updateProspect(r.id, { statut: 'repondu', a_repondu: true, date_reponse: new Date().toISOString(), reponse_extrait: r.extrait }, 'A répondu');
    }
    db.log(`Réponse de ${p.nom}${r.stop ? ' (stop)' : ''}`);
  }
  for (const id of bounces) {
    db.updateProspect(id, { statut: 'erreur', erreur: 'E-mail non distribué (adresse invalide)', bounce: true }, 'E-mail revenu en erreur');
  }
  state.lastInbox = new Date().toISOString();
  // Trop d'adresses invalides abîme la réputation de la boîte : pause.
  const lastSent = db.prospects().filter((p) => p.date_envoi && p.canal !== 'sms').sort((a, b) => new Date(b.date_envoi) - new Date(a.date_envoi)).slice(0, 20);
  const rate = lastSent.length ? lastSent.filter((p) => p.bounce).length / lastSent.length : 0;
  if (state.running && lastSent.length >= 10 && rate > db.settings().maxBounceRate) {
    stop(`${Math.round(rate * 100)} % des derniers e-mails sont revenus en erreur : vérifie la qualité des adresses avant de reprendre`);
  }
  return { replies: replies.length, bounces: bounces.length };
}

// ---------- Boucle ----------
async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    const s = db.settings();
    const now = new Date();
    // Chasse quotidienne, une fois secteurs et zones choisis dans l'onglet Chasse (même autopilote arrêté : la file se remplit, rien ne part sans autopilote).
    if (s.dailyHunt.enabled && s.huntConfigured && now.getHours() >= s.dailyHunt.hour && s.lastHuntDate !== today() && !huntRunning() && (!s.joursOuvres || ![0, 6].includes(now.getDay()))) {
      db.updateSettings({ lastHuntDate: today() });
      runHunt({}).catch((err) => db.log(`Chasse quotidienne : ${err.message}`, 'error'));
    }
    for (const p of db.prospects()) if (doitStopper(p)) db.updateProspect(p.id, { statut: 'stop' }, 'Sans réponse après 2 relances');
    if (imapConfigured() && (!state.lastInbox || Date.now() - new Date(state.lastInbox) > INBOX_EVERY_MS)) {
      await syncInbox().catch((err) => db.log(`Lecture des réponses impossible : ${err.message}`, 'error'));
    }
    if (!state.running || !inWindow(now) || Date.now() < (state.nextAt || 0)) return;
    const action = nextAction();
    if (!action) return;
    try {
      if (action.type === 'relance') await sendRelance(action.p);
      else await sendFirst(action.p);
      state.lastAction = { date: new Date().toISOString(), type: action.type, nom: action.p.nom };
    } catch (err) {
      db.log(`${action.p.nom} : ${err.message}`, 'error');
      if (/auth|login|credentials|535|534/i.test(err.message)) stop(`la boîte d'envoi refuse la connexion (${err.message})`);
      else if (!/non conforme|opposition|déjà été contactée/.test(err.message)) db.updateProspect(action.p.id, { statut: 'erreur', erreur: err.message }, `Erreur d'envoi : ${err.message}`);
    }
    state.nextAt = Date.now() + rand(s.minDelayMin, s.maxDelayMin) * 60_000;
  } finally {
    state.busy = false;
  }
}

export function initAutopilot() {
  if (db.settings().autopilotOn && smtpConfigured()) {
    state.running = true;
    state.nextAt = Date.now() + 60_000;
    db.log('Autopilote relancé au démarrage');
  }
  timer = setInterval(() => tick().catch((err) => console.error(err)), TICK_MS);
  setTimeout(() => tick().catch((err) => console.error(err)), 3000);
}

export const stopTimer = () => clearInterval(timer);
