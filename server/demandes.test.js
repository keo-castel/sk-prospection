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
let partis = []; let panneMail = null;
nodemailer.createTransport = () => ({ use: () => {}, sendMail: async (m) => { if (panneMail) throw panneMail; partis.push(m); return { messageId: `<${partis.length}@exemple>`, accepted: [m.to], rejected: [] }; } });
const dns = (await import('node:dns')).promises;
dns.resolveMx = async () => [{ exchange: 'mx.exemple', priority: 10 }];
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { signatureValide, lireDemande, recevoirDemande, completerDemande } = await import('./demandes.js');
const { fileAppels, noterAppel } = await import('./telephone.js');
const { reprendreAlertes } = await import('./prevenir.js');
const { callScript } = await import('./rules.js');
let reponse = () => null;
globalThis.fetch = async (u) => { const r = reponse(String(u)); if (!r) throw new Error('réseau coupé pour le test'); return new Response(JSON.stringify(r), { status: 200 }); };

beforeEach(async () => {
  partis = []; panneMail = null; reponse = () => null;
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'demandes-'))));
  await db.updateSettings({ dryRun: false, sender: { nom: 'Kéo Exemple', societe: 'SK Exemple', telephone: '0600000000', appelant: 'Samba' }, alertes: { email: 'equipe@sk-exemple.fr', parEmail: true, appelant: 'samba@sk-exemple.fr' } });
});
const envoi = (x = {}, id = 'dem-1') => ({ id, created_at: new Date().toISOString(), data: { nom: 'Paul Durand', entreprise: 'Durand Plomberie Exemple', telephone: '06 00 00 00 17', email: 'Paul@Durand-Exemple.fr', site: '', besoin: 'Refaire ou améliorer mon site', message: 'J&#39;ai un site &lt;ancien&gt;', ...x } });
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
  const r = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'autre@durand-exemple.fr', telephone: '06 00 00 00 44' }, 'dem-4'));
  await completerDemande(r.id);
  assert.equal(await db.getProspect(r.id), null);
  assert.equal((await db.getProspect(deja.id)).statut, 'repondu');
});

// ---------- Coordonnées, clients, doublons ----------
const signataire = (x = {}) => db.addProspect({ nom: 'Client Exemple', email: 'client@exemple-client.fr', telephone: '02 00 00 00 88', phones: ['02 00 00 00 88'], statut: 'signe', a_repondu: true, ...x });

