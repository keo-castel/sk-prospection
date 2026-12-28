// Inès, la superviseure : le relais entre l'équipe d'agents et vous.
// - Elle valide à votre place ce qui est sans risque (messages en attente, refus, « stop »), selon ses réglages.
// - Les messages à valider, elle les tranche seule (corriger, passer au téléphone ou écarter) : elle ne vous pose une
//   question que pour ce qui compte vraiment (réponse d'un prospect, projet client, argent).
// - Elle vous prévient par e-mail quand c'est urgent (prospect intéressé).
import crypto from 'node:crypto';
import * as db from './db.js';
import { generateJSON, aiInfo } from './ai/providers.js';
import { suggestReply, writeMessage } from './ai/tasks.js';
import { sendEmail, smtpConfigured, imapConfigured, fromAddress, dejaEcrit, boiteDe, nosIdentifiants } from './mailer.js';
import { expedier, envoiConfirme, premierARefaire, genreErreurEnvoi, pauserBoite, enPauseBoite } from './envoi.js';
import { demandeArret, refusNet } from './courrier.js';
import { prevenir } from './prevenir.js';
import { localParts, jourFerie, jourOuvre, apresJoursOuvres, instant, jourFr, heureFr } from './calendrier.js';
import { validate, signatureAJour } from './pipeline.js';
import { resigner, controleReponse } from './rules.js';
import { lienPourEmail } from './apercu.js';
import * as gestion from './gestion.js';
import * as compta from './compta.js';
import { niveauSuivant } from './impayes.js';
import { jourCourt, nomMois, paiementPossibleLe, retractationJusquau } from './fiscal.js';
import * as projets from './projets.js';
import { env } from './env.js';
import { domaineRecoitMails, domaineEmail } from './adresses.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const DAY = 86400_000;

export const DEFAULT_REGLAGES = {
  approuverMessages: true, // relit les messages « À valider » et approuve ceux qui sont sans risque
  deciderMessages: true, // tranche seule sur les messages douteux (corriger, téléphone ou écarter) au lieu de demander
  corrigerMessages: true, // corrige une affirmation douteuse puis approuve
  classerRefus: true, // « stop » → liste d'opposition ; « pas intéressé » → classé, sans réponse
  notifierEmail: true, // e-mail quand un prospect est intéressé ou qu'une question est urgente
  lancerProjets: false, // lance Karim seule quand le cahier des charges est prêt et l'acompte payé
  repondreSansMoi: true, // prospect intéressé ou qui pose une question : sa réponse part seule si tu n'as rien dit en 2 h
  telephoneSiAdresse: true, // adresse qui n'est pas celle de l'entreprise et téléphone connu : la fiche passe dans « À appeler »
  relancerDevis: true, // première relance d'un devis resté 5 jours sans signature
  rappelerPaiements: true, // premier rappel d'une facture en retard
  monterPlafond: true, // ajuste chaque semaine le plafond d'e-mails (+5 jusqu'à 50 si presque rien ne revient en erreur)
  maxRevuesParRonde: 8,
};
// Délai laissé pour dire non avant qu'Inès envoie seule une réponse à un prospect.
export const DELAI_REPONSE_AUTO = 2 * 3600_000;

const complet = (st) => ({ questions: [], fait: [], dejaPose: {}, ...st, reglages: { ...DEFAULT_REGLAGES, ...st?.reglages } });
const state = async () => complet(await db.getState('ines'));
// patch : objet, ou fonction qui reçoit l'état frais. Une question peut arriver pendant qu'une autre se referme (relève
// du courrier, ronde, écran) : on modifie toujours à partir de l'état du moment.
const save = (patch) => db.setState('ines', typeof patch === 'function' ? (st) => patch(complet(st)) : patch);
const majQuestions = (fn) => save((st) => ({ questions: st.questions.map(fn) }));
const refermee = (q, choix, resultat) => ({ ...q, auto_at: null, statut: 'traitee', reponse: { choix, date: now(), resultat } });
// Le prospect a encore écrit, ou demande l'arrêt : ce qu'on attendait de toi à son sujet n'a plus lieu d'être.
export const fermerReponse = (ref, motif) => majQuestions((q) => (q.statut === 'ouverte' && q.ref === ref && ['reponse', 'envoi'].includes(q.type) ? refermee(q, 'auto', motif) : q));

export async function reglages() { return (await state()).reglages; }
export async function setReglages(patch) {
  const { reglages: r } = await save((st) => {
    const suite = { ...st.reglages, ...patch };
    return { reglages: { ...suite, maxRevuesParRonde: Math.max(0, Math.min(30, +suite.maxRevuesParRonde || 0)) } };
  });
  return r;
}

// Ce qu'Inès a fait seule (visible dans l'onglet Inès).
async function journal(action, detail = '') {
  await save((st) => ({ fait: [{ date: now(), action, detail }, ...st.fait].slice(0, 150) }));
  await db.activity('superviseur', `${action}${detail ? ` : ${detail}` : ''}`.slice(0, 220));
}

// Les questions ouvertes restent toutes ; des questions traitées, on garde les 60 dernières (chacune porte le texte
// d'un message : sans élagage, l'état d'Inès grossissait à chaque question et se relisait en entier à chaque ronde).
export const elaguer = (questions) => {
  let traitees = 0;
  return questions.filter((q) => q.statut === 'ouverte' || ++traitees <= 60);
};

// Une question pour vous, sans doublon (même sujet ouvert, ou posé il y a moins de 3 jours). remplacer : la question
// ouverte sur le même sujet est périmée (le prospect a encore écrit), celle-ci prend sa place. appel : il attend un coup
// de fil, la personne qui appelle est prévenue aussi.
async function demander({ remplacer = false, appel = false, ...q }) {
  const key = q.cle || `${q.type}:${q.ref}`;
  let question = null;
  await save((st) => {
    question = null;
    const ouverte = (x) => x.key === key && x.statut === 'ouverte';
    if (!remplacer && (st.questions.some(ouverte) || (st.dejaPose[key] && Date.now() - st.dejaPose[key] < 3 * DAY))) return null;
    question = { id: crypto.randomUUID(), key, statut: 'ouverte', urgence: 'normale', created_at: now(), ...q };
    const recentes = Object.fromEntries(Object.entries(st.dejaPose).filter(([, t]) => Date.now() - t < 30 * DAY));
    return { questions: elaguer([question, ...st.questions.map((x) => (ouverte(x) ? refermee(x, 'auto', 'Il a encore écrit : voir la nouvelle question') : x))]), dejaPose: { ...recentes, [key]: Date.now() } };
  });
  if (!question) return null;
  await db.activity('superviseur', `J'ai une question pour toi : ${q.titre}`);
  if (question.urgence === 'haute') {
    const depart = question.auto_at && `\n\nSans avis contraire, cette réponse part ${quand(question.auto_at)} :\n\n${question.texte}`;
    const attente = !question.auto_at && question.texte ? `\n\nJe te propose cette réponse (elle attend ton feu vert) :\n\n${question.texte}` : '';
    await notifier(`Inès : ${q.titre}`, `${q.detail || ''}${depart || attente}\n\nRéponds-moi dans Le QG, onglet Inès.`, { equipe: appel }).catch(() => {});
  }
  return question;
}
const quand = (d) => { const l = localParts(new Date(d)); return l.ymd === localParts(new Date()).ymd ? `après ${heureFr(d)}` : `${jourFr(d)} après ${heureFr(d)}`; };

// E-mail à Kéo : par les alertes du QG si leurs adresses sont réglées (Réglages › Alertes), sinon à la tienne.
async function notifier(subject, text, { equipe = false } = {}) {
  const st = await state();
  if (!st.reglages.notifierEmail || !smtpConfigured()) return;
  const s = await db.settings();
  if ((s.alertes?.email || (equipe && s.alertes?.appelant)) && await prevenir(subject, text, { page: 'ines', equipe })) return;
  const to = s.sender.email || env('ALLOWED_EMAILS').split(/[\s,;]+/)[0] || fromAddress();
  if (to) await sendEmail({ to, subject, text, senderName: 'Inès · Le QG', interne: true });
}

export async function questionsOuvertes() {
  return (await state()).questions.filter((q) => q.statut === 'ouverte');
}

// ---------- 1. Messages en attente de validation ----------
const REVUE = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['ok', 'corriger', 'demander'] },
    raison: { type: 'string' },
    objet_corrige: { type: 'string' },
    corps_corrige: { type: 'string' },
  },
  required: ['verdict', 'raison', 'objet_corrige', 'corps_corrige'],
};
const SYSTEM_REVUE = `Tu es Inès, superviseure de l'équipe de prospection de SK Automation. Tu relis un e-mail de prospection B2B avant son envoi.
Il est « sans risque » si : chaque affirmation sur l'entreprise est soutenue par les faits ou l'extrait du site fournis ; le ton est poli, vouvoyé, sans pression ; il n'y a ni chiffre inventé, ni promesse de résultat, ni prix.
- verdict "ok" : envoyable tel quel (recopie l'objet et le corps à l'identique).
- verdict "corriger" : une phrase pose problème (affirmation invérifiable, maladresse) : renvoie l'objet et le corps COMPLETS corrigés, en ne touchant qu'à ce qui pose problème, sans modifier la salutation, la signature ni la phrase de désinscription.
- verdict "demander" : tu doutes de l'opportunité de l'envoi (entreprise atypique, sujet sensible, cible incertaine) : explique pourquoi dans la raison.`;

