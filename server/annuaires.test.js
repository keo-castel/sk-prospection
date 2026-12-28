// Contacts des listes publiques (RGE, OpenStreetMap…), refus de prospection au registre national, reprise des fiches
// écartées faute de contact. Entreprises inventées, aucun appel réel.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.SKP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'annuaires-'));
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'TAVILY_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SMTP_HOST', 'SK_SMTP_HOST']) delete process.env[k];
const db = await import('./db.js');
const { createMemoryStore } = await import('./store/memory.js');
const { contactsPublics, telFr, emailPropre, sitePropre } = await import('./annuaires.js');
const { normalizeCompany } = await import('./sirene.js');
const { mentionSource, OPT_OUT, validateMessage } = await import('./rules.js');
const { startHunt, entretien, retrouverContact, verifierRegistre, enrich, entrepriseDuSite } = await import('./pipeline.js');
const { siteDouteux } = await import('./correspondance.js');
const { viderCacheDns } = await import('./adresses.js');
const dnsPromises = (await import('node:dns')).promises;
dnsPromises.resolveMx = async () => [{ exchange: 'mx.exemple', priority: 10 }];

// Réseau simulé : chaque test dit ce que répondent les services ; tout le reste est refusé.
let routes = [];
let appels = [];
globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  appels.push(u);
  for (const [re, rep] of routes) if (re.test(u)) { const r = typeof rep === 'function' ? rep(u) : rep; return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } }); }
  throw new Error('réseau coupé pour le test');
};
beforeEach(() => { routes = []; appels = []; viderCacheDns(); db.useStore(createMemoryStore(fs.mkdtempSync(path.join(os.tmpdir(), 'annuaires-')))); });

const S = '900000017';
const rge = (x = {}) => ({ siret: `${S}00012`, nom_entreprise: 'DURAND CHAUFFAGE', code_postal: '27200', telephone: '02 00 00 00 17', email: 'Contact@Durand-Chauffage-Exemple.fr', site_internet: 'https://www.qualit-enr.org/acs_entreprise.php?id=1', ...x });
const api = (siren, x = {}) => ({ siren, nom_complet: `ENTREPRISE ${siren}`, nom_raison_sociale: `ENTREPRISE ${siren}`, categorie_entreprise: 'PME', tranche_effectif_salarie: '02', opposition_diffusion_commerciale: false, dirigeants: [{ type_dirigeant: 'personne physique', nom: 'DURAND', prenoms: 'PAUL', qualite: 'Gérant' }], complements: { est_rge: true }, siege: { siret: `${siren}00012`, activite_principale: '43.22A', code_postal: '27200', commune: '27681', libelle_commune: 'VERNON', departement: '27' }, ...x });

test('coordonnées remises au propre, organismes et adresses hors entreprise écartés', () => {
  assert.equal(telFr('+33 (0)1 02 03 04 05'), '01 02 03 04 05');
  assert.equal(telFr('0612345678 / 0200000000'), '06 12 34 56 78');
  assert.equal(telFr('0899 00 00 00'), null);
  assert.equal(emailPropre('Paul@Exemple-Durand.fr; autre@x.fr'), 'paul@exemple-durand.fr');
  assert.equal(emailPropre('contact@qualibat.com'), null);
  assert.equal(emailPropre('pas une adresse'), null);
  assert.equal(sitePropre('http://www.qualit-enr.org/acs_entreprise.php?id=1'), null);
  assert.equal(sitePropre('https://www.facebook.com/durand'), null);
  assert.equal(sitePropre('durand-exemple.fr'), 'https://durand-exemple.fr/');
});

