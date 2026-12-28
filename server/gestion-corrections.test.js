// Gestion : bugs corrigés après la revue (double émission, solde, signature interrompue, abonnements, avoir, client figé…).
// Noms, SIRET et adresses inventés. Chaque test part d'une base vide, en mémoire.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@marque-essai.test';
process.env.SMTP_PASS = 'mdp-de-test-5d2b';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'URL']) delete process.env[k];

let db; let api; let gestion; let ines; let mailer; let projets; let creer;
const SIG = `data:image/png;base64,${'E'.repeat(400)}`;
const QG = 'https://qg.test';
const call = async (method, path, body = {}, meta = {}) => {
  const [p, q] = path.split('?');
  const r = await api.handle({ method, path: p, body, query: Object.fromEntries(new URLSearchParams(q || '')), meta });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json ?? r;
};
const L = (prix, extra = {}) => ({ libelle: 'Site vitrine', quantite: 1, prix, mode: 'unique', prestataire: 'partage', ...extra });
const ABO = (prix, extra = {}) => L(prix, { libelle: 'Maintenance', mode: 'mensuel', ...extra });
const EMETTEUR = { nom: 'Alice Martin', adresse: '1 rue Haute, 27200 Vernon', siret: '11111111100011', email: 'alice@marque-essai.test', telephone: '0600000001' };
const ASSOCIE = { actif: true, nom: 'Bruno Durand', adresse: '2 rue Basse, 76000 Rouen', siret: '22222222200022', email: 'bruno@marque-essai.test', banque: { iban: 'FR76 2222' } };
let client;

before(async () => {
  db = await import('./db.js');
  creer = (await import('./store/memory.js')).createMemoryStore;
  api = await import('./api.js');
  gestion = await import('./gestion.js');
  ines = await import('./ines.js');
  projets = await import('./projets.js');
  mailer = await import('./mailer.js');
});
beforeEach(async () => {
  db.useStore(creer(null));
  mailer.sentForTests.length = 0;
  await call('PATCH', '/gestion/settings', { marque: 'Marque Essai', emetteur: EMETTEUR, banque: { iban: 'FR76 1111' }, cotraitant: ASSOCIE, signature: SIG });
  client = await call('POST', '/gestion/clients', { nom: 'Boulangerie Essai', siren: '333333333', adresse: '3 place du Marché, 27200 Vernon', email: 'contact@boulangerie-essai.test' });
});
// Base lente : laisse deux demandes simultanées se croiser, comme en vrai.
function ralentir(ms = 3) {
  const s = db.store();
  for (const k of ['docGet', 'docList', 'docByToken', 'docInsert', 'docUpdate', 'nextNumero', 'kvGet', 'kvSet', 'cliGet']) {
    const f = s[k].bind(s);
    s[k] = async (...a) => { await new Promise((r) => { setTimeout(r, ms); }); return f(...a); };
  }
  return s;
}
const envoyer = async (lignes, extra = {}) => {
  const d = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, objet: 'Site et outils', lignes, ...extra });
  const s = await call('POST', `/gestion/devis/${d.id}/send`, { baseUrl: QG });
  return { id: d.id, token: s.lien.split('/').pop(), envoi: s };
};
const signer = (token, extra = {}, meta = {}) => call('POST', `/public/doc/${token}/sign`, { nom: 'Claire Essai', signature: SIG, accepte: true, ...extra }, meta);
const signe = async (lignes, extra) => { const d = await envoyer(lignes, extra); await signer(d.token); return d; };
const factures = async (id, f = () => true) => (await gestion.listDocuments({ type: 'facture', devis_id: id })).filter((x) => x.statut !== 'annulee' && f(x)).sort((a, b) => a.prestataire.localeCompare(b.prestataire) * -1);
const emettre = (id) => call('POST', `/gestion/factures/${id}/emit`, { baseUrl: QG });
const libre = (prix, extra = {}) => call('POST', '/gestion/factures', { client_id: client.id, lignes: [L(prix)], ...extra });
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();
// Boîte d'envoi en panne : la boîte factice refuse le message au moment de l'envoi.
async function sansBoite(fn) {
  mailer.sentForTests.push = () => { throw new Error('connexion refusée'); };
  try { return await fn(); } finally { delete mailer.sentForTests.push; }
}

