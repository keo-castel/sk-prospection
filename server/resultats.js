// Ce qui marche, et ce qui ne marche pas : de l'e-mail parti au devis signé, par secteur, par constat, par type d'adresse
// et par heure d'appel. Aucun appel à l'IA. Rien n'est conclu sur trop peu d'envois : comparer 3 réponses à 2 ne dit rien.
import * as db from './db.js';
import { SECTEURS } from './sectors.js';
import { BESOINS } from './rules.js';
import { FREE_MAIL, adresseGenerique } from './adresses.js';
import { localParts, instant, lundiDe } from './calendrier.js';
import { prevenir as prevenirEquipe } from './prevenir.js';
import { fileAttente } from './autopilot.js';

export const MINI = 40; // e-mails partis avant de comparer un groupe aux autres
const MINI_APPELS = 20;
const AVANCEE = { rdv: 1, devis: 2, signe: 3 };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const plur = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

const vide = () => ({ partis: 0, revenus: 0, reponses: 0, interesses: 0, ouverts: 0 });
// Une réponse à nos e-mails : elle a une date (lue dans la boîte) ; à défaut, notée à la main sur une fiche jamais appelée ni
// visitée. Un rendez-vous pris au téléphone n'est pas une réponse à un e-mail.
const aEcrit = (p) => !!p.date_reponse || (!!p.a_repondu && !(p.appels || []).length && !(p.visites || []).length);
// « Stop » et « pas intéressé » sont des réponses, mais pas ce qu'on cherche à obtenir.
const interesse = (p) => aEcrit(p) && !['stop', 'refuse'].includes(p.statut);
function compter(c, p) {
  c.partis++;
  if (p.bounce || p.rebonds || p.rebond_corrige) c.revenus++;
  if (aEcrit(p)) c.reponses++;
  if (interesse(p)) c.interesses++;
  if (p.apercu?.premiere_vue) c.ouverts++;
  return c;
}
// D'où vient un rendez-vous, un devis, une signature ? Le dernier geste qui l'a obtenu.
const avancee = (p) => AVANCEE[p.statut] || (p.rdv_le ? 1 : 0);
const ORIGINES = [['email', 'E-mails de prospection'], ['appel', 'Appels'], ['visite', 'Visites'], ['site', 'Formulaire du site'], ['autre', 'Autres (ajoutées à la main)']];
const prospecte = (p) => p.source !== 'site' && (p.prospection?.date_envoi || (!p.apres_appel && p.date_envoi) || null);
// La fiche telle qu'elle était pour l'e-mail de prospection : un e-mail promis au téléphone a pu, depuis, changer
// l'adresse, le texte et la date. Une réponse venue après cet e-mail-là n'est pas une réponse à la prospection.
const vueProspection = (p) => {
  if (!p.prospection?.date_envoi) return p;
  const avant = (p.reponses || []).filter((r) => r.date < p.date_envoi).at(-1)?.date || null;
  return { ...p, ...p.prospection, rebonds: null, rebond_corrige: false, date_reponse: avant, a_repondu: !!avant };
};
export function origineDe(p) {
  const dernier = (l) => (l || []).filter((x) => x.resultat === 'rdv').at(-1)?.date || '';
  const [a, v] = [dernier(p.appels), dernier(p.visites)];
  if (p.source === 'site') return 'site';
  // Déjà contactée, puis venue d'elle-même par le formulaire : c'est le site, sauf si le rendez-vous était déjà pris avant.
  const [venue, ecrit] = [p.demande_site?.date || '', (p.relances || []).at(-1)?.date || p.date_envoi || ''];
  if (venue && venue > ecrit && !p.demande_site.etape && !((a || v) && (a > v ? a : v) < venue)) return 'site';
  if (a || v) return a > v ? 'appel' : 'visite';
  if (prospecte(p)) return 'email';
  return p.demande_site ? 'site' : p.appels?.length ? 'appel' : p.visites?.length ? 'visite' : 'autre';
}

