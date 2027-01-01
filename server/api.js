// Toutes les routes /api, indépendantes du serveur : utilisées par la fonction Netlify (netlify/functions/api.mjs)
// et par le serveur local (server/index.js).
import { servicesVerification, soldeVerification } from './verif-email.js';
import * as db from './db.js';
import * as autopilot from './autopilot.js';
import * as pipeline from './pipeline.js';
import { aiInfo, generateJSON } from './ai/providers.js';
import { NIVEAUX, modeleDe, TACHES } from './ai/routage.js';
import { resumeCouts } from './ai/couts.js';
import { suggestReply } from './ai/tasks.js';
import * as gestion from './gestion.js';
import * as compta from './compta.js';
import { mentionTva } from './fiscal.js';
import * as marche from './marche.js';
import * as ines from './ines.js';
import * as projets from './projets.js';
import * as finances from './finances.js';
import * as appels from './appels.js';
import * as comptes from './comptes.js';
import * as communication from './communication.js';
import * as linkedin from './linkedin.js';
import * as apercu from './apercu.js';
import * as telephone from './telephone.js';
import * as accueil from './accueil.js';
import { envoyerReponse, questionDe } from './reponse.js';
import * as visites from './visites.js';
import * as rdv from './rdv.js';
import { searchConfigured, searchQuota, refreshQuota, checkTavily } from './websearch.js';
import { smsConfigured } from './sms.js';
import { verifySmtp, verifyImap, sendEmail, fromAddress, smtpConfigured, imapConfigured, boitesEnvoi, boitesLecture } from './mailer.js';
import { SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES } from './sectors.js';
import { siteDouteux } from './correspondance.js';
import { adresseWeb, lienLinkedin } from '../partage/liens.js';
import { BESOINS, RAISONS_ECART, RAISONS_MODIF, relanceDue, RELANCE_JOURS, callScript, resigner, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX, buildLinkedInNote, adresseValide } from './rules.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// Réveille le worker (chasse en file). Netlify : appel de la fonction en arrière-plan ; local : boucle du serveur.
let kicker = async () => {};
export const setKicker = (fn) => { kicker = fn; };
const kick = () => Promise.resolve(kicker()).catch((err) => console.error('worker :', err.message));

const routes = [];
function route(method, path, handler) {
  const keys = [];
  const re = new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, handler });
}

