// Mode appel : qui appeler maintenant, dans quel ordre et pourquoi ; ce qui se passe après chaque appel (rappel daté,
// injoignable reprogrammé à une autre heure, mauvais numéro, e-mail promis envoyé tout de suite) ; la liste du matin.
import * as db from './db.js';
import { smtpConfigured, sendEmail, boiteDe } from './mailer.js';
import { callScript, telLisible, salutation, signature, OPT_OUT, mobileOf, adresseValide, adresseSure, demandeOuverte } from './rules.js';
import { siteDouteux } from './correspondance.js';
import { baseApercu, lienApercu, lienPourEmail, interlocuteur, preparerApercu, MOMENTS, momentValide } from './apercu.js';
import { domaineRecoitMails, domaineEmail } from './adresses.js';
import { localParts, jourOuvre, apresJoursOuvres, instant, jourFr, heureFr } from './calendrier.js';
import { MODES, rdvSansSuite } from './rdv.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const JOUR = 86400_000;
export const ESSAIS_MAX = 4;
// Demande du site encore ouverte : on rappelle le numéro laissé dans le formulaire, même si la fiche en a un autre.
export const telDe = (p) => {
  const bon = (t) => !!t && !(p.phones_ko || []).includes(t);
  return (demandeOuverte(p) && bon(p.demande_site.telephone) && p.demande_site.telephone) || p.telephone || (p.phones || []).find(bon) || '';
};
const dernierAppel = (p) => (p.appels || []).at(-1)?.date || null;

// ---------- File d'appels ----------
// Pourquoi appeler cette entreprise maintenant ? Le plus chaud d'abord. Renvoie null si ce n'est pas le moment.
// Le moment vient d'une page publique : une valeur inconnue ne doit jamais empêcher la file de s'afficher.
const momentDemande = (p) => MOMENTS[momentValide(p.rappel_demande?.moment)].replace('vous voulez', 'on veut');
export function motifAppel(p, now = new Date()) {
  const depuis = dernierAppel(p);
  if (p.rappel_le) {
    if (new Date(p.rappel_le) > now) return null;
    const prevu = (p.appels || []).at(-1)?.resultat === 'injoignable' ? `Pas joint la dernière fois (essai ${p.injoignable || 1})` : `Rappel prévu le ${jourFr(p.rappel_le)}`;
    return { rang: p.rappel_demande ? 0 : 1, motif: p.rappel_demande ? `Demande à être rappelé ${momentDemande(p)}` : prevu };
  }
  const d = p.demande_site;
  if (demandeOuverte(p)) return { rang: -1, motif: `Demande reçue depuis notre site${d.besoin ? ` : ${d.besoin.charAt(0).toLowerCase()}${d.besoin.slice(1)}` : ''}` };
  if (p.rappel_demande && (!depuis || depuis < p.rappel_demande.date)) return { rang: 0, motif: `Demande à être rappelé ${momentDemande(p)}` };
  if (p.statut === 'repondu' && !depuis) return { rang: 0, motif: 'A répondu à notre e-mail' };
  const vue = p.apercu?.derniere_vue;
  if (vue && (!depuis || depuis < vue)) return { rang: 1, motif: `A regardé son aperçu ${now - new Date(vue) < 12 * 3600_000 ? "aujourd'hui" : `le ${jourFr(vue)}`}${p.apercu.essaye ? ', et essayé la démonstration' : ''}` };
  if (p.statut !== 'a_appeler') return null;
  if (p.fin_sequence) return { rang: 2, motif: "N'a pas répondu à nos 3 e-mails" };
  if (p.bounce || p.adresse_hors) return { rang: 3, motif: "Notre e-mail est revenu : demander la bonne adresse" };
  return { rang: 4, motif: 'Pas d\'adresse e-mail trouvée' };
}