test('liste RGE : contact retrouvé par SIREN, siège d\'abord, sans doublon', async () => {
  routes = [[/entreprises-rge-2.*email_eq/, { results: [{ siret: `${S}00012` }] }], [/entreprises-rge-2/, { results: [rge({ siret: `${S}00020`, email: 'agence@durand-chauffage-exemple.fr' }), rge(), rge(), rge({ siret: '99999999900011', email: 'x@autre-exemple.fr' })] }]];
  const r = await contactsPublics({ siren: S, siret: `${S}00012`, nom: 'Durand Chauffage', secteur: 'plomberie' });
  assert.deepEqual(r.emails, ['contact@durand-chauffage-exemple.fr', 'agence@durand-chauffage-exemple.fr']);
  assert.deepEqual(r.phones, ['02 00 00 00 17']);
  assert.equal(r.site, null);
  assert.equal(r.sources['contact@durand-chauffage-exemple.fr'], 'rge');
  assert.ok(!appels.some((u) => /historique|overpass/.test(u)), 'contact complet : les autres listes ne sont pas interrogées');
});

test('adresse partagée par plusieurs entreprises : jamais retenue', async () => {
  routes = [[/entreprises-rge-2.*email_eq/, { results: [{ siret: `${S}00012` }, { siret: '90000002500011' }] }], [/entreprises-rge-2/, { results: [rge()] }], [/historique/, { results: [] }], [/overpass/, { elements: [] }]];
  const r = await contactsPublics({ siren: S, siret: `${S}00012`, nom: 'Durand Chauffage', secteur: 'plomberie' });
  assert.deepEqual(r.emails, []);
  assert.deepEqual(r.phones, ['02 00 00 00 17']);
});

