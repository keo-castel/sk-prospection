// Envoi des e-mails (SMTP) et lecture des réponses (IMAP), avec la boîte mail de SK Automation (ou deux boîtes pendant un changement d'adresse).
// Google Workspace, OVH, Zoho, Outlook… : n'importe quel fournisseur, réglé dans .env.
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { env } from './env.js';
import { FREE_MAIL, domaineEmail, adresseValide } from './adresses.js';
import { lireReponse, lireAvis, refusDeFiltre, objetStop, identifiants, texteEnTete } from './courrier.js';

// Deux boîtes possibles pendant un changement d'adresse :
// - « origine » : SMTP_USER / SMTP_PASS (IMAP_USER / IMAP_PASS si différents), la boîte de départ ;
// - « sk » : SK_SMTP_USER / SK_SMTP_PASS, la boîte de l'entreprise (mêmes serveurs que l'origine, sauf SK_SMTP_HOST,
//   SK_SMTP_PORT, SK_IMAP_HOST, SK_IMAP_PORT).
// Dès que la boîte de SK est branchée, les nouvelles conversations partent d'elle. Celles commencées avec la boîte
// d'origine s'y terminent (relances, réponses), pour rester dans le même fil, et le QG lit les réponses des deux.
const BOITES = {
  origine: () => ({
    host: env('SMTP_HOST'), port: +(env('SMTP_PORT') || 465), user: env('SMTP_USER'), pass: env('SMTP_PASS'),
    from: env('SMTP_FROM') || env('SMTP_USER'),
    imapHost: env('IMAP_HOST'), imapPort: +(env('IMAP_PORT') || 993),
    imapUser: env('IMAP_USER') || env('SMTP_USER'), imapPass: env('IMAP_PASS') || env('SMTP_PASS'),
  }),
  sk: () => ({
    host: env('SK_SMTP_HOST') || env('SMTP_HOST'), port: +(env('SK_SMTP_PORT') || env('SMTP_PORT') || 465),
    user: env('SK_SMTP_USER'), pass: env('SK_SMTP_PASS'), from: env('SK_SMTP_USER'),
    imapHost: env('SK_IMAP_HOST') || env('IMAP_HOST'), imapPort: +(env('SK_IMAP_PORT') || env('IMAP_PORT') || 993),
    imapUser: env('SK_SMTP_USER'), imapPass: env('SK_SMTP_PASS'),
  }),
};
const config = (b) => (BOITES[b] ? BOITES[b]() : {});
const envoiPret = (c) => !!(c.host && c.user && c.pass);
const lecturePrete = (c) => !!(c.imapHost && c.imapUser && c.imapPass);

export const boiteSk = () => envoiPret(config('sk'));
export const boitesEnvoi = () => Object.keys(BOITES).filter((b) => envoiPret(config(b)));
export const boitesLecture = () => Object.keys(BOITES).filter((b) => lecturePrete(config(b)));
export const boiteParDefaut = () => (boiteSk() || !envoiPret(config('origine')) ? 'sk' : 'origine');
// Boîte d'une conversation : celle de son premier e-mail. Les conversations commencées avant l'arrivée de la boîte
// de SK n'ont rien d'enregistré : c'était la boîte d'origine. Une boîte débranchée depuis : la boîte par défaut.
export function boiteDe(p) {
  const b = p?.boite || (p?.date_envoi ? 'origine' : boiteParDefaut());
  return envoiPret(config(b)) ? b : boiteParDefaut();
}

export const smtpConfigured = () => boitesEnvoi().length > 0;
export const imapConfigured = () => boitesLecture().length > 0;
export const fromAddress = (boite = boiteParDefaut()) => config(boite).from || '';