const REVUE_SEULE = { ...REVUE, properties: { ...REVUE.properties, verdict: { type: 'string', enum: ['ok', 'corriger', 'telephoner', 'ecarter'] } } };
const SYSTEM_REVUE_SEULE = `Tu es Inès, superviseure de l'équipe de prospection de SK Automation. Tu relis un e-mail de prospection B2B avant son envoi, et tu décides seule : personne ne relira après toi.
Il est « sans risque » si : chaque affirmation sur l'entreprise est soutenue par les faits ou l'extrait du site fournis ; le ton est poli, vouvoyé, sans pression ; il n'y a ni chiffre inventé, ni promesse de résultat, ni prix.
- verdict "ok" : envoyable tel quel (recopie l'objet et le corps à l'identique).
- verdict "corriger" : une ou plusieurs phrases posent problème (affirmation invérifiable ou supposée, résultat promis, maladresse, nom de destinataire absent de l'extrait) : renvoie l'objet et le corps COMPLETS corrigés, en ne touchant qu'à ce qui pose problème. Si le nom du destinataire n'est pas vérifiable, la salutation devient « Bonjour, ». Ne modifie ni la signature ni la phrase de désinscription. C'est le bon choix pour tout doute qui porte sur le texte.
- verdict "telephoner" : l'entreprise est bien la cible, mais l'adresse d'envoi ou le site cité ne sont pas sûrement les siens : un appel est plus sûr.
- verdict "ecarter" : l'extrait décrit une autre entreprise que la fiche, ou l'envoi serait déplacé (activité sans rapport, sujet sensible).
Dans la raison, une phrase courte et simple.`;

const telephoneDe = (p) => p.telephone || (p.phones || [])[0] || null;
const avecTelephone = (p, options) => (telephoneDe(p) ? [...options.slice(0, -1), { id: 'appeler', label: 'Passer au téléphone' }, options.at(-1)] : options);
// Adresse qui ne peut pas être celle de l'entreprise (exemple, médiateur, service, faute de frappe, prestataire du site).
const adresseImpossible = (v) => (v.checks || []).some((c) => !c.ok && ['adresse', 'prestataire'].includes(c.id));

async function versLeTelephone(p, motif) {
  const { versLeTelephone: bascule } = await import('./autopilot.js');
  await bascule(p, motif);
}

// Inès met la fiche de côté sans te demander : au téléphone si elle a un numéro, sinon écartée avec la raison.
// Tu retrouves ses décisions dans son journal (onglet Inès), dans « À appeler » et dans les fiches écartées.
async function mettreDeCote(p, motif, { appel = true } = {}) {
  if (appel && telephoneDe(p)) {
    await versLeTelephone(p, `Inès : ${motif}`.slice(0, 200));
    await journal(`J'ai passé ${p.nom} dans « À appeler »`, motif);
    return 'telephone';
  }
  await db.updateProspect(p.id, { statut: 'ecarte', raison_ecart: `Écarté par Inès : ${motif}`.slice(0, 200) }, `Écarté par Inès : ${motif}`.slice(0, 200));
  await journal(`J'ai écarté ${p.nom}`, motif);
  return 'ecarte';
}

// Ce que le contrôle seul permet de trancher, avant toute relecture (et sans IA) : adresse ou site qui ne sont pas
// ceux de l'entreprise. Adresse trouvée sur son site mais sur un autre domaine (souvent une autre marque du groupe) :
// téléphone si l'on peut, sinon on la garde si ce domaine reçoit bien des e-mails.
async function trancherAvantRelecture(p, v) {
  const rate = (id) => (v.checks || []).some((c) => c.id === id && !c.ok);
  if (adresseImpossible(v)) return { decision: await mettreDeCote(p, `${p.email} n'est pas l'adresse de l'entreprise`) };
  if (rate('site')) return { decision: await mettreDeCote(p, `le site trouvé (${p.audit?.domain || p.site}) n'est sans doute pas le sien`) };
  // Adresse trouvée sur le site de l'entreprise, mais sur un autre domaine (initiales, groupe… ou prestataire).
  if (rate('domaine_email')) {
    const domaine = domaineEmail(p.email);
    if (!(await domaineRecoitMails(domaine).catch(() => false))) return { decision: await mettreDeCote(p, `${domaine} ne reçoit pas d'e-mails`) };
    // Avec l'IA, elle juge à la relecture si ce domaine est celui de l'entreprise. Sans IA : téléphone s'il y en a un.
    if (aiInfo().configured) return { p, adresseADoute: domaine };
    if (telephoneDe(p)) return { decision: await mettreDeCote(p, `adresse sur un autre domaine que son site (${domaine}), téléphone plus sûr`) };
    const garde = avecDerogation(p, 'domaine_email');
    await db.updateProspect(p.id, { derogations: garde.derogations }, `Inès garde l'adresse ${p.email} : trouvée sur le site de l'entreprise, et ${domaine} reçoit des e-mails`);
    return { p: garde, adresseGardee: true };
  }
  return { p };
}

const avecDerogation = (p, id) => ({ ...p, derogations: [...new Set([...(p.derogations || []), id])] });

// Le message ne passe pas le contrôle malgré la relecture : signature remise, puis texte type (toujours conforme).
async function reparer(p, cible) {
  const { sender } = await db.settings();
  const resigne = { ...cible, message: resigner(cible.message, sender) };
  let v = await validate(resigne);
  if (v.ok) return { cible: resigne, v, note: 'signature remise' };
  const t = await writeMessage(p, { useAI: false });
  const type = { ...p, objet: t.objet, message: t.corps, accroche_detail: null };
  v = await validate(type);
  if (v.ok) return { cible: type, v, note: 'texte type, le message rédigé ne passait pas le contrôle' };
  return { v };
}

// Le contrôle refuse le message : la question dit ce qui est possible. Un point de style se lève (« approuver quand
// même ») ; une adresse douteuse, une signature ou une mention de désinscription manquante, non : il faut corriger.
async function demanderMessageRefuse(p, cible, v) {
  if (v.fermes?.length) {
    return demander({ type: 'message', ref: p.id, titre: `Le message pour ${p.nom} ne peut pas partir tel quel`, detail: `${v.errors.join(' · ')}. Corrige la fiche dans « À valider » (adresse, texte), ou écarte-la.`, objet: cible.objet, texte: cible.message, options: avecTelephone(p, [{ id: 'moi', label: "Je m'en occupe" }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }]) });
  }
  return demander({ type: 'message', ref: p.id, titre: `Le message pour ${p.nom} ne passe toujours pas`, detail: v.errors.join(' · '), objet: cible.objet, texte: cible.message, options: avecTelephone(p, [{ id: 'approuver', label: 'Approuver quand même', tone: 'primary' }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }]) });
}

