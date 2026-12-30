// Tout le QG tient dans la tour : chaque page a sa place, et l'on peut l'ouvrir en cliquant sur quelqu'un ou sur un objet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { SECTIONS } from '../../rubriques.js';
import { TEAM } from '../team.js';
import { AUTRES, ETAGES, ORDRE, PAGES_DE, PIECES, PLACE, direction, etageDe, pagesDeLEtage, pieceDe, portrait, presents, trouver } from './lieux.js';

const PAGES = [...SECTIONS.flatMap((s) => s.pages.map(([id]) => id)).filter((id) => id !== 'home'), 'jour', 'settings'];

test('chaque page du QG a sa place, et rien de plus', () => {
  assert.deepEqual(Object.keys(PLACE).sort(), [...PAGES].sort());
  for (const [page, [piece, qui]] of Object.entries(PLACE)) {
    assert.ok(presents(piece).includes(qui), `${page} : ${qui} n'est pas dans la pièce ${piece}`);
    assert.ok(PAGES_DE[qui].includes(page), `${page} ne s'ouvre pas en cliquant sur ${qui}`);
  }
});

test('chaque page figure à un seul étage, et chaque étage qui a des pages se visite', () => {
  const toutes = ETAGES.flatMap((_, i) => pagesDeLEtage(i));
  assert.deepEqual([...toutes].sort(), [...PAGES].sort());
  ETAGES.forEach((e, i) => { if (pagesDeLEtage(i).length) assert.ok(e.piece, `${e.nom} n'a pas de pièce`); });
});

test('chaque agent est dans une pièce, a un portrait et ouvre au moins une page qui existe', () => {
  for (const { id } of TEAM) {
    const piece = pieceDe(id);
    assert.ok(piece, `${id} n'est dans aucune pièce`);
    assert.equal(PIECES[piece].etage, etageDe(id), `${id} : la pièce et l'étage ne correspondent pas`);
    assert.ok(portrait(id));
  }
  for (const p of ORDRE) for (const id of presents(p)) {
    if (id === 'annuaire') continue;
    assert.ok(PAGES_DE[id]?.length, `${id} n'ouvre rien`);
    for (const page of PAGES_DE[id]) assert.ok(PAGES.includes(page), `${id} : page inconnue ${page}`);
  }
  for (const a of Object.values(AUTRES)) for (const t of a.tetes) assert.ok(portrait(t));
});

test('une page s\'ouvre dans la pièce où l\'on est quand quelqu\'un y travaille dessus, sinon à sa place', () => {
  assert.deepEqual(trouver('review'), ['clients', 'validateur']);
  assert.deepEqual(trouver('review', 'atelier'), ['atelier', 'redacteur']);
  assert.deepEqual(trouver('appels', 'clients', 'briefeur'), ['clients', 'briefeur']);
  assert.deepEqual(trouver('calls', 'atelier', 'developpeur'), ['hall', 'standardiste']);
  assert.deepEqual(trouver('settings', 'direction', 'Samba'), ['direction', 'Samba']);
  for (const page of PAGES) for (const piece of ORDRE) {
    const [p, qui] = trouver(page, piece);
    assert.deepEqual(trouver(page, p, qui), [p, qui]);
  }
});

test('chaque pièce a ses images, et tout le monde y est visible', () => {
  for (const p of ORDRE) {
    for (const t of ['s', 'm', 'l']) assert.ok(existsSync(new URL(`../../../public/siege/360-${p}-${t}.webp`, import.meta.url)), `image 360-${p}-${t} absente`);
    for (const g of PIECES[p].gens) { const [l, h] = direction(PIECES[p], g); assert.ok(Math.abs(l) <= 180 && Math.abs(h) < 40, `${g[0]} hors de vue`); }
  }
});
