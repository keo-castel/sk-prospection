// Autopilote : envoie seul les messages approuvés et les relances, lit les réponses, relance la chasse chaque jour.
// Fonctionne par « tours » (tick) : toutes les 5 minutes sur Netlify (tâche planifiée), toutes les 30 secondes en local.
// Garde-fous : plafond quotidien avec montée en charge, heures de bureau (heure de Paris), délai aléatoire entre deux envois,
// liste d'opposition, un seul contact par entreprise, pause automatique si trop d'e-mails reviennent en erreur.
import * as db from './db.js';
import { sendEmail, smtpConfigured, imapConfigured, checkInbox, fromAddress, boiteDe, boiteSk, boitesEnvoi } from './mailer.js';
import { sendSms, smsConfigured } from './sms.js';
import { relanceDue, relanceText, doitStopper, mobileOf, resigner, callScript, RELANCE_JOURS, STOP_APRES_JOURS } from './rules.js';
import { validate, signatureAJour, startHunt, processJobs } from './pipeline.js';
import { verificationActive, verifierEmail, adresseSure } from './verif-email.js';
import { facturationMensuelle } from './gestion.js';
import { ronde } from './supervision.js';
import { traiterReponses } from './ines.js';
import { demanderEtude } from './marche.js';
import { aiInfo } from './ai/providers.js';
import { resumeCouts } from './ai/couts.js';
import { domaineRecoitMails, domaineEmail, adresseHorsEntreprise, RAISONS_HORS_ENTREPRISE } from './adresses.js';
import { siteDouteux } from './correspondance.js';
import { lienPourEmail } from './apercu.js';
import { localParts, jourFerie, jourOuvre, lundiDe } from './calendrier.js';
import { listeDuMatin } from './telephone.js';
import { suivreRdv } from './rdv.js';
export { localParts, jourFerie };

const INBOX_EVERY_MS = 15 * 60_000;
const rand = (a, b) => a + Math.random() * (b - a);

export function inWindow(s, now = new Date()) {
  const { weekday, hour, ymd } = localParts(now, s.timezone);
  if (s.joursOuvres && (weekday === 0 || weekday === 6 || jourFerie(ymd))) return false;
  return hour >= s.activeFrom && hour < s.activeTo;
}

// Plafonds du jour, séparés : les nouveaux e-mails (dailyCap, avec la montée en charge si elle est activée) et
// les relances (relanceCap). Les relances n'entament plus la place des nouvelles conversations.
export async function emailCap(s) {
  return s.warmup ? Math.min(s.dailyCap, 10 + 5 * (await db.sendingDays())) : s.dailyCap;
}
export const relanceCap = (s) => (s.autoRelance ? Math.max(0, Math.round(+(s.relanceCap ?? 40))) : 0);

// Boîte neuve : une adresse qui écrit d'un coup des dizaines d'inconnus finit vite dans les indésirables. La boîte
// de SK commence à 10 e-mails par jour (nouveaux et relances ensemble), puis +2 à chaque jour d'envoi. Les deux
// plafonds ci-dessus s'appliquent en plus.
export const RAMPE_SK = { depart: 10, pas: 2 };
export async function rampeSk() {
  if (!boiteSk()) return { active: false, plafond: Infinity, envoyes: 0, place: Infinity };
  const [envoyes, jours] = await Promise.all([db.sentToday('boite_sk'), db.sendingDays('boite_sk')]);
  const plafond = RAMPE_SK.depart + RAMPE_SK.pas * jours;
  return { active: true, plafond, envoyes, place: Math.max(0, plafond - envoyes) };
}
// Compteurs du jour : les relances sont les e-mails partis qui ne sont pas des premiers messages.
export async function envoisDuJour() {
  const [email, premiers] = await Promise.all([db.sentToday('email'), db.sentToday('premier')]);
  return { total: email, premiers, relances: Math.max(0, email - premiers) };
}

// File d'attente des premiers e-mails : combien de jours d'envoi représente-t-elle ?
export const JOURS_DE_FILE = 5;
export async function fileAttente(s) {
  const [enAttente, cap, rampe] = await Promise.all([db.countProspects({ statut: 'approuve' }), emailCap(s), rampeSk()]);
  // Pendant la montée en charge de la boîte de SK, elle limite aussi les nouveaux messages du jour.
  const parJour = Math.max(1, Math.round(Math.min(cap, rampe.plafond)));
  return { enAttente, parJour, jours: Math.ceil(enAttente / parJour), pleine: s.dailyHunt.adaptee !== false && enAttente >= parJour * JOURS_DE_FILE };
}

// Budget de l'IA du mois (Réglages) : la chasse, qui fait l'essentiel de la facture (recherche du site, rédaction,
// relecture), se règle pour ne pas le dépasser. 10 % restent pour le reste (réponses d'Inès, cahiers, posts…).
// Coût d'une entreprise chassée : mesuré sur le mois dès 30 entreprises, 5 centimes avant.
export const COUT_FICHE_DEFAUT = 0.05;
export const CHASSE_MIN = 5;
const RESERVE_BUDGET = 0.1;
const TACHES_CHASSE = ['site', 'message', 'relecture'];

// Jours de chasse restant dans le mois, aujourd'hui compris (jours ouvrés si l'option est cochée).
export function joursRestants(now, s) {
  const [y, m, d] = localParts(now, s.timezone).ymd.split('-').map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let j = d; j <= fin; j++) {
    const wd = new Date(Date.UTC(y, m - 1, j)).getUTCDay();
    if (!s.joursOuvres || (wd !== 0 && wd !== 6)) n++;
  }
  return Math.max(1, n);
}

export async function budgetChasse(s, now = new Date()) {
  const budget = Math.max(0, +s.budgetIA || 0);
  if (!budget) return null;
  const jour = now.toISOString().slice(0, 10);
  const rows = (await db.coutsIA(40)).filter((r) => String(r.jour).slice(0, 7) === jour.slice(0, 7));
  const mois = resumeCouts(rows, jour).mois;
  const somme = (pred, k) => rows.filter(pred).reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const fiches = somme((r) => r.tache === 'chasse', 'essais');
  const mesure = fiches >= 30;
  const coutFiche = mesure ? Math.min(0.5, Math.max(0.005, somme((r) => TACHES_CHASSE.includes(r.tache), 'micro_usd') / 1e6 / fiches)) : COUT_FICHE_DEFAUT;
  const jours = joursRestants(now, s);
  const disponible = Math.max(0, budget * (1 - RESERVE_BUDGET) - mois);
  return { budget, mois, jours, coutFiche, mesure, fichesParJour: Math.floor(disponible / jours / coutFiche) };
}