export async function handle({ method, path, query = {}, body = {}, meta = {} }) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    let params;
    // « % » isolé dans une adresse : la faute vient de la demande, pas du QG (sans ce filet, le serveur local s'arrêtait).
    try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); } catch { return { status: 400, json: { error: 'Adresse invalide' } }; }
    try {
      const out = await r.handler({ params, query, body: body || {}, meta });
      // Page publique (aperçu d'un prospect) : du HTML avec ses propres en-têtes.
      if (out?.html != null) return { status: out.status || 200, text: out.html, headers: out.headers };
      if (out?.csv != null) return { status: 200, text: out.csv, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` } };
      if (out?.entetes) return { status: 200, json: out.json, headers: out.entetes };
      return { status: 200, json: out ?? { ok: true } };
    } catch (err) {
      if (!err.status) console.error(err);
      // Erreur imprévue sur une page publique : le détail (nom de table, réponse d'un service) reste dans les journaux.
      if (!err.status && path.startsWith('/public/')) return { status: 500, json: { error: 'Une erreur est survenue. Réessayez dans un instant.' } };
      return { status: err.status || 500, json: { error: err.message, ...(err.extra || {}) } };
    }
  }
  return { status: 404, json: { error: 'Route inconnue' } };
}

// Listes : sans l'audit, l'historique ni le contenu de l'aperçu (seulement s'il a été vu).
const light = ({ audit, historique, message_ia, apercu: ap, ...p }) => ({ ...p, ...(ap ? { apercu: { vues: ap.vues || 0, premiere_vue: ap.premiere_vue || null, derniere_vue: ap.derniere_vue || null, essaye: !!ap.essaye } } : {}), relance_due: relanceDue(p), a_traiter: accueil.aTraiter(p) });
const mustGet = async (id) => {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  return p;
};

// ---------- Infos ----------
route('GET', '/rules', () => ({ SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES, BESOINS, RAISONS_ECART, RAISONS_MODIF, STATUTS: db.STATUTS, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX }));

route('GET', '/status', async () => {
  // Tout est demandé à la base en même temps : elle est loin du serveur, et l'attente se compte une fois, pas six.
  const [stats, ap, hunt, s, reponses, coutMois, questions, resumeProjets, resumeAppels, resumeCom] = await Promise.all([
    db.stats(), autopilot.autopilotState(), pipeline.huntState(), db.settings(), accueil.reponsesATraiter(),
    // Coût de l'IA du mois, pour la pastille de l'en-tête (null si la table ne répond pas : l'en-tête n'en souffre pas).
    db.coutsIA(32).then((rows) => resumeCouts(rows, db.jourIA()).mois).catch(() => null),
    ines.questionsOuvertes(), projets.resume(), appels.resume(), communication.resume(),
  ]);
  stats.aTraiter = reponses.length; // pastille de Suivi : les réponses qui attendent, pas le total depuis le début
  return { ai: aiInfo(), coutIA: coutMois === null ? null : { mois: coutMois, budget: +s.budgetIA || 0 }, search: { configured: searchConfigured(), quota: searchQuota() }, sms: { configured: smsConfigured() }, autopilot: ap, hunt: { ...hunt, log: hunt.log.slice(-5) }, stats, ines: { questions: questions.length }, projets: resumeProjets, appels: resumeAppels, communication: resumeCom };
});

// Accueil : tout ce qu'il y a à faire maintenant, en un seul appel.
route('GET', '/accueil', ({ query }) => accueil.vue({ depuis: query.depuis }));

// Coût de l'IA calculé par le QG (jetons × grille officielle) ; la facture qui fait foi est dans la console Anthropic.
route('GET', '/ia/couts', async () => {
  const s = await db.settings();
  const [r, budget] = await Promise.all([db.coutsIA(62).then((rows) => resumeCouts(rows, db.jourIA())), autopilot.budgetChasse(s)]);
  const nom = (id) => (TACHES[id] ? `${TACHES[id].qui} · ${TACHES[id].quoi}` : id === 'autre' ? 'Autres appels'
    : id === 'avant-compteur' ? 'Avant le compteur (facture de la console Anthropic)' : id.startsWith('test-') ? 'Bouton « Tester les connexions »' : id);
  return { ...r, parTache: r.parTache.map((t) => ({ ...t, nom: nom(t.tache) })), budget, chasseMax: Math.max(1, +s.hunt.max || 1) };
});

// ---------- LinkedIn ----------
route('GET', '/linkedin', async () => {
  const [aInviter, connectes, invites, sansProfil, s] = await Promise.all([
    linkedin.aInviter({ limit: 100 }),
    db.listProspects({ linkedin_statut: 'connecte', light: true, limit: 200 }),
    db.listProspects({ linkedin_statut: 'invite', light: true, limit: 300 }),
    db.listProspects({ has_linkedin: false, statut: db.STATUTS.filter((x) => !['stop', 'refuse', 'ecarte'].includes(x)), light: true, limit: 150 }),
    db.settings(),
  ]);
  return {
    // Note recalculée : elle suit toujours le modèle et la limite de LinkedIn du moment (200 caractères en gratuit).
    aInviter: aInviter.map((p) => ({ ...light(p), linkedin_note: buildLinkedInNote(p, s.sender) })),
    connectes: connectes.map(light),
    invites: invites.map(light),
    sansProfil: sansProfil.filter((p) => p.dirigeant && p.linkedin_statut !== 'introuvable').slice(0, 50).map(light),
    objectif: s.linkedinDaily,
  };
});

// Adresse collée à la main : une vraie page LinkedIn, ou rien.
const lienAttendu = (url) => {
  if (!url) return null;
  const lien = lienLinkedin(url);
  if (!lien) throw fail(400, 'Adresse LinkedIn attendue, par exemple https://www.linkedin.com/in/prenom-nom');
  return lien;
};
route('POST', '/prospects/:id/linkedin', async ({ params, body }) => {
  const { statut, url } = body;
  const p = await mustGet(params.id);
  const patch = {};
  if (url !== undefined) { const lien = lienAttendu(url); Object.assign(patch, { linkedin_url: lien, linkedin_statut: lien ? 'a_inviter' : p.linkedin_statut }); }
  if (statut) patch.linkedin_statut = statut;
  if (statut === 'invite') patch.linkedin_invite_at = new Date().toISOString();
  if (statut === 'repondu' && ['envoye', 'relance', 'a_valider', 'approuve', 'a_appeler'].includes(p.statut)) Object.assign(patch, { statut: 'repondu', a_repondu: true });
  return db.updateProspect(p.id, patch, statut ? `LinkedIn : ${LINKEDIN_STATUTS[statut] || statut}` : 'Profil LinkedIn ajouté');
});

// ---------- Prospects ----------
route('GET', '/prospects', async ({ query }) => {
  const { q = '', statut = '', secteur = '', canal = '' } = query;
  const limit = Math.min(Math.max(+query.limit || 200, 1), 1000);
  const f = { light: true, limit, offset: Math.max(+query.offset || 0, 0), q: q || undefined, secteur: secteur || undefined, canal: canal || undefined };
  if (statut === 'relance_due') {
    if (f.offset) return [];
    const depuis = new Date(Date.now() - RELANCE_JOURS[0] * 86400_000).toISOString();
    return (await db.listProspects({ ...f, offset: 0, limit: 10000, statut: ['envoye', 'relance'], a_repondu: false, envoye_avant: depuis, order: 'date_envoi', asc: true }))
      .filter((p) => relanceDue(p) > 0).map(light);
  }
  if (statut === 'en_cours') f.statut = ['envoye', 'relance'];
  else if (statut === 'chauds') {
    // Conversations : ce qui attend une réponse d'abord, puis la dernière nouvelle (la base ne sait trier que par envoi).
    const list = await db.listProspects({ ...f, offset: 0, limit: 5000, statut: ['repondu', 'rdv', 'devis'] });
    return list.sort(accueil.parUrgence).slice(f.offset, f.offset + limit).map(light);
  }
  else if (statut) f.statut = statut;
  return (await db.listProspects(f)).map(light);
});

route('GET', '/prospects/:id', async ({ params }) => {
  const p = await mustGet(params.id);
  return { ...(await avecApercu(p)), ...(p.statut === 'repondu' ? { question: await questionDe(p.id) } : {}) };
});

route('POST', '/prospects', ({ body }) => pipeline.addManual(body));

const memeSite = (u) => String(u || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const fiche = (p) => ({ ...p, relance_due: relanceDue(p), site_douteux: siteDouteux(p), a_traiter: accueil.aTraiter(p) });
// Avec le lien privé de l'aperçu, et de quoi l'envoyer par SMS (seulement une fois l'adresse publique réglée).
const avecApercu = async (p) => {
  if (!p.apercu) return fiche(p);
  const s = await db.settings();
  return { ...fiche(p), apercu_lien: apercu.lienApercu(p, s), apercu_public: !!apercu.baseApercu(s), ...(await telephone.smsApercu(p, s)) };
};

// « C'est bien son site » : tu as vérifié, le doute est levé pour de bon (message, relances, script d'appel).
route('POST', '/prospects/:id/site-ok', async ({ params }) => {
  const p = await mustGet(params.id);
  if (!p.site) throw fail(400, "Cette fiche n'a pas de site");
  await db.updateProspect(p.id, { site_source: 'manuel', relance_suspendue: null }, 'Site confirmé à la main');
  return fiche(await pipeline.refresh(p.id));
});

// Modification libre (statut, notes, e-mail, message…). L'approbation passe par /approve.
route('PATCH', '/prospects/:id', async ({ params, body }) => {
  const { statut, ...patch } = body;
  const p = await mustGet(params.id);
  if (statut === 'approuve') throw fail(400, 'Pour approuver, utilise le bouton « Approuver » (le validateur vérifie le message).');
  if (statut) patch.statut = statut;
  // Une date de RDV passe toujours par les mêmes règles (date plausible, confirmation déjà partie remplacée).
  if (patch.rdv_le) Object.assign(patch, telephone.champsRdv(p, { rdv_mode: p.rdv_mode, rdv_le: patch.rdv_le, origine: p.rdv_origine || 'suivi' }, new Date()), statut ? { statut } : {});
  if (['repondu', 'rdv', 'devis', 'signe'].includes(statut)) patch.a_repondu = true;
  let oppositionAjoutee = false;
  if (statut === 'stop' && p.email && !(await db.isOpposed(p.email))) { await db.addOpposition(p.email); oppositionAjoutee = true; }
  if (patch.email && !adresseValide(patch.email)) throw fail(400, `« ${patch.email} » n'est pas une adresse e-mail complète (exemple : contact@entreprise.fr)`);
  if ('email' in patch) patch.email_source = patch.email ? 'manuel' : null;
  if (patch.telephone && patch.telephone !== p.telephone) patch.telephone_dit = { numero: patch.telephone, date: new Date().toISOString() };
  if ('linkedin_url' in patch) patch.linkedin_url = lienAttendu(patch.linkedin_url);
  if (patch.site) { patch.site = adresseWeb(patch.site); if (!patch.site) throw fail(400, 'Adresse de site invalide, par exemple https://www.exemple.fr'); }
  // Site tapé ou corrigé à la main : c'est toi qui l'as choisi, il n'est plus « trouvé par la recherche ».
  if ('site' in patch && memeSite(patch.site) !== memeSite(p.site)) Object.assign(patch, { site_source: patch.site ? 'manuel' : null, relance_suspendue: null });
  // Nouvelle adresse après un rebond : le premier e-mail n'est jamais arrivé, il pourra repartir (« Remettre en file »).
  if ('email' in patch && (patch.email || '').toLowerCase() !== (p.email || '').toLowerCase()) Object.assign(patch, { bounce: false, adresse_hors: null, rdv_revenu: null, ...(p.bounce || p.adresse_hors ? { rebond_corrige: true } : {}) });
  const touched = ['email', 'site', 'objet', 'message', 'sms', 'canal', 'telephone', 'linkedin_url'].some((k) => k in patch);
  await db.updateProspect(p.id, patch, statut ? `Statut → ${statut}` : touched ? 'Fiche modifiée' : null);
  const apres = touched ? await pipeline.refresh(p.id, { reaudit: 'site' in patch }) : await db.getProspect(p.id);
  return statut ? { ...fiche(apres), statut_avant: p.statut, opposition_ajoutee: oppositionAjoutee } : fiche(apres);
});

