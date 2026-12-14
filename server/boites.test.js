// Changement d'adresse d'envoi : la boîte de SK pour les nouvelles conversations, la boîte d'origine pour finir
// les siennes, lecture des deux, montée en charge de la boîte neuve, prudence quand une boîte ne se lit plus.
// Sans réseau : boîtes d'envoi factices, fausses boîtes IMAP, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'keo.exemple@gmail.test';
process.env.SMTP_PASS = 'mdp-de-test-origine';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SK_SMTP_USER', 'SK_SMTP_PASS', 'SK_SMTP_HOST', 'SK_IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

const SK = 'contact@sk-exemple.test';
const brancherSk = () => { process.env.SK_SMTP_USER = SK; process.env.SK_SMTP_PASS = 'mdp-de-test-sk'; };

let db; let api; let autopilot; let mailer; let adresses; let ines;
const call = async (method, path, body = {}) => {
  const r = await api.handle({ method, path, body, query: {} });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();
const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', telephone: '06 00 00 00 00', site: 'Paris' };
const MESSAGE = [
  'Bonjour,',
  "En parcourant votre site, j'ai noté que l'atelier Solario accompagne de nombreux clients depuis longtemps. Je n'ai pas trouvé de moyen de réserver un créneau en ligne : il semble que tout passe par le téléphone ou par le formulaire.",
  'SK Automation mettrait en place une prise de rendez-vous en ligne reliée à vos agendas, avec confirmation et rappel envoyés automatiquement au client, pour que vos collaborateurs gagnent du temps.',
  'Seriez-vous disponible pour un échange de 15 minutes cette semaine ou la suivante, sans engagement ?',
  "Bonne journée,\nKéo Castel\nCo-Fondateur · SK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.",
].join('\n\n');
const fiche = (nom, domaine, extra = {}) => ({ nom, email: `contact@${domaine}`, canal: 'email', statut: 'approuve', score: 80, objet: `Prise de rendez-vous chez ${nom}`, message: MESSAGE.replace('Solario', nom), site: `https://${domaine}`, ...extra });
// Domaines inventés : on répond à la place du DNS (le résultat est gardé en cache).
const recoitDesMails = (domaine) => adresses.domaineRecoitMails(domaine, { resolveMx: async () => [{ exchange: 'mx.exemple.fr', priority: 10 }] });
const dernierEnvoi = () => mailer.sentForTests.at(-1);
const expediteur = (m) => (typeof m.from === 'string' ? m.from : m.from.address);

const mail = (from, sujet, corps) => [`From: ${from}`, `Subject: ${sujet}`, 'Content-Type: text/plain; charset=UTF-8', '', corps].join('\r\n');
function fauxImap(boite, messages, { panne = false } = {}) {
  return {
    boite,
    async connect() { if (panne) throw new Error('identifiants refusés'); },
    async getMailboxLock() { return { release() {} }; }, async logout() {},
    async search(q) { return q.or ? messages.filter((m) => /mailer-daemon/i.test(m.from)).map((m) => m.uid) : messages.map((m) => m.uid); },
    async *fetch(uids, query) {
      for (const m of messages) if (uids.includes(m.uid)) yield query.envelope ? { uid: m.uid, envelope: { from: [{ address: m.from }] }, internalDate: new Date(m.date) } : { uid: m.uid, source: Buffer.from(m.source) };
    },
    async fetchOne(uid) { const m = messages.find((x) => String(x.uid) === String(uid)); return m ? { source: Buffer.from(m.source) } : null; },
  };
}
function fauxEnvoyes(boite, envoyes, { panne = false } = {}) {
  return {
    boite,
    async connect() { if (panne) throw new Error('identifiants refusés'); }, async logout() {}, async getMailboxLock() { return { release() {} }; },
    async list() { return [{ path: 'INBOX' }, { path: 'Envoyés', specialUse: '\\Sent' }]; },
    async search(q) { return envoyes.map((m, i) => ({ ...m, uid: i + 1 })).filter((m) => m.to === q.to).map((m) => m.uid); },
    async *fetch(uids) { for (const uid of uids) yield { uid, internalDate: new Date(envoyes[uid - 1].date) }; },
  };
}

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  adresses = await import('./adresses.js');
  ines = await import('./ines.js');
  await db.updateSettings({ sender, warmup: false, dryRun: false, autoRelance: true, dailyCap: 30, relanceCap: 40 });
});

