// Les cinq nouveaux agents : Samir (chiffres), Hugo (brief d'appel), Mei (retranscription), Awa (comptes), Zoé (communication).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'KARIM_FIRE_URL', 'KARIM_FIRE_TOKEN']) delete process.env[k];

let db; let api; let finances; let appels; let comptes; let communication; let gestion;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {}, meta: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
let pro;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  finances = await import('./finances.js');
  appels = await import('./appels.js');
  comptes = await import('./comptes.js');
  communication = await import('./communication.js');
  gestion = await import('./gestion.js');
  const g = await gestion.gestionSettings();
  await gestion.updateGestion({ catalogue: g.catalogue.map((c) => ({ ...c, prix: { 'site-vitrine': 1890, 'site-devis': 2490, crm: 1500, automatisation: 900, maintenance: 79, 'crm-abonnement': 149 }[c.id] })) });
  pro = await db.addProspect({ nom: 'Dupont Rénovation', siren: '123456789', ville: 'Caen', secteur: 'macon', email: 'contact@dupont-reno.fr', site: 'https://dupont-reno.fr', besoins: ['site_non_mobile', 'pas_devis_en_ligne'], statut: 'rdv' });
});

test('Samir : lit le dernier CA publié et choisit le palier', async () => {
  const fetchImpl = async (url) => {
    assert.match(url, /recherche-entreprises\.api\.gouv\.fr\/search\?q=123456789/);
    return { ok: true, status: 200, json: async () => ({ results: [{ siren: '123456789', tranche_effectif_salarie: '11', finances: { 2022: { ca: 640000, resultat_net: 31000 }, 2023: { ca: 820000, resultat_net: 45000 } } }] }) };
  };
  const p = await finances.runFinances(pro.id, { fetchImpl });
  assert.equal(p.finances.ca, 820000);
  assert.equal(p.finances.annee, '2023');
  assert.equal(p.finances.palier, 'croissance');
  assert.equal(finances.palierDe({ ca: 90000 }), 'essentiel');
  assert.equal(finances.palierDe({ ca: 4e6 }), 'performance');
  assert.equal(finances.palierDe({ effectif: '21' }), 'performance');
});

test("Samir : offre adaptée au palier et aux besoins, jamais sous le catalogue", async () => {
  const o = await call('GET', `/prospects/${pro.id}/offre`);
  assert.equal(o.palier, 'croissance');
  const devis = o.lignes.find((l) => l.id === 'site-devis');
  assert.equal(devis.prix, Math.round((2490 * 1.15) / 10) * 10);
  assert.ok(o.lignes.some((l) => l.id === 'maintenance'));
  assert.equal(o.budget, 12300);
  assert.ok(o.lignes.every((l) => l.prix >= 79));
});

test("Hugo : brief d'appel (sans IA) avec l'offre adaptée et le rappel d'enregistrement", async () => {
  const b = await appels.runBriefAppel(pro.id);
  assert.match(b.en_bref, /820 k€/);
  assert.ok(b.questions.length >= 4);
  assert.ok(b.a_eviter.some((x) => /enregistrer/i.test(x)));
  assert.match(b.offre, /Croissance/);
  const v = await call('GET', '/appels');
  assert.ok(v.aAppeler.find((x) => x.id === pro.id).brief_appel);
  assert.match(appels.briefTexte(b, 'Dupont'), /BRIEF D'APPEL/);
});

test('Mei : transcription collée, analyse demandée ; sans IA elle le dit', async () => {
  await assert.rejects(call('POST', '/appels', { prospect_id: pro.id, texte: 'trop court' }), /trop courte/);
  await assert.rejects(call('POST', '/appels', { texte: 'x'.repeat(200) }), /prospect ou le client/);
  const texte = 'Kéo : Bonjour Monsieur Dupont.\nClient : Bonjour. Oui, je veux bien le site avec le formulaire de devis, en bleu marine, avec mes photos de chantiers. Pour le prix de 2860 euros, c\'est d\'accord.';
  const a = await call('POST', '/appels', { prospect_id: pro.id, texte, titre: 'RDV Meet' });
  assert.equal(a.statut, 'a_analyser');
  assert.ok(!('texte' in a) || a.texte === undefined);
  assert.equal(await db.jobsPending('analyse-appel'), 1);
  const r = await appels.runAnalyseAppel(a.id);
  assert.equal((await appels.getAppel(a.id)).statut, 'sans_ia');
  assert.equal(r.id, a.id);
  await assert.rejects(appels.transcrireAudio({ data: 'AAAA', mime: 'audio/mpeg' }), /GEMINI_API_KEY/);
});

test("Mei → Karim : ce que le client a dit et accepté passe dans le cahier des charges", async () => {
  const client = await call('POST', `/gestion/clients/from-prospect/${pro.id}`);
  const list = await appels.listAppels();
  list[0] = { ...list[0], client_id: client.id, statut: 'analyse', analyse: {
    resume: 'Le client veut un site avec formulaire de devis.', participants: ['Kéo', 'M. Dupont'], besoins: ['Recevoir des devis'], decisions: ['Site + formulaire'],
    accord: { accepte: true, offre: 'Site avec formulaire de devis', prix: '2860 € HT', delai: '3 semaines', conditions: '', citation: "Pour le prix de 2860 euros, c'est d'accord." },
    consignes_dev: ['Couleur principale bleu marine', 'Page réalisations avec ses photos de chantiers'], a_preciser: ['Nombre de pages'], prochaines_etapes: ['Envoyer le devis'],
  } };
  await db.setState('appels', { list });
  const texte = appels.appelTexte(list[0]);
  assert.match(texte, /source de vérité/);
  assert.match(texte, /bleu marine/);
  assert.match(texte, /\[À CONFIRMER\]/);
  // Projet créé après l'appel : le cahier des charges reprend l'appel.
  const devis = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, objet: 'Site et devis en ligne', lignes: [{ libelle: 'Site vitrine', quantite: 1, prix: 2860, mode: 'unique' }] });
  const sent = await call('POST', `/gestion/devis/${devis.id}/send`, { baseUrl: 'https://le-qg.test' });
  await call('POST', `/public/doc/${sent.lien.split('/').pop()}/sign`, { nom: 'Paul Dupont', signature: `data:image/png;base64,${'A'.repeat(400)}`, accepte: true });
  const projets = await import('./projets.js');
  const p = (await projets.listProjets()).find((x) => x.client_id === client.id);
  const pret = await projets.runBrief(p.id);
  assert.match(pret.texte, /bleu marine/);
  assert.deepEqual(pret.appels_inclus, [list[0].id]);
  assert.equal(await appels.versProjet(list[0]), null, 'pas ajouté deux fois');
});

