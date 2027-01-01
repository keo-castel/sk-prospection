import test from 'node:test';
import assert from 'node:assert/strict';
import { ABSENCE, dire, noterVisite, resume } from './absence.js';

const boite = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const H = 3600_000;

test('retour après une absence : la visite d\'avant, pendant une heure, puis plus rien', () => {
  const b = boite(); const t = Date.parse('2027-01-04T18:00:00Z');
  assert.equal(noterVisite(t, b), null, 'première fois sur cet appareil');
  assert.equal(noterVisite(t + H, b), null, 'absence trop courte');
  const retour = t + H + ABSENCE + 1;
  assert.equal(noterVisite(retour, b), new Date(t + H).toISOString());
  assert.equal(noterVisite(retour + 30 * 60_000, b), new Date(t + H).toISOString(), 'la phrase reste le temps de la lire');
  assert.equal(noterVisite(retour + H + 1, b), null);
  assert.equal(noterVisite(t, { getItem() { throw new Error('bloqué'); } }), null);
});

test('la phrase dit le moment et seulement ce qui s\'est passé', () => {
  const now = new Date(2027, 0, 5, 9, 0);
  assert.equal(dire(new Date(2027, 0, 5, 4, 5), now), '4 h 05');
  assert.equal(dire(new Date(2027, 0, 4, 18, 0), now), 'hier, 18 h');
  assert.equal(dire(new Date(2027, 0, 1, 18, 12), now), 'vendredi, 18 h 12');
  assert.equal(dire(new Date(2026, 11, 24, 18, 12), now), 'le 24 décembre');
  const depuis = new Date(2027, 0, 4, 18, 12).toISOString();
  assert.equal(resume({ depuis, messages: 12, reponses: 1, rdv: 2 }, now), 'Depuis hier, 18 h 12 : 1 réponse reçue, 2 rendez-vous notés et 12 messages partis.');
  assert.equal(resume({ depuis, messages: 1, reponses: 0, rdv: 0 }, now), 'Depuis hier, 18 h 12 : 1 message parti.');
  assert.equal(resume({ depuis, messages: 0, reponses: 0, rdv: 0 }, now), null);
  assert.equal(resume(null, now), null);
});
