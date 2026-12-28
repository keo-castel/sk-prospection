// Chaîne complète pour une entreprise : site → audit → coordonnées → besoins → score → canal → message → validation.
// Chasse : l'annuaire donne les entreprises, elles entrent dans une file de travail (jobs) que le worker vide
// (fonction Netlify en arrière-plan, ou boucle locale), 3 entreprises à la fois.
import * as db from './db.js';
import { localParts } from './calendrier.js';
import { searchCompanies, resolveZone, getCompany, lireRegistre } from './sirene.js';
import { auditSite, rankEmails, normalizeUrl, domainOf } from './site.js';
import { profilLinkedin } from '../partage/liens.js';
import { matchScore, SEUIL_SITE } from './correspondance.js';
import { searchConfigured, isOfficialCandidate, findWebsiteCandidates, refreshQuota, searchQuota, findLinkedIn } from './websearch.js';
import { writeMessage, findWebsiteAI } from './ai/tasks.js';
import { secteurById, secteurFromNaf } from './sectors.js';
import { ECARTS_SANS_CONTACT, detectBesoins, besoinPrincipal, offresPour, scoreProspect, temperature, chooseCanal, validateMessage, validateSms, callScript, buildLinkedInNote, buildLinkedInMessage, resigner, proposerApercu, mentionSource, BESOINS } from './rules.js';
import { smsConfigured } from './sms.js';
import { runEtude } from './marche.js';
import { garderJoignables, domaineEmail, FREE_MAIL } from './adresses.js';
import { contactsPublics, secteurRge } from './annuaires.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- Site officiel ----------
async function findWebsite(company, log, pub = null) {
  await db.activity('enqueteur', `Je cherche le site de ${company.nom}${company.ville ? ` (${company.ville})` : ''}…`);
  const found = await findWebsiteInner(company, log, pub);
  await db.activity('enqueteur', found.site ? `Trouvé : ${domainOf(found.site)} pour ${company.nom}` : `Aucun site pour ${company.nom}, je le note`);
  return found;
}

async function findWebsiteInner(company, log, pub = null) {
  const tried = new Set();
  const tryUrl = async (url, minScore, source) => {
    const origin = normalizeUrl(url);
    // L'IA aussi peut proposer un annuaire, et un site peut y renvoyer.
    if (!origin || !isOfficialCandidate(origin) || tried.has(domainOf(origin))) return null;
    tried.add(domainOf(origin));
    try {
      const audit = await auditSite(origin);
      const s = matchScore(company, audit);
      if (s >= minScore && isOfficialCandidate(audit.finalUrl)) return { site: audit.finalUrl, audit, site_source: source, site_match: s };
    } catch { /* site candidat illisible */ }
    return null;
  };
  // Site déclaré par l'entreprise dans un annuaire public, ou domaine de son adresse e-mail publiée : retrouvé par son
  // SIREN, donc sans risque de confusion, et sans recherche web ni IA à payer.
  const domaine = (pub?.emails || []).find((e) => !FREE_MAIL.test(e));
  for (const [url, min] of [[pub?.site, 15], [domaine && `https://${domaineEmail(domaine)}`, 30]]) {
    const found = url && await tryUrl(url, min, 'annuaire');
    if (found) return found;
  }
  if (searchConfigured() && !searchQuota().empty) {
    try {
      for (const c of await findWebsiteCandidates(company)) {
        const found = await tryUrl(c.url, SEUIL_SITE, 'recherche');
        if (found) return found;
      }
    } catch (err) {
      log?.(`Recherche web : ${err.message}`);
    }
  }
  try {
    const url = await findWebsiteAI(company);
    if (url) {
      const found = await tryUrl(url, SEUIL_SITE, 'ia');
      if (found) {
        await db.noterIA({ tache: 'site', succes: 1 });
        return found;
      }
    }
  } catch (err) {
    log?.(`Recherche IA : ${err.message}`);
  }
  return { site: null, audit: null, site_source: null };
}

// LinkedIn : profil du dirigeant (recherche), sinon lien personnel trouvé sur le site.
async function linkedinFor(p, log) {
  let url = null;
  try { url = await findLinkedIn(p); } catch (err) { log?.(`Recherche LinkedIn : ${err.message}`); }
  return profilLinkedin(url) || profilLinkedin(p.audit?.linkedinUrl);
}

const linkedinTexts = (p, sender) => ({ linkedin_note: buildLinkedInNote(p, sender), linkedin_message: buildLinkedInMessage(p, sender) });

// Champs dérivés (besoins, score, canal) recalculés après chaque changement de site ou d'e-mail.
export function derive(p, s) {
  const besoins = detectBesoins(p);
  const withBesoins = { ...p, besoins };
  const canal = chooseCanal(withBesoins, { smsEnabled: s.sms && smsConfigured() });
  const score = scoreProspect(withBesoins);
  return { besoins, besoin_principal: besoinPrincipal(besoins), offres: offresPour(besoins), score, temperature: temperature(score), canal };
}

export async function validate(p) {
  const [s, opposition] = await Promise.all([db.settings(), db.opposition()]);
  if (p.canal === 'sms') return validateSms(p.sms, p, { sender: s.sender, opposition });
  return validateMessage({ objet: p.objet, corps: p.message }, p, { sender: s.sender, opposition });
}

