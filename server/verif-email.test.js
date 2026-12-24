// Vérification gratuite des adresses douteuses avant le premier envoi (Hunter puis ZeroBounce) : une adresse morte ne
// part pas, une autre adresse du site est tentée, sinon la fiche passe au téléphone ; quotas épuisés : envoi comme avant.
// Sans réseau : le service est simulé, boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'keo.exemple@gmail.test';
process.env.SMTP_PASS = 'mdp-de-test-origine';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SK_SMTP_USER', 'SK_SMTP_PASS', 'SK_SMTP_HOST', 'SK_IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY']) delete process.env[k];

// Faux Hunter et faux ZeroBounce : le verdict dépend de l'adresse ; « epuise » simule un quota du mois atteint.
const VERDICTS = {};
const appels = [];
const epuise = { hunter: false, zerobounce: false };
const reel = globalThis.fetch;
const json = (corps, status = 200) => new Response(JSON.stringify(corps), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  const email = u.searchParams.get('email');
  if (u.hostname === 'api.hunter.io') {
    appels.push(`hunter:${email}`);
    if (epuise.hunter) return json({ errors: [{ id: 'too_many_requests' }] }, 429);
    return json({ data: { status: VERDICTS[email] || 'valid' } });
  }
  if (u.hostname === 'api.zerobounce.net') {
    appels.push(`zerobounce:${email}`);
    if (epuise.zerobounce) return json({ error: 'Invalid API Key or your account ran out of credits' });
    return json({ address: email, status: VERDICTS[email] === 'invalid' ? 'invalid' : 'valid', sub_status: '' });
  }
  throw new Error(`réseau coupé dans les tests : ${url}`);
};
test.after(() => { globalThis.fetch = reel; });

