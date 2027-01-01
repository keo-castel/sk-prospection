// Partage du plafond entre premiers e-mails et relances, rappel téléphonique après trois e-mails sans réponse,
// liste LinkedIn, et ce qu'Inès fait seule (réponses après délai, adresses impossibles, devis, plafond).
// Sans réseau : boîte d'envoi factice, fausses boîtes IMAP, stockage en mémoire, pas d'IA. Tous les noms sont inventés.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { localParts, apresJoursOuvres, instant } from './calendrier.js';

process.env.SMTP_HOST = 'json';
process.env.SMTP_USER = 'contact@sk-automation.fr';
process.env.SMTP_PASS = 'mdp-de-test-c4d2';
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'URL']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };
test.after(() => { globalThis.fetch = reel; });

let db; let api; let autopilot; let ines; let mailer; let rules; let linkedin; let gestion;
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
// Boîte d'envoi : dossiers (avec ou sans « Envoyés ») et messages envoyés { to, date }.
function fauxEnvoyes({ dossier = true, envoyes = [] } = {}) {
  return {
    async connect() {}, async logout() {}, async getMailboxLock() { return { release() {} }; },
    async list() { return [{ path: 'INBOX' }, ...(dossier ? [{ path: '[Gmail]/Messages envoyés', specialUse: '\\Sent' }] : [])]; },
    async search(q) { return envoyes.map((m, i) => ({ ...m, uid: i + 1 })).filter((m) => m.to === q.to).map((m) => m.uid); },
    async *fetch(uids) { for (const uid of uids) yield { uid, internalDate: new Date(envoyes[uid - 1].date) }; },
  };
}
const msg = (nom) => `Bonjour,\n\nJ'ai consulté le site de ${nom} : il s'affiche mal sur téléphone, ce qui oblige à zoomer pour lire les informations importantes.\n\nChez SK Automation, nous créons des sites clairs et rapides sur téléphone, qui transforment les visites en demandes.\n\nSeriez-vous disponible pour un court échange de 15 minutes cette semaine ou la suivante ?\n\nBonne journée,\nKéo Castel\nSK Automation\n\nSi ce n'est pas un sujet pour vous, répondez simplement « stop » et je ne vous écrirai plus.`;

before(async () => {
  db = await import('./db.js');
  db.useStore((await import('./store/memory.js')).createMemoryStore(null));
  api = await import('./api.js');
  autopilot = await import('./autopilot.js');
  ines = await import('./ines.js');
  mailer = await import('./mailer.js');
  rules = await import('./rules.js');
  linkedin = await import('./linkedin.js');
  gestion = await import('./gestion.js');
  await db.updateSettings({ sender: { nom: 'Kéo Castel', email: 'keo@sk-automation.fr' }, warmup: false, dailyCap: 30 });
});

// ---------- Envois ----------
test('plafonds séparés : les relances ne prennent plus la place des nouveaux e-mails', async () => {
  const ids = [];
  for (let i = 0; i < 4; i += 1) ids.push((await db.addProspect({ nom: `Relanca ${i}`, email: `contact@relanca${i}-exemple.fr`, canal: 'email', statut: 'envoye', date_envoi: jours(5 + i) })).id);
  const neuf = await db.addProspect({ nom: 'Premiora', email: 'contact@premiora-exemple.fr', canal: 'email', statut: 'approuve', score: 80, objet: 'Le site de Premiora', message: msg('Premiora') });
  ids.push(neuf.id);
  await db.updateSettings({ dailyCap: 2, relanceCap: 3 });
  const a = await autopilot.nextAction();
  assert.equal(a.type, 'email', 'début de journée : les deux files sont à zéro, le premier e-mail passe');
  assert.equal(a.p.id, neuf.id);
  await db.countSend('email'); await db.countSend('premier');
  assert.equal((await autopilot.nextAction()).type, 'relance', '1 nouveau sur 2, 0 relance sur 3 : au tour des relances');
  await db.countSend('email');
  assert.equal((await autopilot.nextAction()).type, 'relance', '1/2 contre 1/3 : encore une relance');
  await db.countSend('email');
  assert.equal((await autopilot.nextAction()).type, 'email', '1/2 contre 2/3 : de nouveau un premier e-mail');
  await db.countSend('email'); await db.countSend('premier');
  assert.equal((await autopilot.nextAction()).type, 'relance', 'plafond des nouveaux atteint : les relances continuent');
  await db.countSend('email');
  assert.equal(await autopilot.nextAction(), null, '2 nouveaux et 3 relances : les deux plafonds sont pleins');
  assert.deepEqual(await autopilot.envoisDuJour(), { total: 5, premiers: 2, relances: 3 });
  // Relances coupées dans les réglages : leur plafond tombe à zéro.
  await db.updateSettings({ dailyCap: 30, relanceCap: 40, autoRelance: false });
  assert.equal(autopilot.relanceCap(await db.settings()), 0);
  await db.updateSettings({ autoRelance: true });
  const st = await call('GET', '/autopilot');
  assert.deepEqual([st.premiersToday, st.relancesToday, st.emailCap, st.relanceCap], [2, 3, 30, 40]);
  for (const id of ids) await db.deleteProspect(id);
});

