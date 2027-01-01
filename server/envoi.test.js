// Envois : jamais deux fois le même e-mail, jamais à quelqu'un qui vient de répondre ou de dire stop, et une boîte
// d'envoi en panne ne casse ni les fiches ni les alertes. Deux serveurs SMTP locaux (les deux boîtes), fausses boîtes
// IMAP, stockage en mémoire, aucun réseau. Tous les noms et adresses sont inventés.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { fauxImap, courriel, jours } from './essais/boite.js';
import { fauxSmtp } from './essais/smtp.js';
import { localParts, lundiDe } from './calendrier.js';

for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'IMAP_HOST', 'SK_IMAP_HOST', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'TAVILY_API_KEY', 'BREVO_API_KEY', 'HUNTER_API_KEY', 'ZEROBOUNCE_API_KEY', 'ALLOWED_EMAILS', 'URL']) delete process.env[k];
const reel = globalThis.fetch;
globalThis.fetch = async (url) => { throw new Error(`réseau coupé dans les tests : ${url}`); };

let origine; let sk;
let db; let autopilot; let ines; let envoi; let rules; let adresses; let supervision; let memoire;
before(async () => {
  [origine, sk] = [await fauxSmtp(), await fauxSmtp()];
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(origine.port), SMTP_USER: 'keo.exemple@gmail.test', SMTP_PASS: 'mdp-de-test-1', SK_SMTP_USER: 'contact@sk-exemple.test', SK_SMTP_PASS: 'mdp-de-test-2', SK_SMTP_HOST: '127.0.0.1', SK_SMTP_PORT: String(sk.port) });
  db = await import('./db.js');
  memoire = (await import('./store/memory.js')).createMemoryStore;
  autopilot = await import('./autopilot.js');
  ines = await import('./ines.js');
  rules = await import('./rules.js');
  adresses = await import('./adresses.js');
  supervision = await import('./supervision.js');
  envoi = await import('./envoi.js').catch(() => null);
  if (envoi) envoi.ATTENTES.ms = [1, 1, 1];
});
after(async () => { globalThis.fetch = reel; await origine.fermer(); await sk.fermer(); });
const sender = { nom: 'Kéo Castel', societe: 'SK Automation', fonction: 'Co-Fondateur', telephone: '06 00 00 00 00', site: '', email: 'keo@sk-exemple.test' };
beforeEach(async () => {
  for (const k of ['IMAP_HOST', 'SK_IMAP_HOST']) delete process.env[k];
  for (const s of [origine, sk]) { s.mode = 'ok'; s.recus.length = 0; }
  await demarrer();
});
// Tâches du matin notées comme faites. Sinon, un jour ouvré après 8 h, tick() met l'entretien des fiches en file (les
// envois l'attendent, c'est voulu) et envoie le bilan de la semaine : le résultat dépendrait du jour où le test tourne.
const matinFait = () => { const { ymd } = localParts(new Date()); return { entretienFait: ymd, lastBilanSemaine: lundiDe(ymd) }; };
// Base neuve, autopilote en marche. Renvoie le stockage, pour y simuler une panne.
async function demarrer(options) {
  const m = memoire(null, options);
  db.useStore(m);
  await db.updateSettings({ sender, dryRun: false, autoRelance: true, warmup: false, joursOuvres: false, activeFrom: 0, activeTo: 24, dailyHunt: { enabled: false }, alertes: { email: 'alertes@exemple-equipe.test', parEmail: true, resume: false } });
  await db.setState('autopilot', { running: true, nextAt: 0, ...matinFait() });
  await db.setState('supervision', { derniereRonde: Date.now() });
  return m;
}