// Devis et signés aussi : un client qui laisse une demande sur le site doit être rappelé comme les autres.
export const STATUTS_APPELS = ['a_appeler', 'envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe'];
// liste : les fiches de ces statuts, quand l'appelant vient de les lire.
export async function fileAppels({ now = new Date(), liste = null } = {}) {
  const list = liste || await db.listProspects({ statut: STATUTS_APPELS, light: true, limit: 5000 });
  const aVenir = (p) => !!p.rdv_le && new Date(p.rdv_le) > now - 6 * 3600_000;
  const file = []; const plusTard = []; const rdv = [];
  for (const p of list) {
    if (['rdv', 'devis', 'signe'].includes(p.statut)) { if (aVenir(p)) rdv.push(p); if (!demandeOuverte(p) && !p.rappel_le && !p.rappel_demande) continue; }
    const tel = telDe(p);
    if (!tel) continue;
    const ligne = { ...p, telephone: telLisible(tel) };
    const m = motifAppel(p, now);
    if (m) file.push({ ...ligne, ...m });
    else if (p.rappel_le && new Date(p.rappel_le) > now) plusTard.push(ligne);
  }
  // Même motif : la chaleur de la fiche (score), puis la plus anciennement contactée.
  file.sort((a, b) => a.rang - b.rang || (b.score || 0) - (a.score || 0) || String(a.date_envoi || '').localeCompare(String(b.date_envoi || '')));
  plusTard.sort((a, b) => a.rappel_le.localeCompare(b.rappel_le));
  rdv.sort((a, b) => a.rdv_le.localeCompare(b.rdv_le));
  return { file, plusTard, rdv };
}

// ---------- Compte rendu d'un appel ----------
// Pendant l'appel, l'entreprise a pu demander à ne plus être contactée (bouton de l'aperçu, réponse « stop ») : ni le
// compte rendu ni l'e-mail promis ne la remettent dans le circuit. Sans opposition, « stop » n'est qu'une fin de séquence.
export async function verifierOpposition(p) {
  if (p.statut === 'stop' && p.email && (await db.isOpposed(p.email))) throw fail(409, `${p.nom} ne veut plus être contacté : la fiche est fermée`);
}
export const RESULTATS = ['rdv', 'rappeler', 'injoignable', 'pas_interesse', 'mauvais_numero', 'email'];

// Pas joint : on réessaie un autre jour ouvré, à une autre heure (matin puis fin d'après-midi, puis midi).
export function prochainEssai(n, now = new Date()) {
  const { ymd, hour } = localParts(now);
  const matin = hour < 12;
  const heure = n === 1 ? (matin ? 17 : 9) : n === 2 ? 12 : matin ? 16 : 10;
  // Premier essai du matin : on retente le jour même en fin de journée.
  const jour = n === 1 && matin && jourOuvre(ymd) ? ymd : apresJoursOuvres(ymd, n === 1 ? 1 : 2);
  return instant(jour, heure, heure === 12 ? 15 : 0);
}

// Devis envoyé, client signé, rendez-vous à venir : un appel ou une visite de plus n'y change rien. « À rappeler » ou
// « pas joint » ne refait jamais d'un client un prospect.
export const etapeAcquise = (p, now = new Date()) => ['devis', 'signe'].includes(p.statut) || (p.statut === 'rdv' && !!p.rdv_le && new Date(p.rdv_le) > now);

const dateValide = (v, now) => {
  const d = v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  if (d < now - 3600_000) throw fail(400, 'Cette date est déjà passée');
  if (d > now.getTime() + 366 * JOUR) throw fail(400, 'Cette date est trop lointaine');
  return d.toISOString();
};

