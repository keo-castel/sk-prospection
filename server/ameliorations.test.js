// Améliorations : relève du courrier sur toutes les conversations, listes au-delà de 1 000 fiches, remise en file,
// « Annuler » après Stop / Refusé / Écarté, alertes et résumé par e-mail, veilleur externe, test de délivrabilité.
// Sans réseau : fausse boîte IMAP, boîte d'envoi factice, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-7f1a';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let autopilot; let mailer; let supervision;
const call = async (method, path, body = {}, query = {}) => {
  const r = await api.handle({ method, path, body, query });
  if (r.status >= 400) throw Object.assign(new Error(r.json.error), { status: r.status });
  return r.json;
};
const jours = (n) => new Date(Date.now() - n * 86400_000).toISOString();
const mail = (from, sujet, corps, extra = []) => [`From: ${from}`, `Subject: ${sujet}`, 'Content-Type: text/plain; charset=UTF-8', ...extra, '', corps].join('\r\n');

// Fausse boîte IMAP : même interface qu'ImapFlow pour ce que lit checkInbox.
function fauxImap(messages) {
  const appels = { search: 0, fetchOne: 0 };
  return {
    appels,
    async connect() {},
    async getMailboxLock() { return { release() {} }; },
    async logout() {},
    async search(q) {
      appels.search += 1;
      if (q.or) return messages.filter((m) => /mailer-daemon|postmaster/i.test(m.from)).map((m) => m.uid);
      const depuis = new Date(q.since);
      depuis.setUTCHours(0, 0, 0, 0);
      return messages.filter((m) => new Date(m.recu || m.date) >= depuis).map((m) => m.uid);
    },
    async *fetch(uids, query) {
      for (const m of messages) {
        if (!uids.includes(m.uid)) continue;
        yield query.envelope
          ? { uid: m.uid, envelope: { from: [{ address: m.from }], date: new Date(m.date) }, ...(query.internalDate && m.recu ? { internalDate: new Date(m.recu) } : {}) }
          : { uid: m.uid, source: Buffer.from(m.source) };
      }
    },
    async fetchOne(uid) {
      appels.fetchOne += 1;
      const m = messages.find((x) => String(x.uid) === String(uid));
      return m ? { source: Buffer.from(m.source) } : null;
    },
  };
}

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  mailer = await import('./mailer.js');
  supervision = await import('./supervision.js');
  await db.updateSettings({ autoRelance: true, dryRun: false });
});