const transports = new Map();
export const sentForTests = [];
// nodemailer et imapflow : chargés au premier e-mail envoyé ou lu, pas à chaque réveil du serveur.
async function smtp(boite = boiteParDefaut()) {
  const c = config(boite);
  if (!envoiPret(c)) throw new Error("Boîte d'envoi non configurée : renseigne SMTP_HOST, SMTP_USER et SMTP_PASS (ou SK_SMTP_USER et SK_SMTP_PASS) dans .env");
  if (transports.has(boite)) return transports.get(boite);
  const nodemailer = (await import('nodemailer')).default;
  if (transports.has(boite)) return transports.get(boite); // un autre envoi l'a préparée pendant le chargement
  let transport;
  // SMTP_HOST=json : boîte factice (tests, démonstration) — rien ne part, les e-mails sont gardés en mémoire.
  if (c.host === 'json') {
    transport = nodemailer.createTransport({ jsonTransport: true });
    transport.verify = async () => true;
    const send = transport.sendMail.bind(transport);
    transport.sendMail = async (m) => { const info = await send(m); sentForTests.push(JSON.parse(info.message)); return info; };
  } else {
    // Délais courts : une boîte muette ne doit pas tenir un tour d'autopilote (10 minutes d'attente par défaut).
    transport = nodemailer.createTransport({ host: c.host, port: c.port, secure: c.port === 465, auth: { user: c.user, pass: c.pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 45_000 });
    // Le message a-t-il été transmis en entier ? Si la connexion casse après, la boîte l'a peut-être accepté.
    transport.use('stream', (mail, fin) => {
      const { suivi } = mail.data;
      if (suivi) mail.message.transform(() => new Transform({ transform(bout, _, suite) { suite(null, bout); }, flush(suite) { suivi.transmis = true; suite(); } }));
      fin();
    });
  }
  transports.set(boite, transport);
  return transport;
}

// Sans boîte précisée : toutes les boîtes branchées.
export async function verifySmtp(boite = null) {
  for (const b of boite ? [boite] : boitesEnvoi()) await (await smtp(b)).verify();
  return true;
}

// Identifiant d'un e-mail, choisi avant l'envoi : il est noté sur la fiche d'abord, puis sert à retrouver le message
// dans « Envoyés » si la connexion casse, et à reconnaître les réponses et les avis d'échec.
export const nouvelId = (boite = boiteParDefaut()) => `<${crypto.randomUUID()}@${domaineEmail(fromAddress(boite)) || 'qg.local'}>`;

// Texte brut volontairement : un e-mail simple, comme écrit à la main, passe mieux les filtres anti-spam qu'un HTML chargé.
// boite : celle de la conversation (boiteDe) ; par défaut, la boîte de SK si elle est branchée.
// interne : message du QG à l'équipe (alerte, liste d'appels), sans lien de désinscription ; si une boîte le refuse,
// il part de l'autre (c'est souvent pour dire que la première est en panne).
// ref : fiche concernée, rappelée dans le lien de désinscription (on retrouve l'entreprise même si le « STOP » vient
// d'une autre adresse). Erreur avec « incertain » : le message était transmis en entier, on ne sait pas s'il est parti.
export async function sendEmail({ to, subject, text, inReplyTo = null, senderName = '', boite = null, interne = false, ref = null, messageId = null, agenda = null }) {
  // Dernier barrage : une adresse décorée ou incomplète (« a<autre@x.fr ») ne part jamais, d'où qu'elle vienne.
  const mauvaise = String(to || '').split(/,\s*/).find((x) => !adresseValide(x));
  if (mauvaise !== undefined) throw new Error(`Adresse invalide : ${mauvaise || 'aucun destinataire'}`);
  boite = boite && envoiPret(config(boite)) ? boite : boiteParDefaut();
  const suivi = {};
  const envoyer = async (b) => {
    const from = fromAddress(b);
    const headers = {};
    // Lien de désinscription en un clic reconnu par Gmail et Outlook (renvoie vers notre boîte).
    if (!interne) headers['List-Unsubscribe'] = `<mailto:${from}?subject=STOP${ref ? `-${String(ref).slice(0, 8)}` : ''}>`;
    const info = await (await smtp(b)).sendMail({
      from: senderName ? { name: senderName, address: from } : from,
      to,
      subject,
      text,
      headers,
      suivi,
      ...(messageId ? { messageId } : {}),
      ...(inReplyTo ? { inReplyTo, references: [inReplyTo] } : {}),
      // Rendez-vous : le fichier que l'agenda du téléphone sait ouvrir.
      ...(agenda ? { attachments: [{ filename: 'rendez-vous.ics', content: agenda, contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }] } : {}),
    });
    return { messageId: info.messageId, accepted: info.accepted, rejected: info.rejected, boite: b, from };
  };
  const tenter = async (b) => {
    suivi.transmis = false;
    try { return await envoyer(b); } catch (err) { if (suivi.transmis && !err.responseCode) err.incertain = true; throw err; }
  };
  try {
    return await tenter(boite);
  } catch (err) {
    if (interne && !err.incertain) {
      for (const b of boitesEnvoi().filter((x) => x !== boite)) {
        // Peut-être parti de cette boîte-ci : c'est ce qu'il faut savoir. Sinon, la première erreur est la plus parlante.
        try { return await tenter(b); } catch (autre) { if (autre.incertain) throw autre; }
      }
    }
    throw err;
  }
}

// ---------- Réponses et e-mails non distribués ----------

// La lecture d'un message (texte sans la citation, demande d'arrêt, absence, avis d'échec) est dans courrier.js.
export { lireReponse };

// Parmi les messages d'un prospect (du plus récent au plus ancien) : la demande d'arrêt d'abord, sinon la réponse la
// plus récente qui n'est pas automatique ; rien si tout est automatique.
export const choisirReponse = (lus) => lus.find((r) => r.stop) || lus.find((r) => !r.auto) || null;

// ---------- À quelle fiche se rattache un message ? ----------
const minus = (v) => String(v || '').trim().toLowerCase();
// Plateformes et annuaires : un « site » chez eux ne dit pas que leurs e-mails viennent de l'entreprise.
const PLATEFORME = /(?:^|\.)(?:facebook|instagram|linkedin|google|wix|wixsite|jimdo|jimdosite|jimdofree|wordpress|webnode|canalblog|over-blog|e-monsite|pagesjaunes|solocal|societe|pappers|travaux|habitatpresto|houzz|site-solocal|business|github|netlify|vercel|shopify|myshopify|ovh|ionos)\.[a-z.]{2,8}$/i;
const objetNu = (v) => minus(v).replace(/^(?:\s*(?:re|r|tr|fw|fwd|réf|aw|sv)\s*(?:\[\d+\])?\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();
// Tous les identifiants de nos e-mails dans une conversation : premier message, relances, réponses d'Inès, anciens envois.
// Premier e-mail de la conversation : prospection, ou confirmation de RDV et accusé de réception.
const premierEcrit = (p) => p.date_envoi || p.ecrit_le || null;
export const nosIdentifiants = (p) => [...new Set([p.message_id, ...(p.relances || []).map((r) => r.message_id), ...(p.message_ids || []), p.rdv_ecrit?.id, p.envoi_en_cours?.message_id].filter(Boolean))];

function repertoire(prospects) {
  const cles = { fil: new Map(), adresse: new Map(), autre: new Map(), domaine: new Map(), objet: new Map() };
  const mettre = (m, cle, p) => { if (!cle) return; if (!m.has(cle)) m.set(cle, new Set()); m.get(cle).add(p.id); };
  for (const p of prospects) {
    for (const id of nosIdentifiants(p)) mettre(cles.fil, minus(id), p);
    mettre(cles.adresse, minus(p.email), p);
    for (const e of [...(p.emails || []), ...(p.emails_ko || []), p.reponse_de]) mettre(cles.autre, minus(e), p);
    for (const d of new Set([domaineEmail(p.email), p.site_domain].map(minus))) if (d && !FREE_MAIL.test(`@${d}`) && !PLATEFORME.test(d)) mettre(cles.domaine, d, p);
    if (objetNu(p.objet).length >= 12) mettre(cles.objet, objetNu(p.objet), p);
  }
  return cles;
}
const domaineParent = (d) => d.split('.').slice(-2).join('.');

// Fiches concernées par un message : d'abord le fil (il répond à l'un de nos e-mails), puis l'adresse exacte (deux
// fiches peuvent la partager : chacune voit la réponse), une autre adresse connue de la fiche, l'objet repris mot pour
// mot, et enfin le domaine de l'entreprise (jamais une messagerie grand public). null : personne.
export function rattacher(m, cles) {
  const parFil = new Set((m.fil || []).flatMap((id) => [...(cles.fil.get(minus(id)) || [])]));
  const de = minus(m.from);
  const exacte = cles.adresse.get(de) || new Set();
  if (parFil.size || exacte.size) return { par: parFil.size ? 'fil' : 'adresse', ids: [...new Set([...parFil, ...exacte])] };
  const autre = cles.autre.get(de);
  if (autre) return { par: 'autre', ids: [...autre] };
  const repris = /^\s*(?:re|r|tr|fwd?|aw|sv)\s*(?:\[\d+\])?\s*:/i.test(m.sujet || '') && cles.objet.get(objetNu(m.sujet));
  if (repris) return { par: 'objet', ids: [...repris] };
  const d = domaineEmail(de);
  const societe = d && (cles.domaine.get(d) || cles.domaine.get(domaineParent(d)));
  return societe ? { par: 'domaine', ids: [...societe] } : null;
}

// ---------- Lecture des boîtes ----------
const imapClient = async (boite) => {
  const c = config(boite);
  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({ host: c.imapHost, port: c.imapPort, secure: true, auth: { user: c.imapUser, pass: c.imapPass }, logger: false, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 60_000 });
  // Coupure entre deux commandes : sans écouteur, l'erreur arrêterait tout le programme. La commande suivante échouera.
  client.on('error', () => {});
  client.boite = boite;
  return client;
};
// client / clients : boîtes factices des tests (clients : plusieurs, chacune avec sa propriété boite).
const lecteurs = async (client, clients = null) => clients || (client ? [client] : Promise.all(boitesLecture().map(imapClient)));
const JOUR = 86400_000;
// Au-delà de 60 jours sans échange, on ne remonte pas plus loin dans la boîte.
export const LECTURE_JOURS = 60;
const temps = (d) => (d ? new Date(d).getTime() : 0);

// Une recherche refusée par le serveur revient à « false » : ce n'est pas « aucun message », c'est une panne de lecture.
async function chercher(client, critere) {
  const r = await client.search(critere, { uid: true });
  if (r === false) throw new Error('la boîte refuse la recherche des messages');
  return r || [];
}

const EXPEDITEUR_AVIS = /^(?:mailer-daemon|mail-daemon|postmaster|mdaemon|microsoftexchange[0-9a-f]+)@/i;
const SUJET_AVIS = /undeliver|undelivered|delivery (?:status|failure|has failed)|returned mail|mail delivery (?:failed|system)|non remis|non distribu|[ée]chec de (?:la )?(?:remise|distribution|l['’]envoi)|remise impossible/i;

// Cherche les réponses des prospects contactés et les e-mails revenus en erreur (réception, puis indésirables pour les
// expéditeurs qu'on a contactés). prospects : fiches suivies. dejaVus : avis et messages déjà traités (identifiants).
// nous : nos propres adresses (un message de l'équipe n'est jamais la réponse d'un prospect).
// Retourne { replies: [{ id, extrait, stop, doute… }], absences, vus: { idFiche: [messages] }, bounces: [idFiche], echecs,
// arrets (« STOP » sans fiche), ambigus, avisVus, lues: [boite], erreurs: [{ boite, message }] }.
// Une seule lecture des en-têtes depuis le plus ancien envoi, quel que soit le nombre de conversations, et seuls les
// messages nouveaux des prospects sont ouverts : le contenu des autres messages de la boîte n'est jamais lu.
// Une boîte illisible n'empêche pas de lire l'autre ; si aucune ne peut être lue, l'erreur remonte.
export async function checkInbox(prospects, { client = null, clients = null, dejaVus = [], nous = [], now = new Date() } = {}) {
  const boites = await lecteurs(client, clients);
  const vide = { replies: [], absences: [], vus: {}, bounces: [], echecs: [], arrets: [], ambigus: [], avisVus: [], lues: [], erreurs: [] };
  if (!boites.length || !prospects.length) return vide;
  const r = { messages: new Map(), echecs: [], arrets: [], ambigus: [], avisVus: [], lues: [] };
  const erreurs = [];
  const fiches = new Map(prospects.map((p) => [p.id, p]));
  const contexte = { fiches, cles: repertoire(prospects), dejaVus: new Set(dejaVus), nous: new Set([...nous, ...Object.keys(BOITES).map((b) => config(b).from)].map(minus).filter(Boolean)), now, r };
  for (const c of boites) {
    try { await lireBoite(c, contexte); r.lues.push(c.boite || 'origine'); } catch (err) { erreurs.push({ boite: c.boite || 'origine', message: err.message, err }); }
  }
  if (erreurs.length === boites.length) throw erreurs[0].err;
  const replies = [];
  const absences = [];
  const vus = {};
  for (const [id, liste] of r.messages) {
    // Un même message arrivé dans les deux boîtes ne compte qu'une fois. Du plus récent au plus ancien.
    const lus = [...new Map(liste.map((m) => [m.id, m])).values()].sort((a, b) => b.date - a.date);
    vus[id] = lus.map((m) => m.id);
    const choix = choisirReponse(lus);
    if (choix) {
      // Plusieurs messages d'un coup (« Oui, volontiers », puis « Mon numéro… ») : on les garde tous, dans l'ordre.
      const vraies = choix.stop ? [choix] : lus.filter((m) => !m.auto).reverse();
      const tous = (cle) => [...new Set(vraies.flatMap((m) => m[cle] || []))];
      const lisibles = vraies.filter((m) => !m.illisible);
      replies.push({
        id, stop: choix.stop, doute: vraies.some((m) => m.doute), illisible: !lisibles.length, sujet: choix.sujet, de: choix.de, date: new Date(choix.date).toISOString(),
        extrait: lisibles.map((m) => m.extrait).join('\n\n').slice(0, 1500) || (choix.stop ? choix.sujet : `(message sans texte lisible${tous('pieces').length ? `, pièce jointe : ${tous('pieces').join(', ')}` : ''}${choix.sujet ? `, objet : ${choix.sujet}` : ''})`),
        pieces: tous('pieces'), telephones: tous('telephones'), veut_appel: vraies.some((m) => m.veut_appel), spam: vraies.some((m) => m.spam), par: choix.par, messageId: choix.id,
      });
    } else {
      const absent = lus.find((m) => m.absence);
      if (absent) absences.push({ id, retour: absent.absence.retour, date: new Date(absent.date).toISOString() });
    }
  }
  return { ...vide, ...r, messages: undefined, replies, absences, vus, bounces: [...new Set(r.echecs.map((e) => e.id))], erreurs: erreurs.map(({ boite, message }) => ({ boite, message })) };
}

async function lireBoite(client, contexte) {
  await client.connect();
  try {
    await lireDossier(client, 'INBOX', contexte);
    // Une réponse classée dans les indésirables reste une réponse : on y cherche seulement les expéditeurs contactés.
    if (typeof client.list === 'function') {
      try {
        const spam = (await client.list()).find((d) => d.specialUse === '\\Junk');
        if (spam) await lireDossier(client, spam.path, contexte, { spam: true });
      } catch { /* dossier absent ou fermé : la réception est lue, c'est l'essentiel */ }
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function lireDossier(client, dossier, { fiches, cles, dejaVus, nous, now, r }, { spam = false } = {}) {
  const verrou = await client.getMailboxLock(dossier);
  try {
    const limite = now - LECTURE_JOURS * JOUR;
    const since = new Date(Math.max(limite, Math.min(...[...fiches.values()].map((p) => temps(premierEcrit(p))))));
    const uids = await chercher(client, { since });
    // Les en-têtes d'abord (rien d'autre ne doit passer pendant cette lecture), puis les messages retenus.
    const enveloppes = [];
    if (uids.length) {
      // Date d'arrivée dans la boîte (celle du serveur) plutôt que la date écrite par l'expéditeur, parfois fausse.
      for await (const msg of client.fetch(uids, { envelope: true, internalDate: true, headers: ['references'] }, { uid: true })) {
        const e = msg.envelope || {};
        const from = e.from?.[0]?.address || '';
        const date = temps(msg.internalDate || e.date);
        enveloppes.push({ uid: msg.uid, from, date, sujet: texteEnTete(e.subject), id: e.messageId || `sans-id:${from}:${date}`, fil: identifiants(`${e.inReplyTo || ''} ${msg.headers ? msg.headers.toString() : ''}`) });
      }
    }
    const lire = async (m) => (await client.fetchOne(String(m.uid), { source: { maxLength: 1_500_000 } }, { uid: true }))?.source;
    for (const m of enveloppes.sort((a, b) => a.uid - b.uid)) {
      const de = minus(m.from);
      if (nous.has(de)) continue;
      const avis = EXPEDITEUR_AVIS.test(de);
      const lien = avis ? null : rattacher(m, cles);
      if (avis || (!lien && SUJET_AVIS.test(m.sujet))) {
        if (spam || dejaVus.has(m.id)) continue;
        const source = await lire(m);
        for (const e of source ? echecsDe(lireAvis(source), fiches) : []) r.echecs.push({ ...e, date: new Date(m.date).toISOString(), messageId: m.id });
        r.avisVus.push(m.id);
        continue;
      }
      const arret = objetStop(m.sujet);
      const parRef = arret?.ref ? [...fiches.keys()].filter((id) => id.startsWith(arret.ref)) : [];
      const ids = [...new Set([...parRef, ...(lien?.ids || [])])].filter((id) => {
        const p = fiches.get(id);
        // Reçu avant notre premier e-mail : pas une réponse (un jour de marge pour un fil ou une adresse exacte).
        const marge = parRef.includes(id) || ['fil', 'adresse'].includes(lien?.par) ? JOUR : 0;
        return !m.date || !premierEcrit(p) || m.date >= temps(premierEcrit(p)) - marge;
      });
      if (!ids.length) {
        if (arret && !spam && !dejaVus.has(m.id)) r.arrets.push({ de, sujet: m.sujet, ref: arret.ref, date: new Date(m.date).toISOString(), messageId: m.id });
        continue;
      }
      if (spam && lien?.par === 'objet') continue;
      // Objet commun ou société à plusieurs fiches : on ne devine pas laquelle, on le signale.
      if (!parRef.length && ((lien.par === 'objet' && ids.length > 1) || ids.length > 5)) {
        if (!dejaVus.has(m.id)) r.ambigus.push({ de, sujet: m.sujet, ids, date: new Date(m.date).toISOString(), messageId: m.id });
        continue;
      }
      const concernees = ids.filter((id) => {
        const p = fiches.get(id);
        if ((p.messages_vus || []).includes(m.id)) return false;
        // Fiche qui a répondu avant que le QG retienne les messages déjà lus : seuls les suivants sont nouveaux.
        return p.messages_vus || !p.date_reponse || m.date > temps(p.date_reponse);
      });
      if (!concernees.length) continue;
      const source = await lire(m);
      if (!source) continue;
      // Avis d'échec envoyé par le serveur de l'entreprise elle-même, avec un expéditeur inhabituel.
      const rapport = SUJET_AVIS.test(m.sujet) ? lireAvis(source) : null;
      if (rapport && (rapport.retard || rapport.echecs.length)) {
        if (!dejaVus.has(m.id)) for (const e of echecsDe(rapport, fiches)) r.echecs.push({ ...e, date: new Date(m.date).toISOString(), messageId: m.id });
        r.avisVus.push(m.id);
        continue;
      }
      const lu = { ...lireReponse(source, { recu: m.date || now }), id: m.id, date: m.date, spam, par: parRef.length ? 'ref' : lien.par };
      if (!lu.de) lu.de = de;
      for (const id of concernees) { if (!r.messages.has(id)) r.messages.set(id, []); r.messages.get(id).push(lu); }
    }
  } finally {
    verrou.release();
  }
}

// Fiches visées par un avis d'échec. Il doit citer l'identifiant d'un de nos e-mails à cette adresse ; à défaut, notre
// adresse d'envoi avec un code définitif (5.x.x), et ne viser qu'une seule adresse. Un simple message de « postmaster »
// qui énumère des adresses ne fait donc rien.
function echecsDe(avis, fiches) {
  if (!avis?.echecs.length) return [];
  const out = [];
  const nous = Object.keys(BOITES).map((b) => minus(config(b).from)).filter(Boolean);
  const nousCite = nous.some((a) => avis.texte.includes(a));
  const echecs = avis.echecs.filter((e) => !nous.includes(e.adresse) && !EXPEDITEUR_AVIS.test(e.adresse));
  for (const e of echecs) {
    for (const p of fiches.values()) {
      if (minus(p.email) !== e.adresse && minus(p.reponse_de) !== e.adresse) continue;
      const cite = nosIdentifiants(p).find((id) => avis.ids.has(id));
      if (cite || (nousCite && /^5/.test(e.code) && echecs.length === 1)) out.push({ id: p.id, adresse: e.adresse, code: e.code, cite: cite || null, filtre: refusDeFiltre(e) });
    }
  }
  return out;
}

// As-tu déjà écrit à ce prospect depuis « depuis » ? On regarde le dossier des messages envoyés de la boîte (les
// e-mails partis par le QG y sont parfois aussi rangés : ignorer = leurs identifiants). true / false ; null si la boîte
// ou le dossier ne peut pas être lu : dans le doute, Inès n'envoie rien seule.
// Avec deux boîtes : oui si l'une des deux le montre ; dans le doute (une boîte illisible), null.
export async function dejaEcrit(emails, depuis, { client = null, clients = null, ignorer = [] } = {}) {
  const adresses = [...new Set([emails].flat().map(minus).filter(Boolean))];
  const boites = await lecteurs(client, clients);
  if (!boites.length || !adresses.length) return null;
  const aIgnorer = new Set(ignorer.map(minus));
  let doute = false;
  for (const c of boites) {
    const r = await dansEnvoyes(c, async () => {
      for (const to of adresses) {
        const trouves = await envoyesA(c, to, depuis);
        if (trouves.some((m) => m.date > new Date(depuis) && !aIgnorer.has(minus(m.id)))) return true;
      }
      return false;
    }).catch(() => null);
    if (r === true) return true;
    if (r === null) doute = true;
  }
  return doute ? null : false;
}

// Un e-mail dont on ne sait pas s'il est parti : est-il dans « Envoyés » ? true / false ; null si l'on ne peut pas
// conclure (dossier illisible, ou messagerie qui n'y range pas les e-mails envoyés par un logiciel, comme OVH).
export async function retrouverEnvoi({ message_id: id, to, date, boite }, { client = null } = {}) {
  const [c] = client ? [client] : boitesLecture().includes(boite) ? [imapClient(boite)] : [];
  if (!c) return null;
  const present = await dansEnvoyes(c, async () => (await envoyesA(c, to, date)).some((m) => minus(m.id) === minus(id) || Math.abs(m.date - new Date(date)) < 10 * 60_000)).catch(() => null);
  if (present !== false) return present;
  return /gmail|google/i.test(config(boite).imapHost || c.host || '') ? false : null;
}

async function dansEnvoyes(client, regarder) {
  await client.connect();
  try {
    const envoyes = (await client.list()).find((b) => b.specialUse === '\\Sent');
    if (!envoyes) return null;
    const verrou = await client.getMailboxLock(envoyes.path);
    try { return await regarder(); } finally { verrou.release(); }
  } finally {
    await client.logout().catch(() => {});
  }
}
async function envoyesA(client, to, depuis) {
  // « since » est au jour près : le tri à l'heure se fait ensuite. Lecture complète avant de conclure (on ne coupe pas
  // une lecture IMAP en cours).
  const uids = await chercher(client, { to, since: new Date(depuis) });
  const out = [];
  if (uids.length) for await (const m of client.fetch(uids, { internalDate: true, envelope: true }, { uid: true })) out.push({ date: new Date(m.internalDate), id: m.envelope?.messageId || '' });
  return out;
}

// Test de connexion à la boîte de réception (Réglages → Tester les connexions).
export async function verifyImap(boite = null) {
  if (!imapConfigured()) throw new Error('IMAP non configuré');
  for (const b of boite ? [boite] : boitesLecture()) {
    const client = imapClient(b);
    await client.connect();
    await client.logout().catch(() => {});
  }
  return true;
}
