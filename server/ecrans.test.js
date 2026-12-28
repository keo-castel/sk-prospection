// Ce que les écrans attendent du serveur : adresse e-mail complète, accueil dans l'ordre, tri de Suivi, réponse envoyée
// depuis la fiche, compte rendu d'appel renvoyé après une coupure, annulation complète. Sans réseau ; noms inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@exemple-sk.fr';
process.env.SMTP_PASS = 'mdp-de-test-7f1a';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY', 'SK_SMTP_USER', 'SK_SMTP_PASS']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let tel; let ines; let mailer; let rules; let gestion;
const call = async (method, path, body = {}, query = {}) => {
  const r = await api.handle({ method, path, body, query });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const ilya = (h) => new Date(Date.now() - h * 3600_000).toISOString();
before(async () => {
  db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  db.useStore(createMemoryStore(null));
  api = await import('./api.js');
  tel = await import('./telephone.js');
  ines = await import('./ines.js');
  mailer = await import('./mailer.js');
  rules = await import('./rules.js');
  gestion = await import('./gestion.js');
  await db.updateSettings({ sender: { nom: 'Alix Morel', appelant: 'Noé Garnier', telephone: '0600000001', site: 'exemple-sk.fr' } });
});
let n = 0;
const fiche = (x) => db.addProspect({ nom: `Maison ${++n}`, siren: String(300000000 + n), secteur: 'plomberie', ville: 'Rouen', telephone: `02 00 00 00 ${String(10 + n)}`, canal: 'email', statut: 'repondu', a_repondu: true, score: 50, ...x });
const vider = async () => { for (const p of await db.listProspects({ limit: 1000 })) await db.deleteProspect(p.id); };

test('adresse e-mail : la forme est vérifiée à la saisie et bloque l\'envoi, sans dérogation possible', async () => {
  for (const ok of ['contact@velmar-exemple.fr', 'm.le-bris+devis@sous.velmar.exemple', "service@bâtiment-exemple.fr"]) assert.equal(rules.adresseValide(ok), true, ok);
  for (const ko of ['', null, 'contact', 'contact@velmar', 'contact velmar.fr', 'contact@velmar .fr', '@velmar.fr', 'a@b@velmar.fr', 'contact@.fr', 'contact..x@velmar.fr', 'contact@velmar.fr;autre@velmar.fr', 'contact.@velmar.fr']) assert.equal(rules.adresseValide(ko), false, String(ko));
  const v = rules.validateMessage({ objet: 'Votre site', corps: 'x' }, { nom: 'Velmar', email: 'contact@velmar' }, {});
  assert.match(v.fermes.join(' '), /adresse e-mail complète/);
  assert.ok(!rules.DEROGEABLES.has('adresse_forme'));
  assert.ok(!rules.validateMessage({ objet: 'x', corps: 'x' }, { nom: 'Velmar', email: 'contact@velmar.fr' }, {}).checks.some((c) => c.id === 'adresse_forme'), 'rien à dire quand elle est bonne');
  const p = await fiche({ statut: 'a_valider', email: null });
  await assert.rejects(call('PATCH', `/prospects/${p.id}`, { email: 'contact@velmar' }), (e) => e.status === 400 && /complète/.test(e.message));
  assert.equal((await db.getProspect(p.id)).email, null);
  await vider();
});

test('à traiter : une réponse sort de la liste dès qu\'on y donne suite (e-mail, « je m\'en occupe » ou appel)', async () => {
  const { aTraiter } = await import('./accueil.js');
  const r = { statut: 'repondu', date_reponse: ilya(5) };
  assert.equal(aTraiter(r), true);
  assert.equal(aTraiter({ ...r, suite_le: ilya(6) }), true, 'suite donnée avant sa nouvelle réponse');
  assert.equal(aTraiter({ ...r, suite_le: ilya(1) }), false);
  assert.equal(aTraiter({ ...r, appels: [{ date: ilya(1), resultat: 'rappeler' }] }), false);
  assert.equal(aTraiter({ ...r, appels: [{ date: ilya(1), resultat: 'mauvais_numero' }] }), true);
  assert.equal(aTraiter({ ...r, statut: 'rdv' }), false);
});

test('Suivi et pastille : ce qui attend une réponse en premier, puis la dernière nouvelle ; la pastille ne compte que ça', async () => {
  const vieux = await fiche({ nom: 'Vieux rdv', statut: 'rdv', date_reponse: ilya(300), date_envoi: ilya(400) });
  const suivi = await fiche({ nom: 'Déjà suivi', date_reponse: ilya(3), suite_le: ilya(1) });
  const ancien = await fiche({ nom: 'Attend depuis hier', date_reponse: ilya(30), date_envoi: ilya(1) });
  const recent = await fiche({ nom: 'Vient de répondre', date_reponse: ilya(1), date_envoi: ilya(90) });
  const l = await call('GET', '/prospects', {}, { statut: 'chauds' });
  assert.deepEqual(l.map((p) => p.nom), ['Vient de répondre', 'Attend depuis hier', 'Déjà suivi', 'Vieux rdv']);
  assert.deepEqual(l.map((p) => p.a_traiter), [true, true, false, false]);
  assert.deepEqual((await call('GET', '/prospects', {}, { statut: 'chauds', limit: 2, offset: 1 })).map((p) => p.nom), ['Attend depuis hier', 'Déjà suivi'], 'pages suivantes dans le même ordre');
  const s = await call('GET', '/status');
  assert.equal(s.stats.aTraiter, 2);
  assert.equal(s.stats.repondus, 4);
  for (const p of [vieux, suivi, ancien, recent]) await db.deleteProspect(p.id);
});

test('accueil : réponses, RDV et rappels du jour, appels, devis et factures, sans détail inutile', async () => {
  const bientot = new Date().toISOString();
  await fiche({ nom: 'Répond', date_reponse: ilya(1), reponse_extrait: 'Oui,\n\nrappelez-moi', audit: { excerpt: 'long' } });
  await fiche({ nom: 'RDV du jour', statut: 'rdv', rdv_le: bientot });
  await fiche({ nom: 'RDV plus tard', statut: 'rdv', rdv_le: new Date(Date.now() + 5 * 86400_000).toISOString() });
  await fiche({ nom: 'Rappel dû', statut: 'a_appeler', a_repondu: false, rappel_le: ilya(1), appels: [{ date: ilya(50), resultat: 'rappeler' }] });
  await fiche({ nom: 'À froid', statut: 'a_appeler', a_repondu: false, score: 80 });
  const c = await gestion.saveClient({ nom: 'Client Exemple' });
  await gestion.saveDevis({ client_id: c.id, lignes: [{ libelle: 'Site', quantite: 1, prix: 900, mode: 'unique' }] });
  const v = await call('GET', '/accueil');
  assert.deepEqual(v.reponses.map((x) => x.nom), ['Répond']);
  assert.equal(v.reponses[0].extrait, 'Oui, rappelez-moi');
  assert.equal(v.nbReponses, 1);
  assert.deepEqual(v.rdv.map((x) => x.nom), ['RDV du jour']);
  assert.deepEqual(v.rdvAVenir.map((x) => x.nom), ['RDV plus tard']);
  assert.deepEqual(v.rappels.map((x) => [x.nom, x.du]), [['Rappel dû', true]]);
  assert.equal(v.appels.total, 3, 'la réponse, le rappel et la fiche à froid');
  assert.equal(v.appels.premier.nom, 'Répond');
  assert.deepEqual(v.devis.aEnvoyer.map((x) => [x.client, x.montant]), [['Client Exemple', 900]]);
  assert.deepEqual(v.factures, { aEmettre: [], enRetard: [] });
  assert.ok(!JSON.stringify(v).includes('audit') && !JSON.stringify(v).includes('historique'));
  await vider();
});

test('répondre depuis Suivi : par la question d\'Inès si elle est ouverte (elle se referme), sinon dans le même fil', async () => {
  const p = await fiche({ nom: 'Velmar', email: 'contact@velmar-exemple.fr', objet: 'Votre site', message_id: '<m1@exemple>', date_envoi: ilya(50), date_reponse: ilya(1), reponse_extrait: 'Combien ça coûte ?' });
  await ines.traiterReponses();
  const lue = await call('GET', `/prospects/${p.id}`);
  assert.ok(lue.question?.id, 'la question ouverte accompagne la fiche');
  mailer.sentForTests.length = 0;
  await assert.rejects(call('POST', `/prospects/${p.id}/repondre`, { texte: ' ' }), /vide/);
  await assert.rejects(call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour [Prénom], voici ma réponse.' }), /compléter/);
  const r = await call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour, je vous prépare un devis écrit.', objet: '' });
  assert.equal(mailer.sentForTests.length, 1);
  assert.equal(mailer.sentForTests[0].inReplyTo, '<m1@exemple>');
  assert.equal(mailer.sentForTests[0].subject, 'Re: Votre site');
  assert.equal(r.derniere_reponse.texte, 'Bonjour, je vous prépare un devis écrit.');
  assert.equal(r.a_traiter, false);
  assert.equal((await ines.questionsOuvertes()).length, 0, "Inès n'enverra pas la sienne en plus");
  await assert.rejects(call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour, je vous prépare un devis écrit.' }), /vient déjà/, 'double appui');
  await db.unlock(`reponse:${p.id}`);
  await call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour, voici le devis promis hier.', objet: 'Re: Votre site' });
  assert.equal(mailer.sentForTests.length, 2, 'sans question ouverte aussi');
  await db.unlock(`reponse:${p.id}`);
  await db.updateSettings({ dryRun: true });
  await assert.rejects(call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour, voici le devis promis.' }), /Mode test/);
  await db.updateSettings({ dryRun: false });
  await db.addOpposition('contact@velmar-exemple.fr');
  await assert.rejects(call('POST', `/prospects/${p.id}/repondre`, { texte: 'Bonjour, voici le devis promis.' }), /ne veut plus/);
  assert.equal(mailer.sentForTests.length, 2);
  await vider();
});

test("compte rendu d'appel renvoyé après une coupure : compté une fois, à l'heure du vrai appel", async () => {
  const p = await fiche({ statut: 'a_appeler', a_repondu: false });
  const avant = (await tel.compteurs()).jour.appels;
  const envoi = { resultat: 'injoignable', cle: 'tel-1', fait_le: ilya(0.5) };
  const r = await call('POST', `/prospects/${p.id}/appel`, envoi);
  assert.equal(r.appels[0].date, envoi.fait_le);
  await db.updateProspect(p.id, { appels: [{ ...r.appels[0], date: ilya(1) }] });
  const r2 = await call('POST', `/prospects/${p.id}/appel`, envoi);
  assert.equal(r2.appels.length, 1);
  assert.equal(r2.injoignable, 1);
  assert.equal((await tel.compteurs()).jour.appels, avant + 1);
  // Heure invraisemblable (téléphone mal réglé) : l'heure du serveur.
  const q = await fiche({ statut: 'a_appeler', a_repondu: false });
  const r3 = await call('POST', `/prospects/${q.id}/appel`, { resultat: 'injoignable', cle: 'tel-2', fait_le: '2019-01-01T10:00:00Z' });
  assert.ok(Date.now() - new Date(r3.appels[0].date) < 5000);
  await vider();
});

test('annuler remet tout comme avant : rappel prévu, numéros, essais ; jamais le compte rendu de quelqu\'un d\'autre', async () => {
  const rappel = ilya(2);
  const p = await fiche({ statut: 'a_appeler', a_repondu: false, rappel_le: rappel, injoignable: 2, telephone: '02 00 00 00 71', phones: ['02 00 00 00 71', '06 00 00 00 72'], appels: [{ date: ilya(60), resultat: 'injoignable', notes: 'Rappeler Mme Roy' }] });
  await call('POST', `/prospects/${p.id}/appel`, { resultat: 'rappeler', cle: 'a' });
  let r = await call('POST', `/prospects/${p.id}/appel/annuler`, { cle: 'a' });
  assert.deepEqual([r.rappel_le, r.injoignable, r.statut, r.appels.length], [rappel, 2, 'a_appeler', 1]);
  await call('POST', `/prospects/${p.id}/appel`, { resultat: 'mauvais_numero', cle: 'b' });
  assert.equal((await db.getProspect(p.id)).telephone, '06 00 00 00 72');
  await assert.rejects(call('POST', `/prospects/${p.id}/appel/annuler`, { cle: 'autre' }), /pas d'appel récent/);
  r = await call('POST', `/prospects/${p.id}/appel/annuler`, { cle: 'b' });
  assert.deepEqual([r.telephone, r.phones], ['02 00 00 00 71', ['02 00 00 00 71', '06 00 00 00 72']]);
  // Au téléphone avec quelqu'un qui avait répondu par e-mail : Inès n'envoie pas la réponse préparée.
  const q = await fiche({ date_reponse: ilya(1), reponse_extrait: 'Oui' });
  const s = await call('POST', `/prospects/${q.id}/appel`, { resultat: 'rappeler' });
  assert.ok(s.suite_le && !s.a_traiter);
  await vider();
});

test('aperçu : le lien et le SMS accompagnent la fiche une fois l\'adresse publique réglée', async () => {
  const p = await fiche({ statut: 'envoye', a_repondu: false, phones: ['06 00 00 00 81'], telephone: '06 00 00 00 81' });
  let r = await call('POST', `/prospects/${p.id}/apercu`);
  assert.ok(r.apercu_lien.includes('/api/public/apercu/') && !r.apercu_public && !r.sms, "sans adresse publique : le lien ne sert qu'à toi");
  await db.updateSettings({ apercu: { base: 'https://exemple-sk.fr/apercu' } });
  r = await call('GET', `/prospects/${p.id}`);
  assert.ok(r.apercu_public && r.apercu_lien.startsWith('https://exemple-sk.fr/apercu/'));
  assert.equal(r.mobile, '06 00 00 00 81');
  assert.ok(r.sms.includes(r.apercu_lien) && r.sms.startsWith('Bonjour, Noé de SK Automation'), 'signé de la personne qui appelle, comme le script');
  await vider();
});
