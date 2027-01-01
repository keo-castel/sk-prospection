// Lecture du HTML d'un site inconnu sans se laisser bloquer : une page piégée (dizaines de milliers de balises
// imbriquées, mises en forme qui se multiplient) figeait le serveur pendant des minutes. La page est refusée dès que
// l'arbre dépasse ce qu'un vrai site contient, et tout le travail sur une page a une durée maximale.
import vm from 'node:vm';

// Le lecteur de pages pèse plus d'une centaine de fichiers : chargé à la première page lue, pas à chaque réveil du
// serveur. À appeler avant lireHtml.
let cheerio = null; let adapter = null;
export async function preparerLecture() {
  if (!cheerio) { const [c, a] = await Promise.all([import('cheerio'), import('parse5-htmlparser2-tree-adapter')]); adapter = a.adapter; cheerio = c; }
}

export const PROFONDEUR_MAX = 512; // la limite de Chrome
export const NOEUDS_MAX = 150_000;
export const DUREE_MAX = 6000;

const refus = (message) => Object.assign(new Error(message), { page_refusee: true });
const TROP_PROFOND = 'Page trop imbriquée pour être lue';
const TROP_GRAND = 'Page trop chargée pour être lue';

// L'analyseur annonce chaque balise ouverte, fermée ou créée : on compte au fur et à mesure, et on s'arrête aussitôt.
function adaptateurBorne() {
  let ouvertes = 0; let noeuds = 0;
  const compter = () => { noeuds += 1; if (noeuds > NOEUDS_MAX) throw refus(TROP_GRAND); };
  return {
    ...adapter,
    createElement(...a) { compter(); return adapter.createElement(...a); },
    createCommentNode(...a) { compter(); return adapter.createCommentNode(...a); },
    onItemPush() { ouvertes += 1; if (ouvertes > PROFONDEUR_MAX) throw refus(TROP_PROFOND); },
    onItemPop() { ouvertes -= 1; },
  };
}

// Parcours sans récursion. entrer(noeud) renvoie false pour ne pas descendre ; sortir(noeud) après ses enfants.
export function parcourir(racine, entrer, sortir = () => {}) {
  const pile = [{ noeud: racine, i: -1 }];
  while (pile.length) {
    const c = pile[pile.length - 1];
    if (c.i < 0) { c.i = 0; if (entrer(c.noeud, pile.length) === false) { pile.pop(); continue; } }
    const enfant = c.noeud.children?.[c.i];
    if (enfant) { c.i += 1; pile.push({ noeud: enfant, i: -1 }); } else { sortir(c.noeud); pile.pop(); }
  }
}

export function lireHtml(html) {
  if (!cheerio) throw new Error('Lecteur de pages pas encore chargé (preparerLecture)');
  const $ = cheerio.load(html || '', { treeAdapter: adaptateurBorne() });
  // Des balises mal fermées peuvent être déplacées après coup : la profondeur réelle est revérifiée.
  parcourir($.root()[0], (_, profondeur) => { if (profondeur > PROFONDEUR_MAX + 2) throw refus(TROP_PROFOND); });
  return $;
}

// Exécute un calcul (analyse, recherches dans le texte) avec un temps maximal : au-delà, il est interrompu net.
const bac = vm.createContext({ calcul: null });
const lancer = new vm.Script('calcul()');
export function borne(calcul, duree = DUREE_MAX) {
  const avant = bac.calcul;
  bac.calcul = calcul;
  try {
    return lancer.runInContext(bac, { timeout: duree });
  } catch (err) {
    if (err?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw refus('Page trop longue à analyser');
    throw err;
  } finally {
    bac.calcul = avant;
  }
}
