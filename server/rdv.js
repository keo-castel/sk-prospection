// Rendez-vous pris au téléphone : confirmation écrite avec l'événement d'agenda, rappel la veille, et compte rendu demandé
// une fois le rendez-vous passé. Un rendez-vous confirmé par écrit et rappelé la veille est bien moins souvent oublié.
// La confirmation part quelques minutes après l'appel : le temps d'annuler une erreur de bouton.
import crypto from 'node:crypto';
import * as db from './db.js';
import { sendEmail, smtpConfigured, boiteDe, fromAddress } from './mailer.js';
import { signature, salutation, telLisible, adresseValide, adresseSure } from './rules.js';
import { panne } from './prevenir.js';
import { insister } from './envoi.js';
import { interlocuteur } from './apercu.js';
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

const numero = (p) => p.telephone || (p.phones || []).find((t) => !(p.phones_ko || []).includes(t)) || '';
const ou = (p, qui) => ({
  sur_place: `${qui.prenom} passe vous voir${p.adresse ? ` au ${p.adresse}` : ''}. Si ce n'est pas la bonne adresse, dites-le-nous.`,
  telephone: numero(p) ? `${qui.prenom} vous appelle au ${telLisible(numero(p))}.` : `${qui.prenom} vous appelle à cette heure-là.`,
  visio: 'Nous vous envoyons le lien de la visio avant le rendez-vous.',
}[p.rdv_mode] || null);

async function peutEcrire(p, s) {
  if (!smtpConfigured()) return "la boîte d'envoi n'est pas réglée";
  if (s.dryRun) return 'mode test activé';
  if (!s.sender.nom) return 'ton nom manque dans Réglages';
  if (!adresseSure({ ...p, adresse_hors: null }) || !adresseValide(p.email)) return p.email ? "son adresse est revenue en erreur" : "pas d'adresse e-mail";
  if (await db.isOpposed(p.email)) return "adresse dans la liste d'opposition";
  if ((await domaineRecoitMails(domaineEmail(p.email))) === false) return "l'adresse ne reçoit pas d'e-mails";
  return null;
}

async function ecrire(p, s, { sujet, paragraphes, agenda, messageId = null }) {
  const r = await sendEmail({
    to: p.email, subject: sujet, text: [salutation(p), ...paragraphes, `À bientôt,\n${signature(s.sender)}`].filter(Boolean).join('\n\n'),
    senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), boite: boiteDe(p), inReplyTo: p.message_id || null, interne: true, agenda, messageId,
  });
  // À partir d'ici, l'e-mail est parti : une base qui ne répond pas ne doit pas faire croire le contraire (il repartirait).
  await db.countSend('email').catch(() => {});
  // Sa réponse (« je ne peux plus jeudi ») doit être lue, même s'il n'a jamais reçu d'e-mail de prospection.
  await insister(() => db.updateProspect(p.id, (cur) => ({ ecrit_le: new Date().toISOString(), boite: cur.boite || r.boite, message_ids: [...(cur.message_ids || []), r.messageId].filter(Boolean).slice(-30) })))
    .catch((err) => db.log(`E-mail envoyé à ${p.nom}, mais pas noté sur la fiche : ${err.message}`, 'error').catch(() => {}));
  return r;
}

// Un client peut aussi prendre rendez-vous : il garde son étape (devis, signé).
const AVEC_RDV = ['rdv', 'devis', 'signe'];
// Boîte en panne : on réessaie toutes les dix minutes, pendant deux heures au plus.
const ESSAIS = 12;
const uidRdv = (p) => `${crypto.createHash('sha256').update(`rdv:${p.id}`).digest('hex').slice(0, 24)}@skautomation.fr`;

