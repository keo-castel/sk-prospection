// Karim, le développeur : projet créé à la signature, cahier des charges, lancement de la session
// Claude Code (appel simulé), retour de fin de session, livraison (solde + abonnement), relais d'Inès.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-4d2f';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'KARIM_FIRE_URL', 'KARIM_FIRE_TOKEN']) delete process.env[k];

let db; let api; let projets; let gestion;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {}, meta: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const SIG = `data:image/png;base64,${'A'.repeat(400)}`;
const FIRE = 'https://api.anthropic.com/v1/claude_code/routines/trig_01AbCdEf123456/fire';
const TOKEN = 'sk-ant-routine-test-0123456789abcdef';
let projet;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  projets = await import('./projets.js');
  gestion = await import('./gestion.js');
  await gestion.updateGestion({ emetteur: { nom: 'Kéo Castel', adresse: '1 rue du Port 76600 Le Havre', siret: '12345678900011' } });
  const p = await db.addProspect({ nom: 'Martin Électricité', siren: '987654321', ville: 'Rouen', secteur: 'electricite', email: 'contact@martin-elec.fr', site: 'https://martin-elec.fr', besoins: ['site_non_mobile', 'pas_devis_en_ligne'], statut: 'rdv' });
  const client = await call('POST', `/gestion/clients/from-prospect/${p.id}`);
  const devis = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, objet: 'Nouveau site et demande de devis en ligne', lignes: [
    { libelle: 'Site vitrine (jusqu\'à 5 pages, adapté au mobile)', quantite: 1, prix: 1890, mode: 'unique' },
    { libelle: 'Formulaire de demande de devis connecté', quantite: 1, prix: 490, mode: 'unique' },
    { libelle: 'Hébergement, maintenance et mises à jour du site', quantite: 1, prix: 79, mode: 'mensuel' },
  ] });
  const sent = await call('POST', `/gestion/devis/${devis.id}/send`, { baseUrl: 'https://le-qg.test' });
  await call('POST', `/public/doc/${sent.lien.split('/').pop()}/sign`, { nom: 'Paul Martin', signature: SIG, accepte: true });
});

test('signature du devis : projet créé et cahier des charges demandé à Karim', async () => {
  const v = await call('GET', '/projets');
  assert.equal(v.projets.length, 1);
  projet = v.projets[0];
  assert.match(projet.ref, /^P-\d{4}-0001$/);
  assert.equal(projet.slug, 'martin-electricite');
  assert.equal(projet.statut, 'brief');
  assert.ok(!('token' in projet), 'le jeton de retour ne sort pas');
  assert.equal(await db.jobsPending('brief-projet'), 1);
  assert.equal(v.devisSansProjet.length, 0);
  assert.match(v.consigne, /routine-fire-payload/);
});

test('cahier des charges sans IA : modèle tiré du devis, puis Inès demande le feu vert', async () => {
  const p = await projets.runBrief(projet.id);
  assert.equal(p.statut, 'pret');
  assert.ok(p.brief.livrables.some((l) => l.type === 'site'));
  assert.ok(p.brief.livrables.some((l) => /devis/i.test(l.titre)));
  assert.match(p.texte, /clients\/martin-electricite/);
  assert.match(p.texte, /Site non adapté au téléphone/);
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet');
  assert.ok(q, 'question posée');
  assert.ok(!q.options.some((o) => o.id === 'lancer'), "pas de bouton « lancer » tant que Karim n'est pas branché");
  assert.match(q.detail, /pas encore branché/);
});

test('branchement : seule l\'adresse de la tâche Claude Code est acceptée, le jeton ne ressort jamais', async () => {
  await assert.rejects(call('PUT', '/projets/config', { fireUrl: 'https://evil.example.com/v1/claude_code/routines/trig_x/fire', token: TOKEN }), /tâche Claude Code/);
  await assert.rejects(call('PUT', '/projets/config', { fireUrl: FIRE, token: 'court' }), /jeton/);
  const cfg = await call('PUT', '/projets/config', { fireUrl: FIRE, token: TOKEN });
  assert.deepEqual(cfg, { pret: true, source: 'qg', tache: 'trig_01AbCdEf123456' });
  assert.ok(!JSON.stringify(await call('GET', '/projets')).includes(TOKEN));
});

