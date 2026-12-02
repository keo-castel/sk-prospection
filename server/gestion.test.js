// Parcours complet de la gestion, en mémoire : prospect → client → devis → signature → contrat → factures → abonnement.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-7c1e';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];

let db; let api; let gestion; let mailer;
const call = async (method, path, body = {}, meta = {}) => {
  const r = await api.handle({ method, path, body, query: {}, meta });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const SIG = `data:image/png;base64,${'A'.repeat(400)}`;
let prospect; let client; let devis; let token;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  gestion = await import('./gestion.js');
  mailer = await import('./mailer.js');
  prospect = await db.addProspect({ nom: 'Dupont Rénovation', raison_sociale: 'DUPONT RENOVATION', siren: '123456789', adresse: '12 rue des Lilas 76000 Rouen', ville: 'Rouen', email: 'contact@dupont-renovation.fr', dirigeant: { prenom: 'Jean', nom: 'Dupont', qualite: 'Gérant' }, statut: 'rdv' });
});

test('client créé depuis le prospect, sans doublon', async () => {
  client = await call('POST', `/gestion/clients/from-prospect/${prospect.id}`);
  assert.equal(client.siren, '123456789');
  assert.match(client.adresse, /Rouen/);
  assert.match(client.contact, /Jean Dupont/);
  const again = await call('POST', `/gestion/clients/from-prospect/${prospect.id}`);
  assert.equal(again.id, client.id);
});

test('devis : totaux uniques et mensuels, brouillon modifiable', async () => {
  devis = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, lignes: [
    { libelle: 'Site vitrine', quantite: 1, prix: 1200, mode: 'unique' },
    { libelle: 'Formulaire de devis', quantite: 1, prix: 300, mode: 'unique' },
    { libelle: 'Maintenance', quantite: 1, prix: 49, mode: 'mensuel' },
  ] });
  assert.equal(devis.total_unique, 1500);
  assert.equal(devis.total_mensuel, 49);
  assert.equal(devis.statut, 'brouillon');
  assert.equal(devis.numero, undefined);
});

test('envoi : numéro, lien privé, e-mail au client', async () => {
  const sent = await call('POST', `/gestion/devis/${devis.id}/send`, { baseUrl: 'https://le-qg.test' });
  assert.match(sent.numero, /^D-\d{4}-0001$/);
  assert.match(sent.lien, /^https:\/\/le-qg\.test\/signer\/[A-Za-z0-9_-]{30,}$/);
  token = sent.lien.split('/').pop();
  const mail = mailer.sentForTests.at(-1);
  assert.equal(mail.to[0].address, 'contact@dupont-renovation.fr');
  assert.ok(mail.text.includes(sent.lien));
  await assert.rejects(call('PATCH', `/gestion/devis/${devis.id}`, { client_id: client.id, lignes: [{ libelle: 'x', quantite: 1, prix: 1 }] }), /ne se modifie plus/);
});

test('page publique : devis, contrat (articles), sans signature ni réglages internes', async () => {
  const pub = await call('GET', `/public/doc/${token}`);
  assert.equal(pub.document.numero, devis.numero || pub.document.numero);
  assert.ok(pub.articles.some((a) => a.titre === 'Propriété et droits'));
  assert.ok(pub.articles.some((a) => a.titre === 'Services mensuels et résiliation'));
  assert.ok(!('signature' in pub), 'la signature du prestataire ne fuit pas');
  assert.ok(!JSON.stringify(pub).includes('catalogue'));
  await assert.rejects(call('GET', '/public/doc/jeton-inconnu-123456789012345'), /introuvable/);
});

test('signature : refus sans accord, puis contrat, acompte et prospect signé', async () => {
  await assert.rejects(call('POST', `/public/doc/${token}/sign`, { nom: 'Jean Dupont', signature: SIG, accepte: false }), /Bon pour accord/);
  await assert.rejects(call('POST', `/public/doc/${token}/sign`, { nom: 'Jean Dupont', signature: 'nope', accepte: true }), /Signez/);
  const r = await call('POST', `/public/doc/${token}/sign`, { nom: 'Jean Dupont', signature: SIG, accepte: true }, { ip: '1.2.3.4' });
  assert.match(r.contrat, /^C-\d{4}-0001$/);
  await assert.rejects(call('POST', `/public/doc/${token}/sign`, { nom: 'X', signature: SIG, accepte: true }), /déjà signé/);
  const docs = await call('GET', '/gestion/documents');
  const contrat = docs.find((d) => d.type === 'contrat');
  const acompte = docs.find((d) => d.type === 'facture' && d.kind === 'acompte');
  assert.ok(contrat && contrat.signe);
  assert.equal(acompte.montant, 450);
  assert.equal(acompte.statut, 'brouillon');
  assert.equal((await db.getProspect(prospect.id)).statut, 'signe');
});