test('un inconnu qui se dit client ne remplace pas ses coordonnées : elles restent à côté, à confirmer', async () => {
  const c = await signataire({ site: 'https://exemple-client.fr', site_domain: 'exemple-client.fr' });
  await recevoirDemande(envoi({ email: 'pirate@ailleurs-exemple.fr', telephone: '06 00 00 00 66', site: 'exemple-client.fr' }, 'dem-a'));
  const p = await db.getProspect(c.id);
  assert.deepEqual([p.email, p.telephone, p.statut], ['client@exemple-client.fr', '02 00 00 00 88', 'signe']);
  assert.equal(p.demande_site.a_confirmer, true);
  assert.deepEqual([p.demande_site.email, p.demande_site.telephone], ['pirate@ailleurs-exemple.fr', '06 00 00 00 66']);
  assert.match(partis[0].text, /Vérifie que c'est bien lui/);
});

test('un client qui remplit le formulaire est en tête des appels, avec son numéro du jour, et garde son étape', async () => {
  const c = await signataire();
  await recevoirDemande(envoi({ email: 'client@exemple-client.fr' }, 'dem-b'));
  const [ligne] = (await fileAppels()).file;
  assert.deepEqual([ligne.id, ligne.rang, ligne.telephone], [c.id, -1, '06 00 00 00 17']);
  await noterAppel(c.id, { resultat: 'injoignable' });
  let p = await db.getProspect(c.id);
  assert.equal(p.statut, 'signe'); assert.ok(p.rappel_le);
  assert.ok((await fileAppels({ now: new Date(Date.parse(p.rappel_le) + 1000) })).file.some((x) => x.id === c.id), 'pas joint : il revient dans la liste');
  await noterAppel(c.id, { resultat: 'rappeler' }); p = await db.getProspect(c.id); assert.equal(p.statut, 'signe');
  await noterAppel(c.id, { resultat: 'pas_interesse' }); p = await db.getProspect(c.id); assert.equal(p.statut, 'signe');
  assert.ok(!(await fileAppels()).file.some((x) => x.id === c.id));
});

test('ancien refus : la demande devient la dernière nouvelle, et l\'ancienne réponse n\'est plus affichée', async () => {
  const a = await db.addProspect({ nom: 'Durand', email: 'paul@durand-exemple.fr', statut: 'refuse', a_repondu: true, reponse_extrait: 'Non merci', date_reponse: '2026-11-02T09:00:00Z' });
  await recevoirDemande(envoi());
  const p = await db.getProspect(a.id);
  assert.equal(p.statut, 'repondu'); assert.match(p.reponse_extrait, /J'ai un site/); assert.ok(p.date_reponse > '2026-12-01');
});

test('sans e-mail ni site : la même personne est reconnue à son numéro', async () => {
  const a = await db.addProspect({ nom: 'Durand Plomberie', phones: ['06 00 00 00 17'], statut: 'a_appeler' });
  assert.equal((await recevoirDemande(envoi({ email: '', site: '' }, 'dem-c'))).id, a.id);
});

test('adresse mal tapée : la demande n\'est pas perdue, et rien n\'est envoyé à cette adresse', async () => {
  const r = await recevoirDemande(envoi({ email: 'paul@durand', telephone: '' }, 'dem-d'));
  const p = await db.getProspect(r.id);
  assert.equal(p.email ?? null, null); assert.equal(p.demande_site.email_a_corriger, 'paul@durand');
  assert.equal(partis.length, 1); assert.match(partis[0].text, /mal tapé, à deviner : paul@durand/);
});

test('demande rejouée des semaines plus tard : ignorée', async () => {
  const vieille = { ...envoi({}, 'dem-e'), created_at: new Date(Date.now() - 20 * 86400_000).toISOString() };
  assert.deepEqual(await recevoirDemande(vieille), { ignoree: 'trop ancienne' });
  assert.equal(partis.length, 0);
});

test('rafale de demandes : au-delà de quinze par jour, un seul message les résume', async () => {
  for (let i = 0; i < 20; i++) await recevoirDemande(envoi({ email: '', telephone: `06 00 00 01 ${String(10 + i)}`, entreprise: `Rafale ${i}` }, `raf-${i}`));
  const alertes = partis.map((m) => m.subject);
  assert.equal(alertes.filter((x) => /^Nouvelle demande/.test(x)).length, 15);
  assert.equal(alertes.filter((x) => /demandes reçues aujourd'hui/.test(x)).length, 1);
});

test('boîte en panne : alerte et accusé repartent plus tard, une seule fois', async () => {
  panneMail = Object.assign(new Error('connexion refusée'), { code: 'ECONNREFUSED' });
  const { id } = await recevoirDemande(envoi());
  assert.equal(partis.length, 0);
  assert.equal((await db.getState('alertes')).attente.length, 2);
  panneMail = null;
  assert.equal(await reprendreAlertes(), 2);
  assert.deepEqual(partis.map((m) => m.to), ['equipe@sk-exemple.fr, samba@sk-exemple.fr', 'paul@durand-exemple.fr']);
  assert.ok((await db.getProspect(id)).demande_site.accuse);
  await db.unlock('alertes'); assert.equal(await reprendreAlertes(), 0); assert.equal(partis.length, 2);
});

test('rattachée à une fiche existante : l\'appel et le rendez-vous notés entre-temps suivent', async () => {
  const api = (siren, nom) => ({ siren, nom_complet: nom, nom_raison_sociale: nom, dirigeants: [], siege: { siret: `${siren}00011`, activite_principale: '43.22A', code_postal: '27200', libelle_commune: 'VERNON', departement: '27' } });
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-f'));
  const rdv_le = new Date(Date.now() + 4 * 86400_000).toISOString();
  await noterAppel(id, { resultat: 'rdv', rdv_le, notes: 'veut un devis' });
  reponse = () => ({ results: [api('900000033', 'DURAND TOITURE')] });
  await completerDemande(id);
  assert.equal(await db.getProspect(id), null);
  const p = await db.getProspect(deja.id);
  assert.deepEqual([p.statut, p.rdv_le, p.appels.length, p.appels[0].notes], ['rdv', rdv_le, 1, 'veut un devis']);
});

// ---------- Relecture : deux fiches pour la même entreprise ----------
const registreDe = (siren, nom) => () => ({ results: [{ siren, nom_complet: nom, nom_raison_sociale: nom, dirigeants: [], siege: { siret: `${siren}00011`, activite_principale: '43.22A', code_postal: '27200', libelle_commune: 'VERNON', departement: '27' } }] });

test('fiche ajoutée à la main puis rattachée : elle est rangée, un seul rendez-vous reste', async () => {
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', date_envoi: '2026-12-10T09:00:00Z' });
  const main = await db.addProspect({ nom: 'Durand Toiture', email: 'paul@durand-exemple.fr', statut: 'a_appeler', source: 'manuel' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-g')); assert.equal(id, main.id);
  const rdv_le = new Date(Date.now() + 4 * 86400_000).toISOString();
  await noterAppel(id, { resultat: 'rdv', rdv_le, confirmer: true });
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const [a, b] = [await db.getProspect(deja.id), await db.getProspect(main.id)];
  assert.deepEqual([a.statut, a.rdv_le, a.rdv_confirmer], ['rdv', rdv_le, true]);
  assert.deepEqual([b.statut, b.rdv_le, b.rdv_confirmer, b.demande_site], ['ecarte', null, null, null]);
  assert.match(b.raison_ecart, /Même entreprise/);
});

test('rendez-vous pris sur la nouvelle fiche d\'un client : il n\'est pas perdu, et l\'ancien horaire confirmé est remplacé', async () => {
  const [ancien, rdv_le] = [3, 5].map((n) => new Date(Date.now() + n * 86400_000).toISOString());
  const client = await signataire({ nom: 'Durand Toiture', siren: '900000033', rdv_le: ancien, rdv_confirme: { le: ancien, mode: 'visio' } });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-h'));
  await noterAppel(id, { resultat: 'rdv', rdv_le, rdv_mode: 'visio', confirmer: true });
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const c = await db.getProspect(client.id);
  assert.deepEqual([c.statut, c.rdv_le, c.rdv_remplace, c.rdv_confirmer], ['signe', rdv_le, ancien, true]);
});

test('devis déjà fait sur la fiche de la demande : elle continue, l\'autre sort de la prospection', async () => {
  const autre = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'relance', date_envoi: '2026-12-10T09:00:00Z' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-i'));
  await db.updateProspect(id, { statut: 'devis' });
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  assert.equal((await db.getProspect(id)).statut, 'devis');
  assert.equal((await db.getProspect(autre.id)).statut, 'ecarte');
});

test('accusé en attente pendant le rattachement : il suit la demande, et seul un vrai envoi est compté', async () => {
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'ecarte' });
  panneMail = Object.assign(new Error('connexion refusée'), { code: 'ECONNREFUSED' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-j'));
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  assert.equal(await db.getProspect(id), null);
  panneMail = null;
  assert.equal(await reprendreAlertes(), 2);
  assert.ok((await db.getProspect(deja.id)).demande_site.accuse);
  await db.setState('alertes', { attente: [{ id: 'x', essais: 1, accuse: 'inconnue' }] }); await db.unlock('alertes');
  assert.equal(await reprendreAlertes(), 0, 'fiche disparue : rien n\'est parti, rien n\'est compté');
});

test('vieux RDV passé sur la fiche qui arrive : le RDV prévu du client n\'y perd rien', async () => {
  const j = (n) => new Date(Date.now() + n * 86400_000).toISOString();
  const client = await signataire({ nom: 'Durand Toiture', siren: '900000033', rdv_le: j(3), rdv_confirme: { le: j(3), mode: 'visio' } });
  const avant = (await db.getProspect(client.id)).rdv_le;
  const main = await db.addProspect({ nom: 'Durand Toiture', email: 'paul@durand-exemple.fr', statut: 'rdv', source: 'manuel', rdv_le: j(-40) });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-k')); assert.equal(id, main.id);
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const c = await db.getProspect(client.id);
  assert.deepEqual([c.statut, c.rdv_le, c.rdv_a_decommander ?? null, c.demande_site.etape], ['signe', avant, null, 'signe']);
});

test('fiche rangée en doublon : sa réponse arrive sur la bonne fiche, une seule fois', async () => {
  const { conversationsSuivies } = await import('./autopilot.js'); const { nosIdentifiants } = await import('./mailer.js');
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', date_envoi: new Date().toISOString(), message_id: '<premier@exemple>', email: 'contact@durand-exemple.fr' });
  const main = await db.addProspect({ nom: 'Durand Toiture', email: 'paul@durand-exemple.fr', statut: 'a_appeler', source: 'manuel' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-l'));
  const accuse = nosIdentifiants(await db.getProspect(id)); assert.equal(accuse.length, 1);
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const suivies = await conversationsSuivies();
  assert.deepEqual(suivies.map((p) => p.id), [deja.id]);
  assert.deepEqual([accuse[0], '<premier@exemple>'].filter((x) => !nosIdentifiants(suivies[0]).includes(x)), []);
  assert.equal((await db.getProspect(main.id)).doublon_de, deja.id);
});

test('adresse donnée pendant l\'appel, puis fiche rattachée : c\'est à elle que la confirmation part', async () => {
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', date_envoi: '2026-12-10T09:00:00Z', email: 'contact@durand-exemple.fr', telephone: '02 00 00 00 99' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-m'));
  await noterAppel(id, { resultat: 'rdv', rdv_le: new Date(Date.now() + 4 * 86400_000).toISOString(), confirmer: true, email: 'patron.durand@gmail.com' });
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const f = await db.getProspect(deja.id);
  assert.deepEqual([f.email, f.rdv_confirmer, f.emails.includes('contact@durand-exemple.fr')], ['patron.durand@gmail.com', true, true]);
});

test('appel annulé après le rattachement à un client : il reste client', async () => {
  const { annulerAppel } = await import('./telephone.js');
  const client = await signataire({ nom: 'Durand Toiture', siren: '900000033' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-n'));
  await noterAppel(id, { resultat: 'rappeler' });
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  await annulerAppel(client.id);
  assert.equal((await db.getProspect(client.id)).statut, 'signe');
});

test('fiche gardée jamais écrite : le courrier de l\'autre y arrive, « ne me contactez plus » compris', async () => {
  const { conversationsSuivies } = await import('./autopilot.js');
  const vierge = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'a_appeler', email: null });
  const ecrite = await db.addProspect({ nom: 'Durand Toiture', email: 'contact@durand-exemple.fr', telephone: '02 00 00 00 99', statut: 'envoye', source: 'manuel', date_envoi: new Date(Date.now() - 86400_000).toISOString(), message_id: '<premier-k@exemple>' });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: '', telephone: '02 00 00 00 99' }, 'dem-p')); assert.equal(id, ecrite.id);
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const f = await db.getProspect(vierge.id);
  assert.equal(f.email, 'contact@durand-exemple.fr'); assert.ok(f.ecrit_le);
  assert.deepEqual((await conversationsSuivies()).map((p) => p.id), [vierge.id]);
});

test('client sans e-mail : l\'adresse et le courrier de la fiche rangée passent chez lui', async () => {
  const { conversationsSuivies } = await import('./autopilot.js');
  const autre = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', email: 'contact@durand-exemple.fr', date_envoi: new Date(Date.now() - 86400_000).toISOString(), message_id: '<premier-q@exemple>' });
  const client = await db.addProspect({ nom: 'Durand Toiture', statut: 'signe', source: 'manuel', telephone: '02 00 00 00 98', email: null });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: '', telephone: '02 00 00 00 98' }, 'dem-q')); assert.equal(id, client.id);
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  const c = await db.getProspect(client.id);
  assert.deepEqual([c.statut, c.email, (await db.getProspect(autre.id)).doublon_de], ['signe', 'contact@durand-exemple.fr', client.id]);
  assert.deepEqual((await conversationsSuivies()).map((p) => p.id), [client.id]);
});

