// Inès, relais entre les agents et vous : ce qu'elle fait seule, ce qu'elle vous demande.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-91ab';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k];

let db; let api; let mailer; let gestion;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  mailer = await import('./mailer.js');
  gestion = await import('./gestion.js');
  await db.updateSettings({ sender: { nom: 'Kéo Castel', email: 'keo@sk-automation.fr' } });
});

const msg = (nom) => `Bonjour,\n\nJ'ai consulté le site de ${nom} : il s'affiche mal sur téléphone, ce qui oblige à zoomer pour lire les informations importantes.\n\nChez SK Automation, nous créons des sites clairs et rapides sur téléphone, qui transforment les visites en demandes.\n\nSeriez-vous disponible pour un court échange de 15 minutes cette semaine ou la suivante ?\n\nBonne journée,\nKéo Castel\nSK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.`;

test('sans IA : un message en attente devient une question, votre réponse l\'approuve', async () => {
  const p = await db.addProspect({ nom: 'Dupont Bâtiment', email: 'contact@dupont.fr', canal: 'email', statut: 'a_valider', objet: 'Le site de Dupont Bâtiment', message: msg('Dupont Bâtiment'), score: 70 });
  await call('POST', '/ines/ronde');
  const v = await call('GET', '/ines');
  const q = v.questions.find((x) => x.type === 'message');
  assert.ok(q, 'question posée');
  await call('POST', '/ines/questions/' + q.id, { choix: 'approuver' });
  assert.equal((await db.getProspect(p.id)).statut, 'approuve');
  await assert.rejects(call('POST', '/ines/questions/' + q.id, { choix: 'approuver' }), /Déjà traitée/);
  assert.equal((await call('GET', '/ines')).questions.filter((x) => x.type === 'message').length, 0);
});

test('« stop » : classé et ajouté à la liste d\'opposition, sans question', async () => {
  const p = await db.addProspect({ nom: 'Martin Elec', email: 'contact@martin.fr', statut: 'repondu', a_repondu: true, reponse_extrait: 'STOP merci de ne plus me contacter' });
  await call('POST', '/ines/ronde');
  assert.equal((await db.getProspect(p.id)).statut, 'stop');
  assert.ok(await db.isOpposed('contact@martin.fr'));
  assert.ok((await call('GET', '/ines')).fait.some((f) => /Martin Elec/.test(f.action)));
});

test('« pas intéressé » : classé refusé', async () => {
  const p = await db.addProspect({ nom: 'Leroy', email: 'a@leroy.fr', statut: 'repondu', a_repondu: true, reponse_extrait: "Non merci, pas besoin pour l'instant." });
  await call('POST', '/ines/ronde');
  assert.equal((await db.getProspect(p.id)).statut, 'refuse');
});

test('réponse à traiter : question, puis la réponse validée part dans le même fil', async () => {
  const p = await db.addProspect({ nom: 'Seine Immo', email: 'agence@seine-immo.fr', statut: 'repondu', a_repondu: true, objet: 'Les demandes de Seine Immo', message_id: '<abc@sk>', reponse_extrait: 'Bonjour, combien coûterait un outil d\'estimation en ligne ?' });
  await call('POST', '/ines/ronde');
  const q = (await call('GET', '/ines')).questions.find((x) => x.type === 'reponse' && x.ref === p.id);
  assert.ok(q);
  await assert.rejects(call('POST', '/ines/questions/' + q.id, { choix: 'envoyer', texte: '' }), /vide/);
  await call('POST', '/ines/questions/' + q.id, { choix: 'envoyer', texte: 'Bonjour, merci pour votre retour : cela dépend du nombre de biens. Mardi 10 h ou jeudi 14 h pour en parler ?\n\nKéo' });
  const mail = mailer.sentForTests.at(-1);
  assert.equal(mail.to[0].address, 'agence@seine-immo.fr');
  assert.match(mail.subject, /^Re: /);
  assert.equal(mail.inReplyTo, '<abc@sk>');
});

test('gestion : devis sans réponse et facture en retard → questions, actions envoyées', async () => {
  await gestion.updateGestion({ emetteur: { nom: 'Kéo Castel', adresse: '1 rue X, 76000 Rouen', siret: '12345678900012' } });
  const c = await gestion.saveClient({ nom: 'Client A', adresse: '2 rue Y, 76000 Rouen', email: 'client@a.fr' });
  const d = await gestion.saveDevis({ client_id: c.id, lignes: [{ libelle: 'Site', quantite: 1, prix: 1500, mode: 'unique' }] });
  await gestion.sendDevis(d.id, { baseUrl: 'https://qg.test' });
  await db.store().docUpdate(d.id, { envoye_at: new Date(Date.now() - 7 * 86400000).toISOString() });
  const f = await gestion.createFacture({ client_id: c.id, lignes: [{ libelle: 'Formation', quantite: 1, prix: 300 }] });
  await gestion.emitFacture(f.id, { baseUrl: 'https://qg.test' });
  await db.store().docUpdate(f.id, { echeance: '2020-01-01' });
  await call('POST', '/ines/ronde');
  const qs = (await call('GET', '/ines')).questions;
  const qd = qs.find((x) => x.type === 'devis');
  const qr = qs.find((x) => x.type === 'retard');
  assert.ok(qd && qr);
  assert.equal(qr.urgence, 'haute');
  await call('POST', '/ines/questions/' + qd.id, { choix: 'relancer', baseUrl: 'https://qg.test' });
  assert.match(mailer.sentForTests.at(-1).subject, /Re: Votre devis D-/);
  await call('POST', '/ines/questions/' + qr.id, { choix: 'relancer', baseUrl: 'https://qg.test' });
  assert.match(mailer.sentForTests.at(-1).subject, /Rappel : facture F-/);
  // pas de doublon juste après
  await call('POST', '/ines/ronde');
  assert.equal((await call('GET', '/ines')).questions.filter((x) => x.type === 'devis' || x.type === 'retard').length, 0);
});

test('réglages : Inès peut ne plus classer seule les refus', async () => {
  await call('PATCH', '/ines/reglages', { classerRefus: false });
  const p = await db.addProspect({ nom: 'Petit', email: 'x@petit.fr', statut: 'repondu', a_repondu: true, reponse_extrait: 'stop' });
  await call('POST', '/ines/ronde');
  assert.equal((await db.getProspect(p.id)).statut, 'repondu');
  assert.ok((await call('GET', '/ines')).questions.some((q) => q.ref === p.id));
});

test('le statut général compte les questions d\'Inès', async () => {
  const st = await call('GET', '/status');
  assert.ok(st.ines.questions >= 1);
});
