// Routage des tâches IA : chaque agent sur le modèle et l'effort qui lui conviennent.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reglage, modeleDe, TACHES, tableau } from './ai/routage.js';
import { claudeBase, outilRecherche } from './ai/providers.js';

const ENV = ['CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_MODEL_RAPIDE', 'CLAUDE_MODEL_STANDARD', 'CLAUDE_MODEL_EXPERT'];
beforeEach(() => { for (const k of ENV) delete process.env[k]; });

test('prospection en volume sur Haiku et Sonnet, enjeux sur Opus', () => {
  assert.deepEqual(reglage('relecture'), { model: 'claude-haiku-5-5', effort: 'medium', fallbacks: false });
  assert.deepEqual(reglage('message'), { model: 'claude-sonnet-5-5', effort: 'medium', fallbacks: true });
  assert.deepEqual(reglage('site'), { model: 'claude-haiku-5-5', effort: 'low', fallbacks: false });
  assert.deepEqual(reglage('analyse-appel'), { model: 'claude-opus-5-5', effort: 'high', fallbacks: true });
  assert.deepEqual(reglage('cahier'), { model: 'claude-opus-5-5', effort: 'high', fallbacks: true });
});

test("CLAUDE_MODEL (déjà réglé sur Netlify) ne change que le niveau expert ; chaque niveau a sa variable", () => {
  process.env.CLAUDE_MODEL = 'claude-opus-5-5';
  process.env.CLAUDE_EFFORT = 'medium';
  assert.equal(reglage('relecture').model, 'claude-haiku-5-5');
  assert.equal(reglage('message').model, 'claude-sonnet-5-5');
  process.env.CLAUDE_MODEL = 'claude-fable-5-2';
  assert.equal(modeleDe('expert'), 'claude-fable-5-2');
  process.env.CLAUDE_MODEL_EXPERT = 'claude-opus-5-5';
  assert.equal(modeleDe('expert'), 'claude-opus-5-5');
  process.env.CLAUDE_MODEL_RAPIDE = 'claude-sonnet-5-5';
  assert.deepEqual(reglage('relecture'), { model: 'claude-sonnet-5-5', effort: 'medium', fallbacks: true });
  // Appel sans tâche : comme avant (CLAUDE_MODEL / CLAUDE_EFFORT).
  process.env.CLAUDE_EFFORT = 'low';
  assert.deepEqual(reglage(undefined), { model: 'claude-opus-5-5', effort: 'low', fallbacks: true });
});

test("pas de paramètre de repli serveur sur Haiku 5.5 (il n'en a pas)", () => {
  const h = claudeBase('sys', 'relecture');
  assert.equal(h.model, 'claude-haiku-5-5');
  assert.ok(!('fallbacks' in h) && !('betas' in h));
  assert.deepEqual(h.output_config, { effort: 'medium' });
  const s = claudeBase('sys', 'message');
  assert.equal(s.fallbacks, 'default');
  assert.deepEqual(s.betas, ['server-side-fallback-2026-07-01']);
});

test("recherche web de base sur Haiku, filtrée ailleurs ; chaque tâche citée dans le code existe", () => {
  assert.equal(outilRecherche('claude-haiku-5-5'), 'web_search_20250305');
  assert.equal(outilRecherche('claude-sonnet-5-5'), 'web_search_20260209');
  assert.equal(outilRecherche('claude-opus-5-5'), 'web_search_20260209');
  assert.equal(outilRecherche(reglage('site').model), 'web_search_20250305');
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fichiers = [...fs.readdirSync(dir).map((f) => path.join(dir, f)), ...fs.readdirSync(path.join(dir, 'ai')).map((f) => path.join(dir, 'ai', f))]
    .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  const vues = new Set();
  for (const f of fichiers) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(generateJSON|searchJSON)\(\{ tache: '([\w-]+)'/g)) {
      assert.ok(TACHES[m[2]], `tâche inconnue « ${m[2]} » dans ${path.basename(f)}`);
      vues.add(m[2]);
    }
  }
  for (const id of ['site', 'message', 'relecture', 'reponse', 'analyse-appel', 'cahier', 'compte', 'brief-appel', 'marche', 'posts', 'apercu']) assert.ok(vues.has(id), `tâche ${id} jamais utilisée`);
  assert.equal(tableau().length, 11);
});
