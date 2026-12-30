// Le QG sur notre serveur (serveur/) : mêmes fonctions, horaires, limites et en-têtes que sur Netlify.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cestLHeure, blocDe, limiteur, entetesDesPages } from '../serveur/outils.mjs';

const racine = fileURLToPath(new URL('..', import.meta.url));
const lire = (f) => fs.readFileSync(path.join(racine, f), 'utf8');

test('horaires : les mêmes que sur Netlify, en heure UTC', () => {
  const tick = lire('netlify/functions/tick.mjs').match(/schedule: '([^']+)'/)[1];
  const we = lire('netlify/functions/weekend.mjs').match(/schedule: '([^']+)'/)[1];
  const a = (h, d) => cestLHeure(h, new Date(d));
  assert.equal(a(tick, '2027-01-04T06:00:30Z'), true, 'lundi 6 h');
  assert.equal(a(tick, '2027-01-04T05:55:00Z'), false, 'lundi avant 6 h');
  assert.equal(a(tick, '2027-01-08T19:55:00Z'), true, 'vendredi 19 h 55');
  assert.equal(a(tick, '2027-01-08T20:00:00Z'), false);
  assert.equal(a(tick, '2027-01-04T10:03:00Z'), false, 'seulement toutes les 5 minutes');
  assert.equal(a(tick, '2027-01-09T10:00:00Z'), false, 'jamais le samedi');
  assert.equal(a(we, '2027-01-09T10:15:00Z'), true, 'samedi');
  assert.equal(a(we, '2027-01-10T19:45:00Z'), true, 'dimanche');
  assert.equal(a(we, '2027-01-11T10:15:00Z'), false, 'pas le lundi');
  let n = 0;
  for (let t = Date.UTC(2027, 0, 4); t < Date.UTC(2027, 0, 11); t += 60_000) if (cestLHeure(tick, new Date(t))) n++;
  assert.equal(n, 5 * 14 * 12, 'un passage toutes les 5 minutes, 14 heures par jour, 5 jours');
});