// Rendez-vous pris (appel ou visite). Confirmation écrite : elle part dans quelques minutes (tâche planifiée), le temps
// d'annuler une erreur de bouton.
export function champsRdv(p, { rdv_le: rdv = null, rdv_mode: mode = null, confirmer = false, email = '', origine = 'appel' }, now, { fait = now } = {}) {
  // Noté sans réseau, envoyé plus tard : la date est jugée à l'heure de l'appel.
  const le = dateValide(rdv, fait);
  const a = String(email || '').trim().toLowerCase();
  if (a && !adresseValide(a)) throw fail(400, "L'adresse e-mail n'est pas valable");
  const vers = MODES[mode] ? mode : null;
  // Ce que la personne a vraiment par écrit (rdv_ecrit), même si le RDV a encore bougé depuis sans qu'on lui écrive.
  // Même heure, même lieu, même adresse : pas de second e-mail.
  const ecrit = p.rdv_confirme || p.rdv_a_decommander || p.rdv_ecrit || null;
  const deja = !!le && ecrit?.le === le && (ecrit.mode ?? vers) === vers && (ecrit.email || p.email) === (a || p.email);
  return {
    statut: ['devis', 'signe'].includes(p.statut) ? p.statut : 'rdv', a_repondu: true, rdv_le: le, rdv_note_le: now.toISOString(), injoignable: 0, rappel_le: null, rdv_mode: vers, rdv_origine: origine, rdv_essais: 0,
    // Un autre horaire avait déjà été confirmé par écrit : la nouvelle confirmation dira qu'elle le remplace.
    rdv_remplace: ecrit && ecrit.le !== le && new Date(ecrit.le) > now ? ecrit.le : null, rdv_confirme: deja ? ecrit : null, rdv_a_decommander: null,
    rdv_confirmer: !!(confirmer && le && !deja && (a || adresseSure({ ...p, adresse_hors: null }))),
    ...(a ? adresseDonnee(p, a, 'appel') : {}),
  };
}
// Adresse donnée de vive voix : même si c'est celle qui nous était revenue, la personne vient de la confirmer.
export const adresseDonnee = (p, a, source) => ({ ...(a !== p.email ? { email: a, email_source: source, emails: [...new Set([a, ...(p.emails || [])])] } : {}), bounce: false, adresse_hors: null, rdv_revenu: null });

// Date d'un RDV posée ou changée depuis Suivi : mêmes règles qu'au téléphone (une confirmation déjà partie est remplacée).
export async function poserRdv(id, corps = {}, { now = new Date() } = {}) {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  if (!corps.rdv_le) throw fail(400, 'Choisis la date et l\'heure du RDV');
  await verifierOpposition(p);
  const le = dateValide(corps.rdv_le, now);
  // Un RDV pris il y a longtemps (au téléphone, en visite) ne dit rien de celui-ci. La conversation a sa suite : plus à rappeler.
  const origine = (cur) => (cur.rdv_origine && (!cur.rdv_le || new Date(cur.rdv_le) > now) ? cur.rdv_origine : 'suivi');
  return db.updateProspect(id, (cur) => ({ ...champsRdv(cur, { rdv_mode: cur.rdv_mode, ...corps, rdv_le: le, origine: origine(cur) }, now), suite_le: now.toISOString(), rappel_demande: null }), `RDV noté pour le ${jourFr(le)} à ${heureFr(le)}`);
}
// Ce que le compte rendu va changer sur la fiche, gardé avec l'appel ou la visite : « Annuler » remet tout comme avant. Un
// champ qui a encore changé depuis (une réponse reçue entre-temps, par exemple) n'est pas remis en arrière.
export const memoire = (p, patch) => {
  const cles = Object.keys(patch).filter((k) => !['appels', 'visites'].includes(k));
  return { avant: Object.fromEntries(cles.map((k) => [k, p[k] ?? null])), pose: Object.fromEntries(cles.map((k) => [k, patch[k] ?? null])) };
};
const pareil = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const restaurer = (cur, { avant = {}, pose = null }) => Object.fromEntries(Object.entries(avant).filter(([k]) => !pose || pareil(cur[k], pose[k])));
export const sansMemoire = ({ avant, pose, ...x }) => x;
// Pendant qu'on écrit le compte rendu, la fiche a changé (un « stop » lu à l'instant, l'autre téléphone) : on refait le
// calcul sur la nouvelle, au lieu d'écraser ce qui vient d'arriver.
const reperes = (p) => [p.statut, p.email, !!p.bounce, p.rdv_le, p.rdv_confirme, p.rappel_le, p.telephone, (p.appels || []).length, (p.visites || []).length];
export const aBouge = (avant, cur) => !pareil(reperes(avant), reperes(cur));

