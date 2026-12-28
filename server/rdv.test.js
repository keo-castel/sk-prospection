// Rendez-vous : confirmation écrite quelques minutes après l'appel, rappel la veille, fichier d'agenda, compte rendu.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rdv-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SMTP_HOST']) delete process.env[k];
Object.assign(process.env, { SK_SMTP_HOST: 'smtp.exemple', SK_SMTP_USER: 'contact@sk-exemple.fr', SK_SMTP_PASS: 'x', SK_FROM_EMAIL: 'contact@sk-exemple.fr' });
const nodemailer = (await import('nodemailer')).default;
let partis = []; let panneMail = null;
nodemailer.createTransport = () => ({ use: () => {}, sendMail: async (m) => { if (panneMail) throw panneMail; partis.push(m); return { messageId: `<${partis.length}@exemple>`, accepted: [m.to], rejected: [] }; } });
(await import('node:dns')).promises.resolveMx = async () => [{ exchange: 'mx.exemple', priority: 10 }];
globalThis.fetch = async () => { throw new Error('réseau coupé pour le test'); };
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { suivreRdv, jourDuRappel, fichierAgenda, decommander, oublierDecommande } = await import('./rdv.js');
const { envoyerReponse } = await import('./reponse.js');
const { noterAppel, annulerAppel, listeDuMatin } = await import('./telephone.js');

beforeEach(async () => {
  partis = []; panneMail = null;
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'rdv-'))));
  await db.updateSettings({ dryRun: false, sender: { nom: 'Kéo Exemple', societe: 'SK Exemple', telephone: '0600000000', appelant: 'Samba' }, alertes: { appelant: 'samba@sk-exemple.fr' } });
});
const t = (iso) => new Date(iso);
const nouvelle = (x = {}) => db.addProspect({ nom: 'Durand Exemple', statut: 'a_appeler', email: 'paul@durand-exemple.fr', telephone: '02 00 00 00 17', adresse: '1 rue du Test 27200 Vernon', dirigeant: { prenom: 'Paul', nom: 'Durand' }, ...x });

test('confirmation : quelques minutes après, une seule fois, avec l\'événement d\'agenda', async () => {
  const p = await nouvelle();
  const now = t('2026-12-29T09:00:00Z');
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: '2027-01-05T09:00:00Z', rdv_mode: 'sur_place', confirmer: true }, { now });
  assert.equal((await suivreRdv({ now: t('2026-12-29T09:02:00Z') })).confirmes, 0);
  assert.equal((await suivreRdv({ now: t('2026-12-29T09:06:00Z') })).confirmes, 1);
  assert.equal((await suivreRdv({ now: t('2026-12-29T09:30:00Z') })).confirmes, 0);
  assert.equal(partis.length, 1);
  assert.match(partis[0].text, /mardi 5 janvier à 10 h 00[\s\S]*passe vous voir au 1 rue du Test/);
  assert.match(partis[0].attachments[0].content, /DTSTART:20270105T090000Z\r\nDTEND:20270105T094500Z/);
  assert.ok(!partis[0].headers['List-Unsubscribe']);
});

test('appel annulé entre-temps : rien ne part', async () => {
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: new Date(Date.now() + 5 * 86400_000).toISOString(), confirmer: true });
  await annulerAppel(p.id);
  assert.equal((await suivreRdv({ now: new Date(Date.now() + 10 * 60_000) })).confirmes, 0);
  assert.equal(partis.length, 0);
});

test('sans case cochée ou sans e-mail : pas de confirmation ; adresse donnée au téléphone utilisée', async () => {
  const a = await nouvelle(); const b = await nouvelle({ email: null }); const c = await nouvelle({ email: null });
  const now = t('2026-12-29T09:00:00Z'); const rdv_le = '2027-01-05T09:00:00Z';
  await noterAppel(a.id, { resultat: 'rdv', rdv_le }, { now });
  await noterAppel(b.id, { resultat: 'rdv', rdv_le, confirmer: true }, { now });
  await noterAppel(c.id, { resultat: 'rdv', rdv_le, confirmer: true, email: 'Paul@Autre-Exemple.fr' }, { now });
  await suivreRdv({ now: t('2026-12-29T10:00:00Z') });
  assert.deepEqual(partis.map((m) => m.to), ['paul@autre-exemple.fr']);
  await assert.rejects(noterAppel(a.id, { resultat: 'rdv', rdv_le, email: 'pas une adresse' }, { now: t('2026-12-29T11:00:00Z') }), /adresse e-mail/);
});

