// Adresses venues d'ailleurs (site d'un prospect, recherche, saisie) : seules de vraies adresses web, et de vraies pages
// LinkedIn, sont gardées et affichées en lien. Export CSV lu sans danger par Excel. Sans réseau ; noms inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { adresseWeb, lienLinkedin, profilLinkedin } from '../partage/liens.js';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SMTP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });
let db; let api; let linkedin; let site;
const appel = (method, path, body = {}) => api.handle({ method, path, body, query: {} });
before(async () => {
  db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  db.useStore(createMemoryStore(null));
  api = await import('./api.js');
  linkedin = await import('./linkedin.js');
  site = await import('./site.js');
  await (await import('./html.js')).preparerLecture();
});

const FAUX = ['javascript:alert(1)//linkedin.com/in/lina', 'JavaScript:alert(document.domain)//https://www.linkedin.com/in/lina', 'data:text/html,<a>linkedin.com/in/lina</a>', 'https://piege.example/?u=linkedin.com/in/lina', 'https://linkedin.com.piege.example/in/lina', 'https://pagelinkedin.com/in/lina',
  'https://www.linkedin.com@piege.example/in/lina', 'https://www.linkedin.com:8443/in/lina', 'https://www.linkedin.com/redir/redirect?url=piege.example', 'https://www.linkedin.com/in/', 'https://www.linkedin.com\\@piege.example/in/lina', '//piege.example/linkedin.com/in/lina', '', null, 42, { a: 1 }];

test('page LinkedIn : la vraie seulement, en https, sans paramètres de suivi', () => {
  for (const u of FAUX) assert.equal(lienLinkedin(u), null, String(u));
  assert.equal(lienLinkedin('http://fr.linkedin.com/in/hugo-br%C3%A9ville?trk=x#y'), 'https://fr.linkedin.com/in/hugo-br%C3%A9ville');
  assert.equal(lienLinkedin('www.linkedin.com/company/alba-exemple/'), 'https://www.linkedin.com/company/alba-exemple/');
  assert.equal(profilLinkedin('https://www.linkedin.com/company/alba-exemple'), null);
  assert.equal(profilLinkedin('//www.linkedin.com/in/lina-morvan'), 'https://www.linkedin.com/in/lina-morvan');
});

test('adresse web : http ou https, rien d\'autre', () => {
  for (const u of ['javascript:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', 'vbscript:x', 'data:text/html,x', 'file:///etc/passwd', 'https://a:b@piege.example/', 'localhost', '', null, {}]) assert.equal(adresseWeb(u), null, String(u));
  assert.equal(adresseWeb('alba-exemple.fr'), 'https://alba-exemple.fr/');
  assert.equal(adresseWeb('http://alba-exemple.fr/x?y=1'), 'http://alba-exemple.fr/x?y=1');
});

test('site d\'un prospect : un faux lien LinkedIn n\'est pas relevé, un vrai qui suit l\'est', () => {
  const page = (liens) => site.analyzeHtml(`<body>${liens.map((u) => `<a href="${u}">x</a>`).join('')}</body>`, { url: 'https://alba-exemple.fr/' }).linkedinUrl;
  const pieges = FAUX.filter((u) => typeof u === 'string').map((u) => u.replace(/"/g, ''));
  assert.equal(page(pieges), null);
  assert.equal(page([...pieges, 'https://www.linkedin.com/in/lina-morvan']), 'https://www.linkedin.com/in/lina-morvan');
  assert.ok(linkedin.profilDouteux({ linkedin_url: 'https://piege.example/linkedin.com/in/lina-morvan', dirigeant: { nom: 'Morvan' } }), 'faux profil au bon nom : à vérifier');
  assert.ok(!linkedin.profilDouteux({ linkedin_url: 'https://www.linkedin.com/in/lina-morvan', dirigeant: { nom: 'Morvan' } }));
});

test('saisie : une adresse qui n\'en est pas une est refusée', async () => {
  const p = await db.addProspect({ nom: 'Alba Rénov', siren: '300000001', statut: 'a_valider', dirigeant: { prenom: 'Lina', nom: 'Morvan' } });
  for (const [method, path, body] of [['PATCH', '', { linkedin_url: 'javascript:alert(1)//linkedin.com/in/x' }], ['PATCH', '', { site: 'javascript:alert(1)' }], ['POST', '/linkedin', { url: 'https://piege.example/linkedin.com/in/x' }]]) {
    assert.equal((await appel(method, `/prospects/${p.id}${path}`, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await db.getProspect(p.id)).linkedin_url ?? null, null);
  assert.equal((await appel('POST', `/prospects/${p.id}/linkedin`, { url: 'linkedin.com/in/lina-morvan?trk=1' })).status, 200);
  assert.equal((await db.getProspect(p.id)).linkedin_url, 'https://linkedin.com/in/lina-morvan');
  assert.equal((await appel('PATCH', `/prospects/${p.id}`, { linkedin_url: null })).status, 200);
});
