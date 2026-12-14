// Coût de l'IA : calcul à partir des jetons renvoyés par l'API, compteur par tâche, écran Réglages et bilan du soir.
// Recherche de site sur Haiku avec la recherche web de base et 2 recherches au plus.
// Sans réseau : l'API Claude est simulée, stockage en mémoire. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'TAVILY_API_KEY', 'GEMINI_API_KEY',
  'CLAUDE_MODEL', 'CLAUDE_EFFORT', 'CLAUDE_MODEL_RAPIDE', 'CLAUDE_MODEL_STANDARD', 'CLAUDE_MODEL_EXPERT']) delete process.env[k];
process.env.AI_PROVIDER = 'claude';
process.env.ANTHROPIC_API_KEY = 'cle-de-test';

// Fausse API Claude : on garde chaque requête, on répond comme l'API (usage compris).
const requetes = [];
let reponse = null;
const reel = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url instanceof Request ? url.url : url);
  if (!u.startsWith('https://api.anthropic.com/v1/messages')) throw new Error(`réseau coupé dans les tests : ${u}`);
  const corps = JSON.parse(init.body || (url instanceof Request ? await url.text() : '{}'));
  requetes.push(corps);
  return new Response(JSON.stringify(reponse(corps)), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let couts; let tasks; let api; let supervision;
before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  couts = await import('./ai/couts.js');
  tasks = await import('./ai/tasks.js');
  api = await import('./api.js');
  supervision = await import('./supervision.js');
});

const proche = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('coût d\'un appel : grille officielle par modèle, cache et recherches web compris', () => {
  // Sonnet : 10 000 jetons en entrée, 1 000 en sortie, 2 000 lus en cache, 2 recherches.
  const s = couts.coutAppel('claude-sonnet-5-5', { input_tokens: 10_000, output_tokens: 1_000, cache_read_input_tokens: 2_000, server_tool_use: { web_search_requests: 2 } });
  proche(s.usd, (10_000 * 2 + 1_000 * 10 + 2_000 * 0.1) / 1e6 + 0.02);
  assert.deepEqual([s.entree, s.sortie, s.cache, s.recherches], [10_000, 1_000, 2_000, 2]);
  // Haiku : tarif réduit jusqu'à 100 000 jetons d'entrée, plus cher au-delà.
  proche(couts.coutAppel('claude-haiku-5-5', { input_tokens: 50_000, output_tokens: 500 }).usd, (50_000 * 0.1 + 500 * 0.5) / 1e6);
  proche(couts.coutAppel('claude-haiku-5-5', { input_tokens: 90_000, cache_creation_input_tokens: 20_000, output_tokens: 500 }).usd,
    (90_000 * 0.5 + 20_000 * 0.625 + 500 * 2.5) / 1e6);
  // Modèle inconnu : compté au prix d'Opus, pour ne jamais sous-estimer.
  proche(couts.coutAppel('claude-nouveau-6', { input_tokens: 1_000, output_tokens: 100 }).usd, (1_000 * 4 + 100 * 20) / 1e6);
  assert.equal(couts.coutAppel('claude-opus-5-5', undefined).usd, 0);
});

test('résumé : aujourd\'hui, le mois, chaque tâche triée par coût, taux de sites trouvés', () => {
  const r = couts.resumeCouts([
    { jour: '2026-11-30', tache: 'site', modele: 'claude-sonnet-5-5', appels: 9, recherches: 9, micro_usd: 900_000, essais: 9, succes: 3 },
    { jour: '2026-12-01', tache: 'site', modele: 'claude-haiku-5-5', appels: 10, recherches: 20, micro_usd: 250_000, essais: 10, succes: 4 },
    { jour: '2026-12-02', tache: 'message', modele: 'claude-sonnet-5-5', appels: 5, recherches: 0, micro_usd: 400_000, essais: 0, succes: 0 },
    { jour: '2026-12-02', tache: 'site', modele: '-', appels: 0, recherches: 0, micro_usd: 0, essais: 2, succes: 1 },
  ], '2026-12-02');
  proche(r.aujourdhui, 0.4);
  proche(r.mois, 0.65);
  assert.equal(r.depuis, '2026-12-01');
  assert.deepEqual(r.parTache.map((t) => t.tache), ['message', 'site']);
  assert.deepEqual(r.site, { essais: 12, succes: 5 });
  assert.deepEqual(r.parJour.map((d) => d.jour), ['2026-11-30', '2026-12-01', '2026-12-02']);
});