const recoit = (d) => adresses.domaineRecoitMails(d, { resolveMx: async () => [{ exchange: 'mx.exemple.test', priority: 1 }] });
async function fiche(nom, extra = {}) {
  const domaine = `${nom.toLowerCase()}-exemple.fr`;
  await recoit(domaine);
  return db.addProspect({ nom, email: `contact@${domaine}`, canal: 'email', statut: 'approuve', score: 80, ville: 'Rouen', objet: `Le site de ${nom}`, message: rules.buildMessage({ nom, ville: 'Rouen', secteur: 'electricite', besoins: ['pas_devis_en_ligne'] }, sender).corps, site: `https://${domaine}`, ...extra });
}
const relancable = (nom, extra = {}) => fiche(nom, { statut: 'envoye', date_envoi: jours(6), message_id: `<premier-${nom.toLowerCase()}@sk-exemple.test>`, boite: 'sk', ...extra });
const tour = async () => { await db.setState('autopilot', { nextAt: 0 }); await autopilot.tick(); };
const recus = (p) => [...origine.recus, ...sk.recus].filter((m) => m.to.includes(p.email));
const alertes = () => [...origine.recus, ...sk.recus].filter((m) => m.to.includes('alertes@exemple-equipe.test'));
const vieillir = async (p) => {
  const date = jours(0.02);
  await db.updateProspect(p.id, { envoi_en_cours: { ...(await db.getProspect(p.id)).envoi_en_cours, date } });
  await db.setState('autopilot', { envois: { [p.id]: date } });
};

// ---------- Entretien du matin ----------
test('entretien des fiches en file ou en cours : rien ne part, puis l\'envoi reprend dès qu\'il est fini, même en échec', async () => {
  const p = await fiche('Zephyra');
  await db.addJobs([{ type: 'entretien', payload: {}, priority: 5 }]);
  await tour();
  assert.equal(recus(p).length, 0, 'en file : l\'entretien peut encore écarter la fiche');
  const tache = await db.claimJob();
  await tour();
  assert.equal(recus(p).length, 0, 'en cours');
  await db.jobDone(tache.id, 'registre en panne');
  await tour();
  assert.equal(recus(p).length, 1, 'fini : le message part');
  assert.equal((await db.getProspect(p.id)).statut, 'envoye');
});

// ---------- Envoi interrompu ----------
test('la connexion tombe après la remise du message : jamais renvoyé, Inès demande, « Non » le remet en file', async () => {
  const p = await fiche('Alphea');
  sk.mode = 'coupe';
  await tour();
  sk.mode = 'ok';
  for (let i = 0; i < 3; i += 1) await tour();
  assert.equal(recus(p).length, 1, 'un seul exemplaire');
  await vieillir(p);
  await tour();
  assert.equal(recus(p).length, 1);
  const x = await db.getProspect(p.id);
  assert.equal(x.statut, 'envoye', 'traité comme parti : une réponse sera lue');
  assert.equal(x.envoi_en_cours, null);
  const [q] = (await ines.questionsOuvertes()).filter((y) => y.type === 'envoi');
  assert.match(q.detail, /Envoyés/);
  // Pas de relance tant que Kéo n'a pas répondu.
  await db.updateProspect(p.id, { date_envoi: jours(6) });
  assert.equal(await autopilot.nextAction(), null);
  await ines.repondre(q.id, { choix: 'renvoyer' });
  await tour();
  assert.equal(recus(p).length, 2);
  assert.equal((await db.getProspect(p.id)).statut, 'envoye');
});

test('envoi interrompu puis retrouvé dans « Envoyés » : noté comme parti, sans question', async () => {
  const p = await fiche('Alphea', { boite: 'origine', date_envoi: null });
  const t = { type: 'premier', date: jours(0.02), message_id: '<perdu@gmail.test>', boite: 'origine', to: p.email };
  await db.updateProspect(p.id, { envoi_en_cours: t });
  await db.setState('autopilot', { envois: { [p.id]: t.date } });
  await envoi.reprendreEnvois({ client: fauxImap([], { envoyes: [{ uid: 1, to: p.email, from: 'k', date: t.date, id: t.message_id }] }) });
  const x = await db.getProspect(p.id);
  assert.equal(x.statut, 'envoye');
  assert.equal(x.message_id, t.message_id);
  assert.ok(!x.relance_suspendue);
  assert.equal((await ines.questionsOuvertes()).length, 0);
  assert.equal((await db.sentToday('premier')), 1);
});