// « Annuler » juste après Stop, Refusé ou Écarté : la fiche reprend son statut d'avant (et l'adresse sort de la liste
// d'opposition si c'est ce clic qui l'y avait mise).
route('POST', '/prospects/:id/retablir', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const { statut, retirer_opposition: retirer } = body;
  if (!['stop', 'refuse', 'ecarte'].includes(p.statut)) throw fail(409, 'La fiche a déjà changé de statut : rien à annuler');
  if (!db.STATUTS.includes(statut) || ['stop', 'refuse', 'ecarte'].includes(statut)) throw fail(400, 'Statut à rétablir invalide');
  if (retirer && p.email) await db.removeOpposition(p.email.trim().toLowerCase().replace(/\s/g, ''));
  return db.updateProspect(p.id, { statut, raison_ecart: null }, `Annulé : retour à « ${statut} »`);
});

// Fiche en erreur remise en file : l'autopilote la reprendra (le validateur repasse au moment de l'envoi).
route('POST', '/prospects/:id/remettre-en-file', async ({ params }) => {
  const p = await mustGet(params.id);
  if (p.statut !== 'erreur') throw fail(409, "Seule une fiche en erreur peut être remise en file");
  if (p.bounce) throw fail(409, "L'adresse e-mail est revenue en erreur : corrige-la dans la fiche, puis remets en file.");
  const remise = { erreur: null, essais_envoi: 0 };
  if (p.rebond_corrige) Object.assign(remise, { statut: 'approuve', date_envoi: null, relances: [], rebond_corrige: false });
  else remise.statut = p.date_envoi ? ((p.relances || []).length ? 'relance' : 'envoye') : 'approuve';
  // Relance remise en route : une réponse a pu arriver pendant l'erreur. On laisse passer une relève du courrier
  // (toutes les 15 minutes) avant que l'autopilote ne puisse relancer.
  if (['envoye', 'relance'].includes(remise.statut)) remise.pas_avant = new Date(Date.now() + 20 * 60_000).toISOString();
  return db.updateProspect(p.id, remise, remise.date_envoi === null ? 'Adresse corrigée : remise en file pour un premier envoi' : 'Remise en file après une erreur');
});

