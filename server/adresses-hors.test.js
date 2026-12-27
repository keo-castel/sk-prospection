// Adresses qui ne sont pas celles de l'entreprise (exemple, médiateur, service, faute de frappe) et e-mails revenus :
// le QG ne leur écrit plus, arrête les relances, et bascule la fiche sur le téléphone.
// Sans réseau : boîte d'envoi factice, fausse boîte IMAP, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-7f1a';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let autopilot; let adresses; let rules; let site;
const call = async (method, path, body = {}, query = {}) => {
  const r = await api.handle({ method, path, body, query });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();
const mail = (from, sujet, corps) => [`From: ${from}`, `Subject: ${sujet}`, 'Content-Type: text/plain; charset=UTF-8', '', corps].join('\r\n');
function fauxImap(messages) {
  return {
    async connect() {}, async getMailboxLock() { return { release() {} }; }, async logout() {},
    async search(q) { return q.or ? messages.filter((m) => /mailer-daemon/i.test(m.from)).map((m) => m.uid) : messages.map((m) => m.uid); },
    async *fetch(uids, query) {
      for (const m of messages) if (uids.includes(m.uid)) yield query.envelope ? { uid: m.uid, envelope: { from: [{ address: m.from }], date: new Date(m.date) } } : { uid: m.uid, source: Buffer.from(m.source) };
    },
    async fetchOne(uid) { const m = messages.find((x) => String(x.uid) === String(uid)); return m ? { source: Buffer.from(m.source) } : null; },
  };
}

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  adresses = await import('./adresses.js');
  rules = await import('./rules.js');
  site = await import('./site.js');
  await db.updateSettings({ autoRelance: true, dryRun: false, sender: { nom: 'Kéo Test', societe: 'SK Automation', fonction: 'Fondateur', telephone: '0600000000', site: '', email: '' } });
});

test('adresses hors entreprise : exemple, médiateur, service et faute de frappe sont reconnus', () => {
  const r = adresses.adresseHorsEntreprise;
  for (const e of ['contact@ex.com', 'info@website.com', 'prenom.nom@valoris-exemple.fr', 'contact@votre-site.fr']) assert.equal(r(e), 'exemple', e);
  for (const e of ['contact@medimmoconso.fr', 'contact@mediateur-conso-exemple.fr', 'contact@renovim-mediation.org']) assert.equal(r(e), 'mediateur', e);
  for (const e of ['seo@agence-renovim.fr', 'dpd@valoris-exemple.fr', 'rgpd@valoris-exemple.fr']) assert.equal(r(e), 'service', e);
  for (const e of ['contac@valoris-exemple.fr', 'contcat@valoris-exemple.fr', 'acceuil@valoris-exemple.fr']) assert.equal(r(e), 'faute', e);
  // Adresses ordinaires : rien à redire (variantes courantes comprises).
  for (const e of ['contact@valoris-exemple.fr', 'infos@valoris-exemple.fr', 'contacts@valoris-exemple.fr', 'accueil@valoris-exemple.fr',
    'jean.martin@valoris-exemple.fr', 'contact@mediatheque-exemple.fr', 'commercial@valoris-exemple.fr']) assert.equal(r(e), null, e);
});

test('chasse : une adresse hors entreprise n\'est jamais retenue, la vraie passe devant', () => {
  const classees = site.rankEmails(['contact@medimmoconso.fr', 'seo@agence-renovim.fr', 'contact@ex.com', 'bonjour@valoris-exemple.fr'], 'valoris-exemple.fr', null);
  assert.deepEqual(classees, ['bonjour@valoris-exemple.fr']);
});

test('validateur : adresse hors entreprise bloquante pour de bon, autre domaine bloquant tant qu\'on n\'a pas confirmé', () => {
  const base = { nom: 'Valoris', site: 'https://valoris-exemple.fr', audit: { domain: 'valoris-exemple.fr' }, email_source: 'site' };
  const m = { objet: 'Le site de Valoris', corps: rules.buildMessage({ ...base, secteur: 'plomberie', besoins: ['pas_devis_en_ligne'] }, { nom: 'Kéo Test', societe: 'SK Automation' }).corps };
  const sender = { nom: 'Kéo Test', societe: 'SK Automation' };
  const v1 = rules.validateMessage(m, { ...base, email: 'contact@ex.com' }, { sender });
  assert.ok(!v1.ok);
  assert.ok(v1.fermes.some((l) => /exemple/.test(l)), 'adresse d\'exemple : erreur ferme');
  const v2 = rules.validateMessage(m, { ...base, email: 'contact@partenaire-renovim.fr' }, { sender });
  assert.ok(!v2.ok, 'adresse sur un autre domaine : plus de départ automatique');
  assert.deepEqual(v2.derogeables, ['domaine_email']);
  const v3 = rules.validateMessage(m, { ...base, email: 'contact@partenaire-renovim.fr', derogations: ['domaine_email'] }, { sender });
  assert.ok(v3.ok, '« Approuver quand même » lève ce point');
  const v4 = rules.validateMessage(m, { ...base, email: 'contact@valoris-exemple.fr' }, { sender });
  assert.ok(v4.ok, v4.errors.join(' ; '));
});