// ---------- Hasard ou vraie différence ? ----------
// Test exact de Fisher : si tous les groupes répondaient pareil, quelle chance d'en voir un aussi bon ? On compare des
// dizaines de groupes : le seuil est divisé par leur nombre, sinon le hasard ferait un « gagnant » presque à chaque fois.
export function chance(a, n1, b, n2) {
  const lf = [0]; for (let i = 1; i <= n1 + n2; i++) lf.push(lf[i - 1] + Math.log(i));
  const c = (n, k) => (k < 0 || k > n ? -Infinity : lf[n] - lf[k] - lf[n - k]);
  let p = 0; for (let x = a; x <= Math.min(n1, a + b); x++) p += Math.exp(c(n1, x) + c(n2, a + b - x) - c(n1 + n2, a + b));
  return Math.min(1, p);
}
const typeAdresse = (e) => (!e ? 'Sans e-mail' : FREE_MAIL.test(e) ? 'Gmail, Orange…' : adresseGenerique(e) ? 'contact@, info@…' : 'Adresse personnelle');
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const CRENEAUX = [['matin', 'Matin (avant 12 h)', 0, 12], ['midi', 'Midi (12 h à 14 h)', 12, 14], ['aprem', 'Après-midi (14 h à 17 h)', 14, 17], ['soir', 'Fin de journée (après 17 h)', 17, 24]];

