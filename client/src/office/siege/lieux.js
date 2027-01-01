// Le siège en images calculées : ses quinze niveaux, qui y travaille, les pages du QG qui vont avec, et les pièces que
// l'on visite à 360°.

export const ETAGES = [
  { nom: 'Rez-de-chaussée', court: '0', titre: "L'accueil", agents: ['standardiste'], piece: 'hall' },
  { nom: '1er étage', court: '1', titre: 'La cafétéria', texte: "Pour tout l'immeuble." },
  { nom: '2e étage', court: '2', titre: 'SM Agency', texte: "L'équipe de Sadika, locataire." },
  { nom: '3e étage', court: '3', titre: 'Le studio de SM Agency', texte: 'Les plateaux photo et vidéo.' },
  { nom: '4e étage', court: '4', titre: 'Les astronomes', texte: 'Entre écrans et calculs.' },
  { nom: '5e étage', court: '5', titre: 'La salle des cartes', texte: 'Les cartes du ciel des astronomes.' },
  { nom: '6e étage', court: '6', titre: 'La détente des locataires', texte: 'Canapés, baby-foot et coin cuisine.' },
  { nom: '7e étage', court: '7', titre: 'Un étage libre', texte: 'De la place pour la suite.' },
  { nom: '8e étage', court: '8', titre: 'Un étage libre', texte: 'De la place pour la suite.' },
  { nom: '9e étage', court: '9', titre: 'La détente de SK', texte: 'Le salon, le baby-foot et la salle de prière.' },
  { nom: '10e étage', court: '10', titre: 'La prospection', agents: ['chasseur', 'enqueteur', 'auditeur', 'linkedin', 'analyste'], piece: 'equipe' },
  { nom: '11e étage', court: '11', titre: "L'atelier", agents: ['developpeur', 'redacteur', 'scribe', 'communication'], piece: 'atelier' },
  { nom: '12e étage', court: '12', titre: 'Les clients et les envois', agents: ['validateur', 'facteur', 'comptes', 'briefeur', 'financier'], piece: 'clients' },
  { nom: '13e étage', court: '13', titre: 'La direction', agents: ['superviseur'], piece: 'direction' },
  { nom: 'Le toit', court: 'toit', titre: 'La terrasse des clients', texte: "C'est ici que l'on reçoit les clients.", piece: 'terrasse' },
];

// Chaque page du QG a sa place dans l'immeuble : la pièce, et la personne ou l'objet sur qui l'on clique pour l'ouvrir.
export const PLACE = {
  tracker: ['hall', 'standardiste'], calls: ['hall', 'standardiste'],
  hunt: ['equipe', 'chasseur'], visits: ['equipe', 'chasseur'], linkedin: ['equipe', 'linkedin'], marche: ['equipe', 'analyste'], results: ['equipe', 'ecran'],
  projets: ['atelier', 'developpeur'], com: ['studio', 'communication'],
  review: ['clients', 'validateur'], autopilot: ['clients', 'facteur'], comptes: ['clients', 'comptes'], gestion: ['clients', 'financier'],
  jour: ['direction', 'Kéo'], settings: ['direction', 'Kéo'], ines: ['direction', 'superviseur'], office: ['direction', 'superviseur'],
  appels: ['terrasse', 'table'], closing: ['terrasse', 'table'],
};
// Ce que chacun ouvre quand on clique dessus. Une page peut s'ouvrir chez plusieurs personnes : elles y travaillent toutes.
export const PAGES_DE = {
  standardiste: ['tracker', 'calls'],
  chasseur: ['hunt', 'visits'], enqueteur: ['hunt'], auditeur: ['hunt'], linkedin: ['linkedin'], analyste: ['marche', 'results'], ecran: ['results'],
  developpeur: ['projets'], redacteur: ['review'], scribe: ['appels'], communication: ['com'],
  validateur: ['review'], facteur: ['autopilot'], comptes: ['comptes'], briefeur: ['appels', 'closing'], financier: ['gestion', 'comptes'],
  superviseur: ['ines', 'office', 'results'], Kéo: ['jour', 'gestion', 'settings'], Samba: ['jour', 'gestion', 'settings'],
  table: ['appels', 'closing'],
};
// Ceux qui ne sont pas dans l'équipe des agents : les fondateurs, et les objets.
const DIRECTION = { nom: 'Kéo et Samba', role: 'Votre bureau : ce qui vous attend, la gestion et les réglages', tetes: ['Kéo', 'Samba'] };
export const AUTRES = {
  Kéo: { ...DIRECTION, court: 'Kéo' }, Samba: { ...DIRECTION, court: 'Samba' },
  annuaire: { nom: "L'annuaire", court: 'Annuaire', role: "Toutes les pages, étage par étage", tetes: [] },
  ecran: { nom: 'Le grand écran', court: 'Les résultats', role: 'Ce qui marche dans la prospection', tetes: [] },
  table: { nom: 'La table des rendez-vous', court: 'Les rendez-vous', role: 'Hugo les prépare, Mei les retranscrit', tetes: ['briefeur', 'scribe'] },
};
export const etageDe = (id) => ETAGES.findIndex((e) => e.agents?.includes(id));

