import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as db from './db.js';
import * as autopilot from './autopilot.js';
import * as pipeline from './pipeline.js';
import { aiInfo } from './ai/providers.js';
import { suggestReply } from './ai/tasks.js';
import { searchConfigured, searchQuota, refreshQuota } from './websearch.js';
import { smsConfigured } from './sms.js';
import { verifySmtp, sendEmail, fromAddress } from './mailer.js';
import { SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES } from './sectors.js';
import { BESOINS, RAISONS_ECART, RAISONS_MODIF, relanceDue, callScript, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX } from './rules.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '5mb' }));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.message });
});
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- Infos ----------
app.get('/api/rules', (req, res) => res.json({ SECTEURS, GROUPES, TRANCHES, TRANCHES_ORDRE, TRANCHES_DEFAUT, OFFRES, BESOINS, RAISONS_ECART, RAISONS_MODIF, STATUTS: db.STATUTS, OPT_OUT, LINKEDIN_STATUTS, LINKEDIN_NOTE_MAX }));

app.get('/api/status', (req, res) => {
  const list = db.prospects();
  const count = (f) => list.filter(f).length;
  res.json({
    ai: aiInfo(),
    search: { configured: searchConfigured(), quota: searchQuota() },
    sms: { configured: smsConfigured() },
    autopilot: autopilot.autopilotState(),
    hunt: pipeline.huntState(),
    stats: {
      total: list.length,
      aValider: count((p) => p.statut === 'a_valider'),
      aAppeler: count((p) => p.statut === 'a_appeler'),
      approuves: count((p) => p.statut === 'approuve'),
      envoyes: count((p) => p.date_envoi),
      repondus: count((p) => p.a_repondu),
      rdv: count((p) => ['rdv', 'devis', 'signe'].includes(p.statut)),
      signes: count((p) => p.statut === 'signe'),
      relancesDues: count((p) => relanceDue(p) > 0),
      erreurs: count((p) => p.statut === 'erreur'),
      linkedinAInviter: count(linkedinQueue),
      linkedinConnectes: count((p) => p.linkedin_statut === 'connecte'),
      linkedinInvitesAujourdhui: count((p) => (p.linkedin_invite_at || '').startsWith(new Date().toISOString().slice(0, 10))),
    },
  });
});

// File LinkedIn : profil trouvé, pas encore invité, entreprise ni écartée ni sortie du circuit.
const linkedinQueue = (p) => p.linkedin_statut === 'a_inviter' && !['stop', 'refuse', 'signe', 'erreur'].includes(p.statut);

app.get('/api/linkedin', (req, res) => {
  const list = db.prospects();
  const pick = ({ audit, historique, message_ia, ...p }) => p;
  res.json({
    aInviter: list.filter(linkedinQueue).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 100).map(pick),
    connectes: list.filter((p) => p.linkedin_statut === 'connecte').map(pick),
    invites: list.filter((p) => p.linkedin_statut === 'invite').map(pick),
    sansProfil: list.filter((p) => !p.linkedin_url && p.dirigeant && !['stop', 'refuse', 'ecarte'].includes(p.statut) && p.linkedin_statut !== 'introuvable').slice(0, 50).map(pick),
    objectif: db.settings().linkedinDaily,
  });
});

app.post('/api/prospects/:id/linkedin', wrap(async (req, res) => {
  const { statut, url } = req.body;
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const patch = {};
  if (url !== undefined) Object.assign(patch, { linkedin_url: url || null, linkedin_statut: url ? 'a_inviter' : p.linkedin_statut });
  if (statut) patch.linkedin_statut = statut;
  if (statut === 'invite') patch.linkedin_invite_at = new Date().toISOString();
  if (statut === 'repondu' && ['envoye', 'relance', 'a_valider', 'approuve', 'a_appeler'].includes(p.statut)) Object.assign(patch, { statut: 'repondu', a_repondu: true });
  res.json(db.updateProspect(p.id, patch, statut ? `LinkedIn : ${LINKEDIN_STATUTS[statut] || statut}` : 'Profil LinkedIn ajouté'));
}));

