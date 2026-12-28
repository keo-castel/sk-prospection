// Porte d'entrée du QG : adresses mal formées, erreurs des pages publiques, en-têtes, limites par adresse IP, export
// CSV, serveur local réservé à cet ordinateur. Sans réseau ; noms inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { demandeEtrangere, seulementCetOrdinateur, ECOUTE } from './local.js';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SMTP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'ALLOWED_EMAILS']) delete process.env[k];
let db; let api; let memoire;
const appel = (method, path, body = {}, query = {}) => api.handle({ method, path, body, query });
const lireSource = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
before(async () => {
  db = await import('./db.js');
  ({ createMemoryStore: memoire } = await import('./store/memory.js'));
  db.useStore(memoire(null));
  api = await import('./api.js');
});

test('« % » isolé dans une adresse : refus poli, jamais un arrêt du serveur', async () => {
  for (const path of ['/public/doc/%', '/public/apercu/%E0%A4%A', '/prospects/%zz']) {
    const r = await appel('GET', path);
    assert.equal(r.status, 400, path);
  }
});

test('erreur imprévue : aucun détail sur une page publique, le détail reste pour l\'équipe', async () => {
  const muet = console.error; console.error = () => {};
  const casse = memoire(null);
  casse.docByToken = async () => { throw new Error('relation "documents" inaccessible, clé service_role'); };
  casse.pList = async () => { throw new Error('relation "prospects" inaccessible'); };
  db.useStore(casse);
  try {
    const r = await appel('GET', '/public/doc/abcdefghijklmnopqrstuvwxyz012345');
    assert.equal(r.status, 500);
    assert.ok(!/relation|service_role/.test(JSON.stringify(r)), JSON.stringify(r));
    assert.match((await appel('GET', '/prospects')).json.error, /prospects/);
  } finally { db.useStore(memoire(null)); console.error = muet; }
});

test('état du QG : une lecture de la base au plus toutes les trente secondes, gardé une minute par Netlify', async () => {
  let lectures = 0;
  const compte = memoire(null);
  const avant = compte.kvGet.bind(compte);
  compte.kvGet = async (k) => { if (k === 'veille') lectures += 1; return avant(k); };
  db.useStore(compte);
  try {
    const l = await Promise.all(Array.from({ length: 50 }, (_, i) => appel('GET', '/public/sante', {}, { v: String(i) })));
    assert.ok(lectures <= 1, `${lectures} lectures`);
    assert.match(l[0].headers['Netlify-CDN-Cache-Control'], /max-age=60/);
    assert.deepEqual(Object.keys(l[0].json).sort(), ['attendu', 'minutes', 'ok']);
  } finally { db.useStore(memoire(null)); }
});

test('export CSV : une formule cachée dans un nom reste un texte', async () => {
  for (const [i, nom] of ['=HYPERLINK("https://piege.example";"Cliquez")', '+33612345678', '-2+3', '@SUM(1)', '\t=1+1', ' =1+1', 'Vasset & Fils'].entries()) {
    await db.addProspect({ nom, siren: String(400000000 + i), statut: 'a_valider', score: 12, notes: i ? null : '- rappeler\n=1+1' });
  }
  const { text } = await appel('GET', '/export.csv');
  const cases = [...text.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]);
  assert.ok(cases.length > 50);
  for (const c of cases) assert.ok(!/^\s*[=+@\t\r]/.test(c) && !/^\s*-(?!\d+(?:[.,]\d+)?$)/.test(c), c);
  assert.ok(cases.includes('Vasset & Fils') && cases.includes('12'));
  assert.ok(text.includes(`"'=HYPERLINK(""https://piege.example"";""Cliquez"")"`));
});

test('fonctions Netlify : limites lisibles par Netlify, routes publiques à part, deux règles au plus', async () => {
  const equipe = (await import('../netlify/functions/api.mjs')).config;
  const publique = (await import('../netlify/functions/public.mjs')).config;
  assert.equal(publique.path, '/api/public/*');
  assert.equal(equipe.excludedPath, publique.path);
  for (const c of [equipe, publique]) {
    assert.ok(c.rateLimit.windowSize <= 180, 'fenêtre maximale acceptée par Netlify');
    assert.deepEqual(c.rateLimit.aggregateBy, ['ip', 'domain']);
  }
  // Usage normal : un onglet visible fait 40 demandes par minute au plus ; dix onglets derrière la même box passent.
  assert.ok(equipe.rateLimit.windowLimit >= 10 * 40 * 3);
  assert.ok(publique.rateLimit.windowLimit <= 200);
  // Offre gratuite : deux règles par projet.
  const avecLimite = fs.readdirSync(new URL('../netlify/functions/', import.meta.url)).filter((f) => /rateLimit/.test(lireSource(`netlify/functions/${f}`)));
  assert.equal(avecLimite.length, 2);
});

