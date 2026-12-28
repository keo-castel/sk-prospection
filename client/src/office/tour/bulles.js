// Quand plusieurs voisins parlent en même temps, leurs bulles s'empilent au lieu de se cacher.
// Chaque bulle : x (milieu) et bas en pixels, l et h (largeur, hauteur). Rend de combien monter chacune.
export function empiler(bulles, marge = 6) {
  const monte = bulles.map(() => 0);
  const posees = [];
  // La plus basse à l'écran garde sa place, les autres passent au-dessus.
  const ordre = bulles.map((_, i) => i).sort((a, b) => bulles[b].bas - bulles[a].bas || a - b);
  for (const i of ordre) {
    const b = bulles[i];
    let bas = b.bas;
    for (let bouge = true; bouge;) {
      bouge = false;
      for (const p of posees) {
        const cote = Math.abs(p.x - b.x) < (p.l + b.l) / 2 + marge;
        if (cote && bas > p.haut - marge && bas - b.h < p.bas + marge) { bas = p.haut - marge; bouge = true; }
      }
    }
    posees.push({ x: b.x, l: b.l, bas, haut: bas - b.h });
    monte[i] = Math.round(b.bas - bas);
  }
  return monte;
}
