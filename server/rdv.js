// Rendez-vous pris au téléphone : confirmation écrite avec l'événement d'agenda, rappel la veille, et compte rendu demandé
// une fois le rendez-vous passé. Un rendez-vous confirmé par écrit et rappelé la veille est bien moins souvent oublié.
// La confirmation part quelques minutes après l'appel : le temps d'annuler une erreur de bouton.
import crypto from 'node:crypto';
import * as db from './db.js';
import { sendEmail, smtpConfigured, boiteDe } from './mailer.js';
import { signature, salutation, telLisible } from './rules.js';
import { interlocuteur } from './apercu.js';
import { emailPropre } from './annuaires.js';
import { domaineRecoitMails, domaineEmail } from './adresses.js';
import { localParts, jourOuvre, jourFr, heureFr } from './calendrier.js';

const MIN = 60_000;
const DUREE = 45 * MIN;
export const MODES = { sur_place: 'chez vous', telephone: 'par téléphone', visio: 'en visio' };

// ---------- Fichier d'agenda (RFC 5545) ----------
const ics = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const utc = (d) => new Date(d).toISOString().replace(/[-:]|\.\d{3}/g, '');
// Lignes de 75 octets au plus, la suite commence par une espace.
const plier = (l) => { const out = []; let c = ''; for (const x of l) { if (Buffer.byteLength(c + x) > (out.length ? 74 : 75)) { out.push(c); c = ''; } c += x; } out.push(c); return out.join('\r\n '); };
export function fichierAgenda({ uid, debut, titre, description = '', lieu = '', email, nom, maintenant = new Date() }) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SK Automation//QG//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${utc(maintenant)}`,
    `DTSTART:${utc(debut)}`, `DTEND:${utc(new Date(debut).getTime() + DUREE)}`, `SUMMARY:${ics(titre)}`, description && `DESCRIPTION:${ics(description)}`, lieu && `LOCATION:${ics(lieu)}`,
    `ORGANIZER;CN=${String(nom || '').replace(/["\r\n;:,]/g, ' ')}:mailto:${email}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${ics(titre)}`, 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).map(plier).join('\r\n') + '\r\n';
}

const ou = (p, qui) => ({
  sur_place: `${qui.prenom} passe vous voir${p.adresse ? ` au ${p.adresse}` : ''}. Si ce n'est pas la bonne adresse, dites-le-nous.`,
  telephone: `${qui.prenom} vous appelle au ${telLisible(p.telephone)}.`,
  visio: 'Nous vous envoyons le lien de la visio avant le rendez-vous.',
}[p.rdv_mode] || null);

async function peutEcrire(p, s) {
  if (!smtpConfigured()) return "la boîte d'envoi n'est pas réglée";
  if (s.dryRun) return 'mode test activé';
  if (!s.sender.nom) return 'ton nom manque dans Réglages';
  if (!p.email || p.bounce || !emailPropre(p.email)) return "pas d'adresse e-mail";
  if (await db.isOpposed(p.email)) return "adresse dans la liste d'opposition";
  if ((await domaineRecoitMails(domaineEmail(p.email))) === false) return "l'adresse ne reçoit pas d'e-mails";
  return null;
}

async function ecrire(p, s, { sujet, paragraphes, agenda }) {
  const r = await sendEmail({
    to: p.email, subject: sujet, text: [salutation(p), ...paragraphes, `À bientôt,\n${signature(s.sender)}`].filter(Boolean).join('\n\n'),
    senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), boite: boiteDe(p), inReplyTo: p.message_id || null, interne: true, agenda,
  });
  await db.countSend('email').catch(() => {});
  // Sa réponse (« je ne peux plus jeudi ») doit être lue, même s'il n'a jamais reçu d'e-mail de prospection.
  await db.updateProspect(p.id, (cur) => ({ ecrit_le: new Date().toISOString(), boite: cur.boite || r.boite, message_ids: [...(cur.message_ids || []), r.messageId].filter(Boolean).slice(-30) }));
  return r;
}