// Taille de la chasse du jour : de quoi garder environ une semaine d'envois d'avance, pas plus (à peu près une
// entreprise chassée sur trois donne un message à envoyer), et dans le budget de l'IA du mois.
// 0 : file pleine ou budget épuisé, on ne chasse pas aujourd'hui.
export async function tailleChasse(s, budget = null) {
  const regle = Math.max(1, +s.hunt.max || 1);
  let taille = regle;
  if (s.dailyHunt.adaptee !== false) {
    const f = await fileAttente(s);
    const manque = f.parJour * JOURS_DE_FILE - f.enAttente;
    taille = manque <= 0 ? 0 : Math.min(regle, Math.max(10, manque * 3));
  }
  if (budget && taille > 0) taille = budget.fichesParJour < CHASSE_MIN ? 0 : Math.min(taille, budget.fichesParJour);
  return taille;
}
const enDollars = (v) => `${(v || 0).toFixed(2).replace('.', ',')} $`;

export async function autopilotState() {
  const s = await db.settings();
  const [st, cap, jour, smsToday, file, rampe] = await Promise.all([db.getState('autopilot'), emailCap(s), envoisDuJour(), db.sentToday('sms'), fileAttente(s), rampeSk()]);
  return {
    file,
    running: !!st.running,
    nextAt: st.nextAt || null,
    pausedReason: st.pausedReason || null,
    lastAction: st.lastAction || null,
    lastInbox: st.lastInbox || null,
    dryRun: s.dryRun,
    emailCap: cap,
    relanceCap: relanceCap(s),
    sentToday: jour.total,
    premiersToday: jour.premiers,
    relancesToday: jour.relances,
    // Boîtes branchées : la première sert aux nouvelles conversations ; la boîte d'origine finit les siennes.
    boites: boitesEnvoi().map((b) => ({ boite: b, adresse: fromAddress(b), nouvelles: b === (boiteSk() ? 'sk' : 'origine') })),
    rampeSk: rampe.active ? { plafond: rampe.plafond, envoyes: rampe.envoyes } : null,
    lectureKo: st.lectureKo || [],
    smsToday,
    smsCap: s.smsDailyCap,
    inWindow: inWindow(s),
    smtp: smtpConfigured(),
    imap: imapConfigured(),
    sms: s.sms && smsConfigured(),
    from: fromAddress(),
    storage: db.storeKind(),
  };
}

export async function start() {
  if (!smtpConfigured()) throw Object.assign(new Error("Configure d'abord la boîte d'envoi (SMTP_HOST, SMTP_USER, SMTP_PASS)"), { status: 400 });
  // repriseAt : les e-mails revenus avant la reprise ne peuvent plus remettre en pause (voir syncInbox).
  await db.setState('autopilot', { running: true, pausedReason: null, nextAt: Date.now(), pannes: 0, repriseAt: new Date().toISOString() });
  await db.log(`Autopilote démarré${(await db.settings()).dryRun ? ' (mode test : les e-mails arrivent dans ta propre boîte)' : ''}`);
}

export async function stop(reason = null) {
  await db.setState('autopilot', { running: false, pausedReason: reason });
  await db.log(reason ? `Autopilote en pause : ${reason}` : 'Autopilote arrêté', reason ? 'error' : 'info');
}

// ---------- Envois ----------
const senderName = (s) => [s.sender.nom, s.sender.societe].filter(Boolean).join(' · ');

// Premier message (e-mail ou SMS). force : envoi manuel immédiat (hors plages et délais, mais jamais hors règles,
// et jamais hors mode test : en mode test, aucun prospect ne reçoit rien, même avec « Envoyer maintenant »).
export async function sendFirst(p, opts = {}) {
  // Un seul envoi à la fois par fiche : « Envoyer maintenant » et un tour d'autopilote au même instant
  // (ou deux appuis rapprochés) ne peuvent pas faire partir deux fois le même message.
  if (!(await db.lock(`envoi:${p.id}`, 120))) throw new Error("Déjà envoyé ou en cours d'envoi : rien ne part");
  try { return await premierEnvoi(p, opts); } finally { await db.unlock(`envoi:${p.id}`); }
}

// Vérifie l'adresse du premier e-mail (une seule fois par adresse : le résultat est gardé sur la fiche).
// Renvoie la fiche (éventuellement avec une autre adresse du site, vérifiée), ou 'abandon' si aucune adresse ne tient
// (la fiche passe alors dans « À appeler », sans que rien ne parte et sans compter comme un e-mail revenu).
// Service indisponible (crédits épuisés, panne) : l'e-mail part comme avant, et le journal le signale.
async function adresseVerifiee(p) {
  if (!verificationActive()) return null;
  const ko = [...new Set((p.emails_ko || []).map((e) => String(e).toLowerCase()))];
  const candidates = [p.email, ...(p.emails || [])].filter((e, i, a) => e && a.findIndex((x) => String(x).toLowerCase() === String(e).toLowerCase()) === i)
    .filter((e) => !ko.includes(String(e).toLowerCase()) && (e === p.email || !adresseHorsEntreprise(e)));
  const log = (m) => db.log(m, 'warn');
  for (const email of candidates.slice(0, 3)) {
    // Adresse sûre (boîte perso, prénom.nom@) : pas de vérification, on garde le quota gratuit pour les autres.
    if (adresseSure(email)) return email === p.email ? null : db.updateProspect(p.id, { email, emails_ko: ko }, `Adresse ${p.email} invalide : nouvel essai avec ${email}`);
    let v = p.email_verif?.email === String(email).toLowerCase() ? p.email_verif : null;
    if (!v) {
      v = await verifierEmail(email, { log });
      // Aucun service disponible (quotas du mois épuisés, panne) : l'e-mail part comme avant.
      if (!v) return email === p.email ? null : db.updateProspect(p.id, { email, emails_ko: ko }, `Adresse ${p.email} invalide : nouvel essai avec ${email} (non vérifiée)`);
    }
    if (v.verdict !== 'invalide') {
      if (email === p.email && p.email_verif?.at === v.at) return null;
      return db.updateProspect(p.id, { email, email_verif: v, emails_ko: ko },
        email === p.email ? `Adresse vérifiée avant envoi (${v.resultat})` : `Adresse ${p.email} invalide : nouvel essai avec ${email}, vérifiée (${v.resultat})`);
    }
    ko.push(String(email).toLowerCase());
    await db.activity('facteur', `${p.nom} : ${email} n'existe plus, je ne l'écris pas`);
  }
  await versLeTelephone(p, 'Adresse e-mail invalide (vérifiée avant envoi, rien n\'est parti)', { emails_ko: ko, email_verif: { email: String(p.email).toLowerCase(), resultat: 'invalid', verdict: 'invalide', at: new Date().toISOString() } });
  return 'abandon';
}

