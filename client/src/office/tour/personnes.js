// Les personnages : un corps articulé par fichier (22 os), des poses prêtes à l'emploi (assis, au clavier, debout,
// carnet en main…) et une marche calculée. Chaque pose rejoint la suivante en douceur.
import * as THREE from 'three';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();

export function creerPersonne({ forme, noms, parents, corps, matiere }) {
  const racine = new THREE.Group();
  const os = noms.map(() => new THREE.Bone());
  const lieu = (i) => new THREE.Vector3(...corps.os[i]);
  os.forEach((b, i) => {
    if (parents[i] < 0) { b.position.copy(lieu(i)); racine.add(b); } else { b.position.copy(lieu(i)).sub(lieu(parents[i])); os[parents[i]].add(b); }
  });
  const squelette = new THREE.Skeleton(os, noms.map((_, i) => new THREE.Matrix4().makeTranslation(lieu(i).negate())));
  const corpsMesh = new THREE.SkinnedMesh(forme.parties[0].geometrie, matiere);
  corpsMesh.frustumCulled = false; corpsMesh.castShadow = true; corpsMesh.receiveShadow = true;
  corpsMesh.bind(squelette, forme.matrice);
  racine.add(corpsMesh);
  const I = Object.fromEntries(noms.map((n, i) => [n, i]));
  const poses = Object.fromEntries(Object.entries(corps.poses).map(([n, p]) => [n, { p: new THREE.Vector3(...p.p), q: p.q.map((v) => new THREE.Quaternion(...v)) }]));
  // Ce que la main gauche porte (carnet, tablette, enveloppe) reste tenu en marchant.
  const tenu = poses.poste && corps.porte ? ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l'].map((n) => I[n]) : [];
  const phase0 = Math.random() * 6;
  let pas = 0;
  let premier = true;

  const tourner = (i, axe, a) => { q1.setFromAxisAngle(axe, a); q2.premultiply(q1); return i; };

  // pose : nom ; marche : 0 à 1 ; regard : tête tournée (radians) ; vif : vitesse de transition
  const maj = (dt, t, { pose, marche = 0, vitesse = 0, regard = 0, vif = 7 }) => {
    const p = poses[pose] || poses.debout;
    const k = premier ? 1 : 1 - Math.exp(-dt * vif);
    premier = false;
    pas += (vitesse * dt * 2 * Math.PI) / 1.5;
    const s = Math.sin(pas); const c = Math.cos(pas);
    const calme = Math.sin(t * 1.5 + phase0) * 0.012;
    for (let i = 0; i < os.length; i++) {
      q2.copy((marche > 0.3 && tenu.includes(i) ? poses.poste : p).q[i]);
      if (marche > 0) {
        const m = marche;
        if (i === I.thigh_l) tourner(i, X, -0.52 * s * m);
        else if (i === I.thigh_r) tourner(i, X, 0.52 * s * m);
        else if (i === I.calf_l) tourner(i, X, (0.1 + 0.95 * Math.max(0, c) ** 1.4) * m);
        else if (i === I.calf_r) tourner(i, X, (0.1 + 0.95 * Math.max(0, -c) ** 1.4) * m);
        else if (i === I.foot_l) tourner(i, X, (0.12 - 0.3 * Math.max(0, -s)) * -m * 0.6);
        else if (i === I.foot_r) tourner(i, X, (0.12 - 0.3 * Math.max(0, s)) * -m * 0.6);
        else if (i === I.upperarm_l && !tenu.length) tourner(i, X, 0.42 * s * m);
        else if (i === I.upperarm_r) tourner(i, X, -0.42 * s * m);
        else if (i === I.lowerarm_r || (i === I.lowerarm_l && !tenu.length)) tourner(i, X, -0.32 * m);
        else if (i === I.spine_02) tourner(i, Y, 0.07 * s * m);
        else if (i === I.spine_01) tourner(i, X, 0.05 * m);
      } else if (i === I.spine_03) tourner(i, X, calme);
      if (i === I.neck_01) tourner(i, Y, regard * 0.4);
      if (i === I.head) tourner(i, Y, regard * 0.6);
      os[i].quaternion.slerp(q2, marche > 0 ? Math.max(k, 1 - Math.exp(-dt * 16)) : k);
    }
    os[0].position.lerp(p.p, k);
    if (marche > 0) os[0].position.y += (Math.abs(c) * 0.035 - 0.03) * marche * 0.4;
  };

  const tete = os[I.head];
  return { racine, maj, tete, poses, mesh: corpsMesh, detruire: () => squelette.dispose() };
}
