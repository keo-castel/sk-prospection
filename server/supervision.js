// Inès, la superviseure : fait le tour toutes les heures (heures de bureau) et ne parle que s'il y a
// quelque chose à signaler ; bilan de la journée à l'heure de fin. Rien n'est bloqué ici : elle alerte.
import * as db from './db.js';
import { resumeCouts } from './ai/couts.js';
import { smtpConfigured, sendEmail, fromAddress, imapConfigured, boitesLecture } from './mailer.js';
import { enPauseBoite } from './envoi.js';
import { workerMuet } from './autopilot.js';
import { jourFr, heureFr } from './calendrier.js';
import { searchQuota } from './websearch.js';
import * as gestion from './gestion.js';
import * as ines from './ines.js';
import { resteDuJour } from './linkedin.js';
import { demandeOuverte } from './rules.js';

const today = () => new Date().toISOString().slice(0, 10);
const plural = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

// Une réponse est « suivie » quand tu as donné suite après elle (réponse envoyée ou « je m'en occupe »).
const suivie = (p) => !!(p.suite_le && (!p.date_reponse || new Date(p.suite_le) >= new Date(p.date_reponse)));

export async function checks(now = new Date()) {
  const out = [];
  const [stats, ap, veille] = await Promise.all([db.stats(), db.getState('autopilot'), db.getState('veille')]);
  // Pannes qui arrêtent tout sans bruit : courrier illisible, travail de fond muet, fiches en erreur. Le message garde
  // la même heure d'une ronde à l'autre, pour ne pas être répété à chaque fois.
  const nomBoite = (b) => `${b === 'sk' ? 'de SK' : "d'origine"} (${fromAddress(b)})`;
  if (imapConfigured()) for (const b of boitesLecture()) {
    const depuis = ap.lectureKoDepuis?.[b];
    if (depuis && now - new Date(depuis) > 2 * 3600_000) out.push({ cle: `courrier-${b}`, level: 'error', msg: `Courrier illisible depuis ${Math.floor((now - new Date(depuis)) / 3600_000) >= 24 ? `${jourFr(depuis)}, ` : ''}${heureFr(depuis)} : je n'arrive plus à lire la boîte ${nomBoite(b)}. Ses relances sont arrêtées, et une réponse a pu arriver sans que je la voie : regarde dans cette boîte.` });
  }
  if (workerMuet(veille.reveil, now)) out.push({ cle: 'worker', level: 'error', msg: `Le travail de fond (envois, courrier, chasse) ne tourne plus depuis ${heureFr(veille.reveil)}${veille.workerErreur ? ` : ${veille.workerErreur.message}` : ''}. Plus rien ne part et plus rien n'est lu.` });
  const erreurs = (await db.listProspects({ statut: 'erreur', light: true, limit: 500 })).filter((p) => p.erreur_le && now - new Date(p.erreur_le) < 3 * 86400_000);
  if (erreurs.length) out.push({ cle: 'erreurs', level: erreurs.length >= 3 ? 'error' : 'warn', msg: `${plural(erreurs.length, 'fiche en erreur', 'fiches en erreur')} ces trois derniers jours : ${erreurs.slice(0, 3).map((p) => `${p.nom} (${String(p.erreur || 'envoi impossible').slice(0, 60)})`).join(', ')}${erreurs.length > 3 ? '…' : ''}. À corriger dans Suivi › Erreurs.` });
  for (const b of Object.keys(ap.boitesPause || {}).filter((x) => enPauseBoite(ap, x) && ap.boitesPause[x].n > 1)) out.push({ cle: `boite-${b}`, level: 'error', msg: `La boîte ${nomBoite(b)} refuse toujours d'envoyer (${ap.boitesPause[b].motif}) : prochain essai ${jourFr(ap.boitesPause[b].jusqua)} à ${heureFr(ap.boitesPause[b].jusqua)}.` });
  // Demandes laissées sur notre site : au bout de deux heures sans suite, ça ne doit plus attendre.
  const demandes = (await db.listProspects({ statut: ['repondu', 'rdv', 'devis', 'signe'], light: true, limit: 2000 })).filter((p) => demandeOuverte(p) && now - new Date(p.demande_site.date) > 2 * 3600_000);
  if (demandes.length) out.push({ cle: 'demandes', level: 'error', msg: `${plural(demandes.length, 'demande du site attend', 'demandes du site attendent')} depuis plus de deux heures : ${demandes.slice(0, 3).map((p) => p.nom).join(', ')}. ${demandes.length > 1 ? 'Elles sont' : 'Elle est'} en tête de « À appeler »${demandes.some((p) => !p.demande_site.telephone) ? ', ou dans Suivi si la personne n\'a laissé qu\'une adresse' : ''}.` });
  // Réponses de prospects sans suite depuis plus de 24 h. Si tu as donné suite depuis (réponse envoyée, « je m'en
  // occupe »), Inès attend 3 jours avant de redemander où tu en es, sans alerte grave.
  const enAttente = (await db.listProspects({ statut: 'repondu', light: true, limit: 200 })).filter((p) => p.date_reponse && !demandeOuverte(p));
  const repondus = enAttente.filter((p) => !suivie(p) && now - new Date(p.date_reponse) > 24 * 3600_000);
  const aSuivre = enAttente.filter((p) => suivie(p) && now - new Date(p.suite_le) > 3 * 86400_000);
  if (aSuivre.length) out.push({ cle: 'reponses_suivi', level: 'warn', msg: `Où en es-tu avec ${aSuivre.slice(0, 3).map((p) => p.nom).join(', ')} ? Tu t'en occupes depuis plus de 3 jours : note « RDV », « Refusé » ou la suite dans Suivi.` });
  if (repondus.length) out.push({ cle: 'reponses', level: 'error', msg: `${plural(repondus.length, 'prospect a répondu', 'prospects ont répondu')} il y a plus de 24 h sans suite : ${repondus.slice(0, 3).map((p) => p.nom).join(', ')}. Ils refroidissent !` });
  // Relances suspendues : le site trouvé n'était sans doute pas celui de l'entreprise, à toi de trancher.
  const suspendues = (await db.listProspects({ statut: ['envoye', 'relance'], a_repondu: false, light: true, limit: 2000 })).filter((p) => p.relance_suspendue === 'site');
  if (suspendues.length) out.push({ cle: 'sites_douteux', level: 'warn', msg: `Relances suspendues pour ${suspendues.slice(0, 3).map((p) => p.nom).join(', ')}${suspendues.length > 3 ? ` et ${suspendues.length - 3} autres` : ''} : le site trouvé n'est sans doute pas le leur. Ouvre la fiche dans Suivi et confirme « C'est bien son site », ou écarte-la.` });
  if (stats.aValider >= 10) out.push({ cle: 'relecture', level: 'warn', msg: `${stats.aValider} messages attendent ta relecture dans « À valider ».` });
  if (stats.approuves > 0 && !ap.running && smtpConfigured()) out.push({ cle: 'arrete', level: 'warn', msg: `${plural(stats.approuves, 'message approuvé attend', 'messages approuvés attendent')} : l'autopilote est arrêté.` });
  if (ap.pausedReason) out.push({ cle: 'pause', level: 'error', msg: `Autopilote en pause : ${ap.pausedReason}` });
  // L'IA a-t-elle échoué sur les dernières fiches ?
  const recents = await db.listProspects({ light: true, limit: 15 });
  const iaKo = recents.filter((p) => p.ia_erreur);
  if (iaKo.length >= 3) out.push({ cle: 'ia', level: 'error', msg: `L'IA n'a pas répondu pour ${iaKo.length} des dernières fiches (${iaKo[0].ia_erreur.slice(0, 80)}) : messages écrits avec les modèles.` });
  const q = searchQuota();
  if (q.limit && q.used / q.limit >= 0.9) out.push({ cle: 'tavily', level: 'warn', msg: `Recherche web : ${q.used}/${q.limit} crédits Tavily utilisés ce mois-ci.` });
  // Gestion : factures en retard, devis sans réponse
  const docs = await gestion.listDocuments({});
  const retard = docs.filter((d) => gestion.statutAffiche(d) === 'en_retard');
  if (retard.length) out.push({ cle: 'factures', level: 'error', msg: `${plural(retard.length, 'facture en retard', 'factures en retard')} (${gestion.euro(retard.reduce((t, f) => t + f.montant, 0))}) : ${retard.slice(0, 3).map((f) => f.numero).join(', ')}.` });
  const devisFroids = docs.filter((d) => d.type === 'devis' && d.statut === 'envoye' && d.envoye_at && now - new Date(d.envoye_at) > 5 * 86400_000);
  if (devisFroids.length) out.push({ cle: 'devis', level: 'warn', msg: `${plural(devisFroids.length, 'devis envoyé', 'devis envoyés')} il y a plus de 5 jours sans signature (${devisFroids.slice(0, 3).map((d) => d.numero).join(', ')}) : un petit appel ?` });
  return out;
}