export async function confirmer(p, { now = new Date() } = {}) {
  const s = await db.settings();
  const non = await peutEcrire(p, s);
  if (non) {
    await db.updateProspect(p.id, { rdv_confirmer: false }, `Confirmation du RDV non envoyée : ${non}`);
    await db.activity('standardiste', `Le RDV avec ${p.nom} n'est pas confirmé par écrit (${non}) : préviens la personne toi-même`, 'error').catch(() => {});
    return false;
  }
  const qui = await interlocuteur(s);
  // Marqué avant l'envoi, sur la fiche telle qu'elle est à cet instant : un RDV annulé ou déplacé il y a une seconde n'est
  // pas confirmé, et une fonction coupée juste après ne l'enverra pas deux fois.
  // rdv_ecrit : ce qu'elle a par écrit, gardé même si le RDV change ensuite (rdv_confirme, lui, ne vaut que pour l'actuel).
  let bon = false; let precedent = null;
  const f = await db.updateProspect(p.id, (cur) => {
    precedent = cur.rdv_ecrit || null;
    bon = AVEC_RDV.includes(cur.statut) && cur.rdv_confirmer && !!cur.rdv_le && new Date(cur.rdv_le) > now && cur.email === p.email;
    // id : pour reconnaître cet e-mail-là s'il revient. avant : ce qu'elle avait déjà par écrit, qui redeviendrait vrai.
    const { avant: _, ...deja } = precedent || {};
    const ecrit = { le: cur.rdv_le, mode: cur.rdv_mode || null, date: now.toISOString(), email: cur.email, id: `<${crypto.randomUUID()}@${domaineEmail(fromAddress(boiteDe(cur))) || 'skautomation.fr'}>`, avant: precedent && deja };
    return bon ? { rdv_confirmer: false, rdv_confirme: ecrit, rdv_ecrit: ecrit } : null;
  });
  if (!bon) return false;
  const quand = `${jourFr(f.rdv_le)} à ${heureFr(f.rdv_le)}`;
  const merci = { visite: 'Merci pour votre accueil. Je', appel: 'Merci pour votre temps au téléphone. Je' }[f.rdv_origine || 'appel'] || 'Comme convenu, je';
  try {
    await ecrire(f, s, {
      messageId: f.rdv_ecrit.id,
      sujet: f.rdv_remplace ? `Nouvel horaire : notre rendez-vous du ${jourFr(f.rdv_le)}` : `Notre rendez-vous du ${jourFr(f.rdv_le)}`,
      paragraphes: [
        f.rdv_remplace ? `Je vous confirme le nouvel horaire de notre rendez-vous : ${quand}. Il remplace celui du ${jourFr(f.rdv_remplace)} à ${heureFr(f.rdv_remplace)}.` : `${merci} vous confirme notre rendez-vous : ${quand}.`, ou(f, qui),
        "Pour que ce moment vous soit utile, vous pouvez réfléchir à ceci : comment vos clients vous trouvent aujourd'hui, et ce qui vous prend le plus de temps chaque semaine. Rien d'autre à préparer.",
        `Un empêchement ? Répondez à cet e-mail ou appelez ${qui.prenom} au ${telLisible(qui.telephone)}, on trouvera un autre moment.`,
      ],
      agenda: fichierAgenda({ uid: uidRdv(f), debut: f.rdv_le, titre: `Rendez-vous ${s.sender.societe}`, description: `Avec ${qui.prenom}, ${telLisible(qui.telephone)}`, lieu: f.rdv_mode === 'sur_place' ? f.adresse : f.rdv_mode === 'telephone' ? 'Par téléphone' : '', email: s.sender.email || process.env.SK_FROM_EMAIL || process.env.FROM_EMAIL || 'contact@skautomation.fr', nom: s.sender.societe, maintenant: now }),
    });
  } catch (err) {
    const essais = (f.rdv_essais || 0) + 1;
    const encore = panne(err) && essais < ESSAIS;
    // Coupure au mauvais moment (parti ou pas ?) : on ne le renvoie pas. Sinon on remet en attente, si le RDV tient toujours.
    // Déplacé entre-temps : seul ce qu'elle a par écrit est corrigé, puisque ce message-ci n'est pas parti.
    const rien = (cur) => (cur.rdv_ecrit?.date === now.toISOString() ? { rdv_ecrit: precedent, ...(cur.rdv_remplace === f.rdv_le ? { rdv_remplace: precedent && precedent.le !== cur.rdv_le ? precedent.le : null } : {}) } : null);
    await insister(() => db.updateProspect(f.id, (cur) => (err.incertain ? null : cur.rdv_le !== f.rdv_le ? rien(cur) : { rdv_confirme: null, rdv_ecrit: precedent, rdv_confirmer: encore, rdv_essais: essais }), encore ? null : `Confirmation du RDV ${err.incertain ? 'peut-être partie' : 'impossible'} : ${err.message}`));
    if (!encore) await db.activity('standardiste', `Le RDV avec ${f.nom} n'a pas pu être confirmé par écrit : préviens la personne toi-même`, 'error').catch(() => {});
    throw err;
  }
  await db.updateProspect(f.id, {}, `Confirmation du RDV envoyée à ${f.email}`).catch(() => {});
  await db.activity('standardiste', `RDV confirmé par écrit à ${f.nom} 📅`).catch(() => {});
  return true;
}

