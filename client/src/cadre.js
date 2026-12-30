// Une page s'affiche seule à l'écran (version simple) ou dans un panneau de la tour. Dans un panneau, c'est lui qui défile,
// et c'est sa largeur qui compte. Les styles suivent la même règle : voir « petitsEcrans » dans vite.config.js.
const corps = () => document.querySelector('.panneau-corps');
export const largeur = () => document.querySelector('.panneau')?.clientWidth || innerWidth;
export const defilement = () => corps()?.scrollTop ?? scrollY;
export const defilerA = (y) => (corps() || window).scrollTo(0, y);
