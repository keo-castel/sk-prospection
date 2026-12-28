// Demandes du formulaire de notre site : signature du webhook, fiche créée, équipe prévenue, accusé de réception.
// Personnes et entreprises inventées, aucun envoi réel.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'demandes-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'TAVILY_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SMTP_HOST']) delete process.env[k];
Object.assign(process.env, { SK_SMTP_HOST: 'smtp.exemple', SK_SMTP_USER: 'contact@sk-exemple.fr', SK_SMTP_PASS: 'x', SK_FROM_EMAIL: 'contact@sk-exemple.fr' });
const nodemailer = (await import('nodemailer')).default;
let partis = [];
nodemailer.createTransport = () => ({ use: () => {}, sendMail: async (m) => { partis.push(m); return { messageId: `<${partis.length}@exemple>`, accepted: [m.to], rejected: [] }; } });
const dns = (await import('node:dns')).promises;
dns.resolveMx = async () => [{ exchange: 'mx.exemple', priority: 10 }];
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { signatureValide, lireDemande, recevoirDemande, completerDemande } = await import('./demandes.js');
const { fileAppels } = await import('./telephone.js');
const { callScript } = await import('./rules.js');
let reponse = () => null;
globalThis.fetch = async (u) => { const r = reponse(String(u)); if (!r) throw new Error('réseau coupé pour le test'); return new Response(JSON.stringify(r), { status: 200 }); };

beforeEach(async () => {
  partis = []; reponse = () => null;
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'demandes-'))));
  await db.updateSettings({ dryRun: false, sender: { nom: 'Kéo Exemple', societe: 'SK Exemple', telephone: '0600000000', appelant: 'Samba' }, alertes: { email: 'equipe@sk-exemple.fr', parEmail: true, appelant: 'samba@sk-exemple.fr' } });
});
const envoi = (x = {}, id = 'dem-1') => ({ id, created_at: '2026-12-28T10:00:00Z', data: { nom: 'Paul Durand', entreprise: 'Durand Plomberie Exemple', telephone: '06 00 00 00 17', email: 'Paul@Durand-Exemple.fr', site: '', besoin: 'Refaire ou améliorer mon site', message: 'J&#39;ai un site &lt;ancien&gt;', ...x } });
const signer = (corps, secret, { iss = 'netlify', alg = 'HS256', sha } = {}) => {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const t = `${b({ alg, typ: 'JWT' })}.${b({ iss, sha256: sha || crypto.createHash('sha256').update(corps).digest('hex') })}`;
  return `${t}.${crypto.createHmac('sha256', secret).update(t).digest('base64url')}`;
};

test('signature : seule celle de Netlify, sur ce corps exact, avec notre clé, est acceptée', () => {
  const corps = '{"id":"é"}';
  assert.equal(signatureValide(signer(corps, 'clé'), corps, 'clé'), true);
  assert.equal(signatureValide(signer(corps, 'autre'), corps, 'clé'), false);
  assert.equal(signatureValide(signer(corps, 'clé'), `${corps} `, 'clé'), false);
  assert.equal(signatureValide(signer(corps, 'clé', { iss: 'x' }), corps, 'clé'), false);
  assert.equal(signatureValide(signer(corps, 'clé', { alg: 'none' }), corps, 'clé'), false);
  assert.equal(signatureValide(signer(corps, ''), corps, ''), false);
  for (const v of [null, '', 'a.b', 'a.b.c', '..']) assert.equal(signatureValide(v, corps, 'clé'), false);
});

test('formulaire lu proprement', () => {
  const d = lireDemande(envoi({ site: 'durand-exemple.fr' }));
  assert.equal(d.message, "J'ai un site <ancien>");
  assert.equal(d.email, 'paul@durand-exemple.fr');
  assert.match(d.site, /^https:\/\/durand-exemple\.fr/);
  assert.equal(lireDemande(envoi({ site: 'je n\'en ai pas' })).site, null);
});