test('fin de séquence : avec un téléphone, la fiche passe dans « À appeler » ; sans, ou réglage coupé, elle s\'arrête', async () => {
  const base = { canal: 'email', statut: 'relance', date_envoi: jours(18), relances: [{ date: jours(8) }, { date: jours(8) }], objet: 'Le site de Toitalis' };
  const avec = await db.addProspect({ ...base, nom: 'Toitalis', email: 'contact@toitalis-exemple.fr', telephone: '02 35 00 00 01' });
  const sans = await db.addProspect({ ...base, nom: 'Murexa', email: 'contact@murexa-exemple.fr' });
  const s = await db.settings();
  await autopilot.finDeSequence(avec, s);
  await autopilot.finDeSequence(sans, s);
  const a = await db.getProspect(avec.id);
  assert.equal(a.statut, 'a_appeler');
  assert.ok(a.fin_sequence);
  assert.match(a.script_appel, /Je vous ai écrit il y a quelques semaines \(« Le site de Toitalis »\)/);
  const b = await db.getProspect(sans.id);
  assert.equal(b.statut, 'stop');
  assert.ok(b.fin_sequence);
  // Réglage coupé : comme avant, la conversation s'arrête.
  const coupe = await db.addProspect({ ...base, nom: 'Calvex', email: 'contact@calvex-exemple.fr', telephone: '02 35 00 00 02' });
  await autopilot.finDeSequence(coupe, { ...s, appelApresSequence: false });
  assert.equal((await db.getProspect(coupe.id)).statut, 'stop');

  // Une réponse tardive à nos e-mails est toujours lue, même une fois la fiche dans « À appeler ».
  const client = fauxImap([{ uid: 1, from: 'contact@toitalis-exemple.fr', date: jours(0.2), source: mail('contact@toitalis-exemple.fr', 'Re: Le site de Toitalis', 'Bonjour, pouvez-vous me rappeler la semaine prochaine ?') }]);
  await autopilot.syncInbox({ client });
  assert.equal((await db.getProspect(avec.id)).statut, 'repondu');

  // Au téléphone, une entreprise restée sans réponse demande un e-mail : il part tout de suite, nouveau départ.
  const c = await db.addProspect({ ...base, nom: 'Bativo', email: 'contact@bativo-exemple.fr', telephone: '02 35 00 00 03' });
  await autopilot.finDeSequence(c, s);
  const { suivi } = await call('GET', `/telephone/${c.id}`);
  const apres = await call('POST', `/prospects/${c.id}/appel/email`, { email: 'direction@bativo-exemple.fr', ...suivi });
  assert.equal(apres.statut, 'envoye');
  assert.deepEqual(apres.relances, []);
  assert.ok(!apres.fin_sequence);
  assert.equal(apres.email, 'direction@bativo-exemple.fr');
  for (const p of [avec, sans, coupe, c]) await db.deleteProspect(p.id);
});

