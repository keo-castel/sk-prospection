// Chasse : une entreprise dont seul un établissement est dans la zone (siège ailleurs) est sautée avant toute
// analyse. Sans réseau : annuaire simulé, stockage en mémoire. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'TAVILY_API_KEY', 'IMAP_HOST', 'BREVO_API_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) delete process.env[k];

const entreprise = (siren, nom, cp, departement, categorie = 'PME') => ({
  siren, nom_complet: nom, nom_raison_sociale: nom, tranche_effectif_salarie: '02', categorie_entreprise: categorie,
  siege: { siret: `${siren}00011`, activite_principale: '43.21A', code_postal: cp, libelle_commune: 'VILLE', adresse: `1 RUE X ${cp} VILLE`, ...(departement ? { departement } : {}) },
  dirigeants: [],
});

const reel = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (!u.includes('recherche-entreprises')) throw new Error(`réseau coupé dans les tests : ${u}`);
  const dep = new URL(u).searchParams.get('departement');
  const results = dep === '76'
    ? [entreprise('410000001', 'ORVAL ELEC', '76000'), entreprise('410000002', 'RESEAU SUD ELEC', '13100', '13'), entreprise('410000003', 'VESTRA ELEC', '92100', '92')]
    : [entreprise('410000004', 'BRENIL ELEC', '27200'), entreprise('410000005', 'GROUPE VOLTANOR SERVICES', '27000', null, 'GE'), entreprise('410000006', 'TELVA RESEAUX', '27100', null, 'ETI')];
  return new Response(JSON.stringify({ results, total_results: results.length, total_pages: 1 }), { headers: { 'content-type': 'application/json' } });
};
test.after(() => { globalThis.fetch = reel; });

let db; let pipeline;
before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  pipeline = await import('./pipeline.js');
});

test('siège dans les zones : département, code postal, commune ; Corse et outre-mer', () => {
  const ok = pipeline.siegeDansZones([{ params: { departement: '76' } }, { params: { code_postal: '92100' } }, { params: { code_commune: '2A004' } }, { params: { departement: '974' } }]);
  assert.equal(ok({ departement: '76', code_postal: '76000' }), true);
  assert.equal(ok({ departement: '92', code_postal: '92200' }), true, 'un code postal vaut pour son département');
  assert.equal(ok({ departement: '2A', code_postal: '20000' }), true);
  assert.equal(ok({ departement: '974', code_postal: '97400' }), true);
  assert.equal(ok({ departement: '13', code_postal: '13100' }), false);
  assert.equal(ok({ code_postal: '33000' }), false, 'sans département, celui du code postal');
  assert.equal(ok({}), true, 'adresse inconnue : on ne saute pas');
});

test('chasse : le siège hors des zones est sauté avant analyse, et le journal le dit', async () => {
  await pipeline.startHunt({ secteurs: ['electricite'], zones: ['76', '27', '92'], max: 10 });
  const st = await db.getState('hunt');
  assert.equal(st.target, 3, 'Orval (76), Vestra (92, une zone) et Brenil (27) ; Réseau Sud (siège 13) sauté, ainsi que la filiale de grand groupe et l\'ETI');
  assert.ok(st.log.some((l) => /1 entreprise sautée : siège hors de tes zones/.test(l.msg || l)), JSON.stringify(st.log));
});
