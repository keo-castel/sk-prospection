// Autopilote : envoie seul les messages approuvés et les relances, lit les réponses, relance la chasse chaque jour.
// Fonctionne par « tours » (tick) : toutes les 5 minutes sur Netlify (tâche planifiée), toutes les 30 secondes en local.
// Garde-fous : plafond quotidien avec montée en charge, heures de bureau (heure de Paris), délai aléatoire entre deux envois,
// liste d'opposition, un seul contact par entreprise, pause automatique si trop d'e-mails reviennent en erreur.
import * as db from './db.js';
import { sendEmail, smtpConfigured, imapConfigured, checkInbox, fromAddress, boiteDe, boiteSk, boitesEnvoi, boitesLecture, nosIdentifiants } from './mailer.js';
import { expedier, reprendreEnvois, genreErreurEnvoi, adresseRefusee, pauserBoite, enPauseBoite, TRACE_MS } from './envoi.js';
import { sendSms, smsConfigured } from './sms.js';
import { relanceDue, relancePerimee, relanceText, doitStopper, telLisible, mobileOf, resigner, callScript, RELANCE_JOURS, STOP_APRES_JOURS } from './rules.js';
import { validate, signatureAJour, startHunt, processJobs, registreALire, verifierRegistre } from './pipeline.js';
import { verificationActive, verifierEmail, adresseSure } from './verif-email.js';
import { facturationMensuelle } from './gestion.js';
import { ronde } from './supervision.js';
import { traiterReponses, fermerReponse } from './ines.js';
import { prevenir, reprendreAlertes } from './prevenir.js';
import { demanderEtude } from './marche.js';
import { aiInfo } from './ai/providers.js';
import { resumeCouts } from './ai/couts.js';
import { domaineRecoitMails, domaineEmail, adresseHorsEntreprise, RAISONS_HORS_ENTREPRISE } from './adresses.js';
import { siteDouteux } from './correspondance.js';
import { lienPourEmail } from './apercu.js';
import { localParts, jourFerie, jourOuvre, lundiDe, apresJoursOuvres, instant, jourFr, heureFr } from './calendrier.js';
import { listeDuMatin } from './telephone.js';
import { suivreRdv } from './rdv.js';
export { localParts, jourFerie, genreErreurEnvoi };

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
    lectures: st.lectures || {},
    // Boîtes que leur hébergeur empêche d'envoyer pour l'instant (quota du jour, refus) : elles reprennent seules.
    boitesPause: boitesEnvoi().filter((b) => enPauseBoite(st, b)).map((b) => ({ boite: b, adresse: fromAddress(b), jusqua: st.boitesPause[b].jusqua, motif: st.boitesPause[b].motif })),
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
  if (!(await db.lock(`envoi:${p.id}`, 600))) throw new Error("Déjà envoyé ou en cours d'envoi : rien ne part");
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
  if (p.envoi_en_cours) throw new Error("Déjà envoyé, peut-être : le dernier envoi a été interrompu, je vérifie avant d'en refaire un");
  p = await registreLu(p, { force });
  if (!p) return { registre: true };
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
    await db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString(), message_id: r.messageId }, `SMS envoyé à ${to}`);
    await db.countSend('sms').catch(() => {});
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
  // La vérification a pu prendre une demi-minute : la fiche est relue juste avant l'envoi (stop, réponse, texte
  // corrigé…). La boîte du premier e-mail est retenue : relances et réponses partiront d'elle, dans le même fil.
  const r = await expedier(p, 'premier', {
    to: p.email, subject: p.objet, text: p.message, senderName: senderName(s), boite: boiteDe(p),
    encore: (cur) => ['approuve', 'a_valider'].includes(cur.statut) && !cur.date_envoi && !cur.a_repondu && cur.email === p.email && cur.objet === p.objet && cur.message === p.message,
  });
  if (!r) throw new Error('Cette fiche vient de changer : rien ne part, elle sera reprise au prochain tour');
  if (r.oppose) {
    await db.updateProspect(p.id, { statut: 'stop' }, "Adresse dans la liste d'opposition");
    throw new Error("Adresse dans la liste d'opposition");
  }
  if (r.incertain) return r;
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

// Avant d'écrire à une entreprise jamais lue au registre national (entretien du matin en panne) : elle y a peut-être noté
// qu'elle refuse la prospection. Renvoie la fiche à jour, ou null si rien ne doit partir maintenant. Registre injoignable :
// ces fiches-là attendent une heure, les autres partent. force : c'est toi qui envoies, seul un refus t'arrête.
const REGISTRE_KO_MS = 3600_000;
const registreAttend = (st, p) => registreALire(p) && Date.now() - new Date(st.registreKo || 0) < REGISTRE_KO_MS;
async function registreLu(p, { force = false } = {}) {
  if (!registreALire(p)) return p;
  const lu = await verifierRegistre(p, force ? { delai: 8000 } : {});
  if (lu.statut !== p.statut) { if (force) throw Object.assign(new Error(`${lu.raison_ecart || 'Entreprise fermée ou opposée à la prospection'} : rien ne part`), { status: 409 }); return null; }
  if (!registreALire(lu) || force) return lu;
  await db.setState('autopilot', { registreKo: new Date().toISOString() });
  return null;
}

export async function sendRelance(p, { force = false } = {}) {
  if (!(await db.lock(`envoi:${p.id}`, 600))) return null;
  try { return await relancer(p, { force }); } finally { await db.unlock(`envoi:${p.id}`); }
}