// ---------- Prospects ----------
app.get('/api/prospects', (req, res) => {
  const { q = '', statut = '', secteur = '', canal = '' } = req.query;
  const needle = q.toLowerCase();
  let list = db.prospects();
  if (secteur) list = list.filter((p) => p.secteur === secteur);
  if (canal) list = list.filter((p) => p.canal === canal);
  if (statut === 'relance_due') list = list.filter((p) => relanceDue(p) > 0);
  else if (statut === 'en_cours') list = list.filter((p) => ['envoye', 'relance'].includes(p.statut));
  else if (statut === 'chauds') list = list.filter((p) => ['repondu', 'rdv', 'devis'].includes(p.statut));
  else if (statut) list = list.filter((p) => p.statut === statut);
  if (needle) list = list.filter((p) => [p.nom, p.ville, p.email, p.site, p.siren, p.dirigeant?.nom].some((v) => (v || '').toLowerCase().includes(needle)));
  // Liste légère : l'audit complet (extrait du site) n'est envoyé que sur la fiche.
  res.json(list.slice(0, 600).map(({ audit, historique, ...p }) => ({ ...p, relance_due: relanceDue(p), audit: audit ? { ...audit, excerpt: undefined } : null })));
});

app.get('/api/prospects/:id', (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) return res.status(404).json({ error: 'Fiche introuvable' });
  res.json({ ...p, relance_due: relanceDue(p) });
});

app.post('/api/prospects', wrap(async (req, res) => res.json(await pipeline.addManual(req.body))));

// Modification libre (statut, notes, e-mail, message…). L'approbation passe par /approve.
app.patch('/api/prospects/:id', wrap(async (req, res) => {
  const { statut, ...patch } = req.body;
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  if (statut === 'approuve') throw fail(400, 'Pour approuver, utilise le bouton « Approuver » (le validateur vérifie le message).');
  if (statut) patch.statut = statut;
  if (['repondu', 'rdv', 'devis', 'signe'].includes(statut)) patch.a_repondu = true;
  if (statut === 'stop' && p.email) db.addOpposition(p.email);
  const touched = ['email', 'site', 'objet', 'message', 'sms', 'canal', 'telephone', 'linkedin_url'].some((k) => k in patch);
  db.updateProspect(p.id, patch, statut ? `Statut → ${statut}` : touched ? 'Fiche modifiée' : null);
  if ('email' in patch) db.updateProspect(p.id, { email_source: patch.email ? 'manuel' : null });
  res.json(touched ? await pipeline.refresh(p.id, { reaudit: 'site' in patch }) : db.getProspect(p.id));
}));

app.delete('/api/prospects/:id', (req, res) => {
  db.deleteProspect(req.params.id);
  res.json({ ok: true });
});

app.post('/api/prospects/:id/rewrite', wrap(async (req, res) => res.json(await pipeline.refresh(req.params.id, { rewrite: true }))));
app.post('/api/prospects/:id/reaudit', wrap(async (req, res) => res.json(await pipeline.refresh(req.params.id, { reaudit: true, rewrite: !!req.body.rewrite }))));

app.post('/api/prospects/:id/approve', wrap(async (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const { objet, message, sms, raisons = [] } = req.body;
  const patch = {};
  if (objet != null) patch.objet = objet;
  if (message != null) patch.message = message;
  if (sms != null) patch.sms = sms;
  const merged = { ...p, ...patch };
  const validation = pipeline.validate(merged);
  if (!validation.ok) {
    db.updateProspect(p.id, { ...patch, validation });
    throw fail(422, `Le message ne passe pas le validateur : ${validation.errors.join(' ; ')}`);
  }
  // Corrections gardées en exemple pour les prochains messages du même groupe de secteurs.
  if (p.message_ia && merged.message !== p.message_ia) {
    const groupe = SECTEURS.find((s) => s.id === p.secteur)?.groupe || null;
    db.addCorrection({ groupe, avant: p.message_ia, apres: merged.message, raisons });
  }
  res.json(db.updateProspect(p.id, { ...patch, validation, statut: 'approuve', date_approbation: new Date().toISOString(), auto_approuve: false }, 'Approuvé'));
}));

app.post('/api/prospects/:id/ecarter', wrap(async (req, res) => {
  res.json(db.updateProspect(req.params.id, { statut: 'ecarte', raison_ecart: req.body.raison || 'Autre' }, `Écarté : ${req.body.raison || 'Autre'}`));
}));

// Envoi immédiat, sans attendre l'autopilote (le validateur s'applique toujours).
app.post('/api/prospects/:id/send', wrap(async (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  if (!['approuve', 'a_valider'].includes(p.statut)) throw fail(400, 'Seul un message à valider ou approuvé peut être envoyé');
  await autopilot.sendFirst(p, { force: true });
  res.json(db.getProspect(p.id));
}));

app.post('/api/prospects/:id/relance', wrap(async (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p?.email || !p.date_envoi) throw fail(400, 'Aucun e-mail envoyé à relancer');
  await autopilot.sendRelance(p);
  res.json(db.getProspect(p.id));
}));