async function revoirMessage(p, r) {
  p = await signatureAJour(p);
  // Contrôle refait à chaque relecture : celui gardé sur la fiche date de la rédaction (règles et réglages ont pu changer).
  let v = await validate(p);
  if ((v.errors || []).some((e) => /Aucune adresse|opposition/i.test(e))) return 'ignore';
  // L'adresse ne peut pas être celle de l'entreprise : inutile de relire le texte, on passe au téléphone si l'on peut.
  if (r.telephoneSiAdresse && adresseImpossible(v) && telephoneDe(p)) {
    await versLeTelephone(p, `Adresse inutilisable (${p.email})`);
    await journal(`J'ai passé ${p.nom} dans « À appeler »`, `${p.email} n'est pas l'adresse de l'entreprise`);
    return 'telephone';
  }
  const seule = !!r.deciderMessages;
  // Domaine qui ne reçoit pas d'e-mails : l'envoi serait refusé à chaque fois. On tranche ici, avant de payer une
  // relecture (sinon la fiche revenait en relecture après chaque envoi annulé, et l'IA la revalidait sans fin).
  if ((await domaineRecoitMails(domaineEmail(p.email)).catch(() => null)) === false) {
    if (seule) return mettreDeCote(p, `${domaineEmail(p.email)} ne reçoit pas d'e-mails`);
    await demander({ type: 'message', ref: p.id, titre: `Le message pour ${p.nom} ne peut pas partir tel quel`, detail: `${p.email} ne peut pas recevoir d'e-mails : corrige l'adresse sur la fiche, ou écarte-la.`, objet: p.objet, texte: p.message, options: avecTelephone(p, [{ id: 'moi', label: "Je m'en occupe" }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }]) });
    return 'question';
  }
  let adresseADoute = null;
  if (seule) {
    const t = await trancherAvantRelecture(p, v);
    if (t.decision) return t.decision;
    if (t.adresseGardee) { p = t.p; v = await validate(p); }
    adresseADoute = t.adresseADoute || null;
  }
  if (!aiInfo().configured) {
    if (!v.ok) await demanderMessageRefuse(p, p, v);
    else await demander({ type: 'message', ref: p.id, titre: `Valider le message pour ${p.nom} ?`, detail: (v.warnings || []).join(' · ') || 'À relire', objet: p.objet, texte: p.message, options: [{ id: 'approuver', label: 'Approuver', tone: 'primary' }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }] });
    return 'question';
  }
  const points = [...(v.errors || []).filter((e) => !/Aucune adresse|opposition/i.test(e)), ...(v.warnings || [])];
  const out = await generateJSON({ tache: 'relecture',
    system: seule ? SYSTEM_REVUE_SEULE : SYSTEM_REVUE,
    schema: seule ? REVUE_SEULE : REVUE,
    prompt: `Entreprise : ${p.nom} (${p.ville || ''}), secteur ${p.secteur || 'inconnu'}, ${p.effectif_label || ''}.\nPoints relevés par le validateur automatique : ${points.join(' ; ') || 'aucun'}.${adresseADoute ? `\nAdresse d'envoi : ${p.email}, trouvée sur le site de l'entreprise mais sur un autre domaine que son site (${p.audit?.domain || p.site || 'inconnu'}) ; ce domaine reçoit bien des e-mails. Garde-la (verdict ok ou corriger) seulement si ${adresseADoute} est visiblement celui de l'entreprise : ses initiales, son nom raccourci, son groupe ou une enseigne citée dans l'extrait. Si c'est un prestataire (agence web, hébergeur, comptable, fournisseur, fabricant) ou s'il y a un doute, verdict telephoner.` : ''}\nExtrait du site :\n"""${(p.audit?.excerpt || 'pas de site').slice(0, 2500)}"""\n\nObjet : ${p.objet}\n\n${p.message}`,
  });
  if (out.verdict === 'telephoner') return mettreDeCote(p, out.raison);
  if (out.verdict === 'ecarter') return mettreDeCote(p, out.raison, { appel: false });
  if (out.verdict === 'demander') {
    await demander({ type: 'message', ref: p.id, titre: `J'hésite pour ${p.nom}`, detail: out.raison, objet: p.objet, texte: p.message, options: avecTelephone(p, [{ id: 'approuver', label: 'Approuver', tone: 'primary' }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }]) });
    return 'question';
  }
  // Adresse jugée bonne par la relecture : le contrôle du domaine est levé pour cette fiche.
  if (adresseADoute) p = avecDerogation(p, 'domaine_email');
  let cible = p;
  if (out.verdict === 'corriger') {
    if (!r.corrigerMessages) {
      await demander({ type: 'message', ref: p.id, titre: `Je propose de corriger le message pour ${p.nom}`, detail: out.raison, objet: out.objet_corrige, texte: out.corps_corrige, options: [{ id: 'approuver', label: 'Approuver ma version', tone: 'primary' }, { id: 'ecarter', label: 'Écarter', tone: 'danger' }] });
      return 'question';
    }
    cible = { ...p, objet: out.objet_corrige, message: out.corps_corrige };
  }
  let v2 = await validate(cible);
  let note = [out.verdict === 'corriger' ? out.raison : '', adresseADoute ? `adresse ${p.email} gardée, même entreprise que son site` : ''].filter(Boolean).join(' ; ');
  if (!v2.ok && seule) {
    const rep = await reparer(p, cible);
    if (!rep.cible) return mettreDeCote(p, `message refusé par le contrôle (${rep.v.errors.join(', ').slice(0, 120)})`);
    ({ cible, v: v2 } = rep);
    note = [note, rep.note].filter(Boolean).join(' ; ');
  }
  if (!v2.ok) {
    await demanderMessageRefuse(p, cible, v2);
    return 'question';
  }
  await db.updateProspect(p.id, { objet: cible.objet, message: cible.message, accroche_detail: cible.accroche_detail ?? p.accroche_detail ?? null, derogations: cible.derogations || p.derogations || [], validation: v2, statut: 'approuve', date_approbation: now(), auto_approuve: true, approuve_par: 'Inès' }, note ? `Corrigé et approuvé par Inès : ${note}`.slice(0, 240) : 'Approuvé par Inès');
  await journal(note ? `J'ai corrigé et validé le message pour ${p.nom}` : `J'ai validé le message pour ${p.nom}`, note);
  return note ? 'corriger' : out.verdict;
}

// Questions sur un message devenues sans objet : la fiche a été approuvée, envoyée, écartée ou supprimée ailleurs ;
// ou bien le contrôle qui refusait le message l'accepte maintenant (règle corrigée, nom renseigné dans Réglages).
// Dans ce second cas la fiche repasse en relecture à la prochaine ronde.
async function refermerQuestionsMessages() {
  const st = await state();
  const { sender } = await db.settings();
  const fermer = new Map();
  const relire = new Set();
  const { telephoneSiAdresse, deciderMessages } = st.reglages;
  for (const q of st.questions.filter((x) => x.statut === 'ouverte' && x.type === 'message')) {
    const p = await db.getProspect(q.ref);
    if (!p || p.statut !== 'a_valider') { fermer.set(q.id, 'Déjà réglé ailleurs'); continue; }
    // Elle tranche seule désormais : la question est retirée et la fiche relue à cette ronde.
    if (deciderMessages && aiInfo().configured) { fermer.set(q.id, 'Je tranche seule sur les messages : fiche reprise'); relire.add(q.key); continue; }
    if (telephoneSiAdresse && telephoneDe(p) && adresseImpossible(await validate(p))) {
      await versLeTelephone(p, `Adresse inutilisable (${p.email})`);
      await journal(`J'ai passé ${p.nom} dans « À appeler »`, `${p.email} n'est pas l'adresse de l'entreprise`);
      fermer.set(q.id, 'Adresse inutilisable : fiche passée dans « À appeler »');
      continue;
    }
    if (!/ne passe toujours pas|ne peut pas partir/.test(q.titre || '')) continue;
    const v = await validate({ ...p, objet: q.objet ?? p.objet, message: resigner(q.texte ?? p.message, sender) });
    if (v.ok) { fermer.set(q.id, 'Le contrôle accepte maintenant ce message : je le relis'); relire.add(q.key); }
  }
  if (!fermer.size) return;
  await save((frais) => ({
    dejaPose: Object.fromEntries(Object.entries(frais.dejaPose).filter(([key]) => !relire.has(key))),
    questions: frais.questions.map((q) => (fermer.has(q.id) && q.statut === 'ouverte' ? refermee(q, 'auto', fermer.get(q.id)) : q)),
  }));
}

export async function revoirMessages(limit) {
  const r = await reglages();
  if (!r.approuverMessages) return 0;
  await refermerQuestionsMessages().catch((err) => db.activity('superviseur', `Tri des questions interrompu : ${err.message.slice(0, 100)}`, 'error'));
  const max = limit ?? r.maxRevuesParRonde;
  // On parcourt toute la file (meilleurs scores d'abord) : les fiches qui attendent déjà ta réponse ne doivent pas
  // empêcher de relire les suivantes.
  const list = await db.listProspects({ statut: 'a_valider', order: 'score', limit: 300 });
  const st = await state();
  let n = 0;
  for (const p of list) {
    if (n >= max) break;
    const key = `message:${p.id}`;
    if (st.questions.some((q) => q.key === key && q.statut === 'ouverte')) continue;
    // Question déjà posée il y a moins de 3 jours (tu as répondu « je m'en occupe », ou elle ne serait pas reposée) :
    // relire maintenant coûterait un appel à l'IA pour rien.
    if (st.dejaPose[key] && Date.now() - st.dejaPose[key] < 3 * DAY) continue;
    try { await revoirMessage(p, r); n++; } catch (err) { await db.activity('superviseur', `Relecture impossible pour ${p.nom} (${err.message.slice(0, 80)})`, 'error'); }
  }
  return n;
}

// ---------- 2. Réponses des prospects ----------
// Trois sortes de réponses se classent sans IA : « stop » net, refus court et net, message sans texte lisible. Tout le
// reste passe par l'IA ; sans elle, ou si elle hésite, c'est toi qui tranches (les relances, elles, sont arrêtées).
// ids : fiches qui viennent d'écrire (relève du courrier), en plus de celles qui attendent.
export async function traiterReponses({ ids = [], client = null } = {}) {
  const r = await reglages();
  const enAttente = (await db.listProspects({ statut: ['repondu', 'rdv', 'devis', 'signe'], light: true, limit: 10000 }))
    .filter((p) => (p.statut === 'repondu' ? !p.ines_vu : p.ines_vu === false) && p.reponse_extrait).map((p) => p.id);
  let n = 0;
  for (const id of new Set([...ids, ...enAttente])) {
    // Une fiche à la fois, et relue : la relève et la ronde peuvent arriver ensemble (l'IA serait payée deux fois).
    if (!(await db.lock(`reponse:${id}`, 300))) continue;
    try { if (await traiterReponse(id, r, client)) n += 1; } catch (err) {
      await db.activity('superviseur', `Réponse à trier plus tard (${err.message.slice(0, 100)})`, 'error');
    } finally { await db.unlock(`reponse:${id}`); }
  }
  return n;
}

const OPTIONS_REPONSE = (p) => [
  ...(p.email ? [{ id: 'envoyer', label: 'Envoyer cette réponse', tone: 'primary' }] : []),
  { id: 'rdv', label: 'RDV pris', tone: 'green' },
  ...(p.statut === 'signe' ? [] : [{ id: 'refus', label: 'Pas intéressé' }]),
  { id: 'moi', label: 'Je m\'en occupe' },
];

