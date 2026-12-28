// À visiter : qui on va voir, à quelle distance, et ce qui se passe après la visite. Annuaire des communes simulé.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'visites-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']) delete process.env[k];
const LIEUX = { 27200: [{ nom: 'Vernon', centre: { coordinates: [1.48, 49.09] } }], 27600: [{ nom: 'Autre', centre: { coordinates: [0, 45] } }, { nom: 'Gaillon', centre: { coordinates: [1.33, 49.16] } }], 75008: [{ nom: 'Paris', centre: { coordinates: [2.31, 48.87] } }] };
let demandes = []; let panne = false;
globalThis.fetch = async (url) => {
  const u = new URL(url); demandes.push(u.searchParams.get('codePostal'));
  assert.equal(u.host, 'geo.api.gouv.fr');
  if (panne) throw new Error('panne');
  return new Response(JSON.stringify(LIEUX[u.searchParams.get('codePostal')] || []));
};
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const visites = await import('./visites.js');
const setGestionSettings = (v) => db.setState('gestion', v);
beforeEach(async () => {
  demandes = []; panne = false;
  db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'visites-'))));
  await setGestionSettings({ emetteur: { nom: 'A', adresse: '1 rue du Test, 27200 Vernon' } });
});
const now = new Date('2026-12-29T09:00:00Z');
const f = (x) => db.addProspect({ secteur: 'garage', effectif: '01', adresse: '1 rue X 27200 VERNON', code_postal: '27200', ville: 'Vernon', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', ...x });

test('autour de Vernon : proches d\'abord, Paris hors rayon, communes demandées une seule fois', async () => {
  await f({ nom: 'Garage Test' }); await f({ nom: 'Garage Gaillon', code_postal: '27600', ville: 'Gaillon', adresse: '2 rue Y 27600 GAILLON' }); await f({ nom: 'Garage Paris', code_postal: '75008', ville: 'Paris', adresse: '3 rue Z 75008 PARIS' });
  const v = await visites.vue({ rayon: 20, now });
  assert.deepEqual(v.villes.map((x) => [x.ville, x.km, x.fiches.length]), [['Vernon', 0, 1], ['Gaillon', 13, 1]]);
  assert.match(v.villes[0].fiches[0].carte, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  const n = demandes.length; await visites.vue({ rayon: 20, now }); assert.equal(demandes.length, n);
});

test('on ne va pas chez les gens, ni chez ceux qui refusent la prospection, ni chez les déjà refusés', () => {
  const p = { adresse: 'x', code_postal: '27200', statut: 'a_appeler', secteur: 'plomberie', effectif: '02' };
  assert.ok(visites.visitable(p, now));
  assert.ok(!visites.visitable({ ...p, entrepreneur_individuel: true }, now));
  assert.ok(visites.visitable({ ...p, entrepreneur_individuel: true, secteur: 'coiffure' }, now));
  assert.ok(!visites.visitable({ ...p, opposition_prospection: true }, now));
  for (const statut of ['refuse', 'stop', 'rdv', 'signe', 'repondu']) assert.ok(!visites.visitable({ ...p, statut }, now), statut);
  assert.ok(!visites.visitable({ ...p, statut: 'ecarte', raison_ecart: 'Filiale de grand groupe' }, now));
});

test('compte rendu : absent, intéressé, RDV, annulation complète', async () => {
  const p = await f({ nom: 'Garage Test' });
  await visites.noter(p.id, { resultat: 'absent' }, { now });
  assert.equal((await visites.vue({ now })).total, 0);
  assert.equal((await visites.vue({ now: new Date('2027-01-06T09:00:00Z') })).total, 1);
  const t2 = new Date('2026-12-30T09:00:00Z');
  await assert.rejects(visites.noter(p.id, { resultat: 'interesse' }, { now: t2 }), /numéro/);
  await visites.noter(p.id, { resultat: 'interesse', telephone: '06 00 00 00 12', email: 'Garage@Exemple.fr' }, { now: t2 });
  let x = await db.getProspect(p.id);
  assert.deepEqual([x.statut, x.telephone, x.email, x.raison_ecart, x.rappel_le], ['a_appeler', '06 00 00 00 12', 'garage@exemple.fr', null, '2027-01-04T09:00:00.000Z']);
  assert.equal((await visites.vue({ now: t2 })).total, 0, 'rappel convenu : plus dans la tournée');
  await visites.annuler(p.id, { now: t2 });
  x = await db.getProspect(p.id);
  assert.deepEqual([x.statut, x.telephone, x.email, x.raison_ecart, x.visites.length], ['ecarte', null, null, 'Aucun e-mail ni téléphone trouvé', 1]);
  await visites.noter(p.id, { resultat: 'rdv', rdv_le: '2027-01-05T09:00:00Z', confirmer: true, email: 'garage@exemple.fr' }, { now: t2 });
  x = await db.getProspect(p.id);
  assert.deepEqual([x.statut, x.rdv_mode, x.rdv_confirmer], ['rdv', 'sur_place', true]);
});

test('annuaire en panne : message clair, rien de cassé', async () => {
  panne = true; await f({ nom: 'Garage Test' });
  const v = await visites.vue({ now });
  assert.match(v.panne, /réessaie/); assert.equal(v.total, 0);
  await assert.rejects(visites.vue({ depart: 'abc', now }), /code postal/);
});

test('registre pas encore lu : pas dans la tournée, mais annoncé ; fermée ou opposée : jamais', async () => {
  await f({ nom: 'Garage Test', siren: '900000017' }); await f({ nom: 'Garage Lu', siren: '900000025', registre_vu: '2026-12-20' });
  await f({ nom: 'Garage Fermé', siren: '900000033', registre_vu: '2026-12-20', fermee: true });
  const v = await visites.vue({ now });
  assert.deepEqual([v.total, v.a_verifier, v.villes[0].fiches[0].nom], [1, 1, 'Garage Lu']);
});

test('communes pas encore situées : le nombre est donné', async () => {
  panne = true; await f({ nom: 'Garage Test' }); await db.setState('communes', { '27200|vernon': [49.09, 1.48] });
  await f({ nom: 'Garage Gaillon', code_postal: '27600', ville: 'Gaillon' });
  const v = await visites.vue({ now });
  assert.deepEqual([v.total, v.a_situer], [1, 1]);
});

test('intéressé après des appels sans réponse : le compteur repart de zéro ; un client visité reste client', async () => {
  const p = await f({ nom: 'Garage Test', telephone: '02 00 00 00 17', statut: 'a_appeler', raison_ecart: null, injoignable: 3 });
  assert.equal((await visites.noter(p.id, { resultat: 'interesse' }, { now })).injoignable, 0);
  assert.equal((await visites.annuler(p.id, { now })).injoignable, 3);
  const c = await f({ nom: 'Client Exemple', telephone: '02 00 00 00 18', statut: 'signe', raison_ecart: null });
  assert.equal((await visites.noter(c.id, { resultat: 'interesse' }, { now })).statut, 'signe');
});
