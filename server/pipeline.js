// Chaîne complète pour une entreprise : site → audit → coordonnées → besoins → score → canal → message → validation.
// Chasse : l'annuaire donne les entreprises, elles entrent dans une file de travail (jobs) que le worker vide
// (fonction Netlify en arrière-plan, ou boucle locale), 3 entreprises à la fois.
import * as db from './db.js';
import { searchCompanies, resolveZone, getCompany } from './sirene.js';
import { auditSite, rankEmails, normalizeUrl, domainOf } from './site.js';
import { profilLinkedin } from '../partage/liens.js';
import { matchScore, SEUIL_SITE } from './correspondance.js';
import { searchConfigured, isOfficialCandidate, findWebsiteCandidates, refreshQuota, searchQuota, findLinkedIn } from './websearch.js';
import { writeMessage, findWebsiteAI } from './ai/tasks.js';
import { secteurById, secteurFromNaf } from './sectors.js';
import { detectBesoins, besoinPrincipal, offresPour, scoreProspect, temperature, chooseCanal, validateMessage, validateSms, callScript, buildLinkedInNote, buildLinkedInMessage, resigner, proposerApercu, BESOINS } from './rules.js';
import { smsConfigured } from './sms.js';
import { runEtude } from './marche.js';
import { garderJoignables } from './adresses.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- Site officiel ----------
async function findWebsite(company, log) {
  await db.activity('enqueteur', `Je cherche le site de ${company.nom}${company.ville ? ` (${company.ville})` : ''}…`);
  const found = await findWebsiteInner(company, log);
  await db.activity('enqueteur', found.site ? `Trouvé : ${domainOf(found.site)} pour ${company.nom}` : `Aucun site pour ${company.nom}, je le note`);
  return found;
}

async function findWebsiteInner(company, log) {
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
  const aJour = (t) => (texteDuQg ? proposerApercu(resigner(t, sender)) : resigner(t, sender));
  const message = aJour(p.message);
  if (message === p.message) return p;
  return db.updateProspect(p.id, { message, ...(p.message_ia ? { message_ia: aJour(p.message_ia) } : {}) }, proposerApercu(p.message) !== p.message && texteDuQg ? 'Question finale mise à jour : on propose un aperçu' : 'Signature mise à jour');
}

// Approbation automatique : validateur OK et aucun avertissement (détail non retrouvé, chiffre douteux…).
function autoStatut(p, validation, s) {
  if (p.en_liquidation) return { statut: 'ecarte', raison_ecart: 'Entreprise en liquidation (un liquidateur est nommé)' };
  if (!p.email && !(p.phones || []).length) return { statut: 'ecarte', raison_ecart: p.linkedin_url ? 'Aucun e-mail ni téléphone (LinkedIn seulement)' : 'Aucun e-mail ni téléphone trouvé' };
  if (p.score < s.minScore) return { statut: 'ecarte', raison_ecart: `Score trop bas (${p.score} < ${s.minScore})` };
  if (p.canal === 'appel') return { statut: 'a_appeler' };
  if (s.autoApprove && validation.ok && !validation.warnings.length) return { statut: 'approuve', auto_approuve: true, date_approbation: new Date().toISOString() };
  return { statut: 'a_valider' };
}