const secteurLabel = (id) => SECTEURS.find((s) => s.id === id)?.label || 'Autre';
// Ce qui compte pour le lecteur : le texte entre la salutation et la signature.
const COURT = 85;
export function motsDuCoeur(corps) {
  const paras = String(corps || '').split(/\n\s*\n/);
  const fin = paras.findIndex((x) => /^(Bonne journée|À bientôt|Cordialement|Bien à vous)/i.test(x));
  return (paras.slice(/^(Bonjour|Madame|Monsieur)/.test(paras[0]) ? 1 : 0, fin > 0 ? fin : undefined).join(' ').match(/\p{L}[\p{L}'’-]*/gu) || []).length;
}
const CRITERES = [
  ['secteur', 'Secteur', (p) => secteurLabel(p.secteur)],
  ['besoin', 'Ce que dit le message', (p) => BESOINS[p.besoin_principal]?.label || 'Message général'],
  ['question', 'Question finale', (p) => (!p.message ? 'Inconnue' : /aper[çc]u|maquette/i.test(p.message) ? 'Propose un aperçu' : 'Demande un rendez-vous')],
  ['longueur', 'Longueur', (p) => (!p.message ? 'Inconnue' : motsDuCoeur(p.message) <= COURT ? `Court (${COURT} mots ou moins)` : `Long (plus de ${COURT} mots)`)],
  ['adresse', "Type d'adresse", (p) => typeAdresse(p.email)],
  ['origine', "D'où vient l'adresse", (p) => ({ site: 'Leur site', annuaire: 'Listes publiques', manuel: 'Ajoutée à la main', appel: 'Donnée au téléphone', demande: 'Formulaire du site' }[p.email_source] || 'Autre')],
  ['zone', 'Département', (p) => (/^\d{5}$/.test(p.code_postal || '') ? p.code_postal.slice(0, 2) : 'Inconnu')],
  ['jour', "Jour d'envoi", (p) => JOURS[localParts(new Date(p.date_envoi)).weekday]],
];

// Les fiches → tableaux et conseils. Séparé de la base pour être testé.
export function analyser(list, { now = new Date(), parJour = 20, approuves = 0, aAppeler = 0 } = {}) {
  // Ni les demandes venues du site, ni les e-mails promis au téléphone : ce ne sont pas des e-mails de prospection.
  const partis = list.filter(prospecte).map(vueProspection);
  const total = partis.reduce(compter, vide());
  // Réponse possible pendant deux semaines : les envois tout récents ne sont pas encore jugés dans les comparaisons.
  const juges = partis.filter((p) => now - new Date(p.date_envoi) > 5 * 86400_000);
  const base = juges.reduce(compter, vide());
  const criteres = CRITERES.map(([id, label, de]) => {
    const g = new Map();
    for (const p of juges) { const k = de(p); g.set(k, compter(g.get(k) || vide(), p)); }
    const lignes = [...g].map(([nom, c]) => ({ nom, ...c, taux: pct(c.reponses, c.partis), assez: c.partis >= MINI })).sort((a, b) => b.reponses - a.reponses || b.partis - a.partis);
    return { id, label, lignes };
  });

  // Semaine d'envoi (lundi), huit dernières.
  const semaines = new Map();
  for (const p of partis) {
    const k = lundiDe(localParts(new Date(p.date_envoi)).ymd);
    semaines.set(k, compter(semaines.get(k) || vide(), p));
  }

  // Appels.
  const appels = { total: 0, joints: 0, rdv: 0, creneaux: CRENEAUX.map(([id, nom]) => ({ id, nom, total: 0, joints: 0, rdv: 0 })) };
  for (const p of list) for (const a of p.appels || []) {
    const h = localParts(new Date(a.date)).hour;
    const c = appels.creneaux[CRENEAUX.findIndex(([, , de, fin]) => h >= de && h < fin)];
    const joint = !['injoignable', 'mauvais_numero'].includes(a.resultat);
    for (const x of [appels, c]) { x.total++; if (joint) x.joints++; if (a.resultat === 'rdv') x.rdv++; }
  }

  // Rendez-vous, devis et signatures, par ce qui les a obtenus.
  const origines = ORIGINES.map(([id, nom]) => {
    const l = list.filter((p) => origineDe(p) === id);
    const contactes = { email: partis.length, appel: list.filter((p) => p.appels?.length).length, visite: list.filter((p) => p.visites?.length).length, site: list.filter((p) => p.demande_site).length, autre: 0 }[id];
    return { id, nom, contactes, rdv: l.filter((p) => avancee(p) >= 1).length, devis: l.filter((p) => avancee(p) >= 2).length, signes: l.filter((p) => avancee(p) >= 3).length };
  }).filter((o) => o.contactes || o.rdv);
  const somme = (k) => origines.reduce((n, o) => n + o[k], 0);

  // ---------- Conseils : des règles simples, avec le chiffre qui les justifie ----------
  const conseils = [];
  const dire = (texte, page = null) => conseils.push({ texte, page });
  if (aAppeler >= 10 && appels.total < aAppeler) dire(`${plur(aAppeler, 'entreprise')} ${aAppeler > 1 ? 'attendent' : 'attend'} un appel et ${appels.total ? `seulement ${plur(appels.total, 'appel')} ${appels.total > 1 ? 'ont été notés' : 'a été noté'}` : "aucun appel n'a encore été noté"}. Dix appels par jour ouvré, c'est ce qui peut rapporter le plus vite.`, 'calls');
  if (total.partis >= 20 && pct(total.revenus, total.partis) > 5) dire(`${pct(total.revenus, total.partis)} % des e-mails sont revenus. Au-delà de 5 %, les autres finissent plus souvent dans les indésirables.`, 'autopilot');
  if (base.partis >= 100 && base.reponses < base.partis / 100) dire(`Moins d'une réponse pour cent e-mails (${base.reponses} sur ${base.partis}). L'e-mail seul ne suffira pas : appelle ceux qui n'ont pas répondu, l'aperçu en main.`, 'calls');
  // Un groupe n'est mis en avant que si l'écart ne peut pas être un hasard : assez d'e-mails des deux côtés, au moins trois
  // personnes intéressées, deux fois mieux que le reste.
  const compares = criteres.filter((c) => c.id !== 'jour').flatMap((c) => c.lignes.filter((l) => l.assez && base.partis - l.partis >= MINI && !['Autre', 'Inconnu', 'Inconnue'].includes(l.nom)).map((l) => ({ c, l })));
  const gagnants = compares.map(({ c, l }) => ({ c, l, reste: { n: base.partis - l.partis, oui: base.interesses - l.interesses } }))
    .filter(({ l, reste }) => l.interesses >= 3 && l.interesses / l.partis >= (2 * reste.oui) / reste.n && chance(l.interesses, l.partis, reste.oui, reste.n) < 0.05 / compares.length);
  for (const { c, l, reste } of gagnants) dire(`${c.label} : « ${l.nom} » intéresse nettement plus que le reste (${l.interesses} intéressés pour ${l.partis} e-mails, contre ${reste.oui} pour ${reste.n}).${c.id === 'secteur' ? ' Mets ce secteur en premier dans la chasse.' : ''}`, c.id === 'secteur' ? 'hunt' : null);
  // Meilleur créneau contre pire créneau : autant de comparaisons possibles que de paires ordonnées.
  const joignable = appels.creneaux.filter((c) => c.total >= MINI_APPELS).sort((a, b) => pct(b.joints, b.total) - pct(a.joints, a.total));
  const [haut, bas] = [joignable[0], joignable.at(-1)];
  if (joignable.length > 1 && chance(haut.joints, haut.total, bas.joints, bas.total) < 0.05 / (joignable.length * (joignable.length - 1))) dire(`On joint mieux les gens ici : ${haut.nom.toLowerCase()}, ${pct(haut.joints, haut.total)} % des appels (${pct(bas.joints, bas.total)} % ${bas.nom.toLowerCase()}).`, 'calls');
  if (approuves && approuves < parJour * 3) dire(`Il reste ${plur(approuves, 'message')} prêt${approuves > 1 ? 's' : ''}, au rythme de ${parJour} par jour : moins de trois jours d'envois. Lance une chasse.`, 'hunt');
  if (!approuves && total.partis) dire("Plus aucun message prêt à partir : lance une chasse ou valide ceux qui attendent.", 'hunt');
  if (base.partis < MINI * 2) dire(`Encore trop peu d'e-mails jugés (${base.partis}) pour comparer les secteurs. Les comparaisons s'allumeront toutes seules à partir de ${MINI} e-mails par groupe.`);

  return {
    total: { ...total, taux: pct(total.reponses, total.partis), taux_revenus: pct(total.revenus, total.partis), rdv: somme('rdv'), devis: somme('devis'), signes: somme('signes') },
    origines,
    semaines: [...semaines].sort(([a], [b]) => b.localeCompare(a)).slice(0, 8).map(([lundi, c]) => ({ lundi, ...c, taux: pct(c.reponses, c.partis) })),
    demandes: list.filter((p) => p.demande_site).length,
    appels, criteres, conseils, mini: MINI,
  };
}

const STATUTS = ['envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop', 'erreur', 'a_appeler', 'ecarte'];
const fiches = () => db.listProspects({ statut: STATUTS, light: true, limit: 5000 });
async function calculer(list, now) {
  const s = await db.settings();
  // Même calcul que la chasse : au début, la boîte neuve envoie moins que le plafond.
  const [{ enAttente, parJour }, aAppeler] = await Promise.all([fileAttente(s), db.countProspects({ statut: 'a_appeler' })]);
  return analyser(list, { now, parJour, approuves: enAttente, aAppeler });
}
export async function resultats({ now = new Date() } = {}) {
  const [liste, courts] = [await fiches(), await import('./raccourcir.js')];
  const [r, { sender }, encours] = await Promise.all([calculer(liste, now), db.settings(), db.jobsPending('raccourcir')]);
  // Messages en file trop longs : proposés à la réécriture (environ un centime d'IA chacun).
  return { ...r, longs: { n: liste.filter((p) => courts.tropLong(p, sender)).length, encours: !!encours } };
}

// ---------- Bilan de la semaine, le premier jour ouvré ----------
export async function bilanSemaine({ now = new Date(), prevenir = prevenirEquipe } = {}) {
  const list = await fiches();
  const r = await calculer(list, now);
  if (!r.total.partis && !r.appels.total && !r.demandes && !list.some((p) => p.visites?.length)) return false;
  // Du lundi précédent à ce lundi.
  const lundi = lundiDe(localParts(now).ymd);
  const fin = instant(lundi, 0);
  // Minuit à Paris, même la semaine d'un changement d'heure (elle fait une heure de plus ou de moins).
  const depuis = instant(new Date(Date.parse(`${lundi}T12:00:00Z`) - 7 * 86400_000).toISOString().slice(0, 10), 0);
  const dans = (d) => d && new Date(d) >= depuis && new Date(d) < fin;
  const n = {
    partis: list.filter((p) => dans(prospecte(p))).length, reponses: list.filter((p) => dans(p.date_reponse) && p.date_reponse !== p.demande_site?.date).length,
    demandes: list.filter((p) => dans(p.demande_site?.date)).length, ouverts: list.filter((p) => dans(p.apercu?.premiere_vue)).length,
    appels: list.reduce((a, p) => a + (p.appels || []).filter((x) => dans(x.date)).length, 0),
    visites: list.reduce((a, p) => a + (p.visites || []).filter((x) => dans(x.date)).length, 0),
    rdv: list.reduce((a, p) => a + [...(p.appels || []), ...(p.visites || [])].filter((x) => dans(x.date) && x.resultat === 'rdv').length, 0),
  };
  const texte = [
    'La semaine écoulée',
    [`• ${plur(n.partis, 'premier e-mail').replace(/premier e-mails/, 'premiers e-mails')} parti${n.partis > 1 ? 's' : ''}, ${plur(n.reponses, 'réponse')}`, `• ${plur(n.ouverts, 'aperçu')} ouvert${n.ouverts > 1 ? 's' : ''}, ${plur(n.demandes, 'demande')} depuis le site`, `• ${plur(n.appels, 'appel')}${n.visites ? `, ${plur(n.visites, 'visite')}` : ''}, ${n.rdv} RDV`].join('\n'),
    r.conseils.length ? `Pour avancer cette semaine\n${r.conseils.slice(0, 4).map((c) => `• ${c.texte}`).join('\n')}` : null,
  ].filter(Boolean).join('\n\n');
  return prevenir(`Bilan de la semaine : ${plur(n.reponses + n.demandes, 'contact')}, ${n.rdv} RDV`, texte, { page: 'results' });
}