route('DELETE', '/prospects/:id', async ({ params }) => { await db.deleteProspect(params.id); return { ok: true }; });
route('POST', '/prospects/:id/rewrite', ({ params }) => pipeline.refresh(params.id, { rewrite: true }));
route('POST', '/prospects/:id/reaudit', ({ params, body }) => pipeline.refresh(params.id, { reaudit: true, rewrite: !!body.rewrite }));

route('POST', '/prospects/:id/approve', async ({ params, body }) => {
  const p = await mustGet(params.id);
  // Écran resté ouvert : une fiche déjà envoyée (ou qui a répondu) ne repasse jamais en « approuvé ».
  if (p.date_envoi || !['a_valider', 'approuve'].includes(p.statut)) throw fail(409, 'Cette fiche a déjà été traitée (message envoyé ou fiche sortie de la file) : recharge la page');
  const { objet, message, sms, raisons = [] } = body;
  const patch = {};
  if (objet != null) patch.objet = objet;
  if (message != null) patch.message = message;
  if (sms != null) patch.sms = sms;
  const merged = { ...p, ...patch };
  // Signature à jour (nom renseigné ou changé dans Réglages après la rédaction).
  const { sender } = await db.settings();
  if (merged.canal !== 'sms' && merged.message && resigner(merged.message, sender) !== merged.message) {
    patch.message = resigner(merged.message, sender);
    merged.message = patch.message;
  }
  let validation = await pipeline.validate(merged);
  // « Approuver quand même » : seuls les points de style se lèvent (pas l'adresse, l'opposition, la désinscription…).
  if (!validation.ok && body.forcer && !validation.fermes.length) {
    patch.derogations = [...new Set([...(p.derogations || []), ...validation.derogeables])];
    validation = await pipeline.validate({ ...merged, derogations: patch.derogations });
  }
  if (!validation.ok) {
    await db.updateProspect(p.id, { ...patch, validation });
    throw Object.assign(fail(422, `Le message ne passe pas le validateur : ${validation.errors.join(' ; ')}`), { extra: { forcable: !validation.fermes.length } });
  }
  // Corrections gardées en exemple pour les prochains messages du même groupe de secteurs.
  if (p.message_ia && merged.message !== resigner(p.message_ia, sender)) {
    const groupe = SECTEURS.find((s) => s.id === p.secteur)?.groupe || null;
    await db.addCorrection({ groupe, avant: p.message_ia, apres: merged.message, raisons });
  }
  return db.updateProspect(p.id, { ...patch, validation, statut: 'approuve', date_approbation: new Date().toISOString(), auto_approuve: false }, validation.leves.length ? `Approuvé quand même : ${validation.leves.join(' ; ').slice(0, 140)}` : 'Approuvé');
});

route('POST', '/prospects/:id/ecarter', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const apres = await db.updateProspect(p.id, { statut: 'ecarte', raison_ecart: body.raison || 'Autre' }, `Écarté : ${body.raison || 'Autre'}`);
  return { ...apres, statut_avant: p.statut };
});

// Envoi immédiat, sans attendre l'autopilote (le validateur s'applique toujours).
route('POST', '/prospects/:id/send', async ({ params }) => {
  const p = await mustGet(params.id);
  if (!['approuve', 'a_valider'].includes(p.statut)) throw fail(400, 'Seul un message à valider ou approuvé peut être envoyé');
  const r = await autopilot.sendFirst(p, { force: true });
  return { ...(await db.getProspect(p.id)), envoi_test: !!r?.test };
});

route('POST', '/prospects/:id/relance', async ({ params }) => {
  const p = await mustGet(params.id);
  if (!p.email || !p.date_envoi) throw fail(400, 'Aucun e-mail envoyé à relancer');
  if (!['envoye', 'relance'].includes(p.statut) || p.a_repondu) throw fail(409, 'Cette conversation est terminée ou a reçu une réponse : pas de relance');
  const dernier = Math.max(new Date(p.date_envoi).getTime(), ...(p.relances || []).map((r) => new Date(r.date).getTime()));
  if (Date.now() - dernier < 24 * 3600_000) throw fail(409, 'Un message est déjà parti il y a moins de 24 heures');
  const r = await autopilot.sendRelance(p, { force: true });
  const apres = await db.getProspect(p.id);
  if (!r && apres.relance_suspendue) throw fail(409, "Relance non envoyée : le site trouvé n'est sans doute pas celui de cette entreprise. Sur la fiche, confirme « C'est bien son site » ou écarte-la.");
  if (!r) throw fail(409, `Relance non envoyée : ${apres.adresse_hors ? "l'adresse n'est pas celle de l'entreprise" : apres.statut !== p.statut ? apres.raison_ecart || 'la fiche a changé de statut' : 'la fiche vient de changer, réessaie dans un instant'}`);
  return fiche(apres);
});

route('POST', '/prospects/:id/suggest', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const texte = body.reponse || p.reponse_extrait;
  if (!texte) throw fail(400, 'Colle la réponse du prospect');
  if (body.reponse) {
    await db.updateProspect(p.id, { reponse_extrait: body.reponse, a_repondu: true, statut: ['envoye', 'relance', 'a_valider', 'approuve'].includes(p.statut) ? 'repondu' : p.statut }, 'Réponse enregistrée');
  }
  const frais = await db.getProspect(p.id);
  return suggestReply(frais, texte, { lien: await apercu.lienPourEmail(frais, await db.settings()) });
});

