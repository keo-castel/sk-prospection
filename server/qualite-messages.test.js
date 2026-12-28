// Qualité des messages avant envoi : bon destinataire, contrôles justes, « approuver quand même » respecté.
// Sans réseau : boîte d'envoi factice, stockage en mémoire, pas d'IA.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-91ab';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];

let db; let api; let autopilot; let mailer; let rules; let sirene; let pipeline; let ines; let adresses;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status, data: r.json });
  return r.json;
};

const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', telephone: '06 00 00 00 00', site: 'Paris' };
const FIN = (nom = 'Kéo Castel') => `Bonne journée,\n${nom ? `${nom}\n` : ''}Co-Fondateur · SK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.`;
const corps = (salut, milieu, nom) => [
  salut,
  milieu,
  'SK Automation mettrait en place une prise de rendez-vous en ligne reliée à vos agendas, avec confirmation et rappel envoyés automatiquement au client, pour que vos collaborateurs gagnent du temps.',
  'Seriez-vous disponible pour un échange de 15 minutes cette semaine ou la suivante, sans engagement ?',
  FIN(nom),
].join('\n\n');
const MILIEU = "En parcourant votre site, j'ai noté que le cabinet accompagne de nombreux clients depuis longtemps. Je n'ai pas trouvé de moyen de réserver un créneau en ligne : il semble que tout passe par le téléphone ou par le formulaire.";

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  rules = await import('./rules.js');
  sirene = await import('./sirene.js');
  pipeline = await import('./pipeline.js');
  ines = await import('./ines.js');
  adresses = await import('./adresses.js');
  await db.updateSettings({ sender, autoRelance: false });
});

// Domaines inventés : on répond à la place du DNS (le résultat est gardé en mémoire par domaine).
const recoitDesMails = (domaine) => adresses.domaineRecoitMails(domaine, { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });

// ---------- Qui saluer ----------
test('dirigeant : jamais le commissaire aux comptes ni le liquidateur, nom sans la parenthèse de l\'annuaire', () => {
  const pp = (nom, prenoms, qualite) => ({ type_dirigeant: 'personne physique', nom, prenoms, qualite });
  assert.deepEqual(
    sirene.mainDirigeant([pp('LEGRAND', 'PAUL', 'Commissaire aux comptes suppléant'), pp('DUPONT (MARTIN)', 'JEAN-PIERRE, LOUIS', 'Directeur Général'), pp('DURAND', 'ANNE', 'Président de SAS')]),
    { prenom: 'Anne', nom: 'Durand', qualite: 'Président de SAS' },
    'le président passe avant le directeur général, le commissaire aux comptes est ignoré',
  );
  assert.equal(sirene.mainDirigeant([pp('MOREL', 'ALAIN', 'Commissaire aux comptes titulaire')]), null);
  assert.equal(sirene.mainDirigeant([pp('BERNARD (PETIT)', 'CLAIRE', 'Membre du conseil de surveillance')]), null);
  assert.equal(sirene.mainDirigeant([pp('ROBERT (GARCIA)', 'NINA', 'Administrateur')]), null);
  assert.deepEqual(sirene.mainDirigeant([pp('MARTIN (MARTIN)', 'LUC', 'Gérant')]), { prenom: 'Luc', nom: 'Martin', qualite: 'Gérant' });
  assert.equal(sirene.mainDirigeant([pp('LEROY (FABRE)', 'ELISE', 'Gérant')]).nom, 'Leroy');
  assert.equal(sirene.mainDirigeant([{ type_dirigeant: 'personne morale', nom: 'HOLDING X' }]), null);
  assert.equal(sirene.mainDirigeant([pp('ROUX', 'LEA', '')]).nom, 'Roux', 'qualité inconnue : acceptée faute de mieux');
});

test('fiche déjà en base : la formule d\'appel, le SMS et le script d\'appel remettent le nom au propre', () => {
  const p = { nom: 'Atelier Martin', ville: 'Rouen', secteur: 'electricite', besoins: [], dirigeant: { prenom: 'Luc', nom: 'Martin (martin)', qualite: 'Gérant' } };
  assert.equal(rules.salutation(p), 'Bonjour Luc Martin,');
  assert.match(rules.buildSms(p, sender), /^Bonjour Luc Martin, /);
  assert.match(rules.callScript(p, sender), /parler à Luc Martin,/);
  const cac = { ...p, dirigeant: { prenom: 'Paul', nom: 'Legrand', qualite: 'Commissaire aux comptes suppléant' } };
  assert.equal(rules.salutation(cac), 'Bonjour,');
  assert.match(rules.callScript(cac, sender), /parler à le ou la responsable/);
  assert.doesNotMatch(rules.buildLinkedInNote(cac, sender), /Paul/);
});

