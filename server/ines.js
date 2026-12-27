// Inès, la superviseure : le relais entre l'équipe d'agents et vous.
// - Elle valide à votre place ce qui est sans risque (messages en attente, refus, « stop »), selon ses réglages.
// - Les messages à valider, elle les tranche seule (corriger, passer au téléphone ou écarter) : elle ne vous pose une
//   question que pour ce qui compte vraiment (réponse d'un prospect, projet client, argent).
// - Elle vous prévient par e-mail quand c'est urgent (prospect intéressé).
import crypto from 'node:crypto';
import * as db from './db.js';
import { generateJSON, aiInfo } from './ai/providers.js';
import { suggestReply, writeMessage } from './ai/tasks.js';
import { sendEmail, smtpConfigured, imapConfigured, fromAddress, dejaEcrit, boiteDe } from './mailer.js';
import { validate, signatureAJour } from './pipeline.js';
import { resigner, controleReponse } from './rules.js';
import { lienPourEmail } from './apercu.js';
import * as gestion from './gestion.js';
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

async function state() {
  const st = await db.getState('ines');
  return { questions: [], fait: [], dejaPose: {}, ...st, reglages: { ...DEFAULT_REGLAGES, ...st.reglages } };
}
const save = (patch) => db.setState('ines', patch);

export async function reglages() { return (await state()).reglages; }
export async function setReglages(patch) {
  const st = await state();
  const r = { ...st.reglages, ...patch };
  r.maxRevuesParRonde = Math.max(0, Math.min(30, +r.maxRevuesParRonde || 0));
  await save({ reglages: r });
  return r;
}

// Ce qu'Inès a fait seule (visible dans l'onglet Inès).
async function journal(action, detail = '') {
  const st = await state();
  await save({ fait: [{ date: now(), action, detail }, ...st.fait].slice(0, 150) });
  await db.activity('superviseur', `${action}${detail ? ` : ${detail}` : ''}`.slice(0, 220));
}

// Les questions ouvertes restent toutes ; des questions traitées, on garde les 60 dernières (chacune porte le texte
// d'un message : sans élagage, l'état d'Inès grossissait à chaque question et se relisait en entier à chaque ronde).
export const elaguer = (questions) => {
  let traitees = 0;
  return questions.filter((q) => q.statut === 'ouverte' || ++traitees <= 60).slice(0, 200);
};

// Une question pour vous, sans doublon (même sujet ouvert, ou posé il y a moins de 3 jours).
async function demander(q) {
  const st = await state();
  const key = q.cle || `${q.type}:${q.ref}`;
  if (st.questions.some((x) => x.key === key && x.statut === 'ouverte')) return null;
  if (st.dejaPose[key] && Date.now() - st.dejaPose[key] < 3 * DAY) return null;
  const question = { id: crypto.randomUUID(), key, statut: 'ouverte', urgence: 'normale', created_at: now(), ...q };
  await save({ questions: elaguer([question, ...st.questions]), dejaPose: { ...st.dejaPose, [key]: Date.now() } });
  await db.activity('superviseur', `J'ai une question pour toi : ${q.titre}`);
  if (question.urgence === 'haute') await notifier(`Inès : ${q.titre}`, `${q.detail || ''}\n\nRéponds-moi dans Le QG, onglet Inès.`).catch(() => {});
  return question;
}