test('une seule boîte (avant le changement) : rien ne change, la conversation retient sa boîte', async () => {
  assert.equal(mailer.boiteParDefaut(), 'origine');
  assert.deepEqual(mailer.boitesEnvoi(), ['origine']);
  await recoitDesMails('avant-exemple.fr');
  const p = await db.addProspect(fiche('Avantis', 'avant-exemple.fr'));
  await autopilot.sendFirst(p);
  assert.equal(expediteur(dernierEnvoi()), 'keo.exemple@gmail.test');
  assert.equal((await db.getProspect(p.id)).boite, 'origine');
  await db.deleteProspect(p.id);
});

test('boîte de SK branchée : les nouvelles conversations partent d\'elle, les anciennes se terminent avec la boîte d\'origine', async () => {
  // Conversation commencée avant le changement : rien d'enregistré sur sa boîte (comme en production).
  const ancienne = await db.addProspect(fiche('Ancienna', 'ancienna-exemple.fr', { statut: 'envoye', date_envoi: jours(5), message_id: '<a@gmail>' }));
  brancherSk();
  assert.equal(mailer.boiteParDefaut(), 'sk');
  assert.deepEqual(mailer.boitesEnvoi().sort(), ['origine', 'sk']);
  assert.equal(mailer.fromAddress(), SK);

  await recoitDesMails('nouvella-exemple.fr');
  const neuve = await db.addProspect(fiche('Nouvella', 'nouvella-exemple.fr'));
  await autopilot.sendFirst(neuve);
  const premier = dernierEnvoi();
  assert.equal(expediteur(premier), SK);
  assert.match(premier.headers['List-Unsubscribe'], /contact@sk-exemple\.test/, 'la désinscription renvoie vers la boîte qui a écrit');
  assert.equal((await db.getProspect(neuve.id)).boite, 'sk');
  assert.equal(await db.sentToday('boite_sk'), 1);

  // La relance de l'ancienne conversation part de la boîte d'origine, dans le même fil.
  await call('POST', `/prospects/${ancienne.id}/relance`);
  const relance = dernierEnvoi();
  assert.equal(expediteur(relance), 'keo.exemple@gmail.test');
  assert.equal(relance.inReplyTo, '<a@gmail>');
  assert.equal(await db.sentToday('boite_sk'), 1, 'une relance depuis la boîte d\'origine ne compte pas pour la boîte neuve');

  // Et celle d'une nouvelle conversation part de la boîte de SK.
  await db.updateProspect(neuve.id, { date_envoi: jours(5) });
  await call('POST', `/prospects/${neuve.id}/relance`);
  assert.equal(expediteur(dernierEnvoi()), SK);
  assert.equal(await db.sentToday('boite_sk'), 2);

  // Les e-mails du QG à toi (test de la boîte) partent de la boîte de SK.
  const t = await call('POST', '/autopilot/test-email', {});
  assert.equal(t.to, SK);
  const st = await call('GET', '/autopilot');
  assert.deepEqual(st.boites.map((b) => [b.boite, b.nouvelles]).sort(), [['origine', false], ['sk', true]]);
  for (const id of [ancienne.id, neuve.id]) await db.deleteProspect(id);
});