// Bilan de la journée (une fois par jour, à l'heure de fin des envois).
export async function bilan() {
  const t = today();
  const [recents, repondus, stats] = await Promise.all([
    db.listProspects({ light: true, limit: 1000 }),
    db.listProspects({ a_repondu: true, light: true, limit: 5000 }),
    db.stats(),
  ]);
  const ajoutes = recents.filter((p) => (p.date_ajout || '').startsWith(t)).length;
  const reponses = repondus.filter((p) => (p.date_reponse || '').startsWith(t)).length;
  const envoyes = await db.sentToday('email');
  const signes = (await gestion.listDocuments({ type: 'devis', statut: 'signe' })).filter((d) => (d.signe_client?.signe_le || '').startsWith(t)).length;
  const relances = stats.relancesDues || 0;
  const ia = await db.coutsIA(40).then((rows) => resumeCouts(rows, db.jourIA())).catch(() => null);
  const usd = (v) => `${v.toFixed(2).replace('.', ',')} $`;
  const budgetIA = (await db.settings()).budgetIA;
  const coutIA = ia && ia.aujourdhui >= 0.005 ? ` Coût de l'IA aujourd'hui : ${usd(ia.aujourdhui)} (ce mois-ci : ${usd(ia.mois)}${budgetIA ? ` sur ${budgetIA} $ de budget` : ''}).` : '';
  return `Bilan du jour : ${plural(ajoutes, 'entreprise analysée', 'entreprises analysées')}, ${plural(envoyes, 'e-mail envoyé', 'e-mails envoyés')}, ${plural(reponses, 'réponse', 'réponses')}${signes ? `, ${plural(signes, 'devis signé', 'devis signés')} 🎉` : ''}. Demain : ${plural(relances, 'relance prévue', 'relances prévues')}.${coutIA}`;
}