test('numéro : celui que la personne donne passe avant celui de son site ; un numéro essayé et faux ne revient pas', async () => {
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'repondu', a_repondu: true, email: 'contact@durand-exemple.fr', telephone: '06 00 00 00 11', phones: ['06 00 00 00 11'] });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'paul@durand-exemple.fr', telephone: '' }, 'dem-r'));
  await db.updateProspect(id, { telephone: '02 00 00 00 77', phones: ['02 00 00 00 77'] }); // lu sur sa page
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  assert.equal((await db.getProspect(deja.id)).telephone, '06 00 00 00 11');
});

test('deux demandes d\'affilée d\'un client : la seconde n\'est pas perdue, et la fiche rangée ne se rouvre pas', async () => {
  const autre = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', email: 'contact@durand-exemple.fr', site: 'https://durand-exemple.fr', site_domain: 'durand-exemple.fr', date_envoi: '2026-12-10T09:00:00Z' });
  const client = await db.addProspect({ nom: 'Durand Toiture', statut: 'signe', source: 'manuel', email: 'patron.durand@gmail.com' });
  const un = await recevoirDemande({ ...envoi({ entreprise: 'Durand Toiture', email: 'patron.durand@gmail.com', message: 'Première demande' }, 'dem-s'), created_at: new Date(Date.now() - 60_000).toISOString() }); assert.equal(un.id, client.id);
  await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'contact@durand-exemple.fr', message: 'Deuxième demande, urgente' }, 'dem-t'));
  reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(client.id);
  assert.match((await db.getProspect(client.id)).demande_site.message, /Deuxième demande/);
  await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'contact@durand-exemple.fr', message: 'Troisième' }, 'dem-u'));
  assert.deepEqual([(await db.getProspect(autre.id)).statut, (await db.getProspect(client.id)).demande_site.message], ['ecarte', 'Troisième']);
});