let db; let autopilot; let mailer; let adresses; let verif;
const MESSAGE = [
  'Bonjour,',
  "En parcourant votre site, j'ai noté que l'atelier Solario accompagne de nombreux clients depuis longtemps. Je n'ai pas trouvé de moyen de réserver un créneau en ligne : il semble que tout passe par le téléphone ou par le formulaire.",
  'SK Automation mettrait en place une prise de rendez-vous en ligne reliée à vos agendas, avec confirmation et rappel envoyés automatiquement au client, pour que vos collaborateurs gagnent du temps.',
  'Voulez-vous que je vous envoie un aperçu de ce que cela donnerait pour vous ? Quelques captures, sans engagement.',
  "Bonne journée,\nKéo Castel\nCo-Fondateur · SK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.",
].join('\n\n');
const fiche = (nom, domaine, extra = {}) => ({ nom, email: `contact@${domaine}`, canal: 'email', statut: 'approuve', score: 80, objet: `Prise de rendez-vous chez ${nom}`, message: MESSAGE.replace('Solario', nom), site: `https://${domaine}`, telephone: '01 23 45 67 89', ...extra });
const recoitDesMails = (domaine) => adresses.domaineRecoitMails(domaine, { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });
const envoyesA = (email) => mailer.sentForTests.filter((m) => JSON.stringify(m.to).includes(email)).length;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  adresses = await import('./adresses.js');
  verif = await import('./verif-email.js');
  await db.updateSettings({ sender: { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', telephone: '06 00 00 00 00', site: 'Paris' }, warmup: false, dryRun: false, dailyCap: 30 });
});

test('sans clé : aucune vérification, l\'e-mail part comme avant', async () => {
  assert.equal(verif.verificationActive(), false);
  await recoitDesMails('sanscle-exemple.fr');
  const p = await db.addProspect(fiche('Sanscla', 'sanscle-exemple.fr'));
  await autopilot.sendFirst(p);
  assert.equal(envoyesA('contact@sanscle-exemple.fr'), 1);
  assert.equal(appels.length, 0);
  process.env.HUNTER_API_KEY = 'cle-de-test-hunter';
  process.env.ZEROBOUNCE_API_KEY = 'cle-de-test-zb';
});

test('adresses sûres : boîte perso et prénom.nom@ ne sont pas vérifiées (quota gardé)', async () => {
  assert.equal(verif.adresseSure('atelier.solario@orange.fr'), true);
  assert.equal(verif.adresseSure('marie.durand@solario-exemple.fr'), true);
  assert.equal(verif.adresseSure('contact@solario-exemple.fr'), false);
  assert.equal(verif.adresseSure('commercial@solario-exemple.fr'), false);
  await recoitDesMails('nominatif-exemple.fr');
  const p = await db.addProspect(fiche('Nominatif', 'nominatif-exemple.fr', { email: 'paul.martin@nominatif-exemple.fr' }));
  await autopilot.sendFirst(p);
  assert.equal(envoyesA('paul.martin@nominatif-exemple.fr'), 1);
  assert.equal(appels.length, 0);
});

test('adresse douteuse valide : vérifiée par Hunter une fois, gardée sur la fiche, et l\'e-mail part', async () => {
  await recoitDesMails('valida-exemple.fr');
  const p = await db.addProspect(fiche('Valida', 'valida-exemple.fr'));
  await autopilot.sendFirst(p);
  const r = await db.getProspect(p.id);
  assert.equal(r.statut, 'envoye');
  assert.equal(r.email_verif.service, 'hunter');
  assert.equal(envoyesA('contact@valida-exemple.fr'), 1);
  assert.deepEqual(appels, ['hunter:contact@valida-exemple.fr']);
});

test('adresse invalide : rien ne part, l\'autre adresse du site est vérifiée puis utilisée', async () => {
  appels.length = 0;
  VERDICTS['contact@morta-exemple.fr'] = 'invalid';
  await recoitDesMails('morta-exemple.fr');
  const p = await db.addProspect(fiche('Morta', 'morta-exemple.fr', { emails: ['contact@morta-exemple.fr', 'accueil@morta-exemple.fr'] }));
  await autopilot.sendFirst(p);
  const r = await db.getProspect(p.id);
  assert.equal(envoyesA('contact@morta-exemple.fr'), 0, 'l\'adresse morte ne reçoit rien');
  assert.equal(envoyesA('accueil@morta-exemple.fr'), 1);
  assert.equal(r.email, 'accueil@morta-exemple.fr');
  assert.deepEqual(r.emails_ko, ['contact@morta-exemple.fr']);
  assert.deepEqual(appels, ['hunter:contact@morta-exemple.fr', 'hunter:accueil@morta-exemple.fr']);
});

test('aucune adresse valide : la fiche passe dans « À appeler », sans envoi ni erreur comptée', async () => {
  VERDICTS['contact@fermea-exemple.fr'] = 'invalid';
  await recoitDesMails('fermea-exemple.fr');
  const p = await db.addProspect(fiche('Fermea', 'fermea-exemple.fr'));
  const res = await autopilot.sendFirst(p);
  const r = await db.getProspect(p.id);
  assert.equal(res.verifie, 'invalide');
  assert.equal(r.statut, 'a_appeler');
  assert.ok(!r.date_envoi && !r.bounce);
  assert.equal(envoyesA('contact@fermea-exemple.fr'), 0);
});

test('domaine qui accepte tout : l\'e-mail part quand même', async () => {
  VERDICTS['contact@touta-exemple.fr'] = 'accept_all';
  await recoitDesMails('touta-exemple.fr');
  const p = await db.addProspect(fiche('Touta', 'touta-exemple.fr'));
  await autopilot.sendFirst(p);
  assert.equal(envoyesA('contact@touta-exemple.fr'), 1);
});

test('quota Hunter épuisé : ZeroBounce prend le relais ; les deux épuisés : l\'e-mail part sans vérification, sans montrer de clé', async () => {
  appels.length = 0;
  epuise.hunter = true;
  VERDICTS['contact@relaisa-exemple.fr'] = 'invalid';
  await recoitDesMails('relaisa-exemple.fr');
  const p1 = await db.addProspect(fiche('Relaisa', 'relaisa-exemple.fr'));
  await autopilot.sendFirst(p1);
  assert.equal((await db.getProspect(p1.id)).statut, 'a_appeler');
  assert.deepEqual(appels, ['hunter:contact@relaisa-exemple.fr', 'zerobounce:contact@relaisa-exemple.fr']);
  // Hunter n'est plus redemandé ce mois-ci.
  appels.length = 0;
  epuise.zerobounce = true;
  await recoitDesMails('pannea-exemple.fr');
  const p2 = await db.addProspect(fiche('Pannea', 'pannea-exemple.fr'));
  await autopilot.sendFirst(p2);
  assert.deepEqual(appels, ['zerobounce:contact@pannea-exemple.fr']);
  assert.equal(envoyesA('contact@pannea-exemple.fr'), 1);
  const journal = JSON.stringify(await db.listLogs?.({ limit: 50 }) ?? '');
  assert.ok(!journal.includes('cle-de-test'));
  verif.oublierQuotas();
  delete process.env.HUNTER_API_KEY;
  delete process.env.ZEROBOUNCE_API_KEY;
});
