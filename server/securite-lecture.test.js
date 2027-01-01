// Lecture des sites inconnus (prospects, site actuel d'un client) : taille et durée bornées, pages piégées refusées,
// réseau interne inaccessible même par redirection. Serveur local pour la vraie décompression ; noms inventés.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { lire, verifierAdresse, ipInterne, nomInterdit, MAX_OCTETS } from './reseau.js';
import { lireHtml, borne, preparerLecture, PROFONDEUR_MAX, NOEUDS_MAX } from './html.js';
import { analyzeHtml, extractContacts, auditSite, fetchPage } from './site.js';

const PUBLIC = async () => [{ address: '93.184.216.34', family: 4 }];
let serveur; let port; let bombe; let envoyes = 0;
before(async () => {
  // 1,2 Go de zéros une fois décompressé, environ 1 Mo sur le fil.
  const bloc = zlib.gzipSync(Buffer.alloc(60_000_000, 0x20), { level: 9 });
  bombe = Array.from({ length: 20 }, () => bloc);
  serveur = http.createServer((req, res) => {
    if (req.url === '/bombe') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      envoyes = 0;
      const suite = () => { if (envoyes < bombe.length && !res.destroyed) res.write(bombe[envoyes++], suite); else res.end(); };
      suite();
    } else if (req.url === '/lent') {
      res.writeHead(200, { 'content-type': 'text/html' });
      const t = setInterval(() => res.write('<p>'), 50);
      res.on('close', () => clearInterval(t));
    } else if (req.url === '/interne') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
    } else if (req.url === '/boucle') {
      res.writeHead(302, { location: '/boucle' }).end();
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<h1>Vasset Plomberie</h1><a href="mailto:contact@vasset.example">écrire</a>');
    }
  });
  await new Promise((r) => { serveur.listen(0, '127.0.0.1', r); });
  port = serveur.address().port;
});
after(() => { serveur.closeAllConnections(); serveur.close(); });
// Le domaine inventé est servi par la machine locale, par la vraie fonction fetch (donc avec sa vraie décompression).
const reelFetch = globalThis.fetch;
const demandes = [];
const local = (url, init) => { demandes.push(String(url)); return reelFetch(String(url).replace(/^https?:\/\/vasset\.example/, `http://127.0.0.1:${port}`), init); };

await preparerLecture();

test('page compressée piégée : arrêt net à 3 Mo, sans tout décompresser', async () => {
  const avant = process.memoryUsage().rss;
  const t = Date.now();
  const r = await lire('https://vasset.example/bombe', { fetchImpl: local, lookup: PUBLIC });
  assert.equal(r.octets.length, MAX_OCTETS);
  assert.equal(r.tronque, true);
  assert.ok(Date.now() - t < 5000);
  assert.ok(process.memoryUsage().rss - avant < 300e6, `mémoire : ${Math.round((process.memoryUsage().rss - avant) / 1e6)} Mo de plus`);
  const petite = await lire('https://vasset.example/', { fetchImpl: local, lookup: PUBLIC });
  assert.equal(petite.tronque, false);
  assert.match(petite.octets.toString(), /Vasset Plomberie/);
});

test('site qui répond au compte-gouttes : coupé au délai prévu', async () => {
  const t = Date.now();
  await assert.rejects(lire('https://vasset.example/lent', { fetchImpl: local, lookup: PUBLIC, timeout: 500 }), (e) => /abort|timeout/i.test(`${e.name} ${e.message}`));
  assert.ok(Date.now() - t < 2000);
});