test('prospect venu par le site qui précise sa demande après un RDV : il vient toujours du site', async () => {
  const { origineDe } = await import('./resultats.js');
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture' }, 'dem-v'));
  await db.updateProspect(id, { statut: 'rdv', rdv_le: new Date(Date.now() + 86400_000).toISOString() });
  await recevoirDemande(envoi({ entreprise: 'Durand Toiture', message: 'Une précision' }, 'dem-w'));
  assert.equal(origineDe(await db.getProspect(id)), 'site');
});

test('adresse revenue en erreur : celle tapée dans le formulaire prend sa place', async () => {
  const p = await db.addProspect({ nom: 'Durand Toiture', statut: 'rdv', a_repondu: true, source: 'manuel', email: 'pol@durand-exemple.fr', rdv_revenu: 'pol@durand-exemple.fr', telephone: '06 00 00 00 17', rdv_le: new Date(Date.now() + 3 * 86400_000).toISOString() });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: 'paul@durand-exemple.fr', telephone: '06 00 00 00 17' }, 'dem-aa')); assert.equal(id, p.id);
  assert.equal((await db.getProspect(id)).email, 'paul@durand-exemple.fr');
});

test('rattachement : une adresse morte ou étrangère ne devient pas la bonne, un message déjà lu n\'est pas relu', async () => {
  for (const [i, faux] of [{ bounce: true }, { adresse_hors: 'mediateur' }].entries()) {
    db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'demandes-'))));
    const gardee = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'a_appeler', email: null });
    const neuve = await db.addProspect({ nom: 'Durand Toiture', email: 'faux@durand-exemple.fr', telephone: '02 00 00 00 99', statut: 'a_appeler', source: 'manuel', messages_vus: ['<lu@exemple>'], ...faux });
    const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', email: '', telephone: '02 00 00 00 99' }, `dem-ab${i}`)); assert.equal(id, neuve.id);
    reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
    const f = await db.getProspect(gardee.id); assert.deepEqual([f.email ?? null, f.messages_vus], [null, ['<lu@exemple>']]);
  }
});

