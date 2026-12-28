// Ce qui marche, et ce qui ne marche pas : de l'e-mail parti au devis signé, par secteur, par constat, par type d'adresse
// et par heure d'appel. Aucun appel à l'IA. Rien n'est conclu sur trop peu d'envois : comparer 3 réponses à 2 ne dit rien.
import * as db from './db.js';
import { SECTEURS } from './sectors.js';
import { BESOINS } from './rules.js';
import { FREE_MAIL } from './adresses.js';
import { localParts, instant, lundiDe } from './calendrier.js';
import { prevenir as prevenirEquipe } from './prevenir.js';
import { emailCap } from './autopilot.js';

export const MINI = 40; // e-mails partis avant de comparer un groupe aux autres
const MINI_APPELS = 20;
const AVANCEE = { rdv: 1, devis: 2, signe: 3 };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const plur = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

const vide = () => ({ partis: 0, revenus: 0, reponses: 0, ouverts: 0, rdv: 0, devis: 0, signes: 0 });
function compter(c, p) {
  c.partis++;
  if (p.bounce || p.rebond_corrige) c.revenus++;
  if (p.a_repondu) c.reponses++;
  if (p.apercu?.premiere_vue) c.ouverts++;
  const a = AVANCEE[p.statut] || (p.rdv_le ? 1 : 0);
  if (a >= 1) c.rdv++;
  if (a >= 2) c.devis++;
  if (a >= 3) c.signes++;
  return c;
}
const GENERIQUE = /^(contact|info|infos|accueil|bonjour|hello|commercial|secretariat|administration|admin|agence|direction|devis|sav|service|gestion|compta|mairie|office|bureau)\b/i;
const typeAdresse = (e) => (!e ? 'Sans e-mail' : FREE_MAIL.test(e) ? 'Gmail, Orange…' : GENERIQUE.test(e) ? 'contact@, info@…' : 'Adresse personnelle');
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
export function analyser(list, { now = new Date(), cap = 20, approuves = 0, aAppeler = 0 } = {}) {
  // Une demande venue du site n'est pas un résultat de prospection.
  const partis = list.filter((p) => p.date_envoi && p.source !== 'site');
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

  // ---------- Conseils : des règles simples, avec le chiffre qui les justifie ----------
  const conseils = [];
  const dire = (texte, page = null) => conseils.push({ texte, page });
  if (aAppeler >= 10 && appels.total < aAppeler) dire(`${plur(aAppeler, 'entreprise')} ${aAppeler > 1 ? 'attendent' : 'attend'} un appel et ${appels.total ? `seulement ${plur(appels.total, 'appel')} ${appels.total > 1 ? 'ont été notés' : 'a été noté'}` : "aucun appel n'a encore été noté"}. Dix appels par jour ouvré, c'est ce qui peut rapporter le plus vite.`, 'calls');
  if (total.partis >= 20 && pct(total.revenus, total.partis) > 5) dire(`${pct(total.revenus, total.partis)} % des e-mails sont revenus. Au-delà de 5 %, les autres finissent plus souvent dans les indésirables.`, 'autopilot');
  if (base.partis >= 100 && base.reponses < base.partis / 100) dire(`Moins d'une réponse pour cent e-mails (${base.reponses} sur ${base.partis}). L'e-mail seul ne suffira pas : appelle ceux qui n'ont pas répondu, l'aperçu en main.`, 'calls');
  for (const c of criteres) {
    if (c.id === 'jour') continue;
    const bon = c.lignes.find((l) => l.assez && l.reponses >= 3 && l.taux >= 2 * pct(base.reponses - l.reponses, base.partis - l.partis) && l.nom !== 'Autre');
    if (bon) dire(`${c.label} : « ${bon.nom} » répond nettement mieux que le reste (${bon.reponses} réponses pour ${bon.partis} e-mails).${c.id === 'secteur' ? ' Mets ce secteur en premier dans la chasse.' : ''}`, c.id === 'secteur' ? 'hunt' : null);
  }
  const joignable = appels.creneaux.filter((c) => c.total >= MINI_APPELS).sort((a, b) => pct(b.joints, b.total) - pct(a.joints, a.total));
  if (joignable.length > 1 && pct(joignable[0].joints, joignable[0].total) >= 1.3 * pct(joignable.at(-1).joints, joignable.at(-1).total)) dire(`On joint mieux les gens ici : ${joignable[0].nom.toLowerCase()}, ${pct(joignable[0].joints, joignable[0].total)} % des appels.`, 'calls');
  if (approuves && approuves <= cap * 2) dire(`Il reste ${plur(approuves, 'message')} prêt${approuves > 1 ? 's' : ''} : moins de trois jours d'envois. Lance une chasse.`, 'hunt');
  if (!approuves && total.partis) dire("Plus aucun message prêt à partir : lance une chasse ou valide ceux qui attendent.", 'hunt');
  if (base.partis < MINI * 2) dire(`Encore trop peu d'e-mails jugés (${base.partis}) pour comparer les secteurs. Les comparaisons s'allumeront toutes seules à partir de ${MINI} e-mails par groupe.`);

  return {
    total: { ...total, taux: pct(total.reponses, total.partis), taux_revenus: pct(total.revenus, total.partis) },
    semaines: [...semaines].sort(([a], [b]) => b.localeCompare(a)).slice(0, 8).map(([lundi, c]) => ({ lundi, ...c, taux: pct(c.reponses, c.partis) })),
    demandes: list.filter((p) => p.demande_site).length,
    appels, criteres, conseils, mini: MINI,
  };
}