export async function confirmer(p, { now = new Date() } = {}) {
  const s = await db.settings();
  const non = await peutEcrire(p, s);
  if (non) { await db.updateProspect(p.id, { rdv_confirmer: false }, `Confirmation du RDV non envoyée : ${non}`); return false; }
  const qui = await interlocuteur(s);
  const quand = `${jourFr(p.rdv_le)} à ${heureFr(p.rdv_le)}`;
  const uid = `${crypto.createHash('sha256').update(`rdv:${p.id}`).digest('hex').slice(0, 24)}@skautomation.fr`;
  // Marqué avant l'envoi : une fonction coupée juste après ne l'enverra pas deux fois.
  await db.updateProspect(p.id, { rdv_confirmer: false, rdv_confirme: { le: p.rdv_le, date: now.toISOString() } });
  try {
    await ecrire(p, s, {
      sujet: `Notre rendez-vous du ${jourFr(p.rdv_le)}`,
      paragraphes: [
        `Merci pour votre temps au téléphone. Je vous confirme notre rendez-vous : ${quand}.`, ou(p, qui),
        "Pour que ce moment vous soit utile, vous pouvez réfléchir à ceci : comment vos clients vous trouvent aujourd'hui, et ce qui vous prend le plus de temps chaque semaine. Rien d'autre à préparer.",
        `Un empêchement ? Répondez à cet e-mail ou appelez ${qui.prenom} au ${telLisible(qui.telephone)}, on trouvera un autre moment.`,
      ],
      agenda: fichierAgenda({ uid, debut: p.rdv_le, titre: `Rendez-vous ${s.sender.societe}`, description: `Avec ${qui.prenom}, ${telLisible(qui.telephone)}`, lieu: p.rdv_mode === 'sur_place' ? p.adresse : p.rdv_mode === 'telephone' ? 'Par téléphone' : '', email: s.sender.email || process.env.SK_FROM_EMAIL || process.env.FROM_EMAIL || 'contact@skautomation.fr', nom: s.sender.societe, maintenant: now }),
    });
  } catch (err) {
    await db.updateProspect(p.id, { rdv_confirme: null }, `Confirmation du RDV impossible : ${err.message}`);
    throw err;
  }
  await db.updateProspect(p.id, {}, `Confirmation du RDV envoyée à ${p.email}`);
  await db.activity('standardiste', `RDV confirmé par écrit à ${p.nom} 📅`);
  return true;
}

// Dernier jour ouvré avant le rendez-vous (le vendredi pour un lundi).
export function jourDuRappel(rdv) {
  const { ymd } = localParts(new Date(rdv));
  const d = new Date(`${ymd}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1); while (!jourOuvre(d.toISOString().slice(0, 10)));
  return d.toISOString().slice(0, 10);
}

async function rappeler(p, { now }) {
  const s = await db.settings();
  await db.updateProspect(p.id, { rdv_rappele: p.rdv_le });
  if (await peutEcrire(p, s)) return false;
  const qui = await interlocuteur(s);
  const demain = localParts(new Date(now.getTime() + 86400_000)).ymd === localParts(new Date(p.rdv_le)).ymd;
  await ecrire(p, s, {
    sujet: `${demain ? 'Demain' : jourFr(p.rdv_le).replace(/^./, (x) => x.toUpperCase())}, ${heureFr(p.rdv_le)} : notre rendez-vous`,
    paragraphes: [`Un petit mot pour vous rappeler notre rendez-vous : ${demain ? 'demain, ' : ''}${jourFr(p.rdv_le)} à ${heureFr(p.rdv_le)}.`, ou(p, qui), `Si vous avez un empêchement, ${qui.prenom} est au ${telLisible(qui.telephone)}.`],
  });
  await db.updateProspect(p.id, {}, 'Rappel du RDV envoyé');
  await db.activity('standardiste', `Rappel de RDV envoyé à ${p.nom}`);
  return true;
}

// Passe toutes les cinq minutes (tâche planifiée) : confirmations en attente, puis rappels de la veille.
export async function suivreRdv({ now = new Date() } = {}) {
  const local = localParts(now);
  const faits = { confirmes: 0, rappeles: 0 };
  for (const l of await db.listProspects({ statut: 'rdv', light: true, limit: 500 })) {
    if (!l.rdv_le || new Date(l.rdv_le) < now) continue;
    const age = l.rdv_note_le ? now - new Date(l.rdv_note_le) : Infinity;
    try {
      if (l.rdv_confirmer && age > 4 * MIN) {
        if ((await db.lock(`rdv:${l.id}`, 600)) && (await confirmer(await db.getProspect(l.id), { now }))) faits.confirmes++;
      } else if (!l.rdv_confirmer && l.rdv_rappele !== l.rdv_le && l.rdv_confirme?.le === l.rdv_le && local.ymd === jourDuRappel(l.rdv_le) && local.hour >= 10 && local.hour < 18
        && now - new Date(l.rdv_confirme.date) > 16 * 60 * MIN && (await db.lock(`rdv-rappel:${l.id}`, 600))) {
        if (await rappeler(await db.getProspect(l.id), { now })) faits.rappeles++;
      }
    } catch (err) { await db.log(`RDV avec ${l.nom} : ${err.message}`, 'error'); }
  }
  return faits;
}

// Rendez-vous passés dont personne n'a dit ce qu'ils avaient donné : rappelés dans la liste du matin.
export async function rdvSansSuite(now = new Date()) {
  return (await db.listProspects({ statut: 'rdv', light: true, limit: 500 })).filter((p) => p.rdv_le && new Date(p.rdv_le) < now - 3 * 60 * MIN);
}