// ---------- Réponses envoyées par Inès ----------
test('contrôle des réponses : vouvoiement, signature, ni prix ni créneau inventés', () => {
  const ok = "Bonjour Madame Leroux,\n\nMerci pour votre retour. Avec plaisir : quel est le meilleur moment pour vous appeler, et à quel numéro ? Je vous montrerai en quelques minutes ce que nous ferions pour votre site, sans engagement.\n\nBien cordialement,\nKéo Castel";
  assert.deepEqual(rules.controleReponse(ok, { nom: 'Kéo Castel' }), []);
  const creneau = ok.replace('quel est le meilleur moment pour vous appeler, et à quel numéro ?', 'seriez-vous disponible mardi à 14 h ?');
  assert.ok(rules.controleReponse(creneau, { nom: 'Kéo Castel' }).includes('créneau précis'));
  assert.deepEqual(rules.controleReponse(creneau, { nom: 'Kéo Castel', disponibilites: 'mardi et jeudi, 14 h–17 h' }), [], 'créneau pris dans tes disponibilités');
  assert.ok(rules.controleReponse(`${ok}\nComptez 900 € HT.`, { nom: 'Kéo Castel' }).includes('prix'));
  assert.deepEqual(rules.controleReponse(`${ok}\nComptez à partir de 900 € HT.`, { nom: 'Kéo Castel', prix: { site: 'à partir de 900 € HT' } }), [], 'ton prix, recopié mot pour mot');
  assert.ok(rules.controleReponse(ok.replace('votre site', 'ton site'), { nom: 'Kéo Castel' }).includes('tutoiement'));
  assert.ok(rules.controleReponse(ok.replace('Kéo Castel', ''), { nom: 'Kéo Castel' }).includes('signature'));
  assert.ok(rules.controleReponse('Bonjour, oui. Kéo', { nom: 'Kéo Castel' }).some((x) => /longueur/.test(x)));
});

async function questionReponse(p, texte, autoAt) {
  const st = await db.getState('ines');
  const q = { id: `q-${p.id}`, key: `reponse:${p.id}`, type: 'reponse', ref: p.id, statut: 'ouverte', urgence: 'haute', created_at: jours(0.2), auto_at: autoAt, titre: `${p.nom} a une question`, objet: `Re: ${p.objet}`, texte, options: [{ id: 'envoyer', label: 'Envoyer cette réponse' }, { id: 'rdv', label: 'RDV pris' }, { id: 'refus', label: 'Pas intéressé' }, { id: 'moi', label: "Je m'en occupe" }] };
  await db.setState('ines', { questions: [q, ...(st.questions || [])] });
  return q;
}
const texteReponse = "Bonjour,\n\nMerci pour votre message. Avec plaisir : quel est le meilleur moment pour vous appeler, et à quel numéro ? Je vous montrerai en quelques minutes ce que nous ferions pour vous, sans engagement.\n\nBien cordialement,\nKéo Castel";