async function premierEnvoi(p, { force = false } = {}) {
  const s = await db.settings();
  // La fiche est relue à l'instant : un écran resté ouvert ou une réponse tardive ne doit jamais faire repartir
  // un message déjà envoyé (ni écrire à quelqu'un qui a répondu, refusé, ou été écarté entre-temps).
  p = await db.getProspect(p.id);
  if (!p) throw new Error('Déjà envoyé ou fiche supprimée : rien ne part');
  if (p.date_envoi && ['approuve', 'a_valider'].includes(p.statut)) {
    // Fiche remise en file alors que son message est déjà parti : on la sort de la file, sinon elle la bloquerait.
    await db.updateProspect(p.id, { statut: (p.relances || []).length ? 'relance' : 'envoye' }, 'Déjà envoyé : sorti de la file');
  }
  if (p.date_envoi || !['approuve', 'a_valider'].includes(p.statut)) throw new Error('Déjà envoyé ou plus en attente : rien ne part');
  p = await signatureAJour(p);
  const validation = await validate(p);
  if (!validation.ok) {
    await db.updateProspect(p.id, { statut: 'a_valider', validation }, `Renvoyé en relecture : ${validation.errors[0]}`);
    throw new Error(`Message non conforme : ${validation.errors.join(' ; ')}`);
  }
  if (p.canal === 'sms') {
    const to = mobileOf(p);
    if (await db.isOpposed(to)) throw new Error("Numéro dans la liste d'opposition");
    if (s.dryRun) {
      await db.updateProspect(p.id, { test_at: new Date().toISOString() }, 'SMS simulé (mode test)');
      await db.log(`[TEST] SMS pour ${p.nom} (${to}) : ${p.sms}`);
      return { test: true };
    }
    const r = await sendSms({ to, content: p.sms });
    await db.countSend('sms');
    await db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString(), message_id: r.messageId }, `SMS envoyé à ${to}`);
    await db.log(`SMS envoyé à ${p.nom} (${to})`);
    await db.activity('facteur', `SMS envoyé à ${p.nom} 📱`);
    return r;
  }
  if (await db.isOpposed(p.email)) {
    await db.updateProspect(p.id, { statut: 'stop' }, "Adresse dans la liste d'opposition");
    throw new Error("Adresse dans la liste d'opposition");
  }
  if (await db.domainAlreadyContacted(p.email, p.id)) {
    await db.updateProspect(p.id, { statut: 'ecarte', raison_ecart: 'Entreprise déjà contactée (même domaine)' }, 'Écarté : domaine déjà contacté');
    throw new Error('Une autre adresse de cette entreprise a déjà été contactée');
  }
  // Dernier contrôle avant d'écrire : un domaine qui ne reçoit pas d'e-mails ferait revenir le message en erreur
  // (et abîmerait la réputation de la boîte). La fiche repart en relecture avec la raison.
  if ((await domaineRecoitMails(domaineEmail(p.email))) === false) {
    const raison = `Adresse invalide : le domaine ${domaineEmail(p.email)} n'existe pas ou ne reçoit pas d'e-mails (corriger l'adresse ou passer en « À appeler »)`;
    await db.updateProspect(p.id, { statut: 'a_valider', validation: { ...validation, ok: false, errors: [raison, ...validation.errors] } }, `Envoi annulé : ${p.email} ne peut pas recevoir d'e-mails`);
    throw new Error(raison);
  }
  if (s.dryRun) {
    await sendEmail({ to: fromAddress(), subject: `[TEST → ${p.email}] ${p.objet}`, text: p.message, senderName: senderName(s) });
    await db.updateProspect(p.id, { test_at: new Date().toISOString() }, 'E-mail de test envoyé dans ta boîte');
    await db.log(`[TEST] E-mail pour ${p.nom} envoyé dans ta boîte (${p.email} n'a rien reçu)`);
    await db.activity('facteur', `Mode test : e-mail pour ${p.nom} déposé dans ta boîte`);
    return { test: true };
  }
  // Adresse vérifiée juste avant d'écrire : une adresse morte ne part pas (autre adresse du site, sinon téléphone).
  const verif = await adresseVerifiee(p);
  if (verif === 'abandon') return { verifie: 'invalide' };
  if (verif) p = verif;
  const r = await sendEmail({ to: p.email, subject: p.objet, text: p.message, senderName: senderName(s), boite: boiteDe(p) });
  await db.countSend('email');
  await db.countSend('premier');
  if (r.boite === 'sk') await db.countSend('boite_sk');
  // La boîte du premier e-mail est retenue : relances et réponses partiront d'elle, dans le même fil.
  await db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString(), message_id: r.messageId, boite: r.boite }, `E-mail envoyé à ${p.email}`);
  await db.log(`E-mail envoyé à ${p.nom} (${p.email})`);
  await db.activity('facteur', `E-mail envoyé à ${p.nom} ✉️`);
  return r;
}

