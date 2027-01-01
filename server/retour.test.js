// L'accueil après une absence, et la recherche d'une entreprise par son numéro.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SMTP_HOST', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL']) delete process.env[k];

let db; let accueil; let api; let regles;
const il_y_a = (h) => new Date(Date.now() - h * 3600_000).toISOString();
before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  accueil = await import('./accueil.js'); api = await import('./api.js'); regles = await import('./rules.js');
  const fiche = (nom, plus) => db.addProspect({ nom, ville: 'Rouen', secteur: 'btp', canal: 'email', ...plus });
  await fiche('Toitures Essai', { statut: 'relance', telephone: '02 35 00 00 01', date_envoi: il_y_a(100), relances: [{ date: il_y_a(50) }, { date: il_y_a(2) }] });
  await fiche('Plomberie Essai', { statut: 'repondu', a_repondu: true, telephone: '02 35 00 00 02', date_envoi: il_y_a(5), date_reponse: il_y_a(1) });
  await fiche('Menuiserie Essai', { statut: 'stop', a_repondu: true, date_envoi: il_y_a(90), date_reponse: il_y_a(3) });
  await fiche('Garage Essai', { statut: 'rdv', a_repondu: true, date_envoi: il_y_a(90), date_reponse: il_y_a(80), rdv_note_le: il_y_a(4), rdv_le: new Date(Date.now() + 90 * 3600_000).toISOString() });
});

test('retour après une absence : messages partis, réponses (même un « stop ») et rendez-vous, depuis la date donnée', async () => {
  const { absence, nbReponses } = await accueil.vue({ depuis: il_y_a(10) });
  assert.deepEqual({ ...absence, depuis: null }, { depuis: null, messages: 2, reponses: 2, rdv: 1 });
  assert.equal(nbReponses, 1, 'une fiche fermée n\'attend pas de réponse');
});
test('sans date, date future, trop vieille ou abîmée : l\'accueil se passe de résumé', async () => {
  for (const depuis of [undefined, '', 'hier', new Date(Date.now() + 3600_000).toISOString(), il_y_a(24 * 90)]) assert.equal((await accueil.vue({ depuis })).absence, undefined);
});
test('une entreprise se trouve par son numéro, écrit de n\'importe quelle façon', async () => {
  const noms = async (q) => (await api.handle({ method: 'GET', path: '/prospects', query: { q }, body: {} })).json.map((p) => p.nom);
  for (const q of ['0235000001', '02 35 00 00 01', '02.35.00.00.01', '+33 2 35 00 00 01', '+33 (0)2 35 00 00 01']) {
    assert.deepEqual(await noms(q), ['Toitures Essai'], q);
  }
  assert.equal((await noms('023500')).length, 2);
  assert.equal(regles.chiffresTel('76000 Rouen'), null);
  assert.equal(regles.chiffresTel('76000'), null);
});
