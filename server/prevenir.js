// Prévenir l'équipe par e-mail quand un prospect bouge (il ouvre son aperçu, demande un rappel, écrit depuis le site) :
// ce sont les minutes qui comptent. Une seule adresse par défaut (celle des alertes), plus celle de la personne qui
// appelle si elle est renseignée dans Réglages.
import crypto from 'node:crypto';
import * as db from './db.js';
import { sendEmail, smtpConfigured, fromAddress } from './mailer.js';
import { genreErreurEnvoi } from './envoi.js';

const adresses = (t) => String(t || '').split(/[\s,;]+/).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));

export async function destinataires({ equipe = false } = {}) {
  const s = await db.settings();
  const a = adresses(s.alertes?.email);
  return [...new Set([...(a.length ? a : adresses(fromAddress())), ...(equipe ? adresses(s.alertes?.appelant) : [])].map((e) => e.toLowerCase()))];
}

async function envoyer({ sujet, texte, page, equipe }) {
  const s = await db.settings();
  if (!s.alertes?.parEmail || !smtpConfigured()) return false;
  const a = await destinataires({ equipe });
  if (!a.length) return false;
  const lien = process.env.URL ? `\n\nOuvrir le QG : ${process.env.URL}/#${page}` : '';
  await sendEmail({ to: a.join(', '), subject: sujet, text: `${texte}${lien}\n\n(Message automatique du QG. Réglages › Alertes pour ne plus le recevoir.)`, senderName: 'Le QG', interne: true });
  return true;
}

export async function prevenir(sujet, texte, { page = 'home', equipe = false } = {}) {
  try {
    return await envoyer({ sujet, texte, page, equipe });
  } catch (err) {
    await db.log(`Alerte par e-mail impossible : ${err.message}`, 'error');
    if (panne(err)) await reessayer({ sujet, texte, page, equipe });
    return false;
  }
}

// ---------- Ce qui n'a pas pu partir ----------
// Boîte en panne quelques minutes : l'alerte (ou l'accusé de réception d'une demande) est gardée et retentée à chaque
// passage de la tâche planifiée, pendant deux heures d'ouverture. Rien si l'on ne sait pas si l'e-mail est parti.
const ESSAIS = 24;
export const panne = (err) => ['boite', 'passagere', 'panne', 'connexion'].includes(genreErreurEnvoi(err));
export const reessayer = (item) => db.setState('alertes', (st) => ({ attente: [...(st.attente || []), { id: crypto.randomUUID(), le: new Date().toISOString(), essais: 1, ...item }].slice(-30) })).catch(() => {});

export async function reprendreAlertes() {
  const { attente = [] } = await db.getState('alertes');
  if (!attente.length || !(await db.lock('alertes', 240))) return 0;
  let partis = 0;
  for (const a of attente) {
    let garder = false;
    try {
      if (a.accuse) await (await import('./demandes.js')).refaireAccuse(a.accuse);
      else await envoyer(a);
      partis++;
    } catch (err) {
      garder = panne(err) && a.essais < ESSAIS;
      if (!garder) await db.log(`Abandonné après ${a.essais} essai${a.essais > 1 ? 's' : ''} : « ${a.sujet || 'accusé de réception'} » (${err.message})`, 'error');
    }
    await db.setState('alertes', (st) => ({ attente: (st.attente || []).flatMap((x) => (x.id !== a.id ? [x] : garder ? [{ ...x, essais: x.essais + 1 }] : [])) }));
    // La boîte ne répond toujours pas : inutile d'insister sur les suivantes maintenant.
    if (garder) break;
  }
  await db.unlock('alertes').catch(() => {});
  return partis;
}
