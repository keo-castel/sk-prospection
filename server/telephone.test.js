// Mode appel : ordre de la file, comptes rendus (rappel daté, injoignable, mauvais numéro, annulation), e-mail promis
// au téléphone, liste du matin, calendrier. Sans réseau ; tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-c4d2';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let tel; let cal; let mailer;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body });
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
  cal = await import('./calendrier.js');
  mailer = await import('./mailer.js');
  const { domaineRecoitMails } = await import('./adresses.js');
  // Réponse du DNS gardée en cache pour les domaines inventés.
  const dns = { resolveMx: async () => [{ exchange: 'mx.exemple' }] };
  for (const d of ['velmar-exemple.fr', 'exemple-sk.fr']) await domaineRecoitMails(d, dns);
  await db.updateSettings({ sender: { nom: 'Alix Morel', appelant: 'Noé Garnier', telephone: '0600000001', site: 'exemple-sk.fr' }, apercu: { base: 'https://exemple-sk.fr/apercu' } });
});
let n = 0;
const fiche = (x) => db.addProspect({ nom: `Entreprise ${++n}`, siren: String(200000000 + n), secteur: 'plomberie', ville: 'Rouen', telephone: `02 00 00 00 ${String(10 + n)}`, canal: 'appel', statut: 'a_appeler', score: 50, ...x });

test('calendrier : jours fériés, week-ends, heure d\'été et d\'hiver', () => {
  assert.equal(cal.apresJoursOuvres('2026-12-24', 1), '2026-12-28', 'Noël puis le week-end');
  assert.equal(cal.apresJoursOuvres('2026-12-31', 1), '2027-01-04');
  assert.equal(cal.instant('2027-01-05', 9).toISOString(), '2027-01-05T08:00:00.000Z');
  assert.equal(cal.instant('2027-07-05', 9, 30).toISOString(), '2027-07-05T07:30:00.000Z');
  assert.equal(cal.jourOuvre('2027-01-01'), false);
  assert.equal(cal.heureFr('2027-01-05T08:00:00.000Z'), '09 h 00');
});

test('file : demande de rappel, aperçu regardé, fin de séquence, puis le reste ; rappel futur à part', async () => {
  const froid = await fiche({ score: 95 });
  const fin = await fiche({ fin_sequence: true, date_envoi: ilya(400) });
  const vu = await fiche({ statut: 'relance', canal: 'email', email: 'a@velmar-exemple.fr', date_envoi: ilya(100), apercu: { premiere_vue: ilya(1), derniere_vue: ilya(1), secret: 'x', contenu: {} } });
  const chaud = await fiche({ statut: 'repondu', a_repondu: true, rappel_demande: { date: ilya(1), moment: 'soir' } });
  const demain = await fiche({ rappel_le: new Date(Date.now() + 30 * 3600_000).toISOString() });
  const passe = await fiche({ rappel_le: ilya(1), appels: [{ date: ilya(50), resultat: 'rappeler' }] });
  const sansNumero = await fiche({ telephone: null });
  const envoye = await fiche({ statut: 'envoye', email: 'b@velmar-exemple.fr', date_envoi: ilya(20) });
  const v = await call('GET', '/telephone');
  const ids = v.file.map((p) => p.id);
  assert.deepEqual(ids.slice(0, 2), [chaud.id, ...[vu.id, passe.id].filter((x) => x === ids[1])]);
  assert.ok(ids.indexOf(vu.id) < ids.indexOf(fin.id) && ids.indexOf(passe.id) < ids.indexOf(fin.id) && ids.indexOf(fin.id) < ids.indexOf(froid.id));
  assert.deepEqual(v.plusTard.map((p) => p.id), [demain.id]);
  assert.ok(!ids.includes(sansNumero.id) && !ids.includes(envoye.id), "une conversation par e-mail en cours n'est pas à appeler");
  assert.match(v.file[0].motif, /en fin de journée/);
  assert.ok(!JSON.stringify(v).includes('"secret"') && !v.file[0].audit);
  for (const p of [froid, fin, vu, chaud, demain, passe, sansNumero, envoye]) await db.deleteProspect(p.id);
});