// Avant de relire ou d'envoyer un message : signature à jour (nom renseigné ou changé dans Réglages après la rédaction),
// et question finale à jour (proposer un aperçu, pas un rendez-vous) si le texte est celui du QG. Un message que tu as
// réécrit à la main garde ta question.
export async function signatureAJour(p) {
  if (p.canal === 'sms' || !p.message) return p;
  const { sender } = await db.settings();
  const texteDuQg = !p.date_envoi && (p.message === p.message_ia || !!p.approuve_par);
  const aJour = (t) => (texteDuQg ? mentionSource(proposerApercu(resigner(t, sender)), p) : resigner(t, sender));
  const message = aJour(p.message);
  if (message === p.message) return p;
  return db.updateProspect(p.id, { message, ...(p.message_ia ? { message_ia: aJour(p.message_ia) } : {}) }, proposerApercu(p.message) !== p.message && texteDuQg ? 'Question finale mise à jour : on propose un aperçu' : 'Signature mise à jour');
}

// Approbation automatique : validateur OK et aucun avertissement (détail non retrouvé, chiffre douteux…).
export const RAISON_REGISTRE = 'Refuse la prospection (registre national des entreprises)';
function autoStatut(p, validation, s, manuel = false) {
  if (p.en_liquidation) return { statut: 'ecarte', raison_ecart: 'Entreprise en liquidation (un liquidateur est nommé)' };
  if (p.opposition_prospection && !manuel) return { statut: 'ecarte', raison_ecart: RAISON_REGISTRE };
  if (!p.email && !(p.phones || []).length) return { statut: 'ecarte', raison_ecart: p.linkedin_url ? 'Aucun e-mail ni téléphone (LinkedIn seulement)' : 'Aucun e-mail ni téléphone trouvé' };
  if (p.score < s.minScore) return { statut: 'ecarte', raison_ecart: `Score trop bas (${p.score} < ${s.minScore})` };
  if (p.canal === 'appel') return { statut: 'a_appeler' };
  if (s.autoApprove && validation.ok && !validation.warnings.length) return { statut: 'approuve', auto_approuve: true, date_approbation: new Date().toISOString() };
  return { statut: 'a_valider' };
}

// Données d'une entreprise → fiche complète prête à envoyer (ou à valider / appeler).
// dejaCherche : fiche existante reprise (contacts retrouvés plus tard) : ni son site ni son LinkedIn ne sont recherchés à
// nouveau. pub : coordonnées des annuaires publics, si elles viennent d'être lues.
export async function enrich(company, { siteUrl = null, log, manuel = false, dejaCherche = null, pub, panne = false } = {}) {
  const s = await db.settings();
  const secteur = company.secteur || secteurFromNaf(company.naf)?.id || null;
  let siteInfo;
  if (pub === undefined) pub = await contactsPublics({ ...company, secteur }, { log: (m) => { panne = true; log?.(m); } });
  if (siteUrl) {
    try {
      const audit = await auditSite(siteUrl);
      siteInfo = { site: audit.finalUrl, audit, site_source: 'manuel' };
    } catch (err) {
      siteInfo = { site: normalizeUrl(siteUrl), audit: { error: err.message }, site_source: 'manuel' };
    }
  } else if (dejaCherche && (dejaCherche.site || !(pub?.site || (pub?.emails || []).some((e) => !FREE_MAIL.test(e))))) {
    siteInfo = { site: dejaCherche.site || null, audit: dejaCherche.audit || null, site_source: dejaCherche.site_source || null };
  } else {
    siteInfo = await findWebsite(company, log, pub);
  }
  const a = siteInfo.audit && !siteInfo.audit.error ? siteInfo.audit : null;
  // Adresses classées, sans celles dont le domaine ne reçoit sûrement pas d'e-mails (elles reviendraient en erreur).
  const duSite = a ? await garderJoignables(rankEmails(a.emails, a.domain, company.dirigeant, company)) : [];
  // Puis celles des annuaires publics : l'adresse affichée sur le site est la plus à jour.
  const publics = pub?.emails?.length ? await garderJoignables(pub.emails) : [];
  const ko = new Set((dejaCherche?.emails_ko || []).map((e) => String(e).toLowerCase()));
  const emails = [...new Set([...duSite, ...publics])].filter((e) => !ko.has(e));
  const phones = [...new Set([...(a?.phones || []), ...(pub?.phones || [])])];
  const p = {
    ...company,
    secteur,
    ...siteInfo,
    emails,
    email: emails[0] || null,
    email_source: emails[0] ? (duSite.includes(emails[0]) ? 'site' : 'annuaire') : null,
    // D'où vient chaque adresse des annuaires publics : cité dans le premier message.
    sources_contact: Object.fromEntries(publics.filter((e) => !duSite.includes(e)).map((e) => [e, pub.sources[e]])),
    phones,
    telephone: phones[0] || null,
    // Une liste publique en panne, et pas encore d'adresse : on la relira (voir retrouverContact).
    annuaires_vus: panne && !emails.length ? null : new Date().toISOString(),
    registre_vu: new Date().toISOString(),
  };
  Object.assign(p, derive(p, s));
  if (a) {
    const constats = (p.besoins || []).filter((b) => BESOINS[b]?.mention).slice(0, 2).map((b) => BESOINS[b].label.toLowerCase());
    await db.activity('auditeur', `J'analyse ${a.domain} : ${constats.length ? constats.join(', ') : 'site propre, rien de flagrant'}${emails.length ? ` · e-mail trouvé` : ''}`);
  } else if (siteInfo.audit?.error) {
    await db.activity('auditeur', `Le site de ${company.nom} ne répond pas (${siteInfo.audit.error.slice(0, 60)})`);
  }
  if (emails[0] && !duSite.length) await db.activity('enqueteur', `Adresse de ${company.nom} trouvée dans une liste publique, sans recherche payante`);
  p.linkedin_url = dejaCherche ? dejaCherche.linkedin_url || null : await linkedinFor(p, log);
  p.linkedin_statut = p.linkedin_url ? dejaCherche?.linkedin_statut || 'a_inviter' : null;
  if (p.linkedin_url && p.dirigeant && !dejaCherche) await db.activity('linkedin', `Profil LinkedIn de ${p.dirigeant.prenom} ${p.dirigeant.nom} (${p.nom}) trouvé, invitation préparée`);
  Object.assign(p, linkedinTexts(p, s.sender));
  // Pas de contact du tout : le message ne partira pas, inutile de payer l'IA (modèle fixe, réécrit si un contact est ajouté).
  const useAI = !!(p.email || p.phones.length) && !p.en_liquidation && !(p.opposition_prospection && !manuel);
  if (useAI) await db.activity('redacteur', `J'écris à ${p.nom}${p.besoin_principal ? ` : ${BESOINS[p.besoin_principal]?.label.toLowerCase()}` : ''}…`);
  const m = await writeMessage(p, { useAI });
  m.corps = mentionSource(m.corps, p);
  Object.assign(p, { objet: m.objet, message: m.corps, message_ia: m.corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: m.ia, ia_erreur: m.ia_erreur || null });
  if (m.besoin_principal) p.besoin_principal = m.besoin_principal;
  if (p.canal === 'appel') p.script_appel = callScript(p, s.sender);
  p.validation = await validate(p);
  const decision = autoStatut(p, p.validation, s, manuel);
  await db.activity('validateur', {
    approuve: `Message pour ${p.nom} validé ✓ il part dans la file d'envoi`,
    a_valider: `Message pour ${p.nom} à relire : ${(p.validation.errors[0] || p.validation.warnings[0] || '').slice(0, 90)}`,
    a_appeler: `${p.nom} n'a pas d'e-mail : je le mets dans la liste d'appels`,
    ecarte: `${p.nom} écarté : ${(decision.raison_ecart || '').toLowerCase()}`,
  }[decision.statut] || `${p.nom} : ${decision.statut}`);
  return { ...p, ...decision };
}