// cle : identifiant tiré par le téléphone pour ce compte rendu. S'il est renvoyé après une coupure de réseau alors que
// le premier envoi était bien arrivé, il n'est pas compté deux fois. fait_le : l'heure du vrai appel.
export async function noterAppel(id, { resultat, notes = '', rappel_le: rappel = null, rdv_le: rdv = null, rdv_mode: mode = null, confirmer = false, email = '', telephone = '', cle = '', fait_le: fait = null } = {}, { now = new Date(), essai = 0 } = {}) {
  if (!RESULTATS.includes(resultat) || resultat === 'email') throw fail(400, "Résultat d'appel inconnu");
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  // Double clic : le même résultat noté il y a quelques secondes n'est pas compté deux fois.
  const dernier = (p.appels || []).at(-1);
  if (cle && (p.appels || []).some((a) => a.cle === cle)) return p;
  if (dernier && dernier.resultat === resultat && now - new Date(dernier.date) < 5000) return p;
  if (resultat !== 'pas_interesse') await verifierOpposition(p);
  const heure = fait && new Date(fait) <= now && now - new Date(fait) < 2 * JOUR ? new Date(fait).toISOString() : now.toISOString();
  // recu : quand le QG l'a appris. Sans réseau, c'est bien après l'appel, et c'est de là que court le délai pour annuler.
  const appel = { date: heure, ...(heure !== now.toISOString() ? { recu: now.toISOString() } : {}), resultat, notes: String(notes || '').slice(0, 4000), statut_avant: p.statut, ...(cle ? { cle: String(cle).slice(0, 60) } : {}) };
  const acquis = etapeAcquise(p, now);
  let patch = { rappel_le: null };
  let action;
  if (resultat === 'rdv') {
    patch = { ...patch, ...champsRdv(p, { rdv_le: rdv, rdv_mode: mode, confirmer, email }, now, { fait: new Date(heure) }) };
    const le = patch.rdv_le;
    action = le ? `RDV pris le ${jourFr(le)} à ${heureFr(le)}` : 'RDV pris au téléphone';
  } else if (resultat === 'rappeler') {
    const le = dateValide(rappel, new Date(heure)) || instant(apresJoursOuvres(localParts(now).ymd, 2), 10).toISOString();
    // On l'a eu au téléphone : les relances par e-mail s'arrêtent, c'est toi qui le rappelles (et Inès n'envoie pas la
    // réponse qu'elle avait préparée).
    patch = { ...patch, statut: acquis || p.statut === 'repondu' ? p.statut : 'a_appeler', rappel_le: le, injoignable: 0, ...(p.statut === 'repondu' ? { suite_le: heure } : {}) };
    action = `À rappeler le ${jourFr(le)} vers ${heureFr(le)}`;
  } else if (resultat === 'injoignable') {
    const n = (p.injoignable || 0) + 1;
    const chaud = acquis || ['repondu', 'rdv'].includes(p.statut) || !!p.rappel_demande || !!p.apercu?.derniere_vue;
    if (n >= ESSAIS_MAX && !chaud) {
      patch = { ...patch, injoignable: n, statut: 'ecarte', raison_ecart: `Injoignable (${n} appels)` };
      action = `Injoignable après ${n} appels : on arrête`;
    } else {
      const le = prochainEssai(Math.min(n, 3), now).toISOString();
      patch = { ...patch, injoignable: n, rappel_le: le };
      action = `Injoignable (essai ${n}) : nouvel essai le ${jourFr(le)} vers ${heureFr(le)}`;
    }
  } else if (resultat === 'pas_interesse') {
    // Un client qui dit non à une nouvelle idée reste un client. Un rendez-vous refusé, lui, tombe.
    // Et s'il a demandé par écrit à ne plus rien recevoir, c'est ce « stop » qui reste.
    const arrete = p.statut === 'stop' && !p.fin_sequence;
    patch = ['devis', 'signe'].includes(p.statut) ? patch : { ...patch, statut: arrete ? 'stop' : 'refuse', rdv_confirmer: false };
    action = 'Appel : pas intéressé';
  } else {
    // Mauvais numéro : on passe au suivant, ou au numéro donné par la personne.
    const ko = [...new Set([...(p.phones_ko || []), telDe(p)].filter(Boolean))];
    const nouveau = telephone ? telLisible(String(telephone).replace(/[^\d+]/g, '').replace(/^(?:\+|00)33/, '0')) : (p.phones || []).find((t) => !ko.includes(t)) || null;
    patch = { ...patch, phones_ko: ko, telephone: nouveau, ...(telephone && nouveau ? { telephone_dit: { numero: nouveau, date: now.toISOString() } } : {}), phones: [...new Set([...(nouveau ? [nouveau] : []), ...(p.phones || []).filter((t) => !ko.includes(t))])] };
    action = `Mauvais numéro (${ko.at(-1) || 'inconnu'})${nouveau ? ` : on essaie le ${nouveau}` : ''}`;
    // Plus de numéro : la fiche garde sa conversation par e-mail si elle en a une, sinon elle sort de la liste.
    if (!nouveau && p.statut === 'a_appeler') patch = { ...patch, statut: p.fin_sequence ? 'stop' : 'ecarte', ...(p.fin_sequence ? {} : { raison_ecart: 'Mauvais numéro, pas d\'autre contact' }) };
  }
  // Un seul appel s'annule, le dernier : les précédents n'ont plus besoin de leur « avant ».
  const appels = [...(p.appels || []).map(sansMemoire), { ...appel, ...memoire(p, patch) }];
  let bouge = false;
  const apres = await db.updateProspect(p.id, (cur) => { bouge = aBouge(p, cur); return bouge ? null : { ...patch, appels }; }, `${action}${notes ? ` · ${String(notes).slice(0, 160)}` : ''}`);
  if (bouge) {
    if (essai >= 4) throw fail(409, 'La fiche vient de changer : réessaie');
    return noterAppel(id, { resultat, notes, rappel_le: rappel, rdv_le: rdv, rdv_mode: mode, confirmer, email, telephone, cle, fait_le: fait }, { now, essai: essai + 1 });
  }
  await db.countSend('appel').catch(() => {});
  if (['rdv', 'rappeler', 'pas_interesse'].includes(resultat)) await db.countSend('appel_joint').catch(() => {});
  if (resultat === 'rdv') { await db.countSend('appel_rdv').catch(() => {}); await db.activity('standardiste', `📅 RDV pris avec ${p.nom} !`); }
  return apres;
}

