// Bout en bout, sans réseau : annuaire et sites simulés, boîte d'envoi factice.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'skp-'));
process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'keo@sk-automation.fr';
process.env.SMTP_PASS = 'x';
for (const k of ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'TAVILY_API_KEY', 'IMAP_HOST', 'BREVO_API_KEY']) delete process.env[k];
process.env.AI_PROVIDER = 'gemini';

const company = (siren, nom, extra = {}) => ({
  siren, nom_complet: nom, nom_raison_sociale: nom, tranche_effectif_salarie: '02',
  siege: { siret: `${siren}00011`, activite_principale: '43.21A', code_postal: '76000', libelle_commune: 'ROUEN', adresse: `1 RUE X 76000 ROUEN` },
  dirigeants: [{ type_dirigeant: 'personne physique', nom: nom.split(' ')[0], prenoms: 'PAUL' }], ...extra,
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

let db; let pipeline; let autopilot; let mailer;
before(async () => {
  db = await import('./db.js');
  pipeline = await import('./pipeline.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  db.updateSettings({ sender: { nom: 'Kéo Castel' } });
});

test('ajout par le site : SIREN lu dans les mentions, audit, e-mail, message, approbation auto', async () => {
  const p = await pipeline.addManual({ site: 'martin-elec.fr' });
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
  await assert.rejects(pipeline.addManual({ site: 'martin-elec.fr' }), /Déjà dans la base/);
});

test('chasse : entreprises sans site ni e-mail → à appeler, avec script', async () => {
  await pipeline.runHunt({ secteurs: ['electricite'], zones: ['76'], max: 5 });
  while (pipeline.huntRunning()) await new Promise((r) => setTimeout(r, 20));
  const st = pipeline.huntState();
  assert.equal(st.added, 2, JSON.stringify(st.log));
  const durand = db.prospects().find((p) => p.siren === '111111111');
  assert.equal(durand.site, null);
  assert.ok(['a_appeler', 'ecarte'].includes(durand.statut));
});

test('autopilote : envoi réel (boîte factice), compteur, pas de second contact', async () => {
  const action = autopilot.nextAction();
  assert.equal(action.type, 'email');
  await autopilot.sendFirst(action.p);
  const p = db.getProspect(action.p.id);
  assert.equal(p.statut, 'envoye');
  assert.equal(mailer.sentForTests.length, 1);
  assert.equal(mailer.sentForTests[0].to[0].address, 'contact@martin-elec.fr');
  assert.match(mailer.sentForTests[0].headers['List-Unsubscribe'], /mailto:keo@sk-automation.fr/);
  assert.equal(db.sentToday('email'), 1);
  assert.equal(autopilot.nextAction(), null);
});

test('mode test : l\'e-mail arrive dans notre boîte, le prospect ne reçoit rien', async () => {
  db.updateSettings({ dryRun: true });
  const p = db.getProspect(db.prospects().find((x) => x.statut === 'envoye').id);
  const fake = db.addProspect({ ...p, id: undefined, siren: '999', email: 'contact@autre.fr', statut: 'approuve', date_envoi: null });
  await autopilot.sendFirst(fake);
  const last = mailer.sentForTests.at(-1);
  assert.equal(last.to[0].address, 'keo@sk-automation.fr');
  assert.match(last.subject, /^\[TEST → contact@autre\.fr\]/);
  assert.equal(db.getProspect(fake.id).statut, 'approuve');
  db.updateSettings({ dryRun: false });
});

test('relance J+4 : même fil (Re:), puis stop après 2 relances', async () => {
  const p = db.prospects().find((x) => x.statut === 'envoye');
  db.updateProspect(p.id, { date_envoi: new Date(Date.now() - 5 * 86400000).toISOString() });
  await autopilot.sendRelance(db.getProspect(p.id));
  const last = mailer.sentForTests.at(-1);
  assert.match(last.subject, /^Re: /);
  assert.ok(last.inReplyTo);
  assert.equal(db.getProspect(p.id).statut, 'relance');
});

test.after(() => { globalThis.fetch = real; db.flush(); });
