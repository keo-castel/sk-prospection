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
const { analyser, bilanSemaine, motsDuCoeur } = await import('./resultats.js');
const now = new Date('2026-12-28T08:00:00Z');
const lot = (n, x) => Array.from({ length: n }, (_, i) => ({ statut: 'envoye', date_envoi: '2026-12-10T09:00:00Z', email: `contact@e${i}-exemple.fr`, email_source: 'site', secteur: 'plomberie', ...(typeof x === 'function' ? x(i) : x) }));

test('peu d\'envois : aucun secteur n\'est désigné gagnant', () => {
  const r = analyser([...lot(5, { a_repondu: true, statut: 'repondu' }), ...lot(10, { secteur: 'garage' })], { now });
  assert.equal(r.total.partis, 15);
  assert.equal(r.total.reponses, 5);
  assert.ok(!r.conseils.some((c) => /répond nettement mieux/.test(c.texte)));
  assert.ok(r.conseils.some((c) => /trop peu/.test(c.texte)));
});

test('assez d\'envois : le secteur qui répond deux fois plus est signalé, chiffres à l\'appui', () => {
  const r = analyser([...lot(60, (i) => (i < 6 ? { a_repondu: true, statut: 'repondu' } : {})), ...lot(60, (i) => ({ secteur: 'garage', ...(i < 1 ? { a_repondu: true } : {}) }))], { now });
  const c = r.conseils.find((x) => /répond nettement mieux/.test(x.texte) && x.page === 'hunt');
  assert.match(c.texte, /6 réponses pour 60 e-mails/);
  assert.equal(r.criteres.find((x) => x.id === 'secteur').lignes[0].taux, 10);
});

test('appels par créneau, e-mails revenus, appels en attente, étapes atteintes', () => {
  const appel = (h, resultat) => ({ date: `2026-12-15T${h}:00:00Z`, resultat });
  const r = analyser([
    { statut: 'a_appeler', appels: [appel('08', 'injoignable'), appel('16', 'rappeler')] }, { statut: 'rdv', rdv_le: '2027-01-05', appels: [appel('16', 'rdv')] },
    ...lot(20, (i) => (i < 3 ? { bounce: true } : {})), ...lot(1, { statut: 'signe', a_repondu: true }),
  ], { now, aAppeler: 100 });
  assert.deepEqual([r.appels.total, r.appels.joints, r.appels.rdv], [3, 2, 1]);
  assert.equal(r.appels.creneaux.find((c) => c.id === 'soir').joints, 2);
  assert.deepEqual([r.total.rdv, r.total.devis, r.total.signes], [1, 1, 1]);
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