test('Inès envoie seule une réponse après le délai, sauf si tu as déjà répondu ou si ta boîte ne peut pas être lue', async () => {
  const mk = (nom) => db.addProspect({ nom, email: `contact@${nom.toLowerCase()}-exemple.fr`, statut: 'repondu', a_repondu: true, objet: `Le site de ${nom}`, message_id: `<${nom}@sk>`, reponse_extrait: 'Bonjour, comment ça marche ?' });
  const a = await mk('Orvalis');
  const b = await mk('Pradex');
  const c = await mk('Quenzo');
  const d = await mk('Rubexo');
  // Prochain jour ouvré à 10 h : Inès ne répond ni le week-end ni un jour férié, le test ne doit pas dépendre du jour.
  const now = instant(apresJoursOuvres(localParts(new Date()).ymd, 1), 10);
  const plusTard = new Date(now.getTime() + 3600_000).toISOString();
  const qa = await questionReponse(a, texteReponse, jours(0.01));
  const qb = await questionReponse(b, texteReponse, plusTard);
  const qc = await questionReponse(c, texteReponse, plusTard);
  const qd = await questionReponse(d, texteReponse, plusTard);
  const echeance = async (q) => { const st = await db.getState('ines'); await db.setState('ines', { questions: st.questions.map((x) => (x.id === q.id ? { ...x, auto_at: jours(0.01) } : x)) }); };

  // a : rien dans les envoyés → la réponse part, dans le même fil, et Kéo reçoit une copie.
  const avant = mailer.sentForTests.length;
  assert.equal(await ines.envoyerReponsesAuto({ now, client: fauxEnvoyes() }), 1);
  const partis = mailer.sentForTests.slice(avant);
  const versA = partis.find((m) => m.to[0].address === 'contact@orvalis-exemple.fr');
  assert.ok(versA);
  assert.equal(versA.inReplyTo, '<Orvalis@sk>');
  assert.ok(partis.some((m) => m.to[0].address === 'keo@sk-automation.fr' && /Inès a répondu à Orvalis/.test(m.subject)));
  // b, c et d : pas encore l'heure.
  const v = await call('GET', '/ines');
  assert.ok(!v.questions.some((q) => q.id === qa.id), 'question refermée');
  assert.ok(v.questions.some((q) => q.id === qd.id && q.auto_at), "d : l'heure n'est pas passée");
  assert.ok(v.fait.some((f) => /Fait seule/.test(f.action) && /Orvalis/.test(f.action)));

  // b : tu lui as écrit toi-même après sa réponse → rien ne part, la question se referme.
  await echeance(qb);
  const n1 = mailer.sentForTests.length;
  await ines.envoyerReponsesAuto({ now, client: fauxEnvoyes({ envoyes: [{ to: 'contact@pradex-exemple.fr', date: jours(0.1) }] }) });
  assert.ok(!mailer.sentForTests.slice(n1).some((m) => m.to[0].address === 'contact@pradex-exemple.fr'));
  assert.ok(!(await call('GET', '/ines')).questions.some((q) => q.id === qb.id));
  assert.ok((await db.getProspect(b.id)).suite_le);

  // c : la boîte d'envoi ne peut pas être lue → rien ne part, la question reste à toi (sans envoi programmé).
  await echeance(qc);
  const n2 = mailer.sentForTests.length;
  await ines.envoyerReponsesAuto({ now, client: fauxEnvoyes({ dossier: false }) });
  assert.ok(!mailer.sentForTests.slice(n2).some((m) => m.to[0].address === 'contact@quenzo-exemple.fr'));
  const resteC = (await call('GET', '/ines')).questions.find((q) => q.id === qc.id);
  assert.ok(resteC && !resteC.auto_at);
  for (const p of [a, b, c, d]) await db.deleteProspect(p.id);
});

