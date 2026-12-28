// La vie dans la tour : chacun a une place, tous les trajets aboutissent, les ascenseurs déposent tout le monde.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEAM } from '../team.js';
import { DESKS, SPOTS } from '../villa.js';
import { creerGrilles, chemin, estLibre } from './trajets.js';
import { POSTES, CORPS, NUITS, ENDROITS, NIVEAUX, FONDATEURS, aCote, options, sens, sol } from './lieux.js';
import { creerVie } from './vie.js';
import { empiler } from './bulles.js';

const plan = JSON.parse(readFileSync(new URL('../../../public/tour/plan.json', import.meta.url)));
const grilles = creerGrilles(plan.grille);
const ids = TEAM.map((a) => a.id);
// Tirage reproductible.
const tirage = (g = 7) => () => { g = (g * 16807) % 2147483647; return g / 2147483647; };
const siege = (id) => ({ x: DESKS[id][0], y: DESKS[id][1] - 6, at: 'seat' });
const devant = (id) => ({ x: DESKS[id][0] + 12, y: DESKS[id][1] + (id === 'superviseur' ? 66 : 54), at: 'away' });
const longueur = (a, pts) => pts.reduce((s, p, i) => s + Math.hypot(p.x - (i ? pts[i - 1] : a).x, p.z - (i ? pts[i - 1] : a).z), 0);
// À 3 cm près : une ligne droite peut frôler le coin d'une case.
const libre = (n, p) => [[0, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]].some(([a, b]) => estLibre(grilles, n, { x: p.x + a, z: p.z + b }));
const sansObstacle = (n, pts) => {
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1]; const b = pts[i];
    for (let k = 0; k <= 10; k++) if (!libre(n, { x: a.x + ((b.x - a.x) * k) / 10, z: a.z + ((b.z - a.z) * k) / 10 })) return false;
  }
  return true;
};

test('chaque agent a un poste, un corps et une place pour la nuit, tous différents', () => {
  for (const id of ids) {
    assert.ok(POSTES[id], `poste de ${id}`);
    assert.ok(CORPS[id], `corps de ${id}`);
    assert.ok(NUITS[id], `nuit de ${id}`);
  }
  const places = [...Object.values(POSTES), ...FONDATEURS];
  const nuits = Object.values(NUITS);
  for (const liste of [places, nuits]) {
    for (const [i, a] of liste.entries()) for (const b of liste.slice(i + 1)) assert.ok(a.niveau !== b.niveau || Math.hypot(a.x - b.x, a.z - b.z) > 0.5, 'deux personnes à la même place');
  }
});

test('les endroits où l\'on se tient debout sont dégagés', () => {
  for (const [n, lieux] of Object.entries(ENDROITS)) {
    for (const [nom, pts] of Object.entries(lieux)) for (const p of pts) if (p.pose === 'debout') assert.ok(estLibre(grilles, n, p), `${nom} au niveau ${n} : ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`);
  }
});

test('depuis l\'ascenseur, on rejoint chaque poste sans traverser un meuble ni faire de détour absurde', () => {
  const palier = { x: -12.7, z: -7.1 };
  const cibles = [...Object.values(POSTES), ...FONDATEURS, ...Object.values(NUITS), ...ids.map(aCote), ...Object.entries(ENDROITS).flatMap(([n, l]) => Object.values(l).flat().map((p) => ({ niveau: +n, ...p })))];
  for (const c of cibles) {
    const pts = chemin(grilles, c.niveau, palier, c);
    assert.ok(pts.length >= 2, `chemin trouvé vers ${JSON.stringify(c)}`);
    assert.ok(sansObstacle(c.niveau, pts), `obstacle vers ${JSON.stringify(c)}`);
    assert.ok(longueur(palier, pts) < 3 * Math.hypot(c.x - palier.x, c.z - palier.z) + 6, `détour vers ${JSON.stringify(c)}`);
  }
});

test('le plan du bureau se traduit en endroits de la tour', () => {
  assert.equal(sens('chasseur', siege('chasseur')).quoi, 'poste');
  assert.deepEqual(sens('chasseur', devant('enqueteur')), { quoi: 'visite', chez: 'enqueteur' });
  assert.deepEqual(sens('developpeur', devant('superviseur')), { quoi: 'visite', chez: 'superviseur' });
  assert.equal(sens('facteur', { ...SPOTS.mailbox, at: 'away' }).quoi, 'courrier');
  assert.equal(sens('mei', { ...SPOTS.couch[1], at: 'away' }).quoi, 'canape');
  assert.equal(sens('mei', { x: SPOTS.coffee.x + 20, y: SPOTS.coffee.y - 9, at: 'away' }).quoi, 'cafe');
  assert.equal(sens('mei', { x: 1, y: 1, at: 'bed' }).quoi, 'nuit');
  for (const id of ids) for (const quoi of ['poste', 'nuit', 'cafe', 'tableau', 'imprimante', 'livres', 'plante', 'courrier', 'vue', 'canape', 'detente', 'babyfoot']) assert.ok(options(id, { quoi }).length, `${id} ${quoi}`);
});

