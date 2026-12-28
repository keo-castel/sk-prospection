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
  assert.match(p.texte, /Partir de l'identité actuelle du client \(https:\/\/martin-elec\.fr/, 'le site actuel est le point de départ par défaut');
  assert.doesNotMatch(p.texte, /^- Logo \(ou nom à mettre en forme\)/m, 'le logo existant n\'est pas « à fournir »');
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
  assert.equal(p.apercu_url, 'https://deploy-preview-4--sk-clients-apercus.netlify.app', "lien de l'aperçu Netlify déduit de la pull request");
  assert.equal((await call('GET', '/projets')).projets.find((x) => x.id === projet.id).apercu_url, p.apercu_url);
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet_relu');
  assert.ok(q);
  assert.match(q.detail, /pull\/4/);
});

test('corrections : renvoyées à Karim dans une nouvelle session', async () => {
  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/sess_456' }) }; };
  await assert.rejects(projets.lancer(projet.id, { fetchImpl }), /retouches/);
  const p = await projets.lancer(projet.id, { fetchImpl, baseUrl: 'https://le-qg.test', corrections: 'Mettre le numéro de téléphone en haut de chaque page.' });
  assert.match(body.text, /Retouches demandées \(elles priment[\s\S]*numéro de téléphone/);
  assert.match(body.text, /Identité actuelle du client \(point de départ, sans qu'on ait à le demander\)[\s\S]*le-qg\.test\/api\/public\/projets\/[A-Za-z0-9_-]+\/site\?url=[\s\S]*- https:\/\/martin-elec\.fr\//);
  assert.match(body.text, /Logo et photos : télécharge-les et utilise-les/);
  assert.match(body.text, /deploy-preview-<numéro de la pull request>--sk-clients-apercus\.netlify\.app/);
  assert.equal(p.sessions.length, 2);
  // Retouches très longues : la consigne est coupée à sa limite, mais l'adresse de retour reste toujours à la fin
  // (sans elle, Karim ne préviendrait pas Le QG).
  await projets.setStatut(projet.id, 'a_relire');
  await projets.lancer(projet.id, { fetchImpl, baseUrl: 'https://le-qg.test', corrections: 'Reprendre le texte de la page. '.repeat(2000) });
  assert.ok(body.text.length <= 32000);
  assert.match(body.text, /Adresse de retour : https:\/\/le-qg\.test\/api\/public\/projets\/[A-Za-z0-9_-]{30,}\/termine$/);
  await projets.setStatut(projet.id, 'a_relire');
});

test('livraison : facture de solde préparée (Inès demande avant de l\'émettre) et abonnement démarré', async () => {
  const acompte = (await gestion.listDocuments({ type: 'facture' })).find((f) => f.kind === 'acompte');
  await gestion.emitFacture(acompte.id, { baseUrl: 'https://le-qg.test' });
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

test('maquette sans devis : créée depuis une analyse de compte, numérotée D-, jamais lancée d\'office', async () => {
  await db.setState('comptes', { list: [{ id: 'cpt1', nom: "À l'Escargotine", statut: 'pret', prospect_id: null, client_id: null, liens: ['https://www.instagram.com/alescargotine-exemple'], notes: 'Traiteur, groupes et événements', analyse: { resume: 'Traiteur bourguignon à Rouen, actif sur Instagram.', forces: ['Photos des plats soignées'], manques: ['Pas de site', 'Pas de formulaire pour les groupes'], pistes: [] } }] });
  const c = await call('GET', '/projets/cibles');
  assert.deepEqual(c.comptes, [{ id: 'cpt1', nom: "À l'Escargotine" }]);
  assert.ok(c.clients.some((x) => x.nom === 'Martin Électricité'));
  const demande = "Une page d'accueil pour téléphone et un formulaire de demande pour les groupes et les événements.";
  await assert.rejects(call('POST', '/projets/libre', { compte_id: 'cpt1', demande: 'Un site' }), /au moins/);
  await assert.rejects(call('POST', '/projets/libre', { demande }), /nom de l'entreprise/);
  await assert.rejects(call('POST', '/projets/libre', { nom: 'X', demande, type: 'autre' }), /Type/);
  await assert.rejects(call('POST', '/projets/libre', { compte_id: 'inconnu', demande }), /introuvable/);
  const d = await call('POST', '/projets/libre', { compte_id: 'cpt1', demande, type: 'demo' });
  assert.match(d.ref, /^D-\d{4}-0001$/);
  assert.equal(d.slug, 'a-l-escargotine');
  assert.equal(d.devis_id, null);
  assert.equal(d.statut, 'brief');
  assert.ok(await db.jobsPending('brief-projet'));

  const p = await projets.runBrief(d.id);
  assert.equal(p.statut, 'pret');
  assert.ok(p.brief.livrables.some((l) => l.type === 'site'));
  assert.deepEqual(p.brief.acces_a_demander, []);
  assert.match(p.texte, /PROJET D-\d{4}-0001 · dossier clients\/a-l-escargotine · branche projet\/a-l-escargotine/);
  assert.match(p.texte, /Pas de devis : maquette de démonstration/);
  assert.match(p.texte, /groupes et les événements/);
  assert.match(p.texte, /Traiteur bourguignon à Rouen/);
  assert.match(p.texte, /instagram\.com\/alescargotine-exemple/);
  assert.match(p.texte, /Règles de la maquette[\s\S]*noindex/);

  // Même avec le lancement automatique, Inès demande : pas de devis, pas d'acompte.
  await call('PATCH', '/ines/reglages', { lancerProjets: true });
  await call('POST', '/ines/ronde');
  assert.equal((await projets.getProjet(d.id)).statut, 'pret');
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet' && x.ref === d.id);
  assert.match(q.detail, /maquette sans devis/i);
  await call('PATCH', '/ines/reglages', { lancerProjets: false });

  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ claude_code_session_url: 'https://claude.ai/code/sess_789' }) }; };
  await projets.lancer(d.id, { baseUrl: 'https://le-qg.test', fetchImpl });
  assert.match(body.text, /PROJET D-\d{4}-0001/);
  assert.match(body.text, /Adresse de retour : https:\/\/le-qg\.test\/api\/public\/projets\//);
  const token = (await projets.getProjet(d.id)).token;
  await call('POST', `/public/projets/${token}/termine`, { pr_url: 'https://github.com/keo-castel/sk-clients/pull/9', resume: 'Maquette en une page.' });
  const relu = (await call('GET', '/ines')).questions.find((x) => x.type === 'projet_relu' && x.ref === d.id);
  assert.match(relu.detail, /rien à facturer/);
  const factures = (await gestion.listDocuments({ type: 'facture' })).length;
  const fin = await call('POST', `/projets/${d.id}/livrer`);
  assert.equal(fin.statut, 'livre');
  assert.deepEqual(fin.fait, []);
  assert.equal((await gestion.listDocuments({ type: 'facture' })).length, factures, 'aucune facture pour une maquette');

  // Retouches après coup, avec le site actuel comme source d'inspiration.
  await assert.rejects(projets.lancer(d.id, { fetchImpl }), /retouches/);
  const r = await projets.lancer(d.id, { fetchImpl, baseUrl: 'https://le-qg.test', corrections: 'Reprendre la carte et les prix du site actuel.', sources: ['lescargotine-exemple.fr', 'https://www.lescargotine-exemple.fr/mobile/index.php', 'http://127.0.0.1/admin'] });
  assert.equal(r.statut, 'lance');
  assert.deepEqual(r.sources, ['https://lescargotine-exemple.fr/', 'https://www.lescargotine-exemple.fr/mobile/index.php']);
  assert.match(body.text, /Retouches demandées[\s\S]*carte et les prix/);
  assert.match(body.text, /- https:\/\/www\.lescargotine-exemple\.fr\/mobile\/index\.php/);
});

test('lecture du site actuel à travers Le QG : jeton du projet, sites du projet seulement', async () => {
  const d = (await db.getState('projets')).list.find((x) => x.ref.startsWith('D-'));
  const pages = {
    'https://www.lescargotine-exemple.fr/mobile/index.php': { status: 200, type: 'text/html; charset=utf-8', body: '<h1>Notre carte</h1><p>Gougères 12 €</p>' },
    'https://lescargotine-exemple.fr/': { status: 301, location: 'https://www.lescargotine-exemple.fr/mobile/index.php' },
    'https://lescargotine-exemple.fr/fuite': { status: 302, location: 'https://autre-site.example/' },
    'https://img.lescargotine-exemple.fr/logo.png': { status: 200, type: 'image/png', body: Buffer.from([137, 80, 78, 71]) },
  };
  const vus = [];
  const fetchImpl = async (url, init) => {
    vus.push(url);
    assert.equal(init.redirect, 'manual');
    const x = pages[url];
    if (!x) return new Response('introuvable', { status: 404, headers: { 'content-type': 'text/plain' } });
    return new Response(x.body ?? null, { status: x.status, headers: { ...(x.type ? { 'content-type': x.type } : {}), ...(x.location ? { location: x.location } : {}) } });
  };
  await assert.rejects(projets.lireSite('jeton-inconnu', 'https://lescargotine-exemple.fr/', { fetchImpl }), /introuvable/);
  await assert.rejects(projets.lireSite(d.token, 'https://autre-site.example/', { fetchImpl }), /hors des sites du projet/);
  await assert.rejects(projets.lireSite(d.token, 'https://lescargotine-exemple.fr:8443/', { fetchImpl }), /hors des sites/);
  const page = await projets.lireSite(d.token, 'https://lescargotine-exemple.fr/', { fetchImpl });
  assert.equal(page.url, 'https://www.lescargotine-exemple.fr/mobile/index.php', 'redirection suivie dans le même site');
  assert.match(page.texte, /Gougères 12 €/);
  await assert.rejects(projets.lireSite(d.token, 'https://lescargotine-exemple.fr/fuite', { fetchImpl }), /Redirection hors des sites/);
  assert.ok(!vus.includes('https://autre-site.example/'), "la redirection vers un autre site n'est pas suivie");
  const img = await projets.lireSite(d.token, 'https://img.lescargotine-exemple.fr/logo.png', { fetchImpl });
  assert.equal(img.type, 'image/png');
  assert.equal(img.base64, Buffer.from([137, 80, 78, 71]).toString('base64'));
  // Par la route publique (sans compte) : même contrôle.
  await assert.rejects(call('GET', `/public/projets/${d.token}/site`, {}), /hors des sites/);
});

test('projet convenu sans devis : client existant, numérotation P-, dossier distinct', async () => {
  const client = (await gestion.listClients()).find((c) => c.nom === 'Martin Électricité');
  const p = await call('POST', '/projets/libre', { client_id: client.id, type: 'libre', demande: 'Ajouter une page « Nos réalisations » au site livré, avec 6 emplacements photo.' });
  assert.match(p.ref, /^P-\d{4}-0002$/);
  assert.match(p.slug, /^martin-electricite-\d+$/);
  assert.equal(p.client_id, client.id);
  const r = await projets.runBrief(p.id);
  assert.match(r.texte, /projet convenu directement, sans devis/);
  assert.match(r.texte, /Nos réalisations/);
  assert.doesNotMatch(r.texte, /Règles de la maquette/);
  await projets.setStatut(p.id, 'annule');
});

test('slug : accents, raison sociale entre parenthèses', () => {
  assert.equal(projets.slugify('Agence Étoile (SARL ETOILE IMMO)'), 'agence-etoile');
  assert.equal(projets.slugify(''), 'client');
});