// ---------- Messages en attente : adresse impossible ----------
test('Inès tranche seule : adresse ou domaine douteux → « À appeler » avec un numéro, écartée sans ; aucune question', async () => {
  const avecTel = await db.addProspect({ nom: 'Solvane', email: 'rgpd@solvane-exemple.fr', email_source: 'site', telephone: '02 35 00 00 04', canal: 'email', statut: 'a_valider', objet: 'Le site de Solvane', message: msg('Solvane'), score: 70 });
  const sansTel = await db.addProspect({ nom: 'Tervio', email: 'rgpd@tervio-exemple.fr', email_source: 'site', canal: 'email', statut: 'a_valider', objet: 'Le site de Tervio', message: msg('Tervio'), score: 69 });
  const autreDomaine = await db.addProspect({ nom: 'Ulmara', email: 'contact@groupe-vexin.test', email_source: 'site', site: 'https://ulmara.test', audit: { domain: 'ulmara.test' }, telephone: '02 35 00 00 05', canal: 'email', statut: 'a_valider', objet: 'Le site de Ulmara', message: msg('Ulmara'), score: 68 });
  await ines.revoirMessages(10);
  assert.equal((await db.getProspect(avecTel.id)).statut, 'a_appeler');
  const ecartee = await db.getProspect(sansTel.id);
  assert.equal(ecartee.statut, 'ecarte');
  assert.match(ecartee.raison_ecart, /Écarté par Inès : rgpd@tervio-exemple\.fr n'est pas l'adresse de l'entreprise/);
  const autre = await db.getProspect(autreDomaine.id);
  assert.equal(autre.statut, 'a_appeler', 'autre domaine et un numéro : le téléphone est plus sûr');
  assert.match(autre.script_appel, /Présentation/);
  const qs = (await call('GET', '/ines')).questions;
  assert.ok(![avecTel, sansTel, autreDomaine].some((p) => qs.some((q) => q.ref === p.id)), 'aucune question');
  const fait = (await call('GET', '/ines')).fait.map((f) => f.action).join(' | ');
  assert.match(fait, /J'ai écarté Tervio/);
  assert.match(fait, /J'ai passé Ulmara dans « À appeler »/);
  for (const p of [avecTel, sansTel, autreDomaine]) await db.deleteProspect(p.id);
});

test('Inès (case « trancher seule » décochée) : adresse qui n\'est pas celle de l\'entreprise → « À appeler » sans question ; sinon, option « Passer au téléphone »', async () => {
  await ines.setReglages({ deciderMessages: false });
  const avecTel = await db.addProspect({ nom: 'Solvane', email: 'rgpd@solvane-exemple.fr', email_source: 'site', telephone: '02 35 00 00 04', canal: 'email', statut: 'a_valider', objet: 'Le site de Solvane', message: msg('Solvane'), score: 70 });
  const sansTel = await db.addProspect({ nom: 'Tervio', email: 'rgpd@tervio-exemple.fr', email_source: 'site', canal: 'email', statut: 'a_valider', objet: 'Le site de Tervio', message: msg('Tervio'), score: 69 });
  const autreDomaine = await db.addProspect({ nom: 'Ulmara', email: 'contact@groupe-vexin.test', email_source: 'site', site: 'https://ulmara.test', audit: { domain: 'ulmara.test' }, telephone: '02 35 00 00 05', canal: 'email', statut: 'a_valider', objet: 'Le site de Ulmara', message: msg('Ulmara'), score: 68 });
  await ines.revoirMessages(10);
  const a = await db.getProspect(avecTel.id);
  assert.equal(a.statut, 'a_appeler');
  assert.match(a.script_appel, /Présentation/);
  const qs = (await call('GET', '/ines')).questions;
  assert.ok(!qs.some((q) => q.ref === avecTel.id), 'pas de question : Inès a tranché');
  const qSans = qs.find((q) => q.ref === sansTel.id);
  assert.ok(qSans && !qSans.options.some((o) => o.id === 'appeler'), 'sans téléphone : pas d\'option téléphone');
  const qAutre = qs.find((q) => q.ref === autreDomaine.id);
  assert.ok(qAutre.options.some((o) => o.id === 'appeler'), 'autre domaine : tu tranches, le téléphone est proposé');
  await call('POST', `/ines/questions/${qAutre.id}`, { choix: 'appeler' });
  assert.equal((await db.getProspect(autreDomaine.id)).statut, 'a_appeler');
  for (const p of [avecTel, sansTel, autreDomaine]) await db.deleteProspect(p.id);
  await ines.setReglages({ deciderMessages: true });
});

// ---------- Devis et factures ----------
test('Inès relance seule un devis une première fois et envoie le premier rappel d\'une facture, puis te demande', async () => {
  await gestion.updateGestion({ emetteur: { nom: 'Kéo Castel', adresse: '1 rue des Essais, 76000 Rouen', siret: '12345678900012' } });
  const c = await gestion.saveClient({ nom: 'Client Vespera', adresse: '2 rue des Tests, 76000 Rouen', email: 'compta@vespera-exemple.fr' });
  const d = await gestion.saveDevis({ client_id: c.id, lignes: [{ libelle: 'Site', quantite: 1, prix: 1500, mode: 'unique' }] });
  await gestion.sendDevis(d.id, { baseUrl: 'https://qg.test' });
  await db.store().docUpdate(d.id, { envoye_at: jours(7) });
  const f = await gestion.createFacture({ client_id: c.id, lignes: [{ libelle: 'Formation', quantite: 1, prix: 300 }] });
  await gestion.emitFacture(f.id, { baseUrl: 'https://qg.test' });
  await db.store().docUpdate(f.id, { echeance: '2020-01-01' });
  const avant = mailer.sentForTests.length;
  await ines.surveillerGestion({ baseUrl: 'https://qg.test' });
  const partis = mailer.sentForTests.slice(avant).map((m) => m.subject);
  assert.ok(partis.some((x) => /Re: Votre devis D-/.test(x)));
  assert.ok(partis.some((x) => /Rappel : facture F-/.test(x)));
  assert.match(mailer.sentForTests.find((m) => /Re: Votre devis/.test(m.subject)).text, /https:\/\/qg\.test\/signer\//);
  let qs = (await call('GET', '/ines')).questions;
  assert.ok(!qs.some((q) => q.type === 'devis' || q.type === 'retard'), 'rien à te demander juste après');
  // Cinq jours plus tard, toujours rien : la deuxième relance, c'est toi qui décides.
  await db.store().docUpdate(d.id, { relances: [jours(6)] });
  await ines.surveillerGestion({ baseUrl: 'https://qg.test' });
  qs = (await call('GET', '/ines')).questions;
  assert.ok(qs.some((q) => q.type === 'devis' && q.ref === d.id));
});

// ---------- Plafond ----------
test('Inès monte le plafond de 5 quand presque rien ne revient, le baisse quand trop revient', async () => {
  await ines.ajusterPlafond(); // premier passage : le compte commence aujourd'hui
  assert.equal((await db.settings()).dailyCap, 30);
  await db.setState('ines', { plafond: { date: jours(8) } });
  const ids = [];
  for (let i = 0; i < 25; i += 1) ids.push((await db.addProspect({ nom: `Plafa ${i}`, email: `contact@plafa${i}-exemple.fr`, canal: 'email', statut: 'envoye', date_envoi: jours(1 + (i % 6)) })).id);
  // Plafond atteint seulement 2 jours sur 7 : pas de hausse.
  for (const j of [1, 2]) for (let i = 0; i < 30; i += 1) await db.store().sendInc(jours(j).slice(0, 10), 'premier');
  assert.equal(await ines.ajusterPlafond(), null);
  for (let i = 0; i < 30; i += 1) await db.store().sendInc(jours(3).slice(0, 10), 'premier');
  assert.deepEqual(await ines.ajusterPlafond(), { de: 30, a: 35, taux: 0 });
  assert.equal((await db.settings()).dailyCap, 35);
  assert.equal(await ines.ajusterPlafond(), null, 'au plus une hausse par semaine');
  // 2 retours sur 25 (8 %) quatre jours plus tard : baisse de 5.
  await db.updateProspect(ids[0], { bounce: true });
  await db.updateProspect(ids[1], { bounce: true });
  await db.setState('ines', { plafond: { date: jours(4) } });
  assert.equal((await ines.ajusterPlafond()).a, 30);
  // Montée en charge automatique active : Inès n'y touche pas.
  await db.setState('ines', { plafond: { date: jours(10) } });
  await db.updateSettings({ warmup: true });
  assert.equal(await ines.ajusterPlafond(), null);
  await db.updateSettings({ warmup: false });
  assert.ok((await call('GET', '/ines')).fait.some((f) => /plafond des nouveaux e-mails de 30 à 35/.test(f.action)));
  for (const id of ids) await db.deleteProspect(id);
});

// ---------- LinkedIn ----------
test('LinkedIn : cibles utiles d\'abord (déjà écrits, à appeler, en file, LinkedIn seulement), profils douteux signalés', async () => {
  const li = (nom, extra) => db.addProspect({ nom, linkedin_statut: 'a_inviter', canal: 'email', score: 50, ...extra });
  const e = await li('Alba Rénov', { statut: 'envoye', date_envoi: jours(2), email: 'contact@alba-exemple.fr', dirigeant: { prenom: 'Lina', nom: 'Morvan' }, linkedin_url: 'https://www.linkedin.com/in/lina-morvan-123', score: 20 });
  const ap = await li('Brevia', { statut: 'a_appeler', dirigeant: { prenom: 'Hugo', nom: 'Bréville' }, linkedin_url: 'https://fr.linkedin.com/in/hugo-br%C3%A9ville' });
  const q = await li('Cerval', { statut: 'approuve', dirigeant: { prenom: 'Inès', nom: 'Darnal' }, linkedin_url: 'https://www.linkedin.com/in/idarnal', score: 90 });
  const seul = await li('Dolmen BTP', { statut: 'ecarte', raison_ecart: 'Aucun e-mail ni téléphone (LinkedIn seulement)', dirigeant: { prenom: 'Paul', nom: 'Kervella' }, linkedin_url: 'https://www.linkedin.com/in/paul-kervella' });
  const ecarte = await li('Erlan', { statut: 'ecarte', raison_ecart: 'Autre', dirigeant: { prenom: 'Léa', nom: 'Sorin' }, linkedin_url: 'https://www.linkedin.com/in/lea-sorin' });
  const douteux = await li('Fenwa', { statut: 'approuve', dirigeant: { prenom: 'Marc', nom: 'Lavernay' }, linkedin_url: 'https://www.linkedin.com/in/xk42', score: 95 });
  const r = await call('GET', '/linkedin');
  const ordre = r.aInviter.map((p) => p.nom);
  assert.deepEqual(ordre, ['Cerval', 'Brevia', 'Dolmen BTP', 'Alba Rénov', 'Fenwa'], 'chauds d\'abord, puis tièdes, puis froids ; profil douteux en dernier');
  assert.ok(!ordre.includes('Erlan'), 'une fiche écartée pour une autre raison n\'est pas une cible');
  assert.equal(r.aInviter.find((p) => p.nom === 'Fenwa').linkedin_douteux, true, 'nom absent de l\'adresse du profil');
  assert.equal(r.aInviter.find((p) => p.nom === 'Brevia').linkedin_douteux, false, 'accents encodés décodés');
  assert.equal(r.aInviter.find((p) => p.nom === 'Cerval').linkedin_douteux, false, 'initiale du prénom + nom');
  const reste = await linkedin.resteDuJour(15);
  assert.equal(reste.cibles, 5);
  assert.equal(reste.reste, 5);
  for (const p of [e, ap, q, seul, ecarte, douteux]) await db.deleteProspect(p.id);
});

test('LinkedIn : résumé de l\'activité tiré du site et signaux de profil actif', async () => {
  const l = await import('./linkedin.js');
  const p = { secteur: 'plomberie', effectif_label: '10 à 19 salariés', apercu_desc: "Atelier Exemple se charge de la vente, de l'installation et du dépannage de vos appareils de chauffage. Faites-nous confiance.", apercu_linkedin: 'https://www.linkedin.com/company/atelier-exemple/' };
  assert.equal(l.resumeActivite(p), "Atelier Exemple se charge de la vente, de l'installation et du dépannage de vos appareils de chauffage. Faites-nous confiance. · 10 à 19 salariés");
  // Description trop longue : coupée à la fin d'une phrase.
  const long = { ...p, apercu_desc: `${'Nous réalisons vos travaux de plomberie et de chauffage dans toute la région. '}${'Devis gratuit et rapide sur simple demande, intervention sous 24 heures. '.repeat(3)}` };
  assert.equal(l.resumeActivite(long), 'Nous réalisons vos travaux de plomberie et de chauffage dans toute la région. · 10 à 19 salariés');
  assert.deepEqual(l.signauxLinkedin(p), ['Page LinkedIn affichée sur son site', 'Équipe de 10 à 19 personnes']);
  // Site muet : on s'en tient au secteur et à la taille, rien d'inventé.
  assert.equal(l.resumeActivite({ secteur: 'plomberie', effectif_label: '1 ou 2 salariés' }), 'Plombiers & chauffagistes · 1 ou 2 salariés');
  assert.deepEqual(l.signauxLinkedin({ effectif_label: '1 ou 2 salariés', apercu_linkedin: 'https://www.linkedin.com/in/quelquun', departement: '75' }), []);
  assert.deepEqual(l.signauxLinkedin({ code_postal: '27400' }), ['Près de chez vous (Eure)']);
});