async function notifier(subject, text) {
  const st = await state();
  if (!st.reglages.notifierEmail || !smtpConfigured()) return;
  const s = await db.settings();
  const to = s.sender.email || env('ALLOWED_EMAILS').split(/[\s,;]+/)[0] || fromAddress();
  if (to) await sendEmail({ to, subject, text, senderName: 'Inès · Le QG' });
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
  const frais = await state();
  const dejaPose = { ...frais.dejaPose };
  for (const key of relire) delete dejaPose[key];
  await save({ dejaPose, questions: frais.questions.map((q) => (fermer.has(q.id) ? { ...q, statut: 'traitee', reponse: { choix: 'auto', date: now(), resultat: fermer.get(q.id) } } : q)) });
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
const STOP = /\b(stop|désinscri|desinscri|ne plus (?:me )?(?:contacter|écrire|recevoir)|retirez|unsubscribe)\b/i;
const NON = /\b(pas intéress|non merci|pas besoin|pas pour (?:le moment|l'instant)|déjà (?:un|une) (?:site|prestataire)|on a déjà)\b/i;

export async function traiterReponses() {
  const r = await reglages();
  const list = (await db.listProspects({ statut: 'repondu', limit: 50 })).filter((p) => !p.ines_vu && p.reponse_extrait);
  for (const p of list) {
    let intention = STOP.test(p.reponse_extrait) ? 'stop' : NON.test(p.reponse_extrait) ? 'pas_interesse' : 'autre';
    let proposition = null;
    let lien = null;
    if (aiInfo().configured && intention === 'autre') {
      lien = await lienPourEmail(p, await db.settings());
      try { const s = await suggestReply(p, p.reponse_extrait, { lien }); intention = s.intention; proposition = s.reponse; } catch { /* IA indisponible : question sans proposition */ }
    }
    await db.updateProspect(p.id, { ines_vu: true });
    if (intention === 'stop' && r.classerRefus) {
      if (p.email) await db.addOpposition(p.email);
      await db.updateProspect(p.id, { statut: 'stop' }, 'Classé « stop » par Inès');
      await journal(`${p.nom} ne veut plus être contacté : c'est noté`, 'ajouté à la liste d\'opposition');
      continue;
    }
    if (intention === 'pas_interesse' && r.classerRefus) {
      await db.updateProspect(p.id, { statut: 'refuse' }, 'Classé « pas intéressé » par Inès');
      await journal(`${p.nom} n'est pas intéressé pour l'instant : je l'ai classé`);
      continue;
    }
    const chaud = intention === 'interesse';
    // Intéressé ou simple question, réponse proposée sans risque : elle partira seule après le délai, sauf avis contraire
    // de ta part (ou si tu lui as déjà répondu depuis ta boîte). Objection, demande ambiguë : toujours à toi.
    const s = await db.settings();
    const auto = r.repondreSansMoi && !!p.email && smtpConfigured() && imapConfigured() && ['interesse', 'question'].includes(intention)
      && !!proposition && !controleReponse(proposition, { prix: s.prix, disponibilites: s.disponibilites, nom: s.sender.nom, lien }).length;
    const autoAt = auto ? new Date(Date.now() + DELAI_REPONSE_AUTO).toISOString() : null;
    const heure = autoAt && new Date(autoAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: s.timezone || 'Europe/Paris' });
    await demander({
      type: 'reponse', ref: p.id, urgence: chaud || auto ? 'haute' : 'normale', auto_at: autoAt,
      titre: chaud ? `🔥 ${p.nom} est intéressé : j'envoie cette réponse ?` : auto ? `${p.nom} a une question : j'envoie cette réponse ?` : `${p.nom} a répondu : que fait-on ?`,
      detail: `Sa réponse : « ${p.reponse_extrait.slice(0, 600)} »${auto ? `\n\nSans nouvelle de toi, j'envoie cette réponse vers ${heure} (en journée). Si tu lui réponds toi-même depuis ta boîte, je le verrai et je n'enverrai rien.` : ''}`,
      objet: `Re: ${p.objet || ''}`,
      texte: proposition || '',
      options: [
        ...(p.email ? [{ id: 'envoyer', label: 'Envoyer cette réponse', tone: 'primary' }] : []),
        { id: 'rdv', label: 'RDV pris', tone: 'green' },
        { id: 'refus', label: 'Pas intéressé' },
        { id: 'moi', label: 'Je m\'en occupe' },
      ],
    });
  }
  return list.length;
}

// Réponses proposées dont le délai de veto est passé : Inès les envoie, sauf si la conversation a bougé entre-temps
// (RDV, refus, « je m'en occupe », ou un e-mail que tu lui as écrit toi-même depuis ta boîte).
export async function envoyerReponsesAuto({ now = new Date(), client = null } = {}) {
  const r = await reglages();
  const st = await state();
  let n = 0;
  for (const q of st.questions.filter((x) => x.statut === 'ouverte' && x.type === 'reponse' && x.auto_at && new Date(x.auto_at) <= now)) {
    const p = await db.getProspect(q.ref);
    const bouge = !p || p.statut !== 'repondu' || (p.suite_le && new Date(p.suite_le) > new Date(q.created_at));
    if (!r.repondreSansMoi || bouge) { await retirerAuto(q.id, bouge ? 'Déjà traité ailleurs' : null); continue; }
    const deja = await dejaEcrit(p.email, q.created_at, { client }).catch(() => null);
    if (deja) {
      await db.updateProspect(p.id, { suite_le: now.toISOString() }, 'Tu lui as répondu depuis ta boîte');
      await retirerAuto(q.id, "Tu lui as déjà répondu depuis ta boîte : je n'ai rien envoyé");
      continue;
    }
    if (deja === null) {
      await retirerAuto(q.id, null);
      await journal(`Je n'ai pas pu vérifier ta boîte d'envoi : la réponse pour ${p.nom} attend ton feu vert`);
      continue;
    }
    await repondre(q.id, { choix: 'envoyer', auto: true });
    n += 1;
  }
  return n;
}

// Retire l'envoi programmé d'une question ; avec un motif, la question est refermée.
async function retirerAuto(id, motif) {
  const st = await state();
  await save({ questions: st.questions.map((x) => (x.id !== id ? x : motif
    ? { ...x, auto_at: null, statut: 'traitee', reponse: { choix: 'auto', date: now(), resultat: motif } }
    : { ...x, auto_at: null })) });
}

// ---------- 3. Gestion : devis sans réponse, acomptes à émettre, factures en retard ----------
// Inès envoie seule la première relance d'un devis (5 jours sans signature) et le premier rappel d'une facture en
// retard, si ses réglages le permettent et que l'adresse du QG est connue (lien de signature). Ensuite, elle demande.
export async function surveillerGestion({ baseUrl = '' } = {}) {
  const r = await reglages();
  const docs = await gestion.listDocuments({});
  const clients = Object.fromEntries((await gestion.listClients()).map((c) => [c.id, c]));
  const ilYaPlusDe = (date, jours) => !date || Date.now() - new Date(date) > jours * DAY;
  for (const d of docs.filter((x) => x.type === 'devis' && x.statut === 'envoye' && x.envoye_at && ilYaPlusDe(x.envoye_at, 5) && ilYaPlusDe((x.relances || []).at(-1), 5))) {
    if (r.relancerDevis && baseUrl && !(d.relances || []).length && clients[d.client_id]?.email) {
      try {
        await gestion.relancerDevis(d.id, { baseUrl });
        await journal(`J'ai relancé ${clients[d.client_id].nom} pour le devis ${d.numero}`, '5 jours sans signature, première relance');
        continue;
      } catch (err) { await db.activity('superviseur', `Relance du devis ${d.numero} impossible : ${err.message.slice(0, 100)}`, 'error'); }
    }
    await demander({ type: 'devis', ref: d.id, titre: `Relancer ${clients[d.client_id]?.nom || 'le client'} pour le devis ${d.numero} ?`, detail: `Envoyé le ${new Date(d.envoye_at).toLocaleDateString('fr-FR')}, pas encore signé (${gestion.euro(d.total_unique)}${d.total_mensuel ? ` + ${gestion.euro(d.total_mensuel)}/mois` : ''}).`, options: [{ id: 'relancer', label: 'Oui, relance-le', tone: 'primary' }, { id: 'refuse', label: 'Il a refusé', tone: 'danger' }, { id: 'attendre', label: 'Attendre' }] });
  }
  for (const f of docs.filter((x) => x.type === 'facture' && ['acompte', 'solde'].includes(x.kind) && x.statut === 'brouillon')) {
    const solde = f.kind === 'solde';
    await demander({ type: 'acompte', ref: f.id, titre: `Émettre la facture ${solde ? 'de solde' : "d'acompte"} de ${clients[f.client_id]?.nom || 'ce client'} (${gestion.euro(f.montant)}) ?`, detail: solde ? 'Le projet est livré ; la facture de solde attend d\'être émise et envoyée.' : 'Le devis est signé ; la facture d\'acompte attend d\'être émise et envoyée.', options: [{ id: 'emettre', label: 'Émettre et envoyer', tone: 'primary' }, { id: 'attendre', label: 'Plus tard' }] });
  }
  for (const f of docs.filter((x) => gestion.statutAffiche(x) === 'en_retard' && ilYaPlusDe((x.rappels || []).at(-1), 7))) {
    if (r.rappelerPaiements && baseUrl && !(f.rappels || []).length && clients[f.client_id]?.email) {
      try {
        await gestion.relancePaiement(f.id, { baseUrl });
        await journal(`J'ai envoyé un rappel de paiement pour la facture ${f.numero}`, `${clients[f.client_id].nom}, échéance dépassée`);
        continue;
      } catch (err) { await db.activity('superviseur', `Rappel de la facture ${f.numero} impossible : ${err.message.slice(0, 100)}`, 'error'); }
    }
    await demander({ type: 'retard', ref: f.id, urgence: 'haute', titre: `Facture ${f.numero} en retard (${gestion.euro(f.montant)}) : je relance ${clients[f.client_id]?.nom || 'le client'} ?`, detail: `Échéance dépassée le ${new Date(f.echeance).toLocaleDateString('fr-FR')}.`, options: [{ id: 'relancer', label: 'Envoyer un rappel', tone: 'primary' }, { id: 'payee', label: 'Elle est payée', tone: 'green' }, { id: 'attendre', label: 'Attendre' }] });
  }
}

// ---------- 4. Projets de Karim : feu vert, suivi, livraison ----------
async function acompteRegle(devisId) {
  const f = (await gestion.listDocuments({ type: 'facture', devis_id: devisId })).filter((x) => x.kind === 'acompte' && x.statut !== 'annulee');
  if (!f.length) return { ok: true, label: "pas d'acompte prévu" };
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
export async function repondre(id, { choix, texte, objet, baseUrl, auto = false }) {
  const st = await state();
  const q = st.questions.find((x) => x.id === id);
  if (!q) throw fail(404, 'Question introuvable');
  if (q.statut !== 'ouverte') throw fail(409, 'Déjà traitée');
  if (!q.options.some((o) => o.id === choix) && !['attendre', 'moi'].includes(choix) && !(q.type === 'message' && choix === 'appeler')) throw fail(400, 'Choix inconnu');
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
      const { sender } = await db.settings();
      // Depuis la boîte de la conversation, dans le même fil.
      await sendEmail({ to: p.email, subject: objet || q.objet || `Re: ${p.objet}`, text: corps, inReplyTo: p.message_id || null, senderName: [sender.nom, sender.societe].filter(Boolean).join(' · '), boite: boiteDe(p) });
      // suite_le : tu as donné suite ; Inès ne signale plus cette réponse « sans suite » pendant quelques jours.
      await db.updateProspect(p.id, { derniere_reponse: { date: now(), texte: corps }, suite_le: now() }, auto ? 'Réponse envoyée par Inès (sans avis contraire en 2 h)' : 'Réponse envoyée (validée via Inès)');
      resultat = `Réponse envoyée à ${p.nom}`;
      if (auto) await notifier(`Inès a répondu à ${p.nom}`, `Sa réponse : « ${(p.reponse_extrait || '').slice(0, 600)} »\n\nCe que je lui ai envoyé :\n\n${corps}\n\nLa suite est pour toi (onglet Inès ou ta boîte).`).catch(() => {});
    } else if (choix === 'rdv') {
      await db.updateProspect(p.id, { statut: 'rdv', a_repondu: true }, 'RDV pris');
      resultat = `RDV noté avec ${p.nom}`;
    } else if (choix === 'refus' && p) {
      await db.updateProspect(p.id, { statut: 'refuse', a_repondu: true }, 'Pas intéressé (réponse à Inès)');
      resultat = `${p.nom} classé « pas intéressé »`;
    } else if (choix === 'moi' && p) {
      await db.updateProspect(p.id, { suite_le: now() }, "Tu t'en occupes (réponse à Inès)");
    }
  } else if (q.type === 'devis') {
    if (choix === 'relancer') { await gestion.relancerDevis(q.ref, { baseUrl }); resultat = 'Devis relancé'; }
    if (choix === 'refuse') { await gestion.refuserDevis(q.ref); resultat = 'Devis classé refusé'; }
  } else if (q.type === 'acompte') {
    if (choix === 'emettre') { const f = await gestion.emitFacture(q.ref, { baseUrl }); resultat = `Facture ${f.numero} émise${f.envoye ? ' et envoyée' : ''}`; }
  } else if (q.type === 'projet') {
    if (choix === 'lancer') { await projets.lancer(q.ref, { baseUrl, par: 'vous' }); resultat = 'Karim est lancé sur le projet'; }
  } else if (q.type === 'projet_fin') {
    if (choix === 'a_relire') { await projets.setStatut(q.ref, 'a_relire'); resultat = 'Projet à relire'; }
  } else if (q.type === 'projet_relu') {
    if (choix === 'livrer') { const p = await projets.livrer(q.ref); resultat = `Projet livré${p.fait.length ? ` : ${p.fait.join(', ')}` : ''}`; }
    if (choix === 'corriger') { await projets.lancer(q.ref, { baseUrl, corrections: texte, par: 'vous' }); resultat = 'Corrections envoyées à Karim'; }
  } else if (q.type === 'retard') {
    if (choix === 'relancer') { await gestion.relancePaiement(q.ref, { baseUrl }); resultat = 'Rappel de paiement envoyé'; }
    if (choix === 'payee') { await gestion.markPaid(q.ref); resultat = 'Facture marquée payée'; }
  }
  const fresh = await state();
  await save({ questions: fresh.questions.map((x) => (x.id === id ? { ...x, statut: 'traitee', reponse: { choix, date: now(), resultat } } : x)) });
  if (resultat) await journal(auto ? `Fait seule (pas d'avis contraire en 2 h) : ${resultat}` : `Fait à ta demande : ${resultat}`);
  return { ok: true, resultat };
}

export async function vue() {
  const st = await state();
  return { questions: st.questions.filter((q) => q.statut === 'ouverte'), traitees: st.questions.filter((q) => q.statut === 'traitee').slice(0, 20), fait: st.fait.slice(0, 60), reglages: st.reglages, ia: aiInfo().configured };
}
