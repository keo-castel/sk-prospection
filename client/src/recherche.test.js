import test from 'node:test';
import assert from 'node:assert/strict';
import { chercherGens, chercherPages, classer, note } from './recherche.js';
import { pageDuQG, toutesLesPages } from './rubriques.js';

const ids = (t, tour) => chercherPages(t, tour).map((p) => p.id);
test('une page se trouve par son nom ou par ce que l\'on y fait, accents et majuscules ignorés', () => {
  assert.equal(ids('Réglages')[0], 'settings');
  assert.equal(ids('reglages')[0], 'settings');
  assert.equal(ids('facture')[0], 'gestion');
  assert.equal(ids('devis')[0], 'gestion');
  assert.equal(ids('suiv')[0], 'tracker');
  assert.equal(ids('objections')[0], 'closing');
  assert.ok(ids('rendez-vous').includes('appels'));
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('to').filter((x) => x === 'autopilot'), [], 'deux lettres au milieu d\'un mot ne suffisent pas');
});
test('la liste du jour existe dans la tour, l\'accueil dans la version simple', () => {
  assert.ok(ids('a faire', true).includes('jour')); assert.ok(!ids('a faire', false).includes('jour'));
  assert.ok(ids('accueil', false).includes('home')); assert.ok(!ids('accueil', true).includes('home'));
  for (const id of toutesLesPages()) { const nom = pageDuQG(id).label; assert.ok([...ids(nom, true), ...ids(nom, false)].includes(id), `${nom} ne se trouve pas`); }
});
test('quelqu\'un de l\'équipe, par son prénom ou son métier ; les entreprises dont le nom commence ainsi d\'abord', () => {
  assert.equal(chercherGens('lea')[0].id, 'facteur');
  assert.equal(chercherGens('ines')[0].id, 'superviseur');
  assert.ok(chercherGens('développeur').some((a) => a.id === 'developpeur'));
  assert.deepEqual(classer([{ nom: 'Garage Martin' }, { nom: 'Autre', ville: 'Martin-Église' }, { nom: 'Martin Toiture' }], 'martin').map((p) => p.nom), ['Martin Toiture', 'Garage Martin', 'Autre']);
  assert.equal(note('Plomberie Osquin', 'osq'), 2);
});
