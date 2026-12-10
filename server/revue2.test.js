// Revue de décembre : site attribué à la bonne entreprise, liens « mailto » abîmés, chasse qui sert tous les secteurs
// et s'adapte à la file d'attente, suivi des réponses, ménage du journal et des questions, signature lisible.
// Sans réseau : annuaire simulé, boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-3c8e';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];

// Annuaire simulé : trois entreprises par secteur et par département, toutes différentes.
const annuaire = [];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.includes('recherche-entreprises')) throw new Error(`réseau coupé dans les tests : ${u}`);
  const q = new URL(u).searchParams;
  const naf = q.get('activite_principale') || '';
  const dep = q.get('departement') || '00';
  annuaire.push(`${naf}|${dep}`);
  const base = [...naf].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9000, 7) + 1000;
  const results = [1, 2, 3].map((i) => ({
    siren: `${base}${dep}00${i}`, nom_complet: `ENTREPRISE ${base} ${dep} ${i}`, nom_raison_sociale: `ENTREPRISE ${base} ${dep} ${i}`, tranche_effectif_salarie: '02',
    siege: { siret: `${base}${dep}00${i}00011`, activite_principale: naf.split(',')[0], code_postal: `${dep}000`, libelle_commune: 'VILLE', adresse: `1 RUE X ${dep}000 VILLE` },
    dirigeants: [],
  }));
  return new Response(JSON.stringify({ results, total_results: 3, total_pages: 1 }), { headers: { 'content-type': 'application/json' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let api; let autopilot; let mailer; let supervision; let pipeline; let ines; let rules; let site; let websearch; let corr; let sectors;
const call = async (method, path, body = {}, query = {}) => {
  const r = await api.handle({ method, path, body, query });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  supervision = await import('./supervision.js');
  pipeline = await import('./pipeline.js');
  ines = await import('./ines.js');
  rules = await import('./rules.js');
  site = await import('./site.js');
  websearch = await import('./websearch.js');
  corr = await import('./correspondance.js');
  sectors = await import('./sectors.js');
  await db.updateSettings({ sender: { nom: 'Kéo Castel', email: 'keo@sk-automation.fr' }, warmup: false, dailyCap: 20, autoRelance: true, alertes: { parEmail: false, resume: false } });
});

// ---------- Le site trouvé est-il celui de l'entreprise ? ----------
const page = (domain, title, extra = {}) => ({ domain, title, h1: '', excerpt: '', sirens: [], ...extra });

test('site : un mot contenu dans un autre ne suffit pas (« format » n\'est pas « information »)', () => {
  const p = { nom: 'Format Toiture', ville: 'Lyon', code_postal: '69003', siren: '123456789' };
  const autre = page('plateforme-recherche.com', 'Search information for developers');
  assert.ok(corr.matchScore(p, autre) < corr.SEUIL_SITE, 'site étranger refusé');
  const sien = page('format-toiture.fr', 'Format Toiture, couvreur à Lyon', { excerpt: 'Couverture et zinguerie à Lyon 69003.' });
  assert.ok(corr.matchScore(p, sien) >= corr.SEUIL_SITE, 'son propre site accepté');
});

test('site : le numéro SIREN sur la page confirme le site, même si le nom diffère', () => {
  const p = { nom: 'Holding Bernard Fils', ville: 'Nantes', siren: '987654321' };
  assert.ok(corr.matchScore(p, page('atelier-du-bois-exemple.fr', 'L\'Atelier du Bois', { sirens: ['987654321'] })) >= 100);
});

test('site : un sigle dans le nom de domaine reconnaît l\'entreprise', () => {
  const p = { nom: "Bureau d'Études et de Travaux Alpins", ville: 'Grenoble', siren: '111222333' };
  const sien = page('beta-ingenierie-exemple.fr', "BETA Ingénierie, bureau d'études à Grenoble");
  assert.ok(corr.matchScore(p, sien) >= corr.SEUIL_SITE);
});

test('site : sans SIREN, sans nom de domaine proche et sans ville, le nom seul ne suffit pas', () => {
  const p = { nom: 'Martin Durand', ville: 'Reims', code_postal: '51100', siren: '444555666' };
  const article = page('journal-exemple.fr', 'Interview de Martin Durand, artisan passionné');
  assert.ok(corr.matchScore(p, article) < corr.SEUIL_SITE);
});

test('site : un nom fait de mots de métier ne se reconnaît pas au texte d\'un confrère', () => {
  const p = { nom: 'Expertise Comptable et Conseil', ville: 'Lille', code_postal: '59000', siren: '777888999' };
  const confrere = page('cabinet-dupuis-exemple.fr', 'Cabinet Dupuis : expertise comptable et conseil à Lille 59000');
  assert.ok(corr.matchScore(p, confrere) < corr.SEUIL_SITE);
});

test('site : annuaires et sites de presse ne sont jamais le site d\'une entreprise', () => {
  assert.equal(websearch.isOfficialCandidate('https://www.annuaire-artisans-exemple.fr/fiche/123'), false);
  assert.equal(websearch.isOfficialCandidate('https://fr.zoominfo.com/c/exemple'), false);
  assert.equal(websearch.isOfficialCandidate('https://www.lemonde.fr/article'), false);
  assert.equal(websearch.isOfficialCandidate('https://durand-toiture-exemple.fr/'), true);
});

const msg = (nom) => `Bonjour,\n\nJ'ai consulté le site de ${nom} : il s'affiche mal sur téléphone, ce qui oblige à zoomer pour lire les informations importantes.\n\nChez SK Automation, nous créons des sites clairs et rapides sur téléphone, qui transforment les visites en demandes.\n\nSeriez-vous disponible pour un court échange de 15 minutes cette semaine ou la suivante ?\n\nBonne journée,\nKéo Castel\nSK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.`;
const douteuse = (extra = {}) => ({
  nom: 'Format Toiture', ville: 'Lyon', code_postal: '69003', siren: '123456789', canal: 'email', email: 'sales@plateforme-recherche.com',
  site: 'https://plateforme-recherche.com', site_source: 'recherche',
  audit: { domain: 'plateforme-recherche.com', title: 'Search information for developers', h1: '', excerpt: '', sirens: [] },
  objet: 'Le site de Format Toiture', message: msg('Format Toiture'), ...extra,
});

test('validateur : un site douteux bloque le message, sauf site saisi à la main ou dérogation', async () => {
  const s = await db.settings();
  const v = rules.validateMessage({ objet: 'Le site de Format Toiture', corps: msg('Format Toiture') }, douteuse(), { sender: s.sender });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /n'est sans doute pas celui de cette entreprise/.test(e)), 'le doute est expliqué');
  assert.ok(rules.DEROGEABLES.has('site'), '« approuver quand même » peut lever le doute');
  const manuel = rules.validateMessage({ objet: 'Le site de Format Toiture', corps: msg('Format Toiture') }, douteuse({ site_source: 'manuel' }), { sender: s.sender });
  assert.ok(!manuel.errors.some((e) => /sans doute pas celui/.test(e)));
  assert.equal(corr.siteDouteux(douteuse()), true);
  assert.equal(corr.siteDouteux(douteuse({ derogations: ['site'] })), false);
  assert.equal(corr.siteDouteux(douteuse({ site_source: 'manuel' })), false);
});

test('relance : pas de relance vers un site qui n\'était pas celui de l\'entreprise', async () => {
  const avant = mailer.sentForTests.length;
  const p = await db.addProspect(douteuse({ statut: 'envoye', date_envoi: jours(5), message_id: '<m1@sk>' }));
  assert.equal(await autopilot.sendRelance(p), null);
  assert.equal(mailer.sentForTests.length, avant, 'aucun e-mail parti');
  const apres = await db.getProspect(p.id);
  assert.equal(apres.statut, 'ecarte');
  assert.equal(apres.raison_ecart, 'Mauvais site associé');
});

test('fiche : un site sans doute mal attribué est signalé à l\'écran', async () => {
  const a = await db.addProspect(douteuse({ statut: 'a_appeler', canal: 'telephone', siren: '123456780' }));
  const b = await db.addProspect(douteuse({ statut: 'a_appeler', canal: 'telephone', siren: '123456781', site_source: 'manuel' }));
  assert.equal((await call('GET', '/prospects/' + a.id)).site_douteux, true);
  assert.equal((await call('GET', '/prospects/' + b.id)).site_douteux, false);
  await db.deleteProspect(a.id); await db.deleteProspect(b.id);
});

// ---------- Liens « mailto » abîmés ----------
test('adresses : un lien mailto vide, sans arobase ou multiple ne casse plus l\'analyse', () => {
  const html = `<html><body>
    <a href="mailto:">Écrire</a> <a href="mailto:contact">Contact</a> <a href="mailto:%">Pourcent</a>
    <a href="mailto:Accueil@Durand-Toiture-Exemple.fr?subject=Devis">Devis</a>
    <a href="mailto:a@durand-toiture-exemple.fr,%20b@durand-toiture-exemple.fr">Équipe</a></body></html>`;
  const c = site.extractContacts(html, '');
  const emails = [...(c.emails || [])];
  assert.ok(emails.includes('accueil@durand-toiture-exemple.fr'));
  assert.ok(emails.includes('a@durand-toiture-exemple.fr') && emails.includes('b@durand-toiture-exemple.fr'));
  assert.ok(emails.every((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e)), `que de vraies adresses : ${emails.join(' ')}`);
  assert.doesNotThrow(() => site.rankEmails(['contact', '', 'accueil@durand-toiture-exemple.fr'], 'durand-toiture-exemple.fr'));
});

// ---------- Chasse : tous les secteurs, à tour de rôle ----------
test('chasse : plus de couples secteur × zone que d\'entreprises demandées → tous servis à tour de rôle', async () => {
  const secteurs = ['maconnerie', 'electricite', 'plomberie'];
  const nafDe = (id) => sectors.secteurById(id).naf.join(',');
  annuaire.length = 0;
  await pipeline.startHunt({ secteurs, zones: ['75', '92'], max: 4 });
  assert.equal(annuaire.length, 4, "l'annuaire n'est interrogé que pour les couples servis");
  assert.deepEqual(new Set(annuaire.filter((x) => x.endsWith('|75')).map((x) => x.split('|')[0])), new Set(secteurs.map(nafDe)), 'les trois secteurs sont chassés, pas seulement le premier');
  assert.equal(await db.jobsPending('enrich'), 4);
  await db.cancelJobs('enrich');
  const premiere = [...annuaire];
  annuaire.length = 0;
  await pipeline.startHunt({ secteurs, zones: ['75', '92'], max: 4 });
  await db.cancelJobs('enrich');
  const vus = new Set([...premiere, ...annuaire]);
  assert.equal(vus.size, 6, 'en deux chasses, les six couples ont été servis');
});

test('chasse : assez d\'entreprises demandées → tous les couples comme avant', async () => {
  annuaire.length = 0;
  await pipeline.startHunt({ secteurs: ['maconnerie', 'electricite'], zones: ['13'], max: 6 });
  assert.equal(annuaire.length, 2);
  assert.equal(await db.jobsPending('enrich'), 6);
  await db.cancelJobs('enrich');
});

// ---------- Chasse adaptée à la file d'attente ----------
test('chasse adaptée : pleine taille si la file est vide, réduite puis sautée quand elle se remplit', async () => {
  for (const p of await db.listProspects({ statut: 'approuve', limit: 1000 })) await db.deleteProspect(p.id);
  let s = await db.updateSettings({ hunt: { max: 40 }, dailyHunt: { adaptee: true } });
  let f = await autopilot.fileAttente(s);
  assert.deepEqual([f.enAttente, f.parJour, f.pleine], [0, 7, false], 'plafond 20 avec relances : environ 7 nouveaux messages par jour');
  assert.equal(await autopilot.tailleChasse(s), 40);
  for (let i = 0; i < 30; i++) await db.addProspect({ nom: `File ${i}`, email: `contact@file-${i}-exemple.fr`, canal: 'email', statut: 'approuve' });
  assert.equal(await autopilot.tailleChasse(s), 15, 'il manque 5 messages : 15 entreprises suffisent');
  for (let i = 30; i < 40; i++) await db.addProspect({ nom: `File ${i}`, email: `contact@file-${i}-exemple.fr`, canal: 'email', statut: 'approuve' });
  f = await autopilot.fileAttente(s);
  assert.deepEqual([f.enAttente, f.jours, f.pleine], [40, 6, true]);
  assert.equal(await autopilot.tailleChasse(s), 0, 'file pleine : pas de chasse');
  assert.equal((await call('GET', '/autopilot')).file.enAttente, 40, "l'écran Autopilote reçoit la file");
  s = await db.updateSettings({ dailyHunt: { adaptee: false } });
  assert.equal(await autopilot.tailleChasse(s), 40, 'case décochée : taille réglée, quoi qu\'il arrive');
  assert.equal((await autopilot.fileAttente(s)).pleine, false);
  await db.updateSettings({ dailyHunt: { adaptee: true } });
  for (const p of await db.listProspects({ statut: 'approuve', limit: 1000 })) await db.deleteProspect(p.id);
});

// ---------- Suivi des réponses ----------
test('réponse : « Pas intéressé » classe la fiche, « Je m\'en occupe » fait taire l\'alerte trois jours', async () => {
  const a = await db.addProspect({ nom: 'Garage Lemoine', email: 'contact@garage-lemoine-exemple.fr', canal: 'email', statut: 'repondu', a_repondu: true, date_reponse: jours(2), objet: 'Le site du garage', message_id: '<a@sk>', reponse_extrait: 'Bonjour, pouvez-vous me dire comment vous travaillez et sous quels délais ?' });
  const b = await db.addProspect({ nom: 'Menuiserie Perrin', email: 'contact@menuiserie-perrin-exemple.fr', canal: 'email', statut: 'repondu', a_repondu: true, date_reponse: jours(2), objet: 'Le site de la menuiserie', message_id: '<b@sk>', reponse_extrait: 'Bonjour, envoyez-moi quelques exemples de vos réalisations, je regarderai.' });
  const cles = async (quand = new Date()) => (await supervision.checks(quand)).map((c) => c.cle);
  assert.ok((await cles()).includes('reponses'), 'deux réponses sans suite depuis 2 jours : alerte');

  await call('POST', '/ines/ronde');
  const questions = (await call('GET', '/ines')).questions.filter((x) => x.type === 'reponse');
  const qa = questions.find((x) => x.ref === a.id);
  const qb = questions.find((x) => x.ref === b.id);
  assert.ok(qa && qb, 'une question par réponse');
  assert.ok(qa.options.some((o) => o.id === 'refus' && /Pas intéressé/.test(o.label)));

  await call('POST', '/ines/questions/' + qa.id, { choix: 'refus' });
  assert.equal((await db.getProspect(a.id)).statut, 'refuse');
  assert.ok((await cles()).includes('reponses'), "l'autre réponse attend toujours");

  await call('POST', '/ines/questions/' + qb.id, { choix: 'moi' });
  const suivi = await db.getProspect(b.id);
  assert.equal(suivi.statut, 'repondu', 'la fiche reste « a répondu »');
  assert.ok(suivi.suite_le);
  let c = await cles();
  assert.ok(!c.includes('reponses') && !c.includes('reponses_suivi'), 'tu t\'en occupes : plus d\'alerte');
  const plusTard = await supervision.checks(new Date(Date.now() + 4 * 86400_000));
  const rappel = plusTard.find((x) => x.cle === 'reponses_suivi');
  assert.ok(rappel && rappel.level === 'warn' && /Menuiserie Perrin/.test(rappel.msg), 'quatre jours après : simple rappel, pas une alerte grave');
  assert.ok(!plusTard.some((x) => x.cle === 'reponses'));

  // Une nouvelle réponse du prospect après ta suite redevient « sans suite ».
  await db.updateProspect(b.id, { date_reponse: new Date(Date.now() + 86400_000).toISOString() });
  c = (await supervision.checks(new Date(Date.now() + 3 * 86400_000))).map((x) => x.cle);
  assert.ok(c.includes('reponses'));
  await db.updateProspect(b.id, { statut: 'refuse' });
});

// ---------- Ménage ----------
test('ménage : questions traitées élaguées, questions ouvertes toutes gardées', () => {
  const q = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `o${i}`, statut: 'ouverte' })),
    ...Array.from({ length: 90 }, (_, i) => ({ id: `t${i}`, statut: 'traitee' })),
    { id: 'vieille-ouverte', statut: 'ouverte' },
  ];
  const garde = ines.elaguer(q);
  assert.equal(garde.filter((x) => x.statut === 'ouverte').length, 6);
  assert.equal(garde.filter((x) => x.statut !== 'ouverte').length, 60);
  assert.equal(garde.find((x) => x.statut !== 'ouverte').id, 't0', 'les plus récentes en tête sont gardées');
});

test('ménage : le journal de plus de 90 jours est effacé, le reste gardé', async () => {
  await db.log('Ligne récente du journal');
  const avant = (await db.journal(1000)).length;
  assert.ok(avant > 0);
  await db.pruneJournal(90);
  assert.equal((await db.journal(1000)).length, avant, 'rien de vieux : rien ne bouge');
  await db.store().logPrune(new Date(Date.now() + 60_000).toISOString());
  assert.equal((await db.journal(1000)).length, 0);
});

// ---------- Signature ----------
test('signature : le téléphone s\'écrit par paires de chiffres', () => {
  assert.equal(rules.telLisible('0612345678'), '06 12 34 56 78');
  assert.equal(rules.telLisible('06.12.34.56.78'), '06 12 34 56 78');
  assert.equal(rules.telLisible('+33 6 12 34 56 78'), '+33 6 12 34 56 78');
  assert.equal(rules.telLisible(''), '');
  assert.match(rules.signature({ nom: 'Kéo Castel', fonction: 'Fondateur', societe: 'SK Automation', telephone: '0612345678', site: '' }), /\n06 12 34 56 78$/);
});
