// Chaîne complète pour une entreprise : site → audit → coordonnées → besoins → score → canal → message → validation.
// Et la chasse : interroger l'annuaire pour des secteurs × zones, puis passer chaque nouvelle entreprise dans la chaîne.
import * as db from './db.js';
import { searchCompanies, resolveZone, getCompany } from './sirene.js';
import { auditSite, matchScore, rankEmails, normalizeUrl, domainOf } from './site.js';
import { searchConfigured, findWebsiteCandidates, refreshQuota, searchQuota, findLinkedIn } from './websearch.js';
import { writeMessage, findWebsiteAI } from './ai/tasks.js';
import { secteurById, secteurFromNaf, SECTEURS } from './sectors.js';
import { detectBesoins, besoinPrincipal, offresPour, scoreProspect, temperature, chooseCanal, validateMessage, validateSms, mobileOf, callScript, buildLinkedInNote, buildLinkedInMessage } from './rules.js';
import { smsConfigured } from './sms.js';

const smsOn = () => db.settings().sms && smsConfigured();

// ---------- Site officiel ----------
async function findWebsite(company, log) {
  const tried = new Set();
  const tryUrl = async (url, minScore, source) => {
    const origin = normalizeUrl(url);
    if (!origin || tried.has(domainOf(origin))) return null;
    tried.add(domainOf(origin));
    try {
      const audit = await auditSite(origin);
      const s = matchScore(company, audit);
      if (s >= minScore) return { site: audit.finalUrl, audit, site_source: source, site_match: s };
    } catch { /* site candidat illisible */ }
    return null;
  };
  if (searchConfigured() && !searchQuota().empty) {
    try {
      for (const c of await findWebsiteCandidates(company)) {
        const found = await tryUrl(c.url, 45, 'recherche');
        if (found) return found;
      }
    } catch (err) {
      log?.(`Recherche web : ${err.message}`);
    }
  }
  try {
    const url = await findWebsiteAI(company);
    if (url) {
      const found = await tryUrl(url, 30, 'ia');
      if (found) return found;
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
  if (!url && /linkedin\.com\/in\//i.test(p.audit?.linkedinUrl || '')) url = p.audit.linkedinUrl;
  return url;
}

function linkedinTexts(p) {
  const sender = db.settings().sender;
  return { linkedin_note: buildLinkedInNote(p, sender), linkedin_message: buildLinkedInMessage(p, sender) };
}

// Champs dérivés (besoins, score, canal, contacts) recalculés après chaque changement de site ou d'e-mail.
export function derive(p) {
  const besoins = detectBesoins(p);
  const withBesoins = { ...p, besoins };
  const canal = chooseCanal(withBesoins, { smsEnabled: smsOn() });
  const score = scoreProspect(withBesoins);
  return { besoins, besoin_principal: besoinPrincipal(besoins), offres: offresPour(besoins), score, temperature: temperature(score), canal };
}

export function validate(p) {
  const s = db.settings();
  if (p.canal === 'sms') return validateSms(p.sms, p, { opposition: db.opposition() });
  return validateMessage({ objet: p.objet, corps: p.message }, p, { sender: s.sender, opposition: db.opposition() });
}

// Approbation automatique : validateur OK et aucun avertissement (détail non retrouvé, chiffre douteux…).
function autoStatut(p, validation) {
  const s = db.settings();
  if (!p.email && !(p.phones || []).length) return { statut: 'ecarte', raison_ecart: p.linkedin_url ? 'Aucun e-mail ni téléphone (LinkedIn seulement)' : 'Aucun e-mail ni téléphone trouvé' };
  if (p.score < s.minScore) return { statut: 'ecarte', raison_ecart: `Score trop bas (${p.score} < ${s.minScore})` };
  if (p.canal === 'appel') return { statut: 'a_appeler' };
  if (s.autoApprove && validation.ok && !validation.warnings.length) return { statut: 'approuve', auto_approuve: true, date_approbation: new Date().toISOString() };
  return { statut: 'a_valider' };
}

// Données d'une entreprise → fiche complète prête à envoyer (ou à valider / appeler).
export async function enrich(company, { siteUrl = null, log } = {}) {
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
  const emails = a ? rankEmails(a.emails, a.domain, company.dirigeant) : [];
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
  Object.assign(p, derive(p));
  p.linkedin_url = await linkedinFor(p, log);
  p.linkedin_statut = p.linkedin_url ? 'a_inviter' : null;
  Object.assign(p, linkedinTexts(p));
  // Pas de contact du tout : le message ne partira pas, inutile de payer l'IA (modèle fixe, réécrit si un contact est ajouté).
  const m = await writeMessage(p, { useAI: !!(p.email || p.phones.length) });
  Object.assign(p, { objet: m.objet, message: m.corps, message_ia: m.corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: m.ia, ia_erreur: m.ia_erreur || null });
  if (m.besoin_principal) p.besoin_principal = m.besoin_principal;
  if (p.canal === 'appel') p.script_appel = callScript(p, db.settings().sender);
  p.validation = validate(p);
  return { ...p, ...autoStatut(p, p.validation) };
}

// Après modification (site, e-mail, message) : recalcule et revalide sans réécrire le message.
export async function refresh(id, { rewrite = false, reaudit = false } = {}) {
  let p = db.getProspect(id);
  if (!p) throw Object.assign(new Error('Fiche introuvable'), { status: 404 });
  const patch = {};
  if (reaudit && p.site) {
    try {
      const audit = await auditSite(p.site);
      const emails = rankEmails([...(p.emails || []), ...audit.emails], audit.domain, p.dirigeant);
      Object.assign(patch, { audit, site: audit.finalUrl, emails, phones: [...new Set([...(p.phones || []), ...audit.phones])] });
      if (!p.email && emails[0]) Object.assign(patch, { email: emails[0], email_source: 'site' });
      if (!p.telephone && audit.phones[0]) patch.telephone = audit.phones[0];
    } catch (err) {
      patch.audit = { error: err.message };
    }
  }
  p = { ...p, ...patch };
  Object.assign(patch, derive(p));
  p = { ...p, ...patch };
  if (rewrite) {
    const m = await writeMessage(p);
    Object.assign(patch, { objet: m.objet, message: m.corps, message_ia: m.corps, sms: m.sms, accroche_detail: m.accroche_detail, ia: m.ia, ia_erreur: m.ia_erreur || null });
    p = { ...p, ...patch };
  }
  if (p.canal === 'appel') patch.script_appel = callScript(p, db.settings().sender);
  Object.assign(patch, linkedinTexts(p));
  if (p.linkedin_url && !p.linkedin_statut) patch.linkedin_statut = 'a_inviter';
  patch.validation = validate({ ...p, ...patch });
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
    if (!nom && !site) throw Object.assign(new Error('Entreprise introuvable : indique un SIREN, un site ou un nom'), { status: 400 });
    company = { siren: null, nom: nom || domainOf(normalizeUrl(site)), ville: ville || '' };
  }
  if (secteur) company.secteur = secteur;
  const dup = db.findDuplicate({ siren: company.siren, site });
  if (dup) throw Object.assign(new Error(`Déjà dans la base : ${dup.nom} (${dup.statut})`), { status: 409 });
  const p = await enrich(company, { siteUrl: site || null });
  return db.addProspect({ ...p, source: 'manuel' });
}

// ---------- Chasse ----------
const job = { running: false, startedAt: null, finishedAt: null, log: [], added: 0, examined: 0, target: 0, error: null };
export const huntState = () => ({ ...job, log: job.log.slice(-80), searchQuota: searchQuota() });

function jlog(msg) {
  job.log.push({ date: new Date().toISOString(), msg });
  if (job.log.length > 300) job.log.shift();
}

// Exécute une passe de chasse. Plusieurs entreprises sont analysées en parallèle (3 à la fois).
export async function runHunt(params = {}) {
  if (job.running) throw Object.assign(new Error('Une chasse est déjà en cours'), { status: 409 });
  const s = db.settings();
  const secteurs = (params.secteurs?.length ? params.secteurs : s.hunt.secteurs).map(secteurById).filter(Boolean);
  const zones = params.zones?.length ? params.zones : s.hunt.zones;
  const tranches = params.tranches?.length ? params.tranches : s.hunt.tranches;
  const max = Math.max(1, Math.min(200, +(params.max || s.hunt.max)));
  if (!secteurs.length) throw Object.assign(new Error('Choisis au moins un secteur'), { status: 400 });
  if (!zones.length) throw Object.assign(new Error('Choisis au moins une zone (département, code postal ou ville)'), { status: 400 });
  Object.assign(job, { running: true, startedAt: new Date().toISOString(), finishedAt: null, log: [], added: 0, examined: 0, target: max, error: null });
  db.log(`Chasse lancée : ${secteurs.map((x) => x.label).join(', ')} · ${zones.join(', ')} · ${max} entreprises`);
  (async () => {
    try {
      await refreshQuota();
      const known = db.knownSirens();
      const queue = [];
      const resolved = [];
      for (const z of zones) {
        try { resolved.push(await resolveZone(z)); } catch (err) { jlog(err.message); }
      }
      // Répartition équitable : chaque couple secteur × zone fournit sa part.
      const pairs = secteurs.flatMap((sec) => resolved.map((zone) => ({ sec, zone, page: 1, done: false })));
      const perPair = Math.ceil(max / Math.max(1, pairs.length));
      for (const pair of pairs) {
        let got = 0;
        while (!pair.done && got < perPair && pair.page <= 20) {
          const r = await searchCompanies({ naf: pair.sec.naf, zoneParams: pair.zone.params, tranches, page: pair.page });
          if (pair.page === 1) jlog(`${pair.sec.label} · ${pair.zone.label} : ${r.total} entreprises actives dans l'annuaire`);
          for (const c of r.results) {
            if (got >= perPair) break;
            if (!c.siren || known.has(c.siren)) continue;
            known.add(c.siren);
            queue.push({ ...c, secteur: pair.sec.id });
            got++;
          }
          pair.done = pair.page >= r.totalPages;
          pair.page++;
        }
      }
      jlog(`${queue.length} nouvelles entreprises à analyser`);
      const work = queue.slice(0, max);
      let i = 0;
      const worker = async () => {
        while (i < work.length) {
          const c = work[i++];
          try {
            const p = await enrich(c, { log: jlog });
            db.addProspect({ ...p, source: 'chasse' });
            job.added++;
            const dest = { approuve: 'approuvé, part automatiquement', a_valider: 'à valider', a_appeler: 'à appeler', ecarte: `écarté (${p.raison_ecart})` }[p.statut] || p.statut;
            jlog(`${c.nom} (${c.ville}) · ${p.site ? 'site trouvé' : 'pas de site'} · ${p.email ? 'e-mail' : p.canal === 'sms' ? 'SMS' : 'sans e-mail'} · score ${p.score} → ${dest}`);
          } catch (err) {
            jlog(`${c.nom} : erreur (${err.message})`);
          }
          job.examined++;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      db.log(`Chasse terminée : ${job.added} fiches ajoutées`);
    } catch (err) {
      job.error = err.message;
      jlog(`Chasse interrompue : ${err.message}`);
      db.log(`Chasse interrompue : ${err.message}`, 'error');
    } finally {
      job.running = false;
      job.finishedAt = new Date().toISOString();
      db.flush();
    }
  })();
  return huntState();
}

export const huntRunning = () => job.running;
export { SECTEURS, mobileOf };
