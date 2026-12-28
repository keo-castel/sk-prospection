// Partage : une prestation faite à deux est répartie entre les deux micro-entreprises (50/50 par défaut).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@marque.test';
process.env.SMTP_PASS = 'mdp-de-test-72bc';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];

let db; let api; let gestion;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {}, meta: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const SIG = `data:image/png;base64,${'D'.repeat(400)}`;
let client; let devis;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  gestion = await import('./gestion.js');
  await call('PATCH', '/gestion/settings', {
    marque: 'Marque Test',
    emetteur: { nom: 'Alice Martin', adresse: '1 rue Haute, 27200 Vernon', siret: '11111111100011' },
    banque: { iban: 'FR76 1111' }, signature: SIG,
    cotraitant: { actif: true, nom: 'Bruno Durand', adresse: '2 rue Basse, 76000 Rouen', siret: '22222222200022', banque: { iban: 'FR76 2222' } },
  });
  client = await call('POST', '/gestion/clients', { nom: 'Fleuriste Essai', adresse: '4 rue des Fleurs, 27200 Vernon', email: 'contact@fleuriste-essai.test' });
});

test('réglage : partage par défaut à 50 %, borné entre 0 et 100', async () => {
  assert.equal((await gestion.gestionSettings()).partage, 50);
  await call('PATCH', '/gestion/settings', { partage: 140 });
  assert.equal((await gestion.gestionSettings()).partage, 100);
  await call('PATCH', '/gestion/settings', { partage: 50 });
});

test('devis : une ligne « à deux » porte la part figée, et la répartition tombe juste au centime', async () => {
  devis = await call('POST', '/gestion/devis', { client_id: client.id, acompte_pct: 30, objet: 'Site et commandes en ligne', lignes: [
    { libelle: 'Site vitrine', quantite: 1, prix: 1001, mode: 'unique', prestataire: 'partage' },
    { libelle: 'Formulaire de commande', quantite: 1, prix: 300, mode: 'unique', prestataire: 'cotraitant' },
    { libelle: 'Maintenance', quantite: 1, prix: 49, mode: 'mensuel', prestataire: 'partage' },
  ] });
  assert.equal(devis.lignes[0].part, 50);
  assert.equal(devis.lignes[1].part, undefined);
  assert.deepEqual(gestion.repartition(devis.lignes), { principal: { unique: 500.5, mensuel: 24.5 }, cotraitant: { unique: 800.5, mensuel: 24.5 } });
  // Une part propre à un devis reste possible.
  const d2 = await call('POST', '/gestion/devis', { client_id: client.id, objet: 'Autre', lignes: [{ libelle: 'Audit', quantite: 1, prix: 100, mode: 'unique', prestataire: 'partage', part: 70 }] });
  assert.deepEqual(gestion.repartition(d2.lignes), { principal: { unique: 70, mensuel: 0 }, cotraitant: { unique: 30, mensuel: 0 } });
});

test('contrat : la prestation à deux est dite « réalisée conjointement », avec les parts', async () => {
  const s = await call('POST', `/gestion/devis/${devis.id}/send`, { baseUrl: 'https://qg.test' });
  await call('POST', `/public/doc/${s.lien.split('/').pop()}/sign`, { nom: 'Claire Essai', signature: SIG, accepte: true });
  const docs = await call('GET', '/gestion/documents');
  const contrat = await call('GET', `/gestion/documents/${docs.find((d) => d.type === 'contrat' && d.devis_id === devis.id).id}`);
  const puces = contrat.articles.find((a) => a.titre === 'Prestations').puces;
  assert.match(puces[0], /Site vitrine · réalisé conjointement \(Alice Martin \(EI\) : 50 %, Bruno Durand \(EI\) : 50 %\)/);
  assert.match(puces[1], /réalisé par Bruno Durand/);
  const acomptes = docs.filter((d) => d.kind === 'acompte' && d.devis_id === devis.id);
  assert.deepEqual(acomptes.map((a) => [a.prestataire, a.montant]).sort(), [['cotraitant', 240.15], ['principal', 150.15]]);
});

test('solde et mensualités : chacun facture sa part, avec « ma part : 50 % »', async () => {
  // Les deux acomptes sont émis avant le solde, qui les cite.
  for (const a of (await call('GET', '/gestion/documents')).filter((d) => d.kind === 'acompte' && d.devis_id === devis.id)) await call('POST', `/gestion/factures/${a.id}/emit`, { baseUrl: 'https://qg.test' });
  const solde = await gestion.factureSolde(devis.id);
  const parP = Object.fromEntries(solde.factures.map((f) => [f.prestataire, f]));
  assert.equal(parP.principal.montant, 350.35);
  assert.equal(parP.cotraitant.montant, 560.35);
  assert.match(parP.principal.lignes[0].libelle, /Site vitrine \(ma part : 50 %\)/);
  assert.deepEqual(parP.cotraitant.lignes.map((l) => l.prix), [500.5, 300, -240.15]);
  await call('POST', `/gestion/devis/${devis.id}/abonnement`, { actif: true, debut: '2026-11-15' });
  const m = await gestion.facturationMensuelle({ baseUrl: 'https://qg.test', now: new Date('2026-12-01T09:00:00Z') });
  assert.deepEqual(m.map((f) => [f.prestataire, f.montant]), [['principal', 24.5], ['cotraitant', 24.5]]);
  assert.match(m[0].lignes[0].libelle, /^Maintenance \(ma part : 50 %\), décembre 2026/);
});

test('contrat : l’associé peut être l’interlocuteur du client', async () => {
  await call('PATCH', '/gestion/settings', { interlocuteur: 'cotraitant' });
  const g = await gestion.gestionSettings();
  const co = gestion.articlesContrat({ ...devis, numero: 'D-TEST' }, g).find((a) => a.titre === 'Co-traitance');
  assert.match(co.paras[1], /^Bruno Durand \(EI\) est l'interlocuteur unique du Client/);
  await call('PATCH', '/gestion/settings', { interlocuteur: 'nimporte' });
  assert.equal((await gestion.gestionSettings()).interlocuteur, 'principal');
});