test('relance : premier e-mail parti chez un médiateur, les relances s\'arrêtent et la fiche passe dans « À appeler »', async () => {
  const p = await db.addProspect({ nom: 'Valoris Immo', email: 'contact@medimmoconso.fr', email_source: 'site', telephone: '01 23 45 67 89', canal: 'email', statut: 'envoye', date_envoi: jours(5), objet: 'Votre site', message: 'Bonjour' });
  assert.equal(await autopilot.sendRelance(p), null, 'aucune relance ne part');
  const apres = await db.getProspect(p.id);
  assert.equal(apres.statut, 'a_appeler');
  assert.equal(apres.adresse_hors, 'mediateur');
  assert.match(apres.script_appel || '', /Présentation/);
  await db.deleteProspect(p.id);
});

test('e-mail revenu : avec un téléphone la fiche passe dans « À appeler », sans téléphone elle reste en erreur', async () => {
  const a = await db.addProspect({ nom: 'Renovim A', email: 'contact@renovim-a-exemple.fr', telephone: '01 23 45 67 80', canal: 'email', statut: 'envoye', date_envoi: jours(1) });
  const b = await db.addProspect({ nom: 'Renovim B', email: 'contact@renovim-b-exemple.fr', canal: 'email', statut: 'envoye', date_envoi: jours(1) });
  const client = fauxImap([
    { uid: 1, from: 'mailer-daemon@googlemail.com', date: jours(0.5), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Address not found: contact@renovim-a-exemple.fr') },
    { uid: 2, from: 'mailer-daemon@googlemail.com', date: jours(0.4), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Address not found: contact@renovim-b-exemple.fr') },
  ]);
  const r = await autopilot.syncInbox({ client });
  assert.equal(r.bounces, 2);
  const ra = await db.getProspect(a.id);
  assert.equal(ra.statut, 'a_appeler');
  assert.ok(ra.bounce, 'le retour compte toujours pour la sécurité de la boîte d\'envoi');
  assert.match(ra.script_appel || '', /Présentation/);
  const rb = await db.getProspect(b.id);
  assert.equal(rb.statut, 'erreur');
  assert.ok(rb.bounce);

  // À l'appel, l'entreprise donne la bonne adresse : l'e-mail promis part tout de suite, la conversation recommence.
  const { suivi } = await call('GET', `/telephone/${a.id}`);
  const apres = await call('POST', `/prospects/${a.id}/appel/email`, { email: 'bonjour@renovim-a-exemple.fr', ...suivi });
  assert.equal(apres.statut, 'envoye');
  assert.ok(Date.now() - new Date(apres.date_envoi) < 60_000);
  assert.ok(!apres.bounce);
  assert.equal(apres.email, 'bonjour@renovim-a-exemple.fr');
  for (const p of [a, b]) await db.deleteProspect(p.id);
});

test('e-mail revenu : le site affichait une autre adresse, on la tente avant le téléphone (une seule fois par adresse)', async () => {
  const c = await db.addProspect({ nom: 'Toitavo', email: 'contact@toitavo-exemple.fr', emails: ['contact@toitavo-exemple.fr', 'toitavo@toitavo-exemple.fr'], telephone: '01 23 45 67 81', canal: 'email', statut: 'envoye', date_envoi: jours(1), objet: 'Votre site', message: 'Bonjour' });
  const rebond = (uid, adr) => ({ uid, from: 'mailer-daemon@googlemail.com', date: jours(0.3), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', `Address not found: ${adr}`) });
  await autopilot.syncInbox({ client: fauxImap([rebond(11, 'contact@toitavo-exemple.fr')]) });
  const r1 = await db.getProspect(c.id);
  assert.equal(r1.statut, 'approuve', 'le message approuvé repart');
  assert.equal(r1.email, 'toitavo@toitavo-exemple.fr');
  assert.ok(!r1.date_envoi && !r1.bounce);
  assert.deepEqual(r1.emails_ko, ['contact@toitavo-exemple.fr']);
  assert.equal(r1.rebonds, 1, 'le retour reste compté pour la sécurité de la boîte');
  // La deuxième adresse revient aussi : plus rien à tenter, téléphone.
  await db.updateProspect(c.id, { statut: 'envoye', date_envoi: jours(0.2) });
  await autopilot.syncInbox({ client: fauxImap([rebond(12, 'toitavo@toitavo-exemple.fr')]) });
  const r2 = await db.getProspect(c.id);
  assert.equal(r2.statut, 'a_appeler');
  assert.ok(r2.bounce);
  assert.deepEqual(r2.emails_ko, ['contact@toitavo-exemple.fr', 'toitavo@toitavo-exemple.fr']);
  await db.deleteProspect(c.id);
});

test('adresses du site : celle au nom de l\'entreprise passe avant un contact@ générique', () => {
  assert.deepEqual(site.rankEmails(['contact@segvo-exemple.fr', 'segvo-exemple@segvo-exemple.fr'], 'segvo-exemple.fr').slice(0, 1), ['segvo-exemple@segvo-exemple.fr']);
  assert.deepEqual(site.rankEmails(['contact@atelier-exemple.fr', 'info@atelier-exemple.fr'], 'atelier-exemple.fr').length, 2);
});

test('même entreprise : un mot de marque commun suffit, les mots du métier ne comptent pas', () => {
  const m = adresses.memeEntreprise;
  assert.ok(m('contact@valoris-btp.fr', 'valoris-etancheite.fr'), 'même marque, autre activité');
  assert.ok(m('contact@kinagest-immobilier.com', 'kinagest-developpement.com'));
  assert.ok(m('ag12@renovim21france.fr', 'renovim21-pontoise.com'), 'réseau de franchise');
  assert.ok(!m('contact@immobilier-conseil.fr', 'conseil-immobilier-valoris.fr'), 'seuls des mots du métier en commun');
  assert.ok(!m('contact@partenaire-renovim.fr', 'valoris-exemple.fr'));
});

test('pause sur e-mails revenus : après une reprise, les anciens retours ne remettent plus en pause', async () => {
  const fiches = [];
  // 10 e-mails partis il y a 3 jours, dont 2 revenus : 20 %, au-dessus du seuil.
  for (let i = 0; i < 10; i++) {
    fiches.push(await db.addProspect({ nom: `Batiflo ${i}`, email: `contact@batiflo-${i}-exemple.fr`, canal: 'email', statut: i < 2 ? 'a_appeler' : 'envoye', date_envoi: jours(3), bounce: i < 2, objet: 'Votre site', message: 'Bonjour' }));
  }
  const tard = await db.addProspect({ nom: 'Batiflo tardif', email: 'contact@batiflo-tard-exemple.fr', canal: 'email', statut: 'envoye', date_envoi: jours(3), objet: 'Votre site', message: 'Bonjour' });
  fiches.push(tard);
  await autopilot.start();
  // Un retour tardif d'un e-mail parti AVANT la reprise : l'autopilote continue.
  const rebond = { uid: 31, from: 'mailer-daemon@googlemail.com', date: jours(0.1), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Address not found: contact@batiflo-tard-exemple.fr') };
  await autopilot.syncInbox({ client: fauxImap([rebond]) });
  assert.equal((await db.getState('autopilot')).running, true, 'les anciens envois ne comptent plus après la reprise');
  // Des envois faits APRÈS la reprise qui reviennent en nombre : là, pause.
  for (const p of fiches.slice(2, 10)) await db.updateProspect(p.id, { date_envoi: new Date().toISOString(), bounce: false });
  for (const p of fiches.slice(2, 4)) await db.updateProspect(p.id, { bounce: true, statut: 'a_appeler' });
  const neuf = await db.addProspect({ nom: 'Batiflo neuf', email: 'contact@batiflo-neuf-exemple.fr', canal: 'email', statut: 'envoye', date_envoi: new Date().toISOString(), objet: 'Votre site', message: 'Bonjour' });
  const neuf2 = await db.addProspect({ nom: 'Batiflo neuf 2', email: 'contact@batiflo-neuf2-exemple.fr', canal: 'email', statut: 'envoye', date_envoi: new Date().toISOString(), objet: 'Votre site', message: 'Bonjour' });
  fiches.push(neuf, neuf2);
  const rebond2 = { uid: 32, from: 'mailer-daemon@googlemail.com', date: new Date().toISOString(), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification (Failure)', 'Address not found: contact@batiflo-neuf-exemple.fr') };
  await autopilot.syncInbox({ client: fauxImap([rebond2]) });
  const st = await db.getState('autopilot');
  assert.equal(st.running, false, 'trop de retours parmi les nouveaux envois : pause');
  assert.match(st.pausedReason || '', /revenus en erreur/);
  await autopilot.stop();
  for (const p of fiches) await db.deleteProspect(p.id);
});