// Après modification (site, e-mail, message) : recalcule et revalide, réécrit le message si demandé.
export async function refresh(id, { rewrite = false, reaudit = false } = {}) {
  const s = await db.settings();
  let p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const patch = {};
  if (reaudit && p.site) {
    try {
      const audit = await auditSite(p.site);
      const emails = await garderJoignables(rankEmails([...(p.emails || []), ...audit.emails], audit.domain, p.dirigeant, p));
      Object.assign(patch, { audit, site: audit.finalUrl, emails, phones: [...new Set([...(p.phones || []), ...audit.phones])] });
      if (!p.email && emails[0]) Object.assign(patch, { email: emails[0], email_source: 'site' });
      if (!p.telephone && audit.phones[0]) patch.telephone = audit.phones[0];
    } catch (err) {
      patch.audit = { error: err.message };
    }
  }
  p = { ...p, ...patch };
  Object.assign(patch, derive(p, s));
  p = { ...p, ...patch };
  if (rewrite) {
    const m = await writeMessage(p);
    m.corps = mentionSource(m.corps, p);
    // Nouveau texte : les points de style levés sur l'ancien (« approuver quand même ») ne valent plus.
    Object.assign(patch, { objet: m.objet, message: m.corps, message_ia: m.corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: m.ia, ia_erreur: m.ia_erreur || null, derogations: [] });
    p = { ...p, ...patch };
  }
  if (p.canal === 'appel') patch.script_appel = callScript(p, s.sender);
  Object.assign(patch, linkedinTexts(p, s.sender));
  if (p.linkedin_url && !p.linkedin_statut) patch.linkedin_statut = 'a_inviter';
  patch.validation = await validate({ ...p, ...patch });
  return db.updateProspect(id, patch, rewrite ? 'Message réécrit' : reaudit ? 'Site réanalysé' : null);
}

// ---------- Entreprise nommée dans les mentions légales d'un site ----------
// La page cite souvent aussi l'hébergeur ou l'agence qui a fait le site : on ne garde que le numéro dont l'entreprise porte
// le nom du site, ou le nom donné.
export const cleNom = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\b(sarl|sas|sasu|eurl|sci|ets|entreprise|societe)\b/g, '').replace(/[^a-z0-9]/g, '');
export async function entrepriseDuSite(audit, nom = '') {
  const page = { title: audit?.title, h1: audit?.h1, domain: audit?.domain };
  for (const siren of (audit?.sirens || []).slice(0, 4)) {
    const c = await getCompany(siren).catch(() => null);
    if (!c) continue;
    const memeNom = cleNom(nom).length >= 3 && [c.nom, c.raison_sociale].some((n) => cleNom(n) === cleNom(nom));
    if (memeNom || matchScore(c, page) >= SEUIL_SITE) return c;
  }
  return null;
}

