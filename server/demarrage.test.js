// Le serveur en ligne s'endort entre deux visites : ce qu'il charge au réveil, quelqu'un l'attend devant son écran. Et la
// base est loin de lui : des questions posées l'une après l'autre s'additionnent. Ces tests gardent le QG rapide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SMTP_HOST', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL']) delete process.env[k];

test('réveil léger : les grosses bibliothèques ne sont lues que le jour où l\'on s\'en sert', () => {
  const code = `import { registerHooks } from 'node:module';
    const vus = new Set();
    registerHooks({ load(u, c, suite) { const m = u.match(/node_modules\\/((?:@[^/]+\\/)?[^/]+)/); if (m) vus.add(m[1]); return suite(u, c); } });
    await import(${JSON.stringify(new URL('./api.js', import.meta.url).href)});
    await import(${JSON.stringify(new URL('./autopilot.js', import.meta.url).href)});
    console.log(JSON.stringify([...vus])); process.exit(0);`;
  const vus = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).trim().split('\n').at(-1));
  assert.deepEqual(vus.filter((m) => ['@anthropic-ai/sdk', '@google/genai', 'cheerio', 'undici', 'imapflow', 'nodemailer'].includes(m)), []);
});

test('base lointaine : l\'état du QG et la tournée automatique posent leurs questions en même temps', async () => {
  const db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  const m = createMemoryStore(null); const ATTENTE = 40; let n = 0;
  db.useStore(new Proxy(m, { get: (o, k) => (typeof o[k] === 'function' && k !== 'flush' ? async (...a) => { n += 1; await new Promise((r) => { setTimeout(r, ATTENTE); }); return o[k](...a); } : o[k]) }));
  const api = await import('./api.js');
  const autopilot = await import('./autopilot.js');
  const tours = async (f) => { const t = performance.now(); await f(); return (performance.now() - t) / ATTENTE; };
  await db.settings();
  const statut = await tours(async () => assert.equal((await api.handle({ method: 'GET', path: '/status', query: {}, body: {} })).status, 200));
  assert.ok(statut < 4, `état du QG : ${statut.toFixed(1)} allers-retours d'affilée`);
  n = 0;
  const reveil = await tours(async () => assert.equal(await autopilot.needsWorker(new Date('2026-12-25T10:00:00Z')), null));
  assert.ok(reveil < 3, `tournée : ${reveil.toFixed(1)} allers-retours d'affilée`);
  assert.ok(n <= 4, `tournée : ${n} questions`);
});

test('travail en attente : chaque type réveille le worker et se nomme dans le journal', async () => {
  const db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  const autopilot = await import('./autopilot.js');
  for (const [type, mot] of [['enrich', 'chasse en cours'], ['entretien', 'entretien des fiches'], ['demande', 'demande reçue depuis le site'], ['raccourcir', 'messages en file à raccourcir']]) {
    db.useStore(createMemoryStore(null));
    await db.addJobs([{ type, payload: {} }]);
    assert.equal(await autopilot.needsWorker(new Date('2026-12-25T10:00:00Z')), mot);
  }
});
