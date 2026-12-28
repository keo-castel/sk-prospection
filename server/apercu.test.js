// Aperçu d'un prospect : question finale des anciens messages, contenu sans invention, lien privé, vraie visite,
// demande de rappel, opposition, relance et réponse automatique avec le lien.
// Sans réseau : boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-c4d2';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

const BASE = 'https://exemple-sk.fr/apercu';
let db; let api; let apercu; let rules; let pipeline; let autopilot; let page;
const appel = (method, path, body = {}) => api.handle({ method, path, body });
before(async () => {
  db = await import('./db.js');
  const { createMemoryStore } = await import('./store/memory.js');
  db.useStore(createMemoryStore(null));
  api = await import('./api.js');
  apercu = await import('./apercu.js');
  rules = await import('./rules.js');
  pipeline = await import('./pipeline.js');
  autopilot = await import('./autopilot.js');
  page = await import('./apercu-page.js');
  await db.updateSettings({ sender: { nom: 'Alix Morel', appelant: 'Noé Garnier', telephone: '0600000001', site: 'exemple-sk.fr' }, alertes: { email: 'equipe@exemple-sk.fr' }, apercu: { base: BASE } });
});
let n = 0;
const nouvelle = (x = {}) => db.addProspect({ nom: `Menuiserie Vasset ${++n}`, registre_vu: new Date().toISOString(), siren: String(100000000 + n), secteur: 'menuiserie', ville: 'Elbeuf', email: `contact@vasset${n}.fr`, telephone: '02 00 00 00 00', statut: 'envoye', date_envoi: new Date(Date.now() - 5 * 86400_000).toISOString(), objet: 'Votre site', message: 'Bonjour', ...x });
const cleDe = async (id) => { const p = await db.getProspect(id); return apercu.cleApercu(p.id, p.apercu.secret); };

const corps = (question) => `Bonjour,\n\nJ'ai regardé votre site.\n\nNous pouvons vous aider à recevoir vos demandes au même endroit.\n\n${question}\n\nBonne journée,\nAlix Morel\nSK Automation`;

test("anciens messages : la demande d'appel devient la proposition d'aperçu, rien d'autre ne bouge", () => {
  for (const q of ["Seriez-vous d'accord pour en parler 15 minutes au téléphone, quand cela vous arrange ?", 'Auriez-vous 15 minutes cette semaine pour en discuter, sans engagement ?', 'Si le sujet vous parle, je vous propose un échange de 15 minutes, quand cela vous arrange.']) {
    assert.equal(rules.proposerApercu(corps(q)), corps(rules.QUESTION_APERCU));
  }
  const avecDebut = corps('Cela prend deux jours à mettre en place. Seriez-vous disponible pour un échange de 15 minutes ?');
  assert.equal(rules.proposerApercu(avecDebut), corps(`Cela prend deux jours à mettre en place. ${rules.QUESTION_APERCU}`));
  for (const q of ['Voulez-vous que je vous envoie un aperçu de ce que cela donnerait ?', 'Est-ce que vos clients vous demandent souvent un devis au téléphone, le soir. Merci.', 'Avez-vous déjà un outil pour cela ?']) assert.equal(rules.proposerApercu(corps(q)), corps(q));
  assert.equal(rules.proposerApercu('Un texte sans signature. 15 minutes au téléphone ?'), 'Un texte sans signature. 15 minutes au téléphone ?');
  assert.equal(rules.proposerApercu(null), null);
});

test('question mise à jour avant envoi, sauf sur un message réécrit à la main', async () => {
  const { sender } = await db.settings();
  const q = "Seriez-vous d'accord pour en parler 15 minutes au téléphone ?";
  const m = rules.resigner(`${corps(q)}\n\n${rules.OPT_OUT}`, sender);
  const p = await nouvelle({ statut: 'approuve', date_envoi: null, message: m, message_ia: m });
  const a = await pipeline.signatureAJour(p);
  assert.ok(a.message.includes(rules.QUESTION_APERCU) && !a.message.includes('15 minutes'));
  assert.equal(a.message, a.message_ia, "la mise à jour ne passe pas pour une correction de ta part");
  const main = await nouvelle({ statut: 'approuve', date_envoi: null, message: m, message_ia: m.replace("J'ai regardé", 'Je découvre') });
  assert.ok((await pipeline.signatureAJour(main)).message.includes(q));
});