test('boîte neuve : 10 e-mails le premier jour, puis +2 par jour d\'envoi ; les relances de l\'ancienne boîte continuent', async () => {
  const ancienne = await db.addProspect(fiche('Relancia', 'relancia-exemple.fr', { statut: 'envoye', date_envoi: jours(5) }));
  const neuve = await db.addProspect(fiche('Attentia', 'attentia-exemple.fr'));
  let r = await autopilot.rampeSk();
  assert.deepEqual([r.plafond, r.envoyes, r.place], [10, 2, 8]);
  while ((await db.sentToday('boite_sk')) < 10) await db.countSend('boite_sk');
  const a = await autopilot.nextAction();
  assert.equal(a.type, 'relance', 'boîte de SK pleine : le nouveau message attend, la relance de l\'ancienne boîte part');
  assert.equal(a.p.id, ancienne.id);
  // Deux jours d'envoi passés : 14 aujourd'hui.
  await db.store().sendInc(jours(1).slice(0, 10), 'boite_sk');
  await db.store().sendInc(jours(2).slice(0, 10), 'boite_sk');
  r = await autopilot.rampeSk();
  assert.equal(r.plafond, 14);
  const b = await autopilot.nextAction();
  assert.ok(b.type === 'email' ? b.p.id === neuve.id : b.p.id === ancienne.id);
  assert.equal((await autopilot.fileAttente(await db.settings())).parJour, 14, 'la chasse se règle sur ce que la boîte neuve peut envoyer');
  for (const id of [ancienne.id, neuve.id]) await db.deleteProspect(id);
});

test('lecture des deux boîtes : une réponse arrivée dans l\'une ou l\'autre est vue', async () => {
  const a = await db.addProspect(fiche('Origina', 'origina-exemple.fr', { statut: 'envoye', date_envoi: jours(3) }));
  const b = await db.addProspect(fiche('Skara', 'skara-exemple.fr', { statut: 'envoye', date_envoi: jours(3), boite: 'sk' }));
  const clients = [
    fauxImap('origine', [{ uid: 7, from: 'contact@origina-exemple.fr', date: jours(1), source: mail('contact@origina-exemple.fr', 'Re: Prise de rendez-vous', 'Bonjour, oui ça m\'intéresse, appelez-moi.') }]),
    fauxImap('sk', [{ uid: 3, from: 'contact@skara-exemple.fr', date: jours(1), source: mail('contact@skara-exemple.fr', 'Re: Prise de rendez-vous', 'Merci, je ne souhaite pas être contacté.') }]),
  ];
  const r = await autopilot.syncInbox({ clients });
  assert.deepEqual(r, { replies: 2, bounces: 0 });
  assert.equal((await db.getProspect(a.id)).statut, 'repondu');
  assert.equal((await db.getProspect(b.id)).statut, 'stop');
  for (const id of [a.id, b.id]) await db.deleteProspect(id);
});