async function traiterReponse(id, r, client) {
  let p = await db.getProspect(id);
  if (!p || (p.statut === 'repondu' ? p.ines_vu : p.ines_vu !== false) || !p.reponse_extrait) return false;
  const texte = p.reponse_extrait;
  const adresses = [p.reponse_de, p.email].filter(Boolean);
  // Réponse arrivée il y a un moment : si tu lui as déjà répondu toi-même, il n'y a rien à préparer (ni IA à payer).
  if (imapConfigured() && p.date_reponse && Date.now() - new Date(p.date_reponse) > 10 * 60_000
    && (await dejaEcrit(adresses, p.date_reponse, { client, ignorer: nosIdentifiants(p) }).catch(() => null)) === true) {
    await db.updateProspect(id, { ines_vu: true, suite_le: now() }, 'Tu lui as répondu depuis ta boîte');
    return true;
  }
  const classable = p.statut === 'repondu' && r.classerRefus;
  const arret = p.reponse_doute ? 'doute' : demandeArret(texte);
  let intention = 'autre';
  let proposition = null;
  let lien = null;
  if (arret === 'net') intention = 'stop';
  else if (!arret && !p.reponse_precedente && refusNet(texte)) intention = 'pas_interesse';
  else if (aiInfo().configured && !p.reponse_illisible && p.statut !== 'stop') {
    // Analyse déjà payée pour ce message (la question n'avait pas pu être posée) : on la reprend.
    const cle = p.reponses?.at(-1)?.date || p.date_reponse || null;
    let a = p.analyse_reponse?.pour === texte.slice(0, 120) + cle ? p.analyse_reponse : null;
    if (!a) {
      lien = await lienPourEmail(p, await db.settings());
      try {
        const x = await suggestReply(p, texte, { lien, precedent: p.reponse_precedente || null });
        a = { pour: texte.slice(0, 120) + cle, intention: x.intention, reponse: x.reponse, lien };
        await db.updateProspect(id, { analyse_reponse: a });
      } catch { /* IA indisponible : question sans proposition */ }
    }
    if (a) { intention = a.intention; proposition = a.reponse; lien = a.lien; }
  }
  if (intention === 'stop' && classable) {
    for (const e of new Set(adresses)) await db.addOpposition(e);
    await db.updateProspect(id, { statut: 'stop', ines_vu: true, rappel_demande: null }, 'Classé « stop » par Inès');
    await fermerReponse(id, 'Il ne veut plus être contacté');
    await journal(`${p.nom} ne veut plus être contacté : c'est noté`, 'ajouté à la liste d\'opposition');
    return true;
  }
  if (intention === 'pas_interesse' && classable) {
    await db.updateProspect(id, { statut: 'refuse', ines_vu: true, rappel_demande: null }, 'Classé « pas intéressé » par Inès');
    await fermerReponse(id, 'Il n\'est pas intéressé');
    await journal(`${p.nom} n'est pas intéressé pour l'instant : je l'ai classé`);
    return true;
  }
  const chaud = intention === 'interesse';
  const s = await db.settings();
  // Conversation déjà engagée (une réponse est partie, un rendez-vous ou un devis est en cours, ou il est venu de
  // lui-même par le site) : c'est à toi de parler.
  const engagee = !!p.derniere_reponse || p.statut !== 'repondu' || !p.date_envoi;
  const tel = p.rappel_demande && p.telephone;
  // Intéressé ou simple question, première réponse, proposition sans risque : elle partira seule après le délai, sauf
  // avis contraire de ta part (ou si tu lui as déjà répondu depuis ta boîte). Objection, demande ambiguë, mots d'arrêt,
  // expéditeur retrouvé par le seul objet : toujours à toi.
  // Et jamais à un message qui date (relève en panne, première lecture d'un vieux dossier), ni sur une fiche que tu avais
  // fermée : une réponse trois semaines après, ou à quelqu'un que tu as écarté, c'est à toi de la décider.
  const recente = instant(apresJoursOuvres(localParts(new Date(p.date_reponse || 0)).ymd, 2), 20) > new Date();
  const auto = r.repondreSansMoi && recente && !p.rouverte && !s.dryRun && !engagee && !arret && !!p.email && smtpConfigured() && imapConfigured() && p.reponse_par !== 'objet'
    && ['interesse', 'question'].includes(intention) && !!proposition && !problemesReponse(proposition, s, lien).length;
  const autoAt = auto ? prochainDepart(new Date(Date.now() + DELAI_REPONSE_AUTO), s).toISOString() : null;
  const titre = p.statut === 'stop' ? `${p.nom}, que tu avais arrêté, t'a écrit : que fait-on ?`
    : p.statut === 'rdv' ? `${p.nom} (RDV prévu) t'a écrit` : p.statut === 'devis' ? `${p.nom} (devis en cours) t'a écrit` : p.statut === 'signe' ? `${p.nom} (client) t'a écrit`
      : p.reponse_illisible ? `${p.nom} a répondu, mais je n'arrive pas à lire son message`
        : arret === 'doute' || intention === 'stop' ? `${p.nom} semble vouloir arrêter : que fait-on ?`
          : tel ? `📞 ${p.nom} attend ton appel au ${p.telephone}`
            : engagee ? `🔥 ${p.nom} a répondu à notre dernier message`
              : chaud ? `🔥 ${p.nom} est intéressé : j'envoie cette réponse ?`
                : auto ? `${p.nom} a une question : j'envoie cette réponse ?` : `${p.nom} a répondu : que fait-on ?`;
  await demander({
    type: 'reponse', ref: id, remplacer: true, appel: !!tel, urgence: chaud || auto || engagee || tel || p.reponse_illisible ? 'haute' : 'normale', auto_at: autoAt, pour: p.date_reponse || null,
    titre,
    detail: `Sa réponse : « ${texte.slice(0, 800)} »${p.reponse_precedente ? `\n\nSon message d'avant : « ${p.reponse_precedente.slice(0, 400)} »` : ''}${p.reponse_de && p.email && p.reponse_de !== p.email ? `\n\nIl écrit depuis ${p.reponse_de}, la réponse partira à cette adresse.` : ''}${p.reponse_illisible ? '\n\nOuvre-le dans ta boîte : il est peut-être dans une image ou une pièce jointe.' : ''}${tel ? `\n\nLa fiche est en tête de « À appeler » : ${p.telephone}` : ''}${arret === 'doute' ? '\n\nLes relances sont arrêtées. Je ne l\'ai pas mis dans la liste d\'opposition : sa phrase n\'est pas assez nette pour que je décide seule.' : ''}${auto ? `\n\nSans nouvelle de toi, j'envoie cette réponse ${quand(autoAt)}. Si tu lui réponds toi-même depuis ta boîte, je le verrai et je n'enverrai rien.` : ''}`,
    objet: `Re: ${p.objet || ''}`,
    texte: proposition || '',
    options: OPTIONS_REPONSE(p),
  });
  // Vu seulement maintenant : si la question n'avait pas pu être posée, la fiche serait reprise à la prochaine ronde.
  await db.updateProspect(id, (cur) => ((cur.date_reponse || null) === (p.date_reponse || null) ? { ines_vu: true } : null));
  return true;
}

const problemesReponse = (texte, s, lien) => controleReponse(texte, { prix: s.prix, disponibilites: s.disponibilites, nom: s.sender.nom, lien, sender: s.sender });

// Une réponse ne part seule qu'en journée, un jour où l'on travaille (jamais un jour férié).
const jourDeReponse = (ymd, s) => (s.joursOuvres ? jourOuvre(ymd) : !jourFerie(ymd));
export function prochainDepart(d, s) {
  const { ymd, hour } = localParts(d, s.timezone);
  if (jourDeReponse(ymd, s) && hour >= s.activeFrom && hour < s.activeTo) return d;
  if (jourDeReponse(ymd, s) && hour < s.activeFrom) return instant(ymd, s.activeFrom);
  let suivant = ymd;
  do { suivant = new Date(new Date(`${suivant}T12:00:00Z`).getTime() + DAY).toISOString().slice(0, 10); } while (!jourDeReponse(suivant, s));
  return instant(suivant, s.activeFrom);
}

// Réponses proposées dont le délai de veto est passé : Inès les envoie, sauf si la conversation a bougé entre-temps
// (RDV, refus, « je m'en occupe », nouveau message, ou un e-mail que tu lui as écrit toi-même depuis ta boîte).
// Une réponse qui ne part pas n'empêche pas les suivantes.
export async function envoyerReponsesAuto({ now: instantT = new Date(), client = null } = {}) {
  const s = await db.settings();
  if (!jourDeReponse(localParts(instantT, s.timezone).ymd, s)) return 0;
  const r = await reglages();
  const st = await state();
  let n = 0;
  for (const q of st.questions.filter((x) => x.statut === 'ouverte' && x.type === 'reponse' && x.auto_at && new Date(x.auto_at) <= instantT)) {
    let p = null;
    try {
      p = await db.getProspect(q.ref);
      const bouge = !p || p.statut !== 'repondu' || (p.suite_le && new Date(p.suite_le) > new Date(q.created_at)) || ('pour' in q && (p.date_reponse || null) !== q.pour);
      if (!r.repondreSansMoi || bouge) { await retirerAuto(q.id, bouge ? 'Déjà traité ailleurs' : null); continue; }
      if (s.dryRun) { await retirerAuto(q.id, null); await journal(`Mode test : la réponse pour ${p.nom} attend ton feu vert`); continue; }
      if (enPauseBoite(await db.getState('autopilot'), boiteDe(p))) continue;
      const deja = await dejaEcrit([p.reponse_de, p.email], p.date_reponse || q.created_at, { client, ignorer: nosIdentifiants(p) }).catch(() => null);
      if (deja) {
        await db.updateProspect(p.id, { suite_le: new Date().toISOString() }, 'Tu lui as répondu depuis ta boîte');
        await retirerAuto(q.id, "Tu lui as déjà répondu depuis ta boîte : je n'ai rien envoyé");
        continue;
      }
      if (deja === null) {
        await retirerAuto(q.id, null);
        await journal(`Je n'ai pas pu vérifier ta boîte d'envoi : la réponse pour ${p.nom} attend ton feu vert`);
        continue;
      }
      // Contrôle refait : tes prix, tes disponibilités ou ta signature ont pu changer depuis.
      const lien = p.analyse_reponse?.lien || await lienPourEmail(p, s);
      if (problemesReponse(q.texte, s, lien).length) {
        await retirerAuto(q.id, null);
        await journal(`La réponse pour ${p.nom} attend ton feu vert`, problemesReponse(q.texte, s, lien).join(', '));
        continue;
      }
      await repondre(q.id, { choix: 'envoyer', auto: true });
      n += 1;
    } catch (err) {
      const essais = (q.essais || 0) + 1;
      await db.activity('superviseur', `Ma réponse à ${p?.nom || 'un prospect'} n'est pas partie (${err.message.slice(0, 100)})`, 'error');
      if (genreErreurEnvoi(err) === 'boite') { await pauserBoite(boiteDe(p), err.message); continue; }
      await majQuestions((x) => (x.id === q.id && x.statut === 'ouverte' ? { ...x, essais, ...(essais >= 3 ? { auto_at: null } : {}) } : x));
      if (essais >= 3) await notifier(`Inès : ma réponse à ${p?.nom || 'un prospect'} ne part pas`, `J'ai essayé trois fois : ${err.message}\n\nLa question reste ouverte, réponds-lui depuis ta boîte ou réessaie dans Le QG, onglet Inès.`).catch(() => {});
    }
  }
  return n;
}