// Compte rendu annulé alors qu'une confirmation écrite est déjà partie. remis : ce que l'annulation remet en place.
//  - le rendez-vous confirmé tient toujours (noté deux fois) : rien à dire à la personne ;
//  - la fiche revient à un autre horaire : une nouvelle confirmation part, elle remplace la mauvaise ;
//  - plus de rendez-vous : la personne croit en avoir un. L'écran propose de lui envoyer un mot (rdv.js, decommander).
export function suiteAnnulation(cur, remis, now = new Date()) {
  const ecrit = cur.rdv_confirme || cur.rdv_ecrit;
  if (!ecrit?.le || new Date(ecrit.le) <= now) return {};
  const f = { ...cur, ...remis };
  if (!cur.rdv_confirme && ['refuse', 'stop'].includes(f.statut)) return {}; // elle avait dit non : le RDV d'avant est déjà réglé
  if (!['rdv', 'devis', 'signe'].includes(f.statut) || !f.rdv_le || new Date(f.rdv_le) <= now) return { rdv_a_decommander: { ...ecrit, email: ecrit.email || cur.email }, rdv_confirme: null };
  if (f.rdv_le === ecrit.le && (ecrit.mode ?? f.rdv_mode ?? null) === (f.rdv_mode ?? null)) return { rdv_confirme: ecrit, rdv_confirmer: false };
  if (!cur.rdv_confirme) return {}; // déplacé sans lui écrire : c'est toi qui l'as prévenu, on n'écrit pas à ta place
  return { rdv_confirme: null, rdv_remplace: f.rdv_le === ecrit.le ? null : ecrit.le, rdv_confirmer: true, rdv_essais: 0, rdv_note_le: now.toISOString(), email: cur.email, bounce: !!cur.bounce };
}
// Dernier geste noté il y a moins d'un quart d'heure ? Compté depuis que le QG l'a reçu.
export const recent = (x, now = Date.now()) => now - new Date(x.recu || x.date) <= 15 * 60_000;