// Test de délivrabilité : le vrai premier message d'une fiche (objet, texte, signature à jour, nom d'expéditeur)
// envoyé à une adresse de ton choix, par exemple celle que donne mail-tester.com. La fiche n'est pas modifiée
// et le prospect ne reçoit rien. On prend en priorité le prochain message de la file.
export async function envoyerExemple(to) {
  const s = await db.settings();
  let exemple = null;
  for (const statut of ['approuve', 'a_valider', 'envoye', 'relance']) {
    const fiches = await db.listProspects({ statut, order: 'score', limit: 50 });
    exemple = fiches.find((p) => p.canal !== 'sms' && p.objet && p.message);
    if (exemple) break;
  }
  if (!exemple) throw Object.assign(new Error("Aucun message rédigé à prendre en exemple : lance d'abord une chasse"), { status: 409 });
  await sendEmail({ to, subject: exemple.objet, text: resigner(exemple.message, s.sender), senderName: senderName(s) });
  await db.log(`Test de délivrabilité : le message de ${exemple.nom} envoyé en exemple à ${to} (la fiche n'a pas bougé)`);
  return { ok: true, to, objet: exemple.objet, nom: exemple.nom };
}

export async function sendRelance(p) {
  if (!(await db.lock(`envoi:${p.id}`, 120))) return null;
  try { return await relancer(p); } finally { await db.unlock(`envoi:${p.id}`); }
}

async function relancer(p) {
  const s = await db.settings();
  // Fiche relue à l'instant : pas de relance après une réponse, ni deux relances coup sur coup.
  p = await db.getProspect(p.id);
  if (!p || p.a_repondu || !['envoye', 'relance'].includes(p.statut)) return null;
  const derniere = (p.relances || []).at(-1)?.date;
  if (derniere && Date.now() - new Date(derniere) < 3600_000) return null;
  // Premier message parti à l'adresse d'un site qui n'était sans doute pas celui de l'entreprise : on n'insiste pas,
  // mais on ne tranche pas non plus à ta place. La conversation reste ouverte (une réponse sera lue) et la fiche
  // te demande de confirmer le site ou de l'écarter. Adresse saisie à la main ou notée à l'appel : le destinataire
  // est le bon quel que soit le site, la relance part.
  if (p.relance_suspendue) return null;
  // Premier message parti à une adresse qui n'est pas celle de l'entreprise (médiateur, exemple, faute de frappe) :
  // l'entreprise ne l'a jamais reçu. On arrête les relances et on bascule sur le téléphone.
  const hors = p.email_source === 'site' && adresseHorsEntreprise(p.email);
  if (hors) {
    await versLeTelephone(p, `Relances arrêtées : ${p.email} n'est pas l'adresse de l'entreprise (${RAISONS_HORS_ENTREPRISE[hors]})`, { adresse_hors: hors });
    return null;
  }
  if (siteDouteux(p) && !['manuel', 'appel'].includes(p.email_source)) {
    await db.updateProspect(p.id, { relance_suspendue: 'site' }, `Relances suspendues : le site trouvé (${p.audit.domain}) n'est sans doute pas celui de l'entreprise`);
    await db.log(`${p.nom} : relances suspendues, le site trouvé (${p.audit.domain}) n'est sans doute pas le sien. Ouvre la fiche pour confirmer le site ou l'écarter.`);
    return null;
  }
  const n = relanceDue(p) || (p.relances || []).length + 1;
  if (await db.isOpposed(p.email)) {
    await db.updateProspect(p.id, { statut: 'stop' }, "Relance annulée : liste d'opposition");
    return null;
  }
  // La relance montre l'aperçu préparé pour cette entreprise (si l'adresse publique des aperçus est réglée).
  const lien = s.dryRun ? null : await lienPourEmail(p, s);
  const text = relanceText(p, n, s.sender, { lien });
  if (s.dryRun) {
    await sendEmail({ to: fromAddress(), subject: `[TEST relance ${n} → ${p.email}] Re: ${p.objet}`, text, senderName: senderName(s) });
    await db.updateProspect(p.id, { test_at: new Date().toISOString() }, `Relance ${n} de test`);
    return { test: true };
  }
  const r = await sendEmail({ to: p.email, subject: `Re: ${p.objet}`, text, inReplyTo: p.message_id, senderName: senderName(s), boite: boiteDe(p) });
  await db.countSend('email');
  if (r.boite === 'sk') await db.countSend('boite_sk');
  await db.updateProspect(p.id, { statut: 'relance', relances: [...(p.relances || []), { date: new Date().toISOString(), message_id: r.messageId, texte: text }] }, `Relance ${n} envoyée`);
  await db.log(`Relance ${n} envoyée à ${p.nom}`);
  await db.activity('facteur', `Relance ${n} envoyée à ${p.nom}`);
  return r;
}

// Erreur d'envoi : 'regle' (déjà traitée par sendFirst), 'connexion' (identifiants refusés), 'panne' (la boîte d'envoi
// ne répond pas : toutes les fiches sont concernées), 'passagere' (refus temporaire pour ce destinataire : on
// réessaiera cette fiche), 'refus' (le destinataire est refusé : la fiche passe en erreur).
// On se fie aux codes de la bibliothèque d'envoi, pas au texte (une adresse contenant « auth » ne met plus en pause).
export function genreErreurEnvoi(err) {
  if (/non conforme|opposition|déjà été contactée|Adresse invalide|Déjà envoyé/.test(err.message || '')) return 'regle';
  const rc = +err.responseCode || 0;
  if (err.code === 'EAUTH' || rc === 534 || rc === 535) return 'connexion';
  if (rc >= 400 && rc < 500) return 'passagere';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNRESET', 'ECONNREFUSED', 'ETLS'].includes(err.code)) return 'panne';
  return 'refus';
}

const recentlyTested = (p) => p.test_at && Date.now() - new Date(p.test_at) < 20 * 3600_000;

// Adresse e-mail perdue (revenue en erreur, ou qui n'était pas celle de l'entreprise) : si l'on a un téléphone, la fiche
// passe dans « À appeler » avec son script ; sinon elle reste en erreur, à corriger. Dans les deux cas, corriger
// l'adresse (sur la fiche ou à l'appel) permettra de renvoyer le premier message depuis le début.
export async function versLeTelephone(p, motif, extra = {}) {
  const tel = p.telephone || (p.phones || [])[0];
  if (tel) {
    const s = await db.settings();
    await db.updateProspect(p.id, { ...extra, statut: 'a_appeler', canal: 'appel', telephone: tel, script_appel: callScript({ ...p, ...extra }, s.sender) }, `${motif} : passe dans « À appeler »`);
    await db.activity('standardiste', `${p.nom} : ${motif.charAt(0).toLowerCase() + motif.slice(1)}. Je la mets dans la liste d'appels (${tel})`);
  } else {
    await db.updateProspect(p.id, { erreur: motif, ...extra, statut: 'erreur' }, motif);
    await db.activity('standardiste', `${p.nom} : ${motif.charAt(0).toLowerCase() + motif.slice(1)}, et pas de téléphone. Corrige l'adresse sur la fiche`, 'error');
  }
}