// Retire l'envoi programmé d'une question ; avec un motif, la question est refermée.
const retirerAuto = (id, motif) => majQuestions((x) => (x.id !== id || x.statut !== 'ouverte' ? x : motif ? refermee(x, 'auto', motif) : { ...x, auto_at: null }));

// Envoi interrompu (coupure, arrêt du programme) : le message est peut-être parti. Rien ne repart sans ta réponse.
export async function demanderEnvoi(p, t, absent) {
  const boite = fromAddress(t.boite);
  return demander({
    type: 'envoi', ref: p.id, cle: `envoi:${p.id}:${t.message_id}`, urgence: 'haute', envoi: { type: t.type, to: t.to, texte: t.texte || null, objet: t.objet || null },
    titre: `L'e-mail à ${p.nom} est-il bien parti ?`,
    detail: `La connexion a coupé pendant l'envoi à ${t.to}, ${jourFr(t.date)} à ${heureFr(t.date)}. ${absent ? `Je ne le trouve pas dans les messages envoyés de ${boite} : il n'est sans doute pas parti.` : `Je ne peux pas le vérifier moi-même. Regarde dans « Envoyés » de ${boite}, en cherchant « ${t.to} ».`} Tant que tu n'as pas répondu, je ne renvoie rien et je ne relance pas. S'il répond, je le verrai.`,
    options: [{ id: 'parti', label: 'Oui, il est parti', tone: 'green' }, { id: 'renvoyer', label: 'Non, renvoie-le', tone: 'primary' }],
  });
}

// La réponse part dans le fil et depuis la boîte de la conversation, à l'adresse d'où il a écrit.
export async function envoyerReponse(p, { corps, objet, auto = false, action, encore }) {
  const { sender, dryRun } = await db.settings();
  const to = p.reponse_de || p.email;
  const senderName = [sender.nom, sender.societe].filter(Boolean).join(' · ');
  const boite = boiteDe(p);
  if (dryRun) {
    await sendEmail({ to: fromAddress(boite), subject: `[TEST → ${to}] ${objet}`, text: corps, senderName, boite, interne: true });
    return { test: true, to };
  }
  const r = await expedier(p, 'reponse', { to, subject: objet, text: corps, inReplyTo: nosIdentifiants(p).at(-1) || null, senderName, boite, action, encore: encore || ((cur) => cur.statut !== 'stop') });
  if (!r) throw fail(409, `La fiche de ${p.nom} vient de changer${auto ? '' : ' (nouveau message, stop, ou envoi déjà en cours)'} : rien n'est parti`);
  if (r.oppose) throw fail(409, `${to} est dans la liste d'opposition : rien n'est parti`);
  return { ...r, to };
}