// ---------- Ajout manuel (SIREN, site ou nom + ville) ----------
export async function addManual({ siren, site, nom, ville, secteur }) {
  let company = null;
  if (siren) company = await getCompany(siren);
  if (!company && site) {
    // Le SIREN est souvent dans les mentions légales du site.
    const audit = await auditSite(site).catch(() => null);
    company = await entrepriseDuSite(audit, nom);
  }
  if (!company && nom) {
    const { results } = await searchCompanies({ q: `${nom} ${ville || ''}`.trim() });
    company = results[0] || null;
  }
  if (!company) {
    if (!nom && !site) throw fail(400, 'Entreprise introuvable : indique un SIREN, un site ou un nom');
    company = { siren: null, nom: nom || domainOf(normalizeUrl(site)), ville: ville || '' };
  }
  if (secteur) company.secteur = secteur;
  const dup = await db.findDuplicate({ siren: company.siren, site });
  if (dup) throw fail(409, `Déjà dans la base : ${dup.nom} (${dup.statut})`);
  const p = await enrich(company, { siteUrl: site || null, manuel: true });
  return db.addProspect({ ...p, source: 'manuel' });
}

// ---------- Entretien des fiches déjà en base ----------
// L'entreprise refuse-t-elle la prospection, ou est-elle fermée ? Relu tous les quatre mois : le refus peut arriver après.
// Une entreprise qui refuse n'est plus contactée, sauf si elle t'a déjà répondu ou que tu l'as ajoutée.
const EN_CONVERSATION = ['repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop'];
const RELIRE = 120 * 86400_000;
export const registreALire = (p, now = Date.now()) => !!p.siren && (!p.registre_vu || now - new Date(p.registre_vu) > RELIRE);
// delai : quand quelqu'un attend devant l'écran, un registre muet compte comme en panne au bout de quelques secondes.
export async function verifierRegistre(p, { delai = 0 } = {}) {
  if (!p || !registreALire(p)) return p;
  const lecture = lireRegistre(p.siren).catch(() => null);
  let minuteur;
  const r = await (delai ? Promise.race([lecture, new Promise((ok) => { minuteur = setTimeout(ok, delai, null); })]) : lecture);
  clearTimeout(minuteur);
  if (!r) return p; // registre en panne : on ne conclut rien, on réessaiera
  // Le registre répond, mais ne connaît pas ce numéro : noté comme lu (inutile de redemander chaque jour), rien d'autre ne bouge.
  if (!r.c && !r.fermee) return db.updateProspect(p.id, { registre_vu: new Date().toISOString(), registre_introuvable: true });
  const { c } = r;
  const patch = { registre_vu: new Date().toISOString(), ...(c ? { opposition_prospection: c.opposition_prospection, rge: c.rge, code_commune: c.code_commune } : { fermee: true }) };
  const motif = r.fermee ? 'Entreprise fermée au registre national' : c.en_liquidation ? 'Entreprise en liquidation (un liquidateur est nommé)' : c.opposition_prospection ? RAISON_REGISTRE : null;
  const phrase = motif && `${motif.charAt(0).toLowerCase()}${motif.slice(1)}`;
  // Décidé sur la fiche telle qu'elle est maintenant : un RDV a pu être pris pendant la lecture.
  let arret = null;
  const libre = (x) => !x.a_repondu && !EN_CONVERSATION.includes(x.statut) && x.source !== 'manuel' && !x.apres_appel && !x.rappel_demande && !x.demande_site;
  const apres = await db.updateProspect(p.id, (cur) => {
    const sortie = motif && libre(cur) && cur.statut !== 'ecarte';
    arret = sortie ? (cur.date_envoi ? 'Relances arrêtées' : 'Écarté') : null;
    // Déjà écartée faute de contact : la raison change, pour qu'elle ne soit plus proposée à la visite.
    const raison = motif && libre(cur) && (sortie || ECARTS_SANS_CONTACT.test(cur.raison_ecart || '')) ? { raison_ecart: motif } : {};
    return { ...patch, siret: cur.siret || c?.siret || null, ...raison, ...(sortie ? { statut: cur.date_envoi ? 'stop' : 'ecarte', ...(cur.linkedin_statut === 'a_inviter' ? { linkedin_statut: null } : {}) } : {}) };
  });
  return arret ? db.updateProspect(p.id, {}, `${arret} : ${phrase}`) : apres;
}

// Fiches sans e-mail (écartées faute de contact, ou à appeler) : leur adresse est peut-être dans une liste publique.
// Jamais une fiche que quelqu'un a déjà eue au téléphone ou en face de lui.
const SANS_CONTACT = /^Aucun e-mail ni téléphone/;
const ESSAIS_ANNUAIRES = 5;
const aRetrouver = (p) => p.siren && !p.annuaires_vus && !p.date_envoi && !(p.appels || []).length && !(p.visites || []).length && !p.rappel_le && !p.a_repondu && !p.rappel_demande && !p.demande_site
  && ((p.statut === 'ecarte' && SANS_CONTACT.test(p.raison_ecart || '')) || (p.statut === 'a_appeler' && !p.email));
