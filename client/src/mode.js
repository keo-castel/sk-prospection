// Le QG a deux affichages : la tour, et la version simple (les menus d'avant, sans images). La tour est proposée d'office ;
// la version simple la remplace toute seule quand l'appareil est trop juste, quand la tour rame ou quand elle plante.
// Le choix fait à la main l'emporte toujours. Tout est retenu sur l'appareil, pas sur le compte.
import { useCallback, useState } from 'react';

const CHOIX = 'qg-mode'; // 'tour' ou 'simple', choisi à la main
const SECOURS = 'qg-secours'; // pourquoi la version simple a pris le relais
const ESSAI = 'qg-tour-essai'; // heure d'un démarrage de la tour, effacée dès qu'elle tourne bien

const lire = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const ecrire = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* navigation privée */ } };

export const RAISONS = {
  '3d': "cet appareil n'affiche pas la 3D",
  faible: 'cet appareil est un peu juste pour la tour',
  donnees: "ton appareil est réglé pour économiser les données",
  lent: 'la tour ramait sur cet appareil',
  bug: 'la tour a eu un souci sur cet appareil',
  reseau: "la tour ne s'est pas chargée",
};
// Un fichier de la tour introuvable (connexion coupée, ou nouvelle version mise en ligne entre-temps) n'est pas une panne
// de l'appareil : recharger suffit, et la tour reste proposée la fois d'après.
export const panne = (erreur) => (/dynamically imported module|importing a module script|unable to preload/i.test(erreur?.message || '') ? 'reseau' : 'bug');

// La carte graphique répond-elle ? Un rendu fait par le processeur seul est trop lent pour la visite.
function graphique() {
  try {
    const g = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!g) return false;
    const i = g.getExtension('WEBGL_debug_renderer_info');
    const nom = String(g.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    g.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|software|basic render/i.test(nom);
  } catch { return false; }
}
// Ce qui empêche la tour de bien tourner ici, ou null.
export function empechement({ memoire = navigator.deviceMemory, coeurs = navigator.hardwareConcurrency, economie = navigator.connection?.saveData, carte = graphique } = {}) {
  if (economie) return 'donnees';
  if (memoire <= 2 || coeurs <= 2) return 'faible';
  return carte() ? null : '3d';
}

// Décision au démarrage. Un essai jamais effacé veut dire que l'onglet a planté la dernière fois (les dix premières
// secondes sont ignorées : la tour est peut-être en train de s'ouvrir dans un autre onglet).
export function decider({ choix, secours, essai, maintenant, empeche }) {
  if (secours) return { tour: false, raison: secours };
  if (essai && maintenant - essai > 10_000) return { tour: false, raison: 'bug', retenir: true };
  if (choix) return { tour: choix === 'tour', raison: null };
  const raison = empeche();
  return { tour: !raison, raison };
}

export function useMode() {
  const [mode, setMode] = useState(() => {
    const d = decider({ choix: lire(CHOIX), secours: lire(SECOURS), essai: +lire(ESSAI), maintenant: Date.now(), empeche: empechement });
    if (d.retenir) { ecrire(SECOURS, d.raison); ecrire(ESSAI, null); }
    return d;
  });
  const choisir = useCallback((tour) => { ecrire(CHOIX, tour ? 'tour' : 'simple'); ecrire(SECOURS, null); ecrire(ESSAI, null); setMode({ tour, raison: null }); }, []);
  const relais = useCallback((raison) => { ecrire(SECOURS, raison === 'reseau' ? null : raison); ecrire(ESSAI, null); setMode({ tour: false, raison }); }, []);
  return { ...mode, choisir, relais };
}
// La tour a-t-elle été demandée à la main ? Alors on propose la version simple au lieu de l'imposer.
export const tourVoulue = () => lire(CHOIX) === 'tour';

// À appeler avant un moment lourd (ouverture de la tour, d'une pièce) : la marque reste seulement si l'onglet plante.
export function surveiller(ms = 8000) {
  ecrire(ESSAI, String(Date.now()));
  const fin = () => { clearTimeout(t); ecrire(ESSAI, null); removeEventListener('pagehide', fin); document.removeEventListener('visibilitychange', cache); };
  const cache = () => { if (document.hidden) fin(); };
  const t = setTimeout(fin, ms);
  addEventListener('pagehide', fin); document.addEventListener('visibilitychange', cache);
  return fin;
}

// Durée d'une image à l'écran, en millisecondes : la valeur du milieu sur deux secondes. Null si l'onglet est passé derrière.
export function mesurer(ms = 2000) {
  return new Promise((ok) => {
    const L = []; const t0 = performance.now(); let avant = t0;
    const tic = (t) => {
      if (document.hidden) { ok(null); return; }
      L.push(t - avant); avant = t;
      if (t - t0 < ms) requestAnimationFrame(tic); else ok(L.sort((a, b) => a - b)[L.length >> 1]);
    };
    requestAnimationFrame(tic);
  });
}
