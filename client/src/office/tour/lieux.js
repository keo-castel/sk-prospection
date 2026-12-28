// Où chacun travaille dans la tour, et la traduction des déplacements du « cerveau » du bureau (brain.js, qui
// raisonne sur le plan 2D) en endroits de la tour : poste, bureau d'un collègue, coin café, canapé, ascenseur…
// Sans Three.js : la visite et les tests s'en servent aussi.
// Repère : mètres, x vers la droite, z vers la mer ; cap 0 = tourné vers la mer, 90° = tourné vers la droite.
import { TEAM } from '../team.js';
import { DESKS, SPOTS } from '../villa.js';

const RAD = Math.PI / 180;
// Les cotes de la maquette sont en millimètres au 1/20 (x, y vers le fond, cap en degrés).
const pt = (x, y, cap = 0, plus = {}) => ({ x: x * 0.05, z: -y * 0.05, cap: cap * RAD, ...plus });

export const NIVEAUX = [
  { n: 0, vue: 'accueil', nom: 'Accueil', sol: 0.15, haut: 5.05 },
  { n: 9, vue: 'detente', nom: 'Détente', sol: 35.45, haut: 2.75 },
  { n: 10, vue: 'etage10', nom: 'Étage 10', sol: 39.05, haut: 2.75 },
  { n: 11, vue: 'etage11', nom: 'Étage 11', sol: 42.65, haut: 2.75 },
  { n: 12, vue: 'etage12', nom: 'Étage 12', sol: 46.25, haut: 2.75 },
  { n: 13, vue: 'direction', nom: 'Direction', sol: 49.85, haut: 2.75 },
];
export const PAR_NIVEAU = Object.fromEntries(NIVEAUX.map((e) => [e.n, e]));
export const PAR_VUE = Object.fromEntries(NIVEAUX.map((e) => [e.vue, e]));
export const sol = (n) => PAR_NIVEAU[n].sol;

const assis = { pose: 'assis' };
const debout = { pose: 'debout' };
// Poste de chaque agent, comme dans la maquette.
export const POSTES = {
  chasseur: { niveau: 10, ...pt(-209.7, -114, 90, assis) },
  enqueteur: { niveau: 10, ...pt(-160.3, -114, -90, assis) },
  analyste: { niveau: 10, ...pt(-160.3, -76, -90, assis) },
  auditeur: { niveau: 10, ...pt(-89.7, -114, 90, assis) },
  linkedin: { niveau: 10, ...pt(-40.3, -76, -90, assis) },
  redacteur: { niveau: 11, ...pt(-209.7, -114, 90, assis) },
  scribe: { niveau: 11, ...pt(-160.3, -76, -90, assis) },
  communication: { niveau: 11, ...pt(4, 46, 0, debout) },
  developpeur: { niveau: 11, ...pt(-14.8, -73.2, 0, debout) },
  financier: { niveau: 12, ...pt(-209.7, -114, 90, assis) },
  briefeur: { niveau: 12, ...pt(225.5, 158.7, 0, assis) },
  facteur: { niveau: 12, ...pt(-20, 44, 0, debout) },
  validateur: { niveau: 12, ...pt(10, 36, 0, debout) },
  comptes: { niveau: 12, ...pt(120, 20, 0, debout) },
  superviseur: { niveau: 13, ...pt(158, -112, 0, debout) },
  standardiste: { niveau: 0, ...pt(15, 50, 0, assis) },
};
// Les fondateurs sont chez eux au 13e. Ils ne représentent aucune activité de l'outil : ils sont simplement là.
export const FONDATEURS = [
  { id: 'keo', nom: 'Kéo', niveau: 13, color: '#d8a27d', ...pt(-140, -85, 0, assis) },
  { id: 'samba', nom: 'Samba', niveau: 13, color: '#d8a27d', ...pt(10, -120, 0, debout) },
];

