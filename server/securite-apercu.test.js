// Pages d'aperçu et mode appel face à un inconnu qui a le lien (transféré, deviné, rejoué) : une valeur piégée ne casse
// pas la file d'appels, les demandes de rappel sont comptées, « ne plus me contacter » ne défait pas une affaire signée,
// et une opposition reçue pendant l'appel n'est pas annulée par le compte rendu. Sans réseau ; noms inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-c4d2';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let apercu; let tel;
const appel = (method, path, body = {}) => api.handle({ method, path, body, query: {} });
before(async () => {
  db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  db.useStore(createMemoryStore(null));
  api = await import('./api.js');
  apercu = await import('./apercu.js');
  tel = await import('./telephone.js');
  const { domaineRecoitMails } = await import('./adresses.js');
  await domaineRecoitMails('velmar-exemple.fr', { resolveMx: async () => [{ exchange: 'mx.exemple' }] });
  await db.updateSettings({ sender: { nom: 'Alix Morel', appelant: 'Noé Garnier', telephone: '0600000001', site: 'exemple-sk.fr' }, alertes: { email: 'equipe@exemple-sk.fr' }, apercu: { base: 'https://exemple-sk.fr/apercu' } });
});
let n = 0;
async function avecApercu(x = {}) {
  n += 1;
  const p = await db.addProspect({ nom: `Vasset ${n}`, siren: String(300000000 + n), secteur: 'plomberie', ville: 'Rouen', telephone: `02 00 00 00 ${String(10 + n)}`, email: `contact${n}@velmar-exemple.fr`, canal: 'email', statut: 'relance', score: 50, date_envoi: new Date(Date.now() - 200 * 3600_000).toISOString(), ...x });
  await apercu.preparerApercu(p.id, { ia: false });
  const q = await db.getProspect(p.id);
  return { id: p.id, cle: apercu.cleApercu(q.id, q.apercu.secret) };
}
const rappel = (cle, body) => appel('POST', `/public/apercu/${cle}/rappel`, { telephone: '06 12 34 56 78', ...body });
// Le verrou de trente secondes entre deux demandes, levé pour simuler le temps qui passe.
const attendre = (id) => db.unlock(`apercu-rappel:${id}`);

test('moment piégé (« constructor », objet…) : ignoré, et la file d\'appels s\'affiche toujours', async () => {
  for (const moment of ['constructor', '__proto__', 'toString', { a: 1 }, ['soir'], null]) {
    const { id, cle } = await avecApercu();
    assert.equal((await rappel(cle, { moment })).status, 200);
    assert.equal((await db.getProspect(id)).rappel_demande.moment, 'peu_importe');
  }
  // Fiche déjà piégée avant cette correction : la file ne tombe pas non plus.
  const { id } = await avecApercu();
  await db.updateProspect(id, { statut: 'repondu', rappel_demande: { date: new Date().toISOString(), moment: 'constructor' } });
  const r = await appel('GET', '/telephone');
  assert.equal(r.status, 200);
  assert.equal(r.json.file.find((p) => p.id === id).motif, 'Demande à être rappelé quand on veut');
});

test('« rappelez-moi » : trois demandes par jour au plus, numéros surtaxés refusés, corps démesuré sans effet', async () => {
  const { id, cle } = await avecApercu();
  assert.equal((await rappel(cle, { telephone: '08 99 12 34 56' })).status, 400);
  assert.equal((await rappel(cle, { telephone: { toString: 'x' } })).status, 400);
  for (let i = 0; i < apercu.RAPPELS_PAR_JOUR; i += 1) {
    assert.equal((await rappel(cle, { message: 'x '.repeat(200_000) })).status, 200);
    await attendre(id);
  }
  const non = await rappel(cle, { telephone: '06 99 99 99 99' });
  assert.equal(non.status, 429);
  assert.match(non.json.error, /déjà bien notée/);
  const p = await db.getProspect(id);
  assert.equal(p.telephone, '06 12 34 56 78', "la quatrième demande ne remplace pas le numéro");
  assert.ok(p.rappel_demande.message.length <= 501);
});

test('alerte à l\'équipe : les adresses écrites par un inconnu en sont retirées, la fiche les garde', async () => {
  for (const t of ['voir https://piege.example/connexion vite', 'allez sur www.piege.example', 'Ouvrez piege.example/qg', 'écrire à x@piege.example']) {
    assert.ok(!/piege/.test(apercu.sansLiens(t)), t);
  }
  assert.equal(apercu.sansLiens('Plutôt après 17 h. Merci !'), 'Plutôt après 17 h. Merci !');
  const { id, cle } = await avecApercu();
  await rappel(cle, { message: 'Infos sur piege.example' });
  assert.match((await db.getProspect(id)).rappel_demande.message, /piege\.example/);
});

test('« ne plus me contacter » : un client signé garde son statut, l\'opposition est notée', async () => {
  for (const statut of ['signe', 'devis']) {
    const { id, cle } = await avecApercu({ statut });
    assert.equal((await appel('POST', `/public/apercu/${cle}/stop`)).status, 200);
    const p = await db.getProspect(id);
    assert.equal(p.statut, statut);
    assert.equal(p.apercu, null);
    assert.ok(await db.isOpposed(p.email));
    assert.equal((await appel('GET', `/public/apercu/${cle}`)).status, 404);
  }
  // Page restée ouverte alors que la séquence s'est terminée : le refus est quand même enregistré.
  const { id, cle } = await avecApercu();
  await db.updateProspect(id, { statut: 'stop', fin_sequence: true });
  await appel('POST', `/public/apercu/${cle}/stop`);
  assert.ok(await db.isOpposed((await db.getProspect(id)).email));
  // Clé inconnue : même réponse, sans rien dire de plus.
  assert.deepEqual((await appel('POST', `/public/apercu/${'x'.repeat(38)}/stop`)).json, { ok: true });
});

test('opposition reçue pendant l\'appel : ni le compte rendu ni l\'e-mail promis ne remettent la fiche dans le circuit', async () => {
  const { id, cle } = await avecApercu();
  await tel.noterAppel(id, { resultat: 'rappeler' });
  await appel('POST', `/public/apercu/${cle}/stop`);
  for (const [path, body] of [['appel', { resultat: 'rdv' }], ['appel', { resultat: 'injoignable' }], ['appel/email', { email: 'autre@velmar-exemple.fr', objet: 'Suite', message: 'Bonjour, voici la page promise au téléphone.' }]]) {
    const r = await appel('POST', `/prospects/${id}/${path}`, body);
    assert.equal(r.status, 409, `${path} ${JSON.stringify(body)} : ${JSON.stringify(r.json)}`);
  }
  await assert.rejects(tel.annulerAppel(id), /ne veut plus être contacté/);
  assert.equal((await db.getProspect(id)).statut, 'stop');
  await tel.noterAppel(id, { resultat: 'pas_interesse' });
  assert.equal((await db.getProspect(id)).statut, 'stop', 'le « stop » reste, il est plus fort que « pas intéressé »');
});

test('e-mail promis : une seule adresse, sans séparateur ni second destinataire', async () => {
  const { id } = await avecApercu();
  for (const email of ['a@velmar-exemple.fr,b@velmar-exemple.fr', 'a;b@velmar-exemple.fr', '<a@velmar-exemple.fr', 'a@b@velmar-exemple.fr']) {
    await assert.rejects(tel.envoyerSuivi(id, { email, objet: 'Suite', message: 'Bonjour, voici la page promise au téléphone.' }), (e) => e.status === 400, email);
  }
});
