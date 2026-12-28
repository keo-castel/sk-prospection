// Plan de la villa du QG, utilisé par la vue 2D et le « cerveau » du bureau (unités du plan : 50 = 1 mètre ;
// x vers la droite, y vers l'avant). Bureaux en open space, bureau vitré de la direction, dortoir,
// grande terrasse avec piscine, bar et salon de jardin. Les obstacles servent au calcul des trajets.
export const W = 1440;
export const H = 940;

export const ROOMS = {
  bureaux: { x0: 40, y0: 40, x1: 1040, y1: 600, label: 'Bureaux' },
  direction: { x0: 1040, y0: 40, x1: 1400, y1: 330, label: 'Direction' },
  dortoir: { x0: 1040, y0: 330, x1: 1400, y1: 600, label: 'Dortoir' },
  terrasse: { x0: 40, y0: 600, x1: 1400, y1: 900, label: 'Terrasse' },
};

// Ouvertures dans les murs (centre et largeur, en unités du plan).
export const DOORS = {
  direction: { x: 1040, y: 280, w: 70 }, // cloison vitrée
  dortoir: { x: 1040, y: 470, w: 70 },
  baie1: { x: 300, y: 600, w: 90 }, // baies vitrées vers la terrasse
  baie2: { x: 700, y: 600, w: 90 },
};

// Postes : trois rangées de cinq dans l'open space ; Inès dans son bureau.
export const DESKS = {
  chasseur: [190, 120], enqueteur: [370, 120], auditeur: [550, 120], linkedin: [730, 120], analyste: [910, 120],
  redacteur: [190, 290], validateur: [370, 290], facteur: [550, 290], standardiste: [730, 290], developpeur: [910, 290],
  financier: [190, 460], briefeur: [370, 460], scribe: [550, 460], comptes: [730, 460], communication: [910, 460],
  superviseur: [1220, 140],
};

// Mobilier (rectangles au sol) : dessiné en 2D, construit en 3D, évité par les trajets.
export const FURNITURE = {
  bookshelf: { x0: 44, y0: 70, x1: 70, y1: 180 },
  printer: { x0: 46, y0: 330, x1: 94, y1: 368 },
  plantBureaux1: { x0: 50, y0: 540, x1: 86, y1: 576 },
  plantBureaux2: { x0: 990, y0: 50, x1: 1030, y1: 90 },
  armchair1: { x0: 1158, y0: 214, x1: 1190, y1: 244 },
  armchair2: { x0: 1250, y0: 214, x1: 1282, y1: 244 },
  bossCabinet: { x0: 1165, y0: 44, x1: 1275, y1: 66 },
  bossPlant: { x0: 1352, y0: 270, x1: 1390, y1: 316 },
  bar: { x0: 70, y0: 616, x1: 250, y1: 656 },
  sofa: { x0: 410, y0: 728, x1: 590, y1: 778 },
  tableBasse: { x0: 460, y0: 800, x1: 540, y1: 834 },
  pool: { x0: 760, y0: 652, x1: 1120, y1: 822 },
  palm1: { x0: 290, y0: 846, x1: 326, y1: 882 },
  palm2: { x0: 1356, y0: 846, x1: 1392, y1: 882 },
};

// Transats (à droite de la piscine) : on s'y allonge, pieds vers l'avant.
// (x, y) : où se placent les pieds ; dir : -1 tête vers le fond, 1 tête vers l'avant.
export const LOUNGERS = [1180, 1240, 1300].map((x) => ({ x0: x - 18, y0: 668, x1: x + 18, y1: 764, x, y: 758, dir: -1 }));
// Dortoir : seize lits en deux rangées de huit, pieds vers l'allée centrale.
export const BEDS = [0, 1].flatMap((row) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
  const x = 1070 + i * 43.5;
  const y0 = row ? 502 : 338;
  return { x0: x - 19, y0, x1: x + 19, y1: y0 + 92, x, y: row ? y0 + 6 : y0 + 86, dir: row ? 1 : -1 };
}));
// Parasol à côté des transats (pied fin : pas un obstacle).
export const PARASOL = { x: 1366, y: 790 };

// Endroits où l'on va (pose : assis, allongé, dans l'eau).
export const SPOTS = {
  coffee: { x: 160, y: 700 },
  couch: [{ x: 445, y: 758, pose: 'sit' }, { x: 500, y: 758, pose: 'sit' }, { x: 555, y: 758, pose: 'sit' }],
  lounger: LOUNGERS.map((l) => ({ x: l.x, y: l.y, pose: 'lie', h: 0.36, dir: l.dir })),
  pool: [{ x: 880, y: 720, pose: 'swim' }, { x: 1000, y: 760, pose: 'swim' }],
  view: { x: 660, y: 878 },
  whiteboard: { x: 330, y: 78 },
  printer: { x: 118, y: 350 },
  bookshelf: { x: 96, y: 125 },
  plant: { x: 1000, y: 112 },
  mailbox: { x: 92, y: 872 },
};