test('entreprise en liquidation : repérée dans l\'annuaire, écartée sans message à payer', async () => {
  const r = {
    siren: '555555555', nom_complet: 'PLOMBERIE EXEMPLE', nom_raison_sociale: 'PLOMBERIE EXEMPLE', tranche_effectif_salarie: '02',
    siege: { siret: '55555555500011', activite_principale: '43.22A', code_postal: '76000', libelle_commune: 'ROUEN' },
    dirigeants: [{ type_dirigeant: 'personne physique', nom: 'DUBOIS (DUBOIS)', prenoms: 'HENRI', qualite: 'Liquidateur' }],
  };
  const c = sirene.normalizeCompany(r);
  assert.equal(c.en_liquidation, true);
  assert.equal(c.dirigeant, null);
  assert.equal(sirene.normalizeCompany({ ...r, dirigeants: [{ type_dirigeant: 'personne physique', nom: 'DUBOIS', prenoms: 'HENRI', qualite: 'Gérant' }] }).en_liquidation, false);
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://plomberie-exemple.fr')) return new Response('<html><head><title>Plomberie Exemple</title></head><body><p>Plombier à Rouen. contact@plomberie-exemple.fr</p></body></html>', { headers: { 'content-type': 'text/html' } });
    throw new Error(`réseau coupé dans les tests : ${url}`);
  };
  try {
    const p = await pipeline.enrich({ ...c, secteur: 'plomberie' }, { siteUrl: 'https://plomberie-exemple.fr' });
    assert.equal(p.statut, 'ecarte');
    assert.match(p.raison_ecart, /liquidation/);
  } finally { globalThis.fetch = real; }
});

// ---------- Contrôles ----------
test('nom cité : dans l\'objet, sous la raison sociale ou sous la marque du site, pas seulement le premier mot dans le corps', () => {
  const v = (p, objet, milieu = MILIEU) => rules.validateMessage({ objet, corps: corps('Bonjour,', milieu) }, p, { sender });
  const nomOk = (r) => r.checks.find((c) => c.id === 'nom').ok;
  // Formes rencontrées en production : fiches restées bloquées alors que le message nommait bien l'entreprise.
  assert.ok(nomOk(v({ nom: 'Solario Ingenierie', email: 'a@solario-exemple.fr', site: 'https://solario-exemple.fr' }, 'Prise de rendez-vous chez Solario')), 'nom cité dans l\'objet');
  assert.ok(nomOk(v({ nom: "Societe De Conseil Et D'Expertise Comptables", email: 'a@sivrec-experts.example', site: 'https://www.sivrec-experts.example/' }, 'Les rendez-vous chez SIVREC')), 'marque = nom du site');
  assert.ok(nomOk(v({ nom: 'Ulvex', raison_sociale: 'LE CADRAN EXPERTS', email: 'a@le-cadran-experts.example', site: 'https://le-cadran-experts.example' }, 'Prise de rendez-vous au Cadran Experts')), 'raison sociale');
  assert.ok(nomOk(v({ nom: 'Immobilier Neuf-Valoris Investissement Immobilier', email: 'a@valoris-exemple.fr', site: 'https://valoris-exemple.fr' }, 'Estimation en ligne pour Valoris Patrimoine')), 'mot distinctif au milieu du nom');
  assert.ok(nomOk(v({ nom: 'Kinagest', email: 'a@kinagest-exemple.fr' }, 'Un sujet', `${MILIEU} Chez Kinagest, ce serait utile.`)), 'cité dans le corps');
  // Toujours refusé quand rien ne nomme l'entreprise : un mot courant (« cabinet ») ne suffit pas.
  const r = v({ nom: 'Cabinet Dupont Expertise', email: 'a@dupont-expertise.fr', site: 'https://dupont-expertise.fr' }, 'La prise de rendez-vous');
  assert.equal(nomOk(r), false);
  assert.deepEqual(r.derogeables, ['nom']);
  assert.deepEqual(r.fermes, []);
  assert.deepEqual(rules.motsDuNom({ nom: 'Q.z.i.', site: 'https://qzi.example' }), ['q.z.i.'], 'sigle : le nom tel quel');
});