const FICHE = ['siren', 'siret', 'nom', 'raison_sociale', 'naf', 'effectif', 'effectif_label', 'categorie', 'date_creation', 'adresse', 'code_postal', 'ville', 'departement', 'dirigeant', 'en_liquidation', 'entrepreneur_individuel', 'code_commune', 'opposition_prospection', 'rge', 'secteur'];

export async function retrouverContact(id) {
  let p = await db.getProspect(id);
  if (!p || !aRetrouver(p)) return null;
  p = await verifierRegistre(p);
  if (!aRetrouver(p) || p.opposition_prospection || p.fermee) return null;
  // Registre en panne : sans savoir si l'entreprise refuse la prospection, on ne lui prépare pas de message. Demain.
  if (registreALire(p)) return null;
  let panne = false;
  const pub = await contactsPublics(p, { log: () => { panne = true; } });
  // Rien de neuf : la fiche ne bouge pas (et on ne la relit plus, sauf si une source était en panne, cinq fois au plus).
  if (!pub || (p.statut === 'a_appeler' ? !pub.emails.length : !pub.emails.length && !pub.phones.length)) {
    const essais = (p.annuaires_essais || 0) + 1;
    await db.updateProspect(p.id, panne && essais < ESSAIS_ANNUAIRES ? { annuaires_essais: essais } : { annuaires_vus: new Date().toISOString() });
    return null;
  }
  const company = Object.fromEntries(FICHE.map((k) => [k, p[k]]));
  const neuf = await enrich(company, { pub, dejaCherche: p, panne });
  // Écrire un message prend une minute : entre-temps, la fiche a pu être appelée, visitée ou refusée. Dans ce cas, on n'y
  // touche pas, on ajoute seulement l'adresse trouvée si elle n'en a pas.
  let repris = false;
  await db.updateProspect(p.id, (cur) => {
    repris = !!aRetrouver(cur) && cur.statut === p.statut && !cur.opposition_prospection;
    if (!repris) return { annuaires_vus: new Date().toISOString(), ...(!cur.email && neuf.email && !['refuse', 'stop'].includes(cur.statut) ? { email: neuf.email, email_source: neuf.email_source, emails: neuf.emails, sources_contact: neuf.sources_contact } : {}) };
    // Une fiche à appeler garde son numéro, même s'il ne vient pas du site.
    // Elle reste à appeler, même si sa note recalculée passe sous le minimum : c'est l'adresse qu'on cherchait, pas un nouvel avis.
    const garder = cur.statut === 'a_appeler' && neuf.statut === 'ecarte';
    return { ...neuf, phones: [...new Set([...(cur.phones || []), ...neuf.phones])], telephone: cur.telephone || neuf.telephone, raison_ecart: garder ? null : neuf.raison_ecart || null, ...(garder ? { statut: 'a_appeler' } : {}) };
  });
  if (!repris) return null;
  await db.updateProspect(p.id, {}, `Contact retrouvé dans une liste publique (${[pub.emails.length && 'e-mail', pub.phones.length && 'téléphone'].filter(Boolean).join(' et ')})`);
  return neuf.statut;
}

// Une fois par jour, dans le worker : le registre pour les fiches actives, puis les contacts à retrouver.
// complet : toutes les fiches ont pu être lues au registre. Sinon, l'entretien reprend deux heures plus tard.
export async function entretien({ deadline = Date.now() + 5 * 60_000, max = 80 } = {}) {
  const fin = () => Date.now() > deadline;
  // Les écartées faute de contact aussi : elles sont proposées dans « À visiter ».
  const actives = (await db.listProspects({ statut: ['approuve', 'a_valider', 'a_appeler', 'erreur', 'envoye', 'relance', 'ecarte'], light: true, limit: 5000 })).filter((p) => registreALire(p) && (p.statut !== 'ecarte' || ECARTS_SANS_CONTACT.test(p.raison_ecart || '')));
  let refus = 0; let rates = 0; let complet = true;
  // Celles qui partiraient en premier d'abord.
  const ordre = ['approuve', 'envoye', 'relance', 'a_appeler', 'a_valider', 'erreur', 'ecarte'];
  for (const p of actives.sort((a, b) => ordre.indexOf(a.statut) - ordre.indexOf(b.statut))) {
    if (fin()) { complet = false; break; }
    const apres = await verifierRegistre(p);
    if (apres.statut !== p.statut) refus++;
    if (registreALire(apres)) complet = false;
    // Registre injoignable : inutile d'insister sur des centaines de fiches, l'entretien sera refait dans deux heures.
    rates = registreALire(apres) ? rates + 1 : 0;
    if (rates >= 5) throw new Error('le registre national ne répond pas, nouvel essai dans deux heures');
  }
  if (refus) await db.log(`${refus} fiche${refus > 1 ? 's' : ''} arrêtée${refus > 1 ? 's' : ''} : entreprise qui refuse la prospection au registre national, fermée ou en liquidation`);
  // Une adresse retrouvée, c'est un message écrit par l'IA : rien si le budget du mois est épuisé.
  const budget = await (await import('./autopilot.js')).budgetChasse(await db.settings()).catch(() => null);
  const permis = budget ? budget.fichesParJour : Infinity;
  // Une seule fois par jour, même si la lecture du registre doit être reprise.
  const { ymd } = localParts(new Date());
  if (!permis || (await db.getState('autopilot')).contactsLe === ymd) return { refus, vus: 0, retrouves: 0, complet };
  const cherche = (await db.listProspects({ statut: ['ecarte', 'a_appeler'], light: true, order: 'score', limit: 5000 })).filter(aRetrouver).slice(0, max);
  let retrouves = 0; let vus = 0;
  for (const p of cherche) {
    if (fin() || retrouves >= permis) break;
    vus++;
    if (await retrouverContact(p.id).catch(async (err) => { await db.log(`Contact de ${p.nom} : ${err.message}`, 'error'); return null; })) retrouves++;
  }
  if (vus) await db.setState('autopilot', { contactsLe: ymd });
  if (vus) await db.log(`Listes publiques : ${vus} fiche${vus > 1 ? 's' : ''} sans e-mail relue${vus > 1 ? 's' : ''}, ${retrouves} contact${retrouves > 1 ? 's' : ''} retrouvé${retrouves > 1 ? 's' : ''}`);
  return { refus, vus, retrouves, complet };
}

