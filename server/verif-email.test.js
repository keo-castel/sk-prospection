// Vérification des adresses avant le premier envoi (NeverBounce) : une adresse morte ne part pas, une autre adresse
// du site est tentée, sinon la fiche passe au téléphone ; service en panne ou absent : l'envoi se fait comme avant.
// Sans réseau : le service est simulé, boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'keo.exemple@gmail.test';
process.env.SMTP_PASS = 'mdp-de-test-origine';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SK_SMTP_USER', 'SK_SMTP_PASS', 'SK_SMTP_HOST', 'SK_IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'NEVERBOUNCE_API_KEY']) delete process.env[k];

// Faux NeverBounce : le verdict dépend de l'adresse ; « panne » simule des crédits épuisés.
const VERDICTS = {};
const appels = [];
let panne = false;
const reel = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if (u.hostname !== 'api.neverbounce.com') throw new Error(`réseau coupé dans les tests : ${url}`);
  const email = u.searchParams.get('email');
  appels.push(email);
  const corps = panne ? { status: 'insufficient_credits', message: 'plus de crédits' } : { status: 'success', result: VERDICTS[email] || 'valid' };
  return new Response(JSON.stringify(corps), { status: 200, headers: { 'content-type': 'application/json' } });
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
  process.env.NEVERBOUNCE_API_KEY = 'cle-de-test-nb';
});

test('adresse valide : vérifiée une fois, gardée sur la fiche, et l\'e-mail part', async () => {
  await recoitDesMails('valida-exemple.fr');
  const p = await db.addProspect(fiche('Valida', 'valida-exemple.fr'));
  await autopilot.sendFirst(p);
  const r = await db.getProspect(p.id);
  assert.equal(r.statut, 'envoye');
  assert.equal(r.email_verif.resultat, 'valid');
  assert.equal(envoyesA('contact@valida-exemple.fr'), 1);
  assert.deepEqual(appels, ['contact@valida-exemple.fr']);
});

test('adresse invalide : rien ne part, l\'autre adresse du site est vérifiée puis utilisée', async () => {
  appels.length = 0;
  VERDICTS['contact@morta-exemple.fr'] = 'invalid';
  await recoitDesMails('morta-exemple.fr');
  const p = await db.addProspect(fiche('Morta', 'morta-exemple.fr', { emails: ['contact@morta-exemple.fr', 'morta@morta-exemple.fr'] }));
  await autopilot.sendFirst(p);
  const r = await db.getProspect(p.id);
  assert.equal(envoyesA('contact@morta-exemple.fr'), 0, 'l\'adresse morte ne reçoit rien');
  assert.equal(envoyesA('morta@morta-exemple.fr'), 1);
  assert.equal(r.email, 'morta@morta-exemple.fr');
  assert.deepEqual(r.emails_ko, ['contact@morta-exemple.fr']);
  assert.deepEqual(appels, ['contact@morta-exemple.fr', 'morta@morta-exemple.fr']);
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

test('domaine qui accepte tout (catchall) : l\'e-mail part quand même', async () => {
  VERDICTS['contact@touta-exemple.fr'] = 'catchall';
  await recoitDesMails('touta-exemple.fr');
  const p = await db.addProspect(fiche('Touta', 'touta-exemple.fr'));
  await autopilot.sendFirst(p);
  assert.equal(envoyesA('contact@touta-exemple.fr'), 1);
});

test('service indisponible (crédits épuisés) : l\'e-mail part sans vérification, sans montrer la clé', async () => {
  panne = true;
  await recoitDesMails('pannea-exemple.fr');
  const p = await db.addProspect(fiche('Pannea', 'pannea-exemple.fr'));
  await autopilot.sendFirst(p);
  panne = false;
  assert.equal(envoyesA('contact@pannea-exemple.fr'), 1);
  const journal = JSON.stringify(await db.listLogs?.({ limit: 20 }) ?? '');
  assert.ok(!journal.includes('cle-de-test-nb'));
  delete process.env.NEVERBOUNCE_API_KEY;
});