// Dernier compte rendu annulé (mauvais bouton) : la fiche revient comme avant l'appel.
export async function annulerAppel(id, { cle = '' } = {}) {
  const p = await db.getProspect(id);
  const dernier = (p?.appels || []).at(-1);
  // Un autre appel a été noté depuis (l'autre téléphone, par exemple) : ce n'est pas celui-là qu'on veut effacer.
  if (cle && dernier?.cle !== cle) throw fail(409, "Il n'y a pas d'appel récent à annuler");
  if (!dernier?.statut_avant || !recent(dernier)) throw fail(409, "Il n'y a pas d'appel récent à annuler");
  if (dernier.resultat === 'email') throw fail(409, "L'e-mail est déjà parti : rien à annuler");
  await verifierOpposition(p);
  const defait = (cur) => (dernier.avant ? restaurer(cur, dernier) : {
    // Appel repris d'une autre fiche de la même entreprise : ici, un client ou un devis en cours le reste.
    statut: ['devis', 'signe'].includes(cur.statut) ? cur.statut : dernier.statut_avant, rappel_le: null, raison_ecart: null,
    ...(dernier.resultat === 'injoignable' ? { injoignable: Math.max(0, (cur.injoignable || 1) - 1) } : {}),
    ...(dernier.resultat === 'rdv' ? { rdv_le: null, rdv_confirmer: false, a_repondu: ['repondu', 'rdv', 'devis', 'signe'].includes(dernier.statut_avant) } : {}),
  });
  return db.updateProspect(p.id, (cur) => {
    const remis = defait(cur);
    return { ...remis, appels: (cur.appels || []).filter((a) => a.date !== dernier.date), ...(dernier.resultat === 'rdv' ? suiteAnnulation(cur, remis) : {}) };
  }, 'Appel annulé (erreur de bouton)');
}

export async function compteurs() {
  const jours = [0, 1, 2, 3, 4, 5, 6].map((n) => new Date(Date.now() - n * JOUR).toISOString().slice(0, 10));
  const lire = async (k) => Promise.all(jours.map((j) => db.sentOn(j, k)));
  const [appel, joint, rdv] = await Promise.all([lire('appel'), lire('appel_joint'), lire('appel_rdv')]);
  const somme = (l) => l.reduce((a, b) => a + (b || 0), 0);
  return { jour: { appels: appel[0] || 0, joints: joint[0] || 0, rdv: rdv[0] || 0 }, semaine: { appels: somme(appel), joints: somme(joint), rdv: somme(rdv) } };
}

export async function vue({ now = new Date() } = {}) {
  const [f, c, s] = await Promise.all([fileAppels({ now }), compteurs(), db.settings()]);
  const avecLien = (p) => { const { contenu, ...a } = p.apercu || {}; const { audit, historique, message_ia, message, script_appel, ...reste } = p; delete a.secret; return { ...reste, ...(p.apercu ? { apercu: a, apercu_lien: lienApercu(p, s) } : {}) }; };
  return { file: f.file.map(avecLien), plusTard: f.plusTard.map(avecLien), rdv: f.rdv.map(avecLien), compteurs: c };
}

// Tout ce qu'il faut pour un appel : le script à jour, l'aperçu prêt à envoyer, le SMS à partir du téléphone.
export async function preparation(id) {
  const s = await db.settings();
  let p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  if (!p.apercu?.contenu && !['stop', 'refuse'].includes(p.statut) && !siteDouteux(p)) p = await preparerApercu(p.id).catch(() => p);
  const lien = baseApercu(s) ? lienApercu(p, s) : null;
  return {
    script: callScript(p, s.sender, { lien }), apercu_lien: lien,
    ...(await smsApercu(p, s)),
    email: adresseSure(p),
    ...(await messageApresAppel(p, s, lien)),
  };
}

