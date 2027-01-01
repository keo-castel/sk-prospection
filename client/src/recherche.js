// Chercher dans tout le QG : une page (par son nom ou par ce que l'on y fait), quelqu'un de l'équipe, une entreprise.
import { TEAM } from './office/team.js';
import { pageDuQG, toutesLesPages } from './rubriques.js';

// Ce que l'on tape quand on ne connaît pas le nom de la page.
const MOTS = {
  gestion: 'clients devis factures facture abonnements argent', tracker: 'réponses conversations prospects fiches entreprises', calls: 'appels téléphone appeler rappels',
  review: 'valider messages relire e-mails', autopilot: 'envois e-mails relances automatique', hunt: 'chasse trouver prospects recherche', visits: 'visites tournée porte à porte',
  linkedin: 'invitations réseau', results: 'chiffres statistiques', appels: 'rdv rendez-vous comptes rendus briefs', comptes: 'analyse clients', closing: 'arguments objections vendre',
  projets: 'cahier des charges sites livraison', com: 'communication posts réseaux', marche: 'étude de marché secteurs', jour: 'à faire accueil aujourd\'hui', ines: 'questions superviseure',
  office: 'bureau équipe journal', settings: 'réglages budget ia coût signature',
};
export const plat = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim();

// 3 : commence par ce qui est tapé ; 2 : un de ses mots commence ainsi ; 1 : contient (trois lettres au moins) ; 0 : rien à voir.
export function note(texte, q) {
  const t = plat(texte);
  return !q ? 0 : t.startsWith(q) ? 3 : ` ${t}`.includes(` ${q}`) ? 2 : q.length > 2 && t.includes(q) ? 1 : 0;
}
const trier = (L, n) => L.filter((x) => x.note > 0).sort((a, b) => b.note - a.note).slice(0, n);

export const chercherPages = (texte, tour = true) => {
  const q = plat(texte);
  return trier(toutesLesPages().filter((id) => id !== (tour ? 'home' : 'jour')).map((id) => ({ id, label: pageDuQG(id).label, note: Math.max(note(pageDuQG(id).label, q) * 2, note(MOTS[id], q) >= 2 ? 1 : 0) })), 5);
};
export const chercherGens = (texte) => { const q = plat(texte); return trier(TEAM.map((a) => ({ ...a, note: Math.max(note(a.nom, q) >= 2 ? 6 : 0, q.length > 2 && note(a.role, q) >= 2 ? 1 : 0) })), 3); };
// Les entreprises renvoyées par le serveur : celles dont le nom commence ainsi d'abord.
export const classer = (liste, texte) => { const q = plat(texte); return liste.map((p) => ({ ...p, note: note(p.nom, q) })).sort((a, b) => b.note - a.note); };