// Le RDV a été annulé (mauvais bouton) alors que sa confirmation était déjà partie : un mot pour que personne n'attende.
export async function decommander(id) {
  const p = await db.getProspect(id);
  const d = p?.rdv_a_decommander;
  if (!d) throw Object.assign(new Error("Il n'y a pas de confirmation à annuler"), { status: 409 });
  const s = await db.settings();
  const vers = { ...p, email: d.email || p.email };
  const non = await peutEcrire(vers, s);
  if (non) throw Object.assign(new Error(`Message non envoyé : ${non}`), { status: 409 });
  // Un verrou par confirmation envoyée, gardé longtemps : même si la fiche n'a pas pu être mise à jour, un second clic n'écrit pas deux fois.
  const verrou = `decommander:${p.id}:${d.le}:${d.date || ''}`;
  if (!(await db.lock(verrou, 7 * 86400))) throw Object.assign(new Error('Ce message vient déjà de partir'), { status: 409 });
  const qui = await interlocuteur(s);
  try {
    await ecrire(vers, s, {
      sujet: `Rendez-vous du ${jourFr(d.le)} annulé`,
      paragraphes: [`Je vous ai confirmé par erreur un rendez-vous le ${jourFr(d.le)} à ${heureFr(d.le)}. Il n'aura pas lieu : vous pouvez l'enlever de votre agenda. Toutes mes excuses pour ce message de trop.`, `Si vous souhaitez en parler quand même, ${qui.prenom} est au ${telLisible(qui.telephone)}.`],
    });
  } catch (err) { if (!err.incertain) await db.unlock(verrou).catch(() => {}); throw Object.assign(err, { status: 502 }); }
  return insister(() => db.updateProspect(p.id, { rdv_a_decommander: null, rdv_ecrit: null }, 'Message envoyé : le RDV confirmé par erreur est annulé'));
}

export async function oublierDecommande(id) {
  const p = await db.getProspect(id);
  if (!p?.rdv_a_decommander) throw Object.assign(new Error("Il n'y a pas de confirmation à annuler"), { status: 409 });
  return db.updateProspect(id, { rdv_a_decommander: null, rdv_ecrit: null }, 'RDV annulé : personne prévenue autrement, ou pas nécessaire');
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
  if (await peutEcrire(p, s)) { await db.updateProspect(p.id, { rdv_rappele: p.rdv_le }); return false; }
  // Même précaution que pour la confirmation : décidé sur la fiche telle qu'elle est maintenant.
  let bon = false;
  p = await db.updateProspect(p.id, (cur) => {
    bon = AVEC_RDV.includes(cur.statut) && cur.rdv_le === p.rdv_le && cur.rdv_rappele !== cur.rdv_le;
    return bon ? { rdv_rappele: cur.rdv_le } : null;
  });
  if (!bon) return false;
  const qui = await interlocuteur(s);
  const demain = localParts(new Date(now.getTime() + 86400_000)).ymd === localParts(new Date(p.rdv_le)).ymd;
  try {
    await ecrire(p, s, {
      sujet: `${demain ? 'Demain' : jourFr(p.rdv_le).replace(/^./, (x) => x.toUpperCase())}, ${heureFr(p.rdv_le)} : notre rendez-vous`,
      paragraphes: [`Un petit mot pour vous rappeler notre rendez-vous : ${demain ? 'demain, ' : ''}${jourFr(p.rdv_le)} à ${heureFr(p.rdv_le)}.`, ou(p, qui), `Si vous avez un empêchement, ${qui.prenom} est au ${telLisible(qui.telephone)}.`],
    });
  } catch (err) {
    // Pas parti : retenté au prochain passage, tant qu'on est encore la veille.
    if (panne(err)) await db.updateProspect(p.id, { rdv_rappele: null });
    throw err;
  }
  await db.updateProspect(p.id, {}, 'Rappel du RDV envoyé').catch(() => {});
  await db.activity('standardiste', `Rappel de RDV envoyé à ${p.nom}`).catch(() => {});
  return true;
}

// Passe toutes les cinq minutes (tâche planifiée) : confirmations en attente, puis rappels de la veille.
export async function suivreRdv({ now = new Date() } = {}) {
  const local = localParts(now);
  const faits = { confirmes: 0, rappeles: 0 };
  for (const l of await db.listProspects({ statut: AVEC_RDV, light: true, limit: 2000 })) {
    if (!l.rdv_le) continue;
    if (new Date(l.rdv_le) < now) {
      // Noté sans réseau et reçu trop tard, ou boîte restée en panne : l'heure est passée, plus rien à confirmer.
      if (l.rdv_confirmer) {
        await db.updateProspect(l.id, (cur) => (cur.rdv_confirmer && new Date(cur.rdv_le) < now ? { rdv_confirmer: false } : null), "Confirmation du RDV non envoyée : l'heure était déjà passée").catch(() => {});
        await db.activity('standardiste', `Le RDV avec ${l.nom} n'a pas pu être confirmé par écrit avant l'heure`, 'error').catch(() => {});
      }
      continue;
    }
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
