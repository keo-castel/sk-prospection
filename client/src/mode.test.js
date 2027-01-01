// La version simple prend le relais quand il faut, et jamais contre un choix fait à la main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { panne, RAISONS, decider, empechement } from './mode.js';

const rien = () => null;
const base = { choix: null, secours: null, essai: 0, maintenant: 1_000_000, empeche: rien };

test('par défaut : la tour, ou la version simple si l\'appareil est trop juste', () => {
  assert.deepEqual(decider(base), { tour: true, raison: null });
  assert.deepEqual(decider({ ...base, empeche: () => 'faible' }), { tour: false, raison: 'faible' });
});
test('le choix à la main l\'emporte sur la mesure de l\'appareil', () => {
  assert.equal(decider({ ...base, choix: 'tour', empeche: () => 'faible' }).tour, true);
  assert.equal(decider({ ...base, choix: 'simple' }).tour, false);
});
test('un plantage ou une tour trop lente ramène à la version simple, même si la tour avait été choisie', () => {
  assert.deepEqual(decider({ ...base, choix: 'tour', essai: 900_000 }), { tour: false, raison: 'bug', retenir: true });
  assert.deepEqual(decider({ ...base, choix: 'tour', secours: 'lent' }), { tour: false, raison: 'lent' });
});
test('une tour qui s\'ouvre dans un autre onglet n\'est pas un plantage', () => {
  assert.equal(decider({ ...base, essai: 995_000 }).tour, true);
});
test('ce qui empêche la tour', () => {
  const bon = { memoire: 8, coeurs: 8, economie: false, carte: () => true };
  assert.equal(empechement(bon), null);
  assert.equal(empechement({ ...bon, memoire: 2 }), 'faible');
  assert.equal(empechement({ ...bon, coeurs: 2 }), 'faible');
  assert.equal(empechement({ ...bon, economie: true }), 'donnees');
  assert.equal(empechement({ ...bon, carte: () => false }), '3d');
  // Safari et Firefox ne disent pas la mémoire : on ne les écarte pas pour ça.
  assert.equal(empechement({ ...bon, memoire: undefined }), null);
  for (const r of ['3d', 'faible', 'donnees', 'lent', 'bug']) assert.ok(RAISONS[r]);
});

test('un fichier introuvable ne compte pas comme une panne de l\'appareil', () => {
  for (const m of ['Failed to fetch dynamically imported module: /assets/Visite-1.js', 'error loading dynamically imported module', 'Importing a module script failed.', 'Unable to preload CSS for /assets/x.css']) assert.equal(panne(new Error(m)), 'reseau', m);
  assert.equal(panne(new Error('x is not a function')), 'bug');
  assert.equal(panne(null), 'bug');
});
