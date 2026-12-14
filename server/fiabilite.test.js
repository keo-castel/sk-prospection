// Fiabilité des envois : jamais deux fois le même message, mode test respecté, relances espacées,
// désinscriptions reconnues, chasse qui reprend où elle s'était arrêtée.
// Sans réseau : annuaire simulé, boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-52cd';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];

// Annuaire simulé : 30 pages de 2 entreprises électriciennes en Seine-Maritime.
const PAGES = 30;
const entreprise = (n) => ({
  siren: String(500000000 + n), nom_complet: `ELEC EXEMPLE ${n}`, nom_raison_sociale: `ELEC EXEMPLE ${n}`, tranche_effectif_salarie: '02',
  siege: { siret: `${500000000 + n}00011`, activite_principale: '43.21A', code_postal: '76000', libelle_commune: 'ROUEN', adresse: '1 RUE X 76000 ROUEN' },
  dirigeants: [{ type_dirigeant: 'personne physique', nom: 'DUPONT', prenoms: 'PAUL', qualite: 'Gérant' }],
});
const pagesLues = [];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.includes('recherche-entreprises')) throw new Error(`réseau coupé dans les tests : ${u}`);
  const page = +new URL(u).searchParams.get('page');
  pagesLues.push(page);
  const results = page <= PAGES ? [entreprise(page * 2 - 1), entreprise(page * 2)] : [];
  return new Response(JSON.stringify({ results, total_results: PAGES * 2, total_pages: PAGES }), { headers: { 'content-type': 'application/json' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let api; let autopilot; let mailer; let rules; let pipeline; let gestion; let adresses;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', telephone: '06 00 00 00 00', site: 'Paris' };
const MESSAGE = [
  'Bonjour,',
  "En parcourant votre site, j'ai noté que l'atelier Solario accompagne de nombreux clients depuis longtemps. Je n'ai pas trouvé de moyen de réserver un créneau en ligne : il semble que tout passe par le téléphone ou par le formulaire.",
  'SK Automation mettrait en place une prise de rendez-vous en ligne reliée à vos agendas, avec confirmation et rappel envoyés automatiquement au client, pour que vos collaborateurs gagnent du temps.',
  'Seriez-vous disponible pour un échange de 15 minutes cette semaine ou la suivante, sans engagement ?',
  "Bonne journée,\nKéo Castel\nCo-Fondateur · SK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.",
].join('\n\n');
const fiche = (nom, domaine, extra = {}) => ({ nom, email: `contact@${domaine}`, canal: 'email', statut: 'a_valider', score: 80, objet: `Prise de rendez-vous chez ${nom.split(' ')[0]}`, message: MESSAGE.replace('Solario', nom.split(' ')[0]), site: `https://${domaine}`, ...extra });
// Domaines inventés : on répond à la place du DNS.
const recoitDesMails = (domaine) => adresses.domaineRecoitMails(domaine, { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  rules = await import('./rules.js');
  pipeline = await import('./pipeline.js');
  gestion = await import('./gestion.js');
  adresses = await import('./adresses.js');
  await db.updateSettings({ sender, autoRelance: false, dryRun: false });
});

// ---------- Jamais deux fois le même message ----------
test('écran resté ouvert : une fiche déjà envoyée ne peut ni être réapprouvée ni repartir', async () => {
  await recoitDesMails('solario-exemple.fr');
  const p = await db.addProspect(fiche('Solario Ingenierie', 'solario-exemple.fr'));
  await call('POST', `/prospects/${p.id}/approve`, {});
  mailer.sentForTests.length = 0;
  await call('POST', `/prospects/${p.id}/send`, {});
  assert.equal(mailer.sentForTests.length, 1);
  const envoye = await db.getProspect(p.id);
  assert.equal(envoye.statut, 'envoye');
  // L'écran « À valider », chargé avant l'envoi, propose encore « Approuver » et « Envoyer maintenant ».
  await assert.rejects(call('POST', `/prospects/${p.id}/approve`, {}), (e) => e.status === 409 && /déjà été traitée/.test(e.message));
  await assert.rejects(call('POST', `/prospects/${p.id}/send`, {}), /à valider ou approuvé/);
  // Même avec une copie périmée de la fiche (encore « approuvée »), rien ne repart et la date d'envoi ne bouge pas.
  await assert.rejects(autopilot.sendFirst({ ...envoye, statut: 'approuve', date_envoi: null }, { force: true }), /Déjà envoyé/);
  assert.equal(mailer.sentForTests.length, 1);
  assert.equal((await db.getProspect(p.id)).date_envoi, envoye.date_envoi);
  // Une fiche qui a répondu ne repasse pas non plus en « approuvé ».
  await db.updateProspect(p.id, { statut: 'repondu', a_repondu: true });
  await assert.rejects(call('POST', `/prospects/${p.id}/approve`, {}), (e) => e.status === 409);
});

test('mode test : « Envoyer maintenant » dépose la copie dans ta boîte, le prospect ne reçoit rien', async () => {
  await recoitDesMails('kinagest-exemple.fr');
  const p = await db.addProspect(fiche('Kinagest', 'kinagest-exemple.fr', { statut: 'approuve' }));
  await db.updateSettings({ dryRun: true });
  mailer.sentForTests.length = 0;
  await call('POST', `/prospects/${p.id}/send`, {});
  await db.updateSettings({ dryRun: false });
  assert.equal(mailer.sentForTests.length, 1);
  assert.match(JSON.stringify(mailer.sentForTests[0].to), /contact@sk-automation\.fr/);
  assert.doesNotMatch(JSON.stringify(mailer.sentForTests[0].to), /kinagest/);
  const apres = await db.getProspect(p.id);
  assert.equal(apres.statut, 'approuve');
  assert.ok(!apres.date_envoi);
});

test('relance à la main : pas de second message dans les 24 heures, ni après une réponse', async () => {
  const p = await db.addProspect(fiche('Synexa', 'synexa-exemple.fr', { statut: 'envoye', date_envoi: jours(5), message_id: '<a@test>' }));
  mailer.sentForTests.length = 0;
  await call('POST', `/prospects/${p.id}/relance`, {});
  assert.equal(mailer.sentForTests.length, 1);
  // Double appui sur le bouton.
  await assert.rejects(call('POST', `/prospects/${p.id}/relance`, {}), (e) => e.status === 409 && /moins de 24 heures/.test(e.message));
  assert.equal(mailer.sentForTests.length, 1);
  await db.updateProspect(p.id, { statut: 'repondu', a_repondu: true });
  await assert.rejects(call('POST', `/prospects/${p.id}/relance`, {}), (e) => e.status === 409);
});

test("plafond du jour atteint : le worker n'est plus réveillé pour rien", async () => {
  // Une fiche approuvée attend encore ; on complète les nouveaux e-mails du jour jusqu'à 2.
  await db.setState('autopilot', { running: true, nextAt: 0 });
  const mercredi = new Date('2026-12-09T10:00:00Z');
  while ((await autopilot.envoisDuJour()).premiers < 2) { await db.countSend('email'); await db.countSend('premier'); }
  await db.updateSettings({ dailyCap: 2, relanceCap: 0, warmup: false });
  assert.equal(await autopilot.needsWorker(mercredi), null);
  await db.updateSettings({ dailyCap: 40 });
  assert.equal(await autopilot.needsWorker(mercredi), 'message à envoyer');
  await db.updateSettings({ relanceCap: 40 });
  await db.setState('autopilot', { running: false });
});

test('deux envois au même instant : un seul message part', async () => {
  await recoitDesMails('valoris-exemple.fr');
  const p = await db.addProspect(fiche('Valoris', 'valoris-exemple.fr', { statut: 'approuve' }));
  mailer.sentForTests.length = 0;
  // « Envoyer maintenant » pendant qu'un tour d'autopilote prend la même fiche.
  const r = await Promise.allSettled([autopilot.sendFirst(p, { force: true }), autopilot.sendFirst(p)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(mailer.sentForTests.length, 1);
  // Une fiche remise en file alors que son message est parti n'est plus proposée à l'envoi et sort de la file.
  await db.updateProspect(p.id, { statut: 'approuve' });
  await assert.rejects(autopilot.sendFirst(await db.getProspect(p.id)), /Déjà envoyé/);
  assert.equal((await db.getProspect(p.id)).statut, 'envoye');
  assert.equal(mailer.sentForTests.length, 1);
});

test('objet vide : jamais levé par « approuver quand même »', async () => {
  const p = await db.addProspect(fiche('Renovim', 'renovim-exemple.fr', { objet: '' }));
  const v = await pipeline.validate(await db.getProspect(p.id));
  assert.equal(v.ok, false);
  assert.ok(v.fermes.some((x) => /Objet présent/.test(x)), 'un objet absent protège l\'envoi : il ne se lève pas');
  await assert.rejects(call('POST', `/prospects/${p.id}/approve`, { forcer: true }), (e) => e.status === 422);
  // Un objet trop long reste un point de style, que tu peux lever.
  const long = await pipeline.validate({ ...(await db.getProspect(p.id)), objet: 'Prise de rendez-vous chez Renovim : une idée simple pour vos équipes commerciales et techniques' });
  assert.deepEqual(long.fermes, []);
});

// ---------- Relances ----------
test('relances : après une pause, la deuxième ne suit pas la première de quelques minutes', () => {
  const base = { statut: 'relance', date_envoi: jours(20), a_repondu: false };
  // Premier envoi il y a 20 jours, autopilote arrêté depuis : la relance 1 vient de partir.
  assert.equal(rules.relanceDue({ ...base, statut: 'envoye', relances: [] }), 1);
  assert.equal(rules.relanceDue({ ...base, relances: [{ date: jours(0.01) }] }), 0, 'relance 2 pas due tout de suite');
  assert.equal(rules.relanceDue({ ...base, relances: [{ date: jours(5) }] }), 0);
  assert.equal(rules.relanceDue({ ...base, relances: [{ date: jours(6.1) }] }), 2, 'due après l\'écart prévu (6 jours)');
  // Rythme normal inchangé : J+4 puis J+10.
  assert.equal(rules.relanceDue({ ...base, date_envoi: jours(10.1), relances: [{ date: jours(6.1) }] }), 2);
  assert.equal(rules.relanceDue({ ...base, date_envoi: jours(9), relances: [{ date: jours(5) }] }), 0);
  // Fin de séquence : pas d'arrêt le jour même de la dernière relance.
  assert.equal(rules.doitStopper({ ...base, relances: [{ date: jours(7) }, { date: jours(0.5) }] }), false);
  assert.equal(rules.doitStopper({ ...base, relances: [{ date: jours(14) }, { date: jours(7.1) }] }), true);
});

// ---------- Erreurs d'envoi ----------
test("erreurs d'envoi : classées par code, pas par le texte du message", () => {
  const e = (message, extra = {}) => Object.assign(new Error(message), extra);
  assert.equal(autopilot.genreErreurEnvoi(e('Invalid login: 535 5.7.8', { code: 'EAUTH', responseCode: 535 })), 'connexion');
  // Une adresse refusée qui contient « auth » ne met plus l'autopilote en pause.
  assert.equal(autopilot.genreErreurEnvoi(e('550 5.1.1 <contact@gauthier-exemple.fr>: user unknown', { code: 'EENVELOPE', responseCode: 550 })), 'refus');
  // Panne ou refus temporaire : la fiche reste en file.
  // La boîte d'envoi ne répond pas : toutes les fiches sont concernées, la fiche reste en file.
  assert.equal(autopilot.genreErreurEnvoi(e('Connection timeout', { code: 'ETIMEDOUT' })), 'panne');
  // Refus temporaire propre à un destinataire : on réessaie cette fiche, sans arrêter l'autopilote.
  assert.equal(autopilot.genreErreurEnvoi(e('451 4.7.1 try again later', { code: 'EENVELOPE', responseCode: 451 })), 'passagere');
  assert.equal(autopilot.genreErreurEnvoi(e('Message non conforme : objet trop long')), 'regle');
});

// ---------- Réponses ----------
const mail = (entetes, corps) => Buffer.from(`${entetes.join('\r\n')}\r\n\r\n${corps}`, 'utf8');

test('désinscription : bouton « Se désabonner » (objet STOP, corps vide) et formulations courantes', () => {
  const clic = mailer.lireReponse(mail(['From: contact@synexa-exemple.fr', 'Subject: STOP', 'Content-Type: text/plain; charset=UTF-8'], ''));
  assert.equal(clic.stop, true);
  // Quoted-printable en UTF-8 (accents sur deux octets).
  const qp = mailer.lireReponse(mail(['Subject: Re: Prise de rendez-vous', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable'],
    'Bonjour,\r\nMerci de me d=C3=A9sinscrire de votre liste.\r\n\r\nLe lun. 7 d=C3=A9c. 2026, K=C3=A9o Castel a =C3=A9crit :\r\n> Bonjour,'));
  assert.equal(qp.stop, true);
  assert.equal(qp.extrait, 'Bonjour, Merci de me désinscrire de votre liste.');
  // Base64.
  const b64 = mailer.lireReponse(mail(['Subject: =?UTF-8?B?UmU6IFByaXNlIGRlIHJlbmRlei12b3Vz?=', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'],
    Buffer.from('Nous ne sommes pas intéressés.', 'utf8').toString('base64')));
  assert.equal(b64.sujet, 'Re: Prise de rendez-vous');
  assert.equal(b64.stop, true);
  for (const texte of ['Désinscription svp', 'Merci de ne plus nous solliciter.', 'stop', 'Pas intéressée, merci.', 'Merci de ne plus m’écrire', 'Je ne souhaite plus recevoir vos messages',
    'Merci de me retirer de votre liste', 'Nous ne souhaitons plus être contactés', 'Ne me contactez plus', 'Nous ne sommes pas int&eacute;ress&eacute;s']) {
    assert.equal(mailer.lireReponse(mail(['Subject: Re: Vos devis', 'Content-Type: text/plain; charset=UTF-8'], texte)).stop, true, texte);
  }
});

test('réponse normale : pas prise pour un arrêt, accents lisibles, message en deux versions', () => {
  const corps = ['--b1', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Bonjour, =C3=A7a nous int=C3=A9resse, appelez-moi jeudi.', '--b1', 'Content-Type: text/html; charset=UTF-8', '', '<p>Bonjour</p>', '--b1--'].join('\r\n');
  const r = mailer.lireReponse(mail(['Subject: Re: Les arrêts de chantier non-stop', 'Content-Type: multipart/alternative; boundary="b1"'], corps));
  assert.equal(r.stop, false);
  assert.equal(r.auto, false);
  assert.equal(r.extrait, 'Bonjour, ça nous intéresse, appelez-moi jeudi.');
});

test("plusieurs messages du même prospect : la demande d'arrêt l'emporte, l'absence ne compte pas", () => {
  const arret = { stop: true, auto: false, extrait: 'stop' };
  const suite = { stop: false, auto: false, extrait: 'Merci.' };
  const absence = { stop: false, auto: true, extrait: 'Absent' };
  assert.equal(mailer.choisirReponse([suite, arret]), arret, 'un « stop » suivi d\'un autre message reste un « stop »');
  assert.equal(mailer.choisirReponse([absence, suite]), suite);
  assert.equal(mailer.choisirReponse([absence]), null, 'une absence seule : pas de réponse, les relances continuent');
  for (const texte of ['Nous travaillons non-stop cette semaine, rappelez lundi.', 'Voir www.stop-fuites-exemple.fr pour nos tarifs.', 'Pouvez-vous me contacter demain ?']) {
    assert.equal(mailer.lireReponse(mail(['Subject: Re: Vos devis', 'Content-Type: text/plain; charset=UTF-8'], texte)).stop, false, texte);
  }
});

test("réponse automatique d'absence : reconnue (ce n'est pas une réponse du prospect)", () => {
  const r = mailer.lireReponse(mail(['Subject: Absence du bureau', 'Auto-Submitted: auto-replied', 'Content-Type: text/plain; charset=UTF-8'], 'Je suis absent jusqu\'au 15.'));
  assert.equal(r.auto, true);
  assert.equal(r.stop, false);
});

// ---------- Chasse ----------
test("chasse : chaque chasse reprend l'annuaire là où la précédente s'était arrêtée", async () => {
  const chasse = async () => { pagesLues.length = 0; await pipeline.startHunt({ secteurs: ['electricite'], zones: ['76'], max: 4 }); return [...pagesLues]; };
  const vider = () => db.cancelJobs('enrich'); // la file d'analyse n'est pas le sujet de ce test
  assert.deepEqual(await chasse(), [1, 2], 'quatre entreprises : deux pages');
  assert.equal((await db.getState('hunt')).target, 4);
  // Les quatre premières sont maintenant connues.
  await vider();
  for (let n = 1; n <= 4; n++) await db.addProspect({ nom: `Elec Exemple ${n}`, siren: String(500000000 + n), statut: 'ecarte' });
  assert.deepEqual(await chasse(), [1, 2, 3, 4], 'les pages déjà vues sont relues (entreprises connues sautées), puis la suite');
  assert.equal((await db.getState('hunt')).target, 4);
  // Chasse arrêtée avant que les analyses soient faites : rien n'est en base, la suivante retrouve les mêmes entreprises.
  await vider();
  assert.deepEqual(await chasse(), [3, 4], 'les entreprises mises en file mais jamais enregistrées ne sont pas sautées');
  await vider();
});

// ---------- Devis ----------
test("devis signé : « refusé » sur un écran resté ouvert ne le défait pas", async () => {
  await gestion.updateGestion({ emetteur: { nom: 'SK Automation', adresse: '1 rue Exemple, 75000 Paris', siret: '12345678900011' } });
  const client = await gestion.saveClient({ nom: 'Atelier Exemple', email: 'contact@atelier-exemple.fr', adresse: '2 rue Exemple, 76000 Rouen' });
  const d = await gestion.saveDevis({ client_id: client.id, objet: 'Site vitrine', lignes: [{ designation: 'Site vitrine', quantite: 1, prix: 900 }] });
  const envoye = await gestion.sendDevis(d.id, { baseUrl: 'https://le-qg.test', email: false });
  const token = (await gestion.getDocument(d.id)).token;
  await gestion.signDevis(token, { nom: 'Paul Dupont', signature: `data:image/png;base64,${'iVBORw0KGgo'.repeat(30)}`, accepte: true });
  assert.ok(envoye);
  assert.equal((await gestion.getDocument(d.id)).statut, 'signe');
  await assert.rejects(call('POST', `/gestion/devis/${d.id}/refuse`, {}), (e) => e.status === 409 && /déjà signé/.test(e.message));
  assert.equal((await gestion.getDocument(d.id)).statut, 'signe');
  // Un devis encore en attente se classe toujours.
  const d2 = await gestion.saveDevis({ client_id: client.id, objet: 'Autre', lignes: [{ designation: 'Page', quantite: 1, prix: 100 }] });
  await call('POST', `/gestion/devis/${d2.id}/refuse`, {});
  assert.equal((await gestion.getDocument(d2.id)).statut, 'refuse');
});