test('une boîte illisible : l\'autre est lue quand même, et ses relances attendent la prochaine lecture réussie', async () => {
  const vieille = await db.addProspect(fiche('Vetera', 'vetera-exemple.fr', { statut: 'envoye', date_envoi: jours(6) }));
  const recente = await db.addProspect(fiche('Recentia', 'recentia-exemple.fr', { statut: 'envoye', date_envoi: jours(5), boite: 'sk' }));
  await db.store().sendInc(jours(3).slice(0, 10), 'boite_sk');
  for (let i = 0; i < 10; i += 1) await db.store().sendInc(jours(4 + i).slice(0, 10), 'boite_sk'); // boîte de SK rodée
  const repondu = await db.addProspect(fiche('Repondia', 'repondia-exemple.fr', { statut: 'envoye', date_envoi: jours(3), boite: 'sk' }));
  const clients = [
    fauxImap('origine', [], { panne: true }),
    fauxImap('sk', [{ uid: 9, from: 'contact@repondia-exemple.fr', date: jours(1), source: mail('contact@repondia-exemple.fr', 'Re: Prise de rendez-vous', 'Bonjour, envoyez-moi vos tarifs.') }]),
  ];
  const r = await autopilot.syncInbox({ clients });
  assert.equal(r.replies, 1, 'la boîte de SK a été lue');
  assert.equal((await db.getProspect(repondu.id)).statut, 'repondu');
  assert.ok((await db.journal(20)).some((l) => /Lecture des réponses impossible \(boîte d'origine\) : identifiants refusés/.test(l.msg)));
  const a = await autopilot.nextAction();
  assert.equal(a?.p.id, recente.id, 'la relance de la boîte d\'origine attend : le prospect a peut-être répondu');
  assert.deepEqual((await call('GET', '/autopilot')).lectureKo, ['origine']);
  // Les deux boîtes en panne : l'erreur remonte comme avant, et aucune relance ne part.
  await assert.rejects(autopilot.syncInbox({ clients: [fauxImap('origine', [], { panne: true }), fauxImap('sk', [], { panne: true })] }), /identifiants refusés/);
  assert.equal(await autopilot.nextAction(), null);
  // Lecture revenue : les relances reprennent.
  await autopilot.syncInbox({ clients: [fauxImap('origine', []), fauxImap('sk', [])] });
  assert.equal((await autopilot.nextAction())?.type, 'relance');
  for (const id of [vieille.id, recente.id, repondu.id]) await db.deleteProspect(id);
});

test('Inès vérifie les messages envoyés des deux boîtes avant de répondre seule', async () => {
  const depuis = jours(1);
  const tu = [{ to: 'contact@reponsia-exemple.fr', date: jours(0.5) }];
  assert.equal(await mailer.dejaEcrit('contact@reponsia-exemple.fr', depuis, { clients: [fauxEnvoyes('origine', []), fauxEnvoyes('sk', tu)] }), true, 'réponse envoyée depuis la boîte de SK');
  assert.equal(await mailer.dejaEcrit('contact@reponsia-exemple.fr', depuis, { clients: [fauxEnvoyes('origine', []), fauxEnvoyes('sk', [])] }), false);
  assert.equal(await mailer.dejaEcrit('contact@reponsia-exemple.fr', depuis, { clients: [fauxEnvoyes('origine', [], { panne: true }), fauxEnvoyes('sk', [])] }), null, 'une boîte illisible : dans le doute, rien ne part seul');
});

test('Inès répond depuis la boîte de la conversation', async () => {
  const p = await db.addProspect(fiche('Fila', 'fila-exemple.fr', { statut: 'repondu', a_repondu: true, date_envoi: jours(4), message_id: '<f@gmail>', reponse_extrait: 'Bonjour, quels sont vos délais ?' }));
  await db.setState('ines', { questions: [{ id: 'q-fila', type: 'reponse', ref: p.id, statut: 'ouverte', titre: 'Réponse à Fila', options: [{ id: 'envoyer', label: 'Envoyer' }], texte: 'Bonjour,\n\nMerci pour votre retour. Nos délais dépendent du projet : quand puis-je vous appeler pour en parler ?\n\nKéo Castel', created_at: jours(0.2) }] });
  await call('POST', '/ines/questions/q-fila', { choix: 'envoyer' });
  const m = dernierEnvoi();
  assert.equal(m.to[0].address, 'contact@fila-exemple.fr');
  assert.equal(expediteur(m), 'keo.exemple@gmail.test', 'conversation commencée avec la boîte d\'origine');
  assert.equal(m.inReplyTo, '<f@gmail>');
  await db.deleteProspect(p.id);
});

test('tests de connexion : une ligne par boîte', async () => {
  const r = await call('POST', '/check');
  const lignes = r.filter((c) => /Envoi des e-mails/.test(c.label)).map((c) => c.label);
  assert.deepEqual(lignes.sort(), ['Envoi des e-mails (contact@sk-exemple.test)', 'Envoi des e-mails (keo.exemple@gmail.test)']);
});
