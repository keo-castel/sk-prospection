// Envoi des e-mails (SMTP) et lecture des réponses (IMAP), avec la boîte mail de SK Automation.
// Google Workspace, OVH, Zoho, Outlook… : n'importe quel fournisseur, réglé dans .env.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { env } from './env.js';

export const smtpConfigured = () => !!(env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS'));
export const imapConfigured = () => !!(env('IMAP_HOST') && (env('IMAP_USER') || env('SMTP_USER')) && (env('IMAP_PASS') || env('SMTP_PASS')));

export const fromAddress = () => env('SMTP_FROM') || env('SMTP_USER');

let transport = null;
export const sentForTests = [];
function smtp() {
  if (!smtpConfigured()) throw new Error('Boîte d\'envoi non configurée : renseigne SMTP_HOST, SMTP_USER et SMTP_PASS dans .env');
  // SMTP_HOST=json : boîte factice (tests, démonstration) — rien ne part, les e-mails sont gardés en mémoire.
  if (!transport && process.env.SMTP_HOST === 'json') {
    transport = nodemailer.createTransport({ jsonTransport: true });
    transport.verify = async () => true;
    const send = transport.sendMail.bind(transport);
    transport.sendMail = async (m) => { const info = await send(m); sentForTests.push(JSON.parse(info.message)); return info; };
  }
  if (!transport) {
    const port = +(process.env.SMTP_PORT || 465);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

export async function verifySmtp() {
  await smtp().verify();
  return true;
}

// Texte brut volontairement : un e-mail simple, comme écrit à la main, passe mieux les filtres anti-spam qu'un HTML chargé.
export async function sendEmail({ to, subject, text, inReplyTo = null, senderName = '' }) {
  const from = fromAddress();
  const headers = {};
  // Lien de désinscription en un clic reconnu par Gmail et Outlook (renvoie vers notre boîte).
  headers['List-Unsubscribe'] = `<mailto:${from}?subject=STOP>`;
  const info = await smtp().sendMail({
    from: senderName ? { name: senderName, address: from } : from,
    to,
    subject,
    text,
    headers,
    ...(inReplyTo ? { inReplyTo, references: [inReplyTo] } : {}),
  });
  return { messageId: info.messageId, accepted: info.accepted, rejected: info.rejected };
}

// ---------- Réponses et e-mails non distribués ----------

// Demande d'arrêt : « stop », désinscription, « plus intéressé »… en mots entiers, lettres accentuées comprises
// (l'ancienne règle manquait « désinscrire », « désinscription » et « pas intéressé. »).
const STOP_RE = new RegExp([
  String.raw`(?<![\p{L}\p{N}-])(?:stop|unsubscribe|d[ée]sinscri\p{L}*|d[ée]sabonn\p{L}*`,
  String.raw`|ne (?:souhait\p{L}+ |veu\p{L}+ |d[ée]sir\p{L}+ )?(?:plus|pas) (?:me |m['’]|nous )?(?:contacter|[ée]crire|recevoir|solliciter|d[ée]marcher|relancer|[êe]tre (?:contact|sollicit|d[ée]march|relanc)[ée]e?s?)`,
  String.raw`|ne (?:me|nous) (?:contact|[ée]criv|sollicit|relanc|d[ée]march)ez plus`,
  String.raw`|(?:me|nous) retir(?:er|ez)|retirez|pas int[ée]ress[ée]e?s?)(?![\p{L}\p{N}-])`,
].join(''), 'iu');
// Objet réduit à un mot d'arrêt : c'est ce qu'envoie le bouton « Se désabonner » de Gmail ou d'Outlook (corps vide).
const OBJET_STOP_RE = /^(?:(?:re|tr|fwd?)\s*:\s*)*(?:stop|unsubscribe|d[ée]sinscri\p{L}*|d[ée]sabonn\p{L}*)[\s.!]*$/iu;

const ENTITES = { eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ugrave: 'ù', ocirc: 'ô', icirc: 'î', rsquo: '’', lsquo: '‘', nbsp: ' ', amp: '&', quot: '"', apos: "'" };
const entites = (s) => s.replace(/&(?:#(\d{2,5})|#x([0-9a-f]{2,4})|([a-z]{3,6}));/gi, (m, d, x, nom) => (d ? String.fromCharCode(+d) : x ? String.fromCharCode(parseInt(x, 16)) : ENTITES[nom.toLowerCase()] ?? m));
const octets = (s) => s.replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
const jeu = (cs) => (/8859|1252|latin/i.test(cs || '') ? 'latin1' : 'utf8');

function enTetes(bloc) {
  const h = {};
  for (const l of bloc.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = l.match(/^([\w-]+):\s*(.*)$/);
    if (m && !(m[1].toLowerCase() in h)) h[m[1].toLowerCase()] = m[2];
  }
  return h;
}

// Mots encodés des en-têtes (« =?UTF-8?B?…?= », « =?UTF-8?Q?…?= »).
const motsEncodes = (s) => s.replace(/=\?([\w-]+)\?([BQ])\?([^?]*)\?=/gi, (_, cs, enc, t) => (enc.toUpperCase() === 'B'
  ? Buffer.from(t, 'base64') : Buffer.from(octets(t.replace(/_/g, ' ')), 'latin1')).toString(jeu(cs)));

// Première partie texte d'un message (texte brut de préférence, sinon HTML), décodée selon son encodage.
// brut : le message lu octet par octet (latin1), pour ne pas abîmer les accents avant le décodage.
function partieTexte(brut, niveau = 0) {
  const i = brut.search(/\r?\n\r?\n/);
  const h = enTetes(i < 0 ? brut : brut.slice(0, i));
  const corps = i < 0 ? '' : brut.slice(i).replace(/^\r?\n\r?\n/, '');
  const type = h['content-type'] || 'text/plain';
  const limite = type.match(/boundary="?([^";]+)"?/i);
  if (/^multipart\//i.test(type) && limite && niveau < 4) {
    let html = null;
    for (const part of corps.split(`--${limite[1]}`).slice(1)) {
      if (part.startsWith('--')) break;
      const r = partieTexte(part.replace(/^\r?\n/, ''), niveau + 1);
      if (r && !r.html) return r;
      if (r && !html) html = r;
    }
    return html;
  }
  if (!/^text\//i.test(type)) return null;
  const cte = (h['content-transfer-encoding'] || '').toLowerCase();
  const buf = cte.includes('base64') ? Buffer.from(corps.replace(/\s+/g, ''), 'base64')
    : Buffer.from(cte.includes('quoted') ? octets(corps.replace(/=\r?\n/g, '')) : corps, 'latin1');
  return { texte: buf.toString(jeu((type.match(/charset="?([^";\s]+)/i) || [])[1])), html: /html/i.test(type) };
}

// Lit une réponse : objet, début du texte (sans la citation de notre message), demande d'arrêt, réponse automatique.
export function lireReponse(source) {
  const brut = Buffer.isBuffer(source) ? source.toString('latin1') : Buffer.from(String(source), 'utf8').toString('latin1');
  const i = brut.search(/\r?\n\r?\n/);
  const h = enTetes(i < 0 ? brut : brut.slice(0, i));
  const sujet = motsEncodes(h.subject || '').trim();
  const p = partieTexte(brut);
  // Seul le début sert (demande d'arrêt, extrait affiché) : on borne le texte pour qu'un message énorme ne ralentisse pas la relève.
  let texte = (p?.texte || '').slice(0, 20_000);
  if (p?.html) texte = texte.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(?:p|div)>/gi, '\n');
  const cut = texte.split(/\n(?:Le .{5,80} a écrit|On .{5,80} wrote|-{2,} ?Original|De ?: )/)[0];
  const extrait = entites(cut.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 1200);
  // Réponse automatique (absence, accusé de réception) : ce n'est pas une réponse du prospect.
  const auto = /auto-(?:replied|generated|notified)/i.test(h['auto-submitted'] || '') || 'x-autoreply' in h || 'x-autorespond' in h
    || /auto[_-]?reply/i.test(h.precedence || '');
  return { sujet, extrait, stop: OBJET_STOP_RE.test(sujet) || STOP_RE.test(extrait.slice(0, 300)), auto };
}

// Parmi les derniers messages d'un prospect (du plus récent au plus ancien) : la demande d'arrêt d'abord,
// sinon la réponse la plus récente qui n'est pas automatique ; rien si tout est automatique.
export const choisirReponse = (lus) => lus.find((r) => r.stop) || lus.find((r) => !r.auto) || null;

// Messages de la boîte qui viennent d'un prospect : même adresse d'expéditeur (exacte, pas une partie d'adresse),
// reçus après son premier e-mail (un jour de marge, comme la recherche IMAP « depuis le » qui compte en jours).
// enveloppes : [{ uid, from, date }] dans l'ordre de la boîte. Retourne Map id du prospect -> [uid…].
// Deux fiches peuvent partager une adresse (deux entreprises du même artisan, une adresse Gmail) : chacune voit la réponse.
export function associerMessages(enveloppes, prospects) {
  const parAdresse = new Map();
  for (const p of prospects) {
    if (!p.email) continue;
    const a = p.email.trim().toLowerCase();
    if (!parAdresse.has(a)) parAdresse.set(a, []);
    parAdresse.get(a).push(p);
  }
  const out = new Map();
  for (const m of enveloppes) {
    for (const p of parAdresse.get(String(m.from || '').trim().toLowerCase()) || []) {
      if (m.date && p.date_envoi && new Date(m.date) < new Date(new Date(p.date_envoi) - 86400_000)) continue;
      if (!out.has(p.id)) out.set(p.id, []);
      out.get(p.id).push(m.uid);
    }
  }
  return out;
}

const imapClient = () => new ImapFlow({
  host: process.env.IMAP_HOST,
  port: +(process.env.IMAP_PORT || 993),
  secure: true,
  auth: { user: process.env.IMAP_USER || process.env.SMTP_USER, pass: process.env.IMAP_PASS || process.env.SMTP_PASS },
  logger: false,
});

// Cherche dans la boîte de réception les réponses des prospects contactés, et les e-mails revenus en erreur.
// prospects : [{ id, email, date_envoi }]. Retourne { replies: [{id, extrait, stop}], bounces: [id] }.
// Une seule lecture des en-têtes depuis le plus ancien envoi, quel que soit le nombre de conversations
// (avant : une recherche par prospect, limitée aux 300 conversations les plus récentes).
export async function checkInbox(prospects, { client = null } = {}) {
  if ((!client && !imapConfigured()) || !prospects.length) return { replies: [], bounces: [] };
  client ||= imapClient();
  const replies = [];
  const bounces = [];
  await client.connect();
  const lock = await client.getMailboxLock('INBOX');
  try {
    const since = new Date(Math.min(...prospects.map((p) => new Date(p.date_envoi).getTime())));
    const uids = (await client.search({ since }, { uid: true })) || [];
    // Les en-têtes d'abord (rien d'autre ne doit passer pendant cette lecture), puis les messages retenus.
    const enveloppes = [];
    if (uids.length) {
      // Date d'arrivée dans la boîte (celle du serveur) plutôt que la date écrite par l'expéditeur, parfois fausse.
      for await (const msg of client.fetch(uids, { envelope: true, internalDate: true }, { uid: true })) {
        enveloppes.push({ uid: msg.uid, from: msg.envelope?.from?.[0]?.address || '', date: msg.internalDate || msg.envelope?.date || null });
      }
    }
    const parProspect = associerMessages(enveloppes, prospects);
    const dejaLus = new Map();
    for (const p of prospects) {
      // Les trois derniers messages, du plus récent au plus ancien : une demande d'arrêt dans l'un d'eux compte
      // toujours ; une réponse automatique (absence) n'est pas une réponse, les relances continuent.
      const lus = [];
      for (const uid of (parProspect.get(p.id) || []).sort((a, b) => a - b).slice(-3).reverse()) {
        if (!dejaLus.has(uid)) {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          dejaLus.set(uid, msg?.source ? lireReponse(msg.source) : null);
        }
        if (dejaLus.get(uid)) lus.push(dejaLus.get(uid));
      }
      const r = choisirReponse(lus);
      if (r) replies.push({ id: p.id, extrait: r.extrait || r.sujet || '', stop: r.stop });
    }
    // Rapports de non-distribution : on retrouve l'adresse du prospect dans le corps.
    const bounceUids = await client.search({ or: [{ from: 'mailer-daemon' }, { from: 'postmaster' }], since }, { uid: true });
    if (bounceUids && bounceUids.length) {
      for await (const msg of client.fetch(bounceUids.slice(-100), { source: true }, { uid: true })) {
        const src = msg.source.toString('utf8').toLowerCase();
        for (const p of prospects) if (src.includes(p.email.toLowerCase()) && !bounces.includes(p.id)) bounces.push(p.id);
      }
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return { replies, bounces };
}

// As-tu déjà écrit à cette adresse depuis « depuis » ? On regarde le dossier des messages envoyés de la boîte (les
// e-mails partis par le QG y sont aussi rangés). true / false ; null si la boîte ou le dossier ne peut pas être lu :
// dans le doute, Inès n'envoie rien seule.
export async function dejaEcrit(email, depuis, { client = null } = {}) {
  if ((!client && !imapConfigured()) || !email) return null;
  client ||= imapClient();
  await client.connect();
  try {
    const envoyes = (await client.list()).find((b) => b.specialUse === '\\Sent');
    if (!envoyes) return null;
    const lock = await client.getMailboxLock(envoyes.path);
    try {
      const uids = (await client.search({ to: email, since: new Date(depuis) }, { uid: true })) || [];
      if (!uids.length) return false;
      // Lecture complète avant de conclure (on ne coupe pas une lecture IMAP en cours) ; « since » est au jour près.
      const dates = [];
      for await (const msg of client.fetch(uids, { internalDate: true }, { uid: true })) dates.push(new Date(msg.internalDate));
      return dates.some((d) => d > new Date(depuis));
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

// Test de connexion à la boîte de réception (Réglages → Tester les connexions).
export async function verifyImap() {
  if (!imapConfigured()) throw new Error('IMAP non configuré');
  const client = imapClient();
  await client.connect();
  await client.logout().catch(() => {});
  return true;
}