// ---------- Chasse ----------
// État affiché dans l'onglet Chasse (stocké en base : plusieurs fonctions peuvent y écrire).
export async function huntState() {
  const [st, pending] = await Promise.all([db.getState('hunt'), db.jobsPending('enrich')]);
  return { log: [], added: 0, examined: 0, target: 0, ...st, running: pending > 0, pending, searchQuota: searchQuota() };
}

// Les écritures du journal de chasse passent l'une après l'autre (3 analyses en parallèle).
let huntWrite = Promise.resolve();
function huntUpdate(fn) {
  huntWrite = huntWrite.then(async () => {
    const st = await db.getState('hunt');
    await db.setState('hunt', fn(st));
  }).catch((err) => console.error('état de chasse :', err.message));
  return huntWrite;
}
const logLine = (msg) => ({ date: new Date().toISOString(), msg });
export const huntLog = (msg) => huntUpdate((st) => ({ ...st, log: [...(st.log || []), logLine(msg)].slice(-200) }));

// Interroge l'annuaire et remplit la file. Rapide (quelques secondes) : l'analyse se fait ensuite dans le worker.
// L'annuaire filtre par département sur n'importe quel établissement, mais la fiche garde l'adresse du siège : une
// entreprise dont le siège est hors des zones (réseau national, siège à Marseille avec une agence à Rouen) n'est pas
// un prospect local, et son analyse coûterait de l'IA pour rien. Un code postal ou une commune vaut pour son département.
export function siegeDansZones(zones) {
  const dep = (code) => String(code || '').toUpperCase().slice(0, /^97/.test(code) ? 3 : 2);
  const deps = new Set(zones.filter(Boolean).map((z) => dep(z.params.departement || z.params.code_postal || z.params.code_commune)));
  return (c) => {
    const d = c.departement ? String(c.departement).toUpperCase() : dep(c.code_postal);
    return !d || deps.has(d);
  };
}

// Catégories de l'annuaire jamais prospectées : grande entreprise (GE) et entreprise de taille intermédiaire (ETI).
export const GRANDES = ['GE', 'ETI'];