test('bugs 1 et 10 : deux émissions en même temps ne prennent qu\'un numéro et n\'envoient qu\'un e-mail', async () => {
  const { id } = await signe([L(1000, { prestataire: 'principal' })]);
  const [f] = await factures(id);
  mailer.sentForTests.length = 0;
  ralentir();
  const r = await Promise.allSettled([emettre(f.id), emettre(f.id), emettre(f.id)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(r.find((x) => x.status === 'rejected').reason.message, /déjà émise/);
  assert.equal(mailer.sentForTests.length, 1);
  const lien = /doc\/([\w-]+)/.exec(mailer.sentForTests[0].text)[1];
  assert.equal((await call('GET', `/public/doc/${lien}`)).document.numero, (await gestion.getDocument(f.id)).numero);
  assert.match((await emettre((await libre(50)).id)).numero, /-0002$/, 'aucun numéro perdu');
});

test('bug 10 : un numéro pris dont l\'écriture échoue est resservi en premier, même si la réponse s\'est perdue', async () => {
  const s = db.store();
  const [a, b, c] = [await libre(100), await libre(200), await libre(300)];
  const docUpdate = s.docUpdate.bind(s);
  s.docUpdate = async () => { throw new Error('coupure'); };
  await assert.rejects(emettre(a.id), /coupure/);
  s.docUpdate = docUpdate;
  assert.match((await emettre(b.id)).numero, /^F-\d{4}-0001$/);
  // Écrit, mais la réponse n'est jamais revenue : le numéro est bien pris, on passe au suivant sans doublon.
  s.docUpdate = async (...x) => { await docUpdate(...x); throw new Error('réponse perdue'); };
  await assert.rejects(emettre(a.id), /réponse perdue/);
  s.docUpdate = docUpdate;
  assert.match((await gestion.getDocument(a.id)).numero, /-0002$/);
  assert.match((await emettre(c.id)).numero, /-0003$/);
});

test('bug 2 : deux clics sur « Facture de solde » ne créent qu\'un solde par personne', async () => {
  const { id } = await signe([L(1000)]);
  for (const f of await factures(id)) await emettre(f.id);
  ralentir();
  const r = await Promise.allSettled([call('POST', `/gestion/devis/${id}/solde`), call('POST', `/gestion/devis/${id}/solde`)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.deepEqual((await factures(id, (f) => f.kind === 'solde')).map((f) => f.montant), [350, 350]);
});

test('bug 3 : le devis préparé par Awa est partagé, son objet est neutre et ses conseils restent entre nous', async () => {
  await db.setState('comptes', { list: [{ id: 'cpt1', nom: 'Garage Essai', statut: 'pret', client_id: client.id, analyse: { premier_pas: 'Proposer le site : il hésite sur le prix', pistes: [{ offre: 'Site vitrine', prix: 900, mode: 'unique' }] } }] });
  const d = await call('POST', '/comptes/cpt1/devis');
  assert.equal(d.lignes[0].prestataire, 'partage');
  assert.doesNotMatch(`${d.objet} ${d.notes}`, /hésite|Awa/);
  assert.match(d.note_interne, /hésite sur le prix/);
  const s = await call('POST', `/gestion/devis/${d.id}/send`, { baseUrl: QG });
  const pub = JSON.stringify(await call('GET', `/public/doc/${s.lien.split('/').pop()}`));
  assert.doesNotMatch(pub, /hésite|Awa|note_interne/);
  assert.doesNotMatch(mailer.sentForTests.at(-1).text, /hésite|Awa/);
  // Ancien brouillon d'Awa, avec sa note dans les remarques : elle ne sort plus.
  const vieux = await envoyer([L(100)], { notes: "Préparé par Awa à partir de l'analyse du compte : vérifie les prix avant envoi." });
  assert.doesNotMatch(JSON.stringify(await call('GET', `/public/doc/${vieux.token}`)), /Awa/);
});

test('bug 3 : un devis en brouillon se modifie et se supprime', async () => {
  const d = await call('POST', '/gestion/devis', { client_id: client.id, lignes: [L(100)] });
  const m = await call('PATCH', `/gestion/devis/${d.id}`, { ...d, lignes: [L(250)], note_interne: 'rappeler mardi' });
  assert.equal(m.total_unique, 250);
  assert.equal(m.note_interne, 'rappeler mardi');
  await call('DELETE', `/gestion/documents/${d.id}`);
  assert.equal((await call('GET', '/gestion/documents')).length, 0);
});

test('bug 4 : corriger la fiche client ne change ni la facture émise, ni le contrat signé, ni le devis envoyé', async () => {
  const { id, token } = await signe([L(1000, { prestataire: 'principal' })]);
  const f = await emettre((await factures(id))[0].id);
  await call('PATCH', `/gestion/clients/${client.id}`, { nom: 'Autre Nom SARL', adresse: '9 rue Neuve, 75000 Paris', siren: '999999999', email: 'autre@boulangerie-essai.test' });
  const pub = await call('GET', `/public/doc/${f.lien.split('/').pop()}`);
  assert.deepEqual([pub.client.nom, pub.client.siren], ['Boulangerie Essai', '333333333']);
  const contrat = (await gestion.listDocuments({ type: 'contrat' }))[0];
  assert.equal((await call('GET', `/gestion/documents/${contrat.id}`)).client.adresse, '3 place du Marché, 27200 Vernon');
  assert.equal((await call('GET', `/public/doc/${token}`)).client.nom, 'Boulangerie Essai');
  assert.equal((await call('GET', '/gestion/documents?type=facture'))[0].client.nom, 'Boulangerie Essai');
});

test('anciens documents sans les nouveaux champs : ils s\'affichent avec la fiche et les réglages actuels', async () => {
  const s = db.store();
  const vieux = await s.docInsert({ type: 'facture', kind: 'libre', statut: 'emise', numero: 'F-2025-0001', token: 'v'.repeat(32), client_id: client.id, lignes: [{ libelle: 'Formation', quantite: 1, prix: 100, total: 100, mode: 'unique' }], montant: 100, date_doc: '2025-05-02', echeance: '2025-06-01' });
  const pub = await call('GET', `/public/doc/${'v'.repeat(32)}`);
  assert.equal(pub.client.nom, 'Boulangerie Essai');
  assert.equal(pub.emetteur.nom, 'Alice Martin');
  assert.equal((await call('GET', `/gestion/documents/${vieux.id}`)).statut_affiche, 'en_retard');
  // Un devis envoyé avant le gel des conditions se signe toujours.
  await s.docInsert({ type: 'devis', statut: 'envoye', numero: 'D-2025-0001', token: 'w'.repeat(32), client_id: client.id, lignes: [{ libelle: 'Site', quantite: 1, prix: 500, total: 500, mode: 'unique' }], total_unique: 500, total_mensuel: 0, montant: 500, acompte_pct: 30, objet: 'Site', date_doc: '2025-05-02' });
  const v = await call('GET', `/public/doc/${'w'.repeat(32)}`);
  assert.ok(v.articles.length > 5);
  assert.match((await signer('w'.repeat(32), { version: v.version })).contrat, /^C-/);
});

test('montant d\'une facture issue d\'un devis signé : il ne se modifie pas, même en brouillon', async () => {
  const { id } = await signe([L(1000, { prestataire: 'principal' })]);
  const [f] = await factures(id);
  await assert.rejects(call('PATCH', `/gestion/factures/${f.id}`, { lignes: [L(9)] }), /suit le devis signé/);
  assert.equal((await gestion.getDocument(f.id)).montant, 300);
});

test('bug 5 : pas de solde tant que l\'acompte est en brouillon ; supprimé, le solde vaut tout le devis', async () => {
  const { id } = await signe([L(1000, { prestataire: 'principal' })]);
  await assert.rejects(call('POST', `/gestion/devis/${id}/solde`), /acompte est encore en brouillon/);
  await call('DELETE', `/gestion/documents/${(await factures(id))[0].id}`);
  assert.equal((await call('POST', `/gestion/devis/${id}/solde`)).montant, 1000);
});

test('bug 5 : projet livré avant l\'émission de l\'acompte, le solde se prépare tout seul ensuite et cite l\'acompte', async () => {
  const { id } = await signe([L(1000)]);
  const etat = await db.getState('projets');
  await db.setState('projets', { list: etat.list.map((x) => ({ ...x, statut: 'a_relire' })) });
  const out = await projets.livrer(etat.list[0].id);
  assert.match(out.fait.join(), /dès que l'acompte sera émis/);
  const [a, b] = await factures(id);
  const fa = await emettre(a.id);
  assert.equal((await factures(id, (f) => f.kind === 'solde')).length, 0, "l'autre acompte n'est pas encore émis");
  await emettre(b.id);
  const soldes = await factures(id, (f) => f.kind === 'solde');
  assert.deepEqual(soldes.map((f) => f.montant), [350, 350]);
  assert.match(soldes[0].lignes.at(-1).libelle, new RegExp(`^Acompte déjà facturé \\(facture ${fa.numero} du \\d{2}/\\d{2}/\\d{4}\\)$`));
  assert.equal(soldes[0].prestation.achevee_le, gestion.aujourdhui());
});

test('bug 6 : e-mail en panne, la facture est émise, l\'erreur se voit et le renvoi garde le numéro', async () => {
  const f = await libre(100);
  const r = await sansBoite(() => emettre(f.id));
  assert.match(r.numero, /-0001$/);
  assert.equal(r.envoye, false);
  assert.ok(r.erreur_envoi);
  assert.equal((await gestion.getDocument(f.id)).envoi.statut, 'erreur');
  assert.equal(mailer.sentForTests.length, 0);
  // Inès réessaie seule à sa ronde.
  await ines.surveillerGestion({ baseUrl: QG });
  assert.match(mailer.sentForTests.at(-1).subject, /^Facture F-\d{4}-0001/);
  assert.equal((await gestion.getDocument(f.id)).envoi.statut, 'envoye');
  // Et « Renvoyer la facture » marche à tout moment.
  await call('POST', `/gestion/factures/${f.id}/renvoyer`, { baseUrl: QG });
  assert.match(mailer.sentForTests.at(-1).text, /Voici à nouveau votre facture F-\d{4}-0001/);
});

test('bug 6 : après trois essais ratés, Inès pose la question', async () => {
  const f = await libre(100);
  await sansBoite(async () => { await emettre(f.id); for (let i = 0; i < 3; i += 1) await ines.surveillerGestion({ baseUrl: QG }); });
  const q = (await ines.questionsOuvertes()).find((x) => x.type === 'facture');
  assert.match(q.titre, /n'est peut-être pas arrivée/);
  await call('POST', `/ines/questions/${q.id}`, { choix: 'renvoyer', baseUrl: QG });
  assert.equal((await gestion.getDocument(f.id)).envoi.statut, 'envoye');
});

test('bug 7 : une facture d\'abonnement bloquée est signalée, puis part dès que la fiche est corrigée', async () => {
  const { id } = await signe([L(100, { prestataire: 'principal' }), ABO(40, { prestataire: 'principal' })]);
  await call('POST', `/gestion/devis/${id}/abonnement`, { actif: true, debut: `${gestion.aujourdhui().slice(0, 7)}-01` });
  await call('PATCH', `/gestion/clients/${client.id}`, { ...client, adresse: '' });
  const [f] = await gestion.facturationMensuelle({ baseUrl: QG });
  assert.equal(f.statut, 'brouillon');
  await ines.surveillerGestion({ baseUrl: QG });
  const q = (await ines.questionsOuvertes()).find((x) => x.type === 'facture');
  assert.match(q.detail, /adresse du client est obligatoire/);
  await call('PATCH', `/gestion/clients/${client.id}`, client);
  const reprise = await gestion.facturationMensuelle({ baseUrl: QG });
  assert.deepEqual(reprise.map((x) => [x.id, x.statut]), [[f.id, 'emise']]);
  assert.match(mailer.sentForTests.at(-1).subject, /^Facture /);
  assert.equal((await gestion.facturationMensuelle({ baseUrl: QG })).length, 0);
});

test('bug 8 : marque commune effacée, tout continue de marcher sous ton nom', async () => {
  await call('PATCH', '/gestion/settings', { marque: '' });
  const { token } = await envoyer([L(1000)]);
  assert.ok((await call('GET', `/public/doc/${token}`)).articles.length > 5);
  assert.match(mailer.sentForTests.at(-1).text, /Alice Martin EI/);
});

test('bug 9 : signature coupée avant le contrat, Inès la termine ; deux signatures en même temps n\'en font qu\'une', async () => {
  const { id, token } = await envoyer([L(1000)]);
  const s = db.store();
  const docInsert = s.docInsert.bind(s);
  s.docInsert = async () => { throw new Error('coupure'); };
  assert.equal((await signer(token)).ok, true, 'la signature du client est gardée');
  s.docInsert = docInsert;
  assert.equal((await gestion.getDocument(id)).statut, 'signe');
  await s.docUpdate(id, { signe_client: { ...(await gestion.getDocument(id)).signe_client, signe_le: jours(0.1) } });
  await ines.surveillerGestion({ baseUrl: QG });
  const lies = await gestion.listDocuments({ devis_id: id });
  assert.deepEqual([lies.filter((d) => d.type === 'contrat').length, lies.filter((d) => d.kind === 'acompte').length], [1, 2]);
  assert.match(lies.find((d) => d.type === 'contrat').numero, /-0001$/);
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal((await gestion.listDocuments({ devis_id: id })).length, 3, 'rien de refait à la ronde suivante');

  const d2 = await envoyer([L(500)]);
  ralentir();
  const r = await Promise.allSettled([signer(d2.token), signer(d2.token)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const l2 = await gestion.listDocuments({ devis_id: d2.id });
  assert.deepEqual([l2.filter((d) => d.type === 'contrat').length, l2.filter((d) => d.kind === 'acompte').length], [1, 2]);
});

test('bug 11 : tous les mois dus sont facturés, y compris le premier (mise en service un 1er) et un mois manqué', async () => {
  const { id } = await signe([ABO(40, { prestataire: 'principal' })]);
  await db.store().docUpdate(id, { abonnement: { actif: true, debut: '2026-10-01', montant: 40 } });
  const a = await gestion.facturationMensuelle({ baseUrl: QG, now: new Date('2026-12-01T09:00:00Z') });
  assert.deepEqual(a.map((f) => [f.periode, f.statut]), [['2026-10', 'brouillon'], ['2026-11', 'brouillon'], ['2026-12', 'emise']]);
  assert.deepEqual(a[2].prestation, { du: '2026-12-01', au: '2026-12-31' });
  // Mise en service après le 1er : le mois suivant.
  assert.equal(gestion.premierMois('2026-10-02'), '2026-11');
  assert.equal(gestion.premierMois('2026-12-31'), '2027-01');
  const art = gestion.articlesContrat(await gestion.getDocument(id), await gestion.gestionSettings()).find((x) => x.titre === 'Prix et paiement').paras.join(' ');
  assert.match(art, /à compter du mois de la mise en service \(du mois suivant si la mise en service a lieu après le 1er du mois\)/);
});

test('bug 11 : un mois oublié ne part pas tout seul, Inès demande', async () => {
  const { id } = await signe([ABO(40, { prestataire: 'principal' })]);
  const mois = gestion.aujourdhui().slice(0, 7);
  const avant = new Date(Date.UTC(+mois.slice(0, 4), +mois.slice(5) - 2, 1)).toISOString().slice(0, 7);
  await db.store().docUpdate(id, { abonnement: { actif: true, debut: `${avant}-01`, montant: 40 } });
  const [vieux, courant] = await gestion.facturationMensuelle({ baseUrl: QG });
  assert.deepEqual([vieux.statut, courant.statut], ['brouillon', 'emise']);
  await ines.surveillerGestion({ baseUrl: QG });
  const qs = (await ines.questionsOuvertes()).filter((x) => x.type === 'facture');
  assert.equal(qs.length, 1);
  assert.match(qs[0].titre, /^Mois pas encore facturé : Boulangerie Essai/);
  await call('POST', `/ines/questions/${qs[0].id}`, { choix: 'emettre', baseUrl: QG });
  assert.equal((await gestion.getDocument(vieux.id)).statut, 'emise');
});

test('bug 12 : un brouillon d\'abonnement supprimé n\'est pas refait le lendemain', async () => {
  const { id } = await signe([ABO(40, { prestataire: 'principal' })]);
  await call('PATCH', '/gestion/settings', { facturationAuto: false });
  await call('POST', `/gestion/devis/${id}/abonnement`, { actif: true, debut: '2026-11-15' });
  const now = new Date('2026-12-02T09:00:00Z');
  const [f] = await gestion.facturationMensuelle({ now });
  await call('DELETE', `/gestion/documents/${f.id}`);
  assert.equal((await gestion.facturationMensuelle({ now })).length, 0);
});

test('abonnement : arrêt avec préavis, puis reprise sans facturer les mois d\'arrêt', async () => {
  const { id } = await signe([ABO(40, { prestataire: 'principal' })]);
  await db.store().docUpdate(id, { abonnement: { actif: true, debut: '2026-11-01', montant: 40 } });
  const dans40j = new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10);
  const arret = await call('POST', `/gestion/devis/${id}/abonnement`, { actif: false, fin: dans40j });
  assert.equal(arret.abonnement.actif, true, 'actif jusqu\'à la fin du préavis');
  assert.deepEqual(gestion.moisDus({ debut: '2026-11-01', fin: '2027-01-10' }, '2027-04'), ['2026-11', '2026-12', '2027-01']);
  assert.equal((await call('POST', `/gestion/devis/${id}/abonnement`, { actif: false })).abonnement.actif, false);
  assert.equal((await call('POST', `/gestion/devis/${id}/abonnement`, { actif: true })).abonnement.debut, gestion.aujourdhui());
});

test('bug 13 : devis expiré, la relance est refusée, Inès propose de le renvoyer et la date est repoussée', async () => {
  const { id, token } = await envoyer([L(1000)]);
  await db.store().docUpdate(id, { expire_le: '2026-01-31', envoye_at: jours(40) });
  mailer.sentForTests.length = 0;
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal(mailer.sentForTests.filter((m) => /devis/i.test(m.subject) && m.to[0].address === client.email).length, 0, 'pas de relance vers une page expirée');
  await assert.rejects(gestion.relancerDevis(id, { baseUrl: QG }), /expiré/);
  assert.equal((await call('GET', `/gestion/documents/${id}`)).statut_affiche, 'expire');
  const q = (await ines.questionsOuvertes()).find((x) => x.type === 'devis');
  assert.match(q.titre, /a expiré : je le renvoie/);
  await call('POST', `/ines/questions/${q.id}`, { choix: 'renvoyer', baseUrl: QG });
  assert.ok((await gestion.getDocument(id)).expire_le > gestion.aujourdhui());
  assert.match((await signer(token)).contrat, /^C-/);
});

test('bug 14 : le contrat signé est celui qui a été lu, même si les réglages changent entre-temps', async () => {
  const { id, token } = await envoyer([L(1000, { prestataire: 'principal' })]);
  const lu = await call('GET', `/public/doc/${token}`);
  await call('PATCH', '/gestion/settings', { delaiPaiement: 10, emetteur: { adresse: '7 rue Changée, 27200 Vernon' } });
  await signer(token, { version: lu.version });
  const contrat = (await gestion.listDocuments({ type: 'contrat' }))[0];
  assert.deepEqual(contrat.articles, lu.articles);
  assert.match(JSON.stringify(contrat.articles), /sous 30 jours/);
  assert.equal(contrat.emetteur.emetteur.adresse, '1 rue Haute, 27200 Vernon');
  // La facture suit le délai du contrat signé, pas le nouveau réglage.
  const f = await emettre((await factures(id))[0].id);
  assert.equal((new Date(f.echeance) - new Date(f.date_doc)) / 86400_000, 30);
});

test('bug 14 : devis renvoyé pendant que le client lisait l\'ancienne version, on lui demande de relire', async () => {
  const { id, token } = await envoyer([L(1000)]);
  const lu = await call('GET', `/public/doc/${token}`);
  await call('PATCH', '/gestion/settings', { delaiPaiement: 10 });
  await call('POST', `/gestion/devis/${id}/send`, { baseUrl: QG });
  await assert.rejects(signer(token, { version: lu.version }), /rechargez la page/);
  const relu = await call('GET', `/public/doc/${token}`);
  assert.match((await signer(token, { version: relu.version })).contrat, /^C-/);
});

test('bug 15 : prix à trois décimales refusé, total calculé sur le prix affiché', async () => {
  await assert.rejects(call('POST', '/gestion/devis', { client_id: client.id, lignes: [L(33.333, { quantite: 3 })] }), /plus de deux décimales/);
  await assert.rejects(libre(0.125), /plus de deux décimales/);
  assert.equal(gestion.totaux([L(33.333, { quantite: 3 })]).unique, 99.99);
  assert.equal((await call('POST', '/gestion/devis', { client_id: client.id, lignes: [L(19.99, { quantite: 3 })] })).total_unique, 59.97);
});

test('bug 16 : date et moyen de paiement réels, contrôlés, et paiement annulable', async () => {
  const f = await emettre((await libre(100)).id);
  const payer = (b) => call('POST', `/gestion/factures/${f.id}/paid`, b);
  await assert.rejects(payer({ date: '2099-01-01', mode: 'virement' }), /futur/);
  await assert.rejects(payer({ date: 'hier' }), /pas valable/);
  await assert.rejects(payer({ date: '2026-02-30' }), /pas valable/);
  await assert.rejects(payer({ mode: 'troc' }), /inconnu/);
  const p = await payer({ date: '2026-12-02', mode: 'cheque' });
  assert.deepEqual([p.statut, p.paye_le, p.mode_paiement], ['payee', '2026-12-02', 'cheque']);
  await assert.rejects(payer({}), /déjà marquée payée/);
  const n = await call('POST', `/gestion/factures/${f.id}/impayee`);
  assert.deepEqual([n.statut, n.paye_le], ['emise', null]);
});

test('bug 17 : une facture libre peut être faite au nom de l\'associé', async () => {
  const f = await emettre((await libre(100, { prestataire: 'cotraitant' })).id);
  assert.match(f.numero, /^F-BD-\d{4}-0001$/);
  assert.equal(f.emetteur.emetteur.nom, 'Bruno Durand');
});

test('bug 18 : la mention EI ne s\'efface pas et le contrôle dit ce qui manque avant d\'émettre', async () => {
  const g = await call('PATCH', '/gestion/settings', { emetteur: { mention: '' }, cotraitant: { mention: ' ' } });
  assert.deepEqual([g.emetteur.mention, g.cotraitant.mention], ['EI', 'EI']);
  await call('PATCH', `/gestion/clients/${client.id}`, { ...client, siren: '', adresse: '' });
  const f = await libre(100);
  const { controle } = await call('GET', `/gestion/documents/${f.id}`);
  assert.match(controle.bloquants.join(), /adresse du client/);
  assert.match(controle.conseils.join(), /SIREN du client manque : il sera obligatoire le 01\/09\/2027/);
  await call('PATCH', `/gestion/clients/${client.id}`, { ...client, siren: '', particulier: true });
  assert.doesNotMatch((await call('GET', `/gestion/documents/${f.id}`)).controle.conseils.join(), /SIREN/);
});

test('bug 19 : un avoir annule la facture, garde les deux numéros et arrête les rappels', async () => {
  const f = await emettre((await libre(100, { prestataire: 'cotraitant', lignes: [L(100, { quantite: 2 })] })).id);
  await db.store().docUpdate(f.id, { echeance: '2026-01-31' });
  const token = f.lien.split('/').pop();
  ralentir();
  const r = await Promise.allSettled([1, 2].map(() => call('POST', `/gestion/factures/${f.id}/avoir`, { motif: 'Erreur de client', baseUrl: QG })));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1, 'un seul avoir');
  const a = r.find((x) => x.status === 'fulfilled').value;
  assert.match(a.numero, /^A-BD-\d{4}-0001$/);
  assert.equal(a.montant, -200);
  assert.match(mailer.sentForTests.at(-1).text, new RegExp(`annule la facture ${f.numero}`));
  assert.equal((await call('GET', `/public/doc/${token}`)).document.avoir.numero, a.numero, 'la facture annulée reste consultable');
  const pub = await call('GET', `/public/doc/${a.lien.split('/').pop()}`);
  assert.equal(pub.document.annule.numero, f.numero);
  mailer.sentForTests.length = 0;
  await ines.surveillerGestion({ baseUrl: QG });
  assert.equal(mailer.sentForTests.length, 0, 'plus de rappel');
  const dash = await call('GET', '/gestion/dashboard');
  assert.deepEqual([dash.nbRetard, dash.enAttente, dash.aRembourser], [0, 0, 0]);
  assert.deepEqual((await call('GET', '/gestion/documents')).map((d) => d.numero).sort(), [a.numero, f.numero]);
  await assert.rejects(call('POST', `/gestion/factures/${f.id}/paid`, {}), /Seule une facture émise/);
  await assert.rejects(call('DELETE', `/gestion/documents/${f.id}`), /brouillon/);
  // Elle se refait ensuite, corrigée, sous un nouveau numéro.
  const n = await call('POST', `/gestion/factures/${f.id}/refaire`);
  assert.deepEqual([n.statut, n.montant, n.prestataire], ['brouillon', 200, 'cotraitant']);
  const c = await call('PATCH', `/gestion/factures/${n.id}`, { lignes: [L(150)], prestation_le: '2026-12-01' });
  assert.deepEqual([c.montant, c.prestation.achevee_le], [150, '2026-12-01']);
  await emettre(n.id);
  await assert.rejects(call('PATCH', `/gestion/factures/${n.id}`, { lignes: [L(1)] }), /ne se modifie plus/);
});

test('bug 19 : avoir d\'une facture déjà payée, à rembourser ; acompte déduit d\'un solde protégé', async () => {
  const { id } = await signe([L(1000, { prestataire: 'principal' })]);
  const ac = await emettre((await factures(id))[0].id);
  const solde = await emettre((await call('POST', `/gestion/devis/${id}/solde`)).id);
  await assert.rejects(call('POST', `/gestion/factures/${ac.id}/avoir`, {}), /déduit cet acompte/);
  await call('POST', `/gestion/factures/${solde.id}/paid`, { mode: 'virement' });
  const a = await call('POST', `/gestion/factures/${solde.id}/avoir`, { baseUrl: QG });
  assert.equal(a.a_rembourser, true);
  const d1 = await call('GET', '/gestion/dashboard');
  assert.deepEqual([d1.aRembourser, d1.encaisseAnnee], [700, 700], "l'argent est bien entré, il reste à le rendre");
  await call('POST', `/gestion/factures/${a.id}/paid`, { mode: 'virement' });
  const d2 = await call('GET', '/gestion/dashboard');
  assert.deepEqual([d2.aRembourser, d2.encaisseAnnee], [0, 0]);
  // Après l'avoir, le solde peut être refait.
  assert.equal((await call('POST', `/gestion/devis/${id}/solde`)).montant, 700);
});

test('faibles : acompte du contrat égal à la somme des factures, au centime', async () => {
  const { id, token } = await envoyer([L(4624.1)]);
  const pub = await call('GET', `/public/doc/${token}`);
  await signer(token);
  const somme = Math.round((await factures(id)).reduce((t, f) => t + f.montant, 0) * 100) / 100;
  assert.equal(somme, 1387.24, 'un centime de plus que 30 % du total : chaque part est arrondie');
  assert.equal(pub.acompte_montant, somme);
  assert.ok(JSON.stringify(pub.articles).includes(gestion.euro(somme)));
});

test('faibles : acompte de 100 %, la facture définitive à 0 € s\'émet et n\'est pas à payer', async () => {
  const { id } = await signe([L(800, { prestataire: 'principal' })], { acompte_pct: 100 });
  await emettre((await factures(id))[0].id);
  const s = await emettre((await call('POST', `/gestion/devis/${id}/solde`)).id);
  assert.deepEqual([s.montant, s.statut], [0, 'payee']);
  assert.match(mailer.sentForTests.at(-1).text, /vous n'avez rien à payer/);
});

test('faibles : délai de paiement à 0 = à réception', async () => {
  assert.equal((await call('PATCH', '/gestion/settings', { delaiPaiement: 0 })).delaiPaiement, 0);
  assert.equal((await call('PATCH', '/gestion/settings', { delaiPaiement: '' })).delaiPaiement, 30);
  await call('PATCH', '/gestion/settings', { delaiPaiement: 0 });
  const f = await emettre((await libre(100)).id);
  assert.equal(f.echeance, f.date_doc);
  assert.match(mailer.sentForTests.at(-1).text, /à régler dès réception/);
});

test('faibles : l\'adresse IP du signataire ne sort pas, et le client reçoit le lien de son contrat', async () => {
  const { token } = await envoyer([L(1000)]);
  const r = await signer(token, {}, { ip: '203.0.113.9', userAgent: 'NavigateurEssai' });
  const contrat = await call('GET', `/public${r.lien}`);
  assert.equal(contrat.document.signe_client.nom, 'Claire Essai');
  for (const x of [contrat, await call('GET', `/public/doc/${token}`)]) assert.doesNotMatch(JSON.stringify(x), /203\.0\.113\.9|NavigateurEssai|user_agent/);
  const mail = mailer.sentForTests.at(-1);
  assert.match(mail.subject, /signé, merci/);
  assert.ok(mail.text.includes(`${QG}${r.lien}`));
});

test('fiche prospect : « Devis envoyé » à l\'envoi, « Signé » à la signature, jamais en arrière', async () => {
  const p = await db.addProspect({ nom: 'Garage Essai', email: 'contact@garage-essai.test', adresse: '4 rue du Pont, 76000 Rouen', statut: 'repondu', a_repondu: true });
  client = await call('POST', `/gestion/clients/from-prospect/${p.id}`);
  const { token } = await envoyer([L(1000)]);
  assert.equal((await db.getProspect(p.id)).statut, 'devis');
  await signer(token);
  assert.equal((await db.getProspect(p.id)).statut, 'signe');
  await envoyer([L(200)]);
  assert.equal((await db.getProspect(p.id)).statut, 'signe', 'un second devis ne fait pas reculer un client signé');
  await db.updateProspect(p.id, { statut: 'stop' });
  await envoyer([L(300)]);
  assert.equal((await db.getProspect(p.id)).statut, 'stop');
});

test('devis fait par l\'associé seul : c\'est lui l\'émetteur, pas toi', async () => {
  const { token } = await envoyer([L(400, { prestataire: 'cotraitant' })]);
  assert.equal((await call('GET', `/public/doc/${token}`)).emetteur.nom, 'Bruno Durand');
  assert.match(mailer.sentForTests.at(-1).text, /Bruno Durand EI · Marque Essai/);
});

test('mention de TVA : elle suit la date du document, jamais la date du jour', async () => {
  const { mentionTva } = await import('./fiscal.js');
  assert.equal(mentionTva('2026-12-31'), 'TVA non applicable, article 293 B du CGI');
  assert.equal(mentionTva('2027-01-01'), 'TVA non applicable, article L. 233-3 du code des impositions sur les biens et services');
  const s = db.store();
  const doc = (type, token, date_doc) => s.docInsert({ type, statut: type === 'facture' ? 'emise' : 'signe', kind: 'libre', numero: `X-${token[0]}`, token, client_id: client.id, lignes: [{ libelle: 'Formation', quantite: 1, prix: 100, total: 100, mode: 'unique' }], montant: 100, total_unique: 100, total_mensuel: 0, date_doc });
  for (const type of ['facture', 'devis', 'contrat']) {
    for (const [date, attendu] of [['2026-12-31', /293 B du CGI/], ['2027-01-01', /L\. 233-3 du code des impositions/]]) {
      const token = `${type}${date}`.padEnd(32, 'z');
      const d = await doc(type, token, date);
      const pub = await call('GET', `/public/doc/${token}`);
      assert.match(pub.mention_tva, attendu, `${type} du ${date}, page du client`);
      assert.match((await call('GET', `/gestion/documents/${d.id}`)).mention_tva, attendu, `${type} du ${date}, onglet Gestion`);
      if (type === 'devis') assert.match(JSON.stringify(pub.articles), attendu, 'et dans les conditions du contrat');
    }
  }
});

test('date de Paris : après minuit en France, le document porte le jour même', async () => {
  const { jourParis } = await import('./fiscal.js');
  assert.equal(jourParis(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
  assert.equal(jourParis(new Date('2027-06-30T22:30:00Z')), '2027-07-01');
});
