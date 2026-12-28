// Trajets à pied dans la tour : une grille de cases de 20 cm par niveau (vide ou encombrée), un plus court
// chemin (A*), puis un lissage en lignes droites. Sans Three.js : la visite et les tests s'en servent aussi.
// Repère de la page : mètres, x vers la droite, z vers la mer.
const RAYON = 1; // cases laissées libres autour des meubles
// « depart » : palier de l'ascenseur.

export function creerGrilles(grille, depart = { x: -12.7, z: -7.1 }) {
  const { nx, ny, pas, x0, z0 } = grille;
  const niveaux = {};
  for (const [n, hexa] of Object.entries(grille.niveaux)) {
    const brut = new Uint8Array(nx * ny);
    for (let i = 0; i < hexa.length; i++) {
      const v = parseInt(hexa[i], 16);
      for (let k = 0; k < 4; k++) if (v & (8 >> k)) brut[i * 4 + k] = 1;
    }
    // Un personnage a une épaisseur : on élargit les obstacles d'une case.
    const plein = new Uint8Array(brut);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (!brut[j * nx + i]) continue;
        for (let b = -RAYON; b <= RAYON; b++) {
          for (let a = -RAYON; a <= RAYON; a++) {
            const x = i + a; const y = j + b;
            if (x >= 0 && y >= 0 && x < nx && y < ny) plein[y * nx + x] = 1;
          }
        }
      }
    }
    niveaux[n] = plein;
  }
  // La première ligne de la grille est côté mer (z le plus grand).
  const caseDe = (p) => [
    Math.max(0, Math.min(nx - 1, Math.floor((p.x - x0) / pas))),
    Math.max(0, Math.min(ny - 1, Math.floor((z0 - p.z) / pas))),
  ];
  const centre = (i, j) => ({ x: x0 + (i + 0.5) * pas, z: z0 - (j + 0.5) * pas });
  // Les recoins où l'on ne peut pas entrer depuis l'ascenseur (entre un canapé et sa table) comptent comme pleins.
  for (const [n, m] of Object.entries(niveaux)) {
    const [i, j] = caseLibre({ nx, ny, caseDe, centre, niveaux }, n, depart);
    const vu = new Uint8Array(m.length); const pile = [j * nx + i];
    vu[pile[0]] = 1;
    while (pile.length) {
      const c = pile.pop();
      for (const d of [1, -1, nx, -nx]) if (!m[c + d] && !vu[c + d]) { vu[c + d] = 1; pile.push(c + d); }
    }
    for (let k = 0; k < m.length; k++) if (!vu[k]) m[k] = 1;
  }
  return { nx, ny, pas, niveaux, caseDe, centre };
}

export const estLibre = (g, niveau, p) => {
  const [i, j] = g.caseDe(p);
  return !g.niveaux[niveau]?.[j * g.nx + i];
};

// Case libre la plus proche d'un point (une chaise ou un canapé sont « dans » un obstacle).
export function caseLibre(g, niveau, p) {
  const m = g.niveaux[niveau];
  const [ci, cj] = g.caseDe(p);
  if (!m || !m[cj * g.nx + ci]) return [ci, cj];
  for (let r = 1; r < 45; r++) {
    let mieux = null; let dm = Infinity;
    for (let b = -r; b <= r; b++) {
      for (let a = -r; a <= r; a++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
        const i = ci + a; const j = cj + b;
        if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || m[j * g.nx + i]) continue;
        const c = g.centre(i, j);
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d < dm) { dm = d; mieux = [i, j]; }
      }
    }
    if (mieux) return mieux;
  }
  return [ci, cj];
}

export const pointLibre = (g, niveau, p) => (estLibre(g, niveau, p) ? { x: p.x, z: p.z } : g.centre(...caseLibre(g, niveau, p)));

function degage(g, m, a, b) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (g.pas * 0.12));
  for (let k = 1; k < n; k++) {
    const [i, j] = g.caseDe({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    if (m[j * g.nx + i]) return false;
  }
  return true;
}

// Chemin de a à b sur un niveau. L'arrivée peut être une place assise : la dernière ligne droite y mène.
export function chemin(g, niveau, a, b) {
  const m = g.niveaux[niveau];
  if (!m) return [b];
  const { nx, ny } = g;
  const [si, sj] = caseLibre(g, niveau, a);
  const [ti, tj] = caseLibre(g, niveau, b);
  const depart = sj * nx + si; const but = tj * nx + ti;
  const cout = new Float64Array(nx * ny).fill(Infinity);
  const vu = new Uint8Array(nx * ny);
  const vient = new Int32Array(nx * ny).fill(-1);
  const h = (i) => Math.hypot((i % nx) - ti, Math.floor(i / nx) - tj);
  const tas = [[h(depart), depart]];
  const monter = (e) => {
    tas.push(e);
    let i = tas.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (tas[p][0] <= tas[i][0]) break; [tas[p], tas[i]] = [tas[i], tas[p]]; i = p; }
  };
  const prendre = () => {
    const haut = tas[0]; const fin = tas.pop();
    if (tas.length) {
      tas[0] = fin;
      for (let i = 0; ;) {
        const l = 2 * i + 1; const r = l + 1; let q = i;
        if (l < tas.length && tas[l][0] < tas[q][0]) q = l;
        if (r < tas.length && tas[r][0] < tas[q][0]) q = r;
        if (q === i) break;
        [tas[q], tas[i]] = [tas[i], tas[q]]; i = q;
      }
    }
    return haut;
  };
  cout[depart] = 0;
  let trouve = depart === but;
  while (tas.length && !trouve) {
    const [, cur] = prendre();
    if (cur === but) { trouve = true; break; }
    if (vu[cur]) continue;
    vu[cur] = 1;
    const ci = cur % nx; const cj = Math.floor(cur / nx);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const i = ci + di; const j = cj + dj;
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        const k = j * nx + i;
        if (m[k] || (di && dj && (m[cj * nx + i] || m[j * nx + ci]))) continue;
        const c = cout[cur] + (di && dj ? 1.414 : 1);
        if (c < cout[k]) { cout[k] = c; vient[k] = cur; monter([c + h(k), k]); }
      }
    }
  }
  if (!trouve) return [b];
  const cases = [];
  for (let i = but; i !== -1; i = vient[i]) cases.push(g.centre(i % nx, Math.floor(i / nx)));
  cases.reverse();
  // Lissage : on saute les points intermédiaires tant que la ligne droite est dégagée.
  const pts = [...cases]; const sortie = [];
  let i = 0;
  sortie.push(pts[0]);
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !degage(g, m, pts[i], pts[j])) j--;
    sortie.push(pts[j]);
    i = j;
  }
  sortie.push({ x: b.x, z: b.z });
  return sortie.filter((p, k) => k === 0 || Math.hypot(p.x - sortie[k - 1].x, p.z - sortie[k - 1].z) > 0.03);
}