test('vouvoiement : « vous êtes » ou « boîtes » ne sont pas du tutoiement', () => {
  const tutoie = (t) => !rules.validateMessage({ objet: 'x', corps: t }, { nom: 'X' }, { sender }).checks.find((c) => c.id === 'vouvoiement').ok;
  for (const t of ['vous êtes spécialistes', 'vos boîtes mail', 'les côtes normandes', 'le ton de votre site', 'un bâtiment']) assert.equal(tutoie(t), false, t);
  for (const t of ['tu as un site', 'peux-tu me dire', 'ton site est lent', 'T’es dispo ?', 'pour toi']) assert.equal(tutoie(t), true, t);
});

test('signature : remise à jour quand le nom manque, laissée quand elle a été écrite à la main', () => {
  const ancien = corps('Bonjour,', MILIEU, '');
  assert.doesNotMatch(ancien, /Kéo Castel/);
  const neuf = rules.resigner(ancien, sender);
  assert.match(neuf, /Bonne journée,\nKéo Castel\nCo-Fondateur · SK Automation\n06 00 00 00 00\nParis\n\nSi ce n'est pas un sujet/);
  assert.equal(rules.resigner(neuf, sender), neuf, 'déjà à jour : inchangé');
  const main = 'Bonjour,\n\nTexte.\n\nCordialement,\nL\'équipe';
  assert.equal(rules.resigner(main, sender), main, 'forme inconnue : on n\'y touche pas');
  assert.equal(rules.resigner(ancien, { ...sender, nom: '' }), ancien, 'pas de nom dans Réglages : rien à mettre');
  // Site ou téléphone changé dans Réglages après la rédaction : le bloc est remis à jour, le reste ne bouge pas.
  const change = rules.resigner(neuf, { ...sender, site: 'exemple-sk.fr' });
  assert.match(change, /06 00 00 00 00\nexemple-sk\.fr\n\nSi ce n'est pas un sujet/);
  assert.doesNotMatch(change, /\nParis\n/);
  assert.equal(change.split('Bonne journée,')[0], neuf.split('Bonne journée,')[0], 'le corps du message est intact');
});

// ---------- Envoi ----------
test('envoi : un message signé sans le nom part avec la signature à jour', async () => {
  const p = await db.addProspect({ nom: 'Solwatt', email: 'contact@solwatt-exemple.fr', canal: 'email', statut: 'approuve', score: 80, objet: 'Les demandes de devis chez Solwatt', message: corps('Bonjour,', MILIEU, ''), site: 'https://solwatt-exemple.fr' });
  await recoitDesMails('solwatt-exemple.fr');
  mailer.sentForTests.length = 0;
  await autopilot.sendFirst(await db.getProspect(p.id), { force: true });
  const fin = await db.getProspect(p.id);
  assert.equal(fin.statut, 'envoye');
  assert.match(mailer.sentForTests.at(-1).text, /Bonne journée,\nKéo Castel\n/);
  assert.match(fin.message, /Kéo Castel/);
});

test('« approuver quand même » (Inès) : le message part vraiment, au lieu de revenir en relecture', async () => {
  const p = await db.addProspect({ nom: 'Cabinet Dupont Expertise', email: 'contact@dupont-expertise.fr', canal: 'email', statut: 'a_valider', score: 75, objet: 'La prise de rendez-vous', message: corps('Bonjour,', MILIEU), site: 'https://dupont-expertise.fr' });
  await ines.revoirMessages();
  const q = (await ines.vue()).questions.find((x) => x.ref === p.id);
  assert.match(q.titre, /ne passe toujours pas/);
  assert.deepEqual(q.options.map((o) => o.id), ['approuver', 'ecarter']);
  await call('POST', `/ines/questions/${q.id}`, { choix: 'approuver' });
  let fin = await db.getProspect(p.id);
  assert.equal(fin.statut, 'approuve');
  assert.deepEqual(fin.derogations, ['nom']);
  assert.equal(fin.validation.ok, true);
  assert.equal(fin.validation.leves.length, 1);
  await recoitDesMails('dupont-expertise.fr');
  mailer.sentForTests.length = 0;
  await autopilot.sendFirst(fin, { force: true });
  fin = await db.getProspect(p.id);
  assert.equal(fin.statut, 'envoye', 'envoyé, pas renvoyé en relecture');
  assert.equal(mailer.sentForTests.length, 1);
});

test('un point qui protège l\'envoi (adresse d\'un prestataire) ne se lève pas : ni par Inès, ni par le bouton', async () => {
  // Par défaut, Inès tranche seule : sans téléphone, la fiche est écartée, sans question.
  const seule = await db.addProspect({ nom: 'Groupe Batimo', email: 'contact@linkeo.com', email_source: 'site', canal: 'email', statut: 'a_valider', score: 75, objet: 'Les demandes de devis de Batimo', message: corps('Bonjour,', MILIEU), site: 'https://groupe-batimo-exemple.fr' });
  await ines.revoirMessages();
  assert.ok(!(await ines.vue()).questions.some((x) => x.ref === seule.id), 'pas de question');
  const ecartee = await db.getProspect(seule.id);
  assert.equal(ecartee.statut, 'ecarte');
  assert.match(ecartee.raison_ecart, /Inès.*linkeo\.com/);
  await db.deleteProspect(seule.id);

  // Case « Trancher seule » décochée : elle te pose la question, sans bouton « approuver ».
  await ines.setReglages({ deciderMessages: false });
  const p = await db.addProspect({ nom: 'Groupe Renovim', email: 'contact@linkeo.com', email_source: 'site', canal: 'email', statut: 'a_valider', score: 74, objet: 'Les demandes de devis de Renovim', message: corps('Bonjour,', MILIEU), site: 'https://groupe-renovim-exemple.fr' });
  await ines.revoirMessages();
  await ines.setReglages({ deciderMessages: true });
  const q = (await ines.vue()).questions.find((x) => x.ref === p.id);
  assert.match(q.titre, /ne peut pas partir tel quel/);
  assert.ok(!q.options.some((o) => o.id === 'approuver'), 'pas de bouton « approuver quand même »');
  await assert.rejects(call('POST', `/ines/questions/${q.id}`, { choix: 'approuver' }), /Choix inconnu/);
  const e = await call('POST', `/prospects/${p.id}/approve`, { forcer: true }).catch((err) => err);
  assert.equal(e.status, 422);
  assert.equal(e.data.forcable, false);
  assert.equal((await db.getProspect(p.id)).statut, 'a_valider');
});

test('bouton « Approuver quand même » de l\'écran « À valider » : proposé après un refus de style, puis respecté', async () => {
  const p = await db.addProspect({ nom: 'Cabinet Martin Audit', email: 'contact@martin-audit.fr', canal: 'email', statut: 'a_valider', score: 73, objet: 'La prise de rendez-vous', message: corps('Bonjour,', MILIEU), site: 'https://martin-audit.fr' });
  const e = await call('POST', `/prospects/${p.id}/approve`, {}).catch((err) => err);
  assert.equal(e.status, 422);
  assert.equal(e.data.forcable, true);
  const fin = await call('POST', `/prospects/${p.id}/approve`, { forcer: true });
  assert.equal(fin.statut, 'approuve');
  assert.deepEqual(fin.derogations, ['nom']);
  assert.match(fin.historique.at(-1).action, /Approuvé quand même/);
  // Réécriture : nouveau texte, les points levés sur l'ancien ne valent plus.
  assert.deepEqual((await pipeline.refresh(p.id, { rewrite: true })).derogations, []);
});

test('question restée ouverte sur une fiche déjà envoyée : y répondre ne renvoie pas le message une seconde fois', async () => {
  const p = await db.addProspect({ nom: 'Synexa', email: 'contact@synexa-exemple.fr', canal: 'email', statut: 'a_valider', score: 72, objet: 'Un sujet', message: corps('Bonjour,', MILIEU), site: 'https://synexa-exemple.fr' });
  await ines.revoirMessages();
  const q = (await ines.vue()).questions.find((x) => x.ref === p.id);
  assert.ok(q);
  // Entre-temps, la fiche est approuvée dans « À valider » puis envoyée.
  await db.updateProspect(p.id, { statut: 'envoye', date_envoi: new Date().toISOString() });
  const r = await call('POST', `/ines/questions/${q.id}`, { choix: 'approuver' });
  assert.match(r.resultat, /déjà été traité/);
  assert.equal((await db.getProspect(p.id)).statut, 'envoye');
});

test('ronde : questions périmées refermées, fiche débloquée relue, pas de relecture répétée pour rien', async () => {
  const st0 = await db.getState('ines');
  await db.setState('ines', { ...st0, questions: [], dejaPose: {} });
  for (const x of await db.listProspects({ statut: 'a_valider' })) await db.updateProspect(x.id, { statut: 'ecarte' });
  // 1. Fiche bloquée à tort (nom cité dans l'objet seulement), question ouverte avec l'ancien contrôle.
  const a = await db.addProspect({ nom: 'Solario Ingenierie', email: 'contact@solario-exemple.fr', canal: 'email', statut: 'a_valider', score: 90, objet: 'Prise de rendez-vous chez Solario', message: corps('Bonjour,', MILIEU), site: 'https://solario-exemple.fr' });
  // 2. Fiche dont la question est ouverte mais qui a été écartée ailleurs.
  const b = await db.addProspect({ nom: 'Ancienne Fiche', email: 'contact@ancienne.fr', canal: 'email', statut: 'ecarte', score: 60, objet: 'Un sujet', message: corps('Bonjour,', MILIEU) });
  const q = (id, titre) => ({ id: `q-${id}`, key: `message:${id}`, type: 'message', ref: id, statut: 'ouverte', urgence: 'normale', created_at: new Date().toISOString(), titre, detail: 'x', objet: null, texte: null, options: [{ id: 'approuver', label: 'Approuver quand même' }, { id: 'ecarter', label: 'Écarter' }] });
  await db.setState('ines', { questions: [q(a.id, 'Le message pour Solario Ingenierie ne passe toujours pas'), q(b.id, "J'hésite pour Ancienne Fiche")], dejaPose: { [`message:${a.id}`]: Date.now(), [`message:${b.id}`]: Date.now() } });
  const n = await ines.revoirMessages();
  const v = await ines.vue();
  assert.equal(v.traitees.find((x) => x.id === `q-${b.id}`).reponse.resultat, 'Déjà réglé ailleurs');
  assert.match(v.traitees.find((x) => x.id === `q-${a.id}`).reponse.resultat, /accepte maintenant/);
  assert.equal(n, 1, 'la fiche débloquée est relue dans la même ronde');
  const nouvelle = v.questions.find((x) => x.ref === a.id);
  assert.match(nouvelle.titre, /Valider le message pour Solario/, 'le contrôle passe : simple demande de validation');
  // 3. Tu réponds « je m'en occupe » : la fiche n'est pas relue à chaque ronde (un appel à l'IA par ronde pour rien).
  await call('POST', `/ines/questions/${nouvelle.id}`, { choix: 'moi' });
  assert.equal(await ines.revoirMessages(), 0);
  assert.equal((await ines.vue()).questions.filter((x) => x.ref === a.id).length, 0);
});

test('ronde : les fiches qui attendent déjà ta réponse n\'empêchent pas de relire les suivantes', async () => {
  const st0 = await db.getState('ines');
  await db.setState('ines', { ...st0, questions: [], dejaPose: {} });
  for (const x of await db.listProspects({ statut: 'a_valider' })) await db.updateProspect(x.id, { statut: 'ecarte' });
  const fiches = [];
  for (let i = 0; i < 5; i++) fiches.push(await db.addProspect({ nom: `Entreprise${i} Rouen`, email: `contact@entreprise${i}.fr`, canal: 'email', statut: 'a_valider', score: 90 - i, objet: `Le site de Entreprise${i}`, message: corps('Bonjour,', MILIEU) }));
  assert.equal(await ines.revoirMessages(2), 2);
  assert.equal(await ines.revoirMessages(2), 2, 'les deux suivantes, pas rien du tout');
  assert.equal(await ines.revoirMessages(2), 1);
  assert.equal((await ines.vue()).questions.length, 5);
});

test("script d'appel : trois cas, jamais de prix, réponse à la méfiance", () => {
  const snd = { ...sender, appelant: 'Samba', base: 'Vernon et Elbeuf', site: 'exemple-agence.fr' };
  const base = { nom: 'Plomberie Dupont', ville: 'Évreux', secteur: 'plomberie', besoins: ['pas_de_site'], dirigeant: { prenom: 'Marc', nom: 'Dupont', qualite: 'Gérant' } };
  const froid = rules.callScript(base, snd);
  assert.match(froid, /Bonjour, Samba, de SK Automation, on est basés à Vernon et Elbeuf\. Je souhaiterais parler à Marc Dupont,/);
  assert.match(froid, /pas pour vous vendre quelque chose au téléphone/);
  assert.match(froid, /exemple-agence\.fr/);
  assert.match(froid, /noter l'adresse e-mail/);
  const revenu = rules.callScript({ ...base, date_envoi: '2026-12-01', bounce: true }, snd);
  assert.match(revenu, /mon e-mail m'est revenu/);
  const suivi = rules.callScript({ ...base, date_envoi: '2026-11-01', fin_sequence: true, objet: 'Votre site' }, snd);
  assert.match(suivi, /Je vous ai écrit il y a quelques semaines \(« Votre site »\)/);
  assert.match(suivi, /je ne vous relancerai pas/);
  for (const t of [froid, revenu, suivi]) assert.doesNotMatch(t, /\d+\s?€|euros/);
  // Sans site web renseigné (ou une ville à la place), on ne cite pas d'adresse bidon.
  assert.match(rules.callScript(base, { ...snd, site: 'Paris' }), /On est une vraie entreprise, immatriculée/);
});