// Date d'il y a n jours (ISO), pour ne lire en base que les conversations concernées.
const ilYa = (jours, now = new Date()) => new Date(now - jours * 86400_000).toISOString();
// Conversations relues (réponses, fin de séquence) pendant 60 jours après le premier e-mail : au-delà, la relève
// et les tours ne les lisent plus, pour ne pas grossir sans fin (relances coupées dans les réglages, SMS).
export const SUIVI_JOURS = 60;
const enPause = (p) => p.pas_avant && new Date(p.pas_avant) > Date.now();

// Part du plafond quotidien réservée aux premiers e-mails : un envoi sur trois (chaque conversation appelle ensuite
// 2 relances, c'est le rythme qui les écoule sans retard). Sans elle, les relances dues prenaient tout le plafond
// certains jours, et plus aucune nouvelle entreprise n'était contactée.

// Prochaine action : les premiers e-mails tant qu'ils n'ont pas eu leur part du jour, sinon les relances dues
// (la plus en retard d'abord), puis les premiers e-mails restants, puis les SMS.
export async function nextAction() {
  const s = await db.settings();
  const [jour, capPremiers, rampe, st] = await Promise.all([envoisDuJour(), emailCap(s), rampeSk(), db.getState('autopilot')]);
  const capRelances = relanceCap(s);
  // La boîte de SK pleine pour aujourd'hui (montée en charge) : ses conversations attendent demain.
  const boiteLibre = (p) => boiteDe(p) !== 'sk' || rampe.place > 0;
  // Les meilleurs scores partent en premier.
  const approved = (await db.listProspects({ statut: 'approuve', light: true, order: 'score', limit: 200 })).filter((p) => !recentlyTested(p) && !p.date_envoi);
  const premier = jour.premiers < capPremiers ? approved.find((p) => p.canal === 'email' && boiteLibre(p)) : null;
  let relance = null;
  if (jour.relances < capRelances) {
    // Une boîte dont le courrier n'a pas pu être lu à la dernière relève : pas de relance depuis elle (le prospect
    // a peut-être répondu), jusqu'à la prochaine lecture réussie.
    const illisibles = new Set(st.lectureKo || []);
    const sent = await db.listProspects({ statut: ['envoye', 'relance'], a_repondu: false, envoye_avant: ilYa(RELANCE_JOURS[0]), light: true, order: 'date_envoi', asc: true, limit: 10000 });
    relance = sent.find((p) => relanceDue(p) && p.email && p.canal !== 'sms' && !recentlyTested(p) && !enPause(p) && boiteLibre(p) && !illisibles.has(boiteDe(p))) || null;
  }
  // Les deux files avancent au même rythme dans la journée : celle qui a le moins entamé son plafond passe d'abord.
  if (premier && relance) return jour.premiers / capPremiers <= jour.relances / capRelances ? { type: 'email', p: premier } : { type: 'relance', p: relance };
  if (premier) return { type: 'email', p: premier };
  if (relance) return { type: 'relance', p: relance };
  if (s.sms && smsConfigured() && (await db.sentToday('sms')) < s.smsDailyCap) {
    const m = approved.find((p) => p.canal === 'sms');
    if (m) return { type: 'sms', p: m };
  }
  return null;
}