// ---------- E-mails à Kéo : alertes graves et résumé du soir ----------
const destinataire = (settings) => (settings.alertes?.email || '').trim() || fromAddress();
const lienQG = (baseUrl, page) => (baseUrl ? `\n\nOuvrir le QG : ${baseUrl}/#${page}` : '');
const peutEcrire = (settings, quoi) => !!settings.alertes?.[quoi] && smtpConfigured() && !!destinataire(settings);
// Une boîte d'envoi qui ne répond pas ne doit pas faire durer la ronde au-delà du temps laissé à la tâche planifiée.
const avecDelai = (promesse, ms = 20_000) => {
  let t;
  const delai = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`pas de réponse de la boîte d'envoi en ${ms / 1000} s`)), ms); });
  return Promise.race([promesse, delai]).finally(() => clearTimeout(t));
};

export async function emailAlertes(alertes, { settings, baseUrl = '' }) {
  const graves = alertes.filter((a) => a.level === 'error');
  if (!graves.length || !peutEcrire(settings, 'parEmail')) return false;
  await sendEmail({
    to: destinataire(settings),
    subject: `Le QG : ${plural(graves.length, 'alerte', 'alertes')} à regarder`,
    text: `Inès a repéré pendant sa ronde :\n\n${graves.map((a) => `- ${a.msg}`).join('\n')}${lienQG(baseUrl, 'ines')}\n\n(Message automatique du QG. Pour ne plus le recevoir : Réglages › Alertes.)`,
    senderName: 'Le QG',
    interne: true,
  });
  return true;
}