test('le programme s\'arrête juste après l\'envoi, ou la base ne répond plus : l\'e-mail ne repart pas', async () => {
  const m = await demarrer();
  const f = await fiche('Alphea');
  // La base tombe dès que le message est parti (écriture du statut impossible).
  const ecrire = m.pUpdate;
  m.pUpdate = async (...a) => { if (recus(f).length && panne) throw Object.assign(new Error('Base de données injoignable'), { status: 503 }); return ecrire(...a); };
  let panne = true;
  await tour().catch(() => {});
  assert.equal(recus(f).length, 1);
  panne = false;
  for (let i = 0; i < 3; i += 1) await tour();
  assert.equal(recus(f).length, 1, 'toujours un seul exemplaire');
});

test('compteur en panne : l\'envoi reste noté, rien ne repart', async () => {
  const m = await demarrer();
  const f = await fiche('Alphea');
  const vrai = m.sendInc;
  m.sendInc = async (...a) => { if (recus(f).length) throw new Error('compteur indisponible'); return vrai(...a); };
  await tour().catch(() => {});
  assert.equal((await db.getProspect(f.id)).statut, 'envoye');
  m.sendInc = vrai;
  await tour();
  assert.equal(recus(f).length, 1);
});

test('deux envois lancés ensemble (autopilote et bouton) : un seul e-mail', async () => {
  await demarrer({ latence: () => Math.random() * 4 });
  const p = await fiche('Alphea');
  await Promise.allSettled([autopilot.sendFirst(p), autopilot.sendFirst(p), autopilot.sendFirst(p)]);
  assert.equal(recus(p).length, 1);
  const r = await relancable('Betaline');
  await Promise.allSettled([autopilot.sendRelance(r), autopilot.sendRelance(r)]);
  assert.equal(recus(r).length, 1);
  assert.equal((await db.getProspect(r.id)).relances.length, 1);
});

// ---------- La fiche change au dernier moment ----------
test('« stop » ou réponse arrivés pendant la préparation de l\'envoi : rien ne part, et le statut reste', async () => {
  const m = await demarrer();
  const [a, b] = [await fiche('Alphea'), await relancable('Betaline')];
  // Entre la lecture de la fiche et l'envoi, Kéo appuie sur « Stop » (a) et la relève note une réponse (b).
  const lire = m.oppList;
  let fait = false;
  m.oppList = async (...x) => {
    if (!fait) { fait = true; await m.pUpdate(a.id, { statut: 'stop' }); await m.pUpdate(b.id, { statut: 'repondu', a_repondu: true, date_reponse: jours(0) }); }
    return lire(...x);
  };
  await autopilot.sendFirst(a).catch(() => {});
  await autopilot.sendRelance(b).catch(() => {});
  assert.equal(recus(a).length + recus(b).length, 0);
  assert.equal((await db.getProspect(a.id)).statut, 'stop');
  assert.equal((await db.getProspect(b.id)).statut, 'repondu');
});