test("Awa : analyse d'un compte (sans IA), puis devis brouillon à partir des pistes", async () => {
  const p2 = await db.addProspect({ nom: "À l'Africaine", ville: 'Le Havre', secteur: 'restaurant', besoins: ['pas_rdv_en_ligne'], statut: 'repondu' });
  await assert.rejects(call('POST', '/comptes', {}), /Choisis un client/);
  const a = await call('POST', '/comptes', { prospect_id: p2.id, notes: 'Restaurant actif sur Instagram, pas de réservation en ligne' });
  assert.equal(a.statut, 'en_cours');
  const r = await comptes.runAnalyse(a.id);
  assert.equal(r.statut, 'pret');
  assert.ok(r.analyse.pistes.length >= 2);
  assert.ok(r.analyse.message.length > 20);
  const devis = await call('POST', `/comptes/${a.id}/devis`, { pistes: [0, 1] });
  assert.equal(devis.statut, 'brouillon');
  assert.equal(devis.lignes.length, 2);
  const v = await call('GET', '/comptes');
  assert.equal(v.analyses[0].devis_id, devis.id);
});

test('Zoé : posts de la semaine (sans IA, à partir des vrais constats), relecture et publication', async () => {
  const r = await call('POST', '/communication/posts', { reseaux: ['linkedin', 'instagram', 'facebook'] });
  assert.ok(r.ok);
  assert.ok((await call('POST', '/communication/posts', {})).deja, 'une fournée à la fois');
  const posts = await communication.runPosts({ reseaux: ['linkedin', 'instagram', 'facebook'], nombre: 3 });
  assert.equal(posts.length, 3);
  assert.deepEqual(posts.map((p) => p.reseau), ['linkedin', 'instagram', 'facebook']);
  assert.match(posts[0].texte, /sites d'entreprises que nous avons analysés, .+ ont ce point en commun/);
  const maj = await call('PATCH', `/communication/posts/${posts[0].id}`, { statut: 'publie', texte: 'Texte relu.' });
  assert.equal(maj.statut, 'publie');
  assert.equal((await call('GET', '/status')).communication.aRelire, 2);
  assert.equal(await communication.surveiller(), null, "sans IA, pas de fournée automatique");
});

test('Zoé : les pourcentages « des sites » se calculent sur les sites analysés, pas sur toutes les entreprises', async () => {
  for (const p of await db.listProspects({ limit: 5000 })) await db.deleteProspect(p.id);
  for (let i = 0; i < 3; i += 1) await db.addProspect({ nom: `Sansite ${i}`, statut: 'ecarte', besoins: ['pas_de_site'] });
  await db.addProspect({ nom: 'Avec site A', statut: 'a_valider', site: 'https://site-a-exemple.fr', besoins: ['pas_avis', 'pas_devis_en_ligne'] });
  await db.addProspect({ nom: 'Avec site B', statut: 'a_valider', site: 'https://site-b-exemple.fr', besoins: ['pas_avis'] });
  const [post] = await communication.runPosts({ reseaux: ['linkedin'], nombre: 1 });
  // 2 sites sur 2 sans avis : tous, et non 40 % (2 sur les 5 entreprises).
  assert.match(post.texte, /que nous avons analysés, tous ont ce point en commun/);
});