// SMS qui accompagne l'aperçu : il part du téléphone de celui qui appelle. Rien tant que l'adresse publique des aperçus
// n'est pas réglée : un lien vers le QG n'inspire pas confiance.
export async function smsApercu(p, s) {
  const lien = baseApercu(s) ? lienApercu(p, s) : null;
  // Le SMS part du téléphone de la personne qui appelle : même prénom que dans le script.
  const prenom = (s.sender.appelant || '').trim().split(/\s+/)[0] || (await interlocuteur(s)).prenom;
  return {
    mobile: mobileOf(p) || null,
    sms: lien ? `Bonjour, ${prenom} de ${s.sender.societe}. Comme convenu, l'aperçu préparé pour ${p.nom} : ${lien}` : null,
  };
}

// ---------- « Envoyez-moi ça par e-mail » ----------
// Écrit à la demande du prospect, pendant ou juste après l'appel : il part tout de suite, sans faire la queue derrière
// les premiers messages. Le texte est relu et modifiable à l'écran.
export async function messageApresAppel(p, s, lien) {
  const qui = await interlocuteur(s);
  const corps = [
    salutation(p),
    `Merci pour votre temps au téléphone. Comme promis, ${lien ? `voici la page qui montre ce que cela donnerait pour ${p.nom} :\n${lien}` : `un mot pour garder notre contact : nous aidons les entreprises comme ${p.nom} avec leur site, le suivi de leurs clients et leurs relances.`}`,
    lien ? "Elle s'ouvre sur un téléphone, sans rien installer. Dites-moi ce que vous en pensez, et ce que vous changeriez." : 'Dites-moi ce qui vous serait le plus utile, et je vous prépare un exemple concret.',
    `Pour en parler : ${qui.prenom}, ${qui.telephone}. Rien n'est à payer avant un devis écrit et signé.`,
    `Bonne journée,\n${signature(s.sender)}`,
    OPT_OUT,
  ].join('\n\n');
  return { suivi: { objet: `L'aperçu pour ${p.nom}`, message: corps } };
}

export async function envoyerSuivi(id, { email = '', objet = '', message = '', notes = '' } = {}, { now = new Date() } = {}) {
  const p = await db.getProspect(id);
  if (!p) throw fail(404, 'Fiche introuvable');
  const a = String(email).trim().toLowerCase();
  if (!adresseValide(a)) throw fail(400, "Note l'adresse e-mail donnée au téléphone");
  if (!String(objet).trim() || String(message).trim().length < 20) throw fail(400, 'Le message est vide');
  if (/\[[^\]\n]{2,40}\]/.test(message)) throw fail(400, 'Il reste un champ à compléter dans le message');
  if (!smtpConfigured()) throw fail(409, "La boîte d'envoi n'est pas réglée");
  await verifierOpposition(p);
  const s = await db.settings();
  if (s.dryRun) throw fail(409, 'Mode test activé (Réglages) : aucun e-mail ne part');
  if (await db.isOpposed(a)) throw fail(409, "Cette adresse est dans la liste d'opposition");
  if ((await domaineRecoitMails(domaineEmail(a))) === false) throw fail(400, `L'adresse ${a} ne peut pas recevoir d'e-mails : fais-la répéter`);
  if (!(await db.lock(`suivi:${p.id}`, 30))) throw fail(409, 'Cet e-mail vient déjà de partir');
  const r = await sendEmail({ to: a, subject: String(objet).trim().slice(0, 150), text: String(message), senderName: [s.sender.nom, s.sender.societe].filter(Boolean).join(' · '), boite: boiteDe(p.date_envoi && !p.bounce ? p : {}) });
  await db.countSend('email').catch(() => {});
  if (r.boite === 'sk') await db.countSend('boite_sk').catch(() => {});
  await db.countSend('appel').catch(() => {});
  await db.countSend('appel_joint').catch(() => {});
  const garde = ['repondu', 'rdv', 'devis', 'signe'].includes(p.statut);
  // Le premier e-mail de prospection (texte, adresse, date) reste compté dans Résultats, tel qu'il était.
  const prospection = p.date_envoi && !p.apres_appel ? { prospection: { date_envoi: p.date_envoi, email: p.email || null, email_source: p.email_source || null, message: p.message || null, besoin_principal: p.besoin_principal || null, bounce: !!(p.bounce || p.rebonds || p.rebond_corrige) } } : {};
  // Nouveau départ avec la bonne adresse : les relances suivront ce message, et les réponses y seront rattachées.
  const apres = await db.updateProspect(p.id, {
    ...prospection, email: a, email_source: 'appel', emails: [...new Set([a, ...(p.emails || [])])], canal: 'email', objet: String(objet).trim(), message: String(message), message_ia: String(message),
    statut: garde ? p.statut : 'envoye', date_envoi: now.toISOString(), message_id: r.messageId, boite: r.boite, relances: [], bounce: false, rebond_corrige: false, adresse_hors: null, erreur: null, fin_sequence: false, apres_appel: true,
    rappel_le: garde ? instant(apresJoursOuvres(localParts(now).ymd, 2), 10).toISOString() : null, injoignable: 0,
    appels: [...(p.appels || []), { date: now.toISOString(), resultat: 'email', notes: String(notes || '').slice(0, 4000), statut_avant: p.statut }],
  }, `E-mail envoyé pendant l'appel à ${a}`);
  await db.activity('facteur', `E-mail promis au téléphone envoyé à ${p.nom} ✉️`);
  return apres;
}