// ---------- Boîte qui refuse ----------
for (const [mode, motif] of [['quota', 'limite du jour (550)'], ['quota4', 'trop de messages (451)']]) {
  test(`${motif} : la boîte se repose, les fiches restent intactes, l'autre boîte continue, une seule alerte`, async () => {
    const p = [];
    for (const nom of ['Alphea', 'Betaline', 'Gammelo']) p.push(await fiche(nom));
    const ancienne = await relancable('Deltano', { boite: 'origine' });
    sk.mode = mode;
    for (let i = 0; i < 6; i += 1) await tour();
    for (const f of p) {
      const x = await db.getProspect(f.id);
      assert.equal(x.statut, 'approuve');
      assert.ok(!x.bounce && !x.erreur && !x.essais_envoi);
    }
    const st = await db.getState('autopilot');
    assert.equal(st.running, true);
    assert.ok(new Date(st.boitesPause.sk.jusqua) > Date.now());
    assert.equal(recus(ancienne).length, 1, 'l\'autre boîte finit ses conversations');
    assert.equal(alertes().length, 1, 'l\'alerte passe par l\'autre boîte');
    assert.equal((await autopilot.autopilotState()).boitesPause[0].boite, 'sk');
    // La limite est levée : tout repart.
    sk.mode = 'ok';
    await db.setState('autopilot', { boitesPause: { sk: { ...st.boitesPause.sk, jusqua: jours(0.01) } } });
    for (let i = 0; i < 3; i += 1) await tour();
    for (const f of p) assert.equal((await db.getProspect(f.id)).statut, 'envoye');
    assert.ok(!(await db.getState('autopilot')).boitesPause?.sk);
  });
}

test('mot de passe de la boîte refusé : l\'alerte part par l\'autre boîte ; si les deux refusent, elle est retentée', async () => {
  await fiche('Alphea');
  sk.mode = 'auth-ko';
  await tour();
  assert.equal((await db.getState('autopilot')).running, false);
  const settings = await db.settings();
  const ronde = (hour) => supervision.ronde({ local: { hour, ymd: '2026-12-28' }, settings });
  origine.mode = 'auth-ko';
  await ronde(10);
  assert.equal(alertes().length, 0);
  assert.deepEqual((await db.getState('supervision')).dejaMaile, {});
  origine.mode = 'ok';
  await ronde(11);
  assert.equal(alertes().length, 1);
  await ronde(12);
  assert.equal(alertes().length, 1);
});

// ---------- Relances ----------
test('relance trop ancienne : pas envoyée, la fiche passe en fin de séquence', async () => {
  const a = await relancable('Alphea', { date_envoi: jours(45), telephone: '01 23 45 67 89' });
  const b = await relancable('Betaline', { date_envoi: jours(60), relances: [{ date: jours(40), message_id: '<r@x>' }], statut: 'relance' });
  for (let i = 0; i < 3; i += 1) await tour();
  assert.equal(recus(a).length + recus(b).length, 0);
  assert.equal((await db.getProspect(a.id)).statut, 'a_appeler');
  assert.equal((await db.getProspect(b.id)).statut, 'stop');
});

test('courrier pas relu depuis plus de 45 minutes : pas de relance ; relu, elle part', async () => {
  const a = await relancable('Alphea');
  process.env.SK_IMAP_HOST = 'imap.invalid';
  process.env.IMAP_HOST = 'imap.invalid';
  await db.setState('autopilot', { lectures: { sk: jours(0.1), origine: jours(0) }, essaiLecture: new Date().toISOString() });
  assert.equal(await autopilot.nextAction(), null);
  await db.setState('autopilot', { lectures: { sk: new Date().toISOString() } });
  assert.equal((await autopilot.nextAction()).p.id, a.id);
});