export async function startHunt(params = {}) {
  if (await db.jobsPending('enrich')) throw fail(409, 'Une chasse est déjà en cours');
  const s = await db.settings();
  const secteurs = (params.secteurs?.length ? params.secteurs : s.hunt.secteurs).map(secteurById).filter(Boolean);
  const zones = params.zones?.length ? params.zones : s.hunt.zones;
  const tranches = params.tranches?.length ? params.tranches : s.hunt.tranches;
  const max = Math.max(1, Math.min(200, +(params.max || s.hunt.max)));
  if (!secteurs.length) throw fail(400, 'Choisis au moins un secteur');
  if (!zones.length) throw fail(400, 'Choisis au moins une zone (département, code postal ou ville)');
  const log = [];
  const resolved = [];
  for (const z of zones) {
    try { resolved.push(await resolveZone(z)); } catch (err) { log.push(logLine(err.message)); }
  }
  // Chaque couple secteur × zone reprend à la page où la chasse précédente s'était arrêtée : repartir chaque jour
  // de la première page épuisait la chasse après les 250 premières entreprises, alors que l'annuaire en liste d'autres.
  const curseurs = { ...(await db.getState('huntCurseurs')) };
  const echecs = (await db.getState('hunt')).echecs || {};
  // Répartition équitable : chaque couple secteur × zone fournit sa part. S'il y a plus de couples que d'entreprises
  // demandées, la chasse les sert à tour de rôle, une entreprise chacun (tous les secteurs d'une zone, puis la zone
  // suivante), et la chasse d'après reprend où celle-ci s'est arrêtée : sinon les premiers secteurs de la liste
  // prenaient toute la part, les autres n'étaient jamais chassés, et l'annuaire était interrogé pour rien.
  let pairs = secteurs.flatMap((sec) => resolved.map((zone) => ({ sec, zone })));
  const tournant = pairs.length > max;
  const debut = tournant ? (+curseurs.__tour || 0) % pairs.length : 0;
  if (tournant) {
    const tous = resolved.flatMap((zone) => secteurs.map((sec) => ({ sec, zone })));
    pairs = tous.map((_, i) => tous[(debut + i) % tous.length]);
  }
  const perPair = Math.ceil(max / Math.max(1, pairs.length));
  const dansZones = siegeDansZones(resolved);
  let horsZone = 0;
  let opposees = 0;
  const queue = [];
  const seen = new Set();
  let servis = 0;
  for (const { sec, zone } of pairs) {
    // Un couple qui ne donne rien (annuaire épuisé) laisse sa place au suivant ; on s'arrête dès que le compte y est.
    if (tournant && queue.length >= max) break;
    servis++;
    const base = `${sec.id}|${JSON.stringify(zone.params)}|${(tranches || []).join(',')}`;
    // Bâtiment : les entreprises certifiées RGE d'abord. Leur téléphone et leur e-mail sont publiés (93 à 99 % des cas),
    // alors qu'une entreprise sur deux chassée au hasard était écartée faute de contact. Puis toutes les autres.
    let rge = secteurRge(sec.id) && curseurs[`${base}|rge`] !== 'fini';
    let cle = rge ? `${base}|rge` : base;
    let page = Math.max(1, +curseurs[cle] || 1);
    let got = 0;
    let premiereEnFile = null; // première page d'où une entreprise part en analyse pendant cette chasse
    for (let lues = 0; got < perPair && lues < 10; lues++) {
      if (lues === 0) await db.activity('chasseur', `Je fouille l'annuaire : ${sec.label.toLowerCase()} · ${zone.label}…`);
      const r = await searchCompanies({ naf: sec.naf, zoneParams: zone.params, tranches, page, rge });
      if (lues === 0) log.push(logLine(`${sec.label} · ${zone.label} : ${r.total} entreprises ${rge ? 'certifiées RGE' : 'actives'} dans l'annuaire`));
      // L'annuaire a rétréci depuis la dernière fois : on repart du début.
      if (page > 1 && page > r.totalPages) { page = 1; curseurs[cle] = 1; continue; }
      const fresh = r.results.filter((c) => c.siren && !seen.has(c.siren));
      const known = await db.knownSirens(fresh.map((c) => c.siren));
      for (const c of fresh) {
        seen.add(c.siren);
        // Entreprise en liquidation : ce n'est plus un prospect (ni analyse, ni message à payer).
        if (known.has(c.siren) || c.en_liquidation || echecs[c.siren] >= 2 || got >= perPair) continue;
        // Filiale d'un grand groupe ou entreprise de taille intermédiaire (l'établissement peut être petit, l'entreprise
        // ne l'est pas) : le site et les outils se décident au siège, jamais par la personne qu'on contacterait.
        if (GRANDES.includes(c.categorie)) continue;
        // Refus de la prospection noté au registre national : on ne la contacte pas (et on ne paie pas son analyse).
        if (c.opposition_prospection) { opposees++; continue; }
        if (!dansZones(c)) { horsZone++; continue; }
        queue.push({ ...c, secteur: sec.id });
        premiereEnFile ??= page;
        got++;
      }
      if (page >= r.totalPages && rge && got < perPair) {
        // Toutes les certifiées de la zone ont été vues : on continue avec les autres. Si certaines viennent de partir en
        // analyse, la prochaine chasse relira leur page avant de tourner celle-ci pour de bon.
        curseurs[cle] = premiereEnFile ?? 'fini';
        premiereEnFile = null;
        rge = false;
        cle = base;
        page = Math.max(1, +curseurs[cle] || 1);
        lues = -1;
        continue;
      }
      if (page >= r.totalPages) {
        // Tout l'annuaire a été vu pour ce couple : la prochaine chasse repart du début (nouvelles entreprises).
        // (Si la part a été atteinte sur cette dernière page, on la relira d'abord : elle n'est peut-être pas finie.)
        curseurs[cle] = got < perPair ? 1 : page;
        if (!rge && got < perPair) delete curseurs[`${base}|rge`];
        if (got < perPair) log.push(logLine(`${sec.label} · ${zone.label} : annuaire parcouru jusqu'au bout pour cette zone (élargis les zones ou les secteurs pour en trouver d'autres)`));
        break;
      }
      // Part atteinte au milieu d'une page : on la relira (les entreprises déjà connues sont sautées).
      if (got < perPair) page++;
      curseurs[cle] = page;
    }
    // Les entreprises mises en file ne sont pas encore en base : si la chasse est arrêtée ou qu'une analyse échoue,
    // la prochaine chasse doit les retrouver. Elle repart donc de leur page (celles déjà enregistrées sont sautées).
    if (premiereEnFile != null) curseurs[cle] = premiereEnFile;
  }
  if (tournant) curseurs.__tour = (debut + servis) % pairs.length;
  await db.setState('huntCurseurs', curseurs);
  const work = queue.slice(0, max);
  if (horsZone) log.push(logLine(`${horsZone} entreprise${horsZone > 1 ? 's' : ''} sautée${horsZone > 1 ? 's' : ''} : siège hors de tes zones (seul un établissement y est)`));
  if (opposees) log.push(logLine(`${opposees} entreprise${opposees > 1 ? 's' : ''} sautée${opposees > 1 ? 's' : ''} : elle${opposees > 1 ? 's' : ''} refuse${opposees > 1 ? 'nt' : ''} la prospection (registre national)`));
  log.push(logLine(`${work.length} nouvelles entreprises à analyser`));
  await db.activity('chasseur', work.length ? `${work.length} nouvelles entreprises trouvées, je les passe à l'équipe` : 'Aucune nouvelle entreprise dans cette zone');
  await db.setState('hunt', { startedAt: new Date().toISOString(), finishedAt: null, target: work.length, added: 0, examined: 0, error: null, log });
  await db.addJobs(work.map((company) => ({ type: 'enrich', payload: { company } })));
  await db.log(`Chasse lancée : ${secteurs.map((x) => x.label).join(', ')} · ${zones.join(', ')} · ${work.length} entreprises`);
  return huntState();
}