app.post('/api/prospects/:id/suggest', wrap(async (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const texte = req.body.reponse || p.reponse_extrait;
  if (!texte) throw fail(400, 'Colle la réponse du prospect');
  if (req.body.reponse) db.updateProspect(p.id, { reponse_extrait: req.body.reponse, a_repondu: true, statut: ['envoye', 'relance', 'a_valider', 'approuve'].includes(p.statut) ? 'repondu' : p.statut }, 'Réponse enregistrée');
  res.json(await suggestReply(db.getProspect(p.id), texte));
}));

app.post('/api/prospects/:id/appel', wrap(async (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const { resultat, notes = '', email = '' } = req.body;
  const statut = { rdv: 'rdv', rappeler: 'a_appeler', pas_interesse: 'refuse', email: 'a_valider', injoignable: 'a_appeler' }[resultat] || p.statut;
  const appels = [...(p.appels || []), { date: new Date().toISOString(), resultat, notes }];
  db.updateProspect(p.id, { statut, appels, ...(resultat === 'rdv' ? { a_repondu: true } : {}) }, `Appel : ${resultat}`);
  // « Envoyez-moi un mail » : on récupère l'adresse et on prépare l'e-mail.
  if (resultat === 'email' && email) {
    db.updateProspect(p.id, { email, email_source: 'appel', emails: [email, ...(p.emails || [])] });
    return res.json(await pipeline.refresh(p.id, { rewrite: true }));
  }
  res.json(db.getProspect(p.id));
}));

app.get('/api/prospects/:id/script', (req, res) => {
  const p = db.getProspect(req.params.id);
  if (!p) return res.status(404).json({ error: 'Fiche introuvable' });
  res.json({ script: callScript(p, db.settings().sender) });
});

app.get('/api/export.csv', (req, res) => {
  const cols = ['nom', 'siren', 'secteur', 'ville', 'code_postal', 'effectif_label', 'dirigeant', 'site', 'email', 'telephone', 'canal', 'score', 'statut', 'besoin_principal', 'date_envoi', 'relances', 'a_repondu', 'notes'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = db.prospects().map((p) => cols.map((c) => esc(
    c === 'dirigeant' ? (p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}` : '') : c === 'relances' ? (p.relances || []).length : p[c],
  )).join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="sk-prospection-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${cols.join(';')}\n${rows.join('\n')}`);
});

// ---------- Chasse ----------
app.get('/api/hunt', (req, res) => res.json(pipeline.huntState()));
app.post('/api/hunt', wrap(async (req, res) => {
  const { secteurs, zones, tranches, max, remember } = req.body;
  if (remember) db.updateSettings({ hunt: { secteurs, zones, tranches, max }, huntConfigured: true });
  res.json(await pipeline.runHunt({ secteurs, zones, tranches, max }));
}));
app.post('/api/search-quota', wrap(async (req, res) => res.json(await refreshQuota())));

// ---------- Autopilote ----------
app.get('/api/autopilot', (req, res) => res.json({ ...autopilot.autopilotState(), journal: db.journal().slice(0, 150) }));
app.post('/api/autopilot/start', wrap(async (req, res) => { autopilot.start(); res.json(autopilot.autopilotState()); }));
app.post('/api/autopilot/stop', wrap(async (req, res) => { autopilot.stop(); res.json(autopilot.autopilotState()); }));
app.post('/api/autopilot/inbox', wrap(async (req, res) => res.json(await autopilot.syncInbox())));
app.post('/api/autopilot/test-email', wrap(async (req, res) => {
  await verifySmtp();
  await sendEmail({ to: fromAddress(), subject: 'Test SK Prospection', text: "Si tu lis ceci, la boîte d'envoi est bien configurée." });
  res.json({ ok: true, to: fromAddress() });
}));

// ---------- Réglages & opposition ----------
app.get('/api/settings', (req, res) => res.json(db.settings()));
app.patch('/api/settings', (req, res) => res.json(db.updateSettings(req.body)));
app.get('/api/opposition', (req, res) => res.json(db.opposition()));
app.post('/api/opposition', (req, res) => {
  for (const v of String(req.body.value || '').split(/[\s,;]+/)) db.addOpposition(v);
  res.json(db.opposition());
});
app.delete('/api/opposition/:value', (req, res) => {
  db.removeOpposition(req.params.value);
  res.json(db.opposition());
});

// ---------- Interface ----------
const dist = path.resolve(here, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const port = +(process.env.PORT || 3002);
app.listen(port, () => {
  console.log(`SK Prospection : http://localhost:${port}`);
  autopilot.initAutopilot();
});