// ---------- Relève du courrier ----------
test('relève : 400 conversations lues en une passe, la plus ancienne comprise, adresse exacte seulement', async () => {
  const prospects = Array.from({ length: 400 }, (_, i) => ({ id: `p${i}`, email: `contact@valoris-${i}.fr`, date_envoi: jours(16 - i * 0.04) }));
  const messages = [
    // Réponse de la plus ancienne conversation (au-delà des 300 plus récentes lues avant).
    { uid: 10, from: 'contact@valoris-0.fr', date: jours(2), source: mail('contact@valoris-0.fr', 'Re: Vos chantiers', 'Bonjour, oui, appelez-moi jeudi.') },
    // Absence puis vraie réponse : la vraie réponse compte.
    { uid: 11, from: 'contact@valoris-399.fr', date: jours(0.5), source: mail('contact@valoris-399.fr', 'Absent', "Je suis absent jusqu'au 5.", ['Auto-Submitted: auto-replied']) },
    { uid: 12, from: 'contact@valoris-399.fr', date: jours(0.2), source: mail('contact@valoris-399.fr', 'Re: Vos chantiers', 'Pas intéressé, merci.') },
    // Une adresse qui en contient une autre n'est pas le prospect.
    { uid: 13, from: 'ancien.contact@valoris-5.fr', date: jours(1), source: mail('ancien.contact@valoris-5.fr', 'Bonjour', 'Autre chose.') },
    // Message reçu bien avant notre premier e-mail : ce n'est pas une réponse.
    { uid: 14, from: 'contact@valoris-200.fr', date: jours(30), source: mail('contact@valoris-200.fr', 'Ancien', 'Ancien échange.') },
    // Rapport de non-distribution.
    { uid: 15, from: 'mailer-daemon@googlemail.com', date: jours(1), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification', 'Address not found: contact@valoris-42.fr') },
  ];
  const client = fauxImap(messages);
  const { replies, bounces } = await mailer.checkInbox(prospects, { client });
  assert.deepEqual(replies.map((r) => r.id).sort(), ['p0', 'p399']);
  assert.equal(replies.find((r) => r.id === 'p399').stop, true);
  assert.equal(replies.find((r) => r.id === 'p0').stop, false);
  assert.deepEqual(bounces, ['p42']);
  // Deux recherches (courrier, rapports d'erreur) au lieu d'une par conversation.
  assert.equal(client.appels.search, 2);
  assert.equal(client.appels.fetchOne, 3);
});

test('relève : une réponse à une vieille conversation est vue même avec plus de 300 conversations en cours', async () => {
  const ids = [];
  for (let i = 0; i < 320; i += 1) {
    const p = await db.addProspect({ nom: `Renovim ${i}`, email: `contact@renovim-${i}.fr`, canal: 'email', statut: i ? 'envoye' : 'relance', date_envoi: jours(i ? 1 + i * 0.01 : 15), relances: i ? [] : [{ date: jours(11) }, { date: jours(5) }] });
    ids.push(p.id);
  }
  const client = fauxImap([{ uid: 1, from: 'contact@renovim-0.fr', date: jours(1), source: mail('contact@renovim-0.fr', 'Re: Vos chantiers', 'Bonjour, rappelez-moi demain matin.') }]);
  const r = await autopilot.syncInbox({ client });
  assert.equal(r.replies, 1);
  const p = await db.getProspect(ids[0]);
  assert.equal(p.statut, 'repondu');
  assert.ok(p.a_repondu);
  for (const id of ids) await db.deleteProspect(id);
});

// ---------- Listes ----------
test('listes : pages, ordre croissant et filtre d\'ancienneté', async () => {
  const ids = [];
  for (let i = 0; i < 25; i += 1) ids.push((await db.addProspect({ nom: `Kinagest ${i}`, email: `k${i}@kinagest-exemple.fr`, canal: 'email', statut: 'envoye', date_envoi: jours(i) })).id);
  const page1 = await db.listProspects({ statut: 'envoye', order: 'date_envoi', limit: 10 });
  const page2 = await db.listProspects({ statut: 'envoye', order: 'date_envoi', limit: 10, offset: 10 });
  assert.equal(page1.length, 10);
  assert.equal(page2.length, 10);
  assert.ok(!page2.some((p) => page1.some((x) => x.id === p.id)));
  const anciens = await db.listProspects({ statut: 'envoye', envoye_avant: jours(20), order: 'date_envoi', asc: true });
  assert.equal(anciens.length, 5);
  assert.equal(anciens[0].nom, 'Kinagest 24');
  // Par l'API : 200 par défaut, « Afficher plus » avec offset.
  const l = await call('GET', '/prospects', {}, { statut: 'en_cours', limit: '7', offset: '7' });
  assert.equal(l.length, 7);
  for (const id of ids) await db.deleteProspect(id);
});

test('autopilote : la relance la plus en retard part d\'abord, même derrière beaucoup de conversations récentes', async () => {
  const ids = [];
  for (let i = 0; i < 40; i += 1) ids.push((await db.addProspect({ nom: `Synexa ${i}`, email: `s${i}@synexa-exemple.fr`, canal: 'email', statut: 'envoye', date_envoi: jours(0.5 + i * 0.05) })).id);
  const vieux = await db.addProspect({ nom: 'Solario Vieux', email: 'contact@solario-exemple.fr', canal: 'email', statut: 'envoye', date_envoi: jours(6) });
  ids.push(vieux.id);
  const a = await autopilot.nextAction();
  assert.equal(a?.type, 'relance');
  assert.equal(a.p.id, vieux.id);
  for (const id of ids) await db.deleteProspect(id);
});

// ---------- Remettre en file ----------
test('remettre en file : erreur d\'envoi, erreur de relance, adresse revenue en erreur puis corrigée', async () => {
  const a = await db.addProspect({ nom: 'Valoris A', email: 'a@valoris-exemple.fr', canal: 'email', statut: 'erreur', erreur: 'Refus du serveur', essais_envoi: 3 });
  const r1 = await call('POST', `/prospects/${a.id}/remettre-en-file`);
  assert.equal(r1.statut, 'approuve');
  assert.equal(r1.essais_envoi, 0);
  assert.ok(!r1.erreur);
  await assert.rejects(call('POST', `/prospects/${a.id}/remettre-en-file`), (e) => e.status === 409);

  const b = await db.addProspect({ nom: 'Valoris B', email: 'b@valoris-exemple.fr', canal: 'email', statut: 'erreur', date_envoi: jours(12), relances: [{ date: jours(8) }] });
  assert.equal((await call('POST', `/prospects/${b.id}/remettre-en-file`)).statut, 'relance');

  const c = await db.addProspect({ nom: 'Valoris C', email: 'faux@valoris-exemple.fr', canal: 'email', statut: 'erreur', date_envoi: jours(1), bounce: true, erreur: 'E-mail non distribué (adresse invalide)' });
  await assert.rejects(call('POST', `/prospects/${c.id}/remettre-en-file`), (e) => e.status === 409 && /corrige/.test(e.message));
  await call('PATCH', `/prospects/${c.id}`, { email: 'contact@valoris-exemple.fr' });
  const r3 = await call('POST', `/prospects/${c.id}/remettre-en-file`);
  assert.equal(r3.statut, 'approuve');
  assert.ok(!r3.date_envoi, 'le premier e-mail n\'est jamais arrivé : il repartira');
  assert.ok(!r3.bounce);
  for (const p of [a, b, c]) await db.deleteProspect(p.id);
});

// ---------- Annuler ----------
test('annuler : Stop retire l\'adresse de l\'opposition qu\'il avait ajoutée, Refusé et Écarté reprennent leur statut', async () => {
  const p = await db.addProspect({ nom: 'Renovim Stop', email: 'contact@renovim-stop.fr', canal: 'email', statut: 'repondu', a_repondu: true });
  const s = await call('PATCH', `/prospects/${p.id}`, { statut: 'stop' });
  assert.equal(s.statut_avant, 'repondu');
  assert.equal(s.opposition_ajoutee, true);
  assert.ok(await db.isOpposed('contact@renovim-stop.fr'));
  await call('POST', `/prospects/${p.id}/retablir`, { statut: s.statut_avant, retirer_opposition: s.opposition_ajoutee });
  assert.equal((await db.getProspect(p.id)).statut, 'repondu');
  assert.ok(!(await db.isOpposed('contact@renovim-stop.fr')));

  // Adresse déjà en opposition avant le clic : l'annulation ne l'en retire pas.
  await db.addOpposition('contact@renovim-stop.fr');
  const s2 = await call('PATCH', `/prospects/${p.id}`, { statut: 'stop' });
  assert.equal(s2.opposition_ajoutee, false);
  await call('POST', `/prospects/${p.id}/retablir`, { statut: 'repondu', retirer_opposition: s2.opposition_ajoutee });
  assert.ok(await db.isOpposed('contact@renovim-stop.fr'));

  const r = await call('PATCH', `/prospects/${p.id}`, { statut: 'refuse' });
  await call('POST', `/prospects/${p.id}/retablir`, { statut: r.statut_avant });
  assert.equal((await db.getProspect(p.id)).statut, 'repondu');

  const q = await db.addProspect({ nom: 'Renovim Ecart', email: 'contact@renovim-ecart.fr', canal: 'email', statut: 'a_valider' });
  const e = await call('POST', `/prospects/${q.id}/ecarter`, { raison: 'Hors cible' });
  assert.equal(e.statut_avant, 'a_valider');
  await call('POST', `/prospects/${q.id}/retablir`, { statut: e.statut_avant });
  const q2 = await db.getProspect(q.id);
  assert.equal(q2.statut, 'a_valider');
  assert.ok(!q2.raison_ecart);
  // Plus rien à annuler une fois la fiche repartie ; statut cible invalide refusé.
  await assert.rejects(call('POST', `/prospects/${q.id}/retablir`, { statut: 'a_valider' }), (x) => x.status === 409);
  await call('POST', `/prospects/${q.id}/ecarter`, { raison: 'Hors cible' });
  await assert.rejects(call('POST', `/prospects/${q.id}/retablir`, { statut: 'stop' }), (x) => x.status === 400);
  for (const x of [p, q]) await db.deleteProspect(x.id);
});

// ---------- Alertes et résumé par e-mail ----------
test('alertes par e-mail : seulement les graves, groupées, et coupées si on le demande', async () => {
  const settings = await db.updateSettings({ alertes: { email: 'alertes@exemple.fr', parEmail: true, resume: true } });
  mailer.sentForTests.length = 0;
  const envoye = await supervision.emailAlertes([
    { level: 'error', msg: 'Autopilote en pause : boîte refusée' },
    { level: 'warn', msg: '12 messages attendent ta relecture' },
    { level: 'error', msg: '2 factures en retard' },
  ], { settings, baseUrl: 'https://qg.exemple.fr' });
  assert.equal(envoye, true);
  assert.equal(mailer.sentForTests.length, 1);
  const m = mailer.sentForTests[0];
  assert.match(JSON.stringify(m.to), /alertes@exemple\.fr/);
  assert.match(m.subject, /2 alertes/);
  assert.match(m.text, /Autopilote en pause/);
  assert.match(m.text, /factures en retard/);
  assert.doesNotMatch(m.text, /attendent ta relecture/);
  assert.match(m.text, /https:\/\/qg\.exemple\.fr\/#ines/);
  // Rien de grave : pas d'e-mail.
  assert.equal(await supervision.emailAlertes([{ level: 'warn', msg: 'x' }], { settings }), false);
  // Coupé dans les réglages.
  const coupe = await db.updateSettings({ alertes: { parEmail: false } });
  assert.equal(await supervision.emailAlertes([{ level: 'error', msg: 'x' }], { settings: coupe }), false);
  assert.equal(mailer.sentForTests.length, 1);
  await db.updateSettings({ alertes: { email: '', parEmail: true } });
});

test('résumé du soir : le bilan et ce qui attend, envoyé à la boîte d\'envoi par défaut', async () => {
  const p = await db.addProspect({ nom: 'Kinagest Reponse', email: 'contact@kinagest-rep.fr', canal: 'email', statut: 'repondu', a_repondu: true, date_reponse: new Date().toISOString() });
  const settings = await db.settings();
  mailer.sentForTests.length = 0;
  const texte = await supervision.bilan();
  assert.match(texte, /1 réponse/);
  assert.equal(await supervision.emailResume(texte, { settings }), true);
  const m = mailer.sentForTests[0];
  assert.match(JSON.stringify(m.to), /contact@sk-automation\.fr/);
  assert.match(m.subject, /résumé du/);
  assert.match(m.text, /Bilan du jour/);
  assert.match(m.text, /1 réponse attend ta suite/);
  assert.equal(await supervision.emailResume(texte, { settings: await db.updateSettings({ alertes: { resume: false } }) }), false);
  await db.updateSettings({ alertes: { resume: true } });
  await db.deleteProspect(p.id);
});

// ---------- Délivrabilité ----------
test('test de délivrabilité : le vrai message part à l\'adresse de test, la fiche et le prospect ne bougent pas', async () => {
  const OPT = "Si ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.";
  const senderAvant = (await db.settings()).sender;
  await db.updateSettings({ sender: { nom: 'Alex Martin', societe: 'SK Automation' } });
  const p = await db.addProspect({
    nom: 'Synexa Exemple', email: 'contact@synexa-exemple.fr', canal: 'email', statut: 'approuve', score: 99,
    objet: 'Une question sur votre site', message: `Bonjour,\n\nUne question rapide.\n\nBonne journée,\nSK Automation\n\n${OPT}`,
  });
  mailer.sentForTests.length = 0;
  await assert.rejects(call('POST', '/autopilot/test-email', { exemple: true, to: 'pas-une-adresse' }), (e) => e.status === 400);
  assert.equal(mailer.sentForTests.length, 0);
  const r = await call('POST', '/autopilot/test-email', { exemple: true, to: ' test-abc123@srv1.mail-tester.com ' });
  assert.equal(r.nom, 'Synexa Exemple');
  assert.equal(mailer.sentForTests.length, 1);
  const m = mailer.sentForTests[0];
  assert.match(JSON.stringify(m.to), /test-abc123@srv1\.mail-tester\.com/);
  assert.doesNotMatch(JSON.stringify(m.to), /synexa/);
  assert.equal(m.subject, 'Une question sur votre site', 'le vrai objet, sans mention de test');
  assert.match(m.text, /Bonne journée,\nAlex Martin/, 'signature à jour');
  assert.match(JSON.stringify(m.from), /Alex Martin · SK Automation/);
  const apres = await db.getProspect(p.id);
  assert.equal(apres.statut, 'approuve');
  assert.ok(!apres.date_envoi);
  assert.doesNotMatch(apres.message, /Alex Martin/, 'la fiche n\'est pas modifiée');
  // Sans paramètre : l'ancien test de la boîte, vers la boîte d'envoi elle-même.
  assert.equal((await call('POST', '/autopilot/test-email')).to, 'contact@sk-automation.fr');
  await db.deleteProspect(p.id);
  await db.updateSettings({ sender: senderAvant });
  // Aucun message rédigé : on le dit.
  const restants = await db.listProspects({ statut: ['approuve', 'a_valider', 'envoye', 'relance'] });
  if (!restants.some((x) => x.objet && x.message)) {
    await assert.rejects(call('POST', '/autopilot/test-email', { exemple: true, to: 'test@srv1.mail-tester.com' }), (e) => e.status === 409);
  }
});

// ---------- Après contre-relecture ----------
test('relève : deux fiches avec la même adresse voient la réponse ; date d\'arrivée du serveur plutôt que celle de l\'expéditeur', async () => {
  const prospects = [
    { id: 'a', email: 'atelier.exemple@gmail.com', date_envoi: jours(5) },
    { id: 'b', email: 'Atelier.Exemple@gmail.com ', date_envoi: jours(3) },
    { id: 'c', email: 'contact@horloge-exemple.fr', date_envoi: jours(4) },
  ];
  const client = fauxImap([
    { uid: 7, from: 'atelier.exemple@gmail.com', date: jours(1), source: mail('atelier.exemple@gmail.com', 'Re: Vos chantiers', 'Bonjour, rappelez-moi.') },
    // Horloge de l'expéditeur fausse (un mois de retard) : le message est bien arrivé hier.
    { uid: 8, from: 'contact@horloge-exemple.fr', date: jours(35), recu: jours(1), source: mail('contact@horloge-exemple.fr', 'Re: Vos chantiers', 'Oui, intéressé.') },
  ]);
  const { replies } = await mailer.checkInbox(prospects, { client });
  assert.deepEqual(replies.map((r) => r.id).sort(), ['a', 'b', 'c']);
  assert.equal(client.appels.fetchOne, 2, 'le message partagé n\'est lu qu\'une fois');
});

test('relève : réponse tardive après la fin de séquence ou pendant une erreur ; rien ne change pour un Stop demandé', async () => {
  const fin = await db.addProspect({ nom: 'Renovim Tardif', email: 'contact@renovim-tardif.fr', canal: 'email', statut: 'stop', fin_sequence: true, date_envoi: jours(20), relances: [{ date: jours(16) }, { date: jours(10) }] });
  const err = await db.addProspect({ nom: 'Renovim Erreur', email: 'contact@renovim-erreur.fr', canal: 'email', statut: 'erreur', erreur: 'Délai dépassé', date_envoi: jours(6) });
  const stop = await db.addProspect({ nom: 'Renovim Stop', email: 'contact@renovim-stop2.fr', canal: 'email', statut: 'stop', date_envoi: jours(8) });
  const finRevenu = await db.addProspect({ nom: 'Renovim Revenu', email: 'contact@renovim-revenu.fr', canal: 'email', statut: 'stop', fin_sequence: true, date_envoi: jours(19), relances: [{ date: jours(15) }, { date: jours(9) }] });
  const vieux = await db.addProspect({ nom: 'Renovim Vieux', email: 'contact@renovim-vieux.fr', canal: 'email', statut: 'envoye', date_envoi: jours(70) });
  const rep = (from, uid) => ({ uid, from, date: jours(0.5), source: mail(from, 'Re: Vos chantiers', 'Bonjour, finalement ça m\'intéresse.') });
  const client = fauxImap([
    rep('contact@renovim-tardif.fr', 1), rep('contact@renovim-erreur.fr', 2), rep('contact@renovim-stop2.fr', 3), rep('contact@renovim-vieux.fr', 4),
    { uid: 5, from: 'mailer-daemon@googlemail.com', date: jours(0.5), source: mail('mailer-daemon@googlemail.com', 'Delivery Status Notification', 'Address not found: contact@renovim-revenu.fr') },
  ]);
  await autopilot.syncInbox({ client });
  assert.equal((await db.getProspect(fin.id)).statut, 'repondu');
  const e = await db.getProspect(err.id);
  assert.equal(e.statut, 'repondu');
  assert.ok(!e.erreur);
  assert.equal((await db.getProspect(stop.id)).statut, 'stop', 'Stop demandé à la main : la fiche ne bouge pas');
  assert.equal((await db.getProspect(finRevenu.id)).statut, 'stop', 'conversation terminée : une erreur de distribution n\'y change rien');
  assert.equal((await db.getProspect(vieux.id)).statut, 'envoye', 'au-delà de 60 jours, la conversation n\'est plus relue');
  for (const p of [fin, err, stop, finRevenu, vieux]) await db.deleteProspect(p.id);
});

test('remettre en file : une relance reprise attend une relève du courrier avant de partir', async () => {
  const p = await db.addProspect({ nom: 'Valoris Pause', email: 'contact@valoris-pause.fr', canal: 'email', statut: 'erreur', erreur: 'Délai dépassé', date_envoi: jours(6) });
  const r = await call('POST', `/prospects/${p.id}/remettre-en-file`);
  assert.equal(r.statut, 'envoye');
  assert.ok(new Date(r.pas_avant) > Date.now());
  assert.notEqual((await autopilot.nextAction())?.p?.id, p.id);
  await db.updateProspect(p.id, { pas_avant: jours(0.01) });
  assert.equal((await autopilot.nextAction())?.p?.id, p.id);
  await db.deleteProspect(p.id);
});

test('alertes par e-mail : une seule fois par jour et par sujet, même quand les chiffres changent', async () => {
  await db.updateSettings({ alertes: { email: 'alertes@exemple.fr', parEmail: true, resume: false } });
  await db.setState('supervision', { dejaDit: {}, dejaMaile: {} });
  const ids = [];
  for (let i = 0; i < 3; i += 1) ids.push((await db.addProspect({ nom: `Kinagest IA ${i}`, ia_erreur: 'quota dépassé' })).id);
  const settings = await db.settings();
  const local = { hour: 9, ymd: '2026-12-07' };
  mailer.sentForTests.length = 0;
  await supervision.ronde({ local, settings });
  ids.push((await db.addProspect({ nom: 'Kinagest IA 3', ia_erreur: 'quota dépassé' })).id);
  await supervision.ronde({ local, settings });
  const alertes = mailer.sentForTests.filter((m) => /alerte/.test(m.subject));
  assert.equal(alertes.length, 1);
  assert.match(alertes[0].text, /L'IA n'a pas répondu pour 3 /);
  assert.ok((await db.getState('supervision')).dejaMaile.ia);
  for (const id of ids) await db.deleteProspect(id);
  await db.updateSettings({ alertes: { email: '', resume: true } });
});

test('relève à la main : jamais deux en même temps ; liste en mémoire : valeurs vides à la fin en ordre croissant', async () => {
  assert.ok(await db.lock('inbox', 60));
  await assert.rejects(call('POST', '/autopilot/inbox'), (e) => e.status === 409);
  await db.unlock('inbox');
  assert.deepEqual(await call('POST', '/autopilot/inbox'), { replies: 0, bounces: 0 });
  const ids = [];
  for (const score of [40, null, 90]) ids.push((await db.addProspect({ nom: `Solario Tri ${score}`, statut: 'nouveau', score, siren: `tri-${score}` })).id);
  const l = (await db.listProspects({ siren: ['tri-40', 'tri-null', 'tri-90'], order: 'score', asc: true })).map((p) => p.score ?? null);
  assert.deepEqual(l, [40, 90, null]);
  for (const id of ids) await db.deleteProspect(id);
});

test('base en ligne : la liste d\'opposition est lue en entier au-delà de 1 000 adresses', async () => {
  const { createSupabaseStore } = await import('./store/supabase.js');
  const valeurs = Array.from({ length: 2300 }, (_, i) => ({ value: `stop${i}@exemple-opposition.fr` }));
  const requetes = [];
  const avant = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    requetes.push(u);
    const offset = +(u.searchParams.get('offset') || 0);
    const limit = Math.min(+(u.searchParams.get('limit') || 1000), 1000);
    return new Response(JSON.stringify(valeurs.slice(offset, offset + limit)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const store = createSupabaseStore({ url: 'https://base-exemple.supabase.co', key: 'cle-de-test' });
    const l = await store.oppList();
    assert.equal(l.length, 2300);
    assert.equal(l.at(-1), 'stop2299@exemple-opposition.fr', 'la plus récente est bien lue');
    assert.equal(requetes.length, 3);
  } finally {
    globalThis.fetch = avant;
  }
});

// ---------- Veilleur ----------
test('veilleur : passage récent en heures de bureau, silence trop long, week-end', async () => {
  const mardi10h = new Date('2026-12-08T10:00:00Z');
  await db.setState('veille', { tick: new Date(mardi10h - 10 * 60_000).toISOString() });
  assert.deepEqual(await autopilot.sante(mardi10h), { ok: true, minutes: 10, attendu: true });
  await db.setState('veille', { tick: new Date(mardi10h - 45 * 60_000).toISOString() });
  assert.equal((await autopilot.sante(mardi10h)).ok, false);
  // Samedi : la tâche planifiée ne tourne pas, rien d'anormal.
  assert.equal((await autopilot.sante(new Date('2026-12-12T10:00:00Z'))).ok, true);
  // Adresse publique (sans connexion) : seulement l'état, aucune donnée.
  const r = await api.handle({ method: 'GET', path: '/public/sante', query: {}, body: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['attendu', 'minutes', 'ok']);
});

// ---------- Base en ligne : plus de 1 000 lignes ----------
test('base en ligne : une liste de 2 500 fiches est lue en 3 pages (la base plafonne à 1 000 par requête)', async () => {
  const { createSupabaseStore } = await import('./store/supabase.js');
  const lignes = Array.from({ length: 2600 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, statut: 'envoye', date_envoi: jours(i * 0.01), data: { nom: `Solario ${i}` }, created_at: jours(i * 0.01) }));
  const requetes = [];
  const avant = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    requetes.push(u);
    const offset = +(u.searchParams.get('offset') || 0);
    const limit = Math.min(+(u.searchParams.get('limit') || 1000), 1000);
    return new Response(JSON.stringify(lignes.slice(offset, offset + limit)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const store = createSupabaseStore({ url: 'https://base-exemple.supabase.co', key: 'cle-de-test' });
    const l = await store.pList({ statut: ['envoye', 'relance'], envoye_avant: jours(3), order: 'date_envoi', asc: true, light: true, limit: 2500 });
    assert.equal(l.length, 2500);
    assert.equal(new Set(l.map((p) => p.id)).size, 2500);
    assert.equal(requetes.length, 3);
    const q = requetes[0].searchParams;
    assert.match(q.get('date_envoi'), /^lte\./);
    assert.match(q.get('order'), /^date_envoi\.asc/);
    assert.match(q.get('order'), /id\.asc/);
    assert.deepEqual(requetes.map((r) => +(r.searchParams.get('offset') || 0)), [0, 1000, 2000]);
    // Moins de lignes que demandé : on s'arrête sans requête de trop.
    requetes.length = 0;
    lignes.length = 1500;
    assert.equal((await store.pList({ limit: 5000 })).length, 1500);
    assert.equal(requetes.length, 2);
  } finally {
    globalThis.fetch = avant;
  }
});
