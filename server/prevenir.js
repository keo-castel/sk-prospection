// Prévenir l'équipe par e-mail quand un prospect bouge (il ouvre son aperçu, demande un rappel, écrit depuis le site) :
// ce sont les minutes qui comptent. Une seule adresse par défaut (celle des alertes), plus celle de la personne qui
// appelle si elle est renseignée dans Réglages.
import * as db from './db.js';
import { sendEmail, smtpConfigured, fromAddress } from './mailer.js';

const adresses = (t) => String(t || '').split(/[\s,;]+/).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));

export async function destinataires({ equipe = false } = {}) {
  const s = await db.settings();
  const a = adresses(s.alertes?.email);
  return [...new Set([...(a.length ? a : adresses(fromAddress())), ...(equipe ? adresses(s.alertes?.appelant) : [])].map((e) => e.toLowerCase()))];
}

export async function prevenir(sujet, texte, { page = 'home', equipe = false } = {}) {
  try {
    const s = await db.settings();
    if (!s.alertes?.parEmail || !smtpConfigured()) return false;
    const a = await destinataires({ equipe });
    if (!a.length) return false;
    const lien = process.env.URL ? `\n\nOuvrir le QG : ${process.env.URL}/#${page}` : '';
    await sendEmail({ to: a.join(', '), subject: sujet, text: `${texte}${lien}\n\n(Message automatique du QG. Réglages › Alertes pour ne plus le recevoir.)`, senderName: 'Le QG', interne: true });
    return true;
  } catch (err) {
    await db.log(`Alerte par e-mail impossible : ${err.message}`, 'error');
    return false;
  }
}