async function relancer(p, { force = false } = {}) {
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
  if (p.relance_suspendue || p.envoi_en_cours) return null;
  if (relancePerimee(p)) { await finDeSequence(p, s); return null; }
  p = await registreLu(p, { force });
  if (!p) return null;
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
  const r = await expedier(p, 'relance', {
    to: p.email, subject: `Re: ${p.objet}`, text, inReplyTo: p.message_id, senderName: senderName(s), boite: boiteDe(p), n,
    encore: (cur) => ['envoye', 'relance'].includes(cur.statut) && !cur.a_repondu && !cur.relance_suspendue && cur.email === p.email
      && (cur.relances || []).length === (p.relances || []).length && (cur.pas_avant || null) === (p.pas_avant || null),
  });
  if (!r) return null;
  if (r.oppose) { await db.updateProspect(p.id, { statut: 'stop' }, "Relance annulée : liste d'opposition"); return null; }
  if (r.incertain) return r;
  await db.log(`Relance ${n} envoyée à ${p.nom}`);
  await db.activity('facteur', `Relance ${n} envoyée à ${p.nom}`);
  return r;
}

const recentlyTested = (p) => p.test_at && Date.now() - new Date(p.test_at) < 20 * 3600_000;

// Adresse e-mail perdue (revenue en erreur, ou qui n'était pas celle de l'entreprise) : si l'on a un téléphone, la fiche
// passe dans « À appeler » avec son script ; sinon elle reste en erreur, à corriger. Dans les deux cas, corriger
// l'adresse (sur la fiche ou à l'appel) permettra de renvoyer le premier message depuis le début.
export async function versLeTelephone(p, motif, extra = {}) {
  const tel = p.telephone || (p.phones || [])[0];
  const script = tel && callScript({ ...p, ...extra }, (await db.settings()).sender);
  // La fiche a bougé entre-temps (réponse, stop, RDV) : on n'y touche pas.
  let bouge = false;
  await db.updateProspect(p.id, (cur) => {
    bouge = cur.statut !== p.statut || (cur.a_repondu && !p.a_repondu);
    if (bouge) return null;
    return tel ? { ...extra, statut: 'a_appeler', canal: 'appel', telephone: tel, script_appel: script } : { erreur: motif, erreur_le: new Date().toISOString(), ...extra, statut: 'erreur' };
  }, tel ? `${motif} : passe dans « À appeler »` : motif);
  if (bouge) return;
  const phrase = `${p.nom} : ${motif.charAt(0).toLowerCase() + motif.slice(1)}`;
  if (tel) await db.activity('standardiste', `${phrase}. Je la mets dans la liste d'appels (${tel})`);
  else await db.activity('standardiste', `${phrase}, et pas de téléphone. Corrige l'adresse sur la fiche`, 'error');
}