// Fichier de personnage de chaque agent.
export const CORPS = {
  chasseur: 'amine', enqueteur: 'fatou', analyste: 'malik', auditeur: 'kenji', linkedin: 'sofia', redacteur: 'yasmine',
  scribe: 'mei', communication: 'zoe', developpeur: 'karim', financier: 'samir', briefeur: 'hugo', facteur: 'lea',
  validateur: 'moussa', comptes: 'awa', superviseur: 'ines', standardiste: 'nour',
};

// Places assises d'un canapé arrondi (centre du cercle), vers son milieu.
const arrondi = (cx, cy) => [-46, 0, 46].map((a) => pt(cx + Math.sin(a * RAD) * 23, cy + Math.cos(a * RAD) * 23, a === 0 ? 0 : -a, { pose: 'assis', siege: 0.37 }));
// Deux banquettes face à face d'une alcôve adossée au mur de gauche (sens 1) ou de droite (sens -1).
const alcove = (cx, cy, sens) => [pt(cx + sens * 1, cy - 19, 180, { pose: 'assis', siege: 0.43 }), pt(cx + sens * 1, cy + 19, 0, { pose: 'assis', siege: 0.43 })];

const COIN_CAFE = [pt(-20, 176, 180, debout), pt(-32, 174, 180, debout), pt(-6, 174, 180, debout), pt(8, 172, 180, debout)];
const SALLE = [pt(246, 176, 180, debout), pt(206, 176, 180, debout)];
const bureaux = { cafe: COIN_CAFE, tableau: SALLE, canape: arrondi(200, -112), livres: [pt(62, 172, 180, debout), pt(98, 172, 180, debout)], imprimante: [pt(140, 172, 180, debout)], plante: [pt(150, -128, -150, debout), pt(238, -62, 90, debout)], vue: [pt(60, -186, 0, debout), pt(20, -186, 0, debout), pt(100, -186, 0, debout)] };
// Les endroits où l'on va, niveau par niveau.
export const ENDROITS = {
  0: { cafe: [pt(106, 40, 90, debout), pt(106, 4, 90, debout), pt(106, -16, 90, debout)], canape: arrondi(-196, -92), courrier: [pt(24, 8, 180, debout), pt(-8, 8, 180, debout)], tableau: [pt(-68, -34, 180, debout)], vue: [pt(20, -170, 0, debout), pt(-20, -170, 0, debout)], plante: [pt(-126, -138, -140, debout)] },
  9: { cafe: [pt(-20, 170, 180, debout), pt(8, 170, 180, debout), pt(28, 170, 180, debout)], canape: [...arrondi(200, -88), pt(-166, 11, 0, { pose: 'assis', siege: 0.37 }), pt(-154, 65, 180, { pose: 'assis', siege: 0.37 })], babyfoot: [pt(36, -76, 0, debout), pt(36, -132, 180, debout)], vue: [pt(60, -186, 0, debout), pt(110, -186, 0, debout)] },
  10: bureaux,
  11: { ...bureaux, tableau: [pt(28, -60, -30, debout), ...SALLE] },
  12: { ...bureaux, tableau: SALLE.map((p) => ({ ...p, x: p.x - 0.4 })) },
  13: { cafe: [pt(-112, 60, 90, debout), pt(-112, 78, 90, debout), pt(-112, 96, 90, debout)], canape: arrondi(-215, 52), tableau: [pt(112, 160, -90, debout), pt(112, 128, -90, debout)], livres: [pt(64, 22, 180, debout)], plante: [pt(92, -120, 145, debout)], vue: [pt(80, -180, 0, debout), pt(130, -180, 0, debout)] },
};
// La nuit, l'équipe dort à l'étage Détente : alcôves, canapés et poufs. Une place par agent.
const DODO = [
  ...alcove(-263, -10, 1), ...alcove(-263, 42, 1), ...alcove(-263, 94, 1), ...alcove(263, 14, -1),
  ...arrondi(200, -88), pt(-172, 11, 0, { pose: 'assis', siege: 0.37 }), pt(-148, 11, 0, { pose: 'assis', siege: 0.37 }), pt(-172, 65, 180, { pose: 'assis', siege: 0.37 }), pt(-148, 65, 180, { pose: 'assis', siege: 0.37 }), pt(151, -120, 90, { pose: 'assis', siege: 0.37 }),
];
export const NUITS = Object.fromEntries(TEAM.map((a, i) => [a.id, { niveau: 9, ...DODO[i % DODO.length], pose: 'dort' }]));