// ---------- Boîte de réception ----------
export async function syncInbox({ client = null, clients = null } = {}) {
  if (!client && !clients && !imapConfigured()) return { replies: 0, bounces: 0 };
  // Suivies : les conversations en cours, et aussi celles arrêtées en route sans réponse, pour ne pas manquer une réponse
  // tardive : fin de séquence (17 jours sans réponse) ou erreur d'envoi d'une relance.
  const suivi = { envoye_apres: ilYa(SUIVI_JOURS), light: true, order: 'date_envoi', limit: 10000 };
  const [enCours, arretees] = await Promise.all([
    db.listProspects({ ...suivi, statut: ['envoye', 'relance'] }),
    db.listProspects({ ...suivi, statut: ['stop', 'erreur', 'a_appeler'], a_repondu: false }),
  ]);
  const watched = [...enCours, ...arretees.filter((p) => (p.statut === 'erreur' ? !p.bounce : p.fin_sequence))]
    .filter((p) => p.email && p.canal !== 'sms');
  if (watched.length) await db.activity('standardiste', `Je relève le courrier (${watched.length} conversations en cours)…`);
  let lecture;
  try {
    lecture = await checkInbox(watched, { client, clients });
  } catch (err) {
    // Aucune boîte lisible : pas de relance tant que le courrier n'a pas été relu.
    await db.setState('autopilot', { lectureKo: boitesEnvoi() });
    throw err;
  }
  const { replies, bounces, erreurs = [] } = lecture;
  for (const e of erreurs) await db.log(`Lecture des réponses impossible (boîte ${e.boite === 'sk' ? 'de SK' : "d'origine"}) : ${e.message}`, 'error');
  if (watched.length && !replies.length && !bounces.length) await db.activity('standardiste', 'Rien de nouveau dans la boîte');
  for (const r of replies) {
    const p = watched.find((x) => x.id === r.id);
    if (r.stop) {
      await db.addOpposition(p.email);
      await db.updateProspect(r.id, { statut: 'stop', a_repondu: true, date_reponse: new Date().toISOString(), reponse_extrait: r.extrait }, 'A demandé à ne plus être contacté');
    } else {
      await db.updateProspect(r.id, { statut: 'repondu', a_repondu: true, date_reponse: new Date().toISOString(), reponse_extrait: r.extrait, ...(p.statut === 'erreur' ? { erreur: null } : {}) }, 'A répondu');
    }
    await db.log(`Réponse de ${p.nom}${r.stop ? ' (stop)' : ''}`);
    await db.activity('standardiste', r.stop ? `${p.nom} demande à ne plus être contacté, c'est noté` : `🔥 ${p.nom} a répondu !`);
  }
  for (const id of bounces) {
    // Une conversation déjà terminée (fin de séquence) n'a plus rien à envoyer : l'erreur n'y change rien.
    if (watched.find((x) => x.id === id)?.fin_sequence) continue;
    const p = await db.getProspect(id);
    if (!p) continue;
    // Le site affichait une autre adresse : on la tente avant de passer au téléphone (premier e-mail seulement,
    // l'e-mail approuvé repart tel quel). Les adresses revenues sont gardées pour ne jamais les retenter.
    const ko = [...new Set([...(p.emails_ko || []), String(p.email || '').toLowerCase()].filter(Boolean))];
    const suivante = (p.emails || []).find((e) => !ko.includes(String(e).toLowerCase()) && !adresseHorsEntreprise(e));
    if (suivante && !(p.relances || []).length) {
      await db.updateProspect(p.id, { email: suivante, emails_ko: ko, statut: 'approuve', date_envoi: null, message_id: null, bounce: false, rebonds: (p.rebonds || 0) + 1, erreur: null },
        `E-mail revenu (${p.email}) : nouvel essai avec ${suivante}`);
      await db.activity('standardiste', `${p.nom} : ${p.email} n'existe pas, je réessaie avec ${suivante}, l'autre adresse de son site`);
      continue;
    }
    await versLeTelephone(p, 'E-mail revenu en erreur (adresse invalide)', { erreur: 'E-mail non distribué (adresse invalide)', bounce: true, emails_ko: ko });
  }
  await db.setState('autopilot', { lastInbox: new Date().toISOString(), lectureKo: erreurs.map((e) => e.boite) });
  // Inès traite tout de suite les réponses (classe les refus, vous demande pour les intéressés).
  if (replies.length) await traiterReponses().catch((err) => db.log(`Inès : ${err.message}`, 'error'));
  // Trop d'adresses invalides abîme la réputation de la boîte : pause.
  // Seuls les e-mails partis depuis la dernière reprise comptent : sans ça, après une pause, aucun nouvel envoi ne
  // pouvait faire baisser le taux, et chaque ancien retour tardif remettait l'autopilote en pause (blocage complet).
  const st = await db.getState('autopilot');
  const depuis = st.repriseAt ? new Date(st.repriseAt).getTime() : 0;
  const lastSent = (await db.listProspects({ envoye: true, light: true, order: 'date_envoi', limit: 20 }))
    .filter((p) => p.canal !== 'sms' && new Date(p.date_envoi).getTime() >= depuis);
  // Une fiche renvoyée à une autre adresse compte toujours : son premier e-mail est bien revenu.
  const rate = lastSent.length ? lastSent.filter((p) => p.bounce || p.rebonds).length / lastSent.length : 0;
  // Seulement quand cette relève a trouvé de nouveaux retours : sinon, après correction des adresses et reprise,
  // les mêmes anciens retours remettaient l'autopilote en pause un quart d'heure plus tard.
  if (bounces.length && st.running && lastSent.length >= 10 && rate > (await db.settings()).maxBounceRate) {
    await stop(`${Math.round(rate * 100)} % des derniers e-mails sont revenus en erreur : vérifie la qualité des adresses avant de reprendre`);
  }
  return { replies: replies.length, bounces: bounces.length };
}

// Trois e-mails sans réponse : si l'on a un téléphone (et que le réglage le permet), la fiche passe dans « À appeler »
// avec un script de rappel (« je vous ai écrit il y a quelques semaines ») ; sinon la conversation s'arrête là.
// Dans les deux cas, une réponse tardive à l'e-mail reste lue.
export async function finDeSequence(p, s) {
  const full = await db.getProspect(p.id);
  if (!full) return;
  const tel = full.telephone || (full.phones || [])[0];
  if (s.appelApresSequence !== false && tel) {
    await db.updateProspect(full.id, { statut: 'a_appeler', fin_sequence: true, telephone: tel, script_appel: callScript({ ...full, fin_sequence: true }, s.sender) }, 'Sans réponse après 2 relances : passe dans « À appeler »');
    await db.activity('standardiste', `${full.nom} n'a pas répondu à nos 3 e-mails : je l'ajoute aux appels (${tel})`);
  } else {
    await db.updateProspect(full.id, { statut: 'stop', fin_sequence: true }, 'Sans réponse après 2 relances');
  }
}

// ---------- Un tour ----------
async function sendStep(s, now) {
  const st = await db.getState('autopilot');
  if (!st.running || !inWindow(s, now) || Date.now() < (st.nextAt || 0)) return;
  if (!(await db.lock('send', 120))) return;
  try {
    const action = await nextAction();
    if (!action) {
      // Rien à envoyer : on ne réveille pas le worker toutes les cinq minutes pour rien.
      await db.setState('autopilot', { nextAt: Date.now() + 15 * 60_000 });
      return;
    }
    try {
      // Relance finalement non envoyée (réponse arrivée entre-temps, relances suspendues) : ce tour ne compte pas.
      if (action.type === 'relance') { if (!(await sendRelance(action.p))) { await db.setState('autopilot', { nextAt: Date.now() }); return; } }
      else await sendFirst(action.p);
      await db.setState('autopilot', { lastAction: { date: new Date().toISOString(), type: action.type, nom: action.p.nom }, pannes: 0 });
    } catch (err) {
      await db.log(`${action.p.nom} : ${err.message}`, 'error');
      const genre = genreErreurEnvoi(err);
      if (genre === 'connexion') await stop(`la boîte d'envoi refuse la connexion (${err.message})`);
      else if (genre === 'panne') {
        // La boîte d'envoi ne répond pas : la fiche reste en file et repartira ; trois pannes de suite, on s'arrête.
        const pannes = (st.pannes || 0) + 1;
        await db.setState('autopilot', { pannes });
        if (pannes >= 3) await stop(`la boîte d'envoi ne répond pas (${err.message})`);
      } else if (genre === 'passagere') {
        // Refus temporaire propre à ce destinataire (boîte pleine, domaine en panne) : trois essais, puis la fiche
        // passe en erreur pour ne pas bloquer les suivantes. L'autopilote, lui, continue.
        const essais = (action.p.essais_envoi || 0) + 1;
        if (essais >= 3) await db.updateProspect(action.p.id, { statut: 'erreur', erreur: err.message, essais_envoi: essais }, `Erreur d'envoi après ${essais} essais : ${err.message}`);
        else await db.updateProspect(action.p.id, { essais_envoi: essais });
      } else if (genre === 'refus') {
        // Destinataire refusé par le serveur (adresse inconnue) : comme un e-mail revenu, il faudra corriger l'adresse
        // avant de pouvoir remettre la fiche en file.
        const adresseRefusee = err.code === 'EENVELOPE' || /RCPT/i.test(err.command || '');
        await db.updateProspect(action.p.id, { statut: 'erreur', erreur: err.message, ...(adresseRefusee ? { bounce: true } : {}) }, `Erreur d'envoi : ${err.message}`);
      }
    }
    await db.setState('autopilot', { nextAt: Date.now() + rand(s.minDelayMin, s.maxDelayMin) * 60_000 });
  } finally {
    await db.unlock('send');
  }
}

