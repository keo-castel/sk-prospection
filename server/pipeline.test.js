// Bout en bout, sans réseau : annuaire et sites simulés, boîte d'envoi factice, stockage en mémoire.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { localParts, lundiDe } from './calendrier.js';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'keo@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-secret-de-test-9f3a';
for (const k of ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'TAVILY_API_KEY', 'IMAP_HOST', 'BREVO_API_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];
process.env.AI_PROVIDER = 'gemini';

const company = (siren, nom) => ({
  siren, nom_complet: nom, nom_raison_sociale: nom, tranche_effectif_salarie: '02',
  siege: { siret: `${siren}00011`, activite_principale: '43.21A', code_postal: '76000', libelle_commune: 'ROUEN', adresse: '1 RUE X 76000 ROUEN' },
  dirigeants: [{ type_dirigeant: 'personne physique', nom: nom.split(' ')[0], prenoms: 'PAUL' }],
});

const SITE = `<html><head><title>Martin Électricité Rouen</title></head><body><h1>Martin Électricité</h1>
<p>Électricien à Rouen depuis 2004, mise aux normes et bornes de recharge.</p><a href="/contact">Contact</a>
<p>contact@martin-elec.fr - 02 35 11 22 33</p><footer>© 2017 Martin Électricité · SIREN 222 222 222</footer></body></html>`;

const real = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
  if (u.includes('recherche-entreprises')) {
    const q = new URL(u).searchParams;
    if (q.get('q') === '222222222') return json({ results: [company('222222222', 'MARTIN ELECTRICITE')], total_results: 1, total_pages: 1 });
    return json({ results: [company('111111111', 'DURAND ELEC'), company('333333333', 'LEROY ELEC')], total_results: 2, total_pages: 1 });
  }
  if (u.startsWith('https://martin-elec.fr')) return new Response(SITE, { headers: { 'content-type': 'text/html' } });
  throw new Error(`réseau coupé dans les tests : ${u}`);
};