// Portes des deux ascenseurs vitrés (au fond à gauche) et endroit où l'on attend.
export const ASCENSEURS = [{ x: -12.7, z: -8.7 }, { x: -10.7, z: -8.7 }];
export const PALIER = [{ x: -12.7, z: -7.1 }, { x: -10.7, z: -7.1 }];

// À côté d'un collègue : un peu en retrait, du côté de l'allée.
export function aCote(id) {
  const p = POSTES[id];
  const avant = { x: Math.sin(p.cap), z: Math.cos(p.cap) };
  const recul = p.pose === 'assis' ? -0.75 : 0.95;
  const cote = p.pose === 'assis' ? 0.95 : 0.6;
  const x = p.x + avant.x * recul + avant.z * cote;
  const z = p.z + avant.z * recul - avant.x * cote;
  return { niveau: p.niveau, x, z, cap: Math.atan2(p.x - x, p.z - z), pose: 'debout', chez: id };
}

// ---------- Du plan 2D à la tour ----------
const proche = (p, q, r) => Math.hypot(p.x - q.x, p.y - q.y) <= r;
const UNIQUES = { coffee: 'cafe', whiteboard: 'tableau', printer: 'imprimante', bookshelf: 'livres', plant: 'plante', mailbox: 'courrier', view: 'vue' };

// Que veut dire, dans le bureau, le point où va l'agent ? { quoi, chez }
export function sens(id, but) {
  if (!but || but.at === 'seat') return { quoi: 'poste' };
  if (but.at === 'bed') return { quoi: 'nuit' };
  for (const [autre, [x, y]] of Object.entries(DESKS)) {
    if (proche(but, { x, y: y + (autre === 'superviseur' ? 66 : 54) }, 24)) return autre === id ? { quoi: 'poste' } : { quoi: 'visite', chez: autre };
  }
  if (SPOTS.couch.some((p) => proche(but, p, 4))) return { quoi: 'canape' };
  if (SPOTS.lounger.some((p) => proche(but, p, 4))) return { quoi: 'detente' };
  if (SPOTS.pool.some((p) => proche(but, p, 4))) return { quoi: 'babyfoot' };
  let mieux = 'cafe'; let dm = Infinity;
  for (const [nom, lieu] of Object.entries(UNIQUES)) {
    const d = Math.hypot(but.x - SPOTS[nom].x, but.y - SPOTS[nom].y);
    if (d < dm) { dm = d; mieux = lieu; }
  }
  return { quoi: mieux };
}

// Les endroits possibles pour ce que veut faire l'agent, du plus naturel au moins bon.
export function options(id, { quoi, chez }) {
  const chezMoi = POSTES[id].niveau;
  if (quoi === 'poste') return [POSTES[id]];
  if (quoi === 'nuit') return [NUITS[id]];
  if (quoi === 'visite') return [aCote(chez)];
  const sur = (n, lieu) => (ENDROITS[n]?.[lieu] || []).map((p) => ({ niveau: n, ...p }));
  if (quoi === 'detente') return [...sur(9, 'canape'), ...sur(9, 'vue')];
  if (quoi === 'babyfoot') return [...sur(9, 'babyfoot'), ...sur(9, 'canape')];
  if (quoi === 'courrier') return id === 'standardiste' ? sur(0, 'vue') : sur(0, 'courrier');
  const ici = sur(chezMoi, quoi);
  return ici.length ? ici : sur(12, quoi);
}

// L'icône du bureau, quand l'endroit n'est pas le même que sur le plan (ni piscine ni transats dans la tour).
export const icone = (emote) => ({ '🏊': '⚽', '😎': '😌' }[emote] || emote);