// Routines légères (dans la tâche planifiée elle-même, sans réveiller le worker) :
// factures d'abonnement du mois (une fois par jour) et ronde de la superviseure (toutes les heures en journée).
export async function routines({ baseUrl = process.env.URL || '', now = new Date() } = {}) {
  const s = await db.settings();
  const local = localParts(now, s.timezone);
  const ap = await db.getState('autopilot');
  if (ap.lastBilling !== local.ymd && local.hour >= 7 && (await db.lock('billing', 300))) {
    await db.setState('autopilot', { lastBilling: local.ymd });
    const f = await facturationMensuelle({ baseUrl, now }).catch((err) => { db.log(`Facturation des abonnements : ${err.message}`, 'error'); return []; });
    if (f.length) await db.activity('facteur', `${f.length} facture${f.length > 1 ? 's' : ''} d'abonnement du mois préparée${f.length > 1 ? 's' : ''} 🧾`);
  }
  // Ménage : le fil d'activité de plus de 90 jours ne sert plus à rien et grossit de quelques centaines de lignes par jour.
  if (ap.lastMenage !== local.ymd && local.hour >= 7) {
    await db.setState('autopilot', { lastMenage: local.ymd });
    await db.pruneJournal(90).catch((err) => db.log(`Ménage du journal : ${err.message}`, 'error'));
  }
  // Étude de marché de Malik : une fois par mois (quelques centimes d'IA).
  const marche = await db.getState('marche');
  if (aiInfo().configured && local.hour >= 9 && (!marche.date || Date.now() - new Date(marche.date) > 30 * 86400_000) && ap.lastEtudeAsk !== local.ymd) {
    await db.setState('autopilot', { lastEtudeAsk: local.ymd });
    await demanderEtude().catch(() => {});
  }
  // Liste d'appels du jour, envoyée à la personne qui appelle (Réglages › Alertes ; rien si l'adresse est vide).
  if (ap.lastListe !== local.ymd && local.hour >= 8.5 && local.hour < 12 && jourOuvre(local.ymd) && (await db.lock('liste-appels', 300))) {
    await db.setState('autopilot', { lastListe: local.ymd });
    await listeDuMatin({ now, baseUrl }).catch((err) => db.log(`Liste d'appels du jour : ${err.message}`, 'error'));
  }
  // Rendez-vous : confirmations écrites en attente, rappels de la veille.
  if (await db.lock('rdv', 60)) await suivreRdv({ now }).catch((err) => db.log(`Suivi des RDV : ${err.message}`, 'error'));
  // Lundi matin (ou premier jour ouvré de la semaine) : bilan de la semaine écoulée, avec les conseils chiffrés.
  const semaine = lundiDe(local.ymd);
  if (ap.lastBilanSemaine !== semaine && local.hour >= 8 && jourOuvre(local.ymd) && (await db.lock('bilan-semaine', 300))) {
    await db.setState('autopilot', { lastBilanSemaine: semaine });
    const { bilanSemaine } = await import('./resultats.js');
    await bilanSemaine({ now }).catch((err) => db.log(`Bilan de la semaine : ${err.message}`, 'error'));
  }
  // Entretien des fiches une fois par jour ouvré : refus de prospection au registre, contacts retrouvés dans les listes publiques.
  if (ap.lastEntretien !== local.ymd && local.hour >= 8 && jourOuvre(local.ymd) && (await db.lock('entretien', 300))) {
    await db.setState('autopilot', { lastEntretien: local.ymd });
    await db.addJobs([{ type: 'entretien', payload: {}, priority: 5 }]);
  }
  const sup = await db.getState('supervision');
  const ouvert = (!s.joursOuvres || ![0, 6].includes(local.weekday)) && local.hour >= s.activeFrom - 1 && local.hour < s.activeTo + 1;
  if (ouvert && (!sup.derniereRonde || Date.now() - sup.derniereRonde > 55 * 60_000) && (await db.lock('ronde', 120))) {
    await ronde({ local, settings: s, baseUrl }).catch((err) => console.error('ronde :', err.message));
  }
}

// Le QG tourne-t-il ? Pour le veilleur externe (GitHub Actions toutes les 30 minutes) : la tâche planifiée passe
// toutes les 5 minutes, les jours ouvrés de 6 h à 19 h 59 UTC. Plus de 30 minutes sans passage dans ces heures :
// « ok: false », et GitHub envoie un e-mail. Aucune donnée de prospection dans la réponse.
export async function sante(now = new Date()) {
  const { tick } = await db.getState('veille');
  const minutes = tick ? Math.round((now - new Date(tick)) / 60_000) : null;
  const jour = now.getUTCDay();
  const heure = now.getUTCHours() + now.getUTCMinutes() / 60;
  const attendu = jour >= 1 && jour <= 5 && heure >= 6.5 && heure < 20;
  return { ok: !attendu || (minutes != null && minutes <= 30), minutes, attendu };
}