test('injoignable : reprogrammé à une autre heure, arrêté au quatrième essai, jamais pour un prospect chaud', async () => {
  const p = await fiche({});
  const lundi = new Date('2027-01-04T09:30:00Z');
  let r = await tel.noterAppel(p.id, { resultat: 'injoignable' }, { now: lundi });
  assert.equal(r.statut, 'a_appeler');
  assert.equal(r.rappel_le, '2027-01-04T16:00:00.000Z', 'matin : on retente à 17 h');
  r = await tel.noterAppel(p.id, { resultat: 'injoignable' }, { now: new Date('2027-01-04T16:10:00Z') });
  assert.equal(cal.localParts(new Date(r.rappel_le)).ymd, '2027-01-06');
  r = await tel.noterAppel(p.id, { resultat: 'injoignable' }, { now: new Date('2027-01-06T11:20:00Z') });
  r = await tel.noterAppel(p.id, { resultat: 'injoignable' }, { now: new Date('2027-01-08T09:00:00Z') });
  assert.equal(r.statut, 'ecarte');
  assert.equal(r.appels.length, 4);
  const chaud = await fiche({ statut: 'repondu', a_repondu: true, injoignable: 5 });
  r = await tel.noterAppel(chaud.id, { resultat: 'injoignable' });
  assert.equal(r.statut, 'repondu');
  assert.ok(new Date(r.rappel_le) > new Date());
  // Conversation par e-mail en cours (aperçu regardé) : pas joint, les relances continuent.
  const vu = await fiche({ statut: 'relance', email: 'c@velmar-exemple.fr', date_envoi: ilya(90), apercu: { derniere_vue: ilya(1) } });
  assert.equal((await tel.noterAppel(vu.id, { resultat: 'injoignable' })).statut, 'relance');
  for (const x of [p, chaud, vu]) await db.deleteProspect(x.id);
});

test('rappel daté, RDV daté, dates absurdes refusées, double clic compté une fois, annulation', async () => {
  const p = await fiche({});
  await assert.rejects(tel.noterAppel(p.id, { resultat: 'rappeler', rappel_le: '2020-01-01T10:00:00Z' }), /déjà passée/);
  await assert.rejects(tel.noterAppel(p.id, { resultat: 'rdv', rdv_le: '2099-01-01T10:00:00Z' }), /lointaine/);
  await assert.rejects(tel.noterAppel(p.id, { resultat: 'nimporte' }), /inconnu/);
  const le = new Date(Date.now() + 5 * 86400_000).toISOString();
  const avant = (await tel.compteurs()).jour.appels;
  let r = await tel.noterAppel(p.id, { resultat: 'rappeler', rappel_le: le, notes: 'Demander Mme Roy' });
  await tel.noterAppel(p.id, { resultat: 'rappeler', rappel_le: le });
  assert.equal((await db.getProspect(p.id)).appels.length, 1);
  assert.equal((await tel.compteurs()).jour.appels, avant + 1);
  assert.equal(r.rappel_le, le);
  r = await call('POST', `/prospects/${p.id}/appel/annuler`);
  assert.equal(r.statut, 'a_appeler');
  assert.equal(r.rappel_le, null);
  assert.equal(r.appels.length, 0);
  r = await tel.noterAppel(p.id, { resultat: 'rdv', rdv_le: le });
  assert.equal(r.statut, 'rdv');
  assert.equal(r.rdv_le, le);
  assert.deepEqual((await call('GET', '/telephone')).rdv.map((x) => x.id), [p.id]);
  await db.deleteProspect(p.id);
});