// Date d'il y a n jours (ISO), pour ne lire en base que les conversations concernées.
const ilYa = (jours, now = new Date()) => new Date(now - jours * 86400_000).toISOString();
// Conversations relues jusqu'à 60 jours après le dernier message échangé (le nôtre ou le sien), quel que soit leur
// statut : un prospect qui a dit non, qu'on appelle ou dont la séquence est finie peut encore écrire.
export const SUIVI_JOURS = 60;
const SUIVIS = ['envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe', 'a_appeler', 'refuse', 'stop', 'erreur', 'ecarte'];
const dernierEchange = (p) => Math.max(0, ...[p.date_envoi, p.ecrit_le, p.date_reponse, p.suite_le, p.derniere_reponse?.date, ...(p.relances || []).map((r) => r.date)].filter(Boolean).map((d) => new Date(d).getTime()));
export async function conversationsSuivies(now = new Date()) {
  const base = { light: true, order: 'date_envoi', limit: 10000 };
  const finies = ['a_appeler', 'refuse', 'stop', 'erreur', 'ecarte'];
  const [parties, vivantes, autres, ecrits] = await Promise.all([
    db.listProspects({ ...base, envoye: true, statut: ['envoye', 'relance'] }),
    // Un client signé aussi : il répond à une confirmation de RDV, ou nous écrit tout court.
    db.listProspects({ ...base, statut: ['repondu', 'rdv', 'devis', 'signe'] }),
    db.listProspects({ ...base, statut: finies, envoye_apres: ilYa(2 * SUIVI_JOURS, now) }),
    // Confirmation de RDV, annulation ou accusé de réception (ecrit_le) : parfois le seul e-mail reçu, la réponse est lue aussi.
    db.listProspects({ ...base, statut: finies, ecrit_apres: ilYa(SUIVI_JOURS, now) }),
  ]);
  const suivies = [...new Map([...parties, ...vivantes, ...autres, ...ecrits].map((p) => [p.id, p])).values()].filter((p) => p.email && (p.date_envoi || p.ecrit_le) && p.canal !== 'sms' && (['envoye', 'relance'].includes(p.statut) || dernierEchange(p) > now - SUIVI_JOURS * 86400_000));
  // Fiche rangée parce qu'elle faisait double : son courrier est lu depuis l'autre, tant que l'autre est suivie.
  const ids = new Set(suivies.map((p) => p.id));
  return suivies.filter((p) => !(p.doublon_de && p.statut === 'ecarte' && ids.has(p.doublon_de)));
}
// Boîte lue il y a peu ? Sans lecture récente, le prospect a peut-être déjà répondu : pas de relance.
const LECTURE_VALABLE_MS = 45 * 60_000;
const lueRecemment = (st, boite) => !boitesLecture().includes(boite) || Date.now() - new Date(st.lectures?.[boite] || 0) < LECTURE_VALABLE_MS;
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
  // Une boîte en pause (son hébergeur refuse d'envoyer) garde ses messages pour plus tard.
  const boiteLibre = (p) => (boiteDe(p) !== 'sk' || rampe.place > 0) && !enPauseBoite(st, boiteDe(p));
  // Les meilleurs scores partent en premier.
  const approved = (await db.listProspects({ statut: 'approuve', light: true, order: 'score', limit: 200 })).filter((p) => !recentlyTested(p) && !p.date_envoi && !p.envoi_en_cours && !registreAttend(st, p));
  const premier = jour.premiers < capPremiers ? approved.find((p) => p.canal === 'email' && boiteLibre(p)) : null;
  let relance = null;
  if (jour.relances < capRelances) {
    // Une boîte dont le courrier n'a pas pu être lu à la dernière relève, ou pas depuis trois quarts d'heure : pas de
    // relance depuis elle (le prospect a peut-être répondu), jusqu'à la prochaine lecture réussie.
    const illisibles = new Set(st.lectureKo || []);
    const sent = await db.listProspects({ statut: ['envoye', 'relance'], a_repondu: false, envoye_avant: ilYa(RELANCE_JOURS[0]), light: true, order: 'date_envoi', asc: true, limit: 10000 });
    relance = sent.find((p) => relanceDue(p) && p.email && p.canal !== 'sms' && !recentlyTested(p) && !enPause(p) && !p.envoi_en_cours && !registreAttend(st, p) && boiteLibre(p) && !illisibles.has(boiteDe(p)) && lueRecemment(st, boiteDe(p))) || null;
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
const memesChiffres = (t) => String(t || '').replace(/\D/g, '').replace(/^(?:00)?33(?=\d{9}$)/, '0');
const dernieres = (liste, n) => [...new Set(liste)].slice(-n);

// Ce qu'une réponse change sur la fiche fraîche. nous : nos propres numéros (jamais repris comme ceux du prospect).
function ficheApresReponse(cur, r, vus, nous) {
  const date = r.date;
  const suite = {
    messages_vus: dernieres([...(cur.messages_vus || []), ...vus], 60), date_reponse: date, reponse_extrait: r.extrait, reponse_de: r.de || cur.email,
    reponses: [...(cur.reponses || []), { date, de: r.de || cur.email, sujet: (r.sujet || '').slice(0, 150), extrait: r.extrait.slice(0, 800), ...(r.stop ? { stop: true } : {}) }].slice(-12),
    reponse_par: r.par || null, reponse_illisible: !!r.illisible, reponse_doute: !!r.doute, envoi_incertain: null, ...(cur.relance_suspendue === 'envoi' ? { relance_suspendue: null } : {}),
  };
  // Un client signé qui ne veut plus d'e-mails reste un client : son adresse est dans la liste d'opposition, on te prévient.
  if (r.stop) return { ...suite, statut: cur.statut === 'signe' ? 'signe' : 'stop', a_repondu: true, fin_sequence: false, ines_vu: true, rappel_demande: null, rappel_le: null };
  // Arrêté par toi, ou il avait demandé l'arrêt : la fiche ne rouvre pas seule, Inès te montre son message.
  if (cur.statut === 'stop' && !cur.fin_sequence) return { ...suite, ines_vu: false };
  // Message précédent resté sans suite : Inès le garde en tête (« oui, volontiers », puis « plutôt jeudi »).
  const enAttente = ['repondu', 'rdv', 'devis', 'signe'].includes(cur.statut) && cur.reponse_extrait && !(cur.suite_le && new Date(cur.suite_le) >= new Date(cur.date_reponse || 0));
  const ko = new Set([...nous, ...(cur.phones_ko || []).map(memesChiffres)]);
  const tels = (r.telephones || []).filter((t) => !ko.has(memesChiffres(t)));
  const connus = [cur.telephone, ...(cur.phones || [])].filter(Boolean);
  const dejaAppele = !!(cur.appels || []).length;
  const veutUnAppel = (r.veut_appel || (tels.length && dejaAppele)) && (tels.length || connus.length);
  return {
    ...suite, a_repondu: true, ines_vu: false, fin_sequence: false, erreur: null, bounce: false, reponse_precedente: enAttente ? String(cur.reponse_extrait).slice(0, 800) : null,
    ...(['rdv', 'devis', 'signe'].includes(cur.statut) ? {} : { statut: 'repondu' }),
    ...(['ecarte', 'refuse'].includes(cur.statut) ? { rouverte: true } : {}),
    ...(tels.length ? { telephone: telLisible(tels[0]), phones: [...new Map([...tels.map(telLisible), ...connus].map((t) => [memesChiffres(t), t])).values()] } : {}),
    ...(veutUnAppel ? { rappel_demande: { date, moment: 'peu_importe', message: r.extrait.slice(0, 300) }, rappel_le: null } : {}),
  };
}

// Pas là : les relances attendent son retour (9 h ce jour-là), ou 7 jours ouvrés si la date n'est pas lisible.
export function repriseApresAbsence({ retour, date }) {
  return instant(retour || apresJoursOuvres(localParts(new Date(date)).ymd, 7), 9);
}

export async function syncInbox({ client = null, clients = null } = {}) {
  if (!client && !clients && !imapConfigured()) return { replies: 0, bounces: 0 };
  const watched = await conversationsSuivies();
  if (watched.length) await db.activity('standardiste', `Je relève le courrier (${watched.length} conversations en cours)…`);
  const s = await db.settings();
  const equipe = [s.sender.email, s.alertes?.email, s.alertes?.appelant, process.env.ALLOWED_EMAILS].join(' ').split(/[\s,;]+/).filter((e) => e.includes('@'));
  const avant = await db.getState('autopilot');
  let lecture;
  try {
    lecture = await checkInbox(watched, { client, clients, dejaVus: avant.avisVus || [], nous: equipe });
  } catch (err) {
    // Aucune boîte lisible : pas de relance tant que le courrier n'a pas été relu.
    const toutes = boitesLecture().length ? boitesLecture() : boitesEnvoi();
    await db.setState('autopilot', (st) => ({ lectureKo: toutes, essaiLecture: new Date().toISOString(), lectureKoDepuis: Object.fromEntries(toutes.map((b) => [b, st.lectureKoDepuis?.[b] || new Date().toISOString()])) }));
    throw err;
  }
  const { replies, erreurs, vus, absences, arrets, ambigus, avisVus, lues } = lecture;
  for (const e of erreurs) await db.log(`Lecture des réponses impossible (boîte ${e.boite === 'sk' ? 'de SK' : "d'origine"}) : ${e.message}`, 'error');
  if (watched.length && !replies.length && !lecture.bounces.length) await db.activity('standardiste', 'Rien de nouveau dans la boîte');
  const fiche = (id) => watched.find((x) => x.id === id);
  const nous = [s.sender.telephone, ...(s.alertes?.telephones || [])].map(memesChiffres).filter(Boolean);
  const aTraiter = [];
  for (const r of replies) {
    const p = fiche(r.id);
    if (r.stop) {
      for (const e of new Set([p.email, r.de].filter(Boolean))) await db.addOpposition(e);
      // Une réponse qu'Inès allait envoyer seule est annulée.
      await fermerReponse(p.id, 'Il demande à ne plus être contacté : rien ne part');
    }
    await db.updateProspect(r.id, (cur) => ficheApresReponse(cur, r, vus[r.id], nous), r.stop ? 'A demandé à ne plus être contacté' : p.a_repondu ? 'A encore écrit' : 'A répondu');
    await db.log(`Réponse de ${p.nom}${r.stop ? ' (stop)' : ''}${r.de && r.de !== p.email ? ` (depuis ${r.de})` : ''}${r.spam ? ' (trouvée dans les indésirables)' : ''}`);
    await db.activity('standardiste', r.stop ? `${p.nom} demande à ne plus être contacté, c'est noté` : `🔥 ${p.nom} a ${p.a_repondu ? 'encore écrit' : 'répondu'} !`);
    if (r.stop) await prevenirArret(p, r.extrait);
    if (!r.stop) aTraiter.push(r.id);
  }
  // Messages automatiques (absence, accusé de réception) : lus une fois. Absent : les relances sont reportées.
  for (const [id, lus] of Object.entries(vus).filter(([x]) => !replies.some((r) => r.id === x))) {
    const a = absences.find((x) => x.id === id);
    const reprise = a && repriseApresAbsence(a);
    await db.updateProspect(id, (cur) => ({
      messages_vus: dernieres([...(cur.messages_vus || []), ...lus], 60),
      ...(reprise && ['envoye', 'relance'].includes(cur.statut) && reprise > new Date(cur.pas_avant || 0) ? { pas_avant: reprise.toISOString(), absence: { date: a.date, retour: a.retour } } : {}),
    }), reprise && ['envoye', 'relance'].includes(fiche(id).statut) ? `Absent${a.retour ? '' : ' (date de retour inconnue)'} : relances reportées au ${jourFr(reprise)}` : null);
    if (reprise && ['envoye', 'relance'].includes(fiche(id).statut)) await db.activity('standardiste', `${fiche(id).nom} est absent : je reporte les relances au ${jourFr(reprise)}`);
  }
  const rebonds = await traiterRebonds(lecture.echecs);
  await signalerOrphelins(arrets, ambigus, fiche);
  await db.setState('autopilot', (st) => ({
    lastInbox: new Date().toISOString(), essaiLecture: new Date().toISOString(), lectureKo: erreurs.map((e) => e.boite),
    lectures: { ...st.lectures, ...Object.fromEntries(lues.map((b) => [b, new Date().toISOString()])) },
    lectureKoDepuis: Object.fromEntries(erreurs.map((e) => [e.boite, st.lectureKoDepuis?.[e.boite] || new Date().toISOString()])),
    avisVus: dernieres([...(st.avisVus || []), ...avisVus, ...arrets.map((m) => m.messageId), ...ambigus.map((m) => m.messageId)], 400),
    rebonds: [...(st.rebonds || []), ...rebonds].slice(-60),
  }));
  // Inès traite tout de suite les réponses (classe les refus, vous demande pour les intéressés).
  if (replies.length) await traiterReponses({ ids: aTraiter }).catch((err) => db.log(`Inès : ${err.message}`, 'error'));
  if (rebonds.length) await pauseSiTropDeRetours();
  return { replies: replies.length, bounces: lecture.bounces.length };
}

// E-mails revenus. Une fiche qui a répondu n'est jamais écrasée : son adresse marche ; si c'est la réponse d'Inès qui
// est revenue, on te le dit. Renvoie les retours à compter pour la sécurité de la boîte : [{ id, envoi, date }].
async function traiterRebonds(echecs) {
  const comptes = [];
  for (const e of new Map(echecs.map((x) => [x.id, x])).values()) {
    const p = await db.getProspect(e.id);
    if (!p) continue;
    // La confirmation du rendez-vous est revenue (adresse mal comprise au téléphone) : la personne n'a rien reçu.
    // L'avis cite cet e-mail-là ; s'il ne cite rien, c'est le dernier qu'on lui a écrit. Sinon, c'est une autre réponse.
    const c = p.rdv_confirme || p.rdv_a_decommander || p.rdv_ecrit;
    const leBon = c && (e.cite ? e.cite === c.id : new Date(e.date) >= new Date(c.date) - 60_000 && !(p.derniere_reponse && p.derniere_reponse.date > c.date));
    if (leBon && new Date(c.le) > new Date() && String(c.email).toLowerCase() === e.adresse) {
      // rdv_a_decommander : le RDV a été annulé entre-temps, et la personne ne l'a jamais su. Rien à lui dire.
      await db.updateProspect(p.id, (cur) => ({ ...Object.fromEntries(['rdv_confirme', 'rdv_a_decommander'].filter((k) => cur[k]?.id === c.id).map((k) => [k, null])), ...(cur.rdv_ecrit?.id === c.id ? { rdv_ecrit: c.avant || null } : {}), rdv_revenu: e.adresse }), `La confirmation du RDV n'est pas arrivée (${e.adresse} : ${e.code || 'refusée'})`);
      await db.log(`${p.nom} : la confirmation du RDV est revenue en erreur (${e.adresse})`, 'error');
      if (p.rdv_le) await prevenir(`${p.nom} n'a pas reçu la confirmation du RDV`, `Le RDV du ${jourFr(p.rdv_le)} à ${heureFr(p.rdv_le)} tient toujours, mais l'e-mail envoyé à ${e.adresse} est revenu${e.code ? ` (code ${e.code})` : ''}.\n\n${p.telephone ? `Rappelle au ${p.telephone} pour avoir la bonne adresse` : 'Demande la bonne adresse'}, puis utilise « Lui confirmer par e-mail » sur sa fiche, dans Suivi.`, { equipe: true });
      continue;
    }
    if (p.a_repondu) {
      if (e.cite ? (p.message_ids || []).includes(e.cite) : p.derniere_reponse && new Date(e.date) > new Date(p.derniere_reponse.date)) {
        await db.updateProspect(p.id, { suite_le: null }, `Notre réponse n'est pas arrivée (${e.adresse} : ${e.code || 'refusée'})`);
        await db.log(`${p.nom} : notre réponse est revenue en erreur (${e.adresse})`, 'error');
        await prevenir(`Notre réponse à ${p.nom} n'est pas arrivée`, `Son serveur a refusé l'e-mail envoyé à ${e.adresse}${e.code ? ` (code ${e.code})` : ''}.\n\nSon message était : « ${(p.reponse_extrait || '').slice(0, 400)} »${p.telephone ? `\n\nLe plus simple est de l'appeler : ${p.telephone}` : ''}`);
      }
      continue;
    }
    // Une conversation déjà terminée (fin de séquence) n'a plus rien à envoyer : l'erreur n'y change rien. Pareil si
    // l'adresse a changé depuis, si la fiche a quitté la file, ou si l'avis date d'avant notre dernier e-mail.
    const envoi = (p.relances || []).at(-1)?.date || p.date_envoi;
    if (p.fin_sequence || p.bounce || !p.date_envoi || String(p.email).toLowerCase() !== e.adresse || !['envoye', 'relance', 'erreur'].includes(p.statut)) continue;
    if (!e.cite && new Date(e.date) < new Date(envoi) - 3600_000) continue;
    comptes.push({ id: p.id, envoi: p.date_envoi, date: e.date });
    // Le site affichait une autre adresse : on la tente avant de passer au téléphone (premier e-mail seulement,
    // l'e-mail approuvé repart tel quel). Les adresses revenues sont gardées pour ne jamais les retenter. Message
    // refusé par un filtre anti-spam : l'adresse existe, en essayer une autre n'arrangerait rien.
    const ko = [...new Set([...(p.emails_ko || []), ...(e.filtre ? [] : [String(p.email).toLowerCase()])].filter(Boolean))];
    const suivante = !e.filtre && (p.emails || []).find((x) => !ko.includes(String(x).toLowerCase()) && !adresseHorsEntreprise(x));
    if (suivante && !(p.relances || []).length) {
      await db.updateProspect(p.id, (cur) => (cur.a_repondu || cur.statut !== p.statut ? null : { email: suivante, emails_ko: ko, statut: 'approuve', date_envoi: null, message_id: null, message_ids: dernieres([...(cur.message_ids || []), ...nosIdentifiants(cur)], 30), envoi_incertain: null, relance_suspendue: cur.relance_suspendue === 'envoi' ? null : cur.relance_suspendue ?? null, bounce: false, rebonds: (cur.rebonds || 0) + 1, erreur: null }),
        `E-mail revenu (${p.email}) : nouvel essai avec ${suivante}`);
      await db.activity('standardiste', `${p.nom} : ${p.email} n'existe pas, je réessaie avec ${suivante}, l'autre adresse de son site`);
      continue;
    }
    if (e.filtre) await versLeTelephone(p, "E-mail refusé par le filtre anti-spam de l'entreprise", { erreur: 'E-mail refusé par le filtre anti-spam', bounce: true });
    else await versLeTelephone(p, 'E-mail revenu en erreur (adresse invalide)', { erreur: 'E-mail non distribué (adresse invalide)', bounce: true, emails_ko: ko });
  }
  return comptes;
}

// Rendez-vous, devis ou client en cours : un « stop » ne passe pas inaperçu.
async function prevenirArret(p, message) {
  const etape = { rdv: 'Vous aviez un rendez-vous', devis: 'Vous aviez un devis en cours', signe: "C'est un client" }[p.statut];
  if (!etape) return;
  await prevenir(`${p.nom} demande à ne plus être contacté`, `${etape}. Son message : « ${String(message).slice(0, 600)} »\n\nJ'ai arrêté les e-mails${p.statut === 'signe' ? " : son adresse est dans la liste d'opposition (Réglages). Appelle-le pour savoir ce qu'il veut dire." : " et classé la fiche « stop ». Si c'est une erreur, tu peux annuler sur la fiche."}`);
}

// « STOP » qu'aucune fiche suivie n'explique (envoyé depuis une adresse personnelle, conversation ancienne) : l'adresse
// n'est plus jamais contactée, et on te le dit pour que tu retrouves l'entreprise. Réponse qui peut concerner plusieurs
// fiches : on ne devine pas, on te la signale. Une seule fois chacun.
async function signalerOrphelins(arrets, ambigus, fiche) {
  for (const m of arrets) {
    await db.addOpposition(m.de);
    let p = (await db.listProspects({ email: m.de, limit: 5 }))[0]
      || (m.ref && (await db.listProspects({ envoye: true, light: true, order: 'date_envoi', limit: 10000 })).find((x) => x.id.startsWith(m.ref)));
    if (p?.doublon_de && p.statut === 'ecarte') p = await db.getProspect(p.doublon_de) || p;
    if (p) {
      if (p.email) await db.addOpposition(p.email);
      await fermerReponse(p.id, 'Il demande à ne plus être contacté : rien ne part');
      // Un client reste un client : on arrête seulement de lui écrire.
      await db.updateProspect(p.id, (cur) => ({ statut: cur.statut === 'signe' ? 'signe' : 'stop', fin_sequence: false, a_repondu: !!cur.date_envoi || !!cur.a_repondu, date_reponse: m.date, rappel_le: null, rappel_demande: null }), `A demandé à ne plus être contacté (depuis ${m.de})`);
      await db.activity('standardiste', `${p.nom} demande à ne plus être contacté, c'est noté`);
      await prevenirArret(p, m.sujet || 'STOP');
      continue;
    }
    await db.log(`« STOP » reçu de ${m.de}, sans fiche correspondante : l'adresse est dans la liste d'opposition`, 'warn');
    await db.activity('standardiste', `Un « STOP » de ${m.de} que je ne sais pas rattacher : à regarder`, 'error');
    await prevenir('Un « STOP » que je ne sais pas rattacher', `${m.de} demande à ne plus être contacté, mais aucune fiche ne porte cette adresse. Elle est dans la liste d'opposition.\n\nSi tu reconnais l'entreprise, ouvre sa fiche et passe-la en « Stop », sinon elle pourrait encore recevoir une relance.`);
  }
  for (const m of ambigus) {
    const noms = m.ids.map((id) => fiche(id)?.nom).filter(Boolean).slice(0, 6).join(', ');
    await db.log(`Message de ${m.de} (« ${m.sujet} ») : peut concerner ${noms}. À lire dans ta boîte`, 'warn');
    await prevenir(`Une réponse à rattacher : ${m.de}`, `Ce message peut concerner plusieurs fiches (${noms}), je n'ai donc rien changé.\n\nObjet : ${m.sujet}\n\nLis-le dans ta boîte, puis note la réponse sur la bonne fiche.`);
  }
}

// Trop d'adresses invalides abîme la réputation de la boîte : pause. Sur les 20 derniers premiers e-mails, retours
// compris même si la fiche est déjà repartie vers une autre adresse. Il en faut au moins deux : un seul retour sur dix
// envois ne dit rien.
// Seuls les e-mails partis depuis la dernière reprise comptent : sans ça, après une pause, aucun nouvel envoi ne
// pouvait faire baisser le taux, et chaque ancien retour tardif remettait l'autopilote en pause (blocage complet).
// Et seulement quand une relève a trouvé de nouveaux retours : sinon, après correction des adresses et reprise,
// les mêmes anciens retours remettaient l'autopilote en pause un quart d'heure plus tard.
async function pauseSiTropDeRetours() {
  const st = await db.getState('autopilot');
  if (!st.running) return;
  const depuis = st.repriseAt ? new Date(st.repriseAt).getTime() : 0;
  const cle = (id, envoi) => `${id}|${new Date(envoi).getTime()}`;
  const revenus = new Map((st.rebonds || []).map((r) => [cle(r.id, r.envoi), r.envoi]));
  const envois = new Map((await db.listProspects({ envoye: true, light: true, order: 'date_envoi', limit: 30 }))
    .filter((p) => p.canal !== 'sms').map((p) => [cle(p.id, p.date_envoi), { date: p.date_envoi, ko: !!p.bounce }]));
  for (const [k, date] of revenus) envois.set(k, { date, ko: true });
  const derniers = [...envois.values()].filter((e) => new Date(e.date).getTime() >= depuis).sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 20);
  const ko = derniers.filter((e) => e.ko).length;
  if (derniers.length >= 10 && ko >= 2 && ko / derniers.length > (await db.settings()).maxBounceRate) {
    await stop(`${Math.round((ko / derniers.length) * 100)} % des derniers e-mails sont revenus en erreur : vérifie la qualité des adresses avant de reprendre`);
  }
}

// Trois e-mails sans réponse : si l'on a un téléphone (et que le réglage le permet), la fiche passe dans « À appeler »
// avec un script de rappel (« je vous ai écrit il y a quelques semaines ») ; sinon la conversation s'arrête là.
// Dans les deux cas, une réponse tardive à l'e-mail reste lue.
export async function finDeSequence(p, s) {
  const full = await db.getProspect(p.id);
  if (!full || full.a_repondu || !['envoye', 'relance'].includes(full.statut)) return;
  // Relances suspendues le temps que tu dises si c'est le bon site : ta décision d'abord, même si le message a vieilli.
  if (full.relance_suspendue === 'site' && !doitStopper(full)) return;
  // Site qui n'est sans doute pas le sien : son numéro ne l'est peut-être pas non plus, on n'appelle pas.
  const tel = full.relance_suspendue === 'site' ? null : full.telephone || (full.phones || [])[0];
  const n = 1 + (full.relances || []).length;
  const motif = relancePerimee(full) ? 'Dernier message trop ancien pour être relancé' : 'Sans réponse après 2 relances';
  const encore = (patch) => (cur) => (cur.a_repondu || cur.statut !== full.statut ? null : patch);
  if (s.appelApresSequence !== false && tel) {
    await db.updateProspect(full.id, encore({ statut: 'a_appeler', fin_sequence: true, telephone: tel, script_appel: callScript({ ...full, fin_sequence: true }, s.sender) }), `${motif} : passe dans « À appeler »`);
    await db.activity('standardiste', `${full.nom} n'a pas répondu à ${n > 1 ? `nos ${n} e-mails` : 'notre e-mail'} : je l'ajoute aux appels (${tel})`);
  } else {
    await db.updateProspect(full.id, encore({ statut: 'stop', fin_sequence: true }), motif);
  }
}

// ---------- Un tour ----------
async function sendStep(s, now) {
  const st = await db.getState('autopilot');
  if (!st.running || !inWindow(s, now) || Date.now() < (st.nextAt || 0)) return;
  if (!(await db.lock('send', 600))) return;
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
      // Refus lu au registre à l'instant, ou registre injoignable : rien n'est parti, ce tour ne compte pas non plus.
      else if ((await sendFirst(action.p))?.registre) { await db.setState('autopilot', { nextAt: Date.now() }); return; }
      await db.setState('autopilot', { lastAction: { date: new Date().toISOString(), type: action.type, nom: action.p.nom }, pannes: 0, refusSuite: 0 });
    } catch (err) {
      await db.log(`${action.p.nom} : ${err.message}`, 'error');
      const genre = genreErreurEnvoi(err);
      if (genre === 'boite') await pauserBoite(boiteDe(action.p), err.message);
      else if (genre === 'connexion') await stop(`la boîte d'envoi refuse la connexion (${err.message})`);
      else if (genre === 'panne') {
        // La boîte d'envoi ne répond pas : la fiche reste en file et repartira ; trois pannes de suite, on s'arrête.
        const pannes = (st.pannes || 0) + 1;
        await db.setState('autopilot', { pannes });
        if (pannes >= 3) await stop(`la boîte d'envoi ne répond pas (${err.message})`);
      } else if (genre === 'passagere') {
        // Refus temporaire propre à ce destinataire (boîte pleine, domaine en panne) : trois essais, puis la fiche
        // passe en erreur pour ne pas bloquer les suivantes. L'autopilote, lui, continue.
        const essais = (action.p.essais_envoi || 0) + 1;
        if (essais >= 3) await db.updateProspect(action.p.id, { statut: 'erreur', erreur: err.message, erreur_le: new Date().toISOString(), essais_envoi: essais }, `Erreur d'envoi après ${essais} essais : ${err.message}`);
        else await db.updateProspect(action.p.id, { essais_envoi: essais });
      } else if (genre === 'refus') {
        // Destinataire refusé par le serveur (adresse inconnue) : comme un e-mail revenu, il faudra corriger l'adresse
        // avant de pouvoir remettre la fiche en file. Trois messages différents refusés de suite : c'est plutôt notre
        // boîte, elle se repose avant d'abîmer d'autres fiches.
        await db.updateProspect(action.p.id, { statut: 'erreur', erreur: err.message, erreur_le: new Date().toISOString(), ...(adresseRefusee(err) ? { bounce: true } : {}) }, `Erreur d'envoi : ${err.message}`);
        const { refusSuite } = await db.setState('autopilot', (x) => ({ refusSuite: (x.refusSuite || 0) + 1 }));
        if (refusSuite >= 3) { await db.setState('autopilot', { refusSuite: 0 }); await pauserBoite(boiteDe(action.p), err.message); }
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
  await suivis({ now });
  // Lundi matin (ou premier jour ouvré de la semaine) : bilan de la semaine écoulée, avec les conseils chiffrés.
  const semaine = lundiDe(local.ymd);
  // Un verrou par semaine, gardé sept jours : le bilan ne part jamais deux fois.
  if (ap.lastBilanSemaine !== semaine && local.hour >= 8 && jourOuvre(local.ymd) && (await db.lock(`bilan:${semaine}`, 7 * 86400))) {
    await db.setState('autopilot', { lastBilanSemaine: semaine });
    const { bilanSemaine } = await import('./resultats.js');
    await bilanSemaine({ now }).catch((err) => db.log(`Bilan de la semaine : ${err.message}`, 'error'));
  }
  // Entretien des fiches une fois par jour ouvré : refus de prospection au registre, contacts retrouvés dans les listes publiques.
  // Pas arrivé au bout (programme coupé, registre en panne) : deux autres essais dans la journée, à deux heures d'écart.
  const essaisEntretien = ap.lastEntretien === local.ymd ? ap.entretienEssais || 1 : 0;
  if (ap.entretienFait !== local.ymd && essaisEntretien < 3 && local.hour >= 8 && jourOuvre(local.ymd) && !(essaisEntretien && (await db.jobsPending('entretien'))) && (await db.lock('entretien', 2 * 3600))) {
    await db.setState('autopilot', { lastEntretien: local.ymd, entretienEssais: essaisEntretien + 1 });
    await db.addJobs([{ type: 'entretien', payload: {}, priority: 5 }]);
  }
  const sup = await db.getState('supervision');
  const ouvert = (!s.joursOuvres || jourOuvre(local.ymd)) && local.hour >= s.activeFrom - 1 && local.hour < s.activeTo + 1;
  if (ouvert && (!sup.derniereRonde || Date.now() - sup.derniereRonde > 55 * 60_000) && (await db.lock('ronde', 120))) {
    await ronde({ local, settings: s, baseUrl }).catch((err) => console.error('ronde :', err.message));
  }
}

// Ce qui n'attend pas le prochain jour ouvré : confirmations et rappels de RDV, alertes qui n'ont pas pu partir. Appelé à
// chaque passage de la tâche planifiée, week-end compris (un RDV noté le samedi pour le lundi matin doit être confirmé).
export async function suivis({ now = new Date() } = {}) {
  await reprendreAlertes().catch((err) => db.log(`Alertes en attente : ${err.message}`, 'error'));
  if (await db.lock('rdv', 60)) await suivreRdv({ now }).catch((err) => db.log(`Suivi des RDV : ${err.message}`, 'error'));
}

// Le QG tourne-t-il ? Pour le veilleur externe (GitHub Actions toutes les 30 minutes) : la tâche planifiée passe
// toutes les 5 minutes, les jours ouvrés de 6 h à 19 h 59 UTC. Plus de 30 minutes sans passage dans ces heures :
// « ok: false », et GitHub envoie un e-mail. Aucune donnée de prospection dans la réponse.
export async function sante(now = new Date()) {
  const { tick, reveil } = await db.getState('veille');
  const minutes = tick ? Math.round((now - new Date(tick)) / 60_000) : null;
  const jour = now.getUTCDay();
  const heure = now.getUTCHours() + now.getUTCMinutes() / 60;
  const attendu = jour >= 1 && jour <= 5 && heure >= 6.5 && heure < 20;
  return { ok: !attendu || (minutes != null && minutes <= 30 && !workerMuet(reveil, now)), minutes, attendu };
}
// Le worker (envois, courrier, chasse) est réveillé par la tâche planifiée et dit quand il a fini. Réveillé depuis plus
// de 30 minutes sans avoir jamais fini : il ne tourne plus, même si la tâche planifiée, elle, passe toujours.
export const workerMuet = (reveil, now = new Date()) => !!reveil && now - new Date(reveil) > 30 * 60_000;
// Passage de la tâche planifiée. Après un silence (nuit, week-end), un vieux réveil resté sans réponse ne compte plus.
export const noterPassage = (now = new Date()) => db.setState('veille', (st) => ({ tick: now.toISOString(), ...(now - new Date(st.tick || 0) > 30 * 60_000 ? { reveil: null } : {}) }));
export const noterReveil = (now = new Date()) => db.setState('veille', (st) => (st.reveil ? null : { reveil: now.toISOString() }));
// Le worker a fini son tour, ou il s'est arrêté sur une erreur (le réveil reste alors sans réponse).
export const noterWorker = (erreur = null) => db.setState('veille', erreur ? { workerErreur: { date: new Date().toISOString(), message: String(erreur).slice(0, 200) } } : { reveil: null, worker: new Date().toISOString(), workerErreur: null });

// Relève du courrier tous les quarts d'heure ; après une panne de lecture aussi (pas à chaque tour).
const releveDue = (st, now = new Date()) => now - Math.max(new Date(st.lastInbox || 0), new Date(st.essaiLecture || 0)) > INBOX_EVERY_MS;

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
  // Envoi interrompu (coupure, arrêt du programme) : à vérifier, même autopilote arrêté.
  if (Object.values(st.envois || {}).some((d) => now - new Date(d) > TRACE_MS)) return 'envoi à vérifier';
  if (imapConfigured() && releveDue(st, now) && ((await db.countProspects({ statut: SUIVIS, envoye_apres: ilYa(2 * SUIVI_JOURS, now) })) || (await db.countProspects({ statut: SUIVIS, ecrit_apres: ilYa(SUIVI_JOURS, now) })))) return 'relève du courrier';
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

  // Envois interrompus : retrouvés dans « Envoyés », sinon Inès te demande. Rien ne repart tout seul.
  await reprendreEnvois().catch((err) => db.log(`Vérification des envois interrompus : ${err.message}`, 'error'));

  // Le courrier d'abord : une réponse arrivée juste avant la fin de séquence est vue avant l'arrêt.
  if (imapConfigured() && releveDue(st, now) && (await db.lock('inbox', 600))) {
    try { await syncInbox(); } catch (err) { await db.log(`Lecture des réponses impossible : ${err.message}`, 'error'); } finally { await db.unlock('inbox'); }
  }

  // Fin de séquence : plus de réponse après la dernière relance, ou message trop ancien pour être relancé. La
  // conversation reste suivie (réponse tardive).
  const finies = await db.listProspects({ statut: ['envoye', 'relance'], a_repondu: false, envoye_avant: ilYa(STOP_APRES_JOURS, now), light: true, order: 'date_envoi', asc: true, limit: 10000 });
  for (const p of finies) if (p.canal !== 'sms' && !p.envoi_en_cours && (doitStopper(p, now) || relancePerimee(p, now))) await finDeSequence(p, s);

  // Entretien en cours (quelques minutes, une fois par jour) : une fiche dont l'entreprise refuse la prospection peut
  // encore être dans la file, on attend qu'elle ait été relue.
  if (!(await db.jobsPending('entretien'))) await sendStep(s, now);
  if (jobs) await processJobs({ deadline });
}