// Tâches du matin notées comme faites. Sinon, un jour ouvré après 8 h, tick() met l'entretien des fiches en file (les
// envois l'attendent, c'est voulu) et envoie le bilan de la semaine : le résultat dépendrait du jour où le test tourne.
const matinFait = () => { const { ymd } = localParts(new Date()); return { entretienFait: ymd, lastBilanSemaine: lundiDe(ymd) }; };
let db; let api; let autopilot; let mailer; let pipeline;
const call = async (method, path, body) => {
  const r = await api.handle({ method, path, body, query: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json ?? r.text;
};

before(async () => {
  db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  db.useStore(createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  pipeline = await import('./pipeline.js');
  await db.updateSettings({ sender: { nom: 'Kéo Castel' } });
  await db.setState('autopilot', matinFait());
});

test('ajout par le site : SIREN lu dans les mentions, audit, e-mail, message, approbation auto', async () => {
  const p = await call('POST', '/prospects', { site: 'martin-elec.fr' });
  assert.equal(p.siren, '222222222');
  assert.equal(p.secteur, 'electricite');
  assert.equal(p.email, 'contact@martin-elec.fr');
  assert.equal(p.canal, 'email');
  assert.ok(p.besoins.includes('site_non_mobile'));
  assert.equal(p.validation.ok, true, p.validation.errors.join(' ; '));
  assert.equal(p.statut, 'approuve');
  assert.match(p.message, /^Bonjour Paul Martin,/);
  assert.ok(p.linkedin_note.length <= 300);
});

test('doublon refusé', async () => {
  await assert.rejects(call('POST', '/prospects', { site: 'martin-elec.fr' }), /Déjà dans la base/);
});

test('chasse en file : l\'API remplit la file, le worker la vide, sans doublon', async () => {
  let kicked = 0;
  api.setKicker(() => { kicked++; });
  const st = await call('POST', '/hunt', { secteurs: ['electricite'], zones: ['76'], max: 5, remember: true });
  assert.equal(st.running, true);
  assert.equal(st.pending, 2);
  assert.equal(kicked, 1);
  await assert.rejects(call('POST', '/hunt', { secteurs: ['electricite'], zones: ['76'] }), /déjà en cours/);
  const done = await pipeline.processJobs({ deadline: Date.now() + 5 * 60_000 });
  assert.equal(done, 2);
  const after = await call('GET', '/hunt');
  assert.equal(after.running, false);
  assert.equal(after.added, 2);
  assert.ok(after.finishedAt);
  const durand = (await db.listProspects({ siren: '111111111' }))[0];
  assert.equal(durand.site, null);
  assert.equal(durand.statut, 'ecarte');
  assert.match(durand.raison_ecart, /Aucun e-mail ni téléphone/);
  assert.equal((await db.settings()).huntConfigured, true);
});

test('statistiques de l\'accueil', async () => {
  const st = await call('GET', '/status');
  assert.equal(st.stats.total, 3);
  assert.equal(st.stats.approuves, 1);
  assert.equal(st.autopilot.storage, 'local');
});

test('autopilote : un tour en heures de bureau envoie le message approuvé, puis attend le délai', async () => {
  // Sans les e-mails du QG lui-même (alertes, résumé du soir) : le test ne dépend pas de l'heure où il tourne.
  await db.updateSettings({ joursOuvres: false, activeFrom: 0, activeTo: 24, alertes: { parEmail: false, resume: false } });
  await call('POST', '/autopilot/start');
  await autopilot.tick();
  const p = (await db.listProspects({ siren: '222222222' }))[0];
  assert.equal(p.statut, 'envoye');
  assert.equal(mailer.sentForTests.length, 1);
  assert.equal(mailer.sentForTests[0].to[0].address, 'contact@martin-elec.fr');
  assert.match(mailer.sentForTests[0].headers['List-Unsubscribe'], /mailto:keo@sk-automation.fr/);
  assert.equal(await db.sentToday('email'), 1);
  const st = await db.getState('autopilot');
  assert.ok(st.nextAt > Date.now() + 2 * 60_000, 'délai aléatoire avant le prochain envoi');
  await autopilot.tick();
  assert.equal(mailer.sentForTests.length, 1, 'rien de plus pendant le délai');
});

test('hors heures de bureau : rien ne part', async () => {
  await db.updateSettings({ activeFrom: 0, activeTo: 0 });
  await db.setState('autopilot', { nextAt: 0 });
  const p = await db.addProspect({ nom: 'Autre', siren: '444', email: 'contact@autre.fr', canal: 'email', statut: 'approuve', score: 90 });
  await autopilot.tick();
  assert.equal((await db.getProspect(p.id)).statut, 'approuve');
  await db.deleteProspect(p.id);
  await db.updateSettings({ activeFrom: 0, activeTo: 24 });
});

test('mode test : l\'e-mail arrive dans notre boîte, le prospect ne reçoit rien', async () => {
  await db.updateSettings({ dryRun: true });
  const sent = (await db.listProspects({ siren: '222222222' }))[0];
  const { id, ...rest } = sent;
  // Adresse saisie à la main : une autre entreprise, sans confirmation de domaine à demander.
  const fake = await db.addProspect({ ...rest, siren: '999', email: 'contact@autre.fr', email_source: 'manuel', statut: 'approuve', date_envoi: null });
  await autopilot.sendFirst(fake);
  const last = mailer.sentForTests.at(-1);
  assert.equal(last.to[0].address, 'keo@sk-automation.fr');
  assert.match(last.subject, /^\[TEST → contact@autre\.fr\]/);
  assert.equal((await db.getProspect(fake.id)).statut, 'approuve');
  await db.deleteProspect(fake.id);
  await db.updateSettings({ dryRun: false });
});

test('relance J+4 : même fil (Re:), puis rappel téléphonique après 2 relances sans réponse', async () => {
  const p = (await db.listProspects({ siren: '222222222' }))[0];
  await db.updateProspect(p.id, { date_envoi: new Date(Date.now() - 5 * 86400000).toISOString() });
  await db.setState('autopilot', { nextAt: 0 });
  await autopilot.tick();
  const last = mailer.sentForTests.at(-1);
  assert.match(last.subject, /^Re: /);
  assert.ok(last.inReplyTo);
  assert.equal((await db.getProspect(p.id)).statut, 'relance');
  await db.updateProspect(p.id, { date_envoi: new Date(Date.now() - 18 * 86400000).toISOString(), relances: [{}, {}] });
  await autopilot.tick();
  // Un téléphone est connu : la fiche passe dans « À appeler » avec un script qui rappelle nos e-mails.
  const fin = await db.getProspect(p.id);
  assert.equal(fin.statut, 'a_appeler');
  assert.ok(fin.fin_sequence);
  assert.match(fin.script_appel, /Je vous ai écrit il y a quelques semaines/);
  assert.match(fin.script_appel, /je ne vous relancerai pas/);
});

test('stop manuel : adresse ajoutée à la liste d\'opposition', async () => {
  const p = (await db.listProspects({ siren: '222222222' }))[0];
  await call('PATCH', `/prospects/${p.id}`, { statut: 'stop' });
  assert.ok(await db.isOpposed('contact@martin-elec.fr'));
  assert.ok(await db.isOpposed('quelquun@martin-elec.fr') === false);
});

test('export CSV', async () => {
  const r = await api.handle({ method: 'GET', path: '/export.csv' });
  assert.match(r.headers['Content-Type'], /text\/csv/);
  assert.match(r.text, /Martin Electricite/);
});

test('heures de bureau calculées à l\'heure de Paris', () => {
  const s = { timezone: 'Europe/Paris', joursOuvres: true, activeFrom: 9, activeTo: 18 };
  assert.equal(autopilot.inWindow(s, new Date('2026-12-02T07:30:00Z')), false); // 8 h 30 à Paris
  assert.equal(autopilot.inWindow(s, new Date('2026-12-02T08:30:00Z')), true); // 9 h 30 à Paris
  assert.equal(autopilot.inWindow(s, new Date('2026-12-05T10:00:00Z')), false); // samedi
});

test('jours fériés : rien ne part, y compris ceux qui suivent Pâques', () => {
  const s = { timezone: 'Europe/Paris', joursOuvres: true, activeFrom: 9, activeTo: 18 };
  assert.equal(autopilot.inWindow(s, new Date('2026-12-25T10:00:00Z')), false); // Noël, un vendredi
  assert.equal(autopilot.inWindow(s, new Date('2027-01-01T10:00:00Z')), false); // jour de l'an, un vendredi
  assert.equal(autopilot.inWindow(s, new Date('2026-12-28T10:00:00Z')), true); // lundi ordinaire
  for (const d of ['2026-04-06', '2026-05-14', '2026-05-25', '2027-03-29', '2027-05-06', '2027-05-17', '2028-04-17']) assert.equal(autopilot.jourFerie(d), true, d);
  for (const d of ['2026-04-07', '2027-03-28', '2027-03-30', '2026-12-24']) assert.equal(autopilot.jourFerie(d), false, d);
  assert.equal(autopilot.inWindow({ ...s, joursOuvres: false }, new Date('2026-12-25T10:00:00Z')), true); // option décochée
});

test('file et verrous : une tâche n\'est donnée qu\'une fois', async () => {
  await db.addJobs([{ type: 'x', payload: {} }]);
  const a = await db.claimJob();
  const b = await db.claimJob();
  assert.ok(a && !b);
  await db.jobDone(a.id);
  assert.equal(await db.lock('l', 60), true);
  assert.equal(await db.lock('l', 60), false);
  await db.unlock('l');
  assert.equal(await db.lock('l', 60), true);
});

test.after(() => { globalThis.fetch = real; });

test('tester les connexions : chaque service rapporte son état sans exposer de clé', async () => {
  process.env.SMTP_HOST = 'json';
  const r = await call('POST', '/check');
  const byLabel = Object.fromEntries(r.map((c) => [c.label.split(' (')[0], c]));
  assert.equal(byLabel.IA.skipped, true);
  assert.equal(byLabel['Recherche web'].skipped, true);
  assert.equal(byLabel['Envoi des e-mails'].ok, true);
  assert.equal(byLabel['Lecture des réponses'].skipped, true);
  assert.ok(!JSON.stringify(r).includes(process.env.SMTP_PASS));
});

test('bureau : les agents racontent leur travail, le fil ne renvoie que les nouveautés', async () => {
  const first = await call('GET', '/activity');
  const agents = new Set(first.events.map((e) => e.agent));
  for (const a of ['chasseur', 'enqueteur', 'auditeur', 'redacteur', 'validateur', 'facteur']) assert.ok(agents.has(a), `${a} a parlé`);
  const maxId = Math.max(...first.events.map((e) => e.id));
  assert.equal((await api.handle({ method: 'GET', path: '/activity', query: { after: String(maxId) } })).json.events.length, 0);
  await db.activity('standardiste', 'Test');
  const next = await api.handle({ method: 'GET', path: '/activity', query: { after: String(maxId) } });
  assert.deepEqual(next.json.events.map((e) => e.msg), ['Test']);
});

test('tâche planifiée : le worker n\'est réveillé que s\'il y a du travail', async () => {
  const autopilot = await import('./autopilot.js');
  await db.updateSettings({ dailyHunt: { enabled: false } });
  await db.setState('autopilot', { running: false });
  for (const p of await db.listProspects({ statut: 'approuve' })) await db.updateProspect(p.id, { statut: 'ecarte' });
  assert.equal(await autopilot.needsWorker(), null);
  const p = await db.addProspect({ nom: 'Fil', siren: '777', email: 'a@fil.fr', canal: 'email', statut: 'approuve', score: 80 });
  assert.equal(await autopilot.needsWorker(), null, 'autopilote arrêté : rien à faire');
  await db.setState('autopilot', { running: true, nextAt: 0 });
  await db.updateSettings({ joursOuvres: false, activeFrom: 0, activeTo: 24 });
  assert.equal(await autopilot.needsWorker(), 'message à envoyer');
  await db.addJobs([{ type: 'enrich', payload: {} }]);
  assert.equal(await autopilot.needsWorker(), 'chasse en cours');
  await db.cancelJobs('enrich');
  await db.deleteProspect(p.id);
});