test('mauvais numéro : numéro suivant, puis numéro donné, puis la fiche sort de la liste', async () => {
  const p = await fiche({ telephone: '02 00 00 00 01', phones: ['02 00 00 00 01', '06 00 00 00 02'] });
  let r = await tel.noterAppel(p.id, { resultat: 'mauvais_numero' });
  assert.equal(r.telephone, '06 00 00 00 02');
  assert.equal(r.statut, 'a_appeler');
  await db.updateProspect(p.id, { appels: [] });
  r = await tel.noterAppel(p.id, { resultat: 'mauvais_numero', telephone: '+33600000003' });
  assert.equal(r.telephone, '06 00 00 00 03');
  await db.updateProspect(p.id, { appels: [] });
  r = await tel.noterAppel(p.id, { resultat: 'mauvais_numero' });
  assert.equal(r.statut, 'ecarte');
  await db.deleteProspect(p.id);
});

test('« envoyez-moi un e-mail » : part tout de suite avec l\'aperçu, une seule fois, jamais à une adresse opposée', async () => {
  const p = await fiche({ nom: 'Velmar Chauffage', fin_sequence: true, date_envoi: ilya(500), relances: [{ date: ilya(300) }, { date: ilya(200) }] });
  const prep = await call('GET', `/telephone/${p.id}`);
  assert.match(prep.apercu_lien, /^https:\/\/exemple-sk\.fr\/apercu\//);
  assert.ok(prep.suivi.message.includes(prep.apercu_lien));
  assert.ok(prep.script.includes('Je vous l\'envoie tout de suite'));
  mailer.sentForTests.length = 0;
  await assert.rejects(call('POST', `/prospects/${p.id}/appel/email`, { email: 'pas une adresse', ...prep.suivi }), /adresse/);
  const r = await call('POST', `/prospects/${p.id}/appel/email`, { email: 'Direction@velmar-exemple.fr', ...prep.suivi });
  assert.equal(r.statut, 'envoye');
  assert.equal(r.email, 'direction@velmar-exemple.fr');
  assert.deepEqual(r.relances, []);
  assert.ok(!r.fin_sequence);
  assert.equal(mailer.sentForTests.length, 1);
  await assert.rejects(call('POST', `/prospects/${p.id}/appel/email`, { email: 'direction@velmar-exemple.fr', ...prep.suivi }), /vient déjà/);
  const q = await fiche({});
  await db.addOpposition('stop@velmar-exemple.fr');
  await assert.rejects(call('POST', `/prospects/${q.id}/appel/email`, { email: 'stop@velmar-exemple.fr', ...prep.suivi }), /opposition/);
  assert.equal(mailer.sentForTests.length, 1);
  for (const x of [p, q]) await db.deleteProspect(x.id);
});

test('liste du matin : rien sans adresse, sinon les RDV du jour et les appels dans l\'ordre', async () => {
  const now = new Date('2027-01-05T08:00:00Z');
  const a = await fiche({ nom: 'Alpha Toiture', fin_sequence: true, dirigeant: { prenom: 'Lou', nom: 'Petit' } });
  const b = await fiche({ nom: 'Bravo Plomberie', rappel_le: '2027-01-05T13:00:00.000Z', appels: [{ date: '2027-01-02T10:00:00Z', resultat: 'rappeler' }] });
  const c = await fiche({ nom: 'Charlie Pose', statut: 'rdv', rdv_le: '2027-01-05T14:00:00.000Z' });
  assert.equal(await tel.listeDuMatin({ now }), false);
  await db.updateSettings({ alertes: { appelant: 'noe@exemple-sk.fr' } });
  mailer.sentForTests.length = 0;
  assert.equal(await tel.listeDuMatin({ now, baseUrl: 'https://qg.exemple' }), true);
  const m = mailer.sentForTests[0];
  assert.match(m.subject, /^2 appels pour aujourd'hui et 1 RDV$/);
  assert.ok(m.text.indexOf('Bravo') < m.text.indexOf('Alpha'), 'le rappel promis d\'abord');
  assert.match(m.text, /15 h 00 : Charlie Pose/);
  assert.match(m.text, /Lou Petit/);
  assert.ok(!JSON.stringify(m.headers || {}).includes('Unsubscribe'));
  for (const x of [a, b, c]) await db.deleteProspect(x.id);
});
