import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBesoins, besoinPrincipal, scoreProspect, buildMessage, validateMessage, relanceDue, doitStopper, chooseCanal, buildSms, validateSms, groundedIn, buildLinkedInNote, LINKEDIN_NOTE_MAX, OPT_OUT } from './rules.js';
import { analyzeHtml, extractContacts, rankEmails, matchScore, normalizePhone } from './site.js';
import { preparerLecture } from './html.js';
import { normalizeCompany } from './sirene.js';
import { isOfficialCandidate } from './websearch.js';

const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Fondateur', telephone: '06 00 00 00 00', site: '' };
const base = { nom: 'Dupont Bâtiment', ville: 'Rouen', secteur: 'maconnerie', effectif: '02', dirigeant: { prenom: 'Jean', nom: 'Dupont' } };

await preparerLecture();

test('sans site : besoin « aucun site » en premier, message prudent', () => {
  const p = { ...base, site: null, email: 'contact@dupont-batiment.fr', email_source: 'site' };
  p.besoins = detectBesoins(p);
  assert.equal(besoinPrincipal(p.besoins), 'pas_de_site');
  const m = buildMessage(p, sender);
  assert.match(m.corps, /je n'ai pas trouvé de site/);
  assert.match(m.corps, /^Bonjour Jean Dupont,/);
  const v = validateMessage({ objet: m.objet, corps: m.corps }, p, { sender });
  assert.ok(v.ok, v.errors.join(' ; '));
});

test('site daté non mobile, sans devis en ligne', () => {
  const now = new Date('2026-12-02');
  const p = { ...base, site: 'https://dupont.fr', audit: { mobile: false, https: true, copyrightYear: 2019, contactForm: true, devisCta: false, realisations: true, reviews: true, crm: [] } };
  const b = detectBesoins(p, now);
  assert.deepEqual(b.slice(0, 2), ['site_non_mobile', 'site_ancien']);
  assert.ok(b.includes('pas_devis_en_ligne'));
  assert.ok(b.includes('pas_crm'), 'équipe de 3 à 5 salariés sans outil visible');
});

test('agence immobilière : estimation en ligne et prise de rendez-vous', () => {
  const p = { ...base, secteur: 'agence_immo', effectif: '01', site: 'https://immo.fr', audit: { mobile: true, https: true, copyrightYear: 2026, contactForm: true, estimation: false, booking: false, reviews: true, crm: ['Hektor'] } };
  const b = detectBesoins(p, new Date('2026-12-02'));
  assert.equal(besoinPrincipal(b), 'pas_estimation');
  assert.ok(b.includes('pas_rdv_en_ligne'));
  assert.ok(!b.includes('pas_crm'), 'un logiciel immo détecté = pas de besoin CRM');
});

test('score : un prospect sans aucun contact est pénalisé', () => {
  const p = { ...base, besoins: ['pas_de_site'] };
  assert.ok(scoreProspect({ ...p, email: 'a@b.fr', email_source: 'site' }) > scoreProspect(p) + 30);
});

test('validateur : bloque tutoiement, champ oublié, affirmation, absence de désinscription', () => {
  const p = { ...base, email: 'contact@dupont.fr' };
  const corps = `Bonjour [Prénom],\n\nVous n'avez pas de site, tu devrais en avoir un pour Dupont Bâtiment. ${'mot '.repeat(60)}\n\nKéo Castel`;
  const v = validateMessage({ objet: 'Votre site', corps }, p, { sender });
  const ids = v.checks.filter((c) => !c.ok).map((c) => c.id);
  for (const id of ['vouvoiement', 'placeholder', 'prudence', 'optout']) assert.ok(ids.includes(id), id);
  assert.equal(v.ok, false);
});

test("validateur : liste d'opposition (adresse ou domaine)", () => {
  const p = { ...base, site: null, email: 'contact@dupont.fr', besoins: ['pas_de_site'] };
  const m = buildMessage(p, sender);
  assert.equal(validateMessage(m, p, { sender, opposition: ['dupont.fr'] }).ok, false);
  assert.equal(validateMessage({ objet: m.objet, corps: m.corps }, p, { sender, opposition: [] }).ok, true);
});

test('validateur : signature obligatoire tant que le nom n\'est pas réglé', () => {
  const p = { ...base, site: null, email: 'contact@dupont.fr', besoins: ['pas_de_site'] };
  const m = buildMessage(p, { ...sender, nom: '' });
  const v = validateMessage(m, p, { sender: { ...sender, nom: '' } });
  assert.ok(v.checks.find((c) => c.id === 'signature' && !c.ok));
});

test('relances : J+4 puis J+10, stop à J+17 sans réponse', () => {
  const d0 = new Date('2026-12-01T10:00:00Z');
  const at = (days) => new Date(d0.getTime() + days * 86400000);
  const p = { statut: 'envoye', date_envoi: d0.toISOString(), relances: [] };
  assert.equal(relanceDue(p, at(3)), 0);
  assert.equal(relanceDue(p, at(4)), 1);
  assert.equal(relanceDue({ ...p, relances: [{}] }, at(9)), 0);
  assert.equal(relanceDue({ ...p, relances: [{}] }, at(10)), 2);
  assert.equal(relanceDue({ ...p, relances: [{}, {}] }, at(30)), 0);
  assert.equal(relanceDue({ ...p, a_repondu: true }, at(5)), 0);
  assert.ok(doitStopper({ ...p, statut: 'relance', relances: [{}, {}] }, at(17)));
});

test('canal : e-mail, sinon SMS sur portable si activé, sinon appel', () => {
  assert.equal(chooseCanal({ email: 'a@b.fr', phones: ['06 11 22 33 44'] }, { smsEnabled: true }), 'email');
  assert.equal(chooseCanal({ phones: ['02 35 00 00 00', '06 11 22 33 44'] }, { smsEnabled: true }), 'sms');
  assert.equal(chooseCanal({ phones: ['06 11 22 33 44'] }, { smsEnabled: false }), 'appel');
  assert.equal(chooseCanal({ phones: ['02 35 00 00 00'] }, { smsEnabled: true }), 'appel');
});

test('SMS : court, STOP, expéditeur identifié', () => {
  const p = { ...base, phones: ['06 11 22 33 44'], besoins: ['site_non_mobile'] };
  const sms = buildSms(p, sender);
  const v = validateSms(sms, p);
  assert.ok(v.ok, v.errors.join(' ; '));
  assert.ok(sms.length <= 300);
});

test('LinkedIn : note sous 200 caractères, sans lien, phrase entière', () => {
  const note = buildLinkedInNote({ ...base, nom: 'Une entreprise au nom vraiment très très long pour tester la coupe à trois cents caractères'.repeat(2) }, sender);
  assert.ok(note.length <= LINKEDIN_NOTE_MAX);
  assert.doesNotMatch(note, /https?:/);
  assert.match(note, /Kéo$/, 'signée du prénom');
  assert.match(note, /^Bonjour [^,]*, .*[.!] Kéo$|^Bonjour, ravi de me connecter avec vous ! Kéo$/);
  // Entreprise proche : on parle d'être voisins ; ville en majuscules remise au propre, élision faite.
  const proche = buildLinkedInNote({ ...base, nom: 'ATELIER EXEMPLE', ville: 'ACQUIGNY', departement: '27', siren: '100000000' }, { ...sender, base: 'Vernon et Elbeuf' });
  assert.ok(proche.length <= LINKEDIN_NOTE_MAX);
  assert.match(proche, /Vernon/);
  assert.doesNotMatch(proche, /de Acquigny|ACQUIGNY|ATELIER/);
  // Deux fiches différentes n'ont pas forcément la même phrase.
  const tournures = new Set(['1', '2', '3', '4'].map((siren) => buildLinkedInNote({ ...base, siren }, sender).replace(/^Bonjour [^,]*, /, '').slice(0, 30)));
  assert.ok(tournures.size >= 2);
  assert.doesNotMatch(note, /j'accompagne|j'aide/);
});

test('ancrage : le détail cité doit venir du site', () => {
  assert.ok(groundedIn('spécialistes de la rénovation de longères normandes', 'Nous sommes spécialistes de la rénovation des longères normandes depuis 1998.'));
  assert.ok(!groundedIn('piscines et spas haut de gamme', 'Maçonnerie générale et ravalement de façades.'));
});

test('message type : contient la phrase de désinscription exacte', () => {
  const m = buildMessage({ ...base, site: null, besoins: ['pas_de_site'] }, sender);
  assert.ok(m.corps.endsWith(OPT_OUT));
});

// ---------- Lecture de site ----------

const HTML_ANCIEN = `<html><head><title>Dupont Bâtiment - Maçonnerie Rouen</title>
<meta name="generator" content="WordPress 4.9.8"><script src="/js/jquery-1.8.3.min.js"></script></head>
<body><h1>Dupont Bâtiment</h1><p>Spécialistes de la rénovation de longères normandes depuis 1998 à Rouen 76000.</p>
<a href="/contact">Contact</a><a href="/mentions-legales">Mentions légales</a>
<p>Écrivez-nous : contact [at] dupont-batiment.fr ou dupont.jean@orange.fr — Tél. 02 35 12 34 56 / 06.12.34.56.78</p>
<a href="mailto:noreply@dupont-batiment.fr">x</a><img src="logo@2x.png">
<a href="https://www.linkedin.com/in/jean-dupont-123">LinkedIn</a>
<footer>© 2018 Dupont Bâtiment — SIRET 123 456 789 00012</footer></body></html>`;

const HTML_MODERNE = `<html><head><title>Agence Seine Immo</title><meta name="viewport" content="width=device-width, initial-scale=1">
<script src="https://js.hs-scripts.com/123.js"></script><script src="https://www.googletagmanager.com/gtag/js"></script></head>
<body><a href="/estimation">Estimer mon bien</a><a href="https://calendly.com/seine">Prendre rendez-vous</a>
<form><input type="email"><textarea></textarea></form><footer>© 2025</footer></body></html>`;

test('audit : site ancien (pas mobile, WordPress daté, copyright 2018)', () => {
  const a = analyzeHtml(HTML_ANCIEN, { url: 'http://dupont-batiment.fr/', finalUrl: 'http://dupont-batiment.fr/' });
  assert.equal(a.mobile, false);
  assert.equal(a.https, false);
  assert.equal(a.cms, 'WordPress');
  assert.equal(a.copyrightYear, 2018);
  assert.equal(a.oldTech, true);
  assert.equal(a.contactForm, false);
  assert.equal(a.links.contact, 'http://dupont-batiment.fr/contact');
  assert.equal(a.linkedinUrl, 'https://www.linkedin.com/in/jean-dupont-123');
});

test('audit : site moderne (mobile, CRM, estimation, prise de RDV)', () => {
  const a = analyzeHtml(HTML_MODERNE, { url: 'https://seine-immo.fr/', finalUrl: 'https://seine-immo.fr/' });
  assert.equal(a.mobile, true);
  assert.equal(a.https, true);
  assert.deepEqual(a.crm, ['HubSpot']);
  assert.ok(a.estimation && a.booking && a.contactForm && a.analytics);
});

test('coordonnées : e-mails désobfusqués, téléphones normalisés, SIREN', () => {
  const a = analyzeHtml(HTML_ANCIEN, { url: 'http://dupont-batiment.fr/' });
  const c = extractContacts(HTML_ANCIEN, a.text);
  assert.ok(c.emails.includes('contact@dupont-batiment.fr'));
  assert.ok(!c.emails.some((e) => e.includes('logo')));
  assert.deepEqual(c.phones.sort(), ['02 35 12 34 56', '06 12 34 56 78']);
  assert.deepEqual(c.sirens, ['123456789']);
  const ranked = rankEmails(c.emails, 'dupont-batiment.fr', { nom: 'Dupont' });
  assert.equal(ranked[0], 'contact@dupont-batiment.fr');
  assert.ok(!ranked.includes('noreply@dupont-batiment.fr'));
  assert.equal(normalizePhone('+33 (0)6 12 34 56 78'), '06 12 34 56 78');
});

test('correspondance site ↔ entreprise : le SIREN fait foi', () => {
  const company = { nom: 'Dupont Bâtiment', ville: 'Rouen', code_postal: '76000', siren: '123456789' };
  assert.ok(matchScore(company, { title: 'Accueil', excerpt: 'rien', sirens: ['123456789'] }) >= 100);
  assert.ok(matchScore(company, { title: 'Dupont Bâtiment Rouen', excerpt: '' }) >= 45);
  assert.ok(matchScore(company, { title: 'Martin Plomberie Lyon', excerpt: '' }) < 45);
});

test('annuaire : fiche normalisée', () => {
  const c = normalizeCompany({
    siren: '123456789', nom_complet: 'DUPONT BATIMENT (DUPONT BATIMENT)', nom_raison_sociale: 'DUPONT BATIMENT', tranche_effectif_salarie: '02',
    siege: { siret: '12345678900012', activite_principale: '43.99C', code_postal: '76000', libelle_commune: 'ROUEN', adresse: '1 RUE X 76000 ROUEN', liste_enseignes: null },
    dirigeants: [{ type_dirigeant: 'personne morale', denomination: 'HOLDING' }, { type_dirigeant: 'personne physique', nom: 'DUPONT', prenoms: 'JEAN PIERRE', qualite: 'Gérant' }],
  });
  assert.equal(c.nom, 'Dupont Batiment');
  assert.equal(c.ville, 'Rouen');
  assert.deepEqual(c.dirigeant, { prenom: 'Jean', nom: 'Dupont', qualite: 'Gérant' });
  assert.equal(c.effectif_label, '3 à 5 salariés');
});

test('recherche : les annuaires ne sont jamais pris pour le site officiel', () => {
  assert.equal(isOfficialCandidate('https://www.pagesjaunes.fr/pros/123'), false);
  assert.equal(isOfficialCandidate('https://fr.linkedin.com/company/x'), false);
  assert.equal(isOfficialCandidate('https://www.dupont-batiment.fr/'), true);
});

test('coordonnées : deux paragraphes collés ne fabriquent pas une fausse adresse', () => {
  const html = '<html><body><p>Bornes pour véhicules électriques.</p><p>contact@martin-elec.fr</p></body></html>';
  const c = extractContacts(html, analyzeHtml(html, { url: 'https://martin-elec.fr/' }).text);
  assert.deepEqual(c.emails, ['contact@martin-elec.fr']);
});

test('schéma strict pour Claude : additionalProperties ajouté à chaque objet', async () => {
  const { strictSchema } = await import('./ai/providers.js');
  const s = strictSchema({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'string', enum: ['x'] } } }, l: { type: 'array', items: { type: 'object', properties: {} } } } });
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.a.additionalProperties, false);
  assert.equal(s.properties.l.items.additionalProperties, false);
  assert.deepEqual(s.properties.a.properties.b.enum, ['x']);
});

test('variables laissées à « … » comptent comme vides', async () => {
  const { env } = await import('./env.js');
  process.env.SKP_T1 = '…'; process.env.SKP_T2 = 'vraie-valeur';
  assert.equal(env('SKP_T1'), '');
  assert.equal(env('SKP_T2'), 'vraie-valeur');
});