// Y a-t-il du travail ? Vérification légère faite par la tâche planifiée avant de lancer le worker
// (le worker en arrière-plan consomme du temps de calcul Netlify, même pour ne rien faire).
export async function needsWorker(now = new Date()) {
  const s = await db.settings();
  const local = localParts(now, s.timezone);
  const st = await db.getState('autopilot');
  if (await db.jobsPending('enrich')) return 'chasse en cours';
  if (await db.jobsPending('etude-marche')) return 'étude de marché';
  if (await db.jobsPending('brief-projet')) return 'cahier des charges';
  if (await db.jobsPending('analyse-appel')) return "analyse d'appel";
  if (await db.jobsPending('brief-appel')) return "brief d'appel";
  if (await db.jobsPending('analyse-compte')) return 'analyse de compte';
  if (await db.jobsPending('posts-semaine')) return 'posts de la semaine';
  if (await db.jobsPending('finances')) return 'chiffres des entreprises';
  if (await db.jobsPending('demande')) return 'demande reçue depuis le site';
  if (await db.jobsPending('raccourcir')) return 'messages en file à raccourcir';
  if (await db.jobsPending('entretien')) return 'entretien des fiches';
  if (s.dailyHunt.enabled && s.huntConfigured && local.hour >= s.dailyHunt.hour && st.lastHuntDate !== local.ymd
    && (!s.joursOuvres || ![0, 6].includes(local.weekday))) return 'chasse du jour';
  const enCours = await db.countProspects({ statut: ['envoye', 'relance'], a_repondu: false });
  if (imapConfigured() && enCours && (!st.lastInbox || now - new Date(st.lastInbox) > INBOX_EVERY_MS)) return 'relève du courrier';
  if (st.running && inWindow(s, now) && Date.now() >= (st.nextAt || 0)) {
    const [jour, capPremiers] = await Promise.all([envoisDuJour(), emailCap(s)]);
    const emailRoom = jour.premiers < capPremiers;
    const smsRoom = s.sms && smsConfigured() && (await db.sentToday('sms')) < s.smsDailyCap;
    if ((emailRoom || smsRoom) && (await db.countProspects({ statut: 'approuve' }))) return 'message à envoyer';
    if (jour.relances < relanceCap(s) && (await db.stats()).relancesDues) return 'relance à envoyer';
  }
  return null;
}

// jobs : vider aussi la file de la chasse (fonction en arrière-plan) jusqu'à deadline.
export async function tick({ deadline = Date.now() + 25_000, jobs = false, baseUrl } = {}) {
  await routines({ baseUrl }).catch((err) => console.error('routines :', err.message));
  const s = await db.settings();
  const now = new Date();
  const local = localParts(now, s.timezone);
  const st = await db.getState('autopilot');

  // Chasse quotidienne, une fois secteurs et zones choisis dans l'onglet Chasse (même autopilote arrêté :
  // la file se remplit, rien ne part sans autopilote).
  if (s.dailyHunt.enabled && s.huntConfigured && local.hour >= s.dailyHunt.hour && st.lastHuntDate !== local.ymd
    && (!s.joursOuvres || ![0, 6].includes(local.weekday)) && (await db.lock('daily-hunt', 300))) {
    await db.setState('autopilot', { lastHuntDate: local.ymd });
    // Taille impossible à calculer (base injoignable un instant) : on chasse à la taille réglée, comme avant.
    const budget = await budgetChasse(s, now).catch(() => null);
    const max = await tailleChasse(s, budget).catch(() => null);
    const f = max === 0 ? await fileAttente(s).catch(() => null) : null;
    const budgetDetail = budget && `budget de l'IA du mois : ${enDollars(budget.mois)} dépensés sur ${budget.budget} $`;
    if (max === 0 && budget && budget.fichesParJour < CHASSE_MIN && !f?.pleine) {
      await db.activity('chasseur', `Pas de chasse aujourd'hui : ${budgetDetail}`);
      await db.log(`Chasse du jour sautée pour tenir le budget de l'IA (${budgetDetail})`);
    } else if (max === 0) {
      const detail = f ? `${f.enAttente} messages attendent déjà leur tour (environ ${f.jours} jours d'envoi)` : "assez de messages attendent déjà leur tour";
      await db.activity('chasseur', `Pas de chasse aujourd'hui : ${detail}`);
      await db.log(`Chasse du jour sautée : file d'attente pleine (${detail})`);
    } else {
      if (budget && max === budget.fichesParJour && max < Math.max(1, +s.hunt.max || 1)) await db.log(`Chasse réduite à ${max} entreprises pour tenir le budget de l'IA (${budgetDetail})`);
      await startHunt(max ? { max } : {}).catch(async (err) => {
        await db.log(`Chasse quotidienne : ${err.message}`, 'error');
        const essais = st.huntEssais?.jour === local.ymd ? st.huntEssais.n : 0;
        if ((!err.status || err.status >= 500) && essais < 2) await db.setState('autopilot', { lastHuntDate: null, huntEssais: { jour: local.ymd, n: essais + 1 } });
      });
    }
  }

  // Le courrier d'abord : une réponse arrivée juste avant la fin de séquence est vue avant l'arrêt.
  if (imapConfigured() && (!st.lastInbox || Date.now() - new Date(st.lastInbox) > INBOX_EVERY_MS) && (await db.lock('inbox', 600))) {
    try { await syncInbox(); } catch (err) { await db.log(`Lecture des réponses impossible : ${err.message}`, 'error'); } finally { await db.unlock('inbox'); }
  }

  // Fin de séquence : plus de réponse après la dernière relance. La conversation reste suivie (réponse tardive).
  const finies = await db.listProspects({ statut: ['envoye', 'relance'], a_repondu: false, envoye_avant: ilYa(STOP_APRES_JOURS, now), envoye_apres: ilYa(SUIVI_JOURS, now), light: true, order: 'date_envoi', asc: true, limit: 10000 });
  for (const p of finies) if (doitStopper(p, now)) await finDeSequence(p, s);

  // Entretien en cours (quelques minutes, une fois par jour) : une fiche dont l'entreprise refuse la prospection peut
  // encore être dans la file, on attend qu'elle ait été relue.
  if (!(await db.jobsPending('entretien'))) await sendStep(s, now);
  if (jobs) await processJobs({ deadline });
}