// ---------- 3. Gestion : devis sans réponse, factures à émettre, e-mails non partis, retards, seuils et Urssaf ----------
// Inès envoie seule la première relance d'un devis (5 jours sans signature) et le premier rappel d'une facture en
// retard, si ses réglages le permettent et que l'adresse du QG est connue (lien de signature). Ensuite, elle demande.
export async function surveillerGestion({ baseUrl = '' } = {}) {
  const r = await reglages();
  // D'abord finir ce qu'une coupure a laissé en plan (signature sans contrat, solde attendu…).
  for (const x of await gestion.rattraper().catch(async (err) => { await db.activity('superviseur', `Rattrapage de la gestion interrompu : ${err.message.slice(0, 100)}`, 'error'); return []; })) await journal("J'ai terminé ce qui était resté en plan", x);
  const docs = await gestion.listDocuments({});
  const clients = Object.fromEntries((await gestion.listClients()).map((c) => [c.id, c]));
  const nomDe = (d) => clients[d.client_id]?.nom || 'ce client';
  const ilYaPlusDe = (date, jours) => !date || Date.now() - new Date(date) > jours * DAY;
  await fermerQuestionsGestion(docs);
  for (const d of docs.filter((x) => x.type === 'devis' && x.statut === 'envoye' && x.envoye_at && ilYaPlusDe(x.envoye_at, 5) && ilYaPlusDe((x.relances || []).at(-1), 5))) {
    // Devis expiré : le client ne pourrait plus le signer. On propose de le renvoyer avec une nouvelle date.
    if (gestion.statutAffiche(d) === 'expire') {
      await demander({ type: 'devis', ref: d.id, cle: `devis_expire:${d.id}:${d.expire_le}`, titre: `Le devis ${d.numero} de ${nomDe(d)} a expiré : je le renvoie ?`, detail: `Valable jusqu'au ${jourCourt(d.expire_le)}, jamais signé (${gestion.euro(d.total_unique)}${d.total_mensuel ? ` + ${gestion.euro(d.total_mensuel)}/mois` : ''}). Si je le renvoie, la date de validité est repoussée.`, options: [{ id: 'renvoyer', label: 'Oui, renvoie-le', tone: 'primary' }, { id: 'refuse', label: 'Il a refusé', tone: 'danger' }, { id: 'attendre', label: 'Attendre' }] });
      continue;
    }
    if (r.relancerDevis && baseUrl && !(d.relances || []).length && clients[d.client_id]?.email) {
      try {
        await gestion.relancerDevis(d.id, { baseUrl });
        await journal(`J'ai relancé ${nomDe(d)} pour le devis ${d.numero}`, '5 jours sans signature, première relance');
        continue;
      } catch (err) { await db.activity('superviseur', `Relance du devis ${d.numero} impossible : ${err.message.slice(0, 100)}`, 'error'); }
    }
    await demander({ type: 'devis', ref: d.id, titre: `Relancer ${clients[d.client_id]?.nom || 'le client'} pour le devis ${d.numero} ?`, detail: `Envoyé le ${new Date(d.envoye_at).toLocaleDateString('fr-FR')}, pas encore signé (${gestion.euro(d.total_unique)}${d.total_mensuel ? ` + ${gestion.euro(d.total_mensuel)}/mois` : ''}).`, options: [{ id: 'relancer', label: 'Oui, relance-le', tone: 'primary' }, { id: 'refuse', label: 'Il a refusé', tone: 'danger' }, { id: 'attendre', label: 'Attendre' }] });
  }
  for (const f of docs.filter((x) => x.type === 'facture' && ['acompte', 'solde'].includes(x.kind) && x.statut === 'brouillon')) {
    // Signé après un rendez-vous sur place : rien à réclamer pendant 7 jours, la question attend.
    const devis = docs.find((x) => x.id === f.devis_id);
    if (devis?.retractation && devis.signe_client?.signe_le && gestion.aujourdhui() < paiementPossibleLe(devis.signe_client.signe_le)) continue;
    const solde = f.kind === 'solde';
    await demander({ type: 'acompte', ref: f.id, titre: `Émettre la facture ${solde ? 'de solde' : "d'acompte"} de ${clients[f.client_id]?.nom || 'ce client'} (${gestion.euro(f.montant)}) ?`, detail: solde ? 'Le projet est livré ; la facture de solde attend d\'être émise et envoyée.' : 'Le devis est signé ; la facture d\'acompte attend d\'être émise et envoyée.', options: [{ id: 'emettre', label: 'Émettre et envoyer', tone: 'primary' }, { id: 'attendre', label: 'Plus tard' }] });
  }
  // Factures d'abonnement restées en brouillon : bloquées (adresse manquante…), mois oublié, ou envoi automatique coupé.
  const moisEnCours = gestion.aujourdhui().slice(0, 7);
  for (const f of docs.filter((x) => x.type === 'facture' && x.kind === 'mensuelle' && x.statut === 'brouillon')) {
    const ancien = f.periode < moisEnCours;
    await demander({ type: 'facture', ref: f.id, cle: `mensuelle:${f.id}`, urgence: f.blocage ? 'haute' : 'normale', titre: `${ancien ? 'Mois pas encore facturé' : "Facture d'abonnement à envoyer"} : ${nomDe(f)}, ${nomMois(f.periode)} (${gestion.euro(f.montant)})`, detail: f.blocage ? `Je n'ai pas pu l'émettre : ${f.blocage}` : ancien ? "Ce mois n'avait pas été facturé. Je l'envoie maintenant, ou je l'oublie pour de bon ?" : 'Elle est prête, en brouillon.', options: [{ id: 'emettre', label: 'Émettre et envoyer', tone: 'primary' }, { id: 'supprimer', label: 'Ne pas facturer ce mois', tone: 'danger' }, { id: 'attendre', label: 'Plus tard' }] });
  }
  // Facture émise mais e-mail non parti : trois essais, puis je demande.
  for (const f of docs.filter((x) => x.type === 'facture' && x.statut === 'emise' && (x.envoi?.statut === 'erreur' || (x.envoi?.statut === 'a_envoyer' && Date.now() - new Date(x.envoi.le) > 15 * 60_000)))) {
    if (f.envoi.statut === 'erreur' && f.envoi.essais < 3 && baseUrl) {
      try { await gestion.renvoyerFacture(f.id, { baseUrl }); await journal(`J'ai renvoyé la facture ${f.numero} à ${nomDe(f)}`, "le premier e-mail n'était pas parti"); continue; } catch { /* noté sur la facture, on réessaie à la prochaine ronde */ }
      if (f.envoi.essais + 1 < 3) continue;
    }
    await demander({ type: 'facture', ref: f.id, cle: `envoi:${f.id}`, urgence: 'haute', titre: `La facture ${f.numero} n'est peut-être pas arrivée chez ${nomDe(f)}`, detail: `Elle est bien émise, mais l'e-mail ${f.envoi.statut === 'erreur' ? `n'est pas parti (${f.envoi.erreur || 'erreur inconnue'})` : "a été interrompu : je ne sais pas s'il est parti"}.`, options: [{ id: 'renvoyer', label: "Renvoyer l'e-mail", tone: 'primary' }, { id: 'fait', label: "Je l'ai envoyée moi-même" }, { id: 'attendre', label: 'Plus tard' }] });
  }
  await surveillerRetards({ docs, clients, r, baseUrl, ilYaPlusDe });
  for (const q of await compta.rappels().catch(async (err) => { await db.activity('superviseur', `Seuils et Urssaf : contrôle interrompu (${err.message.slice(0, 100)})`, 'error'); return []; })) {
    const pose = await demander({ ...q, options: q.type === 'urssaf' ? [{ id: 'fait', label: "C'est déclaré", tone: 'green' }, { id: 'attendre', label: 'Me le rappeler' }] : [{ id: 'vu', label: "J'ai compris", tone: 'primary' }] });
    if (pose && q.type === 'seuil') await compta.seuilSignale(q.cle);
  }
}

// Factures impayées : le premier rappel part seul ; ensuite je propose un texte de plus en plus ferme, et tu décides.
async function surveillerRetards({ docs, clients, r, baseUrl, ilYaPlusDe }) {
  for (const f of docs.filter((x) => gestion.statutAffiche(x) === 'en_retard' && ilYaPlusDe((x.rappels || []).at(-1), 7))) {
    if (r.rappelerPaiements && baseUrl && !(f.rappels || []).length && clients[f.client_id]?.email) {
      try {
        await gestion.relancePaiement(f.id, { baseUrl });
        await journal(`J'ai envoyé un rappel de paiement pour la facture ${f.numero}`, `${clients[f.client_id].nom}, échéance dépassée`);
        continue;
      } catch (err) { await db.activity('superviseur', `Rappel de la facture ${f.numero} impossible : ${err.message.slice(0, 100)}`, 'error'); }
    }
    const nom = clients[f.client_id]?.nom || 'le client';
    const payee = { id: 'payee', label: 'Elle est payée', tone: 'green' };
    const p = await gestion.proposerRelance(f.id, { baseUrl });
    if (!p.niveau) {
      await demander({ type: 'retard', ref: f.id, cle: `retard:${f.id}:apres:${gestion.aujourdhui().slice(0, 7)}`, urgence: 'haute', titre: `Facture ${f.numero} toujours impayée malgré la mise en demeure (${gestion.euro(f.montant)})`, detail: `${nom} n'a pas réglé. La suite se passe hors du QG : un conciliateur de justice (gratuit), ou une injonction de payer demandée au tribunal. Je n'envoie plus rien.`, options: [payee, { id: 'attendre', label: 'Attendre' }] });
      continue;
    }
    const calcul = p.niveau === 3 ? ` Pénalités : ${gestion.euro(p.penalites.penalites)} (${p.penalites.jours} jours à ${String(p.penalites.taux).replace('.', ',')} % par an), plus 40 €.${p.penalites.aConfirmer ? " Le taux légal a changé depuis : vérifie-le sur service-public.gouv.fr avant d'envoyer." : ''} Une mise en demeure a plus de poids en lettre recommandée : tu peux aussi imprimer ce texte.` : '';
    await demander({ type: 'retard', ref: f.id, cle: `retard:${f.id}:${p.niveau}`, urgence: 'haute', titre: `Facture ${f.numero} en retard (${gestion.euro(f.montant)}) : j'envoie une ${p.niveau === 1 ? 'première relance' : p.nom} à ${nom} ?`, detail: `Échéance dépassée depuis le ${jourCourt(f.echeance)}${(f.rappels || []).length ? `, ${f.rappels.length} message${f.rappels.length > 1 ? 's' : ''} déjà envoyé${f.rappels.length > 1 ? 's' : ''}` : ''}. Relis le texte, corrige-le si tu veux : rien ne part sans toi.${calcul}`, objet: p.objet, texte: p.texte, options: [{ id: 'relancer', label: p.niveau === 3 ? 'Envoyer la mise en demeure' : 'Envoyer ce message', tone: 'primary' }, payee, { id: 'attendre', label: 'Attendre' }] });
  }
}

// Questions devenues sans objet (facture payée, émise ou supprimée depuis l'onglet Gestion) : refermées.
async function fermerQuestionsGestion(docs) {
  const st = await state();
  const valable = (q) => {
    const d = docs.find((x) => x.id === q.ref);
    if (q.type === 'devis') return d?.statut === 'envoye' && (gestion.statutAffiche(d) === 'expire' ? q.key === `devis_expire:${d.id}:${d.expire_le}` : !q.key.startsWith('devis_expire:'));
    if (q.type === 'acompte') return d?.statut === 'brouillon';
    if (q.type === 'facture') return q.key.startsWith('mensuelle:') ? d?.statut === 'brouillon' : d?.statut === 'emise' && d.envoi?.statut !== 'envoye';
    // Une question par étape : celle d'avant se ferme quand la relance est partie (d'ici ou depuis Gestion).
    if (q.type === 'retard') return d?.statut === 'emise' && q.key.startsWith(`retard:${d.id}:${niveauSuivant(d) || 'apres'}`);
    return true;
  };
  const perimees = new Set(st.questions.filter((q) => q.statut === 'ouverte' && !valable(q)).map((q) => q.id));
  if (perimees.size) await save({ questions: st.questions.map((q) => (perimees.has(q.id) ? { ...q, statut: 'traitee', reponse: { choix: 'auto', date: now(), resultat: 'Déjà réglé depuis l\'onglet Gestion' } } : q)) });
}

// ---------- 4. Projets de Karim : feu vert, suivi, livraison ----------
async function acompteRegle(devisId) {
  const devis = await gestion.getDocument(devisId).catch(() => null);
  // Signé après un rendez-vous sur place : sans demande de démarrage anticipé, on attend la fin du délai de rétractation.
  if (devis?.retractation && !devis.demarrage_anticipe && devis.signe_client?.signe_le) {
    const jusquau = retractationJusquau(devis.signe_client.signe_le);
    if (gestion.aujourdhui() <= jusquau) return { ok: false, label: `le client peut encore se rétracter jusqu'au ${jourCourt(jusquau)} et n'a pas demandé à commencer avant` };
  }
  const tous = (await gestion.listDocuments({ type: 'facture', devis_id: devisId })).filter((x) => x.kind === 'acompte');
  const f = tous.filter((x) => x.statut !== 'annulee');
  if (!f.length) {
    // Prévu au devis mais jamais préparé (signature interrompue) : ce n'est pas « pas d'acompte ».
    if (!tous.length && devis && gestion.acomptesPrevus(devis).length) return { ok: false, label: "facture d'acompte pas encore préparée" };
    return { ok: true, label: tous.length ? 'acompte annulé' : "pas d'acompte prévu" };
  }
  if (f.every((x) => x.statut === 'payee')) return { ok: true, label: 'acompte reçu ✅' };
  return { ok: false, label: f.some((x) => x.statut === 'brouillon') ? "facture d'acompte pas encore émise" : "acompte pas encore payé" };
}

export async function surveillerProjets() {
  const r = await reglages();
  const cfg = await projets.config();
  // Devis signés sans projet : Karim prépare le cahier des charges.
  for (const d of await projets.devisSansProjet()) await projets.depuisDevis(d.id).catch(() => {});
  const list = await projets.listProjets();
  // Questions devenues sans objet (projet lancé ou livré depuis l'onglet Projets) : refermées.
  const attendu = { projet: 'pret', projet_fin: 'lance', projet_relu: 'a_relire' };
  const st = await state();
  const perimees = st.questions.filter((q) => q.statut === 'ouverte' && attendu[q.type] && list.find((p) => p.id === q.ref)?.statut !== attendu[q.type]);
  if (perimees.length) {
    const ids = new Set(perimees.map((q) => q.id));
    await save({ questions: st.questions.map((q) => (ids.has(q.id) ? { ...q, statut: 'traitee', reponse: { choix: 'auto', date: now(), resultat: 'Déjà réglé depuis l\'onglet Projets' } } : q)) });
  }
  for (const p of list) {
    if (p.statut === 'pret') {
      // Sans devis (maquette, projet libre) : jamais lancé d'office, tu relis d'abord.
      const acompte = p.devis_id ? await acompteRegle(p.devis_id) : { ok: false, label: p.type === 'demo' ? 'maquette sans devis : relis le cahier des charges avant de lancer' : 'projet sans devis : relis le cahier des charges avant de lancer' };
      if (r.lancerProjets && cfg.pret && acompte.ok) {
        try {
          await projets.lancer(p.id, { par: 'Inès' });
          await journal(`J'ai lancé Karim sur ${p.titre} (${p.client_nom})`, acompte.label);
        } catch (err) { await db.activity('superviseur', `Je n'ai pas pu lancer Karim : ${err.message.slice(0, 120)}`, 'error'); }
        continue;
      }
      await demander({
        type: 'projet', ref: p.id,
        titre: `Je lance Karim sur « ${p.titre} » (${p.client_nom}) ?`,
        detail: `Le cahier des charges est prêt (onglet Projets pour le relire). ${acompte.label.charAt(0).toUpperCase()}${acompte.label.slice(1)}.${cfg.pret ? '' : " Karim n'est pas encore branché sur Claude Code : fais l'étape de l'onglet Projets avant."}`,
        options: [...(cfg.pret ? [{ id: 'lancer', label: 'Oui, lance-le', tone: 'primary' }] : []), { id: 'moi', label: "Je relis d'abord" }, { id: 'attendre', label: 'Attendre' }],
      });
    } else if (p.statut === 'lance' && p.lance_le && Date.now() - new Date(p.lance_le) > 2 * DAY) {
      await demander({ type: 'projet_fin', ref: p.id, cle: `projet_fin:${p.id}:${(p.sessions || []).length}`, titre: `Karim a fini « ${p.titre} » (${p.client_nom}) ?`, detail: `Lancé le ${new Date(p.lance_le).toLocaleDateString('fr-FR')} et pas encore de nouvelles. Regarde la session ou la pull request dans le dépôt des projets.`, options: [{ id: 'a_relire', label: 'Oui, je relis', tone: 'primary' }, { id: 'attendre', label: 'Pas encore' }] });
    } else if (p.statut === 'a_relire') {
      await demander({
        type: 'projet_relu', ref: p.id, cle: `projet_relu:${p.id}:${(p.sessions || []).length}`,
        titre: `Karim a fini « ${p.titre} » (${p.client_nom}) : c'est bon pour toi ?`,
        detail: `${p.resume ? `${p.resume} ` : ''}${p.pr_url ? `Pull request : ${p.pr_url}. ` : ''}${p.devis_id ? "Si c'est bon, je le marque livré, je prépare la facture de solde et je démarre l'abonnement." : "Si c'est bon, je le marque terminé (pas de devis, donc rien à facturer)."} Sinon, écris les corrections ci-dessous et je le renvoie à Karim.`,
        texte: '',
        options: [{ id: 'livrer', label: "C'est livré", tone: 'green' }, { id: 'corriger', label: 'Renvoyer avec ces corrections', tone: 'primary' }, { id: 'attendre', label: 'Plus tard' }],
      });
    }
  }
}

// Une ronde complète (appelée toutes les heures par la superviseure, et à la demande).
// Avant chaque rendez-vous, Hugo prépare l'appel ; Zoé propose ses posts une fois par semaine.
export async function surveillerCommercial() {
  const appels = await import('./appels.js');
  if (!(await db.jobsPending('brief-appel'))) {
    const sansBrief = (await appels.aAppeler()).filter((p) => p.statut === 'rdv' && !p.brief_appel).slice(0, 3);
    for (const p of sansBrief) await appels.demanderBriefAppel(p.id);
  }
  await (await import('./communication.js')).surveiller();
}

// ---------- 6. Plafond d'envoi ----------
// Plafond des nouveaux e-mails (les relances ont le leur). Au plus une fois par semaine : +5 par jour (jusqu'à 40)
// quand il est vraiment atteint (au moins 3 jours sur 7) et que moins de 3 % des premiers e-mails de la semaine sont
// revenus en erreur ; -5 (jusqu'à 20) dès 5 % de retours (au plus tous les 3 jours). Rien tant que la montée en
// charge automatique est active. Au-delà de 40 nouveaux e-mails par jour (et leurs relances) sur une seule boîte,
// le risque d'indésirables grimpe : mieux vaut une seconde boîte.
export const PLAFOND = { pas: 5, max: 40, min: 20, hausseSous: 0.03, baisseDes: 0.05, minEnvois: 20 };
export async function ajusterPlafond(now = new Date()) {
  const r = await reglages();
  const s = await db.settings();
  if (!r.monterPlafond || s.warmup) return null;
  const st = await state();
  // Premier passage : le compte commence aujourd'hui.
  if (!st.plafond?.date) { await save({ plafond: { date: now.toISOString() } }); return null; }
  const jours = (now - new Date(st.plafond.date)) / DAY;
  const semaine = (await db.listProspects({ envoye_apres: new Date(now - 7 * DAY).toISOString(), light: true, limit: 10000 }))
    .filter((p) => p.date_envoi && p.canal !== 'sms');
  if (semaine.length < PLAFOND.minEnvois) return null;
  const taux = semaine.filter((p) => p.bounce || p.rebonds).length / semaine.length;
  const cap = Math.round(+s.dailyCap || 0);
  let nouveau = cap;
  if (taux >= PLAFOND.baisseDes && cap > PLAFOND.min && jours >= 3) nouveau = Math.max(PLAFOND.min, cap - PLAFOND.pas);
  else if (taux < PLAFOND.hausseSous && cap < PLAFOND.max && jours >= 7) {
    let pleins = 0;
    for (let i = 1; i <= 7; i += 1) if ((await db.sentOn(new Date(now - i * DAY).toISOString().slice(0, 10), 'premier')) >= cap * 0.9) pleins += 1;
    if (pleins >= 3) nouveau = Math.min(PLAFOND.max, cap + PLAFOND.pas);
  }
  if (nouveau === cap) return null;
  await db.updateSettings({ dailyCap: nouveau });
  await save({ plafond: { date: now.toISOString(), de: cap, a: nouveau } });
  const pct = `${(taux * 100).toFixed(1).replace('.', ',')} %`;
  await journal(`J'ai ${nouveau > cap ? 'monté' : 'baissé'} le plafond des nouveaux e-mails de ${cap} à ${nouveau} par jour`, `${semaine.length} premiers e-mails sur 7 jours, ${pct} revenus en erreur`);
  return { de: cap, a: nouveau, taux };
}

export async function travail({ limit, baseUrl = process.env.URL || '' } = {}) {
  await traiterReponses();
  await envoyerReponsesAuto().catch((err) => db.activity('superviseur', `Envoi des réponses interrompu : ${err.message.slice(0, 120)}`, 'error'));
  const revus = await revoirMessages(limit);
  await surveillerGestion({ baseUrl });
  await ajusterPlafond().catch((err) => db.activity('superviseur', `Réglage du plafond interrompu : ${err.message.slice(0, 120)}`, 'error'));
  await surveillerProjets().catch((err) => db.activity('superviseur', `Suivi des projets interrompu : ${err.message.slice(0, 120)}`, 'error'));
  await surveillerCommercial().catch((err) => db.activity('superviseur', `Suivi commercial interrompu : ${err.message.slice(0, 120)}`, 'error'));
  return { revus, questions: (await questionsOuvertes()).length };
}

// ---------- Vos réponses ----------
async function emettreFacture(id, baseUrl) {
  const f = await gestion.emitFacture(id, { baseUrl });
  return `Facture ${f.numero} émise${f.envoye ? ' et envoyée' : f.erreur_envoi ? ", mais l'e-mail n'est pas parti : je réessaie à la prochaine ronde" : ''}`;
}
export async function repondre(id, { choix, texte, objet, baseUrl, auto = false }) {
  const st = await state();
  const q = st.questions.find((x) => x.id === id);
  if (!q) throw fail(404, 'Question introuvable');
  if (q.statut !== 'ouverte') throw fail(409, 'Déjà traitée');
  if (!q.options.some((o) => o.id === choix) && !['attendre', 'moi'].includes(choix) && !(q.type === 'message' && choix === 'appeler')) throw fail(400, 'Choix inconnu');
  // Deux appuis, ou ton clic pendant qu'Inès envoie : une seule réponse compte.
  if (!(await db.lock(`question:${id}`, 600))) throw fail(409, 'Réponse déjà en cours');
  try { return await appliquer(id, { choix, texte, objet, baseUrl, auto }); } finally { await db.unlock(`question:${id}`); }
}

async function appliquer(id, { choix, texte, objet, baseUrl, auto }) {
  const q = (await state()).questions.find((x) => x.id === id);
  if (q?.statut !== 'ouverte') throw fail(409, 'Déjà traitée');
  let resultat = '';
  if (q.type === 'message') {
    const p = await db.getProspect(q.ref);
    // Fiche traitée entre-temps (approuvée, envoyée, écartée ou supprimée ailleurs) : on ne la remet pas dans la file
    // d'envoi, sinon le premier message partirait une seconde fois.
    if (!p || p.statut !== 'a_valider') {
      resultat = p ? `${p.nom} a déjà été traité ailleurs : rien à faire` : 'Fiche supprimée : rien à faire';
    } else if (choix === 'approuver') {
      const cible = { ...p, objet: objet ?? q.objet ?? p.objet, message: texte ?? q.texte ?? p.message };
      let v = await validate(cible);
      if (!v.ok) {
        if (v.fermes.length) throw fail(422, `Ce message ne peut pas partir : ${v.fermes.join(' ; ')}. Corrige la fiche dans « À valider », ou écarte-la.`);
        // « Approuver quand même » : les points de style refusés sont levés pour cette fiche, l'envoi les respectera.
        cible.derogations = [...new Set([...(p.derogations || []), ...v.derogeables])];
        v = await validate(cible);
      }
      await db.updateProspect(p.id, { objet: cible.objet, message: cible.message, derogations: cible.derogations || p.derogations || [], validation: v, statut: 'approuve', date_approbation: now(), auto_approuve: false }, v.leves.length ? `Approuvé quand même (réponse à Inès) : ${v.leves.join(' ; ').slice(0, 140)}` : 'Approuvé (réponse à Inès)');
      resultat = `Message pour ${p.nom} approuvé`;
    } else if (choix === 'ecarter') {
      await db.updateProspect(p.id, { statut: 'ecarte', raison_ecart: 'Écarté sur conseil d\'Inès' }, 'Écarté (réponse à Inès)');
      resultat = `${p.nom} écarté`;
    } else if (choix === 'appeler') {
      if (!telephoneDe(p)) throw fail(400, "Pas de numéro de téléphone sur cette fiche");
      await versLeTelephone(p, 'Passé au téléphone (réponse à Inès)');
      resultat = `${p.nom} passé dans « À appeler »`;
    }
  } else if (q.type === 'reponse') {
    const p = await db.getProspect(q.ref);
    if (choix === 'envoyer') {
      const corps = String(texte ?? q.texte ?? '').trim();
      if (!corps) throw fail(400, 'La réponse est vide');
      if (!smtpConfigured()) throw fail(400, "La boîte d'envoi n'est pas configurée");
      if (!p) throw fail(404, 'Fiche supprimée : rien à envoyer');
      const encore = auto ? (cur) => cur.statut === 'repondu' && (cur.date_reponse || null) === (p.date_reponse || null) && (cur.suite_le || null) === (p.suite_le || null) : null;
      const r = await envoyerReponse(p, { corps, objet: objet || q.objet || `Re: ${p.objet}`, auto, encore, action: auto ? 'Réponse envoyée par Inès (sans avis contraire en 2 h)' : 'Réponse envoyée (validée via Inès)' });
      // Mode test : la question reste ouverte, le prospect n'a rien reçu.
      if (r.test) return { ok: true, resultat: `Mode test : la réponse est arrivée dans ta boîte, ${p.nom} n'a rien reçu` };
      resultat = r.incertain ? `La connexion a coupé pendant l'envoi à ${p.nom} : je vérifie si la réponse est partie avant d'en refaire une` : `Réponse envoyée à ${p.nom}`;
      if (auto && !r.incertain) await notifier(`Inès a répondu à ${p.nom}`, `Sa réponse : « ${(p.reponse_extrait || '').slice(0, 600)} »\n\nCe que je lui ai envoyé :\n\n${corps}\n\nLa suite est pour toi (onglet Inès ou ta boîte).`).catch(() => {});
    } else if (choix === 'rdv' && p) {
      // Un client, ou un devis en cours, garde son étape.
      await db.updateProspect(p.id, (cur) => ({ ...(['devis', 'signe'].includes(cur.statut) ? {} : { statut: 'rdv' }), a_repondu: true, suite_le: now(), rappel_demande: null, rappel_le: null }), 'RDV pris');
      resultat = `RDV noté avec ${p.nom}`;
    } else if (choix === 'refus' && p) {
      await db.updateProspect(p.id, { statut: 'refuse', a_repondu: true }, 'Pas intéressé (réponse à Inès)');
      resultat = `${p.nom} classé « pas intéressé »`;
    } else if (choix === 'moi' && p) {
      await db.updateProspect(p.id, { suite_le: now() }, "Tu t'en occupes (réponse à Inès)");
    }
  } else if (q.type === 'envoi') {
    const p = await db.getProspect(q.ref);
    if (choix === 'parti' && p) { await envoiConfirme(p.id); resultat = `C'est noté : l'e-mail à ${p.nom} est parti`; }
    if (choix === 'renvoyer' && p) {
      if (q.envoi?.type === 'premier') {
        const apres = await premierARefaire(p.id);
        resultat = apres.statut === 'approuve' ? `L'e-mail à ${p.nom} est remis en file` : `La fiche de ${p.nom} a bougé depuis : rien n'est renvoyé`;
      } else {
        await envoiConfirme(p.id);
        const r = await envoyerReponse(p, { corps: q.envoi.texte, objet: q.envoi.objet, action: 'Réponse renvoyée (à ta demande)' });
        resultat = r.test ? 'Mode test : la réponse est arrivée dans ta boîte' : `Réponse renvoyée à ${p.nom}`;
      }
    }
  } else if (q.type === 'devis') {
    if (choix === 'relancer') { await gestion.relancerDevis(q.ref, { baseUrl }); resultat = 'Devis relancé'; }
    if (choix === 'refuse') { await gestion.refuserDevis(q.ref); resultat = 'Devis classé refusé'; }
    if (choix === 'renvoyer') { const d = await gestion.sendDevis(q.ref, { baseUrl }); if (d.erreur_envoi) throw fail(502, `Le devis est prolongé, mais l'e-mail n'est pas parti : ${d.erreur_envoi}`); resultat = `Devis ${d.numero} ${d.envoye ? 'renvoyé' : "prolongé (pas d'e-mail : envoie le lien au client)"}, valable jusqu'au ${jourCourt(d.expire_le)}`; }
  } else if (q.type === 'acompte') {
    if (choix === 'emettre') resultat = await emettreFacture(q.ref, baseUrl);
  } else if (q.type === 'facture') {
    if (choix === 'emettre') resultat = await emettreFacture(q.ref, baseUrl);
    if (choix === 'renvoyer') { const x = await gestion.renvoyerFacture(q.ref, { baseUrl }); resultat = `Facture renvoyée à ${x.a}`; }
    if (choix === 'fait') { await gestion.envoyeeAutrement(q.ref); resultat = 'Noté : facture envoyée par tes soins'; }
    if (choix === 'supprimer') { await gestion.deleteBrouillon(q.ref); resultat = 'Brouillon supprimé : ce mois ne sera pas facturé'; }
  } else if (q.type === 'urssaf') {
    if (choix === 'fait') { await compta.declarer(q.ref); resultat = 'Déclaration Urssaf notée comme faite'; }
  } else if (q.type === 'projet') {
    if (choix === 'lancer') { await projets.lancer(q.ref, { baseUrl, par: 'vous' }); resultat = 'Karim est lancé sur le projet'; }
  } else if (q.type === 'projet_fin') {
    if (choix === 'a_relire') { await projets.setStatut(q.ref, 'a_relire'); resultat = 'Projet à relire'; }
  } else if (q.type === 'projet_relu') {
    if (choix === 'livrer') { const p = await projets.livrer(q.ref); resultat = `Projet livré${p.fait.length ? ` : ${p.fait.join(', ')}` : ''}`; }
    if (choix === 'corriger') { await projets.lancer(q.ref, { baseUrl, corrections: texte, par: 'vous' }); resultat = 'Corrections envoyées à Karim'; }
  } else if (q.type === 'retard') {
    if (choix === 'relancer') { const x = await gestion.relancePaiement(q.ref, { baseUrl, objet: objet || q.objet, texte: texte || q.texte }); resultat = x.niveau === 1 ? 'Rappel de paiement envoyé' : x.niveau === 2 ? 'Relance ferme envoyée' : 'Mise en demeure envoyée'; }
    if (choix === 'payee') { const x = await gestion.markPaid(q.ref); resultat = `Facture ${x.numero} marquée payée à la date d'aujourd'hui (date et moyen à corriger dans Gestion si besoin)`; }
  }
  await majQuestions((x) => (x.id === id ? refermee(x, choix, resultat) : x));
  if (resultat) await journal(auto ? `Fait seule (pas d'avis contraire en 2 h) : ${resultat}` : `Fait à ta demande : ${resultat}`);
  return { ok: true, resultat };
}

export async function vue() {
  const st = await state();
  return { questions: st.questions.filter((q) => q.statut === 'ouverte'), traitees: st.questions.filter((q) => q.statut === 'traitee').slice(0, 20), fait: st.fait.slice(0, 60), reglages: st.reglages, ia: aiInfo().configured };
}