test('contenu : rien d\'inventé, prestations du métier présentées comme des exemples', async () => {
  const p = await nouvelle({ site: 'https://vasset.example', date_creation: '2004-03-01', besoins: ['site_non_mobile', 'sans_effet'], audit: { domain: 'vasset.example', title: 'Vasset', excerpt: 'court', checked_at: '2026-12-10T10:00:00Z' }, site_source: 'manuel' });
  const c = await apercu.contenuApercu(p);
  assert.equal(c.prestations_exemple, true);
  assert.equal(c.phrase, '');
  assert.equal(c.depuis, 2004);
  assert.equal(c.constats.length, 1);
  assert.equal(c.releve_le, '2026-12-10');
  const sansSite = await apercu.contenuApercu({ ...p, site: null, audit: null, besoins: ['pas_de_site'] });
  assert.match(sansSite.constats[0], /pas trouvé de site/);
  const texte = 'Fenêtres et portes sur mesure. Pose de volets roulants à Elbeuf.';
  assert.ok(apercu.prestationSure('Volets roulants', texte));
  assert.ok(!apercu.prestationSure('Volets battants', texte), 'un mot absent du site suffit à écarter la prestation');
  assert.ok(!apercu.prestationSure('Contactez-nous', `${texte} Contactez-nous`));
  assert.ok(!apercu.prestationSure('<b>Portes</b>', texte));
});

