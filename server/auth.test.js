import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireUser, workerSecret, compteAutorise } from '../netlify/lib/auth.mjs';

const req = (token) => new Request('https://x.test/api/status', { headers: token ? { authorization: `Bearer ${token}` } : {} });

test('accès refusé tant que ALLOWED_EMAILS est vide', async () => {
  delete process.env.ALLOWED_EMAILS;
  await assert.rejects(requireUser(req('t')), (e) => e.status === 503);
});

test('accès refusé sans session', async () => {
  process.env.ALLOWED_EMAILS = 'keo@sk-automation.fr';
  await assert.rejects(requireUser(req(null)), (e) => e.status === 401);
});

test('secret du worker stable et dérivé de la clé serveur', () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'abc';
  delete process.env.WORKER_SECRET;
  assert.equal(workerSecret(), workerSecret());
  assert.equal(workerSecret().length, 64);
});

test('compte autorisé : adresse de la liste et confirmée par e-mail', () => {
  const liste = ['keo@sk-automation.fr'];
  assert.equal(compteAutorise({ email: 'Keo@sk-automation.fr', email_confirmed_at: '2026-12-01T10:00:00Z' }, liste), true);
  assert.equal(compteAutorise({ email: 'keo@sk-automation.fr', email_confirmed_at: null }, liste), false, 'compte créé mais jamais confirmé');
  assert.equal(compteAutorise({ email: 'autre@exemple.fr', email_confirmed_at: '2026-12-01T10:00:00Z' }, liste), false);
  assert.equal(compteAutorise(null, liste), false);
});
