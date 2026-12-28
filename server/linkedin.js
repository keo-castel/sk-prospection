// LinkedIn (semi-automatique) : qui inviter, dans quel ordre, et quels profils vérifier avant de cliquer.
// Le QG ne touche jamais au compte LinkedIn : il prépare la liste, Kéo envoie les invitations à la main.
import * as db from './db.js';
import { secteurById } from './sectors.js';
import { temperature } from './rules.js';
import { lienLinkedin, profilLinkedin } from '../partage/liens.js';

const CHALEUR = { chaud: 0, tiede: 1, froid: 2 };

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z]/g, '');

// Ordre de priorité : une entreprise qui a déjà reçu notre e-mail reconnaît le nom (l'invitation renforce le contact),
// puis celles qu'on va appeler, puis celles dont le message attend son tour, enfin celles qu'on ne peut joindre que
// par LinkedIn. Les autres fiches écartées ne sont pas des cibles.
const RANG = { envoye: 0, relance: 0, a_appeler: 1, approuve: 2, a_valider: 2 };
const LINKEDIN_SEULEMENT = /LinkedIn seulement/i;
export function rangLinkedin(p) {
  if (p.statut in RANG) return RANG[p.statut];
  if (p.statut === 'ecarte') return LINKEDIN_SEULEMENT.test(p.raison_ecart || '') ? 3 : null;
  return 4;
}

// Profil à vérifier : le nom de famille du dirigeant n'apparaît pas dans l'adresse du profil (« /in/xk42 »),
// ou l'adresse n'est pas celle d'un profil. Les accents encodés (« br%C3%A9ville ») sont décodés avant de comparer.
export function profilDouteux(p) {
  const url = profilLinkedin(p.linkedin_url) || '';
  const m = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
  if (!m) return true;
  let slug = m[1];
  try { slug = decodeURIComponent(slug); } catch { /* adresse mal encodée : on compare telle quelle */ }
  slug = norm(slug);
  const parties = String(p.dirigeant?.nom || '').split(/[\s-]+/).map(norm).filter((x) => x.length >= 3);
  if (!parties.length) return true;
  return !parties.some((x) => slug.includes(x));
}

// Ce que fait l'entreprise, en une phrase : la description de son propre site, à défaut son titre, à défaut le secteur.
// Rien d'inventé : si le site ne dit rien, on s'en tient au secteur et à la taille déclarés à l'annuaire.
const propre = (t) => String(t || '').replace(/\s+/g, ' ').replace(/([a-zà-ÿ])([A-ZÀ-Ý][a-zà-ÿ])/g, '$1 $2').trim();
function couper(t, max = 170) {
  if (t.length <= max) return t;
  const phrase = t.slice(0, max).match(/^(.{60,}?[.!?])\s/);
  if (phrase) return phrase[1];
  return `${t.slice(0, max).replace(/\s+\S*$/, '')}…`;
}
export function resumeActivite(p) {
  const secteur = secteurById(p.secteur)?.label;
  const desc = propre(p.apercu_desc);
  const titre = propre(p.apercu_h1) || propre(p.apercu_titre);
  const texte = desc.length >= 40 ? desc : titre.length >= 15 ? titre : '';
  const taille = p.effectif_label ? ` · ${p.effectif_label}` : '';
  return texte ? couper(texte) + taille : `${secteur || 'Activité non précisée'}${taille}`;
}

// Chances que le profil soit le bon et qu'il soit actif. Le QG ne visite jamais LinkedIn : il s'appuie sur ce qu'il
// sait de l'entreprise. Une entreprise qui affiche sa page LinkedIn sur son site s'en sert ; une équipe d'au moins
// 10 personnes a plus souvent un dirigeant présent sur LinkedIn qu'un artisan seul.
const EFFECTIF_MIN = { '10 à 19 salariés': 10, '20 à 49 salariés': 20, '50 à 99 salariés': 50, '100 à 199 salariés': 100, '200 à 249 salariés': 200, '250 à 499 salariés': 250 };
// Près de Vernon et d'Elbeuf : « on est voisins » est le meilleur argument d'une invitation.
const PROCHES = { 27: 'Eure', 76: 'Seine-Maritime' };
const dep = (p) => String(p.departement || p.code_postal || '').slice(0, 2);
export function signauxLinkedin(p) {
  const signaux = [];
  if (/\/company\//i.test(lienLinkedin(p.apercu_linkedin) || '')) signaux.push('Page LinkedIn affichée sur son site');
  if (PROCHES[dep(p)]) signaux.push(`Près de chez vous (${PROCHES[dep(p)]})`);
  if (EFFECTIF_MIN[p.effectif_label]) signaux.push(`Équipe de ${p.effectif_label.replace(' salariés', '')} personnes`);
  return signaux;
}

// Profils à inviter, dans l'ordre : profils sûrs avant les douteux, puis les chauds, les tièdes et les froids ; à chaleur
// égale, ceux qui ont le plus de chances d'être actifs, puis la priorité (déjà contactés par e-mail d'abord) et enfin le score.
export async function aInviter({ limit = 100 } = {}) {
  const fiches = await db.listProspects({ linkedin_statut: 'a_inviter', statut: db.STATUTS.filter((x) => !['stop', 'refuse', 'signe', 'erreur'].includes(x)), order: 'score', light: true, limit: 1000 });
  return fiches
    .map((p) => ({ ...p, linkedin_rang: rangLinkedin(p), linkedin_douteux: profilDouteux(p), linkedin_signaux: signauxLinkedin(p), activite: resumeActivite(p) }))
    .filter((p) => p.linkedin_rang !== null)
    .sort((a, b) => (a.linkedin_douteux ? 1 : 0) - (b.linkedin_douteux ? 1 : 0) || CHALEUR[temperature(a.score || 0)] - CHALEUR[temperature(b.score || 0)] || b.linkedin_signaux.length - a.linkedin_signaux.length || a.linkedin_rang - b.linkedin_rang || (b.score || 0) - (a.score || 0))
    .slice(0, limit);
}

// Pour le résumé du soir : combien d'invitations restent à faire aujourd'hui.
export async function resteDuJour(objectif) {
  const [cibles, invites] = await Promise.all([aInviter({ limit: 1000 }), db.listProspects({ linkedin_statut: 'invite', light: true, limit: 300 })]);
  const jour = new Date().toISOString().slice(0, 10);
  const faites = invites.filter((p) => (p.linkedin_invite_at || '').startsWith(jour)).length;
  return { cibles: cibles.length, faites, reste: Math.min(cibles.length, Math.max(0, (+objectif || 0) - faites)) };
}