// ---------- Murs (épaisseur 10), percés des portes ----------
function wall(x0, y0, x1, y1, doors = []) {
  const horiz = y0 === y1;
  const t = 5;
  const segs = [];
  let start = horiz ? x0 : y0;
  const end = horiz ? x1 : y1;
  for (const d of doors.sort((a, b) => (horiz ? a.x - b.x : a.y - b.y))) {
    const c = horiz ? d.x : d.y;
    segs.push([start, c - d.w / 2]);
    start = c + d.w / 2;
  }
  segs.push([start, end]);
  return segs.filter(([a, b]) => b > a).map(([a, b]) => (horiz ? { x0: a, y0: y0 - t, x1: b, y1: y0 + t } : { x0: x0 - t, y0: a, x1: x0 + t, y1: b }));
}
export const WALLS = [
  ...wall(40, 40, 1400, 40),
  ...wall(40, 40, 40, 600),
  ...wall(1400, 40, 1400, 600),
  ...wall(40, 600, 1040, 600, [DOORS.baie1, DOORS.baie2]),
  ...wall(1040, 600, 1400, 600),
  ...wall(1040, 40, 1040, 600, [DOORS.direction, DOORS.dortoir]),
  ...wall(1040, 330, 1400, 330),
];

const deskRect = (id) => {
  const [x, y] = DESKS[id];
  const half = id === 'superviseur' ? 74 : 62;
  return { x0: x - half, y0: y - 18, x1: x + half, y1: y + (id === 'superviseur' ? 56 : 47) };
};

export const OBSTACLES = [
  ...WALLS,
  ...Object.keys(DESKS).map(deskRect),
  ...Object.values(FURNITURE),
  ...LOUNGERS,
  ...BEDS,
];

export const roomOf = (p) => Object.entries(ROOMS).find(([, r]) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)?.[0] || null;

// ---------- Trajets : grille + A*, puis lissage en lignes droites ----------
const CELL = 10;
const GW = Math.ceil(W / CELL);
const GH = Math.ceil(H / CELL);
const R = 11; // demi-largeur d'un personnage
const inside = (x, y) => x >= 40 && x <= 1400 && y >= 40 && y <= 900;
const blocked = new Uint8Array(GW * GH);
for (let gy = 0; gy < GH; gy++) {
  for (let gx = 0; gx < GW; gx++) {
    const x = gx * CELL + CELL / 2;
    const y = gy * CELL + CELL / 2;
    blocked[gy * GW + gx] = !inside(x, y) || OBSTACLES.some((o) => x > o.x0 - R && x < o.x1 + R && y > o.y0 - R && y < o.y1 + R) ? 1 : 0;
  }
}
const cellOf = (p) => [Math.max(0, Math.min(GW - 1, Math.floor(p.x / CELL))), Math.max(0, Math.min(GH - 1, Math.floor(p.y / CELL)))];
const center = (gx, gy) => ({ x: gx * CELL + CELL / 2, y: gy * CELL + CELL / 2 });

function nearestFree(p) {
  const [cx, cy] = cellOf(p);
  if (!blocked[cy * GW + cx]) return [cx, cy];
  for (let r = 1; r < 40; r++) {
    let best = null;
    let bd = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const gx = cx + dx;
        const gy = cy + dy;
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH || blocked[gy * GW + gx]) continue;
        const c = center(gx, gy);
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bd) { bd = d; best = [gx, gy]; }
      }
    }
    if (best) return best;
  }
  return [cx, cy];
}

function clear(a, b) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
  for (let i = 1; i < n; i++) {
    const [gx, gy] = cellOf({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
    if (blocked[gy * GW + gx]) return false;
  }
  return true;
}

// Chemin du point a au point b (b peut être une place « dans » un meuble : chaise, lit, transat, piscine).
export function findPath(a, b) {
  const [sx, sy] = nearestFree(a);
  const [tx, ty] = nearestFree(b);
  const start = sy * GW + sx;
  const goal = ty * GW + tx;
  const g = new Float32Array(GW * GH).fill(Infinity);
  const came = new Int32Array(GW * GH).fill(-1);
  const heap = [[0, start]];
  g[start] = 0;
  const h = (i) => Math.hypot((i % GW) - tx, Math.floor(i / GW) - ty);
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; const r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  let found = start === goal;
  while (heap.length && !found) {
    const [, cur] = pop();
    if (cur === goal) { found = true; break; }
    const cx = cur % GW; const cy = Math.floor(cur / GW);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx; const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        const ni = ny * GW + nx;
        if (blocked[ni] || (dx && dy && (blocked[cy * GW + nx] || blocked[ny * GW + cx]))) continue;
        const ng = g[cur] + (dx && dy ? 1.414 : 1);
        if (ng < g[ni]) { g[ni] = ng; came[ni] = cur; push([ng + h(ni), ni]); }
      }
    }
  }
  if (!found) return [b];
  const cells = [];
  for (let i = goal; i !== -1; i = came[i]) cells.push(center(i % GW, Math.floor(i / GW)));
  cells.reverse();
  // Lissage : on garde les points à partir desquels on ne voit plus le suivant en ligne droite.
  const pts = [a, ...cells];
  const out = [];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clear(pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  out.push(b);
  return out.filter((p, k) => k === 0 || Math.hypot(p.x - out[k - 1].x, p.y - out[k - 1].y) > 2);
}
