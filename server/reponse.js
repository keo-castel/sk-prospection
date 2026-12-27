// Répondre à un prospect depuis sa fiche (Suivi). Si Inès a déjà posé la question, c'est à elle qu'on répond : sa
// question se referme et sa réponse automatique ne part pas en double. Sinon le message part de la même façon, dans le
// même fil et depuis la boîte de la conversation.
import * as db from './db.js';
import * as ines from './ines.js';
import { smtpConfigured, sendEmail, boiteDe } from './mailer.js';
import { adresseValide } from './rules.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function questionDe(id) {
  const q = (await ines.questionsOuvertes()).find((x) => x.type === 'reponse' && x.ref === id);
  return q ? { id: q.id, texte: q.texte || '', objet: q.objet || '', auto_at: q.auto_at || null } : null;
}

export async function envoyerReponse(id, { texte = '', objet = '' } = {}) {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const corps = String(texte).trim();
  if (corps.length < 10) throw fail(400, 'La réponse est vide');
  if (/\[[^\]\n]{2,40}\]/.test(corps)) throw fail(400, 'Il reste un champ à compléter dans la réponse');
  if (!adresseValide(p.email)) throw fail(400, "Il faut une adresse e-mail complète sur la fiche");
  if (['stop', 'refuse', 'ecarte'].includes(p.statut) || await db.isOpposed(p.email)) throw fail(409, 'Cette entreprise ne veut plus être contactée');
  if (!smtpConfigured()) throw fail(409, "La boîte d'envoi n'est pas réglée");
  const s = await db.settings();
  if (s.dryRun) throw fail(409, 'Mode test activé (Réglages) : aucun e-mail ne part');
  if (!(await db.lock(`reponse:${p.id}`, 30))) throw fail(409, 'Cette réponse vient déjà de partir');
  try {
    const sujet = String(objet).trim().slice(0, 200) || `Re: ${p.objet || ''}`.trim();
    const q = await questionDe(p.id);
    if (q) await ines.repondre(q.id, { choix: 'envoyer', texte: corps, objet: sujet });
    else {
      await sendEmail({ to: p.email, subject: sujet, text: corps, inReplyTo: p.message_id || null, senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), boite: boiteDe(p) });
      const le = new Date().toISOString();
      await db.updateProspect(p.id, { derniere_reponse: { date: le, texte: corps }, suite_le: le, ...(p.statut === 'a_appeler' ? {} : { a_repondu: true }) }, 'Réponse envoyée depuis Suivi');
      await db.activity('facteur', `Réponse envoyée à ${p.nom} ✉️`);
    }
  } catch (err) {
    // Rien n'est parti : on peut réessayer tout de suite.
    await db.unlock(`reponse:${p.id}`);
    throw err;
  }
  return db.getProspect(p.id);
}
