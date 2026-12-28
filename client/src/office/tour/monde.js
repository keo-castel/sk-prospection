// La tour en trois dimensions : ce fichier assemble le bâtiment, les étages et les habitants, et sait montrer la
// tour entière ou un étage ouvert (tout ce qui est au-dessus s'efface). Il ne s'occupe ni de la caméra ni de la
// page : la vue du bureau (Tour3D.jsx) et, plus tard, la visite à la première personne s'en servent telles quelles.
import * as THREE from 'three';
import { chargerFormes, chargerPlan, chargerPoses, adresse } from './fichiers.js';
import { creerMatieres } from './matieres.js';
import { creerDecor } from './decor.js';
import { creerPersonne } from './personnes.js';
import { creerGrilles } from './trajets.js';
import { NIVEAUX, PAR_NIVEAU, ASCENSEURS } from './lieux.js';

const PLAFOND = new Set(['raft', 'big_lamp', 'big_bulb', 'pendant', 'bulb', 'duct']);
const TOUT = 90; // au-dessus de la pointe : rien n'est coupé
const TOIT = 14;

export async function creerMonde({ scene, renderer, legere = false, avance }) {
  renderer.localClippingEnabled = true;
  const [plan, dehors] = await Promise.all([chargerPlan(), chargerFormes('exterieur', avance)]);
  const matieres = creerMatieres();
  const decor = creerDecor(scene, renderer, { legere });
  const haut = new THREE.Plane(new THREE.Vector3(0, -1, 0), TOUT);
  const bas = new THREE.Plane(new THREE.Vector3(0, -1, 0), TOUT);
  const jeux = {
    enveloppe: matieres.jeu({ plans: [bas], coupe: true }),
    structure: matieres.jeu({ plans: [haut], coupe: true }),
    toit: matieres.jeu({ plans: [haut], coupe: true }),
    site: matieres.jeu(),
    meubles: matieres.jeu({ plans: [haut] }),
  };
  const objets = [];
  const poser = (o, parent, { ombre = true } = {}) => {
    const opaque = !['verre', 'depoli', 'lueur', 'ecran'].includes(o.userData.matiere);
    o.castShadow = ombre && opaque; o.receiveShadow = opaque;
    if (o.userData.matiere === 'verre') o.renderOrder = 5;
    parent.add(o); objets.push(o);
    return o;
  };
  const M = new THREE.Matrix4(); const teinte = new THREE.Color();
  const place = ([x, y, z, a], m) => M.makeRotationY(a).setPosition(x, y, z).multiply(m);
  // Une forme répétée = un seul dessin par matière, quel que soit le nombre d'exemplaires.
  const repeter = (forme, places, jeu, parent, opts) => {
    for (const { geometrie, matiere } of forme.parties) {
      const o = new THREE.InstancedMesh(geometrie, jeu[matiere], places.length);
      o.userData.matiere = matiere;
      places.forEach((p, i) => { o.setMatrixAt(i, place(p, forme.matrice)); if (matiere === 'peinture') o.setColorAt(i, teinte.set(p[4])); });
      o.computeBoundingSphere();
      poser(o, parent, opts);
    }
  };

  // ---------- Dehors ----------
  const batiment = new THREE.Group(); const site = new THREE.Group();
  scene.add(batiment, site);
  // Façade et structure sont découpées par niveau (« structure-11 ») : on ne dessine que les niveaux utiles.
  const morceaux = [];
  for (const [nom, forme] of Object.entries(dehors)) {
    const [famille, niveau] = nom.split('-');
    if (!['enveloppe', 'structure', 'toit', 'site'].includes(famille)) continue;
    for (const { geometrie, matiere } of forme.parties) {
      const o = new THREE.Mesh(geometrie, famille === 'enveloppe' && matiere === 'verre' ? jeux.enveloppe.fume : jeux[famille][matiere]);
      o.userData.matiere = matiere;
      o.applyMatrix4(forme.matrice);
      poser(o, famille === 'site' ? site : batiment);
      if (niveau || famille === 'toit') morceaux.push({ o, famille, niveau: niveau ? +niveau : TOIT });
    }
  }
  for (const [nom, places] of Object.entries(plan.exterieur)) repeter(dehors[nom], places, jeux.site, site);
  // Quelques palmiers de plus à l'arrière, pour que le terrain ne s'arrête pas net.
  const foret = [];
  for (let i = 0, g = 77; i < (legere ? 16 : 34); i++) { g = (g * 16807) % 2147483647; const a = g / 2147483647; g = (g * 16807) % 2147483647; const b = g / 2147483647; foret.push([-150 + a * 330, -0.12, -34 - b * 90, a * 6.28]); }
  repeter(dehors.palm, foret, jeux.site, site, { ombre: false });

  // ---------- Ascenseurs ----------
  const cabines = ASCENSEURS.map((a) => {
    const g = new THREE.Group(); g.position.set(a.x, 0, a.z);
    const sol = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 1.5).translate(0, -0.03, 0), jeuSimple('#2a3355', 0.5));
    const fond = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.1, 0.05).translate(0, 1.05, -0.74), jeuSimple('#8a5f40', 0.5));
    const lampe = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 1.5).translate(0, 2.2, 0), jeux.meubles.lueur);
    g.add(sol, fond, lampe); batiment.add(g);
    return g;
  });
  function jeuSimple(couleur, roughness) { const m = new THREE.MeshStandardMaterial({ color: couleur, roughness, clippingPlanes: [haut] }); objets.push({ material: m }); return m; }

  // De loin, le soir : une ligne de lumière au plafond de chaque niveau, et un halo derrière le logo.
  const lignes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.14, 0.45), jeux.meubles.lueur, 13 * 12);
  lignes.userData.matiere = 'lueur';
  for (let i = 0, g = 31; i < 13 * 12; i++) {
    g = (g * 16807) % 2147483647;
    const niveau = 1 + Math.floor(i / 12); const j = i % 12; const allume = g / 2147483647 > 0.22;
    const devant = j < 8;
    M.identity().makeRotationY(devant ? 0 : Math.PI / 2).setPosition(devant ? -11 + (j % 4) * 7 : 12.4, 6.65 + 3.6 * niveau - 0.62, devant ? (j < 4 ? 8.3 : 4.4) : -7.5 + (j - 8) * 4.6);
    lignes.setMatrixAt(i, M.scale(new THREE.Vector3(allume ? 5.2 : 0.001, 1, 1)));
  }
  poser(lignes, batiment);
  const rond = document.createElement('canvas'); rond.width = rond.height = 64;
  const pinceau = rond.getContext('2d'); const degrade = pinceau.createRadialGradient(32, 32, 2, 32, 32, 32);
  degrade.addColorStop(0, 'rgba(255,214,170,.75)'); degrade.addColorStop(0.4, 'rgba(255,190,140,.22)'); degrade.addColorStop(1, 'rgba(255,180,130,0)');
  pinceau.fillStyle = degrade; pinceau.fillRect(0, 0, 64, 64);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(rond), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  halo.scale.set(24, 15, 1);
  const signe = dehors.toit.parties.find((p) => p.matiere === 'enseigne').geometrie;
  signe.computeBoundingBox(); signe.boundingBox.getCenter(halo.position).applyMatrix4(dehors.toit.matrice);
  batiment.add(halo);
  objets.push({ material: halo.material, texture: halo.material.map });

  // ---------- Étages ----------
  const etages = {};
  const ombres = {};
  const chargerNiveau = (n) => {
    if (etages[n]) return etages[n].pret;
    const groupe = new THREE.Group(); const plafond = new THREE.Group();
    groupe.visible = false; groupe.add(plafond); batiment.add(groupe);
    const e = { groupe, plafond, charge: false };
    etages[n] = e;
    e.pret = Promise.all([chargerFormes('mobilier'), plan.propres.includes(n) ? chargerFormes(`niveau-${n}`) : {}]).then(([commun, propre]) => {
      if (detruit) return;
      for (const [nom, places] of Object.entries(plan.places[n])) {
        const forme = propre[nom] || commun[nom];
        if (forme) repeter(forme, places, jeux.meubles, PLAFOND.has(nom) ? plafond : groupe);
      }
      if (n === 0) annuaire(groupe);
      e.charge = true;
      montrerEtages();
    }).catch((err) => { delete etages[n]; throw err; });
    return e.pret;
  };
  const annuaire = (groupe) => {
    const { p, lo, hi } = plan.annuaire;
    const t = new THREE.TextureLoader().load(adresse('annuaire.webp'));
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    const cote = jeuSimple('#151a30', 0.5);
    const face = new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.35, clippingPlanes: [haut] });
    const o = new THREE.Mesh(new THREE.BoxGeometry(hi[0] - lo[0], hi[2] - lo[2], hi[1] - lo[1]), [cote, cote, cote, cote, face, cote]);
    o.position.set(p[0] + (lo[0] + hi[0]) / 2, p[1] + (lo[2] + hi[2]) / 2, p[2] - (lo[1] + hi[1]) / 2);
    o.userData.matiere = 'mat';
    objets.push({ material: face, texture: t });
    poser(o, groupe);
  };

  // ---------- Vue ----------
  let vue = null; // null : la tour entière ; sinon le numéro de l'étage ouvert
  let detruit = false;
  const cible = { haut: TOUT, bas: TOUT };
  let enCoupe = false;
  const montrerEtages = () => {
    lignes.visible = vue === null; halo.visible = vue === null;
    for (const { o, famille, niveau } of morceaux) o.visible = vue === null || enCoupe || (niveau <= vue && (famille === 'enveloppe' || niveau >= vue - 1));
    // Vu d'un étage, le terrain est bien trop loin pour que ses ombres comptent.
    site.traverse((o) => { if (o.isMesh) o.castShadow = vue === null && !['verre', 'depoli', 'lueur', 'ecran'].includes(o.userData.matiere); });
    for (const [n, e] of Object.entries(etages)) {
      const ici = vue === null ? +n === TOIT || (+n === 0 && !legere) : +n === vue;
      e.groupe.visible = e.charge && ici;
      e.plafond.visible = vue === null;
    }
  };
  const ombreDe = (n) => {
    if (!ombres[n]) {
      ombres[n] = new THREE.TextureLoader().load(adresse(`ombres-${n}.webp`), () => { if (vue === n) matieres.u.uOmbresForce.value = 1; });
      ombres[n].anisotropy = 4;
    }
    return ombres[n];
  };
  const montrer = (n, { direct = false } = {}) => {
    vue = n;
    const e = PAR_NIVEAU[n];
    cible.haut = e ? e.sol + e.haut : TOUT;
    cible.bas = e ? e.sol + 0.72 : TOUT;
    if (direct) { haut.constant = cible.haut; bas.constant = cible.bas; ouvert = e ? 1 : 0; eclairer(); }
    if (e) {
      matieres.u.uOmbres.value = ombreDe(n); matieres.u.uOmbresY.value = e.sol;
      matieres.u.uOmbresForce.value = ombres[n].image ? 1 : 0;
      decor.cadrerOmbre(0, e.sol, 0, 19, 0.75);
    } else { matieres.u.uOmbresForce.value = 0; decor.cadrerOmbre(10, 24, 6, 62); }
    montrerEtages();
  };

  // ouvert : 0 = la tour vue de dehors, 1 = un étage ouvert.
  let ouvert = 0;
  const eclairer = () => {
    decor.doser(ouvert);
    matieres.u.uOuvert.value = ouvert;
    const { dedans, lampes, etoiles } = decor.ambiance;
    matieres.u.uDedans.value = dedans * (1 + (1 - ouvert) * lampes * 2 - ouvert * etoiles * 0.42);
    halo.material.opacity = 0.75 * lampes ** 2;
    matieres.fumer(0.68 - 0.34 * lampes);
  };
  const regler = (heure) => {
    const a = decor.regler(heure);
    eclairer(); matieres.u.uEnseigne.value = a.enseigne;
    matieres.eclat(a.lampes);
    renderer.toneMappingExposure = a.pose;
    if (vue === null) decor.cadrerOmbre(10, 24, 6, 62); else decor.cadrerOmbre(0, PAR_NIVEAU[vue].sol, 0, 19, 0.75);
    return a;
  };

  // La coupe descend ou remonte en glissant. Renvoie vrai tant qu'elle bouge.
  const animer = (dt, t) => {
    decor.animer(t);
    let bouge = false;
    for (const [plan2, but] of [[haut, cible.haut], [bas, cible.bas]]) {
      const d = but - plan2.constant;
      if (Math.abs(d) < 0.01) { plan2.constant = but; continue; }
      // Pas de pièce coupée en l'air trop longtemps : on part de la pointe de la tour.
      plan2.constant += d * (1 - Math.exp(-dt * 5));
      bouge = true;
    }
    const but = vue === null ? 0 : 1;
    if (ouvert !== but) { ouvert += (but - ouvert) * (1 - Math.exp(-dt * 4)); if (Math.abs(but - ouvert) < 0.005) ouvert = but; eclairer(); }
    if (bouge !== enCoupe) { enCoupe = bouge; montrerEtages(); }
    return bouge;
  };

  // ---------- Habitants ----------
  const chargerGens = async (corps) => {
    const [formes, poses] = await Promise.all([chargerFormes('equipe'), chargerPoses()]);
    if (detruit) return {};
    return Object.fromEntries(Object.entries(corps).map(([id, nom]) => {
      const p = creerPersonne({ forme: formes[nom], noms: poses.noms, parents: poses.parents, corps: poses.gens[nom], matiere: jeux.meubles.gens });
      batiment.add(p.racine);
      return [id, p];
    }));
  };

  // Étage touché par un rayon (clic sur la tour).
  const boite = new THREE.Box3(new THREE.Vector3(-15, 0, -10.5), new THREE.Vector3(15, 53.6, 11));
  const point = new THREE.Vector3();
  const etageTouche = (rayon) => {
    if (!rayon.intersectBox(boite, point)) return null;
    const e = NIVEAUX.find((n) => point.y >= n.sol - 0.4 && point.y < n.sol + (n.n ? 3.25 : 6.4));
    return e ? e.n : null;
  };

  montrer(null, { direct: true });

  return {
    plan, grilles: creerGrilles(plan.grille), decor, matieres, cabines, objets,
    chargerNiveau, chargerGens, montrer, regler, animer, etageTouche,
    get vue() { return vue; },
    get etages() { return etages; },
    detruire: () => {
      detruit = true;
      for (const o of objets) { if (o.isInstancedMesh) o.dispose(); o.geometry?.dispose(); if (o.material && !o.isObject3D) o.material.dispose(); o.texture?.dispose(); }
      cabines.forEach((g) => g.children.forEach((m) => m.geometry.dispose()));
      Object.values(ombres).forEach((t) => t.dispose());
      matieres.detruire(); decor.detruire();
      scene.remove(batiment, site);
    },
  };
}
