// Gestion : règles fiscales, livre des recettes, seuils, rappel Urssaf, relances d'impayés et droit de rétractation.
// Noms, SIRET et adresses inventés.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fiscal from './fiscal.js';
import { csvRecettes, lignesRecettes, totalRecettes } from './recettes.js';
import { niveauSuivant, texteRelance } from './impayes.js';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@marque-essai.test';
process.env.SMTP_PASS = 'mdp-de-test-7a1c';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'URL']) delete process.env[k];

let db; let api; let gestion; let compta; let ines; let mailer; let creer; let client;
const SIG = `data:image/png;base64,${'E'.repeat(400)}`;
const QG = 'https://qg.test';
const call = async (method, path, body = {}) => {
  const [p, q] = path.split('?');
  const r = await api.handle({ method, path: p, body, query: Object.fromEntries(new URLSearchParams(q || '')), meta: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json ?? r;
};
const questions = async (type) => (await ines.questionsOuvertes()).filter((q) => q.type === type);
const auClient = () => mailer.sentForTests.filter((m) => m.to[0].address === client.email).map((m) => m.subject.split(' ')[0]);
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();

before(async () => {
  db = await import('./db.js');
  creer = (await import('./store/memory.js')).createMemoryStore;
  api = await import('./api.js');
  gestion = await import('./gestion.js');
  compta = await import('./compta.js');
  ines = await import('./ines.js');
  mailer = await import('./mailer.js');
});
beforeEach(async () => {
  db.useStore(creer(null));
  mailer.sentForTests.length = 0;
  await call('PATCH', '/gestion/settings', {
    marque: 'Marque Essai', signature: SIG, banque: { iban: 'FR76 1111' },
    emetteur: { nom: 'Alice Martin', adresse: '1 rue Haute, 27200 Vernon', siret: '11111111100011', email: 'alice@marque-essai.test' },
    cotraitant: { actif: true, nom: 'Bruno Durand', adresse: '2 rue Basse, 76000 Rouen', siret: '22222222200022', email: 'bruno@marque-essai.test', banque: { iban: 'FR76 2222' } },
  });
  client = await call('POST', '/gestion/clients', { nom: 'Boulangerie Essai', siren: '333333333', adresse: '3 place du Marché, 27200 Vernon', email: 'contact@boulangerie-essai.test' });
});
const facture = async (prix, { date, mode = 'virement', ...extra } = {}) => {
  const f = await call('POST', '/gestion/factures', { client_id: client.id, lignes: [{ libelle: 'Formation', quantite: 1, prix, mode: 'unique' }], ...extra });
  const e = await call('POST', `/gestion/factures/${f.id}/emit`, { baseUrl: QG });
  if (date) await db.store().docUpdate(f.id, { statut: 'payee', paye_le: date, mode_paiement: mode });
  return e;
};

test('dates : fins de mois, années bissextiles, mois suivant', () => {
  assert.equal(fiscal.finDeMois('2028-02'), '2028-02-29');
  assert.equal(fiscal.finDeMois('2027-02'), '2027-02-28');
  assert.equal(fiscal.moisSuivant('2026-12'), '2027-01');
  assert.equal(fiscal.moisSuivant('2027-01', -3), '2026-10');
  assert.equal(fiscal.plusJours('2026-12-31', 1), '2027-01-01');
  assert.equal(fiscal.dateValide('2027-02-29'), false);
});

test('seuils : 80 % puis 100 %, ramenés aux jours d\'activité la première année (sauf le seuil majoré)', () => {
  const de = (o) => Object.fromEntries(fiscal.etatSeuils({ annee: 2026, ...o }).map((s) => [s.cle, s]));
  assert.deepEqual(Object.values(de({ encaisse: 29999.99 })).map((s) => s.niveau), ['ok', 'ok', 'ok']);
  assert.equal(de({ encaisse: 30000 }).tva.niveau, 'proche');
  assert.equal(de({ encaisse: 37500 }).tva.niveau, 'depasse');
  assert.equal(de({ encaisse: 37500 }).tva_majore.niveau, 'proche');
  assert.equal(de({ encaisse: 83600 }).micro.niveau, 'depasse');
  // Activité démarrée le 1er juillet : 184 jours sur 365.
  const p = de({ encaisse: 0, debut: '2026-07-01' });
  assert.equal(p.tva.seuil, Math.round((37500 * 184) / 365));
  assert.equal(p.micro.seuil, Math.round((83600 * 184) / 365));
  assert.equal(p.tva_majore.seuil, 41250);
  assert.equal(de({ debut: '2025-07-01' }).tva.seuil, 37500, 'année entière ensuite');
  assert.equal(fiscal.seuilsDe(2026).aConfirmer, false);
  assert.equal(fiscal.seuilsDe(2027).aConfirmer, true, '2027 à confirmer');
  assert.equal(fiscal.seuilsDe(2030).aConfirmer, true);
});

test('Urssaf : dernière période terminée et date limite, au mois et au trimestre', () => {
  assert.deepEqual(fiscal.periodeUrssaf('trimestriel', '2027-01-24'), { cle: '2026-10', du: '2026-10-01', au: '2026-12-31', limite: '2027-01-31', libelle: '4e trimestre 2026' });
  assert.equal(fiscal.periodeUrssaf('trimestriel', '2027-04-02').limite, '2027-04-30');
  assert.equal(fiscal.periodeUrssaf('trimestriel', '2027-07-02').limite, '2027-07-31');
  assert.equal(fiscal.periodeUrssaf('trimestriel', '2027-10-02').limite, '2027-10-31');
  const m = fiscal.periodeUrssaf('mensuel', '2027-03-10');
  assert.deepEqual([m.du, m.au, m.limite], ['2027-02-01', '2027-02-28', '2027-03-31']);
  assert.equal(fiscal.periodeUrssaf('', '2027-03-10'), null);
});

test('retard : pénalités à trois fois le taux légal et 40 €', () => {
  const p = fiscal.penalitesRetard({ montant: 1000, echeance: '2026-10-01', date: '2026-11-30' });
  assert.deepEqual([p.jours, p.penalites, p.forfait, p.total, p.aConfirmer], [60, 13.56, 40, 1053.56, false]);
  assert.equal(fiscal.penalitesRetard({ montant: 1000, echeance: '2026-10-01', date: '2027-01-02' }).aConfirmer, true, 'le taux légal change au 1er janvier');
});

test('livre des recettes : date réelle, une personne, une année ; fichier lisible par un tableur français', async () => {
  await facture(100, { date: '2026-03-02', mode: 'especes' });
  await facture(250.5, { date: '2026-01-15' });
  await facture(80, { date: '2025-12-31' });
  await facture(999, { date: '2026-02-01', prestataire: 'cotraitant' });
  await facture(500); // émise, pas payée
  const r = await call('GET', '/gestion/recettes?annee=2026&prestataire=principal');
  assert.deepEqual(r.lignes.map((l) => [l.date, l.montant]), [['2026-01-15', 250.5], ['2026-03-02', 100]]);
  assert.deepEqual([r.total, r.especes, r.personnes.length], [350.5, 100, 2]);
  assert.ok(r.annees.includes('2025') && r.annees.includes('2026'));
  const f = await api.handle({ method: 'GET', path: '/gestion/recettes.csv', query: { annee: '2026', prestataire: 'principal' } });
  assert.match(f.headers['Content-Disposition'], /livre-des-recettes-alice-martin-2026\.csv/);
  const l = f.text.replace('\uFEFF', '').trim().split('\n');
  assert.equal(l[0], 'Date de paiement;Facture;Client;Prestation;Mode de paiement;Montant (€);Dont espèces (€)');
  assert.match(l[1], /^15\/01\/2026;F-\d{4}-0002;Boulangerie Essai;Formation;Virement;250,50;$/);
  assert.equal(l.at(-1), ';;;;Total;350,50;100,00');
});

test('livre des recettes : remboursement en négatif, texte piégé neutralisé', () => {
  const docs = [
    { type: 'facture', kind: 'libre', statut: 'annulee', numero: 'F-1', montant: 100, paye_le: '2026-01-02', lignes: [{ libelle: '=SOMME(A1:A9)' }], client_fige: { nom: 'Bar "Chez;Lui"' } },
    { type: 'facture', kind: 'avoir', statut: 'payee', numero: 'A-1', montant: -100, paye_le: '2026-02-02', annule: { numero: 'F-1' }, lignes: [{ libelle: 'Site' }] },
    { type: 'facture', kind: 'libre', statut: 'annulee', numero: null, montant: 50, paye_le: '2026-02-02', lignes: [] },
  ];
  const l = lignesRecettes(docs);
  assert.equal(l.length, 2);
  assert.equal(totalRecettes(l), 0);
  const csv = csvRecettes(l);
  assert.ok(csv.includes('"Bar ""Chez;Lui"""'));
  assert.ok(csv.includes("'=SOMME(A1:A9)"));
  assert.ok(csv.includes('Remboursement (annule F-1)'));
});

test('alerte de seuil : une seule fois par niveau et par personne', async () => {
  const an = gestion.aujourdhui().slice(0, 4);
  await facture(31000, { date: `${an}-01-01` });
  await ines.surveillerGestion({ baseUrl: QG });
  let q = await questions('seuil');
  assert.equal(q.length, 1);
  assert.match(q[0].titre, /^Alice Martin approche d'un seuil : franchise de TVA \(82 % de/);
  await call('POST', `/ines/questions/${q[0].id}`, { choix: 'vu' });
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await questions('seuil')).length, 0);
  await facture(12000, { date: `${an}-01-01` });
  await ines.surveillerGestion({ baseUrl: QG });
  q = await questions('seuil');
  assert.equal(q.length, 2, 'franchise et seuil majoré dépassés');
  assert.ok(q.every((x) => x.urgence === 'haute' && /comptable/.test(x.detail)));
  assert.equal((await call('GET', '/gestion/dashboard')).personnes[1].encaisse, 0);
});

test('rappel Urssaf : rien tant que la périodicité n\'est pas choisie, puis une semaine avant, jusqu\'à « C\'est déclaré »', async () => {
  await facture(1200, { date: '2026-11-10' });
  await facture(300, { date: '2027-01-05' });
  assert.equal((await compta.rappels({ jour: '2027-01-28' })).length, 0);
  await call('PATCH', '/gestion/settings', { suivi: { principal: { urssaf: 'trimestriel', debut: '2026-02-01' } } });
  assert.equal((await compta.rappels({ jour: '2027-01-20' })).length, 0, 'trop tôt');
  const [r] = await compta.rappels({ jour: '2027-01-28' });
  assert.match(r.titre, /^Urssaf : Alice Martin déclare 1.200,00 € avant le 31\/01\/2027$/);
  assert.match(r.detail, /4e trimestre 2026/);
  const [moi] = await compta.suivi({ jour: '2027-01-28' });
  assert.deepEqual([moi.declaration.montant, moi.declaration.passee], [1200, false]);
  assert.deepEqual(moi.enCours, { libelle: '1er trimestre 2027', limite: '2027-04-30', montant: 300 });
  assert.equal((await compta.suivi({ jour: '2027-02-01' }))[0].declaration.passee, true);
  await call('POST', '/gestion/urssaf', { cle: r.ref });
  assert.equal((await compta.rappels({ jour: '2027-01-28' })).length, 0);
  await assert.rejects(call('POST', '/gestion/urssaf', { cle: 'nimporte' }), /inconnue/);
  // Même à zéro, la déclaration est obligatoire.
  await call('PATCH', '/gestion/settings', { suivi: { principal: { urssaf: '' }, cotraitant: { urssaf: 'mensuel' } } });
  const [z] = await compta.rappels({ jour: '2027-03-29' });
  assert.match(`${z.titre} ${z.detail}`, /Bruno Durand déclare 0,00 €.*mois de février 2027.*même à zéro/);
  // Activité pas encore commencée : rien à déclarer.
  await call('PATCH', '/gestion/settings', { suivi: { cotraitant: { debut: '2027-03-10' } } });
  assert.equal((await compta.rappels({ jour: '2027-03-29' })).length, 0);
});

test('relances : rappel, relance ferme, mise en demeure avec les sommes ; un particulier n\'a pas les 40 €', () => {
  const f = { numero: 'F-1', montant: 1000, echeance: '2026-10-01', rappels: ['2026-10-10T10:00:00Z', '2026-10-20T10:00:00Z'] };
  assert.deepEqual([0, 1, 2, 3].map((n) => niveauSuivant({ rappels: Array(n).fill('x') })), [1, 2, 3, null]);
  const t = texteRelance({ facture: f, niveau: 3, lien: `${QG}/doc/x`, banque: { iban: 'FR76 1111' }, signature: 'Alice Martin EI', date: '2026-11-30' });
  assert.match(t.objet, /Mise en demeure/);
  assert.match(t.texte, /13,56 €/);
  assert.match(t.texte, /40,00 €/);
  assert.match(t.texte, /1.053,56 €/);
  assert.match(t.texte, /nos rappels du 10\/10\/2026 et du 20\/10\/2026/);
  const p = texteRelance({ facture: f, niveau: 3, lien: '', signature: 'x', particulier: true, date: '2026-11-30' });
  assert.doesNotMatch(p.texte, /40,00|pénalités/);
  for (const n of [1, 2, 3]) assert.doesNotMatch(texteRelance({ facture: f, niveau: n, signature: 'x', date: '2026-11-30' }).texte, /—|–|undefined|NaN/);
});

test('impayé : Inès envoie seule le premier rappel, puis propose et attend ta décision à chaque étape', async () => {
  const f = await facture(1000);
  await db.store().docUpdate(f.id, { echeance: gestion.aujourdhui().replace(/^\d{4}/, (y) => y - 1) });
  const recule = async () => { const d = await gestion.getDocument(f.id); await db.store().docUpdate(f.id, { rappels: d.rappels.map(() => jours(10)) }); };
  mailer.sentForTests.length = 0;
  await ines.surveillerGestion({ baseUrl: QG });
  assert.match(mailer.sentForTests.at(-1).subject, /^Rappel : facture/);
  assert.equal((await questions('retard')).length, 0);
  await recule();
  await ines.surveillerGestion({ baseUrl: QG });
  await ines.surveillerGestion({ baseUrl: QG });
  assert.deepEqual(auClient(), ['Rappel'], 'rien ne part au client sans toi après le premier rappel (l\'autre e-mail est l\'alerte d\'Inès pour toi)');
  let [q] = await questions('retard');
  assert.match(q.titre, /j'envoie une relance ferme/);
  await call('POST', `/ines/questions/${q.id}`, { choix: 'relancer', texte: `${q.texte}\nP.-S. On en parle ?`, objet: q.objet, baseUrl: QG });
  assert.match(mailer.sentForTests.at(-1).text, /On en parle/);
  await recule();
  await ines.surveillerGestion({ baseUrl: QG });
  [q] = await questions('retard');
  assert.match(q.titre, /mise en demeure/);
  assert.match(q.detail, /Pénalités : /);
  await call('POST', `/ines/questions/${q.id}`, { choix: 'relancer', baseUrl: QG });
  assert.match(mailer.sentForTests.at(-1).subject, /^Mise en demeure/);
  await recule();
  await ines.surveillerGestion({ baseUrl: QG });
  [q] = await questions('retard');
  assert.match(q.titre, /toujours impayée malgré la mise en demeure/);
  assert.ok(!q.options.some((o) => o.id === 'relancer'));
  await call('POST', `/ines/questions/${q.id}`, { choix: 'payee' });
  assert.equal((await gestion.getDocument(f.id)).statut, 'payee');
});

test('impayé : deux clics sur « Relancer » n\'envoient qu\'un message ; payée dans Gestion, la question se ferme', async () => {
  const f = await facture(1000);
  await db.store().docUpdate(f.id, { echeance: '2026-01-31', rappels: [jours(10)] });
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await questions('retard')).length, 1);
  const p = await call('GET', `/gestion/factures/${f.id}/relance?baseUrl=${encodeURIComponent(QG)}`);
  assert.equal(p.niveau, 2);
  await assert.rejects(call('POST', `/gestion/factures/${f.id}/relancer`, { baseUrl: QG }), /Relis d'abord/);
  mailer.sentForTests.length = 0;
  const r = await Promise.allSettled([1, 2].map(() => call('POST', `/gestion/factures/${f.id}/relancer`, { baseUrl: QG, objet: p.objet, texte: p.texte })));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(mailer.sentForTests.length, 1);
  await call('POST', `/gestion/factures/${f.id}/paid`, { mode: 'cheque' });
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await questions('retard')).length, 0);
});