test('recherche de site : Haiku, recherche web de base, 2 recherches au plus ; appel compté avec son coût', async () => {
  reponse = (corps) => ({
    id: 'msg_test', type: 'message', role: 'assistant', model: corps.model, stop_reason: 'end_turn', stop_sequence: null,
    content: [
      { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: 'Menuiserie Exemple Lyon' } },
      { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://menuiserie-exemple.test/', title: 'Menuiserie Exemple', encrypted_content: 'x' }] },
      { type: 'text', text: '{"url": "https://menuiserie-exemple.test/"}' },
    ],
    usage: { input_tokens: 20_000, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 2 } },
  });
  const url = await tasks.findWebsiteAI({ nom: 'Menuiserie Exemple', siren: '000000000', ville: 'Lyon' });
  assert.equal(url, 'https://menuiserie-exemple.test/');
  const req = requetes.at(-1);
  assert.equal(req.model, 'claude-haiku-5-5');
  assert.deepEqual(req.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }]);
  assert.ok(!('fallbacks' in req), 'pas de repli serveur sur Haiku');

  const r = couts.resumeCouts(await db.coutsIA(1), db.jourIA());
  const site = r.parTache.find((t) => t.tache === 'site');
  assert.equal(site.appels, 1);
  assert.equal(site.recherches, 2);
  assert.equal(site.essais, 1);
  proche(site.usd, (20_000 * 0.1 + 300 * 0.5) / 1e6 + 0.02);
});

test('les autres tâches restent sur la recherche filtrée, et tout appel est compté', async () => {
  reponse = (corps) => ({
    id: 'msg_test2', type: 'message', role: 'assistant', model: corps.model, stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: '{"ok": true}' }],
    usage: { input_tokens: 1_000, output_tokens: 100 },
  });
  const { searchJSON, generateJSON } = await import('./ai/providers.js');
  await searchJSON({ tache: 'marche', system: 's', prompt: 'p', maxSearches: 3 });
  assert.equal(requetes.at(-1).tools[0].type, 'web_search_20260209');
  await generateJSON({ tache: 'message', system: 's', prompt: 'p', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } });
  const r = couts.resumeCouts(await db.coutsIA(1), db.jourIA());
  assert.ok(r.parTache.find((t) => t.tache === 'marche' && t.appels === 1));
  assert.ok(r.parTache.find((t) => t.tache === 'message' && t.appels === 1));
});

test('écran Réglages : coût du jour et du mois, tâches nommées ; bilan du soir avec le coût', async () => {
  await db.noterIA({ tache: 'cahier', modele: 'claude-opus-5-5', appels: 1, usd: 0.5 });
  const r = await api.handle({ method: 'GET', path: '/ia/couts', body: {}, query: {} });
  assert.equal(r.status ?? 200, 200);
  const c = r.json;
  assert.ok(c.aujourdhui > 0.5 && c.mois >= c.aujourdhui);
  assert.equal(c.parTache[0].tache, 'cahier');
  assert.match(c.parTache[0].nom, /·/);
  assert.deepEqual(c.site, { essais: 1, succes: 0 });
  assert.match(await supervision.bilan(), /Coût de l'IA aujourd'hui : 0,5\d \$ \(ce mois-ci : 0,5\d \$ sur 70 \$ de budget\)\./);
});