test('nouvelle demande : fiche chaude, équipe prévenue, accusé envoyé, une seule fois', async () => {
  const r = await recevoirDemande(envoi());
  const p = await db.getProspect(r.id);
  assert.equal(p.statut, 'repondu');
  assert.equal(p.a_repondu, true);
  assert.equal(p.telephone, '06 00 00 00 17');
  assert.equal(partis.length, 2);
  assert.equal(partis[0].to, 'equipe@sk-exemple.fr, samba@sk-exemple.fr');
  assert.match(partis[0].text, /06 00 00 00 17[\s\S]*J'ai un site/);
  assert.equal(partis[1].to, 'paul@durand-exemple.fr');
  assert.ok(!/Durand|ancien/.test(partis[1].text), 'rien du formulaire dans le message envoyé');
  assert.ok(await db.jobsPending('demande'));
  assert.deepEqual(await recevoirDemande(envoi()), { ignoree: 'déjà reçue' });
  await recevoirDemande(envoi({}, 'dem-2'));
  assert.equal(await db.countProspects({}), 1);
  assert.equal(partis.filter((m) => m.to === 'paul@durand-exemple.fr').length, 1);
});

test('en tête de la liste d\'appels, avec une ouverture adaptée ; après l\'appel, elle n\'y est plus', async () => {
  await db.addProspect({ nom: 'Autre', statut: 'repondu', telephone: '02 00 00 00 01', score: 100 });
  const { id } = await recevoirDemande(envoi());
  const { file } = await fileAppels();
  assert.equal(file[0].id, id);
  assert.match(file[0].motif, /Demande reçue depuis notre site : refaire/);
  const p = await db.getProspect(id);
  const s = await db.settings();
  assert.match(callScript(p, s.sender), /Paul Durand[\s\S]*Vous nous avez laissé une demande sur notre site/);
  await db.updateProspect(id, { appels: [{ date: new Date(Date.now() + 1000).toISOString(), resultat: 'rappeler' }] });
  assert.ok(!(await fileAppels()).file.some((x) => x.id === id && x.rang === -1));
});

test('prospect déjà connu : sa fiche est réveillée ; un client garde son étape', async () => {
  const a = await db.addProspect({ nom: 'Durand', email: 'paul@durand-exemple.fr', statut: 'stop', bounce: true });
  await recevoirDemande(envoi());
  assert.equal((await db.getProspect(a.id)).statut, 'repondu');
  assert.equal((await db.getProspect(a.id)).bounce, false);
  const b = await db.addProspect({ nom: 'Client', email: 'client@exemple-client.fr', statut: 'signe' });
  await recevoirDemande(envoi({ email: 'client@exemple-client.fr' }, 'dem-3'));
  assert.equal((await db.getProspect(b.id)).statut, 'signe');
  assert.ok((await db.getProspect(b.id)).demande_site);
});

test('sans e-mail : pas d\'accusé ; sans contact du tout : ignorée', async () => {
  await recevoirDemande(envoi({ email: '' }));
  assert.equal(partis.length, 1);
  assert.ok((await recevoirDemande(envoi({ email: '', telephone: '' }, 'dem-9'))).ignoree);
});

test('entreprise reconnue au registre seulement si le nom est le même et unique ; doublon rattaché', async () => {
  const api = (siren, nom) => ({ siren, nom_complet: nom, nom_raison_sociale: nom, dirigeants: [], siege: { siret: `${siren}00011`, activite_principale: '43.22A', code_postal: '27200', libelle_commune: 'VERNON', departement: '27' } });
  const { id } = await recevoirDemande(envoi());
  reponse = () => ({ results: [api('900000017', 'DURAND PLOMBERIE EXEMPLE'), api('900000025', 'DURAND PLOMBERIE EXEMPLE')] });
  await completerDemande(id);
  assert.ok(!(await db.getProspect(id)).siren, 'deux homonymes : on ne choisit pas');
  reponse = () => ({ results: [api('900000017', 'SARL DURAND PLOMBERIE EXEMPLE'), api('900000033', 'DURAND TOITURE')] });
  await completerDemande(id);
  const p = await db.getProspect(id);
  assert.equal(p.siren, '900000017');
  assert.equal(p.nom, 'Durand Plomberie Exemple');
  assert.equal(p.statut, 'repondu');
  assert.equal(p.telephone, '06 00 00 00 17');
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'ecarte' });
  const r = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'autre@durand-exemple.fr' }, 'dem-4'));
  await completerDemande(r.id);
  assert.equal(await db.getProspect(r.id), null);
  assert.equal((await db.getProspect(deja.id)).statut, 'repondu');
});