test('passerelle : sans compte, seules les routes publiques ; corps borné ; rien de gardé en cache', async () => {
  const { traiter, CORPS_PUBLIC_MAX } = await import('../netlify/lib/passerelle.mjs');
  const demande = (path, init) => traiter(new Request(`https://qg.example${path}`, init), { site: { url: 'https://qg.example' } });
  for (const path of ['/api/prospects', '/api/publicx/doc', '/api/public/../prospects', '/api//public/sante', '/api/PUBLIC/sante']) {
    const r = await demande(path);
    assert.ok([401, 503].includes(r.status), `${path} : ${r.status}`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  const s = await demande('/api/public/sante');
  assert.equal(s.status, 200);
  assert.equal(s.headers.get('x-content-type-options'), 'nosniff');
  const gros = await demande(`/api/public/apercu/${'x'.repeat(38)}/rappel`, { method: 'POST', body: JSON.stringify({ message: 'x'.repeat(CORPS_PUBLIC_MAX) }) });
  assert.equal(gros.status, 413);
  const page = await demande(`/api/public/apercu/${'x'.repeat(38)}`);
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/, 'la page d\'aperçu garde ses propres en-têtes');
  assert.match(page.headers.get('cache-control'), /no-store/);
});

test('serveur local : cet ordinateur seulement, jamais une page web étrangère', async () => {
  assert.equal(ECOUTE, '127.0.0.1');
  for (const x of [{ host: 'localhost:3002' }, { host: '127.0.0.1:3002', origin: 'http://127.0.0.1:3002' }, { host: 'localhost:5174', origin: 'http://localhost:5174', site: 'same-origin' }]) assert.equal(demandeEtrangere(x), false, JSON.stringify(x));
  for (const x of [{}, { host: '192.168.1.20:3002' }, { host: 'piege.example' }, { host: 'localhost.piege.example' }, { host: 'localhost:3002', origin: 'https://piege.example' }, { host: 'localhost:3002', origin: 'null' }, { host: 'localhost:3002', site: 'cross-site' }]) assert.equal(demandeEtrangere(x), true, JSON.stringify(x));
  // Dans un vrai serveur.
  const express = (await import('express')).default;
  const app = express();
  app.use('/api', seulementCetOrdinateur);
  app.get('/api/x', (req, res) => res.json({ ok: true }));
  const s = await new Promise((r) => { const x = app.listen(0, ECOUTE, () => r(x)); });
  const statut = (headers) => new Promise((r) => { http.get({ port: s.address().port, host: '127.0.0.1', path: '/api/x', headers }, (res) => { res.resume(); r(res.statusCode); }); });
  assert.equal(await statut({ host: `localhost:${s.address().port}` }), 200);
  assert.equal(await statut({ host: 'piege.example' }), 403);
  assert.equal(await statut({ host: `localhost:${s.address().port}`, origin: 'https://piege.example' }), 403);
  s.close();
  // Le vrai serveur utilise bien l'écoute limitée et le filtre.
  const index = lireSource('server/index.js');
  assert.match(index, /app\.listen\(port, ECOUTE/);
  assert.ok(index.indexOf("app.use('/api', seulementCetOrdinateur)") < index.indexOf('express.json('));
});

test('en-têtes des pages : politique de contenu, encadrement interdit, rien dans les moteurs de recherche', () => {
  const toml = lireSource('netlify.toml');
  const bloc = toml.split(/for = "\/\*"\s+\[headers\.values\]/)[1];
  const e = Object.fromEntries([...bloc.matchAll(/^\s+([A-Za-z-]+) = "(.*)"$/gm)].map((m) => [m[1], m[2]]));
  const csp = Object.fromEntries(e['Content-Security-Policy'].split(';').map((x) => { const [k, ...v] = x.trim().split(/\s+/); return [k, v]; }));
  assert.deepEqual(csp['script-src'], ["'self'"], 'aucun script intégré ni extérieur');
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.ok(csp['connect-src'].includes('https://*.supabase.co'));
  assert.match(e['X-Robots-Tag'], /noindex/);
  assert.equal(e['X-Content-Type-Options'], 'nosniff');
  assert.equal(e['Referrer-Policy'], 'no-referrer');
  // Toute ressource extérieure de la page d'accueil est prévue, et la page n'a pas de script intégré.
  const index = lireSource('client/index.html');
  for (const [, u] of index.matchAll(/(?:href|src)="(https:\/\/[^/"]+)/g)) assert.ok(Object.values(csp).flat().includes(u), u);
  for (const [, attributs] of index.matchAll(/<script([^>]*)>/g)) assert.match(attributs, /src=/);
  assert.match(index, /<meta name="robots" content="noindex/);
});

test('mot de passe : douze caractères pour en créer un, les anciens se connectent toujours', () => {
  assert.match(lireSource('client/src/supabase.js'), /export const MDP_MIN = 12;/);
  assert.match(lireSource('client/src/main.jsx'), /minLength=\{MDP_MIN\}/);
  assert.match(lireSource('client/src/Login.jsx'), /minLength=\{mode === 'up' \? MDP_MIN : undefined\}/);
});