test('budget du mois : jours de chasse restants, coût mesuré d\'une entreprise, taille de la chasse', async () => {
  const autopilot = await import('./autopilot.js');
  const s = { ...(await db.settings()), timezone: 'Europe/Paris', joursOuvres: true };
  // Mardi 15 décembre 2026 : 13 jours ouvrés jusqu'au 31 (15-18, 21-25, 28-31) ; 17 jours en comptant le week-end.
  const mardi = new Date('2026-12-15T09:00:00Z');
  assert.equal(autopilot.joursRestants(mardi, s), 13);
  assert.equal(autopilot.joursRestants(mardi, { ...s, joursOuvres: false }), 17);
  assert.equal(autopilot.joursRestants(new Date('2027-01-31T12:00:00Z'), s), 1, 'dimanche 31 : aucun jour ouvré restant, jamais 0');
  assert.equal(autopilot.joursRestants(new Date('2026-12-31T23:30:00Z'), s), 21, 'minuit passé à Paris : janvier 2027 commence (21 jours ouvrés)');

  // Mois en cours, budget 70 $ : 40,52 $ déjà dépensés avant le compteur, 10 % gardés pour le reste.
  const nu = (await import('./store/memory.js')).createMemoryStore(null);
  db.useStore(nu);
  const now = new Date();
  const jour = now.toISOString().slice(0, 10);
  await nu.iaAdd({ jour, tache: 'avant-compteur', modele: 'console', micro_usd: 40_520_000 });
  let b = await autopilot.budgetChasse({ ...s, budgetIA: 70 }, now);
  const jours = autopilot.joursRestants(now, s);
  assert.equal(b.coutFiche, autopilot.COUT_FICHE_DEFAUT);
  assert.equal(b.mesure, false);
  assert.equal(b.fichesParJour, Math.floor((63 - 40.52) / jours / 0.05));
  assert.equal(await autopilot.budgetChasse({ ...s, budgetIA: 0 }, now), null, 'budget 0 : pas de limite');

  // Coût mesuré dès 30 entreprises : (site + rédaction + relecture) / entreprises analysées.
  await nu.iaAdd({ jour, tache: 'chasse', modele: '-', essais: 40 });
  await nu.iaAdd({ jour, tache: 'site', modele: 'claude-haiku-5-5', appels: 40, micro_usd: 1_000_000 });
  await nu.iaAdd({ jour, tache: 'message', modele: 'claude-sonnet-5-5', appels: 16, micro_usd: 600_000 });
  await nu.iaAdd({ jour, tache: 'cahier', modele: 'claude-opus-5-5', appels: 1, micro_usd: 400_000 });
  b = await autopilot.budgetChasse({ ...s, budgetIA: 70 }, now);
  assert.equal(b.mesure, true);
  proche(b.coutFiche, 1.6 / 40);
  assert.equal(b.fichesParJour, Math.floor(Math.max(0, 63 - 42.52) / jours / 0.04));

  // Taille : la plus petite entre file d'attente, taille réglée et budget ; budget épuisé : pas de chasse.
  const reglee = { ...s, hunt: { ...s.hunt, max: 80 }, dailyHunt: { ...s.dailyHunt, adaptee: false } };
  assert.equal(await autopilot.tailleChasse(reglee, { fichesParJour: 30 }), 30);
  assert.equal(await autopilot.tailleChasse(reglee, { fichesParJour: 500 }), 80);
  assert.equal(await autopilot.tailleChasse(reglee, { fichesParJour: 4 }), 0);
  assert.equal(await autopilot.tailleChasse(reglee), 80, 'sans budget : comme avant');
  b = await autopilot.budgetChasse({ ...s, budgetIA: 40 }, now);
  assert.equal(b.fichesParJour, 0, 'déjà au-delà du budget');

  // Réglage : borné, entier.
  assert.equal((await db.updateSettings({ budgetIA: 85.4 })).budgetIA, 85);
  assert.equal((await db.updateSettings({ budgetIA: -3 })).budgetIA, 0);
});

test("un compteur en panne ne bloque jamais le travail", async () => {
  const store = (await import('./store/memory.js')).createMemoryStore(null);
  store.iaAdd = async () => { throw new Error('table absente'); };
  db.useStore(store);
  const err = console.error; console.error = () => {};
  try { await db.noterIA({ tache: 'site', essais: 1 }); } finally { console.error = err; }
});