// Aperçu préparé pour ce prospect (page privée) : créé au premier clic, refait à la demande, même lien.
route('POST', '/prospects/:id/apercu', async ({ params, body }) => {
  const p = await apercu.preparerApercu(params.id, { refaire: !!body.refaire });
  return avecApercu(p);
});

// Répondre à un prospect depuis sa fiche (referme la question d'Inès s'il y en a une).
route('POST', '/prospects/:id/repondre', async ({ params, body }) => fiche(await envoyerReponse(params.id, body)));

// ---------- Mode appel ----------
route('GET', '/visites', ({ query }) => visites.vue({ depart: query.depart, rayon: query.rayon }));
route('POST', '/prospects/:id/visite', async ({ params, body }) => fiche(await visites.noter(params.id, body)));
route('POST', '/prospects/:id/visite/annuler', async ({ params }) => fiche(await visites.annuler(params.id)));
route('GET', '/resultats', async () => (await import('./resultats.js')).resultats());
route('POST', '/file/raccourcir', async () => { const r = await (await import('./raccourcir.js')).lancer(); await kick(); return r; });
route('GET', '/telephone', () => telephone.vue());
route('GET', '/telephone/:id', async ({ params }) => ({ ...fiche(await mustGet(params.id)), ...(await telephone.preparation(params.id)) }));
route('POST', '/prospects/:id/appel', async ({ params, body }) => fiche(await telephone.noterAppel(params.id, body)));
route('POST', '/prospects/:id/rdv', async ({ params, body }) => fiche(await telephone.poserRdv(params.id, body)));
route('POST', '/prospects/:id/rdv/decommander', async ({ params, body }) => fiche(await (body.ignorer ? rdv.oublierDecommande(params.id) : rdv.decommander(params.id))));
route('POST', '/prospects/:id/appel/annuler', async ({ params, body }) => fiche(await telephone.annulerAppel(params.id, body)));
// « Envoyez-moi ça par e-mail » : le message relu à l'écran part tout de suite.
route('POST', '/prospects/:id/appel/email', async ({ params, body }) => fiche(await telephone.envoyerSuivi(params.id, body)));

route('GET', '/prospects/:id/script', async ({ params }) => { const s = await db.settings(); const p = await mustGet(params.id); return { script: callScript(p, s.sender, { lien: apercu.baseApercu(s) ? apercu.lienApercu(p, s) : null }) }; });