test('recherche refusée ou boîte coupée : ce n\'est pas « aucun message », la relance attend et l\'alerte part', async () => {
  const a = await relancable('Alphea');
  process.env.SK_IMAP_HOST = 'imap.invalid';
  const muette = { sk: fauxImap([{ uid: 1, from: a.email, date: jours(0.05), id: '<r1@x>', source: courriel(a.email, 'Re: Le site', 'Oui') }], { boite: 'sk', rechercheRefusee: true }) };
  await autopilot.syncInbox({ clients: Object.values(muette) }).catch(() => {});
  const st = await db.getState('autopilot');
  assert.deepEqual(st.lectureKo, ['sk']);
  assert.ok(!st.lectures?.sk);
  assert.equal(await autopilot.nextAction(), null);
  assert.ok(!(await supervision.checks()).some((c) => c.cle === 'courrier-sk'), 'une panne courte n\'alerte pas');
  const c = (await supervision.checks(new Date(Date.now() + 3 * 3600_000))).find((x) => x.cle === 'courrier-sk');
  assert.equal(c.level, 'error');
  assert.match(c.msg, /illisible depuis/);
  // La panne finie, le message est lu et l'alerte disparaît.
  await autopilot.syncInbox({ clients: [fauxImap([{ uid: 1, from: a.email, date: jours(0.05), id: '<r1@x>', source: courriel(a.email, 'Re: Le site', 'Oui') }], { boite: 'sk' })] });
  assert.equal((await db.getProspect(a.id)).statut, 'repondu');
  assert.ok(!(await supervision.checks(new Date(Date.now() + 3 * 3600_000))).some((x) => x.cle === 'courrier-sk'));
});

// ---------- Adresses ----------
test('adresse d\'une messagerie peu connue : deux entreprises différentes, pas « déjà contactée »', async () => {
  await fiche('Alphea', { email: 'alphea.exemple@numericable.fr', statut: 'envoye', date_envoi: jours(2) });
  assert.equal(!!(await db.domainAlreadyContacted('betaline.exemple@numericable.fr')), false);
  assert.equal(!!(await db.domainAlreadyContacted('alphea.exemple@numericable.fr')), true, 'la même adresse, si');
});

// ---------- Veille ----------
test('worker réveillé mais jamais fini : le veilleur externe dit faux, alerte ; une nuit de silence n\'alerte pas', async () => {
  const t = (h, m = 0) => new Date(Date.UTC(2026, 11, 8, h, m));
  for (let m = 0; m <= 40; m += 5) { await autopilot.noterPassage(t(9, m)); await autopilot.noterReveil(t(9, m)); }
  assert.equal((await autopilot.sante(t(9, 20))).ok, true);
  assert.equal((await autopilot.sante(t(9, 41))).ok, false);
  await autopilot.noterWorker('clé refusée');
  assert.match((await supervision.checks(t(9, 41))).find((c) => c.cle === 'worker').msg, /ne tourne plus.*clé refusée/);
  await autopilot.noterWorker();
  assert.equal((await autopilot.sante(t(9, 42))).ok, true);
  assert.ok(!(await supervision.checks(t(9, 42))).some((c) => c.cle === 'worker'));
  await autopilot.noterReveil(t(19, 55));
  await autopilot.noterPassage(new Date(Date.UTC(2026, 11, 9, 6, 30)));
  assert.equal((await autopilot.sante(new Date(Date.UTC(2026, 11, 9, 6, 31)))).ok, true);
});

test('fiches en erreur : signalées, alerte grave à partir de trois', async () => {
  await fiche('Alphea', { statut: 'erreur', erreur: 'Boîte pleine', erreur_le: jours(0.1) });
  assert.equal((await supervision.checks()).find((c) => c.cle === 'erreurs').level, 'warn');
  await fiche('Betaline', { statut: 'erreur', erreur_le: jours(0.1) });
  await fiche('Gammelo', { statut: 'erreur', erreur_le: jours(0.1) });
  await fiche('Deltano', { statut: 'erreur', erreur_le: jours(9) });
  const c = (await supervision.checks()).find((x) => x.cle === 'erreurs');
  assert.equal(c.level, 'error');
  assert.match(c.msg, /3 fiches en erreur/);
});

test('mode test : le prospect ne reçoit rien, sa fiche reste à envoyer', async () => {
  await db.updateSettings({ dryRun: true });
  const p = await fiche('Alphea');
  await tour();
  assert.equal(recus(p).length, 0);
  assert.equal((await db.getProspect(p.id)).statut, 'approuve');
});