test('numéro noté à l\'appel : le plus récent gagne, et une correction sur la fiche n\'est pas perdue', async () => {
  const deja = await db.addProspect({ nom: 'Durand Toiture', siren: '900000033', statut: 'envoye', email: 'contact@durand-exemple.fr' });
  const vieux = { telephone: '02 00 00 00 60', telephone_dit: { numero: '02 00 00 00 60', date: new Date(Date.now() - 40 * 86400_000).toISOString() } };
  const neuve = await db.addProspect({ nom: 'Durand Toiture', email: 'paul@durand-exemple.fr', statut: 'a_appeler', source: 'manuel', ...vieux });
  const { id } = await recevoirDemande(envoi({ entreprise: 'Durand Toiture', telephone: '06 77 77 77 77' }, 'dem-ac')); assert.equal(id, neuve.id);
  await completerDemande(id).catch(() => {}); reponse = registreDe('900000033', 'DURAND TOITURE'); await completerDemande(id);
  assert.equal((await db.getProspect(deja.id)).telephone, '06 77 77 77 77');

  const { handle } = await import('./api.js');
  const b = await recevoirDemande(envoi({ entreprise: 'Martin Toiture', email: 'lea@martin-exemple.fr', telephone: '06 00 00 00 60' }, 'dem-ad'));
  const m = await db.addProspect({ nom: 'Martin Toiture', siren: '900000041', statut: 'envoye', email: 'contact@martin-exemple.fr' });
  await handle({ method: 'PATCH', path: `/prospects/${b.id}`, body: { telephone: '06 00 00 00 61' } });
  reponse = registreDe('900000041', 'MARTIN TOITURE'); await completerDemande(b.id);
  assert.equal((await db.getProspect(m.id)).telephone, '06 00 00 00 61');
});
