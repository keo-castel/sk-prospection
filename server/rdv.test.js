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
let partis = [];
nodemailer.createTransport = () => ({ use: () => {}, sendMail: async (m) => { partis.push(m); return { messageId: `<${partis.length}@exemple>`, accepted: [m.to], rejected: [] }; } });
(await import('node:dns')).promises.resolveMx = async () => [{ exchange: 'mx.exemple', priority: 10 }];
globalThis.fetch = async () => { throw new Error('réseau coupé pour le test'); };
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { suivreRdv, jourDuRappel, fichierAgenda } = await import('./rdv.js');
const { noterAppel, annulerAppel, listeDuMatin } = await import('./telephone.js');

beforeEach(async () => {
  partis = [];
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
