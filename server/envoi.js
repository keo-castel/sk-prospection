// Un e-mail à un prospect, du début à la fin (premier message, relance, réponse d'Inès) :
//  1. la fiche porte une trace « envoi en cours » avant que quoi que ce soit parte ; tant qu'elle y est, rien d'autre
//     ne part pour cette fiche, même si le programme s'arrête au milieu ;
//  2. la fiche est relue à cet instant : une réponse, un « stop » ou une modification arrivés entre-temps annulent l'envoi ;
//  3. l'e-mail part ; le statut est écrit d'abord, les compteurs ensuite ;
//  4. si l'on ne sait pas s'il est parti (coupure), on ne le renvoie jamais tout seul : on le cherche dans « Envoyés »,
//     sinon Inès te demande.
import * as db from './db.js';
import { sendEmail, nouvelId, retrouverEnvoi, boiteParDefaut, boitesEnvoi } from './mailer.js';

// Une trace plus vieille que ça : l'envoi s'est arrêté au milieu (le worker vit 15 minutes, un envoi 2 au plus).
export const TRACE_MS = 10 * 60_000;
const now = () => new Date().toISOString();
const attendre = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Écriture en base juste après un envoi : la perdre ferait croire que rien n'est parti. On insiste quelques secondes.
export const ATTENTES = { ms: [500, 2000, 5000] };
export async function insister(fn) {
  for (const ms of [...ATTENTES.ms, null]) {
    try { return await fn(); } catch (err) {
      if (err.status === 404 || ms === null) throw err;
      await attendre(ms);
    }
  }
}

// Ce que l'envoi change sur la fiche. cur : la fiche fraîche ; t : la trace ; un statut que tu as posé entre-temps
// (stop, RDV…) reste tel quel.
const PARTI = {
  premier: (cur, t) => ({ ...(['approuve', 'a_valider'].includes(cur.statut) ? { statut: 'envoye' } : {}), date_envoi: t.date, message_id: t.message_id, boite: t.boite, essais_envoi: 0 }),
  relance: (cur, t) => ({ ...(['envoye', 'relance'].includes(cur.statut) ? { statut: 'relance' } : {}), relances: [...(cur.relances || []), { date: t.date, message_id: t.message_id, texte: t.texte, ...(t.incertain ? { incertaine: true } : {}) }], essais_envoi: 0 }),
  reponse: (cur, t) => ({ derniere_reponse: { date: t.date, texte: t.texte, message_id: t.message_id, ...(t.incertain ? { incertaine: true } : {}) }, suite_le: now(), message_ids: [...(cur.message_ids || []), t.message_id].slice(-30) }),
};
const ACTIONS = { premier: (t) => `E-mail envoyé à ${t.to}`, relance: (t) => `Relance ${t.n} envoyée`, reponse: (t) => t.action || 'Réponse envoyée' };

const noterTrace = (id, date) => db.setState('autopilot', (st) => {
  const envois = { ...st.envois };
  if (date) envois[id] = date; else delete envois[id];
  return { envois };
});
async function compter(t) {
  // Une réponse à un prospect n'entame pas la place des relances du jour ; elle compte pour la boîte neuve.
  await db.countSend(t.type === 'reponse' ? 'reponse' : 'email');
  if (t.type === 'premier') await db.countSend('premier');
  if (t.boite === 'sk') await db.countSend('boite_sk');
}