// cam : position de l'appareil (mètres), cap : direction du centre de l'image (degrés), vue : regard à l'arrivée
// [droite, haut], gens : [agent ou prénom, x, y, hauteur de la tête]. Les cotes sont celles de la maquette.
// objets : [nom, droite, haut, demi-largeur, demi-hauteur], en degrés dans l'image : un clic dessus ouvre ses pages.
export const PIECES = {
  hall: { etage: 0, bouton: 'Accueil', cam: [0.6, -2.3, 1.8], cap: 0, vue: [0, -2], gens: [['standardiste', 0.91, 2.95, 1.98]], objets: [['annuaire', -77, 3, 5, 18]] },
  equipe: { etage: 10, bouton: 'Prospection', cam: [-5.6, -2.8, 40.7], cap: 120, vue: [8, -6], gens: [
    ['linkedin', -2.52, -4.95, 40.55], ['auditeur', -4.64, -7.36, 40.53], ['analyste', -9.34, -4.54, 40.64], ['chasseur', -11.09, -6.66, 40.58], ['enqueteur', -8.88, -6.82, 40.62]], objets: [['ecran', 154.6, 1, 9, 8]] },
  atelier: { etage: 11, bouton: 'Atelier', cam: [-2.6, -6.3, 44.35], cap: -37, vue: [2, -4], gens: [
    ['developpeur', -0.72, -3.75, 44.66], ['scribe', -9.1, -4.45, 44.08], ['redacteur', -10.94, -6.52, 44.14]] },
  studio: { etage: 11, bouton: 'Studio', titre: 'Le studio de Zoé', cam: [0.5, -0.7, 44.2], cap: 95, vue: [80, -5], gens: [['communication', 0.25, 2.85, 44.28]] },
  clients: { etage: 12, bouton: 'Clients', cam: [3.1, -2.35, 47.95], cap: 105, vue: [62, -4], gens: [
    ['validateur', 0.5, 1.8, 48.02], ['facteur', -1, 2.2, 47.98], ['comptes', 6, 1, 47.98], ['briefeur', 11.2, 7.9, 47.65], ['financier', -10.6, -5.7, 47.7]] },
  direction: { etage: 13, bouton: 'Direction', cam: [-4.1, -3.9, 51.5], cap: 180, vue: [37, -5], tel: [6, -5], gens: [
    ['superviseur', 7.69, -6.12, 51.74], ['Kéo', -6.86, -5.02, 51.42], ['Samba', -4.53, -7.6, 51.86]] },
  terrasse: { etage: 14, bouton: 'Terrasse', cam: [-2.7, -6.3, 55.25], cap: 0, vue: [58, 0], tel: [79, -3], gens: [], objets: [['table', 81, 0, 9, 11]] },
};
export const ORDRE = ['hall', 'equipe', 'atelier', 'studio', 'clients', 'direction', 'terrasse'];
export const presents = (piece) => [...PIECES[piece].gens, ...(PIECES[piece].objets || [])].map(([id]) => id);
export const pieceDe = (qui) => ORDRE.find((p) => presents(p).includes(qui)) || null;
// Les pages d'un étage, chacune à sa place principale seulement.
export const pagesDeLEtage = (etage) => Object.keys(PLACE).filter((p) => PIECES[PLACE[p][0]].etage === etage);

// Où s'ouvre une page : on reste dans la pièce où l'on est si quelqu'un y travaille dessus (la personne cliquée d'abord),
// sinon on va à sa place.
export function trouver(page, piece = null, qui = null) {
  const ici = piece ? presents(piece).filter((id) => PAGES_DE[id]?.includes(page)) : [];
  if (ici.includes(qui)) return [piece, qui];
  if (PLACE[page]?.[0] === piece || !ici.length) return PLACE[page] || null;
  return [piece, ici[0]];
}

// Où regarder, dans l'image, pour voir quelqu'un : [droite, haut] en degrés depuis le centre de l'image.
export function direction(piece, [, x, y, z]) {
  const [cx, cy, cz] = piece.cam;
  const l = piece.cap + 90 - (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  return [((l + 540) % 360) - 180, (Math.atan2(z + 0.12 - cz, Math.hypot(x - cx, y - cy)) * 180) / Math.PI];
}

// Portraits : une seule planche de six colonnes, dans l'ordre de l'équipe, puis les fondateurs.
const RANGS = ['chasseur', 'enqueteur', 'auditeur', 'linkedin', 'redacteur', 'validateur', 'facteur', 'superviseur', 'analyste', 'developpeur', 'financier', 'briefeur', 'scribe', 'comptes', 'communication', 'standardiste', 'Kéo', 'Samba'];
export const portrait = (id) => { const i = RANGS.indexOf(id); return i < 0 ? null : { backgroundPosition: `${(i % 6) * 20}% ${Math.floor(i / 6) * 50}%` }; };