// Données d'une entreprise → fiche complète prête à envoyer (ou à valider / appeler).
export async function enrich(company, { siteUrl = null, log } = {}) {
  const s = await db.settings();
  const secteur = company.secteur || secteurFromNaf(company.naf)?.id || null;
  let siteInfo;
  if (siteUrl) {
    try {
      const audit = await auditSite(siteUrl);
      siteInfo = { site: audit.finalUrl, audit, site_source: 'manuel' };
    } catch (err) {
      siteInfo = { site: normalizeUrl(siteUrl), audit: { error: err.message }, site_source: 'manuel' };
    }
  } else {
    siteInfo = await findWebsite(company, log);
  }
  const a = siteInfo.audit && !siteInfo.audit.error ? siteInfo.audit : null;
  // Adresses classées, sans celles dont le domaine ne reçoit sûrement pas d'e-mails (elles reviendraient en erreur).
  const emails = a ? await garderJoignables(rankEmails(a.emails, a.domain, company.dirigeant, company)) : [];
  const p = {
    ...company,
    secteur,
    ...siteInfo,
    emails,
    email: emails[0] || null,
    email_source: emails[0] ? 'site' : null,
    phones: a?.phones || [],
    telephone: a?.phones?.[0] || null,
  };
  Object.assign(p, derive(p, s));
  if (a) {
    const constats = (p.besoins || []).filter((b) => BESOINS[b]?.mention).slice(0, 2).map((b) => BESOINS[b].label.toLowerCase());
    await db.activity('auditeur', `J'analyse ${a.domain} : ${constats.length ? constats.join(', ') : 'site propre, rien de flagrant'}${emails.length ? ` · e-mail trouvé` : ''}`);
  } else if (siteInfo.audit?.error) {
    await db.activity('auditeur', `Le site de ${company.nom} ne répond pas (${siteInfo.audit.error.slice(0, 60)})`);
  }
  p.linkedin_url = await linkedinFor(p, log);
  p.linkedin_statut = p.linkedin_url ? 'a_inviter' : null;
  if (p.linkedin_url && p.dirigeant) await db.activity('linkedin', `Profil LinkedIn de ${p.dirigeant.prenom} ${p.dirigeant.nom} (${p.nom}) trouvé, invitation préparée`);
  Object.assign(p, linkedinTexts(p, s.sender));
  // Pas de contact du tout : le message ne partira pas, inutile de payer l'IA (modèle fixe, réécrit si un contact est ajouté).
  const useAI = !!(p.email || p.phones.length) && !p.en_liquidation;
  if (useAI) await db.activity('redacteur', `J'écris à ${p.nom}${p.besoin_principal ? ` : ${BESOINS[p.besoin_principal]?.label.toLowerCase()}` : ''}…`);
  const m = await writeMessage(p, { useAI });
  Object.assign(p, { objet: m.objet, message: m.corps, message_ia: m.corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: m.ia, ia_erreur: m.ia_erreur || null });
  if (m.besoin_principal) p.besoin_principal = m.besoin_principal;
  if (p.canal === 'appel') p.script_appel = callScript(p, s.sender);
  p.validation = await validate(p);
  const decision = autoStatut(p, p.validation, s);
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

// ---------- Ajout manuel (SIREN, site ou nom + ville) ----------
export async function addManual({ siren, site, nom, ville, secteur }) {
  let company = null;
  if (siren) company = await getCompany(siren);
  if (!company && site) {
    // Le SIREN est souvent dans les mentions légales du site.
    const audit = await auditSite(site).catch(() => null);
    if (audit?.sirens?.[0]) company = await getCompany(audit.sirens[0]).catch(() => null);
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
  const p = await enrich(company, { siteUrl: site || null });
  return db.addProspect({ ...p, source: 'manuel' });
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
  const queue = [];
  const seen = new Set();
  let servis = 0;
  for (const { sec, zone } of pairs) {
    // Un couple qui ne donne rien (annuaire épuisé) laisse sa place au suivant ; on s'arrête dès que le compte y est.
    if (tournant && queue.length >= max) break;
    servis++;
    const cle = `${sec.id}|${JSON.stringify(zone.params)}|${(tranches || []).join(',')}`;
    let page = Math.max(1, +curseurs[cle] || 1);
    let got = 0;
    let premiereEnFile = null; // première page d'où une entreprise part en analyse pendant cette chasse
    for (let lues = 0; got < perPair && lues < 10; lues++) {
      if (lues === 0) await db.activity('chasseur', `Je fouille l'annuaire : ${sec.label.toLowerCase()} · ${zone.label}…`);
      const r = await searchCompanies({ naf: sec.naf, zoneParams: zone.params, tranches, page });
      if (lues === 0) log.push(logLine(`${sec.label} · ${zone.label} : ${r.total} entreprises actives dans l'annuaire`));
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
        if (!dansZones(c)) { horsZone++; continue; }
        queue.push({ ...c, secteur: sec.id });
        premiereEnFile ??= page;
        got++;
      }
      if (page >= r.totalPages) {
        // Tout l'annuaire a été vu pour ce couple : la prochaine chasse repart du début (nouvelles entreprises).
        // (Si la part a été atteinte sur cette dernière page, on la relira d'abord : elle n'est peut-être pas finie.)
        curseurs[cle] = got < perPair ? 1 : page;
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
