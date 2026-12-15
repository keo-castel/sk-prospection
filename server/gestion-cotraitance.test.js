// Co-traitance : deux micro-entreprises sous une marque commune. Chacune réalise, facture et encaisse sa part.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@marque.test';
process.env.SMTP_PASS = 'mdp-de-test-91aa';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];

let db; let api; let gestion; let mailer;
const call = async (method, path, body = {}, meta = {}) => {
  const r = await api.handle({ method, path, body, query: {}, meta });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const SIG = `data:image/png;base64,${'B'.repeat(400)}`;
let client; let devis; let token;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  gestion = await import('./gestion.js');
  mailer = await import('./mailer.js');
  await call('PATCH', '/gestion/settings', {
    marque: 'Marque Test',
    emetteur: { nom: 'Alice Martin', adresse: '1 rue Haute, 27200 Vernon', siret: '11111111100011' },
    banque: { iban: 'FR76 1111', titulaire: 'Alice Martin' },
    signature: SIG,
    cotraitant: { actif: true, nom: 'Bruno Durand', adresse: '2 rue Basse, 76000 Rouen', siret: '', banque: { iban: 'FR76 2222', titulaire: 'Bruno Durand' } },
  });
  client = await call('POST', '/gestion/clients', { nom: 'Boulangerie Essai', adresse: '3 place du Marché, 27200 Vernon', email: 'contact@boulangerie-essai.test' });
});

test('devis : chaque ligne a son prestataire, le co-traitant inactif est ramené au principal', async () => {
  devis = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, objet: 'Site et automatisations', lignes: [
    { libelle: 'Site vitrine', quantite: 1, prix: 1000, mode: 'unique', prestataire: 'principal' },
    { libelle: 'Automatisation des devis', quantite: 1, prix: 600, mode: 'unique', prestataire: 'cotraitant' },
    { libelle: 'Maintenance', quantite: 1, prix: 40, mode: 'mensuel', prestataire: 'principal' },
    { libelle: 'Suivi CRM', quantite: 1, prix: 30, mode: 'mensuel', prestataire: 'cotraitant' },
  ] });
  assert.deepEqual(devis.lignes.map((l) => l.prestataire), ['principal', 'cotraitant', 'principal', 'cotraitant']);
  assert.equal(devis.total_unique, 1600);
  assert.deepEqual(gestion.repartition(devis.lignes), { principal: { unique: 1000, mensuel: 40 }, cotraitant: { unique: 600, mensuel: 30 } });
});