// p : la fiche ; type : premier, relance ou reponse ; encore(cur) : faut-il toujours l'envoyer, vu la fiche fraîche ?
// Renvoie { messageId, boite }, null si la fiche a bougé entre-temps, { oppose: true } si l'adresse est en opposition,
// ou { incertain: true } si l'on ne sait pas s'il est parti (la fiche garde sa trace : voir reprendreEnvois).
export async function expedier(p, type, { to, subject, text, boite = boiteParDefaut(), inReplyTo = null, senderName = '', encore = () => true, n = null, action = null }) {
  const t = { type, date: now(), message_id: nouvelId(boite), boite, to, ...(type === 'premier' ? {} : { texte: text, objet: subject }), ...(n ? { n } : {}), ...(action ? { action } : {}) };
  // Le registre des envois d'abord : il permet de retrouver la fiche si tout s'arrête juste après.
  if (!(await db.getProspect(p.id))) return null;
  await noterTrace(p.id, t.date);
  let pris = false;
  const frais = await db.updateProspect(p.id, (cur) => {
    pris = !cur.envoi_en_cours && !!encore(cur);
    return pris ? { envoi_en_cours: t } : null;
  });
  if (!pris) { if (!frais.envoi_en_cours) await noterTrace(p.id, null); return null; }
  const effacer = () => insister(async () => { await db.updateProspect(p.id, { envoi_en_cours: null }); await noterTrace(p.id, null); });
  try {
    if (await db.isOpposed(to)) { await effacer(); return { oppose: true }; }
    await sendEmail({ to, subject, text, inReplyTo, senderName, boite, ref: p.id, messageId: t.message_id });
  } catch (err) {
    if (err.incertain) {
      await db.log(`${p.nom} : la connexion a coupé pendant l'envoi, je ne sais pas si l'e-mail est parti. Je vérifie dans « Envoyés » dans quelques minutes (rien ne repart en attendant)`, 'warn').catch(() => {});
      return { incertain: true };
    }
    await effacer();
    throw err;
  }
  // Base injoignable à ce moment-là : la trace reste, la fiche ne repart pas, et reprendreEnvois la remet d'aplomb.
  await noterParti(p.id, t).catch((err) => console.error(`${p.nom} : e-mail parti, mais pas encore noté (${err.message})`));
  // La boîte marche : une pause passée (quota, refus) ne compte plus.
  await db.setState('autopilot', (st) => (st.boitesPause?.[boite] ? { boitesPause: { ...st.boitesPause, [boite]: undefined } } : null)).catch(() => {});
  return { messageId: t.message_id, boite };
}

async function noterParti(id, t, extra = {}) {
  await insister(() => db.updateProspect(id, (cur) => ({ envoi_en_cours: null, ...PARTI[t.type](cur, t), ...extra }), ACTIONS[t.type](t)));
  await noterTrace(id, null).catch(() => {});
  // Un compteur en panne ne remet pas l'envoi en cause.
  await compter(t).catch((err) => console.error('compteurs :', err.message));
}

// Envois restés au milieu (coupure de la connexion, arrêt du programme) : retrouvés dans « Envoyés », ils sont notés
// comme partis ; sinon la fiche est traitée comme si le message était parti (rien ne repart seul, une réponse sera lue)
// et Inès te demande. Une relance incertaine compte comme faite : inutile de te déranger pour elle.
export async function reprendreEnvois({ client = null } = {}) {
  const { envois = {} } = await db.getState('autopilot');
  let n = 0;
  for (const [id, date] of Object.entries(envois)) {
    if (Date.now() - new Date(date) < TRACE_MS) continue;
    const p = await db.getProspect(id);
    const t = p?.envoi_en_cours;
    if (!t) { await noterTrace(id, null); continue; }
    n += 1;
    const present = await retrouverEnvoi(t, { client }).catch(() => null);
    if (present) {
      await noterParti(id, t, { envoi_incertain: null });
      await db.log(`${p.nom} : l'e-mail interrompu est bien parti (retrouvé dans « Envoyés »)`);
      continue;
    }
    const suspendre = t.type === 'premier' ? { relance_suspendue: 'envoi' } : {};
    await noterParti(id, { ...t, incertain: true, action: `${ACTIONS[t.type](t)} (sans certitude : coupure pendant l'envoi)` }, { ...suspendre, envoi_incertain: { type: t.type, date: t.date, message_id: t.message_id, to: t.to, absent: present === false } });
    await db.log(`${p.nom} : envoi interrompu à ${t.to}, impossible de savoir s'il est parti. Rien n'est renvoyé tout seul`, 'warn');
    if (t.type !== 'relance') await (await import('./ines.js')).demanderEnvoi(p, t, present === false);
  }
  return n;
}

// Réponse de Kéo (question d'Inès) : le message est bien parti, ou il faut le renvoyer.
export async function envoiConfirme(id) {
  return db.updateProspect(id, (cur) => ({ envoi_incertain: null, ...(cur.relance_suspendue === 'envoi' ? { relance_suspendue: null } : {}) }), "L'e-mail est bien parti (vérifié par toi)");
}
export async function premierARefaire(id) {
  return db.updateProspect(id, (cur) => (!cur.envoi_incertain || cur.a_repondu || cur.statut !== 'envoye' ? null
    : { envoi_incertain: null, relance_suspendue: null, statut: 'approuve', date_envoi: null, message_ids: [...(cur.message_ids || []), cur.message_id].filter(Boolean).slice(-30), message_id: null }), "L'e-mail n'était pas parti : remis en file");
}