const STATUTS = ['envoye', 'relance', 'repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop', 'erreur', 'a_appeler', 'ecarte'];
const fiches = () => db.listProspects({ statut: STATUTS, light: true, limit: 5000 });
async function calculer(list, now) {
  const [s, approuves, aAppeler] = await Promise.all([db.settings(), db.countProspects({ statut: 'approuve' }), db.countProspects({ statut: 'a_appeler' })]);
  return analyser(list, { now, cap: await emailCap(s), approuves, aAppeler });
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
  if (!r.total.partis && !r.appels.total) return false;
  // Du lundi précédent à ce lundi.
  const fin = instant(lundiDe(localParts(now).ymd), 0);
  const depuis = new Date(fin - 7 * 86400_000);
  const dans = (d) => d && new Date(d) >= depuis && new Date(d) < fin;
  const n = {
    partis: list.filter((p) => dans(p.date_envoi)).length, reponses: list.filter((p) => dans(p.date_reponse)).length,
    demandes: list.filter((p) => dans(p.demande_site?.date)).length, ouverts: list.filter((p) => dans(p.apercu?.premiere_vue)).length,
    appels: list.reduce((a, p) => a + (p.appels || []).filter((x) => dans(x.date)).length, 0),
    rdv: list.reduce((a, p) => a + (p.appels || []).filter((x) => dans(x.date) && x.resultat === 'rdv').length, 0),
  };
  const texte = [
    'La semaine écoulée',
    [`• ${plur(n.partis, 'premier e-mail').replace(/premier e-mails/, 'premiers e-mails')} parti${n.partis > 1 ? 's' : ''}, ${plur(n.reponses, 'réponse')}`, `• ${plur(n.ouverts, 'aperçu')} ouvert${n.ouverts > 1 ? 's' : ''}, ${plur(n.demandes, 'demande')} depuis le site`, `• ${plur(n.appels, 'appel')}, ${n.rdv} RDV`].join('\n'),
    r.conseils.length ? `Pour avancer cette semaine\n${r.conseils.slice(0, 4).map((c) => `• ${c.texte}`).join('\n')}` : null,
  ].filter(Boolean).join('\n\n');
  return prevenir(`Bilan de la semaine : ${plur(n.reponses + n.demandes, 'contact')}, ${n.rdv} RDV`, texte, { page: 'results' });
}