// ---------- Liste du matin ----------
export async function listeDuMatin({ now = new Date(), baseUrl = '', max = 12 } = {}) {
  const s = await db.settings();
  const to = String(s.alertes?.appelant || '').split(/[\s,;]+/).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
  if (!to.length || !smtpConfigured()) return false;
  const { ymd } = localParts(now);
  // Les rappels prévus plus tard dans la journée en font partie.
  const { file, rdv } = await fileAppels({ now: instant(ymd, 19) });
  const passes = await rdvSansSuite(now);
  const rdvJour = rdv.filter((p) => localParts(new Date(p.rdv_le)).ymd === ymd);
  if (!file.length && !rdvJour.length && !passes.length) return false;
  const prenom = (s.sender.appelant || '').trim().split(/\s+/)[0] || '';
  const liste = file.slice(0, max);
  const contact = (p) => (p.dirigeant?.nom ? ` (${p.dirigeant.prenom || ''} ${p.dirigeant.nom})`.replace('( ', '(') : '');
  const texte = [
    `Bonjour${prenom ? ` ${prenom}` : ''},`,
    rdvJour.length ? `RDV aujourd'hui\n${rdvJour.map((p) => `• ${heureFr(p.rdv_le)} : ${p.nom}${contact(p)}, ${telLisible(telDe(p)) || 'pas de numéro'}`).join('\n')}` : null,
    passes.length ? `Comment ça s'est passé ?\n${passes.slice(0, 5).map((p) => `• ${p.nom}, RDV du ${jourFr(p.rdv_le)} : note la suite dans le QG (devis, à rappeler, pas intéressé)`).join('\n')}` : null,
    liste.length ? `À appeler aujourd'hui, dans cet ordre\n${liste.map((p, i) => `${i + 1}. ${p.nom}${contact(p)}, ${p.ville || ''}\n   ${p.telephone}\n   ${p.motif}`).join('\n')}` : null,
    file.length > max ? `${file.length - max} autres attendent dans le QG.` : null,
    baseUrl ? `Script, aperçu à envoyer et compte rendu en un clic : ${baseUrl}/#calls` : null,
    '(Message automatique du QG, les jours ouvrés. Réglages › Alertes pour l\'arrêter.)',
  ].filter(Boolean).join('\n\n');
  await sendEmail({ to: to.join(', '), subject: `${liste.length} appel${liste.length > 1 ? 's' : ''} pour aujourd'hui${rdvJour.length ? ` et ${rdvJour.length} RDV` : ''}`, text: texte, senderName: 'Le QG', interne: true });
  await db.activity('standardiste', `Liste d'appels du jour envoyée (${liste.length})`);
  return true;
}