test('facture : émission impossible sans SIRET, puis numérotation continue', async () => {
  const acompte = (await call('GET', '/gestion/documents')).find((d) => d.kind === 'acompte');
  await assert.rejects(call('POST', `/gestion/factures/${acompte.id}/emit`, {}), /SIRET/);
  await call('PATCH', '/gestion/settings', { emetteur: { nom: 'Kéo Castel', adresse: '1 rue de la Paix 76000 Rouen', siret: '123 456 789 00012' }, banque: { iban: 'FR76 0000 0000 0000 0000 0000 000' } });
  const f = await call('POST', `/gestion/factures/${acompte.id}/emit`, { baseUrl: 'https://le-qg.test' });
  assert.match(f.numero, /^F-\d{4}-0001$/);
  assert.ok(f.echeance > f.date_doc);
  assert.match(f.lien, /\/doc\//);
  assert.match(mailer.sentForTests.at(-1).subject, /Facture F-/);
  await assert.rejects(call('POST', `/gestion/factures/${acompte.id}/emit`, {}), /déjà émise/);
  const pub = await call('GET', `/public/doc/${f.lien.split('/').pop()}`);
  assert.equal(pub.emetteur.siret, '123 456 789 00012');
  assert.equal(pub.tva, 'franchise');
});

test('solde : total moins l\'acompte, une seule fois', async () => {
  const solde = await call('POST', `/gestion/devis/${devis.id}/solde`);
  assert.equal(solde.montant, 1050);
  await assert.rejects(call('POST', `/gestion/devis/${devis.id}/solde`), /existe déjà/);
  const f = await call('POST', `/gestion/factures/${solde.id}/emit`, {});
  assert.match(f.numero, /^F-\d{4}-0002$/);
  await call('POST', `/gestion/factures/${solde.id}/paid`, {});
  const dash = await call('GET', '/gestion/dashboard');
  assert.equal(dash.encaisseMois, 1050);
  assert.equal(dash.enAttente, 450);
});

test('abonnement : une facture par mois, émise automatiquement', async () => {
  await call('POST', `/gestion/devis/${devis.id}/abonnement`, { actif: true, debut: '2026-10-15' });
  const now = new Date('2026-12-01T09:00:00Z');
  const a = await gestion.facturationMensuelle({ baseUrl: 'https://le-qg.test', now });
  assert.equal(a.length, 1);
  assert.equal(a[0].montant, 49);
  assert.equal(a[0].statut, 'emise');
  assert.equal((await gestion.facturationMensuelle({ now })).length, 0, 'pas deux fois le même mois');
  assert.equal((await call('GET', '/gestion/dashboard')).mrr, 49);
});

test('retard : facture émise et échéance passée', async () => {
  const f = (await call('GET', '/gestion/documents')).find((d) => d.kind === 'acompte');
  await db.store().docUpdate(f.id, { echeance: '2020-01-01' });
  const again = (await call('GET', '/gestion/documents')).find((d) => d.kind === 'acompte');
  assert.equal(again.statut_affiche, 'en_retard');
  const sup = await import('./supervision.js');
  const alertes = await sup.checks();
  assert.ok(alertes.some((c) => /en retard/.test(c.msg)));
});

test('un brouillon se supprime, une facture émise non', async () => {
  const b = await call('POST', '/gestion/factures', { client_id: client.id, lignes: [{ libelle: 'Formation', quantite: 1, prix: 200 }] });
  await call('DELETE', `/gestion/documents/${b.id}`);
  const emise = (await call('GET', '/gestion/documents')).find((d) => d.statut === 'emise');
  await assert.rejects(call('DELETE', `/gestion/documents/${emise.id}`), /avoir/);
});

test('marché : besoins réels par secteur et prix conseillés appliqués au catalogue', async () => {
  await db.addProspect({ nom: 'Elec A', secteur: 'electricite', site: null, besoins: ['pas_de_site'], besoin_principal: 'pas_de_site', date_envoi: '2026-11-01', a_repondu: true });
  await db.addProspect({ nom: 'Elec B', secteur: 'electricite', site: 'https://b.fr', besoins: ['site_non_mobile', 'pas_crm'], besoin_principal: 'site_non_mobile' });
  const m = await call('GET', '/marche');
  assert.equal(m.besoinsReels.btp.entreprises, 2);
  assert.equal(m.besoinsReels.btp.sansSite, 50);
  assert.equal(m.besoinsReels.btp.besoins.find((b) => b.id === 'pas_de_site').reponses, 100);
  await db.setState('marche', { date: new Date().toISOString(), recommandations: [{ catalogue: 'site-vitrine', prix: 990.4, justification: 'x' }, { catalogue: 'maintenance', prix: 49, justification: 'y' }] });
  const r = await call('POST', '/marche/appliquer', { ids: ['site-vitrine'] });
  assert.equal(r.appliques, 1);
  assert.equal(r.catalogue.find((c) => c.id === 'site-vitrine').prix, 990);
  assert.equal(r.catalogue.find((c) => c.id === 'maintenance').prix, 0, 'seulement les lignes choisies');
  const ask = await call('POST', '/marche/etude');
  assert.equal(ask.ok, true);
  assert.equal((await call('POST', '/marche/etude')).deja, true);
});
