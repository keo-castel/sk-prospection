// Envoi des e-mails (SMTP) et lecture des réponses (IMAP), avec la boîte mail de SK Automation.
// Google Workspace, OVH, Zoho, Outlook… : n'importe quel fournisseur, réglé dans .env.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';

export const smtpConfigured = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
export const imapConfigured = () => !!(process.env.IMAP_HOST && (process.env.IMAP_USER || process.env.SMTP_USER) && (process.env.IMAP_PASS || process.env.SMTP_PASS));

export const fromAddress = () => process.env.SMTP_FROM || process.env.SMTP_USER || '';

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

const STOP_RE = /\b(stop|désinscri|desinscri|ne plus (?:me )?(?:contacter|écrire|recevoir)|pas intéressé|pas interesse|retirez|unsubscribe)\b/i;

function textFromSource(src) {
  const raw = src.toString('utf8');
  const body = raw.split(/\r?\n\r?\n/).slice(1).join('\n');
  // Décodage sommaire du quoted-printable ; on coupe la citation de notre message.
  const decoded = body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const cut = decoded.split(/\n(?:Le .{5,80} a écrit|On .{5,80} wrote|-{2,} ?Original|De ?: )/)[0];
  return cut.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
}

// Cherche dans la boîte de réception les réponses des prospects contactés, et les e-mails revenus en erreur.
// prospects : [{ id, email, date_envoi }]. Retourne { replies: [{id, extrait, stop}], bounces: [id] }.
export async function checkInbox(prospects) {
  if (!imapConfigured() || !prospects.length) return { replies: [], bounces: [] };
  const client = new ImapFlow({
    host: process.env.IMAP_HOST,
    port: +(process.env.IMAP_PORT || 993),
    secure: true,
    auth: { user: process.env.IMAP_USER || process.env.SMTP_USER, pass: process.env.IMAP_PASS || process.env.SMTP_PASS },
    logger: false,
  });
  const replies = [];
  const bounces = [];
  await client.connect();
  const lock = await client.getMailboxLock('INBOX');
  try {
    const since = new Date(Math.min(...prospects.map((p) => new Date(p.date_envoi).getTime())));
    for (const p of prospects) {
      const uids = await client.search({ from: p.email, since: new Date(p.date_envoi) }, { uid: true });
      if (uids && uids.length) {
        const msg = await client.fetchOne(String(uids[uids.length - 1]), { source: true }, { uid: true });
        const extrait = msg?.source ? textFromSource(msg.source) : '';
        replies.push({ id: p.id, extrait, stop: STOP_RE.test(extrait.slice(0, 300)) });
      }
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

// Test de connexion à la boîte de réception (Réglages → Tester les connexions).
export async function verifyImap() {
  if (!imapConfigured()) throw new Error('IMAP non configuré');
  const client = new ImapFlow({
    host: process.env.IMAP_HOST,
    port: +(process.env.IMAP_PORT || 993),
    secure: true,
    auth: { user: process.env.IMAP_USER || process.env.SMTP_USER, pass: process.env.IMAP_PASS || process.env.SMTP_PASS },
    logger: false,
  });
  await client.connect();
  await client.logout().catch(() => {});
  return true;
}