test('contrat : les deux micro-entreprises, la marque, la répartition et pas de solidarité', async () => {
  const sent = await call('POST', `/gestion/devis/${devis.id}/send`, { baseUrl: 'https://qg.test' });
  token = sent.lien.split('/').pop();
  assert.match(mailer.sentForTests.at(-1).subject, /Marque Test/);
  const pub = await call('GET', `/public/doc/${token}`);
  assert.deepEqual(pub.prestataires.map((p) => p.nom), ['Alice Martin', 'Bruno Durand']);
  assert.ok(!JSON.stringify(pub).includes(SIG), 'aucune signature ne fuit');
  const co = pub.articles.find((a) => a.titre === 'Co-traitance');
  assert.ok(co, 'article de co-traitance');
  assert.match(co.paras[0], /Alice Martin \(EI\) et Bruno Durand \(EI\)/);
  assert.match(co.paras[0], /« Marque Test », qui n'est pas une société/);
  assert.match(co.paras[0], /pas solidaires/);
  assert.ok(pub.articles.find((a) => a.titre === 'Prestations').puces.some((x) => /Automatisation des devis · réalisé par Bruno Durand/.test(x)));
  assert.ok(pub.articles.find((a) => a.titre === 'Prix et paiement').paras.some((x) => /Bruno Durand \(EI\) : 600,00 € et 30,00 € par mois/.test(x)));
  assert.match(pub.articles.find((a) => a.titre === 'Responsabilité').paras[0], /^Chaque Prestataire/);
});

test('contrat sans associé : le texte d\'origine, sans co-traitance', async () => {
  const seul = await call('POST', '/gestion/devis', { client_id: client.id, lignes: [{ libelle: 'Site', quantite: 1, prix: 500, mode: 'unique' }] });
  const d = await call('GET', `/gestion/documents/${seul.id}`);
  assert.equal(d.prestataires, null);
  assert.ok(!d.articles.some((a) => a.titre === 'Co-traitance'));
  assert.match(d.articles.find((a) => a.titre === 'Responsabilité').paras[0], /^Le Prestataire/);
});

test('signature : un acompte par micro-entreprise, chacun sur sa part', async () => {
  await call('POST', `/public/doc/${token}/sign`, { nom: 'Claire Essai', signature: SIG, accepte: true });
  const docs = await call('GET', '/gestion/documents');
  const acomptes = docs.filter((d) => d.kind === 'acompte' && d.devis_id === devis.id);
  assert.deepEqual(acomptes.map((a) => [a.prestataire, a.montant]).sort(), [['cotraitant', 180], ['principal', 300]]);
  const contrat = await db.store().docGet(docs.find((d) => d.type === 'contrat').id);
  assert.deepEqual(contrat.signe_prestataires.map((s) => [s.nom, !!s.signature]), [['Alice Martin', true], ['Bruno Durand', false]]);
});

test('émission : le SIRET de l\'associé est exigé, puis sa propre série de numéros et son IBAN', async () => {
  const docs = await call('GET', '/gestion/documents');
  const aP = docs.find((d) => d.kind === 'acompte' && d.prestataire === 'principal');
  const aC = docs.find((d) => d.kind === 'acompte' && d.prestataire === 'cotraitant');
  await assert.rejects(call('POST', `/gestion/factures/${aC.id}/emit`, {}), /SIRET de Bruno Durand/);
  const fP = await call('POST', `/gestion/factures/${aP.id}/emit`, { baseUrl: 'https://qg.test' });
  assert.match(fP.numero, /^F-\d{4}-0001$/);
  await call('PATCH', '/gestion/settings', { cotraitant: { siret: '222 222 222 00022' } });
  const fC = await call('POST', `/gestion/factures/${aC.id}/emit`, { baseUrl: 'https://qg.test' });
  assert.match(fC.numero, /^F-BD-\d{4}-0001$/);
  const mail = mailer.sentForTests.at(-1);
  assert.match(mail.text, /IBAN FR76 2222/);
  assert.match(mail.text, /Bruno Durand \(EI\) – Marque Test/);
  const pub = await call('GET', `/public/doc/${fC.lien.split('/').pop()}`);
  assert.equal(pub.emetteur.nom, 'Bruno Durand');
  assert.equal(pub.emetteur.siret, '222 222 222 00022');
  assert.equal(pub.banque.iban, 'FR76 2222');
  assert.equal(pub.marque, 'Marque Test');
});

test('solde : une facture par micro-entreprise, chacune moins son propre acompte', async () => {
  const r = await call('POST', `/gestion/devis/${devis.id}/solde`);
  assert.deepEqual(r.factures.map((f) => [f.prestataire, f.montant]), [['principal', 700], ['cotraitant', 420]]);
  await assert.rejects(call('POST', `/gestion/devis/${devis.id}/solde`), /existe déjà/);
});

test('abonnement : chaque mois, une facture par micro-entreprise ; encaissé par micro-entreprise', async () => {
  await call('POST', `/gestion/devis/${devis.id}/abonnement`, { actif: true, debut: '2026-10-15' });
  const now = new Date('2026-12-01T09:00:00Z');
  const a = await gestion.facturationMensuelle({ baseUrl: 'https://qg.test', now });
  assert.deepEqual(a.map((f) => [f.prestataire, f.montant, f.statut]), [['principal', 40, 'emise'], ['cotraitant', 30, 'emise']]);
  assert.equal((await gestion.facturationMensuelle({ now })).length, 0);
  for (const f of a) await call('POST', `/gestion/factures/${f.id}/paid`, {});
  const dash = await call('GET', '/gestion/dashboard');
  assert.equal(dash.encaisseAnneeParPrestataire.principal, 40);
  assert.equal(dash.encaisseAnneeParPrestataire.cotraitant, 30);
});