test('limite par adresse : par visiteur, remise à zéro, IPv6 par bloc', () => {
  let t = 1000;
  const l = limiteur({ windowSize: 180, windowLimit: 3 }, () => t);
  assert.deepEqual([l('1.2.3.4'), l('1.2.3.4'), l('1.2.3.4')], [0, 0, 0]);
  assert.equal(l('1.2.3.4'), 180);
  assert.equal(l('1.2.3.5'), 0, 'un autre visiteur passe');
  t += 181_000;
  assert.equal(l('1.2.3.4'), 0);
  assert.equal(blocDe('2001:db8:1:2:aaaa::1'), blocDe('2001:0db8:0001:0002:ffff:1:2:3'));
  assert.notEqual(blocDe('2001:db8:1:2::1'), blocDe('2001:db8:1:3::1'));
  assert.equal(blocDe('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(blocDe('::1'), blocDe('0:0:0:0:0:0:0:1'));
});

test('en-têtes des pages : tous ceux de netlify.toml', () => {
  const h = entetesDesPages(path.join(racine, 'netlify.toml'));
  for (const n of ['Content-Security-Policy', 'X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'X-Robots-Tag']) assert.ok(h[n], n);
  assert.match(h['Content-Security-Policy'], /frame-ancestors 'none'$/);
});

// ---------- Le vrai programme, avec une base vide en fichier et sans aucune clé extérieure ----------
const donnees = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-serveur-'));
const port = 39000 + (process.pid % 900);
const CLE = 'cle-du-formulaire', SECRET = 'secret-du-worker';
let sortie = '';
const env = { PATH: process.env.PATH, HOME: donnees, PORT: String(port), URL: 'https://qg.exemple.test', QG_TACHES: 'non', ALLOWED_EMAILS: 'essai@exemple.fr', SKP_DATA_DIR: donnees, DEMANDE_SECRET: CLE, WORKER_SECRET: SECRET };
const enfant = spawn(process.execPath, ['serveur/index.mjs'], { cwd: racine, env });
enfant.stdout.on('data', (d) => { sortie += d; }); enfant.stderr.on('data', (d) => { sortie += d; });
after(() => { enfant.kill('SIGKILL'); fs.rmSync(donnees, { recursive: true, force: true }); });

// http plutôt que fetch : l'adresse part telle quelle, « .. » compris.
const appel = (chemin, { methode = 'GET', entetes = {}, corps } = {}) => new Promise((ok, ko) => {
  const r = http.request({ host: '127.0.0.1', port, path: chemin, method: methode, headers: entetes }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => ok({ statut: res.statusCode, entetes: res.headers, texte: t })); });
  r.on('error', ko); r.end(corps);
});
const jusque = async (fn, ms = 15_000) => { for (const fin = Date.now() + ms; Date.now() < fin;) { const v = await fn().catch(() => null); if (v) return v; await new Promise((s) => setTimeout(s, 150)); } throw new Error(`trop long\n${sortie}`); };

test('le serveur répond, et l\'API reste fermée sans compte', async () => {
  await jusque(async () => (await appel('/.interne/version')).statut === 200);
  assert.match(sortie, /tâches planifiées arrêtées/);
  assert.equal((await appel('/api/public/sante')).statut, 200);
  for (const c of ['/api/status', '/api/prospects', '/api/public/../prospects', '/api/public/%2e%2e/prospects', '/api/publicx']) assert.equal((await appel(c)).statut, 401, c);
  const r = await appel('/api/public/sante');
  assert.equal(Object.keys(r.entetes).some((k) => k.startsWith('netlify-')), false);
});

test('les adresses internes ne répondent pas à Internet', async () => {
  const dehors = { 'x-forwarded-for': '9.9.9.9' };
  assert.notEqual((await appel('/.interne/version', { entetes: dehors })).entetes['content-type'], 'application/json');
  assert.equal((await appel('/.netlify/functions/worker', { methode: 'POST', entetes: { ...dehors, 'x-worker-secret': SECRET } })).statut, 404);
  assert.equal((await appel('/.netlify/functions/worker', { methode: 'POST', entetes: { 'x-worker-secret': 'faux' } })).statut, 404);
});

test('le réveil lance un vrai tour, dans son propre programme, qui va au bout', async () => {
  assert.equal((await appel('/.netlify/functions/worker', { methode: 'POST', entetes: { 'x-worker-secret': SECRET } })).statut, 202);
  await jusque(async () => fs.readdirSync(donnees).some((f) => fs.statSync(path.join(donnees, f)).isFile() && /"worker[A-Za-z]*"/.test(fs.readFileSync(path.join(donnees, f), 'utf8'))), 25_000);
  assert.doesNotMatch(sortie, /worker : arrêté/);
});

test('demande du site : signature exigée, puis fiche créée', async () => {
  const corps = JSON.stringify({ id: 'essai-1', created_at: new Date().toISOString(), data: { nom: 'Essai', entreprise: 'Menuiserie Essai', email: 'contact@menuiserie-essai.fr', message: 'Bonjour, je voudrais un site.' } });
  const b = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
  const tete = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ iss: 'netlify', sha256: crypto.createHash('sha256').update(corps).digest('hex') })}`;
  const jws = `${tete}.${crypto.createHmac('sha256', CLE).update(tete).digest('base64url')}`;
  const envoi = (signature) => appel('/hooks/demande-site', { methode: 'POST', entetes: { 'content-type': 'application/json', ...(signature && { 'x-webhook-signature': signature }) }, corps });
  assert.equal((await envoi()).statut, 403);
  assert.deepEqual(JSON.parse((await envoi(jws)).texte), { ok: true });
});

test('corps trop lourd refusé, limite publique par visiteur', async () => {
  assert.equal((await appel('/api/public/x', { methode: 'POST', entetes: { 'content-length': '7000000' } })).statut, 413);
  const ip = { 'x-forwarded-for': '1.1.1.1, 7.7.7.7' };
  let dernier;
  for (let i = 0; i < 181; i++) dernier = await appel('/api/public/sante', { entetes: ip });
  assert.equal(dernier.statut, 429);
  assert.ok(+dernier.entetes['retry-after'] > 0);
  assert.equal((await appel('/api/public/sante', { entetes: { 'x-forwarded-for': '7.7.7.8' } })).statut, 200, 'les autres passent');
  for (let i = 0; i < 181; i++) dernier = await appel('/api/public/sante');
  assert.equal(dernier.statut, 200, 'la vérification de santé de la machine n\'est pas comptée');
});

test('arrêt en douceur', async () => {
  const fin = new Promise((ok) => enfant.on('exit', ok));
  enfant.kill('SIGTERM');
  assert.equal(await fin, 0);
});
