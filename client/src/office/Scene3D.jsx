// Vue 3D du bureau (Three.js), style « maquette » : pièce lumineuse vue de trois quarts, murs coupés,
// lumière du jour, ombres douces, personnages chibi en ombrage dessin animé avec contours.
// Le cerveau partagé (brain.js) décide des trajets ; ici on interpole les positions à chaque image
// et on anime marche, assise au poste, frappe au clavier, sauts et clignements.
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TEAM } from './team.js';
import { DESKS, positionAt } from './brain.js';

const S = 50; // unités du plan par mètre
// Le plan est centré sur x = 500 (la grande salle) ; le bureau d'Inès prolonge la pièce à droite.
const to3 = (x, y) => ({ x: (x - 500) / S, z: (y - 330) / S });

// ---------- Matériaux ----------
const cache = new Map();
const memo = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
// Décor : matière douce, éclairée par l'environnement.
const std = (color, o = {}) => memo(`s${color}${JSON.stringify(o)}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...o }));
// Personnages : ombrage dessin animé en 3 tons.
const toonRamp = (() => {
  const t = new THREE.DataTexture(new Uint8Array([110, 185, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
})();
const toon = (color, o = {}) => memo(`t${color}${JSON.stringify(o)}`, () => new THREE.MeshToonMaterial({ color, gradientMap: toonRamp, ...o }));
const OUTLINE = new THREE.MeshBasicMaterial({ color: '#2b2230', side: THREE.BackSide });

function mesh(geo, material, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shadow = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.scale.set(sx, sy, sz);
  m.castShadow = shadow;
  m.receiveShadow = receive;
  return m;
}
// Contour « dessin animé » : copie agrandie de la pièce, faces arrière en sombre.
function outlined(parent, m, k = 1.07) {
  const o = new THREE.Mesh(m.geometry, OUTLINE);
  o.position.copy(m.position);
  o.rotation.copy(m.rotation);
  o.scale.copy(m.scale).multiplyScalar(k);
  parent.add(o, m);
  return m;
}
const rbox = (w, h, d, material, o, r = 0.06) => mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), material, o);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- Personnage chibi ----------
function makeChibi(look) {
  const { skin, hair = 'short', hairColor = '#2b1d14', beard, glasses, hijab, shirt, pants = '#2c3142', headset, bigForehead } = look;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const parts = {};
  const skinM = toon(skin);
  const hairM = toon(hairColor, { side: THREE.DoubleSide });

  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(0.11 * side, 0.42, 0);
    outlined(leg, mesh(new THREE.CapsuleGeometry(0.085, 0.2, 6, 12), toon(pants), { y: -0.16 }));
    outlined(leg, mesh(new THREE.SphereGeometry(0.1, 16, 10), toon('#2a2630'), { y: -0.36, z: 0.04, sy: 0.6, sz: 1.45 }));
    body.add(leg);
    parts[side < 0 ? 'legL' : 'legR'] = leg;
  }
  outlined(body, mesh(new THREE.CapsuleGeometry(0.25, 0.2, 8, 16), toon(shirt), { y: 0.66, sz: 0.85 }));
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0.3 * side, 0.82, 0);
    arm.rotation.z = 0.2 * side;
    outlined(arm, mesh(new THREE.CapsuleGeometry(0.075, 0.18, 6, 10), toon(shirt), { y: -0.13 }));
    outlined(arm, mesh(new THREE.SphereGeometry(0.078, 12, 10), skinM, { y: -0.29 }));
    body.add(arm);
    parts[side < 0 ? 'armL' : 'armR'] = arm;
  }
  if (hijab) outlined(body, mesh(new THREE.CylinderGeometry(0.28, 0.44, 0.36, 24), toon(hijab), { y: 0.86 }), 1.04);

  const head = new THREE.Group();
  head.position.y = bigForehead ? 1.21 : 1.18;
  body.add(head);
  parts.head = head;
  outlined(head, mesh(new THREE.SphereGeometry(0.42, 40, 30), skinM, { sy: bigForehead ? 1.08 : 1 }), 1.045);
  const eyeY = bigForehead ? -0.07 : -0.02;
  if (!hijab) for (const side of [-1, 1]) outlined(head, mesh(new THREE.SphereGeometry(0.075, 12, 10), skinM, { x: 0.41 * side, y: eyeY }), 1.12);

  // Visage : grands yeux brillants, sourcils, joues roses, sourire
  const eyes = new THREE.Group();
  const white = memo('white', () => new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  for (const side of [-1, 1]) {
    eyes.add(mesh(new THREE.SphereGeometry(0.068, 18, 14), toon('#1f1612'), { x: 0.145 * side, y: eyeY, z: 0.38, sy: 1.35, sz: 0.5, shadow: false }));
    eyes.add(mesh(new THREE.SphereGeometry(0.024, 10, 8), white, { x: 0.145 * side + 0.022, y: eyeY + 0.035, z: 0.414, shadow: false }));
    eyes.add(mesh(new THREE.SphereGeometry(0.011, 8, 6), white, { x: 0.145 * side - 0.018, y: eyeY - 0.03, z: 0.414, shadow: false }));
    head.add(mesh(new THREE.CapsuleGeometry(beard ? 0.02 : 0.013, 0.07, 4, 8), toon(hijab ? '#3a2a22' : hairColor), { x: 0.15 * side, y: eyeY + 0.135, z: 0.375, rz: Math.PI / 2 + 0.22 * side, shadow: false }));
    head.add(mesh(new THREE.SphereGeometry(0.055, 12, 10), memo('blush', () => new THREE.MeshBasicMaterial({ color: '#ff8f8f', transparent: true, opacity: 0.5 })), { x: 0.245 * side, y: eyeY - 0.11, z: 0.33, sx: 1.4, sy: 0.65, sz: 0.4, shadow: false }));
  }
  head.add(eyes);
  parts.eyes = eyes;
  const mouthY = beard ? eyeY - 0.2 : eyeY - 0.15;
  head.add(mesh(new THREE.TorusGeometry(0.05, 0.013, 8, 16, Math.PI), toon(beard ? '#f2cfb2' : '#6a2e24'), { y: mouthY, z: beard ? 0.43 : 0.395, rz: Math.PI, shadow: false }));

  const cap = (theta, o = {}) => mesh(new THREE.SphereGeometry(0.448, 36, 18, o.phiStart || 0, o.phiLength || Math.PI * 2, 0, theta), hairM, o.t || {});
  if (hijab) {
    outlined(head, mesh(new THREE.SphereGeometry(0.478, 36, 24, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.8), toon(hijab, { side: THREE.DoubleSide })), 1.03);
  } else if (hair === 'receding') {
    head.add(cap(Math.PI * 0.62, { phiStart: Math.PI / 2 + 1.05, phiLength: Math.PI * 2 - 2.1, t: { sy: bigForehead ? 1.08 : 1 } }));
    head.add(mesh(new THREE.ConeGeometry(0.035, 0.1, 6), hairM, { y: 0.48, z: 0.05, rx: 0.3 }));
  } else {
    const theta = { short: 0.5, buzz: 0.42, puffs: 0.46, long: 0.52, bun: 0.46, curly: 0.5 }[hair] || 0.46;
    head.add(cap(Math.PI * theta, { t: { rx: -0.32 } }));
    if (hair === 'short') for (let i = -2; i <= 2; i++) head.add(mesh(new THREE.ConeGeometry(0.07, 0.17, 6), hairM, { x: i * 0.09, y: 0.36 - Math.abs(i) * 0.03, z: 0.2, rx: 0.9, rz: -i * 0.25 }));
    if (hair === 'puffs') for (const side of [-1, 1]) outlined(head, mesh(new THREE.SphereGeometry(0.2, 18, 14), hairM, { x: 0.34 * side, y: 0.32, z: -0.05 }));
    if (hair === 'bun') outlined(head, mesh(new THREE.SphereGeometry(0.17, 18, 14), hairM, { y: 0.43, z: -0.14 }));
    if (hair === 'long') outlined(head, mesh(new THREE.CapsuleGeometry(0.34, 0.32, 8, 16), hairM, { y: -0.26, z: -0.16, sx: 1.2, sz: 0.6 }), 1.04);
    if (hair === 'locs') {
      // Dreadlocks : mèches qui tombent autour de la tête
      for (let i = 0; i < 13; i++) {
        const a = Math.PI * 0.35 + (i / 12) * Math.PI * 1.3; // de côté à côté, par l'arrière
        const len = 0.42 + (i % 3) * 0.06;
        head.add(mesh(new THREE.CapsuleGeometry(0.045, len, 4, 8), hairM, { x: Math.cos(a) * 0.4, y: -0.02 - len / 2 + 0.2, z: -Math.sin(a) * 0.4, rz: Math.cos(a) * 0.18, rx: -Math.sin(a) * 0.18 }));
      }
    }
    if (hair === 'curly') {
      for (const [x, y, z, r] of [[-0.3, 0.25, 0.05, 0.16], [0.3, 0.25, 0.05, 0.16], [-0.18, 0.38, 0.1, 0.15], [0.18, 0.38, 0.1, 0.15], [0, 0.44, 0, 0.16], [-0.38, 0.02, -0.08, 0.14], [0.38, 0.02, -0.08, 0.14], [-0.3, -0.2, -0.12, 0.13], [0.3, -0.2, -0.12, 0.13], [0, 0.2, -0.32, 0.22]]) {
        outlined(head, mesh(new THREE.SphereGeometry(r, 14, 10), hairM, { x, y, z }));
      }
    }
  }
  if (beard) {
    outlined(head, mesh(new THREE.SphereGeometry(0.44, 32, 14, Math.PI / 2 - 1.25, 2.5, Math.PI * 0.55, Math.PI * 0.33), hairM, { sy: bigForehead ? 1.08 : 1 }), 1.02);
    head.add(mesh(new THREE.CapsuleGeometry(0.024, 0.13, 4, 8), hairM, { y: mouthY + 0.055, z: 0.415, rz: Math.PI / 2 }));
  }
  if (glasses) {
    const g = toon('#18161a');
    for (const side of [-1, 1]) head.add(mesh(new THREE.TorusGeometry(0.1, 0.017, 8, 20), g, { x: 0.145 * side, y: eyeY, z: 0.42, shadow: false }));
    head.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 6), g, { y: eyeY, z: 0.43, rz: Math.PI / 2, shadow: false }));
  }
  if (headset) {
    const hm = toon('#2a2a2e');
    head.add(mesh(new THREE.TorusGeometry(0.5, 0.026, 8, 28, Math.PI), hm));
    for (const side of [-1, 1]) outlined(head, mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.07, 16), hm, { x: 0.49 * side, rz: Math.PI / 2 }));
    head.add(mesh(new THREE.CapsuleGeometry(0.012, 0.28, 4, 6), hm, { x: -0.36, y: -0.2, z: 0.22, rx: 1.2, rz: -0.6 }));
    head.add(mesh(new THREE.SphereGeometry(0.032, 10, 8), toon('#e08a7e'), { x: -0.2, y: -0.27, z: 0.36 }));
  }
  // Ombre douce au sol, lisible même hors de la lumière directe
  root.add(mesh(new THREE.CircleGeometry(0.34, 24), memo('blob', () => new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.2, depthWrite: false })), { y: 0.012, rx: -Math.PI / 2, shadow: false, receive: false }));
  return { root, body, parts };
}

// ---------- Décor ----------
function buildRoom(scene) {
  const g = new THREE.Group();
  scene.add(g);
  // Socle de la maquette : parquet clair sur une dalle
  const wood = canvasTexture(1024, 1024, (c) => {
    const tones = ['#d8b48a', '#cfa97c', '#ddbb93', '#d2ad83'];
    for (let i = 0; i < 16; i++) {
      for (let k = 0; k < 3; k++) {
        c.fillStyle = tones[(i + k) % tones.length];
        c.fillRect(((i * 379 + k * 360) % 1024), i * 64, 360, 63);
        c.fillRect(((i * 379 + k * 360) % 1024) - 1024, i * 64, 360, 63);
      }
      c.fillStyle = 'rgba(120,80,50,.35)';
      c.fillRect(0, i * 64 + 63, 1024, 1);
      for (let k = 0; k < 3; k++) c.fillRect(((i * 379 + k * 360) % 1024), i * 64, 2, 64);
    }
  });
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
  wood.repeat.set(6, 2.4);
  const side = std('#8a6446');
  g.add(mesh(new THREE.BoxGeometry(27, 0.4, 10.4), [side, side, new THREE.MeshStandardMaterial({ map: wood, roughness: 0.65 }), side, side, side], { x: 2.3, y: -0.2, z: 0.5, shadow: false }));
  // Murs coupés (fond et gauche), crème chaud, plinthes
  g.add(mesh(new THREE.BoxGeometry(27, 4.2, 0.25), std('#efe4d3'), { x: 2.3, y: 2.1, z: -4.58 }));
  g.add(mesh(new THREE.BoxGeometry(0.25, 4.2, 10.4), std('#e6d8c4'), { x: -11.33, y: 2.1, z: 0.5 }));
  g.add(mesh(new THREE.BoxGeometry(27, 0.16, 0.06), std('#c9b49a'), { x: 2.3, y: 0.08, z: -4.43, shadow: false }));
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.16, 10.4), std('#c9b49a'), { x: -11.18, y: 0.08, z: 0.5, shadow: false }));
  // Tapis sous les postes de travail
  for (const z of [-1.0, 2.8]) g.add(rbox(15.6, 0.02, 2.5, std('#c3ccd6', { roughness: 1 }), { x: -1.6, y: 0.011, z, shadow: false }, 0.01));
  // Fenêtres lumineuses
  const sky = canvasTexture(256, 256, (c) => {
    const gr = c.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#8ec5ff');
    gr.addColorStop(1, '#e8f4ff');
    c.fillStyle = gr;
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = 'rgba(255,255,255,.85)';
    for (const [x, y, r] of [[60, 70, 22], [85, 62, 28], [112, 72, 20], [180, 120, 16], [198, 112, 22]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
  });
  for (const x of [-2.2, 1.2]) {
    g.add(rbox(2.6, 2.1, 0.12, std('#fbf7f0'), { x, y: 2.25, z: -4.42, shadow: false }, 0.04));
    g.add(mesh(new THREE.PlaneGeometry(2.36, 1.86), new THREE.MeshBasicMaterial({ map: sky }), { x, y: 2.25, z: -4.35, shadow: false }));
    g.add(mesh(new THREE.BoxGeometry(0.06, 1.86, 0.04), std('#fbf7f0'), { x, y: 2.25, z: -4.33, shadow: false }));
    g.add(mesh(new THREE.BoxGeometry(2.36, 0.06, 0.04), std('#fbf7f0'), { x, y: 2.25, z: -4.33, shadow: false }));
    g.add(rbox(2.8, 0.08, 0.3, std('#fbf7f0'), { x, y: 1.17, z: -4.32 }, 0.02));
  }
  // Tableau « objectif du mois »
  const board = canvasTexture(640, 360, (c) => {
    c.fillStyle = '#fbfcfe';
    c.fillRect(0, 0, 640, 360);
    c.fillStyle = '#24304a';
    c.font = 'bold 44px Montserrat, sans-serif';
    c.fillText('OBJECTIF DU MOIS', 36, 74);
    c.fillStyle = '#d0553f';
    c.font = '600 38px Montserrat, sans-serif';
    c.fillText('40 RDV · BTP · Immo', 36, 132);
    c.strokeStyle = '#2f8a7a';
    c.lineWidth = 9;
    c.lineCap = 'round';
    c.beginPath();
    [[46, 310], [150, 268], [250, 300], [360, 210], [470, 228], [590, 150]].forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
    for (const [x, y, col] of [[520, 300, '#f2c14e'], [570, 290, '#f08ab0'], [545, 250, '#8ec5ff']]) { c.fillStyle = col; c.fillRect(x - 22, y - 22, 44, 44); }
  });
  g.add(rbox(3.4, 1.95, 0.08, std('#d7dde6', { metalness: 0.3, roughness: 0.4 }), { x: -6.4, y: 2.25, z: -4.42, shadow: false }, 0.03));
  g.add(mesh(new THREE.PlaneGeometry(3.2, 1.8), new THREE.MeshStandardMaterial({ map: board, roughness: 0.4 }), { x: -6.4, y: 2.25, z: -4.37, shadow: false }));
  // Enseigne lumineuse « Le QG »
  const neon = canvasTexture(512, 192, (c) => {
    c.font = '700 118px "Cormorant Garamond", Georgia, serif';
    c.textAlign = 'center';
    c.shadowColor = '#ff8a4c';
    c.shadowBlur = 10;
    c.fillStyle = '#e0703f';
    c.fillText('Le QG', 256, 128);
    c.shadowBlur = 0;
    c.fillStyle = '#ffb07f';
    c.fillText('Le QG', 256, 126);
  });
  g.add(mesh(new THREE.PlaneGeometry(2.8, 1.05), new THREE.MeshBasicMaterial({ map: neon, transparent: true, toneMapped: false }), { x: 4.9, y: 2.85, z: -4.43, shadow: false }));
  new THREE.TextureLoader().load('/sk-mark.png', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    g.add(mesh(new THREE.PlaneGeometry(0.9, 0.58), new THREE.MeshBasicMaterial({ map: t, transparent: true, color: '#7a5a44' }), { x: 4.9, y: 1.85, z: -4.43, shadow: false }));
  });
  // Horloge
  g.add(mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.07, 36), std('#fffdf9'), { x: 8.3, y: 2.9, z: -4.41, rx: Math.PI / 2, shadow: false }));
  g.add(mesh(new THREE.TorusGeometry(0.42, 0.04, 8, 36), std('#3a3f4b'), { x: 8.3, y: 2.9, z: -4.38, shadow: false }));
  g.add(mesh(new THREE.BoxGeometry(0.035, 0.28, 0.02), std('#24304a'), { x: 8.3, y: 3.02, z: -4.35, shadow: false }));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.035, 0.02), std('#24304a'), { x: 8.4, y: 2.9, z: -4.35, shadow: false }));
  // Bibliothèque sur le mur de gauche
  const shelf = new THREE.Group();
  shelf.position.set(-10.9, 0, -1.6);
  g.add(shelf);
  shelf.add(rbox(0.5, 2.6, 2.2, std('#a77b57'), { y: 1.3 }, 0.03));
  const bookCols = ['#c0533f', '#2f6f8a', '#f2c14e', '#3f8a5a', '#7d5ea0', '#e08a7e', '#24304a'];
  for (let r = 0; r < 4; r++) {
    shelf.add(mesh(new THREE.BoxGeometry(0.52, 0.04, 2.1), std('#8a6446'), { x: 0.02, y: 0.3 + r * 0.62, shadow: false }));
    let z = -0.95;
    for (let b = 0; z < 0.88; b++) {
      const w = 0.08 + ((r * 7 + b * 3) % 5) * 0.02;
      const h = 0.36 + ((r + b * 5) % 4) * 0.05;
      shelf.add(mesh(new THREE.BoxGeometry(0.32, h, w), std(bookCols[(r * 3 + b) % bookCols.length]), { x: 0.12, y: 0.32 + r * 0.62 + h / 2, z: z + w / 2 }));
      z += w + 0.015;
    }
  }
  // Affiche encadrée (mur de gauche)
  const poster = canvasTexture(256, 340, (c) => {
    c.fillStyle = '#24304a'; c.fillRect(0, 0, 256, 340);
    c.fillStyle = '#c99272'; c.beginPath(); c.arc(128, 140, 70, 0, 7); c.fill();
    c.fillStyle = '#f2c14e'; c.fillRect(70, 230, 116, 18);
    c.fillStyle = '#efe4d3'; c.font = 'bold 26px Montserrat, sans-serif'; c.textAlign = 'center'; c.fillText('AUTOMATISE', 128, 300);
  });
  g.add(rbox(0.06, 1.45, 1.1, std('#2a2630'), { x: -11.18, y: 2.3, z: 2.2, shadow: false }, 0.02));
  g.add(mesh(new THREE.PlaneGeometry(0.98, 1.32), new THREE.MeshStandardMaterial({ map: poster }), { x: -11.14, y: 2.3, z: 2.2, ry: Math.PI / 2, shadow: false }));
  // Coin café
  g.add(rbox(3.2, 0.95, 0.85, std('#5f6f7f'), { x: 8.6, y: 0.48, z: -3.95 }, 0.04));
  g.add(rbox(3.3, 0.07, 0.95, std('#f4efe7', { roughness: 0.35 }), { x: 8.6, y: 0.98, z: -3.95 }, 0.02));
  g.add(rbox(0.5, 0.65, 0.45, std('#2c2c32', { metalness: 0.4, roughness: 0.35 }), { x: 8.2, y: 1.34, z: -4.05 }, 0.05));
  g.add(mesh(new THREE.PlaneGeometry(0.22, 0.1), new THREE.MeshBasicMaterial({ color: '#ff9b7a', toneMapped: false }), { x: 8.2, y: 1.5, z: -3.82, shadow: false }));
  for (const [x, col] of [[7.5, '#fffdf9'], [9.0, '#c99272'], [9.3, '#8ec5ff']]) g.add(mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.15, 16), std(col), { x, y: 1.09, z: -3.8 }));
  g.add(rbox(0.9, 2.1, 0.85, std('#e9edf1', { roughness: 0.35 }), { x: 10.55, y: 1.05, z: -3.95 }, 0.06));
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.5, 0.04), std('#9aa3b5'), { x: 10.2, y: 1.4, z: -3.5 }));
  // Coin détente : tapis rond, canapé, table basse
  g.add(mesh(new THREE.CircleGeometry(2.1, 48), std('#d9a78f', { roughness: 1 }), { x: 8.3, y: 0.012, z: 2.2, rx: -Math.PI / 2, sx: 1.25, shadow: false }));
  const couch = std('#5e8a7f');
  g.add(rbox(3, 0.42, 0.95, couch, { x: 8.3, y: 0.32, z: 1.35 }, 0.12));
  g.add(rbox(3, 0.75, 0.32, couch, { x: 8.3, y: 0.6, z: 0.85 }, 0.12));
  for (const s of [-1, 1]) g.add(rbox(0.32, 0.62, 1.1, couch, { x: 8.3 + 1.5 * s, y: 0.4, z: 1.28 }, 0.12));
  for (const [x, col] of [[7.5, '#f2c14e'], [9.1, '#f08ab0']]) g.add(rbox(0.5, 0.45, 0.16, std(col), { x, y: 0.72, z: 1.05, rx: -0.25 }, 0.08));
  g.add(rbox(1.3, 0.08, 0.7, std('#a77b57'), { x: 9.1, y: 0.42, z: 2.55 }, 0.03));
  for (const [x, z] of [[-0.55, -0.28], [0.55, -0.28], [-0.55, 0.28], [0.55, 0.28]]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8), std('#3a3f4b'), { x: 9.1 + x, y: 0.2, z: 2.55 + z }));
  // Imprimante
  g.add(rbox(0.95, 0.75, 0.75, std('#5f6f7f'), { x: -9.9, y: 0.38, z: 0.5 }, 0.04));
  g.add(rbox(1, 0.42, 0.8, std('#eef1f5', { roughness: 0.4 }), { x: -9.9, y: 0.96, z: 0.5 }, 0.06));
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.02, 0.32), std('#ffffff'), { x: -9.9, y: 1.18, z: 0.62 }));
  // Boîte aux lettres
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 10), std('#3a3f4b', { metalness: 0.5 }), { x: 9.7, y: 0.5, z: 4.15 }));
  g.add(rbox(0.65, 0.72, 0.5, std('#d0553f', { roughness: 0.45 }), { x: 9.7, y: 1.3, z: 4.15 }, 0.12));
  g.add(mesh(new THREE.BoxGeometry(0.38, 0.06, 0.02), std('#5b1a14'), { x: 9.7, y: 1.46, z: 4.41, shadow: false }));
  // Grandes plantes
  for (const [x, z, s] of [[-10.4, -3.9, 1.25], [10.55, -0.9, 1.1], [5.9, 4.55, 0.95], [-10.4, 4.55, 1]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.3 * s, 0.22 * s, 0.55 * s, 20), std('#e9ddd0'), { x, y: 0.275 * s, z }));
    for (const [dx, dy, dz, r, col] of [[0, 0.95, 0, 0.42, '#4e9a62'], [0.22, 1.25, 0.1, 0.32, '#5fb070'], [-0.22, 1.2, -0.08, 0.3, '#3f8a5a'], [0.05, 1.55, -0.05, 0.25, '#6cbc7c']]) {
      g.add(mesh(new THREE.IcosahedronGeometry(r * s, 1), std(col, { flatShading: true }), { x: x + dx * s, y: dy * s, z: z + dz * s }));
    }
  }
  // Suspensions au-dessus des postes
  const bulb = new THREE.MeshBasicMaterial({ color: '#fff1d6', toneMapped: false });
  for (const x of [-6.8, -3.2, 0.4, 4.0]) {
    for (const z of [-0.8, 3.0]) {
      g.add(mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.8, 4), std('#2a2630'), { x, y: 4.2, z, shadow: false }));
      g.add(mesh(new THREE.ConeGeometry(0.32, 0.32, 24, 1, true), std('#24304a', { side: THREE.DoubleSide }), { x, y: 3.7, z, shadow: false }));
      g.add(mesh(new THREE.SphereGeometry(0.11, 12, 8), bulb, { x, y: 3.56, z, shadow: false }));
    }
  }
}

// Bureau vitré de la direction (Inès) : cloisons en verre avec porte, grand bureau, fauteuils, plante.
function buildBossOffice(scene, agent) {
  const g = new THREE.Group();
  scene.add(g);
  const verre = memo('verre', () => new THREE.MeshStandardMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.1, depthWrite: false }));
  const cadre = std('#2a2e38', { metalness: 0.5, roughness: 0.4 });
  const H = 2.7;
  const vitre = (x, z, w, d) => {
    g.add(mesh(new THREE.BoxGeometry(w, H, d), verre, { x, y: H / 2, z, shadow: false, receive: false }));
    g.add(mesh(new THREE.BoxGeometry(w + 0.04, 0.06, d + 0.04), cadre, { x, y: H, z, shadow: false }));
    g.add(mesh(new THREE.BoxGeometry(w + 0.04, 0.05, d + 0.04), cadre, { x, y: 0.03, z, shadow: false }));
  };
  // Cloison de gauche (porte entre z = -0,6 et 0,6) et cloison avant
  vitre(11.6, -2.52, 0.05, 3.86);
  vitre(11.6, 0.8, 0.05, 0.4);
  vitre(13.5, 1.0, 3.8, 0.05);
  for (const [x, z] of [[11.6, -4.45], [11.6, -0.6], [11.6, 0.6], [11.6, 1.0], [15.38, 1.0]]) g.add(mesh(new THREE.BoxGeometry(0.07, H, 0.07), cadre, { x, y: H / 2, z }));
  g.add(mesh(new THREE.BoxGeometry(0.07, 0.07, 1.2), cadre, { x: 11.6, y: 2.2, z: 0, shadow: false }));
  // Plaque « Direction » sur la vitre
  const plaque = canvasTexture(512, 128, (c) => {
    c.fillStyle = 'rgba(36,48,74,.88)'; c.fillRect(0, 0, 512, 128);
    c.fillStyle = agent.color; c.font = '600 54px "Cormorant Garamond", Georgia, serif'; c.textAlign = 'center'; c.fillText('Direction', 256, 62);
    c.fillStyle = '#efe4d3'; c.font = '600 30px Montserrat, sans-serif'; c.fillText(`${agent.nom} · superviseure`, 256, 104);
  });
  g.add(mesh(new THREE.PlaneGeometry(1.5, 0.38), new THREE.MeshBasicMaterial({ map: plaque, transparent: true }), { x: 13.5, y: 1.95, z: 1.03, shadow: false }));
  // Sol : tapis rond, éclairage chaud
  g.add(mesh(new THREE.CircleGeometry(1.7, 48), std('#2f3e63', { roughness: 1 }), { x: 13.5, y: 0.013, z: -1.6, rx: -Math.PI / 2, shadow: false }));
  // Grand bureau en noyer, pieds noirs
  const desk = new THREE.Group();
  const [x0, y0] = DESKS.superviseur;
  const { x, z } = to3(x0, y0);
  desk.position.set(x, 0, z);
  g.add(desk);
  desk.add(rbox(2.9, 0.1, 1.05, std('#6b4630', { roughness: 0.45 }), { y: 0.82, z: 0.5 }, 0.04));
  for (const lx of [-1.3, 1.3]) desk.add(rbox(0.09, 0.8, 0.95, cadre, { x: lx, y: 0.4, z: 0.5 }, 0.02));
  desk.add(rbox(2.6, 0.5, 0.05, std('#6b4630'), { y: 0.52, z: 1.0 }, 0.01));
  desk.add(rbox(0.62, 0.025, 0.42, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { x: -0.35, y: 0.88, z: 0.3 }, 0.01));
  const lid = new THREE.Group();
  lid.position.set(-0.35, 0.89, 0.5);
  lid.rotation.x = 0.28;
  desk.add(lid);
  lid.add(rbox(0.62, 0.4, 0.025, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { y: 0.2 }, 0.01));
  const logo = new THREE.MeshBasicMaterial({ color: agent.color, transparent: true, opacity: 0.15, toneMapped: false });
  lid.add(mesh(new THREE.CircleGeometry(0.055, 20), logo, { y: 0.21, z: 0.014, shadow: false }));
  // Lampe de bureau, dossier, tasse, plaque
  desk.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.03, 16), std('#2a2e38'), { x: 1.0, y: 0.88, z: 0.25 }));
  desk.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 8), std('#2a2e38'), { x: 1.0, y: 1.1, z: 0.25 }));
  desk.add(mesh(new THREE.ConeGeometry(0.16, 0.18, 20, 1, true), std('#c99272', { side: THREE.DoubleSide, metalness: 0.4 }), { x: 1.0, y: 1.35, z: 0.3, rx: 0.4 }));
  desk.add(rbox(0.36, 0.04, 0.27, std('#f0a3c0'), { x: 0.4, y: 0.88, z: 0.5, ry: -0.2 }, 0.01));
  desk.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 16), std('#fffdf9'), { x: 0.75, y: 0.93, z: 0.75 }));
  // Fauteuil de direction (dossier haut)
  const chair = new THREE.Group();
  chair.position.set(0, 0, -0.2);
  desk.add(chair);
  const cuir = std('#3a2a2e', { roughness: 0.5 });
  chair.add(rbox(0.7, 0.14, 0.62, cuir, { y: 0.38 }, 0.06));
  chair.add(rbox(0.7, 0.95, 0.12, cuir, { y: 0.92, z: -0.3, rx: -0.1 }, 0.06));
  for (const sx of [-1, 1]) chair.add(rbox(0.08, 0.2, 0.5, cuir, { x: 0.38 * sx, y: 0.55, z: -0.02 }, 0.03));
  chair.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 8), std('#9aa3b5', { metalness: 0.6 }), { y: 0.2 }));
  // Deux fauteuils visiteurs face au bureau
  for (const vx of [-0.95, 0.95]) {
    const a = new THREE.Group();
    a.position.set(x + vx, 0, z + 1.65);
    a.rotation.y = Math.PI;
    g.add(a);
    a.add(rbox(0.62, 0.32, 0.6, std('#c99272'), { y: 0.3 }, 0.1));
    a.add(rbox(0.62, 0.5, 0.14, std('#c99272'), { y: 0.62, z: -0.26 }, 0.07));
  }
  // Meuble bas et cadres sur le mur du fond, grande plante, lampadaire
  g.add(rbox(2.2, 0.75, 0.45, std('#6b4630'), { x: 13.6, y: 0.38, z: -4.2 }, 0.03));
  for (const [cx, col] of [[12.9, '#f2c14e'], [13.6, '#8ec5ff'], [14.3, '#f08ab0']]) {
    g.add(rbox(0.5, 0.65, 0.04, std('#2a2630'), { x: cx, y: 2.1, z: -4.43, shadow: false }, 0.01));
    g.add(mesh(new THREE.PlaneGeometry(0.4, 0.55), std(col), { x: cx, y: 2.1, z: -4.4, shadow: false }));
  }
  for (const [dx, dy, dz, r, col] of [[0, 1.05, 0, 0.48, '#4e9a62'], [0.25, 1.4, 0.1, 0.36, '#5fb070'], [-0.2, 1.35, -0.1, 0.33, '#3f8a5a']]) g.add(mesh(new THREE.IcosahedronGeometry(r, 1), std(col, { flatShading: true }), { x: 14.85 + dx, y: dy, z: 0.45 + dz }));
  g.add(mesh(new THREE.CylinderGeometry(0.32, 0.25, 0.6, 20), std('#e9ddd0'), { x: 14.85, y: 0.3, z: 0.45 }));
  g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.9, 8), std('#2a2e38'), { x: 12.1, y: 0.95, z: -3.9 }));
  g.add(mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshBasicMaterial({ color: '#fff1d6', toneMapped: false }), { x: 12.1, y: 1.95, z: -3.9, shadow: false }));
  const l = new THREE.PointLight('#ffd6a8', 5, 7, 1.6);
  l.position.set(13.5, 2.6, -1.8);
  scene.add(l);
  return logo;
}

function buildDesk(scene, id, agent) {
  const [x0, y0] = DESKS[id];
  const { x, z } = to3(x0, y0);
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  scene.add(g);
  // Plateau et pieds ; le personnage s'assoit derrière, face à la pièce.
  g.add(rbox(2.4, 0.08, 0.9, std('#e8d2b4', { roughness: 0.55 }), { y: 0.8, z: 0.45 }, 0.03));
  for (const lx of [-1.1, 1.1]) g.add(rbox(0.07, 0.78, 0.8, std('#fbf7f0'), { x: lx, y: 0.39, z: 0.45 }, 0.02));
  g.add(rbox(2.2, 0.45, 0.04, std('#fbf7f0'), { y: 0.5, z: 0.86 }, 0.01));
  // Ordinateur portable (on voit le dos de l'écran, bas : le visage reste visible ; le logo s'allume au travail)
  g.add(rbox(0.62, 0.025, 0.42, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { x: -0.3, y: 0.855, z: 0.28 }, 0.01));
  const lid = new THREE.Group();
  lid.position.set(-0.3, 0.87, 0.48);
  lid.rotation.x = 0.28;
  g.add(lid);
  lid.add(rbox(0.62, 0.4, 0.025, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { y: 0.2 }, 0.01));
  const logo = new THREE.MeshBasicMaterial({ color: agent.color, transparent: true, opacity: 0.15, toneMapped: false });
  lid.add(mesh(new THREE.CircleGeometry(0.055, 20), logo, { y: 0.21, z: 0.014, shadow: false }));
  // Tasse, carnet, petite plante, plaque au nom
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 16), std(agent.color), { x: 0.55, y: 0.9, z: 0.3 }));
  g.add(rbox(0.32, 0.02, 0.24, std('#fffdf9'), { x: 0.2, y: 0.85, z: 0.35, ry: 0.25 }, 0.005));
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.12, 12), std('#e9ddd0'), { x: 0.95, y: 0.9, z: 0.6 }));
  g.add(mesh(new THREE.IcosahedronGeometry(0.12, 1), std('#5fb070', { flatShading: true }), { x: 0.95, y: 1.05, z: 0.6 }));
  const plate = canvasTexture(256, 64, (c) => {
    c.fillStyle = '#24304a'; c.fillRect(0, 0, 256, 64);
    c.fillStyle = agent.color; c.font = 'bold 34px Montserrat, sans-serif'; c.textAlign = 'center'; c.fillText(agent.nom, 128, 44);
  });
  g.add(mesh(new THREE.PlaneGeometry(0.6, 0.15), new THREE.MeshBasicMaterial({ map: plate }), { y: 0.55, z: 0.885, shadow: false }));
  // Chaise de bureau
  const chair = new THREE.Group();
  chair.position.set(0, 0, -0.2);
  g.add(chair);
  chair.add(rbox(0.6, 0.1, 0.55, std('#3b4252'), { y: 0.36 }, 0.05));
  chair.add(rbox(0.6, 0.62, 0.09, std('#3b4252'), { y: 0.74, z: -0.27, rx: -0.08 }, 0.05));
  chair.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 8), std('#9aa3b5', { metalness: 0.6 }), { y: 0.2 }));
  for (let i = 0; i < 5; i++) chair.add(mesh(new THREE.BoxGeometry(0.04, 0.03, 0.32), std('#2a2e38'), { y: 0.06, x: Math.sin((i * Math.PI * 2) / 5) * 0.14, z: Math.cos((i * Math.PI * 2) / 5) * 0.14, ry: (i * Math.PI * 2) / 5 }));
  return logo;
}

// ---------- Étiquettes (bulle, icône, nom) ----------
function makeLabel(agent) {
  const el = document.createElement('div');
  el.className = 'lbl3d';
  el.style.setProperty('--agent', agent.color);
  const say = document.createElement('div');
  say.className = 'say3d';
  const emote = document.createElement('div');
  emote.className = 'emote3d';
  const dots = document.createElement('div');
  dots.className = 'typing-dots';
  dots.innerHTML = '<i></i><i></i><i></i>';
  const name = document.createElement('div');
  name.className = 'name3d';
  name.textContent = agent.nom;
  el.append(say, emote, dots, name);
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 1);
  obj.position.set(0, 1.8, 0);
  return { obj, say, emote, dots, shown: { say: null, len: -1, emote: null, dots: null } };
}

export default function Scene3D({ brain }) {
  const box3d = useRef(null);
  const brainRef = useRef(brain);
  brainRef.current = brain;

  useEffect(() => {
    const host = box3d.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    host.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = 'labels3d';
    host.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;

    // Caméra « maquette » : trois quarts, focale longue (peu de déformation).
    const camera = new THREE.PerspectiveCamera(26, 16 / 9, 0.5, 120);
    camera.position.set(8.5, 19.5, 28.5);
    const controls = new OrbitControls(camera, labels.domElement);
    controls.target.set(2.9, 0, 0.4);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 12;
    controls.maxDistance = 46;
    controls.minPolarAngle = 0.45;
    controls.maxPolarAngle = 1.15;
    controls.minAzimuthAngle = -0.8;
    controls.maxAzimuthAngle = 1.0;
    controls.update();

    // Lumière du jour, ciel doux, suspensions chaudes, néon
    scene.add(new THREE.HemisphereLight('#fff4e4', '#b8957a', 0.9));
    const sun = new THREE.DirectionalLight('#ffe7c4', 2.6);
    sun.position.set(-7, 14, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 10, bottom: -10, near: 1, far: 50 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    scene.add(sun);
    for (const [x, z] of [[-5, 1], [2.2, 1], [8.5, -2.5]]) {
      const l = new THREE.PointLight('#ffd6a8', 6, 9, 1.6);
      l.position.set(x, 3, z);
      scene.add(l);
    }
    const neonLight = new THREE.PointLight('#ff9e6e', 4, 6, 2);
    neonLight.position.set(4.9, 2.8, -3.9);
    scene.add(neonLight);

    buildRoom(scene);
    const logos = Object.fromEntries(TEAM.filter((a) => DESKS[a.id]).map((a) => [a.id, a.id === 'superviseur' ? buildBossOffice(scene, a) : buildDesk(scene, a.id, a)]));
    const people = Object.fromEntries(TEAM.map((a, i) => {
      const c = makeChibi(a.look);
      c.root.scale.setScalar(1.15);
      const lbl = makeLabel(a);
      c.root.add(lbl.obj);
      scene.add(c.root);
      return [a.id, { ...c, lbl, heading: 0, seat: 0, phase: i * 0.53 }];
    }));

    const resize = () => {
      const w = host.clientWidth;
      const h = Math.round(w * 0.58);
      host.style.height = `${h}px`;
      renderer.setSize(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf;
    const clock = new THREE.Clock();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      const nowMs = Date.now();
      const { rt, speakers } = brainRef.current;
      for (const a of TEAM) {
        const s = rt[a.id];
        const p = people[a.id];
        const pos = positionAt(s, nowMs);
        const { x, z } = to3(pos.x, pos.y);
        const moving = s.walking && nowMs < s.t0 + s.dur * 1000;
        const atDesk = s.at === 'seat' && !moving;
        const working = nowMs < s.busyUntil && atDesk;
        // Orientation : vers la destination en marche, vers la pièce sinon.
        let target = 0;
        if (moving) {
          const d = to3(s.x, s.y);
          const f = to3(s.fx, s.fy);
          target = Math.atan2(d.x - f.x, d.z - f.z);
        }
        let diff = target - p.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        p.heading += diff * 0.16;
        p.root.rotation.y = p.heading;
        // Assis à son poste : jambes repliées sous le bureau
        p.seat += ((atDesk ? 1 : 0) - p.seat) * 0.12;
        const jt = (nowMs - s.jumpAt) / 700;
        const hop = jt >= 0 && jt < 1 ? Math.abs(Math.sin(jt * Math.PI * 2)) * 0.35 : 0;
        p.root.position.set(x, hop - p.seat * 0.06, z);
        const w = t * 12;
        if (moving) {
          p.parts.legL.rotation.x = Math.sin(w) * 0.65;
          p.parts.legR.rotation.x = -Math.sin(w) * 0.65;
          p.parts.armL.rotation.x = -Math.sin(w) * 0.55;
          p.parts.armR.rotation.x = Math.sin(w) * 0.55;
          p.body.position.y = Math.abs(Math.sin(w)) * 0.055;
          p.body.rotation.z = Math.sin(w) * 0.03;
        } else {
          const legs = -1.45 * p.seat;
          p.parts.legL.rotation.x += (legs - p.parts.legL.rotation.x) * 0.2;
          p.parts.legR.rotation.x += (legs - p.parts.legR.rotation.x) * 0.2;
          const typing = working ? -1.05 : 0;
          p.parts.armL.rotation.x = typing + (working ? Math.sin(t * 22) * 0.13 : Math.sin(t * 1.6 + p.phase) * 0.05);
          p.parts.armR.rotation.x = typing + (working ? Math.sin(t * 22 + 1.6) * 0.13 : -Math.sin(t * 1.6 + p.phase) * 0.05);
          p.body.position.y = Math.sin(t * 2 + p.phase) * 0.008;
          p.body.rotation.z *= 0.85;
        }
        p.parts.head.rotation.z = working ? Math.sin(t * 1.2 + p.phase) * 0.05 : Math.sin(t * 0.7 + p.phase) * 0.03;
        p.parts.head.rotation.x = working ? 0.08 : 0;
        p.parts.eyes.scale.y = (t + p.phase) % 4.2 < 0.12 ? 0.12 : 1;
        if (logos[a.id]) logos[a.id].opacity += ((working ? 1 : 0.15) - logos[a.id].opacity) * 0.08;
        // Étiquette : bulle (texte tapé lettre par lettre), icône ou points de frappe
        const l = p.lbl;
        const speaking = speakers.has(a.id);
        const text = speaking ? s.say : null;
        if (text !== l.shown.say) { l.shown.say = text; l.shown.len = -1; l.sayStart = nowMs; l.say.style.display = text ? 'block' : 'none'; }
        if (text) {
          const len = Math.min(text.length, Math.floor((nowMs - l.sayStart) / 9));
          if (len !== l.shown.len) { l.shown.len = len; l.say.textContent = text.slice(0, len); }
        }
        const emote = !speaking && s.emote ? s.emote : null;
        if (emote !== l.shown.emote) { l.shown.emote = emote; l.emote.textContent = emote || ''; l.emote.style.display = emote ? 'block' : 'none'; }
        const dots = !speaking && !emote && working;
        if (dots !== l.shown.dots) { l.shown.dots = dots; l.dots.style.display = dots ? 'flex' : 'none'; }
      }
      neonLight.intensity = 4 + Math.sin(t * 3) * 0.3;
      controls.update();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
      host.innerHTML = '';
    };
  }, []);

  return <div className="scene3d" ref={box3d} title="Fais glisser pour tourner, molette pour zoomer" />;
}