test('une visite à un autre étage aboutit, dure un moment, puis on revient à son poste', () => {
  const vie = creerVie({ grilles, ids, alea: tirage() });
  ids.forEach((id) => vie.viser(id, siege(id)));
  // Karim (11e) va voir Inès (13e), puis le cerveau le renvoie à son poste bien avant son arrivée.
  vie.viser('developpeur', devant('superviseur'));
  for (let t = 0; t < 1; t += 0.05) vie.pas(0.05);
  vie.viser('developpeur', siege('developpeur'));
  let chezInes = 0; let t = 0;
  const k = vie.gens.developpeur;
  while (t < 90 && !(k.etat === 'la' && k.destin.quoi === 'poste' && t > 5)) { vie.pas(0.05); t += 0.05; if (k.etat === 'la' && k.destin.quoi === 'visite') { chezInes += 0.05; assert.equal(k.niveau, 13); } }
  assert.ok(chezInes > 2.4, `resté ${chezInes.toFixed(1)} s chez Inès`);
  assert.ok(t < 60, `retour en ${t.toFixed(0)} s`);
  assert.equal(k.niveau, 11);
  assert.ok(Math.hypot(k.x - POSTES.developpeur.x, k.z - POSTES.developpeur.z) < 0.01);
});

test('le soir, toute l\'équipe rejoint sa place à l\'étage Détente ; le matin, chacun retrouve son poste', () => {
  const vie = creerVie({ grilles, ids, alea: tirage(3) });
  ids.forEach((id) => vie.viser(id, siege(id)));
  ids.forEach((id) => vie.viser(id, { x: 0, y: 0, at: 'bed' }));
  const tous = (f) => ids.every((id) => f(vie.gens[id], id));
  let t = 0;
  while (t < 240 && !tous((g) => g.etat === 'la' && g.destin.quoi === 'nuit')) { vie.pas(0.05); t += 0.05; }
  assert.ok(tous((g) => g.etat === 'la' && g.niveau === 9 && Math.abs(g.y - sol(9)) < 0.01), `couchés en ${t.toFixed(0)} s`);
  ids.forEach((id) => vie.viser(id, siege(id)));
  t = 0;
  while (t < 240 && !tous((g) => g.etat === 'la' && g.destin.quoi === 'poste')) { vie.pas(0.05); t += 0.05; }
  assert.ok(tous((g, id) => g.etat === 'la' && g.niveau === POSTES[id].niveau), `au travail en ${t.toFixed(0)} s`);
  assert.ok(vie.cabines.every((c) => !c.bord.length));
});

test('une longue journée au hasard : personne ne reste bloqué ni ne quitte son étage hors de l\'ascenseur', () => {
  const alea = tirage(11);
  const vie = creerVie({ grilles, ids, alea });
  ids.forEach((id) => vie.viser(id, siege(id)));
  const lieux = [SPOTS.coffee, SPOTS.view, SPOTS.whiteboard, SPOTS.printer, SPOTS.bookshelf, SPOTS.plant, SPOTS.mailbox, ...SPOTS.couch, ...SPOTS.lounger, ...SPOTS.pool];
  for (let i = 0; i < 24_000; i++) {
    if (i % 60 === 0) { const id = ids[Math.floor(alea() * ids.length)]; vie.viser(id, alea() < 0.4 ? siege(id) : alea() < 0.5 ? devant(ids[Math.floor(alea() * ids.length)]) : { ...lieux[Math.floor(alea() * lieux.length)], at: 'away' }); }
    vie.pas(0.05);
    for (const id of ids) {
      const g = vie.gens[id];
      assert.ok(g.etat === 'la' || g.etat === 'monte' || g.depuis < 70, `${id} bloqué (${g.etat})`);
      if (g.etat !== 'monte') assert.ok(NIVEAUX.some((e) => e.n === g.niveau && Math.abs(e.sol - g.y) < 0.02), `${id} flotte à ${g.y}`);
    }
  }
});

test('des voisins qui parlent ensemble : aucune bulle n\'en cache une autre, et une bulle seule ne bouge pas', () => {
  const alea = tirage(5);
  assert.deepEqual(empiler([{ x: 100, bas: 200, l: 190, h: 40 }]), [0]);
  assert.deepEqual(empiler([{ x: 100, bas: 200, l: 190, h: 40 }, { x: 400, bas: 200, l: 190, h: 40 }]), [0, 0]);
  for (let n = 0; n < 500; n++) {
    const b = Array.from({ length: 2 + Math.floor(alea() * 5) }, () => ({ x: alea() * 500, bas: 100 + alea() * 300, l: 190, h: 26 + Math.floor(alea() * 4) * 15 }));
    const m = empiler(b);
    assert.ok(m.every((q) => q >= 0));
    b.forEach((p, i) => b.forEach((q, j) => {
      if (i >= j) return;
      const cote = Math.abs(p.x - q.x) < (p.l + q.l) / 2;
      const hauteur = p.bas - m[i] > q.bas - m[j] - q.h && q.bas - m[j] > p.bas - m[i] - p.h;
      assert.ok(!(cote && hauteur), `bulles ${i} et ${j} superposées`);
    }));
  }
});
