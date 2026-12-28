// La vie dans la tour : chacun marche jusqu'à sa destination, prend l'ascenseur s'il change d'étage, s'arrête.
// Le « cerveau » (brain.js) décide où aller ; ici on ne fait que s'y rendre, à la vitesse de la tour.
// Sans Three.js : la visite et les tests s'en servent aussi.
import { chemin, pointLibre } from './trajets.js';
import { ASCENSEURS, PALIER, options, sens, sol, NIVEAUX } from './lieux.js';

const MARCHE = 2.6; // m/s
const LEVEE = 9; // m/s : les ascenseurs sont rapides
const PLACES = 4; // personnes par cabine
const PORTES = 0.5; // s d'arrêt à chaque étage
export const ARRET = 2.6; // s passées au moins chez un collègue avant de repartir

const cle = (d) => `${d.quoi}:${d.chez || ''}`;

export function creerVie({ grilles, ids, alea = Math.random }) {
  const gens = Object.fromEntries(ids.map((id) => [id, null]));
  const cabines = ASCENSEURS.map((a, i) => ({ i, x: a.x, z: a.z, y: sol(i ? 10 : 0), arret: 0, bord: [], vers: null }));

  // Première place libre parmi les options (sinon la première, un peu à côté).
  const choisir = (id, d) => {
    const liste = options(id, d);
    const prise = (p) => ids.some((k) => {
      const o = k !== id && gens[k]?.lieu;
      return o && o.niveau === p.niveau && Math.hypot(o.x - p.x, o.z - p.z) < 0.55;
    });
    const libre = liste.find((p) => !prise(p));
    if (libre) return libre;
    const p = liste[Math.floor(alea() * liste.length)];
    const q = pointLibre(grilles, p.niveau, { x: p.x + (alea() - 0.5) * 2.4, z: p.z + (alea() > 0.5 ? 1 : -1) * 0.9 });
    return { ...p, ...q, pose: 'debout', siege: undefined };
  };

  const poser = (id, d) => {
    const lieu = choisir(id, d);
    gens[id] = { id, niveau: lieu.niveau, x: lieu.x, z: lieu.z, y: sol(lieu.niveau), cap: lieu.cap, etat: 'la', lieu, destin: d, file: [], pts: [], depuis: 0, cabine: null, vitesse: 0 };
  };

  // Nouvelle intention du cerveau. Sans animation (premier affichage) : on y est déjà.
  const viser = (id, but, { tout = false } = {}) => {
    const d = sens(id, but);
    const g = gens[id];
    if (!g || tout) { poser(id, d); return; }
    const derniere = g.file.length ? g.file[g.file.length - 1] : g.destin;
    if (cle(derniere) === cle(d)) return;
    g.file.push(d);
    // On garde l'étape en cours et la dernière : pas de retard qui s'accumule.
    if (g.file.length > 2) g.file.splice(0, g.file.length - 2);
  };

  const partir = (g) => {
    g.destin = g.file.shift();
    g.lieu = null;
    g.lieu = choisir(g.id, g.destin);
    if (g.lieu.niveau === g.niveau) { g.etat = 'marche'; g.pts = chemin(grilles, g.niveau, g, g.lieu); g.apres = 'la'; } else {
      const k = Math.hypot(PALIER[0].x - g.x, PALIER[0].z - g.z) < Math.hypot(PALIER[1].x - g.x, PALIER[1].z - g.z) ? 0 : 1;
      g.etat = 'marche'; g.apres = 'attend';
      g.pts = chemin(grilles, g.niveau, g, pointLibre(grilles, g.niveau, { x: PALIER[k].x + (alea() - 0.5) * 1.2, z: PALIER[k].z + alea() * 0.8 }));
    }
  };

  const avancer = (g, dt) => {
    let reste = MARCHE * dt;
    while (reste > 0 && g.pts.length) {
      const p = g.pts[0];
      const dx = p.x - g.x; const dz = p.z - g.z; const d = Math.hypot(dx, dz);
      if (d > 0.01) g.cap = Math.atan2(dx, dz);
      if (d <= reste) { g.x = p.x; g.z = p.z; reste -= d; g.pts.shift(); } else { g.x += (dx / d) * reste; g.z += (dz / d) * reste; reste = 0; }
    }
    return !g.pts.length;
  };

  const etage = (y) => NIVEAUX.reduce((m, e) => (Math.abs(e.sol - y) < Math.abs(m.sol - y) ? e : m)).n;

  const cabine = (c, dt) => {
    if (c.arret > 0) { c.arret -= dt; return; }
    const attendent = ids.map((id) => gens[id]).filter((g) => g?.etat === 'attend');
    const dessus = Math.abs(c.y - sol(etage(c.y))) < 0.01 ? etage(c.y) : null;
    if (dessus !== null && (c.vers === null || c.vers === dessus)) {
      c.vers = null;
      let mouvement = false;
      for (const g of c.bord.filter((q) => q.lieu.niveau === dessus)) {
        c.bord.splice(c.bord.indexOf(g), 1);
        g.niveau = dessus; g.y = sol(dessus); g.cabine = null; g.etat = 'marche'; g.apres = 'la';
        g.pts = [{ x: c.x, z: PALIER[c.i].z }, ...chemin(grilles, dessus, { x: c.x, z: PALIER[c.i].z }, g.lieu)];
        mouvement = true;
      }
      for (const g of attendent.filter((q) => q.niveau === dessus)) {
        if (c.bord.length >= PLACES) break;
        g.etat = 'monte'; g.cabine = c; g.place = c.bord.length; c.bord.push(g);
        g.pts = [{ x: c.x + (g.place % 2 ? 0.32 : -0.32), z: c.z + (g.place > 1 ? 0.3 : -0.3) }];
        mouvement = true;
      }
      if (mouvement) { c.arret = PORTES; return; }
      if (c.bord.some((g) => g.pts.length)) return; // on attend que tout le monde soit entré
    }
    if (c.vers === null) {
      if (c.bord.length) c.vers = c.bord.map((g) => g.lieu.niveau).sort((a, b) => Math.abs(sol(a) - c.y) - Math.abs(sol(b) - c.y))[0];
      else {
        const pris = cabines.filter((o) => o !== c).map((o) => o.vers);
        const appels = attendent.filter((g) => !pris.includes(g.niveau)).sort((a, b) => b.depuis - a.depuis);
        if (appels.length) c.vers = appels[0].niveau;
      }
      if (c.vers === null) return;
    }
    const but = sol(c.vers); const d = but - c.y;
    // Départ et arrivée en douceur.
    const v = Math.min(LEVEE, 1.2 + Math.abs(d) * 1.6);
    c.y = Math.abs(d) <= v * dt ? but : c.y + Math.sign(d) * v * dt;
  };

  const pas = (dt, peutPartir = () => true) => {
    for (const id of ids) {
      const g = gens[id];
      if (!g) continue;
      g.depuis += dt;
      const avant = g.etat;
      if (g.etat === 'la') {
        const presse = ['visite', 'courrier', 'imprimante', 'tableau', 'livres'].includes(g.destin.quoi);
        if (g.file.length && (!presse || g.depuis > ARRET) && peutPartir(id)) partir(g);
      } else if (g.etat === 'marche') {
        if (avancer(g, dt)) { g.etat = g.apres; if (g.etat === 'la') { g.x = g.lieu.x; g.z = g.lieu.z; g.cap = g.lieu.cap; } }
      } else if (g.etat === 'monte') {
        avancer(g, dt);
        g.y = g.cabine.y;
        if (!g.pts.length) g.cap = 0;
      } else if (g.etat === 'attend') g.cap = Math.PI;
      if (g.etat !== avant) g.depuis = 0;
    }
    for (const c of cabines) cabine(c, dt);
    for (const c of cabines) for (const g of c.bord) g.y = c.y;
  };

  return { gens, cabines, viser, pas };
}