async function runEnrichJob(job) {
  const c = job.payload.company;
  try {
    if (await db.findDuplicate({ siren: c.siren })) return;
    // Comptée pour connaître le coût moyen d'une entreprise chassée (budget de l'IA).
    await db.noterIA({ tache: 'chasse', essais: 1 });
    const p = await enrich(c, { log: huntLog });
    await db.addProspect({ ...p, source: 'chasse' });
    const dest = { approuve: 'approuvé, part automatiquement', a_valider: 'à valider', a_appeler: 'à appeler', ecarte: `écarté (${p.raison_ecart})` }[p.statut] || p.statut;
    await huntUpdate((st) => ({
      ...st,
      added: (st.added || 0) + 1,
      examined: (st.examined || 0) + 1,
      log: [...(st.log || []), logLine(`${c.nom} (${c.ville}) · ${p.site ? 'site trouvé' : 'pas de site'} · ${p.email ? 'e-mail' : p.canal === 'sms' ? 'SMS' : 'sans e-mail'} · score ${p.score} → ${dest}`)].slice(-200),
    }));
  } catch (err) {
    // echecs : la chasse suivante retrouverait cette entreprise en tête de page ; après deux échecs, elle la saute.
    await huntUpdate((st) => ({
      ...st,
      examined: (st.examined || 0) + 1,
      echecs: Object.fromEntries(Object.entries({ ...st.echecs, [c.siren]: (st.echecs?.[c.siren] || 0) + 1 }).slice(-300)),
      log: [...(st.log || []), logLine(`${c.nom} : erreur (${err.message})`)].slice(-200),
    }));
    throw err;
  }
}

// Vide la file jusqu'à l'échéance (marge : une analyse prend jusqu'à ~60 s). Retourne le nombre de tâches faites.
export async function processJobs({ deadline, concurrency = 3 } = {}) {
  await refreshQuota();
  let done = 0;
  const worker = async () => {
    while (Date.now() < deadline - 70_000) {
      const job = await db.claimJob();
      if (!job) return;
      try {
        if (job.type === 'enrich') await runEnrichJob(job);
        else if (job.type === 'etude-marche') await runEtude();
        else if (job.type === 'brief-projet') await (await import('./projets.js')).runBrief(job.payload.id);
        else if (job.type === 'finances') await (await import('./finances.js')).runFinances(job.payload.id);
        else if (job.type === 'brief-appel') await (await import('./appels.js')).runBriefAppel(job.payload.id);
        else if (job.type === 'analyse-appel') await (await import('./appels.js')).runAnalyseAppel(job.payload.id, job.payload);
        else if (job.type === 'analyse-compte') await (await import('./comptes.js')).runAnalyse(job.payload.id);
        else if (job.type === 'demande') await (await import('./demandes.js')).completerDemande(job.payload.id);
        else if (job.type === 'raccourcir') await (await import('./raccourcir.js')).executer({ deadline: Math.min(deadline - 60_000, Date.now() + 8 * 60_000) });
        else if (job.type === 'entretien') {
          const { complet } = await entretien({ deadline: Math.min(deadline - 90_000, Date.now() + 8 * 60_000) });
          if (complet) await db.setState('autopilot', { entretienFait: localParts(new Date()).ymd });
        }
        else if (job.type === 'posts-semaine') await (await import('./communication.js')).runPosts(job.payload);
        await db.jobDone(job.id);
      } catch (err) {
        await db.jobDone(job.id, err.message);
        // Une tâche qui échoue laisse une trace dans le journal (elle disparaissait sans rien dire).
        await db.log(`Tâche « ${job.type} » en échec : ${String(err.message).slice(0, 200)}`, 'error').catch(() => {});
      }
      done++;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  await huntWrite;
  if (done && !(await db.jobsPending('enrich'))) {
    const st = await db.getState('hunt');
    if (!st.finishedAt) {
      await db.setState('hunt', { ...st, finishedAt: new Date().toISOString(), log: [...(st.log || []), logLine('Chasse terminée')].slice(-200) });
      await db.log(`Chasse terminée : ${st.added || 0} fiches ajoutées`);
    }
  }
  return done;
}

export async function cancelHunt() {
  await db.cancelJobs('enrich');
  await huntLog('Chasse arrêtée');
}