test('historique RGE : une certification finie depuis plus de trois ans ne compte plus', async () => {
  const l = (an) => ({ ...rge(), date_fin: `${an}-01-01` });
  routes = [[/historique-rge.*email_eq/, { results: [] }], [/historique/, { results: [l(2019)] }], [/entreprises-rge-2/, { results: [] }], [/overpass/, { elements: [] }]];
  assert.equal(await contactsPublics({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie' }, { now: new Date('2026-12-28') }), null);
  routes[1] = [/historique/, { results: [l(2025)] }];
  assert.equal((await contactsPublics({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie' }, { now: new Date('2026-12-28') })).sources['contact@durand-chauffage-exemple.fr'], 'rge_historique');
});

test('OpenStreetMap : même SIREN ou nom unique dans la commune, jamais un homonyme', async () => {
  const c = { siren: S, siret: `${S}00012`, nom: 'Agence du Fleuve', secteur: 'agence_immo', code_commune: '27681' };
  const lieu = (t) => ({ type: 'node', tags: { name: 'Agence du Fleuve', office: 'estate_agent', 'contact:phone': '+33 2 00 00 00 17', website: 'https://agence-fleuve-exemple.fr', ...t } });
  routes = [[/overpass/, { elements: [lieu({ 'ref:FR:SIRET': '90000009900011' }), { type: 'area', tags: { name: 'Vernon', website: 'https://mairie-exemple.fr' } }] }]];
  assert.equal(await contactsPublics(c), null);
  routes = [[/overpass/, { elements: [lieu({}), lieu({ phone: '02 00 00 00 99' })] }]];
  assert.equal(await contactsPublics(c), null);
  routes = [[/overpass/, { elements: [lieu({})] }]];
  assert.deepEqual((await contactsPublics(c)).phones, ['02 00 00 00 17']);
  assert.ok(!appels.some((u) => /ademe/.test(u)), 'pas de liste du bâtiment pour une agence');
  assert.ok(appels.at(-1).includes('"^(Agence.du.Fleuve)$"'));
});

test('source en panne : la chasse continue', async () => {
  const notes = [];
  assert.equal(await contactsPublics({ siren: S, siret: `${S}00012`, nom: 'Durand Chauffage', secteur: 'plomberie' }, { log: (m) => notes.push(m) }), null);
  assert.ok(notes.length >= 2);
});

test('le premier message dit d\'où vient l\'adresse, une seule fois, et seulement si elle vient d\'une liste', () => {
  const corps = `Bonjour,\n\nTexte.\n\nBonne journée,\nKéo\n\n${OPT_OUT}`;
  const p = { email: 'contact@durand-chauffage-exemple.fr', sources_contact: { 'contact@durand-chauffage-exemple.fr': 'rge' } };
  const t = mentionSource(corps, p);
  assert.match(t, /liste publique des entreprises RGE\.$/);
  assert.equal(mentionSource(t, p), t);
  assert.equal(mentionSource(t, { ...p, email: 'autre@durand-chauffage-exemple.fr' }), corps);
  assert.equal(mentionSource(corps, { email: 'a@b.fr' }), corps);
});

test('chasse : certifiées RGE d\'abord, puis les autres ; celles qui refusent la prospection sont sautées', async () => {
  const vus = [];
  routes = [[/recherche-entreprises/, (u) => {
    const q = new URL(u); const certifiees = q.searchParams.get('est_rge') === 'true'; vus.push(certifiees ? 'rge' : 'toutes');
    const l = certifiees ? [api('900000025'), api('900000033', { opposition_diffusion_commerciale: true })] : [api('900000041', { complements: {} }), api('900000025')];
    return { results: l, total_results: l.length, total_pages: certifiees ? 1 : 3 };
  }]];
  await db.updateSettings({ hunt: { secteurs: ['plomberie'], zones: ['27'], tranches: ['02'], max: 2 } });
  await startHunt();
  const st = await db.getState('hunt');
  assert.deepEqual(vus, ['rge', 'toutes']);
  assert.equal(st.target, 2);
  assert.ok(st.log.some((l) => /1 entreprise sautée : elle refuse la prospection/.test(l.msg)));
  // Les certifiées viennent de partir en analyse : leur page est relue une fois, puis elles sont considérées finies.
  const cle = Object.keys(await db.getState('huntCurseurs')).find((k) => k.endsWith('|rge'));
  assert.equal((await db.getState('huntCurseurs'))[cle], 1);
});

test('registre : une entreprise qui refuse sort de la file, pas celle qui a répondu ni celle ajoutée à la main', async () => {
  routes = [[/recherche-entreprises/, (u) => ({ results: [api(new URL(u).searchParams.get('q'), { opposition_diffusion_commerciale: true })], total_results: 1, total_pages: 1 })]];
  const f = (n, x) => db.addProspect({ siren: `90000010${n}`, nom: `Fiche ${n}`, statut: 'approuve', email: `a@fiche${n}-exemple.fr`, linkedin_statut: 'a_inviter', source: 'chasse', ...x });
  const [a, b, c, d] = [await f(1), await f(2, { statut: 'relance', date_envoi: new Date().toISOString() }), await f(3, { statut: 'repondu', a_repondu: true }), await f(4, { source: 'manuel' })];
  for (const p of [a, b, c, d]) await verifierRegistre(p);
  const lu = async (p) => db.getProspect(p.id);
  assert.equal((await lu(a)).statut, 'ecarte');
  assert.match((await lu(a)).raison_ecart, /Refuse la prospection/);
  assert.equal((await lu(a)).linkedin_statut, null);
  assert.equal((await lu(b)).statut, 'stop');
  assert.equal((await lu(c)).statut, 'repondu');
  assert.equal((await lu(d)).statut, 'approuve');
  assert.ok(validateMessage({ objet: 'x', corps: 'y' }, await lu(d)).warnings.some((w) => /refuse la prospection/.test(w)));
  const n = appels.length; await verifierRegistre(await lu(d)); assert.equal(appels.length, n, 'lu une seule fois');
});

test('fiche écartée faute de contact : reprise quand la liste publique donne son adresse', async () => {
  await db.updateSettings({ sender: { nom: 'Kéo Exemple' }, minScore: 0 });
  routes = [
    [/recherche-entreprises/, (u) => ({ results: [api(new URL(u).searchParams.get('q'))], total_results: 1, total_pages: 1 })],
    [/entreprises-rge-2.*email_eq/, { results: [{ siret: `${S}00012` }] }], [/entreprises-rge-2/, { results: [rge()] }], [/historique/, { results: [] }], [/overpass/, { elements: [] }],
  ];
  const p = await db.addProspect({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie', ville: 'Vernon', code_postal: '27200', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone (LinkedIn seulement)', linkedin_url: 'https://www.linkedin.com/in/exemple', linkedin_statut: 'invite', source: 'chasse', dirigeant: { prenom: 'Paul', nom: 'Durand' } });
  const autre = await db.addProspect({ siren: '900000066', nom: 'Score bas', statut: 'ecarte', raison_ecart: 'Score trop bas (10 < 40)', source: 'chasse' });
  const r = await entretien({ deadline: Date.now() + 60_000 });
  assert.equal(r.retrouves, 1);
  const q = await db.getProspect(p.id);
  assert.equal(q.email, 'contact@durand-chauffage-exemple.fr');
  assert.equal(q.email_source, 'annuaire');
  assert.equal(q.telephone, '02 00 00 00 17');
  assert.ok(['approuve', 'a_valider'].includes(q.statut), q.statut);
  assert.equal(q.linkedin_statut, 'invite');
  assert.equal(q.raison_ecart, null);
  assert.match(q.message, /liste publique des entreprises RGE/);
  assert.equal((await db.getProspect(autre.id)).statut, 'ecarte');
  // Au passage suivant, elle n'est pas relue.
  assert.equal((await entretien({ deadline: Date.now() + 60_000 })).vus, 0);
});

test('rien dans les listes : la fiche reste écartée ; source en panne : on réessaiera', async () => {
  const p = await db.addProspect({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', registre_vu: '2026-12-01', source: 'chasse' });
  assert.equal(await retrouverContact(p.id), null);
  assert.ok(!(await db.getProspect(p.id)).annuaires_vus);
  routes = [[/ademe/, { results: [] }], [/overpass/, { elements: [] }]];
  await retrouverContact(p.id);
  const q = await db.getProspect(p.id);
  assert.ok(q.annuaires_vus);
  assert.equal(q.statut, 'ecarte');
});

test('refus au registre : ni IA ni message pour une entreprise chassée', async () => {
  const c = { ...normalizeCompany(api(S, { opposition_diffusion_commerciale: true })), secteur: 'plomberie' };
  assert.equal(c.opposition_prospection, true);
  assert.equal(c.code_commune, '27681');
  const p = await enrich(c, { pub: null });
  assert.equal(p.statut, 'ecarte');
  assert.equal(siteDouteux({ site: 'https://x-exemple.fr', site_source: 'annuaire', audit: { domain: 'x-exemple.fr' }, nom: 'Durand' }), false);
});

// ---------- Suites de la relecture ----------
const registre = (rep) => [[/recherche-entreprises/, (u) => { const r = rep(new URL(u).searchParams.get('q')); return { results: r, total_results: r.length, total_pages: 1 }; }]];

test('diffusion partielle demandée par la personne : même effet qu\'un refus de prospection', () => {
  assert.equal(normalizeCompany(api(S, { statut_diffusion: 'P' })).opposition_prospection, true);
  assert.equal(normalizeCompany(api(S, { statut_diffusion: 'O' })).opposition_prospection, false);
});

test('registre relu tous les quatre mois ; entreprise fermée : elle sort, et sort aussi de la tournée', async () => {
  const ilya = (j) => new Date(Date.now() - j * 86400_000).toISOString();
  routes = registre((q) => [api(q, { opposition_diffusion_commerciale: true })]);
  const a = await db.addProspect({ siren: S, nom: 'A', statut: 'approuve', email: 'a@a-exemple.fr', registre_vu: ilya(30), source: 'chasse' });
  await verifierRegistre(a); assert.equal(appels.length, 0, 'lu il y a un mois');
  const b = await db.updateProspect(a.id, { registre_vu: ilya(130) });
  await verifierRegistre(b); assert.equal((await db.getProspect(a.id)).statut, 'ecarte', 'le refus est arrivé après');
  // Comme le vrai annuaire : une entreprise fermée n'apparaît pas quand on demande les actives.
  routes = [[/recherche-entreprises/, (u) => { const q = new URL(u).searchParams; const r = q.get('etat_administratif') === 'A' ? [] : [{ ...api(q.get('q')), etat_administratif: 'C' }]; return { results: r, total_results: r.length, total_pages: 1 }; }]];
  const c = await db.addProspect({ siren: '900000025', nom: 'C', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', source: 'chasse' });
  await verifierRegistre(c);
  const lu = await db.getProspect(c.id);
  assert.deepEqual([lu.fermee, lu.raison_ecart], [true, 'Entreprise fermée au registre national']);
  // Introuvable n'est pas fermée : on ne conclut rien.
  routes = registre(() => []);
  const d = await db.addProspect({ siren: '900000033', nom: 'D', statut: 'approuve', email: 'd@d-exemple.fr', source: 'chasse' });
  await verifierRegistre(d); const lue = await db.getProspect(d.id); assert.deepEqual([lue.statut, lue.fermee ?? null, lue.registre_introuvable, !!lue.registre_vu], ['approuve', null, true, true], 'notée comme lue : pas redemandée tous les jours');
});

test('rendez-vous pris pendant la lecture du registre : la fiche n\'est pas écartée', async () => {
  const p = await db.addProspect({ siren: S, nom: 'A', statut: 'a_appeler', telephone: '02 00 00 00 17', source: 'chasse' });
  routes = registre((q) => [api(q, { opposition_diffusion_commerciale: true })]);
  const reel = globalThis.fetch;
  globalThis.fetch = async (u) => { await db.updateProspect(p.id, { statut: 'rdv', a_repondu: true }); return reel(u); };
  await verifierRegistre(p).finally(() => { globalThis.fetch = reel; });
  assert.equal((await db.getProspect(p.id)).statut, 'rdv');
});

test('mentions légales : ni l\'hébergeur ni l\'agence qui a fait le site ne sont pris pour l\'entreprise', async () => {
  const noms = { 900000041: 'NUAGE SERVEURS', 900000058: 'STUDIO PIXEL', 900000017: 'DURAND CHAUFFAGE' };
  routes = registre((q) => (noms[q] ? [{ ...api(q), nom_complet: noms[q], nom_raison_sociale: noms[q] }] : []));
  const audit = { sirens: ['900000041', '900000058', '900000017'], title: 'Durand Chauffage, plombier à Vernon', h1: 'Durand Chauffage', domain: 'durand-chauffage-exemple.fr' };
  assert.equal((await entrepriseDuSite(audit, '')).siren, '900000017');
  assert.equal(await entrepriseDuSite({ ...audit, sirens: ['900000041', '900000058'] }, 'Durand Chauffage'), null);
});

test('OpenStreetMap : le boucher Durand n\'est pas le plombier Durand', async () => {
  const c = { siren: S, siret: `${S}00012`, nom: 'Durand', secteur: 'plomberie', code_commune: '27681' };
  const lieu = (t) => [[/overpass/, { elements: [{ type: 'node', tags: { name: 'Durand', phone: '02 00 00 00 17', ...t } }] }], [/ademe/, { results: [] }]];
  routes = lieu({ shop: 'butcher' }); assert.equal(await contactsPublics(c), null);
  routes = lieu({}); assert.equal(await contactsPublics(c), null, 'nom trop court et métier inconnu');
  routes = lieu({ craft: 'plumber' }); assert.deepEqual((await contactsPublics(c)).phones, ['02 00 00 00 17']);
});

test('adresses : chevrons ouverts, décor refusé ; la mention suit la vraie source', () => {
  assert.equal(emailPropre('Paul Durand <Paul@Durand-Exemple.fr>'), 'paul@durand-exemple.fr');
  for (const x of ['paul@durand', 'paul@durand..fr', 'paul"@durand.fr', '(paul@durand']) assert.equal(emailPropre(x), null, x);
  const corps = `Bonjour,\n\nTexte.\n\nBonne journée,\nKéo\n\n${OPT_OUT}`;
  assert.match(mentionSource(corps, { email: 'paul.durand@durand-exemple.fr', email_source: 'site' }), /figure sur votre site internet\.$/);
  assert.equal(mentionSource(corps, { email: 'contact@durand-exemple.fr', email_source: 'site' }), corps);
  assert.match(mentionSource(corps, { email: 'x@durand-exemple.fr', sources_contact: { 'x@durand-exemple.fr': 'rge_historique' } }), /historique public des entreprises RGE\.$/);
});

test('deux entreprises sur Facebook ne sont pas la même ; une adresse décorée reste en opposition', async () => {
  const a = await db.addProspect({ nom: 'Un', site: 'https://www.facebook.com/un-exemple', site_domain: 'facebook.com', statut: 'approuve' });
  assert.equal(await db.findDuplicate({ site: 'https://www.facebook.com/deux-exemple' }), null);
  await db.updateProspect(a.id, { site: 'https://un-exemple.fr', site_domain: 'un-exemple.fr' });
  assert.equal((await db.findDuplicate({ site: 'https://un-exemple.fr/contact' })).id, a.id);
  await db.addOpposition('paul@durand-exemple.fr');
  assert.equal(await db.isOpposed('Paul Durand <PAUL@durand-exemple.fr>'), true);
  assert.equal(await db.isOpposed('autre@ailleurs-exemple.fr'), false);
});

test('source publique en panne pendant la chasse : la fiche sera relue ; cinq essais au plus', async () => {
  const p = await db.addProspect({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', registre_vu: new Date().toISOString(), source: 'chasse' });
  for (let i = 1; i <= 4; i++) { await retrouverContact(p.id); assert.equal((await db.getProspect(p.id)).annuaires_essais, i); }
  await retrouverContact(p.id);
  assert.ok((await db.getProspect(p.id)).annuaires_vus);
});

test('fiche visitée ou rappelée entre-temps : la recherche de contact n\'y touche pas', async () => {
  for (const x of [{ visites: [{ date: '2026-12-20', resultat: 'absent' }] }, { rappel_le: '2027-01-04T09:00:00Z' }, { demande_site: { date: '2026-12-20' } }]) {
    const p = await db.addProspect({ siren: String(900000100 + Math.floor(Math.random() * 800)), nom: 'X', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', source: 'chasse', ...x });
    const n = appels.length; assert.equal(await retrouverContact(p.id), null); assert.equal(appels.length, n);
  }
});

// ---------- Relecture : registre en panne, fiche à appeler ----------
test('registre en panne pendant l\'entretien : ni message préparé, ni fiche notée « vérifiée »', async () => {
  const p = await db.addProspect({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', source: 'chasse' });
  routes = [[/entreprises-rge-2.*email_eq/, { results: [{ siret: `${S}00012` }] }], [/entreprises-rge-2/, { results: [rge()] }]]; // le registre, lui, ne répond pas
  assert.equal(await retrouverContact(p.id), null);
  const q = await db.getProspect(p.id);
  assert.deepEqual([q.statut, q.registre_vu ?? null, q.email ?? null], ['ecarte', null, null]);
});

test('envoi : une entreprise jamais lue au registre attend si le registre est en panne ; si elle refuse, rien ne part', async () => {
  const autopilot = await import('./autopilot.js');
  const x = { secteur: 'plomberie', canal: 'email', statut: 'approuve', objet: 'Bonjour', message: 'Bonjour', source: 'chasse' };
  const p = await db.addProspect({ ...x, siren: S, nom: 'Durand', email: 'a@a-exemple.fr', score: 90 });
  const lue = await db.addProspect({ ...x, siren: '900000025', nom: 'Martin', email: 'b@b-exemple.fr', score: 50, registre_vu: new Date().toISOString() });
  await db.updateSettings({ dryRun: false, warmup: false });
  assert.deepEqual(await autopilot.sendFirst(p), { registre: true });
  assert.equal((await db.getProspect(p.id)).statut, 'approuve', 'elle garde sa place');
  assert.equal((await autopilot.nextAction()).p.id, lue.id, 'celles déjà lues passent devant pendant une heure');
  await db.setState('autopilot', { registreKo: null });
  routes = [[/recherche-entreprises/, { results: [api(S, { opposition_diffusion_commerciale: true })] }]];
  assert.deepEqual(await autopilot.sendFirst(await db.getProspect(p.id)), { registre: true });
  assert.equal((await db.getProspect(p.id)).statut, 'ecarte');
});

test('registre injoignable : l\'entretien s\'arrête tout de suite et le dit', async () => {
  for (let i = 0; i < 8; i++) await db.addProspect({ siren: `90000010${i}`, nom: `E${i}`, statut: 'approuve', email: `a@e${i}-exemple.fr`, source: 'chasse' });
  await assert.rejects(entretien({ deadline: Date.now() + 300_000 }), /registre national ne répond pas/);
  assert.equal(new Set(appels.map((u) => u.match(/q=(\d{9})/)?.[1])).size, 5);
});

test('entretien coupé en route : relancé dans la journée, trois fois au plus', async () => {
  const autopilot = await import('./autopilot.js');
  const { localParts, apresJoursOuvres, instant } = await import('./calendrier.js');
  const ymd = apresJoursOuvres(localParts(new Date()).ymd, 1);
  const enFile = () => db.jobsPending('entretien');
  for (let i = 1; i <= 4; i++) {
    await db.unlock('entretien');
    await autopilot.routines({ now: instant(ymd, 9, i * 10) }).catch(() => {});
    assert.equal(await enFile(), i <= 3 ? 1 : 0, `passage ${i}`);
    const j = i <= 3 && await db.claimJob(); if (j) await db.jobDone(j.id, 'coupé');
  }
});

test('entretien : fait seulement si tout a été lu ; les contacts ne sont cherchés qu\'une fois par jour, dans le budget', async () => {
  for (let i = 0; i < 3; i++) await db.addProspect({ siren: `90000010${i}`, nom: `E${i}`, statut: 'approuve', email: `a@e${i}-exemple.fr`, source: 'chasse' });
  const loin = () => ({ deadline: Date.now() + 300_000 });
  assert.equal((await entretien({ deadline: Date.now() - 1 })).complet, false, 'pas de temps : rien n\'est lu');
  assert.equal((await entretien(loin())).complet, false, 'registre en panne pour trois fiches : pas fini');
  routes = [[/recherche-entreprises/, (u) => ({ results: [api(u.match(/q=(\d{9})/)[1])] })], [/ademe|overpass/, { results: [], elements: [] }]];
  await db.addProspect({ siren: S, nom: 'Durand Chauffage', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', source: 'chasse' });
  const r = await entretien(loin()); assert.deepEqual([r.complet, r.vus], [true, 1]);
  await db.addProspect({ siren: '900000025', nom: 'Autre', secteur: 'plomberie', statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone trouvé', source: 'chasse' });
  assert.equal((await entretien(loin())).vus, 0, 'contacts : une fois par jour');
});

test('relance à la main : jamais « envoyée » si rien n\'est parti ; un registre muet ne fait pas attendre', async () => {
  const { handle } = await import('./api.js'); const { verifierRegistre } = await import('./pipeline.js');
  const p = await db.addProspect({ siren: S, nom: 'Durand', secteur: 'plomberie', canal: 'email', statut: 'envoye', email: 'a@a-exemple.fr', objet: 'Bonjour', message: 'Bonjour', date_envoi: new Date(Date.now() - 4 * 86400_000).toISOString(), source: 'chasse' });
  routes = [[/recherche-entreprises/, { results: [api(S, { opposition_diffusion_commerciale: true })] }]];
  const r = await handle({ method: 'POST', path: `/prospects/${p.id}/relance`, body: {} });
  assert.equal(r.status, 409); assert.match(r.json.error, /refuse|opposée|prospection/i);
  const avant = globalThis.fetch; globalThis.fetch = () => new Promise(() => {});
  const q = await db.addProspect({ siren: '900000025', nom: 'Martin', statut: 'envoye', email: 'b@b-exemple.fr' }); const t0 = Date.now();
  assert.equal((await verifierRegistre(q, { delai: 60 })).registre_vu ?? null, null); assert.ok(Date.now() - t0 < 3000);
  globalThis.fetch = avant;
});