// Résumé du soir : le bilan, puis ce qui attend Kéo (relectures, réponses, questions d'Inès).
export async function emailResume(texteBilan, { settings, baseUrl = '' }) {
  if (!peutEcrire(settings, 'resume')) return false;
  const [stats, ap, questions, sansSuite, appels, li] = await Promise.all([db.stats(), db.getState('autopilot'), ines.questionsOuvertes().catch(() => []), db.listProspects({ statut: 'repondu', light: true, limit: 200 }).then((l) => l.filter((p) => !suivie(p)).length),
    db.countProspects({ statut: 'a_appeler' }).catch(() => 0), resteDuJour(settings.linkedinDaily).catch(() => null)]);
  const aFaire = [
    sansSuite ? `${plural(sansSuite, 'réponse attend', 'réponses attendent')} ta suite (Suivi › Conversations)` : null,
    stats.aValider ? `${plural(stats.aValider, 'message attend', 'messages attendent')} ta relecture (À valider)` : null,
    questions.length ? `${plural(questions.length, 'question d\'Inès', 'questions d\'Inès')} sans réponse` : null,
    stats.erreurs ? `${plural(stats.erreurs, 'fiche en erreur', 'fiches en erreur')} (Suivi › Erreurs)` : null,
    appels ? `${plural(appels, 'entreprise à appeler', 'entreprises à appeler')} (À appeler)` : null,
    li?.reste ? `LinkedIn : ${plural(li.faites, 'invitation envoyée', 'invitations envoyées')} aujourd'hui sur ${settings.linkedinDaily} prévues, ${plural(li.cibles, 'profil prêt', 'profils prêts')} (onglet LinkedIn)` : null,
    ap.pausedReason ? `Autopilote en pause : ${ap.pausedReason}` : !ap.running ? 'Autopilote arrêté' : null,
  ].filter(Boolean);
  await sendEmail({
    to: destinataire(settings),
    subject: `Le QG : résumé du ${new Date().toLocaleDateString('fr-FR', { timeZone: settings.timezone || 'Europe/Paris', day: 'numeric', month: 'long' })}`,
    text: `${texteBilan}\n\n${aFaire.length ? `À faire :\n${aFaire.map((x) => `- ${x}`).join('\n')}` : 'Rien ne t\'attend : tout tourne.'}${lienQG(baseUrl, 'home')}\n\n(Message automatique du QG. Pour ne plus le recevoir : Réglages › Alertes.)`,
    senderName: 'Le QG',
    interne: true,
  });
  return true;
}

// Une ronde : alertes (sans répéter la même dans les 6 heures ; par e-mail, au plus une fois par jour et par sujet,
// même si les chiffres du message changent) et bilan du soir.
export async function ronde({ local, settings, baseUrl = '' }) {
  // L'heure de la ronde est notée tout de suite : si elle est longue ou coupée en route, elle ne recommence pas
  // cinq minutes plus tard (relectures payées deux fois, alertes et bilan en double) mais à l'heure suivante.
  await db.setState('supervision', { derniereRonde: Date.now() });
  const st = await db.getState('supervision');
  const now = Date.now();
  const deja = st.dejaDit || {};
  const actuelles = await checks();
  const nouvelles = actuelles.filter((c) => !deja[c.msg] || now - deja[c.msg] > 6 * 3600_000);
  for (const c of nouvelles) {
    await db.activity('superviseur', c.msg, c.level === 'error' ? 'error' : 'info');
    deja[c.msg] = now;
  }
  if (!nouvelles.length && Math.random() < 0.35) await db.activity('superviseur', 'Ronde terminée : tout tourne, rien à signaler 👌');
  const recent = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, t]) => now - t < 24 * 3600_000));
  const mailes = recent(st.dejaMaile);
  const aMailer = peutEcrire(settings, 'parEmail') ? actuelles.filter((c) => c.level === 'error' && !mailes[c.cle || c.msg]) : [];
  const patch = { derniereRonde: now, dejaDit: recent(deja), dejaMaile: mailes };
  const faireBilan = local.hour >= settings.activeTo - 0.5 && st.bilanDate !== local.ymd;
  if (faireBilan) patch.bilanDate = local.ymd;
  // L'état est noté avant les e-mails : une boîte d'envoi bloquée ne fait pas répéter la ronde. Une alerte n'est dite
  // « envoyée » qu'une fois partie : sinon elle est retentée à la ronde suivante.
  await db.setState('supervision', patch);
  try {
    if (await avecDelai(emailAlertes(aMailer, { settings, baseUrl }))) await db.setState('supervision', (x) => ({ dejaMaile: { ...x.dejaMaile, ...Object.fromEntries(aMailer.map((c) => [c.cle || c.msg, now])) } }));
  } catch (err) { await db.log(`Alerte par e-mail impossible : ${err.message}`, 'error'); }
  if (faireBilan) {
    const texte = await bilan();
    await db.activity('superviseur', texte);
    await avecDelai(emailResume(texte, { settings, baseUrl })).catch((err) => db.log(`Résumé par e-mail impossible : ${err.message}`, 'error'));
  }
  // Le travail de relais ensuite (relire et valider ce qui est sans risque, poser les questions) : c'est la partie
  // longue ; si elle est coupée en route, les alertes et le bilan sont déjà passés.
  await ines.travail({ baseUrl }).catch((err) => db.activity('superviseur', `Ronde interrompue : ${err.message.slice(0, 120)}`, 'error'));
}
