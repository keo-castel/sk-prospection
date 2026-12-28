// « Ce qui marche » : comptages et conseils, prudents quand il y a peu d'envois.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'resultats-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { analyser, bilanSemaine, motsDuCoeur, chance, origineDe } = await import('./resultats.js');
const now = new Date('2026-12-28T08:00:00Z');
const lot = (n, x) => Array.from({ length: n }, (_, i) => ({ statut: 'envoye', date_envoi: '2026-12-10T09:00:00Z', email: `contact@e${i}-exemple.fr`, email_source: 'site', secteur: 'plomberie', ...(typeof x === 'function' ? x(i) : x) }));

test('peu d\'envois : aucun secteur n\'est désigné gagnant', () => {
  const r = analyser([...lot(5, { a_repondu: true, statut: 'repondu' }), ...lot(10, { secteur: 'garage' })], { now });
  assert.equal(r.total.partis, 15);
  assert.equal(r.total.reponses, 5);
  assert.ok(!r.conseils.some((c) => /intéresse nettement plus/.test(c.texte)));
  assert.ok(r.conseils.some((c) => /trop peu/.test(c.texte)));
});

test('assez d\'envois : le secteur qui intéresse nettement plus est signalé, chiffres à l\'appui', () => {
  const r = analyser([...lot(60, (i) => (i < 12 ? { a_repondu: true, statut: 'repondu' } : {})), ...lot(60, (i) => ({ secteur: 'garage', ...(i < 1 ? { a_repondu: true } : {}) }))], { now });
  const c = r.conseils.find((x) => /intéresse nettement plus/.test(x.texte) && x.page === 'hunt');
  assert.match(c.texte, /12 intéressés pour 60 e-mails, contre 1 pour 60/);
  assert.equal(r.criteres.find((x) => x.id === 'secteur').lignes[0].taux, 20);
});

test('un écart que le hasard explique n\'est pas présenté comme une vérité ; un « stop » n\'est pas un intérêt', () => {
  const gagnant = (r) => r.conseils.some((c) => /nettement plus/.test(c.texte));
  assert.ok(!gagnant(analyser([...lot(60, (i) => (i < 4 ? { a_repondu: true, statut: 'repondu' } : {})), ...lot(60, (i) => ({ secteur: 'garage', ...(i < 1 ? { a_repondu: true } : {}) }))], { now })));
  assert.ok(!gagnant(analyser([...lot(60, (i) => (i < 14 ? { a_repondu: true, statut: i % 2 ? 'stop' : 'refuse' } : {})), ...lot(60, { secteur: 'garage' })], { now })));
  assert.ok(Math.abs(chance(3, 3, 0, 3) - 0.05) < 1e-9, 'test exact de Fisher');
});

test('rendez-vous et signatures rangés par ce qui les a obtenus ; un RDV pris au téléphone n\'est pas une réponse à l\'e-mail', () => {
  const rdv = (d) => ({ date: d, resultat: 'rdv' });
  const r = analyser([
    ...lot(1, { statut: 'rdv', a_repondu: true, appels: [rdv('2026-12-15T10:00:00Z')] }), ...lot(1, { statut: 'devis', a_repondu: true, date_reponse: '2026-12-12T10:00:00Z' }),
    { statut: 'signe', source: 'site', demande_site: { date: '2026-12-10' } }, { statut: 'rdv', visites: [rdv('2026-12-15T10:00:00Z')] },
    ...lot(1, { apres_appel: true, appels: [{ date: '2026-12-10T09:00:00Z', resultat: 'email' }] }),
  ], { now });
  const o = Object.fromEntries(r.origines.map((x) => [x.id, [x.contactes, x.rdv, x.devis, x.signes]]));
  assert.deepEqual(o, { email: [2, 1, 1, 0], appel: [2, 1, 0, 0], visite: [1, 1, 0, 0], site: [1, 1, 1, 1] });
  assert.deepEqual([r.total.partis, r.total.reponses], [2, 1]);
});

test('appels par créneau, e-mails revenus, appels en attente, étapes atteintes', () => {
  const appel = (h, resultat) => ({ date: `2026-12-15T${h}:00:00Z`, resultat });
  const r = analyser([
    { statut: 'a_appeler', appels: [appel('08', 'injoignable'), appel('16', 'rappeler')] }, { statut: 'rdv', rdv_le: '2027-01-05', appels: [appel('16', 'rdv')] },
    ...lot(20, (i) => (i < 3 ? { bounce: true } : {})), ...lot(1, { statut: 'signe', a_repondu: true }),
  ], { now, aAppeler: 100 });
  assert.deepEqual([r.appels.total, r.appels.joints, r.appels.rdv], [3, 2, 1]);
  assert.equal(r.appels.creneaux.find((c) => c.id === 'soir').joints, 2);
  assert.deepEqual([r.total.rdv, r.total.devis, r.total.signes], [2, 1, 1]);
  assert.ok(r.conseils[0].texte.startsWith('100 entreprises attendent un appel'));
  assert.ok(r.conseils.some((c) => /sont revenus/.test(c.texte)));
});

test('une demande du site n\'est pas comptée comme une réponse à la prospection', () => {
  assert.equal(analyser([{ source: 'site', statut: 'repondu', a_repondu: true, date_envoi: '2026-12-10', demande_site: { date: '2026-12-10' } }], { now }).total.partis, 0);
});