test('rétractation : article et formulaire ajoutés, aucun acompte réclamé pendant 7 jours, projet en attente', async () => {
  const lignes = [{ libelle: 'Site', quantite: 1, prix: 1000, mode: 'unique', prestataire: 'principal' }];
  const sans = await call('POST', '/gestion/devis', { client_id: client.id, lignes });
  assert.doesNotMatch(JSON.stringify((await call('GET', `/gestion/documents/${sans.id}`)).articles), /rétractation/i);
  const d = await call('POST', '/gestion/devis', { client_id: client.id, lignes, acompte_pct: 30, retractation: true });
  const token = (await call('POST', `/gestion/devis/${d.id}/send`, { baseUrl: QG })).lien.split('/').pop();
  const pub = await call('GET', `/public/doc/${token}`);
  assert.ok(pub.articles.some((a) => a.titre === 'Droit de rétractation'));
  assert.ok(pub.articles.at(-1).annexe && /Formulaire de rétractation/.test(pub.articles.at(-1).titre));
  assert.match(JSON.stringify(pub.articles), /facturé au plus tôt huit jours après la signature/);
  assert.equal(pub.case_demarrage, fiscal.CASE_DEMARRAGE);
  await call('POST', `/public/doc/${token}/sign`, { nom: 'Claire Essai', signature: SIG, accepte: true });
  assert.match(mailer.sentForTests.at(-1).text, /formulaire de rétractation/);
  assert.match(mailer.sentForTests.at(-1).text, /dans une huitaine de jours/);
  const [f] = (await gestion.listDocuments({ type: 'facture' }));
  await assert.rejects(call('POST', `/gestion/factures/${f.id}/emit`, { baseUrl: QG }), /aucun paiement ne peut être demandé pendant 7 jours/);
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await questions('acompte')).length, 0, 'Inès attend aussi');
  // Karim n'est pas lancé avant la fin des 14 jours, sauf si le client a demandé à commencer.
  const pourquoi = async (patch) => {
    const v = await gestion.getDocument(d.id);
    await db.store().docUpdate(d.id, { ...patch, signe_client: { ...v.signe_client, ...patch.signe_client } });
    const etat = await db.getState('projets');
    await db.setState('projets', { list: etat.list.map((p) => ({ ...p, statut: 'pret' })) });
    await db.setState('ines', { questions: [], dejaPose: {} });
    await ines.surveillerProjets();
    return (await questions('projet'))[0].detail;
  };
  await ines.surveillerProjets();
  assert.match(await pourquoi({}), /Le client peut encore se rétracter jusqu'au \d{2}\/\d{2}\/\d{4} et n'a pas demandé à commencer avant/);
  assert.doesNotMatch(await pourquoi({ demarrage_anticipe: true }), /rétracter/);
  assert.doesNotMatch(await pourquoi({ demarrage_anticipe: false, signe_client: { signe_le: jours(15) } }), /rétracter/);
  await db.setState('ines', { questions: [], dejaPose: {} });
  // Huit jours plus tard : la facture peut partir.
  const x = await gestion.getDocument(d.id);
  await db.store().docUpdate(d.id, { signe_client: { ...x.signe_client, signe_le: jours(8) } });
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await questions('acompte')).length, 1);
  assert.match((await call('POST', `/gestion/factures/${f.id}/emit`, { baseUrl: QG })).numero, /^F-/);
  assert.equal(fiscal.paiementPossibleLe('2026-12-01T10:00:00Z'), '2026-12-09');
  assert.equal(fiscal.retractationJusquau('2026-12-01T10:00:00Z'), '2026-12-15');
});