test('rappel la veille ouvrée, une seule fois', async () => {
  assert.equal(jourDuRappel('2027-01-04T09:00:00Z'), '2026-12-31'); // lundi : le vendredi 1er est férié
  assert.equal(jourDuRappel('2027-01-06T09:00:00Z'), '2027-01-05');
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: '2027-01-06T09:00:00Z', rdv_mode: 'telephone', confirmer: true }, { now: t('2026-12-29T09:00:00Z') });
  await suivreRdv({ now: t('2026-12-29T09:10:00Z') });
  assert.equal((await suivreRdv({ now: t('2027-01-05T07:00:00Z') })).rappeles, 0, 'trop tôt');
  assert.equal((await suivreRdv({ now: t('2027-01-05T10:00:00Z') })).rappeles, 1);
  assert.equal((await suivreRdv({ now: t('2027-01-05T11:00:00Z') })).rappeles, 0);
  assert.match(partis[1].subject, /^Demain, 10 h 00/);
  assert.match(partis[1].text, /vous appelle au 02 00 00 00 17/);
});

test('RDV passé sans suite : demandé dans la liste du matin', async () => {
  await nouvelle({ statut: 'rdv', rdv_le: '2026-12-28T09:00:00Z' });
  await listeDuMatin({ now: t('2026-12-29T08:00:00Z') });
  assert.match(partis[0].text, /Comment ça s'est passé \?\n• Durand Exemple, RDV du lundi 28 décembre/);
});

test('fichier d\'agenda : caractères protégés, lignes de 75 octets', () => {
  const f = fichierAgenda({ uid: 'x', debut: '2027-01-05T09:00:00Z', titre: 'Rendez-vous; A, B', description: 'é'.repeat(100), lieu: 'Ligne\nBEGIN:VEVENT', email: 'a@b.fr', nom: 'SK\r\nX-MAL:1' });
  assert.match(f, /SUMMARY:Rendez-vous\\; A\\, B/);
  assert.equal(f.split('\r\n').filter((l) => l.startsWith('BEGIN:VEVENT')).length, 1);
  assert.ok(!/^X-MAL/m.test(f));
  assert.ok(f.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
});

const dans = (jours, min = 0) => new Date(Date.now() + jours * 86400_000 + min * 60_000);

test('boîte en panne : la confirmation repart au passage suivant, et le RDV déplacé entre-temps n\'est pas confirmé à l\'ancienne heure', async () => {
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  panneMail = Object.assign(new Error('connexion refusée'), { code: 'ECONNREFUSED' });
  assert.equal((await suivreRdv({ now: dans(0, 5) })).confirmes, 0);
  let f = await db.getProspect(p.id);
  assert.deepEqual([f.rdv_confirmer, f.rdv_confirme, f.rdv_essais], [true, null, 1]);
  panneMail = null; await db.unlock(`rdv:${p.id}`);
  assert.equal((await suivreRdv({ now: dans(0, 16) })).confirmes, 1);
  f = await db.getProspect(p.id);
  assert.equal(partis.length, 1); assert.equal(f.rdv_confirme.le, f.rdv_le);
});

test('on ne sait pas si elle est partie : elle n\'est pas renvoyée, et l\'équipe le voit', async () => {
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  panneMail = Object.assign(new Error('délai dépassé'), { code: 'ETIMEDOUT', incertain: true });
  await suivreRdv({ now: dans(0, 5) });
  panneMail = null; await db.unlock(`rdv:${p.id}`);
  await suivreRdv({ now: dans(0, 20) });
  assert.equal(partis.length, 0);
  assert.equal((await db.getProspect(p.id)).rdv_confirmer, false);
});

test('RDV déplacé après confirmation : un message dit le nouvel horaire ; renoté à l\'identique : aucun', async () => {
  const p = await nouvelle(); const un = dans(6).toISOString(); const deux = dans(8).toISOString();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: un, confirmer: true });
  await suivreRdv({ now: dans(0, 5) });
  await db.updateProspect(p.id, (c) => ({ appels: c.appels.map((a) => ({ ...a, date: dans(0, -10).toISOString() })) }));
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: un, confirmer: true });
  await db.unlock(`rdv:${p.id}`); await suivreRdv({ now: dans(0, 30) });
  assert.equal(partis.length, 1, 'même rendez-vous : déjà confirmé');
  await db.updateProspect(p.id, (c) => ({ appels: c.appels.map((a) => ({ ...a, date: dans(0, -10).toISOString() })) }));
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: deux, confirmer: true });
  await db.unlock(`rdv:${p.id}`); await suivreRdv({ now: dans(0, 45) });
  assert.equal(partis.length, 2);
  assert.match(partis[1].subject, /^Nouvel horaire/); assert.match(partis[1].text, /Il remplace celui du/);
});