test('réseau interne : refusé avant la requête, même après une redirection ou derrière un vrai nom', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', '224.0.0.1', '255.255.255.255']) assert.ok(ipInterne(ip), ip);
  for (const ip of ['93.184.216.34', '172.32.0.1', '8.8.8.8', '2606:2800:220:1::1', '::ffff:8.8.8.8']) assert.ok(!ipInterne(ip), ip);
  for (const h of ['localhost', 'qg.localhost', 'metadata.google.internal', 'routeur', 'nas.local', '127.0.0.1', '[::1]', 'localhost.', '']) assert.ok(nomInterdit(h), h);
  assert.ok(!nomInterdit('www.vasset-exemple.fr'));

  demandes.length = 0;
  const refuse = (url, lookup = PUBLIC) => assert.rejects(lire(url, { fetchImpl: local, lookup }), (e) => e.interdit === true, url);
  for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://localhost/', 'https://vasset.example:8443/', 'http://a:b@vasset.example/', 'file:///etc/passwd', 'ftp://vasset.example/']) await refuse(url);
  // Vrai nom de domaine qui pointe chez nous.
  await refuse('https://piege.example/', async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.8', family: 4 }]);
  assert.deepEqual(demandes, [], 'aucune requête envoyée');
  await refuse('https://vasset.example/interne');
  assert.deepEqual(demandes, ['https://vasset.example/interne'], "la redirection interne n'est pas suivie");
  await assert.rejects(lire('https://vasset.example/boucle', { fetchImpl: local, lookup: PUBLIC }), /Trop de redirections/);
  await assert.rejects(verifierAdresse('https://vasset.example/', { lookup: () => new Promise(() => {}), delai: 50 }), /trop lent/);
});

test('adresse refusée : pas de second essai en HTTP', async () => {
  let appels = 0;
  globalThis.fetch = async () => { appels += 1; return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }); };
  try { await assert.rejects(fetchPage('https://vasset.example/'), /Adresse refusée/); } finally { globalThis.fetch = reelFetch; }
  assert.equal(appels, 1);
});

test('page piégée : refusée vite, au lieu de bloquer le serveur', () => {
  const attributs = Array.from({ length: 400 }, (_, i) => `<b a${i}>`).join('');
  const pages = {
    imbriquee: '<div>'.repeat(600_000),
    juste_trop: `${'<div>'.repeat(PROFONDEUR_MAX + 1)}x`,
    multipliee: `<p>${attributs}${'<p>x'.repeat(100_000)}`,
    large: '<br>'.repeat(NOEUDS_MAX + 10),
    modeles: '<template>'.repeat(100_000),
  };
  for (const [nom, html] of Object.entries(pages)) {
    const t = Date.now();
    assert.throws(() => analyzeHtml(html, { url: 'https://vasset.example/' }), (e) => e.page_refusee === true, nom);
    assert.throws(() => extractContacts(html, ''), (e) => e.page_refusee === true, nom);
    assert.ok(Date.now() - t < 5000, `${nom} : ${Date.now() - t} ms`);
  }
  // Recherche du générateur sur une balise jamais fermée : temps proportionnel à la taille.
  const t = Date.now();
  analyzeHtml('<meta generator '.repeat(180_000), { url: 'https://vasset.example/' });
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});

test('vraie page, même fournie : lue comme avant', () => {
  const produits = Array.from({ length: 4000 }, (_, i) => `<li><a href="/p/${i}">Réalisation ${i}</a></li>`).join('');
  const html = `<!doctype html><html><head><title>Vasset</title><meta name="generator" content="WordPress 6.4"></head><body>${'<div>'.repeat(120)}<p>électriques.</p><p>contact@vasset.example</p><script>x()</script><ul>${produits}</ul>${'</div>'.repeat(120)}</body></html>`;
  const a = analyzeHtml(html, { url: 'https://vasset.example/' });
  assert.equal(a.cms, 'WordPress');
  assert.equal(a.wpVersion, '6.4');
  assert.match(a.text, /^électriques\. contact@vasset\.example Réalisation 0 Réalisation 1 /);
  assert.ok(!a.text.includes('x()'));
  assert.equal(lireHtml(html)('li').length, 4000);
});

test('durée d\'analyse bornée : calcul ou recherche sans fin interrompus', () => {
  for (const f of [() => { for (;;); }, () => /^(a+)+$/.test(`${'a'.repeat(60)}!`)]) {
    const t = Date.now();
    assert.throws(() => borne(f, 200), /trop longue à analyser/);
    assert.ok(Date.now() - t < 1500);
  }
  assert.equal(borne(() => 42), 42);
  assert.throws(() => borne(() => { throw new TypeError('autre erreur'); }), TypeError);
});

test('audit : un site piégé donne une erreur claire, pas un blocage', async () => {
  globalThis.fetch = async () => new Response('<div>'.repeat(300_000), { headers: { 'content-type': 'text/html' } });
  try { await assert.rejects(auditSite('https://vasset.example/'), /trop imbriquée/); } finally { globalThis.fetch = reelFetch; }
});