// ---------- Erreurs d'envoi ----------
// Limite ou refus qui vient de NOTRE boîte (quota du jour, trop de messages, expéditeur refusé) : aucun destinataire
// n'y est pour rien. « Boîte pleine » (5.2.2) parle au contraire de celle du destinataire.
const LIMITE_BOITE = /5\.4\.5|4\.4\.5|(?:sending|daily|hourly|outgoing|message)[^.]{0,30}(?:limit|quota|rate)|(?:limit|quota|rate)[^.]{0,30}(?:sending|daily|hourly|outgoing|exceeded for sender)|too many (?:messages|e?mails|recipients|login)|rate limit|sender (?:address )?(?:rejected|denied|blocked)|not (?:allowed|permitted|authorized) to (?:send|relay)|relay(?:ing)? (?:access )?denied|account.{0,30}(?:suspend|disabled|blocked|locked)|authentication required/i;
const BOITE_DESTINATAIRE = /[45]\.2\.[12]|mailbox (?:is )?(?:full|over)|recipient.{0,40}(?:quota|full|storage)|over ?quota/i;

// 'regle' (déjà traitée par sendFirst, ou base injoignable un instant : rien à changer sur la fiche), 'incertain' (peut-être parti), 'connexion' (identifiants refusés), 'boite' (notre
// boîte refuse d'envoyer : quota, expéditeur), 'panne' (elle ne répond pas), 'passagere' (refus temporaire pour ce
// destinataire : on réessaiera cette fiche), 'refus' (ce destinataire ou ce message est refusé : la fiche passe en erreur).
// On se fie aux codes de la bibliothèque d'envoi d'abord (une adresse contenant « auth » ne met plus en pause).
export function genreErreurEnvoi(err) {
  if (err.incertain) return 'incertain';
  if (/non conforme|opposition|déjà été contactée|Adresse invalide|Déjà envoyé|vient de changer|^Base de données/.test(err.message || '')) return 'regle';
  const rc = +err.responseCode || 0;
  if (err.code === 'EAUTH' && rc >= 400 && rc < 500) return 'boite';
  if (err.code === 'EAUTH' || rc === 534 || rc === 535) return 'connexion';
  const texte = String(err.response || err.message || '');
  if (rc && (/^MAIL FROM/i.test(err.command || '') || (LIMITE_BOITE.test(texte) && !BOITE_DESTINATAIRE.test(texte)))) return 'boite';
  if (rc >= 400 && rc < 500) return 'passagere';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS', 'ECONNRESET', 'ECONNREFUSED', 'ETLS'].includes(err.code)) return 'panne';
  return 'refus';
}
// Le serveur refuse l'adresse du destinataire (et pas la nôtre, ni le contenu) : comme un e-mail revenu.
export const adresseRefusee = (err) => /^RCPT/i.test(err.command || '') || (err.code === 'EENVELOPE' && !err.command);

// ---------- Boîte en pause ----------
// Notre boîte refuse d'envoyer : on attend 1 h, puis 3, 12 et 24 h si ça continue. Les fiches ne bougent pas, l'autre
// boîte continue. Une seule alerte par pause (la première).
export const PAUSES_H = [1, 3, 12, 24];
export const enPauseBoite = (st, boite) => new Date(st.boitesPause?.[boite]?.jusqua || 0) > Date.now();
export async function pauserBoite(boite, motif) {
  let pause;
  await db.setState('autopilot', (st) => {
    const n = (st.boitesPause?.[boite]?.n || 0) + 1;
    pause = { n, motif: String(motif).slice(0, 200), depuis: st.boitesPause?.[boite]?.depuis || now(), jusqua: new Date(Date.now() + PAUSES_H[Math.min(n, PAUSES_H.length) - 1] * 3600_000).toISOString() };
    return { boitesPause: { ...st.boitesPause, [boite]: pause } };
  });
  const nom = boite === 'sk' ? 'de SK' : "d'origine";
  const heure = new Date(pause.jusqua).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  await db.log(`Boîte ${nom} : envoi refusé (${pause.motif}). En pause jusqu'à ${heure}, les messages attendent`, 'error');
  if (pause.n === 1) {
    const { prevenir } = await import('./prevenir.js');
    await prevenir(`La boîte ${nom} refuse d'envoyer`, `Elle a répondu : « ${pause.motif} ».\n\nC'est souvent une limite d'envois du jour. Je la laisse reposer et je réessaie ${heure}. Les messages en attente gardent leur place, aucune fiche n'est touchée${boitesEnvoi().length > 1 ? ', et l\'autre boîte continue' : ''}.\n\nSi ça dure plus d'un jour, connecte-toi à cette boîte pour voir si ton hébergeur demande quelque chose.`, { page: 'autopilot' });
  }
  return pause;
}