test('RDV annulé après la confirmation : le QG le dit, et peut écrire un mot, une seule fois', async () => {
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  await suivreRdv({ now: dans(0, 5) });
  const f = await annulerAppel(p.id);
  assert.equal(f.statut, 'a_appeler'); assert.equal(f.rdv_le, null); assert.ok(f.rdv_a_decommander.le);
  await decommander(p.id);
  assert.match(partis[1].subject, /annulé$/); assert.equal(partis[1].to, 'paul@durand-exemple.fr');
  await assert.rejects(decommander(p.id), /pas de confirmation/);
  // Sans confirmation partie, rien à dire.
  const q = await nouvelle({ email: 'autre@durand-exemple.fr' });
  await noterAppel(q.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  assert.ok(!(await annulerAppel(q.id)).rdv_a_decommander);
});

test('client signé qui prend rendez-vous : confirmé par écrit, et il reste signé', async () => {
  const p = await nouvelle({ statut: 'signe', a_repondu: true });
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  assert.equal((await suivreRdv({ now: dans(0, 5) })).confirmes, 1);
  assert.equal((await db.getProspect(p.id)).statut, 'signe');
  assert.equal((await annulerAppel(p.id)).statut, 'signe');
});

test('RDV noté sans réseau, reçu plus tard : l\'heure est jugée au moment de l\'appel', async () => {
  const p = await nouvelle();
  const f = await noterAppel(p.id, { resultat: 'rappeler', rappel_le: dans(0, -30).toISOString(), fait_le: dans(0, -120).toISOString() });
  assert.ok(f.rappel_le);
  await assert.rejects(noterAppel((await nouvelle()).id, { resultat: 'rappeler', rappel_le: dans(0, -120).toISOString() }), /déjà passée/);
});

test('annuler ne défait pas ce qui est arrivé entre-temps', async () => {
  const p = await nouvelle({ a_repondu: false });
  await noterAppel(p.id, { resultat: 'rappeler', rappel_le: dans(3).toISOString() });
  await db.updateProspect(p.id, { statut: 'repondu', a_repondu: true, date_reponse: new Date().toISOString() }); // sa réponse arrive
  const f = await annulerAppel(p.id);
  assert.deepEqual([f.statut, f.a_repondu, f.rappel_le], ['repondu', true, null]);
});

test('RDV annulé après la confirmation, personne déjà prévenue : on peut fermer la question sans écrire', async () => {
  const p = await nouvelle();
  await noterAppel(p.id, { resultat: 'rdv', rdv_le: dans(6).toISOString(), confirmer: true });
  await suivreRdv({ now: dans(0, 5) });
  await annulerAppel(p.id);
  assert.equal((await oublierDecommande(p.id)).rdv_a_decommander, null);
  assert.equal(partis.length, 1);
  await assert.rejects(oublierDecommande(p.id), /pas de confirmation/);
});

test('réponse depuis Suivi : à l\'adresse d\'où la personne a écrit ; coupure en plein envoi, elle ne repart pas toute seule', async () => {
  const x = { statut: 'repondu', a_repondu: true, objet: 'Votre site', message_ids: ['<m0@exemple>'], date_reponse: dans(-1).toISOString(), reponse_de: 'paul.perso@durand-exemple.fr' };
  const p = await nouvelle(x);
  await envoyerReponse(p.id, { texte: 'Bonjour, voici ma réponse complète.' });
  assert.equal(partis[0].to, 'paul.perso@durand-exemple.fr'); assert.equal(partis[0].inReplyTo, '<m0@exemple>');
  const f = await db.getProspect(p.id);
  assert.equal(f.derniere_reponse.texte, 'Bonjour, voici ma réponse complète.'); assert.ok(!f.envoi_en_cours);

  const q = await nouvelle({ ...x, email: 'lea@martin-exemple.fr', reponse_de: null, nom: 'Martin Exemple' });
  panneMail = Object.assign(new Error('délai dépassé'), { code: 'ETIMEDOUT', incertain: true });
  await assert.rejects(envoyerReponse(q.id, { texte: 'Bonjour, voici ma réponse complète.' }), (e) => e.status === 502 && /vérifie si la réponse est partie/.test(e.message));
  panneMail = null;
  await assert.rejects(envoyerReponse(q.id, { texte: 'Bonjour, voici ma réponse complète.' }), /vient déjà/);
  assert.equal(partis.length, 1);
  assert.equal((await db.getProspect(q.id)).envoi_en_cours.type, 'reponse', 'la vérification dans « Envoyés » tranchera');

  // Refus net : rien n'est parti, on peut réessayer tout de suite.
  const r = await nouvelle({ ...x, email: 'zoe@petit-exemple.fr', reponse_de: null, nom: 'Petit Exemple' });
  panneMail = Object.assign(new Error('connexion refusée'), { code: 'ECONNREFUSED' });
  await assert.rejects(envoyerReponse(r.id, { texte: 'Bonjour, voici ma réponse complète.' }));
  panneMail = null;
  await envoyerReponse(r.id, { texte: 'Bonjour, voici ma réponse complète.' });
  assert.equal(partis.length, 2);
});