test('lancement : appel à la tâche (jeton, en-têtes, cahier des charges + adresse de retour), session enregistrée', async () => {
  let req;
  const fetchImpl = async (url, init) => { req = { url, ...init }; return { ok: true, status: 200, json: async () => ({ type: 'routine_fire', claude_code_session_id: 'sess_123', claude_code_session_url: 'https://claude.ai/code/sess_123' }) }; };
  const p = await projets.lancer(projet.id, { baseUrl: 'https://le-qg.test', fetchImpl });
  assert.equal(req.url, FIRE);
  assert.equal(req.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(req.headers['anthropic-beta'], 'experimental-cc-routine-2026-04-01');
  const { text } = JSON.parse(req.body);
  assert.match(text, /PROJET P-\d{4}-0001/);
  assert.match(text, /Adresse de retour : https:\/\/le-qg\.test\/api\/public\/projets\/[A-Za-z0-9_-]{30,}\/termine/);
  assert.equal(p.statut, 'lance');
  assert.equal(p.sessions[0].url, 'https://claude.ai/code/sess_123');
  await assert.rejects(projets.lancer(projet.id, { fetchImpl }), /travaille déjà/);
  // La question « je lance ? » se referme d'elle-même.
  await call('POST', '/ines/ronde');
  assert.ok(!(await call('GET', '/ines')).questions.some((x) => x.type === 'projet'));
});

test('erreur de la tâche : message clair, projet inchangé', async () => {
  const autre = await db.getState('projets');
  const copie = { ...autre.list[0], id: 'p2', statut: 'pret', sessions: [] };
  await db.setState('projets', { list: [...autre.list, copie] });
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid token' } }) });
  await assert.rejects(projets.lancer('p2', { fetchImpl }), /jeton refusé/);
  assert.equal((await projets.getProjet('p2')).statut, 'pret');
  await db.setState('projets', { list: autre.list });
});

test('fin de session : la session prévient Le QG, Inès propose de livrer ou de corriger', async () => {
  const token = (await projets.getProjet(projet.id)).token;
  await assert.rejects(call('POST', '/public/projets/jeton-inconnu-0123456789abcdef/termine', {}), /introuvable/);
  await call('POST', `/public/projets/${token}/termine`, { pr_url: 'https://github.com/keo-castel/sk-clients/pull/4', resume: 'Site en 5 pages et formulaire de devis.' });
  const p = await projets.getProjet(projet.id);
  assert.equal(p.statut, 'a_relire');
  assert.equal(p.pr_url, 'https://github.com/keo-castel/sk-clients/pull/4');
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet_relu');
  assert.ok(q);
  assert.match(q.detail, /pull\/4/);
});

test('corrections : renvoyées à Karim dans une nouvelle session', async () => {
  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/sess_456' }) }; };
  await assert.rejects(projets.lancer(projet.id, { fetchImpl }), /corrections/);
  const p = await projets.lancer(projet.id, { fetchImpl, corrections: 'Mettre le numéro de téléphone en haut de chaque page.' });
  assert.match(body.text, /Corrections demandées[\s\S]*numéro de téléphone/);
  assert.equal(p.sessions.length, 2);
  await projets.setStatut(projet.id, 'a_relire');
});

test('livraison : facture de solde préparée (Inès demande avant de l\'émettre) et abonnement démarré', async () => {
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet_relu');
  const r = await call('POST', `/ines/questions/${q.id}`, { choix: 'livrer' });
  assert.match(r.resultat, /solde/);
  assert.match(r.resultat, /abonnement/);
  const p = await projets.getProjet(projet.id);
  assert.equal(p.statut, 'livre');
  const solde = (await gestion.listDocuments({ type: 'facture' })).find((f) => f.kind === 'solde');
  assert.equal(solde.statut, 'brouillon');
  assert.equal(solde.montant, 2380 - 714);
  const devis = await gestion.getDocument(p.devis_id);
  assert.equal(devis.abonnement.actif, true);
  await call('POST', '/ines/ronde');
  assert.ok((await call('GET', '/ines')).questions.some((x) => x.type === 'acompte' && /solde/.test(x.titre)));
});

test('slug : accents, raison sociale entre parenthèses', () => {
  assert.equal(projets.slugify('Agence Étoile (SARL ETOILE IMMO)'), 'agence-etoile');
  assert.equal(projets.slugify(''), 'client');
});