test('bilan de la semaine : du lundi au dimanche précédents', async () => {
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'resultats-'))));
  await db.addProspect({ nom: 'A', statut: 'repondu', a_repondu: true, date_envoi: '2026-12-22T09:00:00Z', date_reponse: '2026-12-23T09:00:00Z' });
  await db.addProspect({ nom: 'B', statut: 'envoye', date_envoi: '2026-12-15T09:00:00Z' });
  let vu; await bilanSemaine({ now, prevenir: async (sujet, texte) => { vu = { sujet, texte }; return true; } });
  assert.equal(vu.sujet, 'Bilan de la semaine : 1 contact, 0 RDV');
  assert.match(vu.texte, /• 1 premier e-mail parti, 1 réponse/);
});

test('question finale et longueur : comparées à partir du message vraiment envoyé', () => {
  const m = (q, n) => `Bonjour,\n\n${'mot '.repeat(n)}\n\n${q}\n\nBonne journée,\nAlix Morel\nSK Exemple\n\nSi ce n'est pas un sujet pour vous, répondez « stop ».`;
  assert.equal(motsDuCoeur(m('Voulez-vous un aperçu ?', 10)), 13);
  const r = analyser([...lot(3, { message: m('Voulez-vous un aperçu ?', 40) }), ...lot(2, { message: m('Seriez-vous disponible 15 minutes ?', 120) })], { now });
  const c = (id) => Object.fromEntries(r.criteres.find((x) => x.id === id).lignes.map((l) => [l.nom, l.partis]));
  assert.deepEqual(c('question'), { 'Propose un aperçu': 3, 'Demande un rendez-vous': 2 });
  assert.deepEqual(c('longueur'), { 'Court (85 mots ou moins)': 3, 'Long (plus de 85 mots)': 2 });
});

test('bilan, semaine du passage à l\'heure d\'été : rien de perdu ni compté deux fois', async () => {
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'resultats-'))));
  // Heure d'été le dimanche 28 mars 2027 : la semaine dure une heure de moins. Lundi 22 mars, 0 h 30 à Paris = 23 h 30 UTC la veille.
  await db.addProspect({ nom: 'A', statut: 'envoye', date_envoi: '2027-03-21T23:30:00Z' });
  await db.addProspect({ nom: 'B', statut: 'envoye', date_envoi: '2027-03-21T22:30:00Z' });
  let vu; await bilanSemaine({ now: new Date('2027-03-29T07:00:00Z'), prevenir: async (sujet, texte) => { vu = texte; return true; } });
  assert.match(vu, /• 1 premier e-mail parti/);
});

test('e-mail promis au téléphone : l\'e-mail de prospection d\'avant reste compté, tel qu\'il était', () => {
  const p = { statut: 'repondu', apres_appel: true, date_envoi: '2026-12-15T09:00:00Z', email: 'paul@gmail.com', a_repondu: true, date_reponse: '2026-12-16T09:00:00Z', reponses: [{ date: '2026-12-16T09:00:00Z' }], appels: [{ date: '2026-12-15T09:00:00Z', resultat: 'email' }],
    prospection: { date_envoi: '2026-12-01T09:00:00Z', email: 'contact@durand-exemple.fr', email_source: 'site', bounce: true } };
  const r = analyser([p], { now });
  assert.deepEqual([r.total.partis, r.total.revenus, r.total.reponses], [1, 1, 0]);
  assert.equal(r.criteres.find((c) => c.id === 'adresse').lignes[0].nom, 'contact@, info@…');
});

test('contactée par e-mail, puis venue par le formulaire : c\'est le site qui l\'a amenée', () => {
  const p = { statut: 'devis', date_envoi: '2026-12-01T09:00:00Z', a_repondu: true, demande_site: { date: '2026-12-10T09:00:00Z' } };
  assert.equal(origineDe(p), 'site');
  assert.equal(origineDe({ ...p, relances: [{ date: '2026-12-12T09:00:00Z' }] }), 'email', 'un e-mail est reparti après la demande');
  assert.equal(origineDe({ ...p, appels: [{ date: '2026-12-05T09:00:00Z', resultat: 'rdv' }] }), 'appel', 'RDV déjà pris avant');
});

test('client qui remplit le formulaire plus tard : son origine ne change pas ; e-mail promis au téléphone hors du bilan', async () => {
  const p = { statut: 'signe', date_envoi: '2026-01-10T09:00:00Z', a_repondu: true, demande_site: { date: '2026-12-10T09:00:00Z', etape: 'signe' } };
  assert.equal(origineDe(p), 'email');
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'resultats-'))));
  await db.addProspect({ nom: 'Durand', statut: 'envoye', apres_appel: true, date_envoi: '2026-12-22T09:00:00Z', email: 'a@durand-exemple.fr', prospection: { date_envoi: '2026-11-03T09:00:00Z' }, appels: [{ date: '2026-12-22T09:00:00Z', resultat: 'email' }] });
  let texte = ''; await bilanSemaine({ now, prevenir: async (sujet, t) => { texte = t; return true; } });
  assert.match(texte, /0 premier e-mail/);
});
