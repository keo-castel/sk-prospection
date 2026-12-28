// Écritures au même instant (autopilote, écran, page d'aperçu, Inès) : personne n'efface le changement d'un autre.
// Base en ligne simulée (réponses HTTP de Supabase imitées, avec un délai), puis stockage en mémoire « lent ».
// Aucun réseau. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'TAVILY_API_KEY']) delete process.env[k];
const attendre = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ID = '11111111-1111-4111-8111-111111111111';
const tables = { prospects: [], kv: [] };
const ecritures = [];

// Fausse base : lecture et écriture filtrées (« id=eq.… », « updated_at=eq.… »), 10 ms à l'aller et au retour.
const reel = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  assert.equal(u.host, 'base-inventee.test', 'aucun réseau dans les tests');
  const table = tables[u.pathname.split('/').at(-1)];
  const filtres = [...u.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => [k, v.slice(3)]);
  await attendre(10);
  let rows = table.filter((r) => filtres.every(([k, v]) => String(r[k]) === v));
  const methode = init.method || 'GET';
  if (methode === 'PATCH') {
    const patch = JSON.parse(init.body);
    if (table === tables.prospects) ecritures.push(patch);
    for (const r of rows) Object.assign(r, patch);
  } else if (methode === 'POST') {
    const ligne = JSON.parse(init.body);
    const deja = table.find((r) => r.key === ligne.key);
    const ignorer = String(new Headers(init.headers).get('prefer')).includes('ignore-duplicates');
    if (deja && !ignorer) Object.assign(deja, ligne);
    if (!deja) table.push(ligne);
    rows = deja && ignorer ? [] : [deja || ligne];
  }
  const copie = JSON.stringify(rows);
  await attendre(10);
  if (String(new Headers(init.headers).get('accept')).includes('vnd.pgrst.object')) {
    const [un] = JSON.parse(copie);
    return un ? new Response(JSON.stringify(un), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'aucune ligne' }), { status: 406, headers: { 'content-type': 'application/json' } });
  }
  return new Response(copie, { status: 200, headers: { 'content-type': 'application/json' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let enLigne; let createMemoryStore;
before(async () => {
  db = await import('./db.js');
  ({ createMemoryStore } = await import('./store/memory.js'));
  const { createSupabaseStore } = await import('./store/supabase.js');
  enLigne = createSupabaseStore({ url: 'https://base-inventee.test', key: 'cle-inventee' });
});

test('base en ligne : l\'envoi noté par l\'autopilote et l\'invitation LinkedIn notée à l\'écran se gardent tous les deux', async () => {
  tables.prospects = [{ id: ID, siren: null, statut: 'approuve', secteur: null, canal: 'email', score: 80, email: 'contact@alphea-exemple.fr', site_domain: null, date_envoi: null, linkedin_statut: 'a_inviter', a_repondu: false, data: { nom: 'Alphéa', notes: 'avant' }, audit: { title: 'Alphéa' }, historique: [], created_at: '2026-12-01T00:00:00+00:00', updated_at: '2026-12-01T00:00:00.123456+00:00' }];
  db.useStore(enLigne);
  await Promise.all([
    db.updateProspect(ID, { statut: 'envoye', date_envoi: '2026-12-28T09:00:00Z', message_id: '<a@sk>' }, 'E-mail envoyé'),
    attendre(15).then(() => db.updateProspect(ID, { linkedin_statut: 'invite' }, 'LinkedIn : invité')),
    attendre(15).then(() => db.updateProspect(ID, { notes: 'à rappeler' })),
  ]);
  const p = await db.getProspect(ID);
  assert.equal(p.statut, 'envoye', 'le statut « envoyé » n\'est pas remis à « approuvé »');
  assert.equal(p.date_envoi, '2026-12-28T09:00:00Z');
  assert.equal(p.message_id, '<a@sk>');
  assert.equal(p.linkedin_statut, 'invite');
  assert.equal(p.notes, 'à rappeler');
  assert.equal(p.nom, 'Alphéa');
  assert.deepEqual(p.historique.map((h) => h.action).sort(), ['E-mail envoyé', 'LinkedIn : invité']);
});

test('base en ligne : seuls les champs modifiés sont écrits, l\'audit du site n\'est pas renvoyé à chaque fois', async () => {
  ecritures.length = 0;
  await db.updateProspect(ID, { score: 90 });
  assert.deepEqual(Object.keys(ecritures[0]).sort(), ['score', 'updated_at']);
  await db.updateProspect(ID, { notes: 'vu' });
  assert.deepEqual(Object.keys(ecritures[1]).sort(), ['data', 'updated_at']);
});

test('base en ligne : une modification calculée sur la fiche fraîche peut renoncer (fiche passée en « stop » entre-temps)', async () => {
  await db.updateProspect(ID, { statut: 'stop' });
  const p = await db.updateProspect(ID, (cur) => (cur.statut === 'approuve' ? { statut: 'envoye' } : null), 'E-mail envoyé');
  assert.equal(p.statut, 'stop');
  assert.ok(!p.historique.some((h) => h.action === 'E-mail envoyé' && h.date > new Date(Date.now() - 5).toISOString()));
});

test('état partagé (autopilote) : « Arrêter » cliqué pendant un tour n\'est pas effacé, en ligne comme en mémoire', async () => {
  for (const store of [enLigne, createMemoryStore(null, { latence: () => 3 + Math.random() * 6 })]) {
    db.useStore(store);
    await db.setState('autopilot', { running: true, nextAt: 1 });
    await Promise.all([db.setState('autopilot', { nextAt: 2 }), db.setState('autopilot', { running: false }), db.setState('autopilot', { lastAction: 'x' })]);
    assert.deepEqual(await db.getState('autopilot'), { running: false, nextAt: 2, lastAction: 'x' }, store.kind);
    // Clé qui n'existe pas encore : deux créations au même instant.
    await Promise.all([db.setState('neuf', { a: 1 }), db.setState('neuf', { b: 2 })]);
    assert.deepEqual(await db.getState('neuf'), { a: 1, b: 2 }, store.kind);
  }
});

test('mémoire « lente » : deux changements de la même fiche au même instant se gardent', async () => {
  db.useStore(createMemoryStore(null, { latence: () => 2 + Math.random() * 8 }));
  const { id } = await db.addProspect({ nom: 'Bétaline', email: 'contact@betaline-exemple.fr', statut: 'approuve' });
  await Promise.all(Array.from({ length: 8 }, (_, i) => db.updateProspect(id, (cur) => ({ [`champ${i}`]: i, compte: (cur.compte || 0) + 1 }), `Action ${i}`)));
  const p = await db.getProspect(id);
  assert.equal(p.compte, 8);
  assert.equal(p.historique.filter((h) => /^Action/.test(h.action)).length, 8);
});

test('verrou expiré et repris par une autre fonction : la première ne le libère pas', async () => {
  const store = createMemoryStore(null);
  db.useStore(store);
  assert.ok(await db.lock('inbox', 0.02));
  await attendre(30);
  assert.ok(await store.lock('inbox', 60), 'repris par une autre fonction');
  await db.unlock('inbox');
  assert.equal(await store.lock('inbox', 60), false, 'toujours tenu par l\'autre');
});

test('même adresse de messagerie sur deux fiches : une seule est contactée ; AOL, GMX… : le domaine ne compte pas', async () => {
  db.useStore(createMemoryStore(null));
  await db.addProspect({ nom: 'Artisan A', email: 'paul.exemple@gmail.com', statut: 'envoye', date_envoi: new Date().toISOString() });
  const b = await db.addProspect({ nom: 'Artisan B', email: 'paul.exemple@gmail.com', statut: 'approuve' });
  const c = await db.addProspect({ nom: 'Artisan C', email: 'autre.exemple@gmail.com', statut: 'approuve' });
  assert.equal(await db.domainAlreadyContacted(b.email, b.id), true, 'la même personne ne reçoit pas deux fois notre message');
  assert.equal(await db.domainAlreadyContacted(c.email, c.id), false);
  await db.addProspect({ nom: 'Artisan D', email: 'dora.exemple@aol.com', statut: 'envoye', date_envoi: new Date().toISOString() });
  assert.equal(await db.domainAlreadyContacted('elio.exemple@aol.com', null), false, 'AOL est une messagerie, pas une entreprise');
  await db.addProspect({ nom: 'Gamma', email: 'contact@gamma-exemple.fr', statut: 'envoye', date_envoi: new Date().toISOString() });
  assert.equal(await db.domainAlreadyContacted('direction@gamma-exemple.fr', null), true);
});