test('page : tout est échappé, aucune ressource extérieure, clé fausse ou annulée = page absente', async () => {
  const p = await nouvelle({ nom: 'Durand <script>alert(1)</script> & Fils' });
  const r = await appel('POST', `/prospects/${p.id}/apercu`);
  assert.equal(r.status, 200);
  assert.ok(r.json.apercu_lien.startsWith(`${BASE}/`));
  const cle = r.json.apercu_lien.split('/').pop();
  const vue = await appel('GET', `/public/apercu/${cle}`);
  assert.equal(vue.status, 200);
  assert.match(vue.headers['Content-Type'], /text\/html/);
  assert.match(vue.headers['X-Robots-Tag'], /noindex/);
  assert.match(vue.headers['Content-Security-Policy'], /default-src 'none'/);
  assert.ok(!vue.text.includes('<script>alert(1)'));
  assert.ok(vue.text.includes('Durand &lt;script&gt;'));
  assert.ok(!/(?:src|href)="https?:\/\/(?!exemple-sk\.fr)/.test(vue.text), 'seul lien extérieur : notre site');
  assert.ok(!vue.text.includes(p.siren) && !vue.text.includes(p.email), "ni SIREN ni e-mail dans la page");
  for (const faux of [`${cle.slice(0, -1)}${cle.endsWith('A') ? 'B' : 'A'}`, 'verification', '..', 'x'.repeat(38), cle.slice(0, 22)]) {
    const f = await appel('GET', `/public/apercu/${faux}`);
    assert.equal(f.status, 404, faux);
    assert.match(f.text, /sk-apercu/);
  }
  const deux = await appel('POST', `/prospects/${p.id}/apercu`, { refaire: true });
  assert.equal(deux.json.apercu_lien, r.json.apercu_lien, 'contenu refait, même lien');
});

test('simple ouverture : rien de noté ; vraie visite : fiche marquée une seule fois', async () => {
  const p = await nouvelle();
  await apercu.preparerApercu(p.id);
  const cle = await cleDe(p.id);
  await appel('GET', `/public/apercu/${cle}`);
  assert.equal((await db.getProspect(p.id)).apercu.vues, 0, 'un robot de messagerie qui ouvre le lien ne compte pas');
  assert.equal((await appel('POST', `/public/apercu/${cle}/vu`)).status, 200);
  await appel('POST', `/public/apercu/${cle}/vu`);
  const vu = await db.getProspect(p.id);
  assert.equal(vu.apercu.vues, 1);
  assert.ok(vu.apercu.premiere_vue);
  assert.equal(vu.statut, 'envoye', "ouvrir n'est pas répondre : les relances continuent");
  assert.equal(vu.historique.filter((h) => /ouvert son aperçu/.test(h.action)).length, 1);
});

test('« rappelez-moi » : numéro vérifié, fiche en réponse chaude', async () => {
  const p = await nouvelle();
  await apercu.preparerApercu(p.id);
  const cle = await cleDe(p.id);
  const non = await appel('POST', `/public/apercu/${cle}/rappel`, { telephone: '06 12' });
  assert.equal(non.status, 400);
  assert.equal((await appel('POST', `/public/apercu/${cle}/rappel`, { telephone: '+33 (0)6 12 34 56 78', moment: 'soir', message: 'Plutôt <b>après</b> 17 h' })).status, 200);
  const r = await db.getProspect(p.id);
  assert.equal(r.statut, 'repondu');
  assert.equal(r.telephone, '06 12 34 56 78');
  assert.equal(r.rappel_demande.moment, 'soir');
  assert.ok(!/[<>]/.test(r.rappel_demande.message));
  assert.match(r.reponse_extrait, /en fin de journée/);
});

test('« ne plus me contacter » : opposition, page supprimée, plus d\'aperçu possible', async () => {
  const p = await nouvelle();
  await apercu.preparerApercu(p.id);
  const cle = await cleDe(p.id);
  assert.equal((await appel('POST', `/public/apercu/${cle}/stop`)).status, 200);
  assert.equal((await db.getProspect(p.id)).statut, 'stop');
  assert.ok(await db.isOpposed(p.email));
  assert.equal((await appel('GET', `/public/apercu/${cle}`)).status, 404);
  assert.equal((await appel('POST', `/prospects/${p.id}/apercu`)).status, 409);
});

test('relance : le lien si tout est sûr, sinon le texte habituel', async () => {
  const p = await nouvelle();
  await autopilot.sendRelance(p);
  const t = (await db.getProspect(p.id)).relances[0].texte;
  assert.ok(t.includes(`${BASE}/${await cleDe(p.id)}`));
  assert.ok(/mon message du \d/.test(t));
  // Métier inconnu : pas de maquette crédible, donc pas de lien.
  const autre = await nouvelle({ secteur: 'inconnu' });
  await autopilot.sendRelance(autre);
  assert.ok(!(await db.getProspect(autre.id)).relances[0].texte.includes('https://'));
  // Adresse publique non réglée, ou envoi du lien coupé.
  for (const reglage of [{ base: '' }, { base: BASE, actif: false }]) {
    await db.updateSettings({ apercu: reglage });
    const q = await nouvelle();
    await autopilot.sendRelance(q);
    assert.match((await db.getProspect(q.id)).relances[0].texte, /répondre « oui »/);
  }
  await db.updateSettings({ apercu: { base: BASE, actif: true } });
  await assert.rejects(db.updateSettings({ apercu: { base: 'http://exemple.fr' } }), /https/);
});

test('réponse automatique : notre lien est accepté, un autre non', () => {
  const lien = `${BASE}/abc`;
  const ok = `Bonjour,\n\nMerci pour votre retour, votre aperçu est prêt :\n${lien}\n\nVous pouvez l'essayer sur votre téléphone. Quel serait le meilleur moment pour en parler dix minutes de vive voix ?\n\nBonne journée,\nAlix Morel`;
  assert.deepEqual(rules.controleReponse(ok, { nom: 'Alix Morel', lien }), []);
  assert.ok(rules.controleReponse(ok, { nom: 'Alix Morel' }).includes('lien'));
  assert.ok(rules.controleReponse(`${ok}\nhttps://autre.example`, { nom: 'Alix Morel', lien }).includes('lien'));
});

test('tous les métiers du QG ont leur maquette, et chaque page se fabrique', async () => {
  const { SECTEURS } = await import('./sectors.js');
  const { modeleSecteur } = await import('./apercu-secteurs.js');
  for (const s of SECTEURS) {
    const m = modeleSecteur(s.id);
    assert.ok(m.connu, `pas de maquette pour ${s.id}`);
    assert.ok(m.prestations.length === 6 && m.couleurs.length === 3 && m.exemple && m.action && m.photos, s.id);
    assert.ok(!/undefined|\[object/.test(page.pageApercu({ nom: 'Essai', ville: '', telephone: '', ...m, constats: [] }, {})), s.id);
  }
});
