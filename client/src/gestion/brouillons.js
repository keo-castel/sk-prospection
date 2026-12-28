// Devis en cours de saisie, gardés sur cet appareil : on les retrouve si on change de rubrique ou si la page se ferme.
// { [clé]: { d: contenu du devis, le: date, ouvert: l'éditeur était-il à l'écran } }
const CLE = 'gestion-devis-saisie';
export const lireBrouillons = () => { try { return JSON.parse(localStorage.getItem(CLE)) || {}; } catch { return {}; } };
const ecrire = (b) => { try { localStorage.setItem(CLE, JSON.stringify(b)); } catch { /* stockage plein ou interdit : on continue sans */ } };
export const garderBrouillon = (cle, d, ouvert = true) => ecrire({ ...lireBrouillons(), [cle]: { d, le: new Date().toISOString(), ouvert } });
export const effacerBrouillon = (cle) => { const { [cle]: _, ...reste } = lireBrouillons(); ecrire(reste); };
export const nouvelleCle = () => `n${Date.now()}`;
