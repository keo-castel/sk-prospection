// Toutes les routes /api, indépendantes du serveur : utilisées par la fonction Netlify (netlify/functions/api.mjs)
// et par le serveur local (server/index.js).
import * as db from './db.js';
import * as autopilot from './autopilot.js';
import * as pipeline from './pipeline.js';
import { aiInfo, generateJSON } from './ai/providers.js';
import { suggestReply } from './ai/tasks.js';
import { searchConfigured, searchQuota, refreshQuota, checkTavily } from './websearch.js';
import { smsConfigured } from './sms.js';
import { verifySmtp, verifyImap, sendEmail, fromAddress, smtpConfigured, imapConfigured } from './mailer.js';
import { SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES } from './sectors.js';
import { BESOINS, RAISONS_ECART, RAISONS_MODIF, relanceDue, callScript, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX } from './rules.js';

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

export async function handle({ method, path, query = {}, body = {} }) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    try {
      const out = await r.handler({ params, query, body: body || {} });
      if (out?.csv != null) return { status: 200, text: out.csv, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` } };
      return { status: 200, json: out ?? { ok: true } };
    } catch (err) {
      if (!err.status) console.error(err);
      return { status: err.status || 500, json: { error: err.message } };
    }
  }
  return { status: 404, json: { error: 'Route inconnue' } };
}

const light = ({ audit, historique, message_ia, ...p }) => ({ ...p, relance_due: relanceDue(p) });
const mustGet = async (id) => {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  return p;
};

// ---------- Infos ----------
route('GET', '/rules', () => ({ SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES, BESOINS, RAISONS_ECART, RAISONS_MODIF, STATUTS: db.STATUTS, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX }));

route('GET', '/status', async () => {
  const [stats, ap, hunt] = await Promise.all([db.stats(), autopilot.autopilotState(), pipeline.huntState()]);
  return { ai: aiInfo(), search: { configured: searchConfigured(), quota: searchQuota() }, sms: { configured: smsConfigured() }, autopilot: ap, hunt: { ...hunt, log: hunt.log.slice(-5) }, stats };
});

// ---------- LinkedIn ----------
route('GET', '/linkedin', async () => {
  const [aInviter, connectes, invites, sansProfil, s] = await Promise.all([
    db.listProspects({ linkedin_statut: 'a_inviter', statut: db.STATUTS.filter((x) => !['stop', 'refuse', 'signe', 'erreur'].includes(x)), order: 'score', light: true, limit: 100 }),
    db.listProspects({ linkedin_statut: 'connecte', light: true, limit: 200 }),
    db.listProspects({ linkedin_statut: 'invite', light: true, limit: 300 }),
    db.listProspects({ has_linkedin: false, statut: db.STATUTS.filter((x) => !['stop', 'refuse', 'ecarte'].includes(x)), light: true, limit: 150 }),
    db.settings(),
  ]);
  return {
    aInviter: aInviter.map(light),
    connectes: connectes.map(light),
    invites: invites.map(light),
    sansProfil: sansProfil.filter((p) => p.dirigeant && p.linkedin_statut !== 'introuvable').slice(0, 50).map(light),
    objectif: s.linkedinDaily,
  };
});

route('POST', '/prospects/:id/linkedin', async ({ params, body }) => {
  const { statut, url } = body;
  const p = await mustGet(params.id);
  const patch = {};
  if (url !== undefined) Object.assign(patch, { linkedin_url: url || null, linkedin_statut: url ? 'a_inviter' : p.linkedin_statut });
  if (statut) patch.linkedin_statut = statut;
  if (statut === 'invite') patch.linkedin_invite_at = new Date().toISOString();
  if (statut === 'repondu' && ['envoye', 'relance', 'a_valider', 'approuve', 'a_appeler'].includes(p.statut)) Object.assign(patch, { statut: 'repondu', a_repondu: true });
  return db.updateProspect(p.id, patch, statut ? `LinkedIn : ${LINKEDIN_STATUTS[statut] || statut}` : 'Profil LinkedIn ajouté');
});

// ---------- Prospects ----------
route('GET', '/prospects', async ({ query }) => {
  const { q = '', statut = '', secteur = '', canal = '' } = query;
  const f = { light: true, limit: 600, q: q || undefined, secteur: secteur || undefined, canal: canal || undefined };
  if (statut === 'relance_due') return (await db.listProspects({ ...f, statut: ['envoye', 'relance'], a_repondu: false })).filter((p) => relanceDue(p) > 0).map(light);
  if (statut === 'en_cours') f.statut = ['envoye', 'relance'];
  else if (statut === 'chauds') f.statut = ['repondu', 'rdv', 'devis'];
  else if (statut) f.statut = statut;
  return (await db.listProspects(f)).map(light);
});

route('GET', '/prospects/:id', async ({ params }) => {
  const p = await mustGet(params.id);
  return { ...p, relance_due: relanceDue(p) };
});

route('POST', '/prospects', ({ body }) => pipeline.addManual(body));

// Modification libre (statut, notes, e-mail, message…). L'approbation passe par /approve.
route('PATCH', '/prospects/:id', async ({ params, body }) => {
  const { statut, ...patch } = body;
  const p = await mustGet(params.id);
  if (statut === 'approuve') throw fail(400, 'Pour approuver, utilise le bouton « Approuver » (le validateur vérifie le message).');
  if (statut) patch.statut = statut;
  if (['repondu', 'rdv', 'devis', 'signe'].includes(statut)) patch.a_repondu = true;
  if (statut === 'stop' && p.email) await db.addOpposition(p.email);
  if ('email' in patch) patch.email_source = patch.email ? 'manuel' : null;
  const touched = ['email', 'site', 'objet', 'message', 'sms', 'canal', 'telephone', 'linkedin_url'].some((k) => k in patch);
  await db.updateProspect(p.id, patch, statut ? `Statut → ${statut}` : touched ? 'Fiche modifiée' : null);
  return touched ? pipeline.refresh(p.id, { reaudit: 'site' in patch }) : db.getProspect(p.id);
});

route('DELETE', '/prospects/:id', async ({ params }) => { await db.deleteProspect(params.id); return { ok: true }; });
route('POST', '/prospects/:id/rewrite', ({ params }) => pipeline.refresh(params.id, { rewrite: true }));
route('POST', '/prospects/:id/reaudit', ({ params, body }) => pipeline.refresh(params.id, { reaudit: true, rewrite: !!body.rewrite }));

route('POST', '/prospects/:id/approve', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const { objet, message, sms, raisons = [] } = body;
  const patch = {};
  if (objet != null) patch.objet = objet;
  if (message != null) patch.message = message;
  if (sms != null) patch.sms = sms;
  const merged = { ...p, ...patch };
  const validation = await pipeline.validate(merged);
  if (!validation.ok) {
    await db.updateProspect(p.id, { ...patch, validation });
    throw fail(422, `Le message ne passe pas le validateur : ${validation.errors.join(' ; ')}`);
  }
  // Corrections gardées en exemple pour les prochains messages du même groupe de secteurs.
  if (p.message_ia && merged.message !== p.message_ia) {
    const groupe = SECTEURS.find((s) => s.id === p.secteur)?.groupe || null;
    await db.addCorrection({ groupe, avant: p.message_ia, apres: merged.message, raisons });
  }
  return db.updateProspect(p.id, { ...patch, validation, statut: 'approuve', date_approbation: new Date().toISOString(), auto_approuve: false }, 'Approuvé');
});

route('POST', '/prospects/:id/ecarter', ({ params, body }) => db.updateProspect(params.id, { statut: 'ecarte', raison_ecart: body.raison || 'Autre' }, `Écarté : ${body.raison || 'Autre'}`));

// Envoi immédiat, sans attendre l'autopilote (le validateur s'applique toujours).
route('POST', '/prospects/:id/send', async ({ params }) => {
  const p = await mustGet(params.id);
  if (!['approuve', 'a_valider'].includes(p.statut)) throw fail(400, 'Seul un message à valider ou approuvé peut être envoyé');
  await autopilot.sendFirst(p, { force: true });
  return db.getProspect(p.id);
});

route('POST', '/prospects/:id/relance', async ({ params }) => {
  const p = await mustGet(params.id);
  if (!p.email || !p.date_envoi) throw fail(400, 'Aucun e-mail envoyé à relancer');
  await autopilot.sendRelance(p);
  return db.getProspect(p.id);
});

route('POST', '/prospects/:id/suggest', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const texte = body.reponse || p.reponse_extrait;
  if (!texte) throw fail(400, 'Colle la réponse du prospect');
  if (body.reponse) {
    await db.updateProspect(p.id, { reponse_extrait: body.reponse, a_repondu: true, statut: ['envoye', 'relance', 'a_valider', 'approuve'].includes(p.statut) ? 'repondu' : p.statut }, 'Réponse enregistrée');
  }
  return suggestReply(await db.getProspect(p.id), texte);
});

route('POST', '/prospects/:id/appel', async ({ params, body }) => {
  const p = await mustGet(params.id);
  const { resultat, notes = '', email = '' } = body;
  const statut = { rdv: 'rdv', rappeler: 'a_appeler', pas_interesse: 'refuse', email: 'a_valider', injoignable: 'a_appeler' }[resultat] || p.statut;
  const appels = [...(p.appels || []), { date: new Date().toISOString(), resultat, notes }];
  await db.updateProspect(p.id, { statut, appels, ...(resultat === 'rdv' ? { a_repondu: true } : {}) }, `Appel : ${resultat}`);
  // « Envoyez-moi un mail » : on récupère l'adresse et on prépare l'e-mail.
  if (resultat === 'email' && email) {
    await db.updateProspect(p.id, { email, email_source: 'appel', emails: [email, ...(p.emails || [])], canal: 'email' });
    return pipeline.refresh(p.id, { rewrite: true });
  }
  return db.getProspect(p.id);
});

route('GET', '/prospects/:id/script', async ({ params }) => ({ script: callScript(await mustGet(params.id), (await db.settings()).sender) }));

route('GET', '/export.csv', async () => {
  const cols = ['nom', 'siren', 'secteur', 'ville', 'code_postal', 'effectif_label', 'dirigeant', 'site', 'email', 'telephone', 'canal', 'score', 'statut', 'besoin_principal', 'date_envoi', 'relances', 'a_repondu', 'notes'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = (await db.listProspects({ light: true, limit: 1000 })).map((p) => cols.map((c) => esc(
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
  const [events, ap, hunt] = await Promise.all([db.activities(+query.after || 0, query.after ? 50 : 60), autopilot.autopilotState(), pipeline.huntState()]);
  return { events, autopilot: { running: ap.running, inWindow: ap.inWindow, sentToday: ap.sentToday, emailCap: ap.emailCap, nextAt: ap.nextAt, dryRun: ap.dryRun }, hunt: { running: hunt.running, pending: hunt.pending, examined: hunt.examined, target: hunt.target } };
});
route('POST', '/autopilot/start', async () => { await autopilot.start(); await kick(); return autopilot.autopilotState(); });
route('POST', '/autopilot/stop', async () => { await autopilot.stop(); return autopilot.autopilotState(); });
route('POST', '/autopilot/inbox', () => autopilot.syncInbox());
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
    run(`IA (${ai.label} · ${ai.model})`, ai.configured, async () => {
      const r = await generateJSON({ system: 'Réponds en JSON.', prompt: 'Réponds {"ok": true}.', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } });
      return r?.ok ? 'répond correctement' : 'répond';
    }),
    run('Recherche web (Tavily)', searchConfigured(), checkTavily),
    run("Annuaire des entreprises", true, async () => {
      const res = await fetch('https://recherche-entreprises.api.gouv.fr/search?q=renault&per_page=1', { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`répond ${res.status}`);
      return 'joignable';
    }),
    run(`Envoi des e-mails (${fromAddress() || 'SMTP'})`, smtpConfigured(), async () => { await verifySmtp(); return 'connexion acceptée'; }),
    run('Lecture des réponses (IMAP)', imapConfigured(), async () => { await verifyImap(); return 'connexion acceptée'; }),
  ]);
});

route('POST', '/autopilot/test-email', async () => {
  await verifySmtp();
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