route('GET', '/export.csv', async () => {
  const cols = ['nom', 'siren', 'secteur', 'ville', 'code_postal', 'effectif_label', 'dirigeant', 'site', 'email', 'telephone', 'canal', 'score', 'statut', 'besoin_principal', 'date_envoi', 'relances', 'a_repondu', 'notes'];
  // Un texte lu sur un site inconnu peut commencer par « = » : Excel l'exécuterait comme une formule. L'apostrophe en
  // fait un simple texte (les nombres restent des nombres).
  const texte = (v) => (/^\s*[=+\-@\t\r]/.test(v) && !/^-?\d+(?:[.,]\d+)?$/.test(v) ? `'${v}` : v);
  const esc = (v) => `"${texte(String(v ?? '')).replace(/"/g, '""')}"`;
  const rows = (await db.listProspects({ light: true, limit: 50000 })).map((p) => cols.map((c) => esc(
    c === 'dirigeant' ? (p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}` : '') : c === 'relances' ? (p.relances || []).length : p[c],
  )).join(';'));
  return { csv: `﻿${cols.join(';')}\n${rows.join('\n')}`, filename: `sk-prospection-${new Date().toISOString().slice(0, 10)}.csv` };
});

// ---------- Chasse ----------
route('GET', '/hunt', () => pipeline.huntState());
route('POST', '/hunt', async ({ body }) => {
  const { secteurs, zones, tranches, max, remember } = body;
  if (remember) await db.updateSettings({ hunt: { secteurs, zones, tranches, max }, huntConfigured: true });
  const st = await pipeline.startHunt({ secteurs, zones, tranches, max });
  await kick();
  return st;
});
route('POST', '/hunt/cancel', async () => { await pipeline.cancelHunt(); return pipeline.huntState(); });
route('POST', '/search-quota', () => refreshQuota());

// ---------- Autopilote ----------
route('GET', '/autopilot', async () => ({ ...(await autopilot.autopilotState()), journal: await db.journal(150) }));

// Bureau : fil d'activité des agents (after = dernier identifiant reçu, pour ne recevoir que les nouveautés).
route('GET', '/activity', async ({ query }) => {
  const [events, ap, hunt, resumeProjets] = await Promise.all([db.activities(+query.after || 0, query.after ? 50 : 60), autopilot.autopilotState(), pipeline.huntState(), projets.resume()]);
  return { events, autopilot: { running: ap.running, inWindow: ap.inWindow, sentToday: ap.sentToday, emailCap: ap.emailCap, premiersToday: ap.premiersToday, relancesToday: ap.relancesToday, relanceCap: ap.relanceCap, nextAt: ap.nextAt, dryRun: ap.dryRun }, hunt: { running: hunt.running, pending: hunt.pending, examined: hunt.examined, target: hunt.target }, projets: resumeProjets };
});
route('POST', '/autopilot/start', async () => { await autopilot.start(); await kick(); return autopilot.autopilotState(); });
route('POST', '/autopilot/stop', async () => { await autopilot.stop(); return autopilot.autopilotState(); });
route('POST', '/autopilot/inbox', async () => {
  // Même verrou que la relève automatique : une réponse n'est jamais traitée deux fois.
  if (!(await db.lock('inbox', 600))) throw fail(409, 'La relève du courrier est déjà en cours : réessaie dans une minute');
  try { return await autopilot.syncInbox(); } finally { await db.unlock('inbox'); }
});
// Vérifie chaque service depuis le serveur (les clés restent côté serveur, seules les erreurs remontent).
route('POST', '/check', async () => {
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('pas de réponse (délai dépassé)')), ms))]);
  const run = async (label, configured, fn) => {
    if (!configured) return { label, ok: false, skipped: true, detail: 'non configuré' };
    try {
      return { label, ok: true, detail: (await withTimeout(fn(), 25000)) || 'OK' };
    } catch (err) {
      return { label, ok: false, detail: err.message.slice(0, 300) };
    }
  };
  const ai = aiInfo();
  return Promise.all([
    // Avec Claude, on vérifie chacun des trois modèles (Haiku, Sonnet, Opus) utilisés selon les tâches.
    ...(ai.provider === 'claude' ? Object.keys(NIVEAUX) : [null]).map((niveau) => run(`IA (${ai.label} · ${niveau ? modeleDe(niveau) : ai.model})`, ai.configured, async () => {
      const r = await generateJSON({ tache: niveau ? `test-${niveau}` : undefined, system: 'Réponds en JSON.', prompt: 'Réponds {"ok": true}.', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } });
      return r?.ok ? 'répond correctement' : 'répond';
    })),
    run('Recherche web (Tavily)', searchConfigured(), checkTavily),
    run("Annuaire des entreprises", true, async () => {
      const res = await fetch('https://recherche-entreprises.api.gouv.fr/search?q=renault&per_page=1', { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`répond ${res.status}`);
      return 'joignable';
    }),
    // Une ligne par boîte branchée (deux pendant un changement d'adresse).
    ...(smtpConfigured() ? boitesEnvoi().map((b) => run(`Envoi des e-mails (${fromAddress(b)})`, true, async () => { await verifySmtp(b); return 'connexion acceptée'; }))
      : [run('Envoi des e-mails (SMTP)', false, async () => '')]),
    run('Lien des aperçus', !!apercu.baseApercu(await db.settings()), async () => apercu.testerLien(await db.settings())),
    ...servicesVerification().map((v) => run(`Vérification des adresses (${v.label}, gratuit)`, true, () => soldeVerification(v.id))),
    ...(imapConfigured() ? boitesLecture().map((b) => run(`Lecture des réponses (${fromAddress(b) || 'IMAP'})`, true, async () => { await verifyImap(b); return 'connexion acceptée'; }))
      : [run('Lecture des réponses (IMAP)', false, async () => '')]),
  ]);
});

route('POST', '/autopilot/test-email', async ({ body }) => {
  await verifySmtp();
  if (body.exemple) {
    const to = String(body.to || '').trim();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(to)) throw fail(400, "Adresse de test invalide : colle l'adresse donnée par mail-tester.com");
    return autopilot.envoyerExemple(to);
  }
  await sendEmail({ to: fromAddress(), subject: 'Test · SK Automation : Le QG', text: "Si tu lis ceci, la boîte d'envoi est bien configurée." });
  return { ok: true, to: fromAddress() };
});

// ---------- Réglages & opposition ----------
route('GET', '/settings', () => db.settings());
route('PATCH', '/settings', ({ body }) => db.updateSettings(body));
route('GET', '/opposition', () => db.opposition());
route('POST', '/opposition', async ({ body }) => {
  for (const v of String(body.value || '').split(/[\s,;]+/)) await db.addOpposition(v);
  return db.opposition();
});
route('DELETE', '/opposition/:value', async ({ params }) => { await db.removeOpposition(params.value); return db.opposition(); });

// ---------- Gestion : clients, devis, contrats, factures ----------
const reglagesGestion = (g) => ({ ...g, manques: gestion.manquesFacture(g), mention_tva: mentionTva(gestion.aujourdhui(), g.tva) });
route('GET', '/gestion/settings', async () => reglagesGestion(await gestion.gestionSettings()));
route('PATCH', '/gestion/settings', async ({ body }) => reglagesGestion(await gestion.updateGestion(body)));
route('GET', '/gestion/dashboard', async () => ({ ...(await gestion.tableauDeBord()), personnes: await compta.suivi() }));

route('GET', '/gestion/clients', () => gestion.listClients());
route('POST', '/gestion/clients', ({ body }) => gestion.saveClient(body));
route('PATCH', '/gestion/clients/:id', ({ params, body }) => gestion.saveClient(body, params.id));
route('POST', '/gestion/clients/from-prospect/:id', ({ params }) => gestion.clientFromProspect(params.id));

route('GET', '/gestion/documents', async ({ query }) => {
  const docs = await gestion.listDocuments({ type: query.type || undefined, client_id: query.client_id || undefined });
  const clients = Object.fromEntries((await gestion.listClients()).map((c) => [c.id, c]));
  return docs.filter((d) => !gestion.estSupprime(d)).map(({ signe_client, signe_prestataire, signe_prestataires, articles, emetteur, client_fige, ...d }) => ({ ...d, signe: !!signe_client, statut_affiche: gestion.statutAffiche(d), client: gestion.clientDuDocument({ client_fige }, clients[d.client_id] || null) }));
});
route('GET', '/gestion/documents/:id', async ({ params }) => {
  const d = await gestion.getDocument(params.id);
  const g = await gestion.gestionSettings();
  const client = await gestion.getClient(d.client_id).catch(() => null);
  const liees = (d.type === 'devis' ? await gestion.listDocuments({ devis_id: d.id }) : []).filter((x) => !gestion.estSupprime(x));
  return {
    ...d, statut_affiche: gestion.statutAffiche(d), client: gestion.clientDuDocument(d, client),
    ...(d.type === 'devis' ? { articles: d.articles?.length ? d.articles : gestion.articlesContrat(d, g), acompte_montant: gestion.totalAcomptes(d) } : {}),
    ...gestion.infosDocument(d, g),
    ...(d.type === 'facture' && d.statut === 'brouillon' ? { controle: await gestion.controleFacture(d, { g, client }) } : {}),
    liees: liees.map((x) => ({ id: x.id, type: x.type, numero: x.numero, statut: x.statut, montant: x.montant, kind: x.kind, periode: x.periode, echeance: x.echeance, prestataire: x.prestataire, statut_affiche: gestion.statutAffiche(x) })),
  };
});
route('DELETE', '/gestion/documents/:id', ({ params }) => gestion.deleteBrouillon(params.id));

route('POST', '/gestion/devis', ({ body }) => gestion.saveDevis(body));
route('PATCH', '/gestion/devis/:id', ({ params, body }) => gestion.saveDevis(body, params.id));
route('POST', '/gestion/devis/:id/send', ({ params, body }) => gestion.sendDevis(params.id, { baseUrl: body.baseUrl, email: body.email !== false }));
route('POST', '/gestion/devis/:id/duplicate', ({ params }) => gestion.duplicateDevis(params.id));
route('POST', '/gestion/devis/:id/refuse', ({ params }) => gestion.refuserDevis(params.id));
route('POST', '/gestion/devis/:id/solde', ({ params, body }) => gestion.factureSolde(params.id, { acheveeLe: body.acheveeLe }));
route('POST', '/gestion/devis/:id/abonnement', ({ params, body }) => gestion.setAbonnement(params.id, body));

route('POST', '/gestion/factures', ({ body }) => gestion.factureLibre(body));
route('PATCH', '/gestion/factures/:id', ({ params, body }) => gestion.completerFacture(params.id, body));
route('POST', '/gestion/factures/:id/emit', ({ params, body }) => gestion.emitFacture(params.id, { baseUrl: body.baseUrl, email: body.email !== false }));
route('POST', '/gestion/factures/:id/renvoyer', ({ params, body }) => gestion.renvoyerFacture(params.id, { baseUrl: body.baseUrl }));
route('POST', '/gestion/factures/:id/paid', ({ params, body }) => gestion.markPaid(params.id, { date: body.date, mode: body.mode }));
route('POST', '/gestion/factures/:id/impayee', ({ params }) => gestion.annulerPaiement(params.id));
route('POST', '/gestion/factures/:id/avoir', ({ params, body }) => gestion.creerAvoir(params.id, { motif: body.motif, baseUrl: body.baseUrl, email: body.email !== false }));
route('POST', '/gestion/factures/:id/refaire', ({ params }) => gestion.refaireFacture(params.id));
route('GET', '/gestion/factures/:id/relance', ({ params, query }) => gestion.proposerRelance(params.id, { baseUrl: query.baseUrl }));
route('POST', '/gestion/factures/:id/relancer', ({ params, body }) => gestion.relancePaiement(params.id, { baseUrl: body.baseUrl, objet: body.objet, texte: body.texte }));

// Livre des recettes, seuils et Urssaf, par personne.
route('GET', '/gestion/recettes', ({ query }) => compta.livreRecettes(query));
route('GET', '/gestion/recettes.csv', ({ query }) => compta.fichierRecettes(query));
route('POST', '/gestion/urssaf', ({ body }) => compta.declarer(body.cle, body.fait !== false));

// ---------- Pages publiques du client (lien privé, sans connexion) ----------
// Lue par le veilleur toutes les demi-heures : une réponse sert une minute (réseau de Netlify), une lecture de la base
// trente secondes au plus, même si quelqu'un l'appelle en boucle.
const santeRecente = { le: 0, valeur: null };
route('GET', '/public/sante', async () => {
  if (!santeRecente.valeur || Date.now() - santeRecente.le > 30_000) Object.assign(santeRecente, { le: Date.now(), valeur: autopilot.sante().catch(() => null) });
  const etat = await santeRecente.valeur;
  // Lecture ratée : rien n'est gardé, le prochain essai du veilleur relit vraiment.
  if (!etat) { santeRecente.valeur = null; return { ok: false }; }
  return { json: etat, entetes: { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'public, durable, max-age=60', 'Netlify-Vary': 'query=v' } };
});
// Aperçu d'un prospect : la page, la visite, « rappelez-moi », « ne plus me contacter ».
route('GET', '/public/apercu/:cle', ({ params }) => apercu.afficher(params.cle));
route('POST', '/public/apercu/:cle/vu', ({ params, body }) => apercu.noterVue(params.cle, { essai: !!body.essai }));
route('POST', '/public/apercu/:cle/rappel', ({ params, body }) => apercu.demanderRappel(params.cle, body));
route('POST', '/public/apercu/:cle/stop', ({ params }) => apercu.refuserApercu(params.cle));
route('GET', '/public/doc/:token', ({ params }) => gestion.publicDocument(params.token));
route('POST', '/public/doc/:token/sign', async ({ params, body, meta }) => {
  const out = await gestion.signDevis(params.token, { ...body, ip: meta.ip, userAgent: meta.userAgent });
  // Karim prépare tout de suite le cahier des charges du projet (dans le worker).
  const d = await db.store().docByToken(params.token);
  if (d) { await projets.depuisDevis(d.id).catch((err) => db.log(`Projet non créé pour ${d.numero} : ${err.message}`, 'error')); await kick(); }
  return out;
});
// Fin de session Claude Code (adresse de retour du cahier des charges).
route('POST', '/public/projets/:token/termine', ({ params, body }) => projets.terminer(params.token, body));
route('GET', '/public/projets/:token/site', ({ params, query }) => projets.lireSite(params.token, query.url));

// ---------- Marché (Malik) ----------
route('GET', '/marche', () => marche.etude());
route('POST', '/marche/etude', async () => { const r = await marche.demanderEtude(); await kick(); return r; });
route('POST', '/marche/positionnement', ({ body }) => marche.setPositionnement(body.positionnement));
// Applique les prix conseillés au catalogue des devis (seulement les lignes choisies).
route('POST', '/marche/appliquer', async ({ body }) => {
  const e = await marche.etude();
  const g = await gestion.gestionSettings();
  const ids = new Set(body.ids || (e.recommandations || []).map((r) => r.catalogue));
  const prix = Object.fromEntries((e.recommandations || []).filter((r) => ids.has(r.catalogue)).map((r) => [r.catalogue, Math.round(r.prix)]));
  const catalogue = g.catalogue.map((c) => (prix[c.id] != null ? { ...c, prix: prix[c.id] } : c));
  await gestion.updateGestion({ catalogue });
  return { catalogue, appliques: Object.keys(prix).length };
});

// ---------- Inès : questions, réglages, ronde à la demande ----------
// ---------- Projets (Karim) ----------
route('GET', '/projets', async () => {
  const [list, cfg, sans] = await Promise.all([projets.listProjets(), projets.config(), projets.devisSansProjet()]);
  return { projets: list, config: cfg, consigne: projets.CONSIGNE_TACHE, statuts: projets.STATUTS, devisSansProjet: sans.map((d) => ({ id: d.id, numero: d.numero, objet: d.objet })), ia: aiInfo().configured };
});
route('POST', '/projets', async ({ body }) => { const p = await projets.depuisDevis(body.devis_id); await kick(); return p; });
route('GET', '/projets/cibles', () => projets.cibles());
route('POST', '/projets/libre', async ({ body }) => { const p = await projets.creerLibre(body); await kick(); return p; });
route('PATCH', '/projets/:id', ({ params, body }) => projets.majTexte(params.id, body));
route('POST', '/projets/:id/brief', async ({ params }) => { const r = await projets.demanderBrief(params.id); await kick(); return r; });
route('POST', '/projets/:id/lancer', ({ params, body }) => projets.lancer(params.id, { baseUrl: body.baseUrl, corrections: body.corrections, sources: body.sources ?? null, par: 'vous' }));
route('POST', '/projets/:id/statut', ({ params, body }) => projets.setStatut(params.id, body.statut, body));
route('POST', '/projets/:id/livrer', ({ params }) => projets.livrer(params.id));
route('PUT', '/projets/config', ({ body }) => projets.setConfig(body));
route('DELETE', '/projets/config', () => projets.clearConfig());

// ---------- Samir : chiffres d'affaires et offre adaptée ----------
route('POST', '/prospects/:id/finances', async ({ params }) => { const p = await finances.runFinances(params.id); return { finances: p.finances, offre: await finances.offreAdaptee(p) }; });
route('GET', '/prospects/:id/offre', async ({ params }) => { const p = await db.getProspect(params.id); if (!p) throw Object.assign(new Error('Prospect introuvable'), { status: 404 }); return finances.offreAdaptee(p); });
route('POST', '/finances/lot', async () => { const r = await finances.demanderFinances(await finances.aEplucher()); await kick(); return r; });

// ---------- Hugo et Mei : appels (brief avant, retranscription après) ----------
route('GET', '/appels', () => appels.vue());
route('POST', '/prospects/:id/brief-appel', async ({ params }) => { const r = await appels.demanderBriefAppel(params.id); await kick(); return r; });
route('POST', '/appels', async ({ body }) => { const a = await appels.ajouterAppel(body); await kick(); return a; });
route('GET', '/appels/:id', ({ params }) => appels.getAppel(params.id));
route('POST', '/appels/:id/projet', async ({ params }) => ({ projet: await appels.versProjet(await appels.getAppel(params.id)) }));
route('POST', '/appels/:id/analyser', async ({ params }) => { const a = await appels.getAppel(params.id); if (!a.texte) throw Object.assign(new Error("Pas de transcription à relire : ajoute l'appel à nouveau avec le texte"), { status: 409 }); await db.addJobs([{ type: 'analyse-appel', payload: { id: params.id }, priority: 2 }]); await kick(); return { ok: true }; });
route('DELETE', '/appels/:id', ({ params }) => appels.supprimerAppel(params.id));

// ---------- Awa : analyse de compte ----------
route('GET', '/comptes', () => comptes.vue());
route('POST', '/comptes', async ({ body }) => { const a = await comptes.demanderAnalyse(body); await kick(); return a; });
route('POST', '/comptes/:id/devis', ({ params, body }) => comptes.creerDevis(params.id, body));
route('DELETE', '/comptes/:id', ({ params }) => comptes.supprimer(params.id));

// ---------- Zoé : communication ----------
route('GET', '/communication', () => communication.etat());
route('POST', '/communication/posts', async ({ body }) => { const r = await communication.demanderPosts(body); await kick(); return r; });
route('PATCH', '/communication/posts/:id', ({ params, body }) => communication.majPost(params.id, body));
route('DELETE', '/communication/posts/:id', ({ params }) => communication.supprimerPost(params.id));

route('GET', '/ines', () => ines.vue());
route('POST', '/ines/questions/:id', ({ params, body }) => ines.repondre(params.id, body));
route('PATCH', '/ines/reglages', ({ body }) => ines.setReglages(body));
route('POST', '/ines/ronde', async () => ines.travail({ limit: 3 }));
