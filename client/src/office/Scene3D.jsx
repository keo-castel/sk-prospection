// Vue 3D de la villa (Three.js), style « maquette » vue de trois quarts, murs coupés : open space,
// bureau vitré de la direction, dortoir, terrasse avec piscine ; jour et nuit (heure de Paris).
// Le cerveau partagé (brain.js) décide des trajets ; ici on interpole les positions à chaque image
// et on anime marche, assise, sommeil, baignade, frappe au clavier, sauts et clignements.
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TEAM } from './team.js';
import { DESKS, BED_OF, positionAt } from './brain.js';
import { W, H, ROOMS, WALLS, DOORS, FURNITURE, LOUNGERS, BEDS, SPOTS, PARASOL } from './villa.js';

const S = 50; // unités du plan par mètre
// Le plan est centré sur le milieu de la villa.
const to3 = (x, y) => ({ x: (x - W / 2) / S, z: (y - H / 2) / S });
// Rectangle du plan → centre et dimensions en mètres.
const box3 = (r) => ({ x: ((r.x0 + r.x1) / 2 - W / 2) / S, z: ((r.y0 + r.y1) / 2 - H / 2) / S, w: (r.x1 - r.x0) / S, d: (r.y1 - r.y0) / S });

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
  const { skin, hair = 'short', hairColor = '#2b1d14', beard, glasses, hijab, shirt, pants = '#2c3142', headset, bigForehead, cap: capColor } = look;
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
  if (capColor) {
    // Casquette à l'envers : calotte, visière vers l'arrière, bouton.
    const cm = toon(capColor);
    outlined(head, mesh(new THREE.SphereGeometry(0.47, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.4), cm, { y: 0.03, rx: -0.12 }), 1.03);
    outlined(head, mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.035, 24, 1, false, Math.PI * 0.5, Math.PI), cm, { y: 0.2, z: -0.3, rx: 0.25, sx: 1, sz: 0.9 }), 1.05);
    head.add(mesh(new THREE.SphereGeometry(0.035, 8, 6), cm, { y: 0.48, rx: -0.12 }));
    head.add(mesh(new THREE.TorusGeometry(0.09, 0.012, 6, 16, Math.PI), toon('#eef1f6'), { y: 0.3, z: 0.36, rx: -0.6, shadow: false }));
  }
  // Ombre douce au sol, lisible même hors de la lumière directe
  parts.blob = mesh(new THREE.CircleGeometry(0.34, 24), memo('blob', () => new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.2, depthWrite: false })), { y: 0.012, rx: -Math.PI / 2, shadow: false, receive: false });
  root.add(parts.blob);
  return { root, body, parts };
}


// ---------- Textures ----------
function makeTextures() {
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
  const teak = canvasTexture(1024, 512, (c) => {
    const tones = ['#b07a4f', '#a8724a', '#b8845a', '#a36e46'];
    for (let i = 0; i < 16; i++) {
      c.fillStyle = tones[i % 4];
      c.fillRect(0, i * 32, 1024, 31);
      c.fillStyle = 'rgba(60,35,20,.5)';
      c.fillRect(0, i * 32 + 31, 1024, 1);
      for (let k = 0; k < 2; k++) c.fillRect((i * 337 + k * 512) % 1024, i * 32, 2, 32);
    }
  });
  const carpet = (base, dot) => canvasTexture(128, 128, (c) => {
    c.fillStyle = base;
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = dot;
    for (let y = 8; y < 128; y += 16) for (let x = 8; x < 128; x += 16) { c.beginPath(); c.arc(x, y, 2.2, 0, 7); c.fill(); }
  });
  const grass = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#6ea45a';
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) { c.fillStyle = i % 3 ? '#649a52' : '#7fb56a'; c.fillRect((i * 73) % 256, (i * 151 + (i >> 3)) % 256, 3, 3); }
  });
  const tiles = canvasTexture(256, 256, (c) => {
    c.fillStyle = '#9fdcef';
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = 'rgba(255,255,255,.75)';
    c.lineWidth = 3;
    for (let i = 0; i <= 256; i += 32) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 256); c.moveTo(0, i); c.lineTo(256, i); c.stroke(); }
  });
  const water = canvasTexture(512, 512, (c) => {
    c.fillStyle = '#cfefff';
    c.fillRect(0, 0, 512, 512);
    c.strokeStyle = 'rgba(255,255,255,.9)';
    c.lineCap = 'round';
    for (let i = 0; i < 26; i++) {
      c.lineWidth = 3 + (i % 3) * 2;
      const y0 = (i * 97) % 512;
      const x0 = (i * 211) % 512;
      c.beginPath();
      c.moveTo(x0, y0);
      c.bezierCurveTo(x0 + 40, y0 - 30, x0 + 80, y0 + 30, x0 + 130, y0 + 4);
      c.stroke();
    }
  });
  const sky = (night) => canvasTexture(256, 256, (c) => {
    const gr = c.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, night ? '#0a1030' : '#8ec5ff');
    gr.addColorStop(1, night ? '#24336a' : '#e8f4ff');
    c.fillStyle = gr;
    c.fillRect(0, 0, 256, 256);
    if (night) {
      c.fillStyle = '#fff8d6';
      for (let i = 0; i < 40; i++) c.fillRect((i * 97) % 256, (i * 57) % 180, 2, 2);
      c.beginPath(); c.arc(190, 70, 26, 0, 7); c.fill();
      c.fillStyle = '#0d1436'; c.beginPath(); c.arc(178, 62, 24, 0, 7); c.fill();
    } else {
      c.fillStyle = 'rgba(255,255,255,.85)';
      for (const [x, y, r] of [[60, 70, 22], [85, 62, 28], [112, 72, 20], [180, 120, 16], [198, 112, 22]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
    }
  });
  const stripes = canvasTexture(256, 64, (c) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#fffaf0' : '#2f8a9a'; c.fillRect(i * 32, 0, 32, 64); } });
  return { wood, teak, grass, tiles, water, stripes, navy: carpet('#33415f', '#3d4d70'), lavande: carpet('#b9aecb', '#c7bdd7'), skyDay: sky(false), skyNight: sky(true) };
}
// Copie d'une texture répétée selon la taille de la surface (per = mètres par motif).
function tiled(base, w, d, per) {
  const t = base.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(w / per, d / per);
  t.needsUpdate = true;
  return t;
}
// Rectangle du plan moins un trou (la piscine) : quatre bandes.
const minus = (r, h) => [
  { x0: r.x0, y0: r.y0, x1: h.x0, y1: r.y1 },
  { x0: h.x1, y0: r.y0, x1: r.x1, y1: r.y1 },
  { x0: h.x0, y0: r.y0, x1: h.x1, y1: h.y0 },
  { x0: h.x0, y0: h.y1, x1: h.x1, y1: r.y1 },
].filter((q) => q.x1 > q.x0 && q.y1 > q.y0);
const lerp = (a, b, k) => a + (b - a) * k;

function plant(g, x, z, s = 1) {
  g.add(mesh(new THREE.CylinderGeometry(0.3 * s, 0.22 * s, 0.55 * s, 20), std('#e9ddd0'), { x, y: 0.275 * s, z }));
  for (const [dx, dy, dz, r, col] of [[0, 0.95, 0, 0.42, '#4e9a62'], [0.22, 1.25, 0.1, 0.32, '#5fb070'], [-0.22, 1.2, -0.08, 0.3, '#3f8a5a'], [0.05, 1.55, -0.05, 0.25, '#6cbc7c']]) {
    g.add(mesh(new THREE.IcosahedronGeometry(r * s, 1), std(col, { flatShading: true }), { x: x + dx * s, y: dy * s, z: z + dz * s }));
  }
}
function tree(g, x, z, s = 1) {
  g.add(mesh(new THREE.CylinderGeometry(0.14 * s, 0.2 * s, 1.8 * s, 10), std('#7a5a3a'), { x, y: 0.9 * s - 0.06, z }));
  for (const [dx, dy, dz, r, col] of [[0, 2.5, 0, 1.15, '#3f7f4a'], [0.55, 2.2, 0.3, 0.8, '#4f9a5a'], [-0.6, 2.25, -0.2, 0.85, '#47904f'], [0.1, 3.1, -0.1, 0.75, '#5aa865']]) {
    g.add(mesh(new THREE.IcosahedronGeometry(r * s, 1), std(col, { flatShading: true }), { x: x + dx * s, y: dy * s, z: z + dz * s }));
  }
}
function bush(g, x, z, s = 1) {
  for (const [dx, dz, r, col] of [[0, 0, 0.45, '#47904f'], [0.38, 0.1, 0.34, '#5aa865'], [-0.36, -0.05, 0.32, '#3f7f4a']]) g.add(mesh(new THREE.IcosahedronGeometry(r * s, 1), std(col, { flatShading: true }), { x: x + dx * s, y: r * s * 0.8 - 0.06, z: z + dz * s }));
}
function palm(g, x, z) {
  g.add(mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.4, 16), std('#c9b89a'), { x, y: 0.2, z }));
  let px = x; let py = 0.4;
  for (let i = 0; i < 6; i++) {
    g.add(mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.32, 8), std(i % 2 ? '#8a6446' : '#7a5a3a'), { x: px, y: py + 0.16, z, rz: -0.08 }));
    px += 0.025; py += 0.3;
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const leaf = new THREE.Group();
    leaf.position.set(px, py + 0.05, z);
    leaf.rotation.set(0, a, 0);
    g.add(leaf);
    leaf.add(mesh(new THREE.SphereGeometry(0.5, 12, 8), std(i % 2 ? '#3f8a5a' : '#4fa06a', { flatShading: true }), { x: 0.45, y: -0.12, rz: -0.45, sx: 1, sy: 0.08, sz: 0.24 }));
  }
  for (const [dx, dz] of [[0.08, 0.05], [-0.05, 0.08], [0, -0.08]]) g.add(mesh(new THREE.SphereGeometry(0.07, 10, 8), std('#5b3a22'), { x: px + dx, y: py - 0.08, z: z + dz }));
}

// ---------- Villa : sol, piscine, murs, pièces ----------
function buildVilla(scene, T, mats) {
  const g = new THREE.Group();
  scene.add(g);
  const soil = std('#7b5a3e');
  const slab = (r, topMap, per, top, bottom, side = soil, rough = 0.8) => {
    const b = box3(r);
    const h = top - bottom;
    const topM = new THREE.MeshStandardMaterial({ map: tiled(topMap, b.w, b.d, per), roughness: rough });
    g.add(mesh(new THREE.BoxGeometry(b.w, h, b.d), [side, side, topM, side, side, side], { x: b.x, y: bottom + h / 2, z: b.z, shadow: false }));
  };
  const pool = FURNITURE.pool;
  // Jardin (dalle de la maquette) et sols des pièces
  for (const r of minus({ x0: -80, y0: -60, x1: 1520, y1: 1010 }, pool)) slab(r, T.grass, 4, -0.06, -1.7, soil, 1);
  slab(ROOMS.bureaux, T.wood, 5, 0, -0.06, std('#c9a77f'), 0.65);
  slab(ROOMS.direction, T.navy, 1.2, 0, -0.06, std('#2a3756'), 1);
  slab(ROOMS.dortoir, T.lavande, 1.2, 0, -0.06, std('#a99ebd'), 1);
  for (const r of minus(ROOMS.terrasse, pool)) slab(r, T.teak, 6, 0, -0.06, std('#8a5c38'), 0.7);
  // Piscine : margelle, bassin carrelé, eau animée, échelle
  const pb = box3(pool);
  const stone = std('#ece6da', { roughness: 0.9 });
  const m = 0.22;
  for (const [x, z, w, d] of [[pb.x, pb.z - pb.d / 2 - m / 2 + 0.02, pb.w + 2 * m, m], [pb.x, pb.z + pb.d / 2 + m / 2 - 0.02, pb.w + 2 * m, m], [pb.x - pb.w / 2 - m / 2 + 0.02, pb.z, m, pb.d], [pb.x + pb.w / 2 + m / 2 - 0.02, pb.z, m, pb.d]]) {
    g.add(rbox(w, 0.08, d, stone, { x, y: 0.01, z, shadow: false }, 0.02));
  }
  const tileM = new THREE.MeshStandardMaterial({ map: tiled(T.tiles, pb.w, 1.5, 0.64), roughness: 0.3 });
  const tileF = new THREE.MeshStandardMaterial({ map: tiled(T.tiles, pb.w, pb.d, 0.64), roughness: 0.3 });
  const D = 1.5;
  g.add(mesh(new THREE.BoxGeometry(pb.w, 0.05, pb.d), tileF, { x: pb.x, y: -D, z: pb.z, shadow: false }));
  for (const [x, z, w, d] of [[pb.x, pb.z - pb.d / 2 + 0.03, pb.w, 0.06], [pb.x, pb.z + pb.d / 2 - 0.03, pb.w, 0.06], [pb.x - pb.w / 2 + 0.03, pb.z, 0.06, pb.d], [pb.x + pb.w / 2 - 0.03, pb.z, 0.06, pb.d]]) {
    g.add(mesh(new THREE.BoxGeometry(w, D, d), tileM, { x, y: -D / 2, z, shadow: false }));
  }
  const waterTex = tiled(T.water, pb.w, pb.d, 2.4);
  mats.water = new THREE.MeshStandardMaterial({ color: '#36b4df', map: waterTex, transparent: true, opacity: 0.72, roughness: 0.06, metalness: 0.05, emissive: '#0f7aa0', emissiveIntensity: 0, depthWrite: false });
  g.add(mesh(new THREE.PlaneGeometry(pb.w - 0.02, pb.d - 0.02), mats.water, { x: pb.x, y: -0.14, z: pb.z, rx: -Math.PI / 2, shadow: false }));
  const steel = std('#c7ccd6', { metalness: 0.7, roughness: 0.25 });
  const lad = to3(pool.x1 - 23, pool.y0);
  for (const dx of [-0.15, 0.15]) {
    g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 8), steel, { x: lad.x + dx, y: -0.3, z: lad.z + 0.1 }));
    g.add(mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 12, Math.PI), steel, { x: lad.x + dx, y: 0.35, z: lad.z - 0.06, ry: Math.PI / 2 }));
  }
  for (const y of [-0.35, -0.7, -1.05]) g.add(mesh(new THREE.BoxGeometry(0.3, 0.03, 0.08), steel, { x: lad.x, y, z: lad.z + 0.12 }));

  // Murs : pleins au fond et à gauche, vitrés autour des bureaux et de la direction, coupés bas ailleurs.
  const verre = memo('verre', () => new THREE.MeshStandardMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0.1, depthWrite: false }));
  const cadre = std('#2a2e38', { metalness: 0.5, roughness: 0.4 });
  const creme = std('#efe4d3');
  const capM = std('#a77b57');
  const segs = [];
  for (const w of WALLS) {
    const vert = w.y1 - w.y0 > w.x1 - w.x0;
    if (vert && w.x0 > 1030 && w.x1 < 1050 && w.y0 < 330 && w.y1 > 330) segs.push({ ...w, y1: 330 }, { ...w, y0: 330 });
    else segs.push(w);
  }
  for (const w of segs) {
    const horiz = w.x1 - w.x0 > w.y1 - w.y0;
    const b = box3(w);
    const len = horiz ? b.w : b.d;
    const geo = (h, extra = 0, thick = 0.2) => new THREE.BoxGeometry(horiz ? len + extra : thick, h, horiz ? thick : len + extra);
    let kind = 'low';
    if ((horiz && w.y0 < 50) || (!horiz && w.x0 < 50)) kind = 'full';
    else if (!horiz && w.x0 > 1390) kind = 'right';
    else if ((horiz && w.y0 > 590 && w.x1 <= 1045) || (!horiz && w.x0 > 1030 && w.x1 < 1050 && w.y1 <= 330) || (horiz && w.y0 > 320 && w.y0 < 340)) kind = 'glass';
    if (kind === 'full') {
      g.add(mesh(geo(3), horiz ? creme : std('#e6d8c4'), { x: b.x, y: 1.5, z: b.z }));
      g.add(mesh(geo(0.04, 0.02, 0.26), std('#d2c2a8'), { x: b.x, y: 3.0, z: b.z, shadow: false }));
      g.add(mesh(geo(0.14, 0, 0.24), std('#c9b49a'), { x: b.x, y: 0.07, z: b.z, shadow: false }));
    } else if (kind === 'glass') {
      const Hh = 2.7;
      g.add(mesh(geo(Hh, 0, 0.05), verre, { x: b.x, y: Hh / 2, z: b.z, shadow: false, receive: false }));
      for (const y of [0.03, Hh]) g.add(mesh(geo(0.06, 0.04, 0.09), cadre, { x: b.x, y, z: b.z, shadow: false }));
      const n = Math.max(1, Math.round(len / 1.8));
      for (let i = 0; i <= n; i++) {
        const t = -len / 2 + (len * i) / n;
        g.add(mesh(new THREE.BoxGeometry(0.07, Hh, 0.07), cadre, { x: b.x + (horiz ? t : 0), y: Hh / 2, z: b.z + (horiz ? 0 : t), shadow: false }));
      }
    } else {
      const h = kind === 'right' ? 0.9 : 1.1;
      g.add(mesh(geo(h), creme, { x: b.x, y: h / 2, z: b.z }));
      g.add(rbox(horiz ? len + 0.04 : 0.28, 0.06, horiz ? 0.28 : len + 0.04, capM, { x: b.x, y: h + 0.02, z: b.z, shadow: false }, 0.02));
    }
  }
  // Portes vitrées : imposte au-dessus du passage
  for (const d of [DOORS.direction, DOORS.baie1, DOORS.baie2]) {
    const vert = d === DOORS.direction;
    const c = to3(d.x, d.y);
    const len = d.w / S;
    const geo = (h, t) => new THREE.BoxGeometry(vert ? t : len, h, vert ? len : t);
    g.add(mesh(geo(0.5, 0.05), verre, { x: c.x, y: 2.45, z: c.z, shadow: false, receive: false }));
    g.add(mesh(geo(0.07, 0.1), cadre, { x: c.x, y: 2.2, z: c.z, shadow: false }));
  }

  // Fenêtres (le ciel change la nuit)
  mats.win = new THREE.MeshBasicMaterial({ map: T.skyDay });
  const window3 = (x, z, w, h, side) => {
    const ry = side === 'left' ? Math.PI / 2 : 0;
    const o = (dx) => (side === 'left' ? { x: x + dx, z } : { x, z: z + dx });
    g.add(rbox(w + 0.2, h + 0.2, 0.1, std('#fbf7f0'), { ...o(0.01), y: 1.75, ry, shadow: false }, 0.03));
    g.add(mesh(new THREE.PlaneGeometry(w, h), mats.win, { ...o(0.07), y: 1.75, ry, shadow: false }));
    g.add(mesh(new THREE.BoxGeometry(0.05, h, 0.03), std('#fbf7f0'), { ...o(0.09), y: 1.75, ry, shadow: false }));
    g.add(mesh(new THREE.BoxGeometry(w, 0.05, 0.03), std('#fbf7f0'), { ...o(0.09), y: 1.75, ry, shadow: false }));
    g.add(rbox(w + 0.3, 0.06, 0.26, std('#fbf7f0'), { ...o(0.12), y: 1.75 - h / 2 - 0.12, ry }, 0.02));
  };
  const back = to3(0, 45).z;
  const left = to3(45, 0).x;
  window3(to3(120, 0).x, back, 1.8, 1.5, 'back');
  window3(to3(560, 0).x, back, 2.4, 1.5, 'back');
  window3(to3(730, 0).x, back, 1.6, 1.5, 'back');
  window3(to3(1350, 0).x, back, 1.2, 1.4, 'back');
  window3(left, to3(0, 250).z, 2.2, 1.5, 'left');
  // Tableau « objectif du mois »
  const board = canvasTexture(640, 360, (c) => {
    c.fillStyle = '#fbfcfe'; c.fillRect(0, 0, 640, 360);
    c.fillStyle = '#24304a'; c.font = 'bold 44px Montserrat, sans-serif'; c.fillText('OBJECTIF DU MOIS', 36, 74);
    c.fillStyle = '#d0553f'; c.font = '600 38px Montserrat, sans-serif'; c.fillText('40 RDV · BTP · Immo', 36, 132);
    c.strokeStyle = '#2f8a7a'; c.lineWidth = 9; c.lineCap = 'round'; c.beginPath();
    [[46, 310], [150, 268], [250, 300], [360, 210], [470, 228], [590, 150]].forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
    for (const [x, y, col] of [[520, 300, '#f2c14e'], [570, 290, '#f08ab0'], [545, 250, '#8ec5ff']]) { c.fillStyle = col; c.fillRect(x - 22, y - 22, 44, 44); }
  });
  const wb = to3(330, 0).x;
  g.add(rbox(3.0, 1.6, 0.08, std('#d7dde6', { metalness: 0.3, roughness: 0.4 }), { x: wb, y: 1.8, z: back + 0.05, shadow: false }, 0.03));
  g.add(mesh(new THREE.PlaneGeometry(2.84, 1.46), new THREE.MeshStandardMaterial({ map: board, roughness: 0.4 }), { x: wb, y: 1.8, z: back + 0.1, shadow: false }));
  // Enseigne « Le QG », logo, horloge
  const neon = canvasTexture(512, 192, (c) => {
    c.font = '700 118px "Cormorant Garamond", Georgia, serif'; c.textAlign = 'center';
    c.shadowColor = '#ff8a4c'; c.shadowBlur = 10; c.fillStyle = '#e0703f'; c.fillText('Le QG', 256, 128);
    c.shadowBlur = 0; c.fillStyle = '#ffb07f'; c.fillText('Le QG', 256, 126);
  });
  const nx = to3(890, 0).x;
  g.add(mesh(new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshBasicMaterial({ map: neon, transparent: true, toneMapped: false }), { x: nx, y: 2.45, z: back + 0.04, shadow: false }));
  new THREE.TextureLoader().load('/sk-mark.png', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    g.add(mesh(new THREE.PlaneGeometry(0.8, 0.52), new THREE.MeshBasicMaterial({ map: t, transparent: true, color: '#7a5a44' }), { x: nx, y: 1.6, z: back + 0.04, shadow: false }));
  });
  const ck = to3(1005, 0).x;
  g.add(mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.07, 36), std('#fffdf9'), { x: ck, y: 2.4, z: back + 0.05, rx: Math.PI / 2, shadow: false }));
  g.add(mesh(new THREE.TorusGeometry(0.36, 0.035, 8, 36), std('#3a3f4b'), { x: ck, y: 2.4, z: back + 0.08, shadow: false }));
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.24, 0.02), std('#24304a'), { x: ck, y: 2.5, z: back + 0.11, shadow: false }));
  g.add(mesh(new THREE.BoxGeometry(0.17, 0.03, 0.02), std('#24304a'), { x: ck + 0.08, y: 2.4, z: back + 0.11, shadow: false }));
  // Bibliothèque (mur de gauche)
  const bs = box3(FURNITURE.bookshelf);
  const shelf = new THREE.Group();
  shelf.position.set(bs.x + 0.02, 0, bs.z);
  g.add(shelf);
  shelf.add(rbox(0.5, 2.4, bs.d, std('#a77b57'), { y: 1.2 }, 0.03));
  const bookCols = ['#c0533f', '#2f6f8a', '#f2c14e', '#3f8a5a', '#7d5ea0', '#e08a7e', '#24304a'];
  for (let r = 0; r < 4; r++) {
    shelf.add(mesh(new THREE.BoxGeometry(0.52, 0.04, bs.d - 0.1), std('#8a6446'), { x: 0.02, y: 0.28 + r * 0.56, shadow: false }));
    let z = -bs.d / 2 + 0.08;
    for (let b = 0; z < bs.d / 2 - 0.12; b++) {
      const w = 0.08 + ((r * 7 + b * 3) % 5) * 0.02;
      const h = 0.32 + ((r + b * 5) % 4) * 0.045;
      shelf.add(mesh(new THREE.BoxGeometry(0.32, h, w), std(bookCols[(r * 3 + b) % bookCols.length]), { x: 0.12, y: 0.3 + r * 0.56 + h / 2, z: z + w / 2 }));
      z += w + 0.015;
    }
  }
  // Affiche (mur de gauche)
  const poster = canvasTexture(256, 340, (c) => {
    c.fillStyle = '#24304a'; c.fillRect(0, 0, 256, 340);
    c.fillStyle = '#c99272'; c.beginPath(); c.arc(128, 140, 70, 0, 7); c.fill();
    c.fillStyle = '#f2c14e'; c.fillRect(70, 230, 116, 18);
    c.fillStyle = '#efe4d3'; c.font = 'bold 26px Montserrat, sans-serif'; c.textAlign = 'center'; c.fillText('AUTOMATISE', 128, 300);
  });
  const pz = to3(0, 520).z;
  g.add(rbox(0.06, 1.3, 1.0, std('#2a2630'), { x: left + 0.03, y: 1.85, z: pz, shadow: false }, 0.02));
  g.add(mesh(new THREE.PlaneGeometry(0.88, 1.18), new THREE.MeshStandardMaterial({ map: poster }), { x: left + 0.07, y: 1.85, z: pz, ry: Math.PI / 2, shadow: false }));
  // Imprimante
  const pr = box3(FURNITURE.printer);
  g.add(rbox(pr.w, 0.75, pr.d, std('#5f6f7f'), { x: pr.x, y: 0.38, z: pr.z }, 0.04));
  g.add(rbox(pr.w + 0.04, 0.4, pr.d + 0.04, std('#eef1f5', { roughness: 0.4 }), { x: pr.x, y: 0.95, z: pr.z }, 0.06));
  g.add(mesh(new THREE.BoxGeometry(0.32, 0.02, 0.46), std('#ffffff'), { x: pr.x + 0.12, y: 1.16, z: pr.z }));
  // Plantes
  for (const [k, s] of [['plantBureaux1', 1.05], ['plantBureaux2', 1.1], ['bossPlant', 1.15]]) { const p = box3(FURNITURE[k]); plant(g, p.x, p.z, s); }
  // Tapis sous les rangées de bureaux
  for (const y of [100, 270, 440]) { const r = box3({ x0: 110, y0: y, x1: 990, y1: y + 80 }); g.add(rbox(r.w, 0.02, r.d, std('#c3ccd6', { roughness: 1 }), { x: r.x, y: 0.011, z: r.z, shadow: false }, 0.01)); }
  // Dortoir : tapis d'allée et plaque
  { const r = box3({ x0: 1060, y0: 444, x1: 1388, y1: 490 }); g.add(rbox(r.w, 0.02, r.d, std('#8f84a8', { roughness: 1 }), { x: r.x, y: 0.012, z: r.z, shadow: false }, 0.01)); }
  const sign = (text, sub, col, w = 1.4) => canvasTexture(512, 140, (c) => {
    c.fillStyle = 'rgba(36,48,74,.92)'; c.fillRect(0, 0, 512, 140);
    c.fillStyle = col; c.font = '600 58px "Cormorant Garamond", Georgia, serif'; c.textAlign = 'center'; c.fillText(text, 256, sub ? 66 : 88);
    if (sub) { c.fillStyle = '#efe4d3'; c.font = '600 30px Montserrat, sans-serif'; c.fillText(sub, 256, 112); }
  });
  const dz = to3(0, 605).z + 0.01;
  g.add(mesh(new THREE.PlaneGeometry(1.4, 0.38), new THREE.MeshBasicMaterial({ map: sign('Dortoir', null, '#c7bdd7') }), { x: to3(1220, 0).x, y: 0.7, z: dz, shadow: false }));
  return g;
}

// Bureau vitré de la direction (Inès) : grand bureau, fauteuils, meuble bas, cadres, lampadaire.
function buildBossOffice(scene, agent) {
  const g = new THREE.Group();
  scene.add(g);
  const cadre = std('#2a2e38', { metalness: 0.5, roughness: 0.4 });
  const plaque = canvasTexture(512, 128, (c) => {
    c.fillStyle = 'rgba(36,48,74,.88)'; c.fillRect(0, 0, 512, 128);
    c.fillStyle = agent.color; c.font = '600 54px "Cormorant Garamond", Georgia, serif'; c.textAlign = 'center'; c.fillText('Direction', 256, 62);
    c.fillStyle = '#efe4d3'; c.font = '600 30px Montserrat, sans-serif'; c.fillText(`${agent.nom} · superviseure`, 256, 104);
  });
  const front = to3(1220, 330);
  g.add(mesh(new THREE.PlaneGeometry(1.5, 0.38), new THREE.MeshBasicMaterial({ map: plaque, transparent: true }), { x: front.x, y: 2.25, z: front.z + 0.05, shadow: false }));
  const rug = to3(1220, 185);
  g.add(mesh(new THREE.CircleGeometry(2.3, 48), std('#2a3756', { roughness: 1 }), { x: rug.x, y: 0.013, z: rug.z, rx: -Math.PI / 2, sy: 0.6, shadow: false }));
  const desk = new THREE.Group();
  const { x, z } = to3(...DESKS.superviseur);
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
  desk.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.03, 16), std('#2a2e38'), { x: 1.0, y: 0.88, z: 0.25 }));
  desk.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 8), std('#2a2e38'), { x: 1.0, y: 1.1, z: 0.25 }));
  desk.add(mesh(new THREE.ConeGeometry(0.16, 0.18, 20, 1, true), std('#c99272', { side: THREE.DoubleSide, metalness: 0.4 }), { x: 1.0, y: 1.35, z: 0.3, rx: 0.4 }));
  desk.add(rbox(0.36, 0.04, 0.27, std('#f0a3c0'), { x: 0.4, y: 0.88, z: 0.5, ry: -0.2 }, 0.01));
  desk.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 16), std('#fffdf9'), { x: 0.75, y: 0.93, z: 0.75 }));
  const chair = new THREE.Group();
  chair.position.set(0, 0, -0.2);
  desk.add(chair);
  const cuir = std('#3a2a2e', { roughness: 0.5 });
  chair.add(rbox(0.7, 0.14, 0.62, cuir, { y: 0.38 }, 0.06));
  chair.add(rbox(0.7, 0.95, 0.12, cuir, { y: 0.92, z: -0.3, rx: -0.1 }, 0.06));
  for (const sx of [-1, 1]) chair.add(rbox(0.08, 0.2, 0.5, cuir, { x: 0.38 * sx, y: 0.55, z: -0.02 }, 0.03));
  chair.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 8), std('#9aa3b5', { metalness: 0.6 }), { y: 0.2 }));
  for (const k of ['armchair1', 'armchair2']) {
    const b = box3(FURNITURE[k]);
    const a = new THREE.Group();
    a.position.set(b.x, 0, b.z);
    a.rotation.y = Math.PI;
    g.add(a);
    a.add(rbox(0.62, 0.32, 0.6, std('#c99272'), { y: 0.3 }, 0.1));
    a.add(rbox(0.62, 0.5, 0.14, std('#c99272'), { y: 0.62, z: -0.26 }, 0.07));
  }
  const cab = box3(FURNITURE.bossCabinet);
  g.add(rbox(cab.w, 0.75, cab.d, std('#6b4630'), { x: cab.x, y: 0.38, z: cab.z }, 0.03));
  const back = to3(0, 45).z;
  for (const [dx, col] of [[-0.7, '#f2c14e'], [0, '#8ec5ff'], [0.7, '#f08ab0']]) {
    g.add(rbox(0.5, 0.65, 0.04, std('#2a2630'), { x: cab.x + dx, y: 1.85, z: back + 0.03, shadow: false }, 0.01));
    g.add(mesh(new THREE.PlaneGeometry(0.4, 0.55), std(col), { x: cab.x + dx, y: 1.85, z: back + 0.06, shadow: false }));
  }
  const fl = to3(1375, 70);
  g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.8, 8), std('#2a2e38'), { x: fl.x, y: 0.9, z: fl.z }));
  g.add(mesh(new THREE.SphereGeometry(0.18, 16, 12), memo('bulb', () => new THREE.MeshBasicMaterial({ color: '#fff1d6', toneMapped: false })), { x: fl.x, y: 1.85, z: fl.z, shadow: false }));
  return logo;
}

function buildDesk(scene, id, agent) {
  const [x0, y0] = DESKS[id];
  const { x, z } = to3(x0, y0);
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  scene.add(g);
  g.add(rbox(2.4, 0.08, 0.9, std('#e8d2b4', { roughness: 0.55 }), { y: 0.8, z: 0.45 }, 0.03));
  for (const lx of [-1.1, 1.1]) g.add(rbox(0.07, 0.78, 0.8, std('#fbf7f0'), { x: lx, y: 0.39, z: 0.45 }, 0.02));
  g.add(rbox(2.2, 0.45, 0.04, std('#fbf7f0'), { y: 0.5, z: 0.86 }, 0.01));
  const logo = new THREE.MeshBasicMaterial({ color: agent.color, transparent: true, opacity: 0.15, toneMapped: false });
  if (id === 'developpeur') {
    // Karim : deux écrans bas (on en voit le dos), clavier
    for (const [mx, ry] of [[-0.5, 0.12], [0.18, -0.12]]) {
      const mon = new THREE.Group();
      mon.position.set(mx, 0.84, 0.55);
      mon.rotation.y = ry;
      g.add(mon);
      mon.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.02, 16), std('#2a2e38'), { y: 0.01 }));
      mon.add(mesh(new THREE.BoxGeometry(0.04, 0.12, 0.03), std('#2a2e38'), { y: 0.07 }));
      mon.add(rbox(0.62, 0.34, 0.035, std('#2f3442', { roughness: 0.4 }), { y: 0.29 }, 0.015));
      mon.add(mesh(new THREE.CircleGeometry(0.05, 20), logo, { y: 0.3, z: 0.019, shadow: false }));
    }
    g.add(rbox(0.5, 0.02, 0.16, std('#3a3f4b'), { x: -0.15, y: 0.855, z: 0.22 }, 0.005));
  } else {
    g.add(rbox(0.62, 0.025, 0.42, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { x: -0.3, y: 0.855, z: 0.28 }, 0.01));
    const lid = new THREE.Group();
    lid.position.set(-0.3, 0.87, 0.48);
    lid.rotation.x = 0.28;
    g.add(lid);
    lid.add(rbox(0.62, 0.4, 0.025, std('#c7ccd6', { metalness: 0.5, roughness: 0.35 }), { y: 0.2 }, 0.01));
    lid.add(mesh(new THREE.CircleGeometry(0.055, 20), logo, { y: 0.21, z: 0.014, shadow: false }));
    g.add(rbox(0.32, 0.02, 0.24, std('#fffdf9'), { x: 0.2, y: 0.85, z: 0.35, ry: 0.25 }, 0.005));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 16), std(agent.color), { x: 0.62, y: 0.9, z: 0.3 }));
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.12, 12), std('#e9ddd0'), { x: 0.95, y: 0.9, z: 0.62 }));
  g.add(mesh(new THREE.IcosahedronGeometry(0.12, 1), std('#5fb070', { flatShading: true }), { x: 0.95, y: 1.05, z: 0.62 }));
  const plate = canvasTexture(256, 64, (c) => {
    c.fillStyle = '#24304a'; c.fillRect(0, 0, 256, 64);
    c.fillStyle = agent.color; c.font = 'bold 34px Montserrat, sans-serif'; c.textAlign = 'center'; c.fillText(agent.nom, 128, 44);
  });
  g.add(mesh(new THREE.PlaneGeometry(0.6, 0.15), new THREE.MeshBasicMaterial({ map: plate }), { y: 0.55, z: 0.885, shadow: false }));
  const chair = new THREE.Group();
  chair.position.set(0, 0, -0.2);
  g.add(chair);
  chair.add(rbox(0.6, 0.1, 0.55, std('#3b4252'), { y: 0.36 }, 0.05));
  chair.add(rbox(0.6, 0.62, 0.09, std('#3b4252'), { y: 0.74, z: -0.27, rx: -0.08 }, 0.05));
  chair.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 8), std('#9aa3b5', { metalness: 0.6 }), { y: 0.2 }));
  for (let i = 0; i < 5; i++) chair.add(mesh(new THREE.BoxGeometry(0.04, 0.03, 0.32), std('#2a2e38'), { y: 0.06, x: Math.sin((i * Math.PI * 2) / 5) * 0.14, z: Math.cos((i * Math.PI * 2) / 5) * 0.14, ry: (i * Math.PI * 2) / 5 }));
  // Petite suspension au-dessus du poste
  g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.6, 4), std('#2a2630'), { y: 3.05, z: 0.45, shadow: false }));
  g.add(mesh(new THREE.ConeGeometry(0.22, 0.22, 20, 1, true), std('#24304a', { side: THREE.DoubleSide }), { y: 2.68, z: 0.45, shadow: false }));
  g.add(mesh(new THREE.SphereGeometry(0.075, 10, 8), memo('bulbs', () => new THREE.MeshBasicMaterial({ color: '#fff1d6', toneMapped: false })), { y: 2.58, z: 0.45, shadow: false }));
  return logo;
}

// Dortoir : seize lits ; couette plate, ou bombée quand son propriétaire dort.
function buildBeds(scene) {
  const g = new THREE.Group();
  scene.add(g);
  const bois = std('#8a6446');
  const drap = std('#f6f1e8');
  return BEDS.map((b, i) => {
    const owner = TEAM.find((a) => BED_OF[a.id] === i);
    const col = owner?.color || '#9aa3b5';
    const c = box3(b);
    const hs = b.dir < 0 ? -1 : 1; // côté de la tête
    const headZ = c.z + hs * (c.d / 2);
    const footZ = c.z - hs * (c.d / 2);
    g.add(rbox(c.w + 0.05, 0.3, c.d + 0.03, bois, { x: c.x, y: 0.15, z: c.z }, 0.03));
    g.add(rbox(c.w - 0.02, 0.2, c.d - 0.04, drap, { x: c.x, y: 0.4, z: c.z }, 0.05));
    g.add(rbox(c.w + 0.05, 0.85, 0.07, bois, { x: c.x, y: 0.42, z: headZ }, 0.03));
    g.add(rbox(c.w - 0.18, 0.1, 0.3, std('#ffffff'), { x: c.x, y: 0.55, z: headZ - hs * 0.32 }, 0.05));
    const flat = rbox(c.w + 0.02, 0.06, c.d * 0.6, std(col, { roughness: 0.9 }), { x: c.x, y: 0.53, z: footZ + hs * c.d * 0.3 }, 0.025);
    const fold = rbox(c.w + 0.02, 0.07, 0.12, drap, { x: c.x, y: 0.54, z: footZ + hs * (c.d * 0.6 + 0.02) }, 0.03);
    const lump = new THREE.Group();
    lump.add(rbox(c.w - 0.02, 0.5, 1.02, std(col, { roughness: 0.9 }), { x: c.x, y: 0.67, z: footZ + hs * 0.53 }, 0.18));
    lump.add(rbox(c.w - 0.04, 0.12, 0.14, drap, { x: c.x, y: 0.82, z: footZ + hs * 1.03 }, 0.05));
    lump.visible = false;
    g.add(flat, fold, lump);
    return { owner: owner?.id, flat, fold, lump };
  });
}

// Terrasse : bar et store, salon de jardin, transats, parasol, palmiers, boîte aux lettres, guirlande, bornes, arbres.
function buildTerrace(scene, T, mats) {
  const g = new THREE.Group();
  scene.add(g);
  // Bar
  const bar = box3(FURNITURE.bar);
  g.add(rbox(bar.w, 1.0, bar.d, std('#5f6f7f'), { x: bar.x, y: 0.5, z: bar.z }, 0.04));
  g.add(rbox(bar.w + 0.1, 0.07, bar.d + 0.16, std('#f4efe7', { roughness: 0.35 }), { x: bar.x, y: 1.03, z: bar.z + 0.06 }, 0.02));
  g.add(rbox(0.46, 0.6, 0.42, std('#2c2c32', { metalness: 0.4, roughness: 0.35 }), { x: bar.x - 0.9, y: 1.37, z: bar.z - 0.1 }, 0.05));
  g.add(mesh(new THREE.PlaneGeometry(0.2, 0.09), new THREE.MeshBasicMaterial({ color: '#ff9b7a', toneMapped: false }), { x: bar.x - 0.9, y: 1.5, z: bar.z + 0.12, shadow: false }));
  for (const [dx, col] of [[-0.2, '#fffdf9'], [0.25, '#c99272'], [0.55, '#8ec5ff'], [1.2, '#f2c14e']]) g.add(mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.14, 16), std(col), { x: bar.x + dx, y: 1.14, z: bar.z + 0.12 }));
  for (const dx of [-1.1, 0, 1.1]) {
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 8), std('#3a3f4b', { metalness: 0.5 }), { x: bar.x + dx, y: 0.35, z: bar.z + 0.62 }));
    g.add(mesh(new THREE.CylinderGeometry(0.19, 0.17, 0.06, 18), std('#c99272'), { x: bar.x + dx, y: 0.72, z: bar.z + 0.62 }));
  }
  // Store rayé au-dessus du bar
  const fz = to3(0, 605).z;
  const awn = tiled(T.stripes, 4.4, 1, 1.1);
  const awnM = new THREE.MeshStandardMaterial({ map: awn, side: THREE.DoubleSide, roughness: 0.9 });
  g.add(mesh(new THREE.PlaneGeometry(4.4, 1.3), awnM, { x: bar.x, y: 2.22, z: fz + 0.6, rx: -Math.PI / 2 + 0.33 }));
  g.add(mesh(new THREE.BoxGeometry(4.4, 0.16, 0.02), awnM, { x: bar.x, y: 1.95, z: fz + 1.22 }));
  // Salon de jardin
  const so = box3(FURNITURE.sofa);
  const tissu = std('#5e8a7f');
  g.add(rbox(so.w, 0.34, so.d - 0.1, tissu, { x: so.x, y: 0.19, z: so.z + 0.05 }, 0.08));
  g.add(rbox(so.w - 0.5, 0.08, so.d - 0.38, std('#7aa89b'), { x: so.x, y: 0.4, z: so.z + 0.14 }, 0.04));
  g.add(rbox(so.w, 0.72, 0.28, tissu, { x: so.x, y: 0.5, z: so.z - so.d / 2 + 0.14 }, 0.1));
  for (const s of [-1, 1]) g.add(rbox(0.25, 0.58, so.d, tissu, { x: so.x + s * (so.w / 2 - 0.125), y: 0.32, z: so.z }, 0.08));
  for (const [dx, col] of [[-1.15, '#f2c14e'], [1.15, '#f08ab0']]) g.add(rbox(0.46, 0.42, 0.14, std(col), { x: so.x + dx, y: 0.66, z: so.z - so.d / 2 + 0.34, rx: -0.25 }, 0.07));
  const tb = box3(FURNITURE.tableBasse);
  g.add(rbox(tb.w, 0.06, tb.d, std('#a77b57'), { x: tb.x, y: 0.4, z: tb.z }, 0.02));
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.38, 8), std('#3a3f4b'), { x: tb.x + x * (tb.w / 2 - 0.08), y: 0.19, z: tb.z + z * (tb.d / 2 - 0.08) }));
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 12), std('#fffdf9'), { x: tb.x - 0.3, y: 0.48, z: tb.z }));
  // Transats (dossier relevé du côté du fond)
  for (const l of LOUNGERS) {
    const c = box3(l);
    const z0 = c.z - c.d / 2;
    g.add(rbox(c.w, 0.08, c.d, std('#f4efe7'), { x: c.x, y: 0.26, z: c.z }, 0.03));
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(mesh(new THREE.BoxGeometry(0.05, 0.24, 0.05), std('#c9b89a'), { x: c.x + sx * (c.w / 2 - 0.06), y: 0.12, z: c.z + sz * (c.d / 2 - 0.1) }));
    g.add(rbox(c.w - 0.08, 0.07, c.d - 0.85, std('#2f8a9a'), { x: c.x, y: 0.33, z: c.z + 0.42 }, 0.03));
    g.add(rbox(c.w - 0.08, 0.07, 0.9, std('#2f8a9a'), { x: c.x, y: 0.62, z: z0 + 0.4, rx: 0.62 }, 0.03));
  }
  // Parasol
  const pa = to3(PARASOL.x, PARASOL.y);
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 8), std('#8a5c38'), { x: pa.x, y: 1.15, z: pa.z }));
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.08, 16), std('#3a3f4b'), { x: pa.x, y: 0.04, z: pa.z }));
  g.add(mesh(new THREE.ConeGeometry(1.05, 0.38, 8, 1, true), std('#f2c14e', { side: THREE.DoubleSide, roughness: 0.9 }), { x: pa.x, y: 2.2, z: pa.z }));
  // Palmiers, boîte aux lettres
  for (const k of ['palm1', 'palm2']) { const p = box3(FURNITURE[k]); palm(g, p.x, p.z); }
  const mb = to3(71, 894);
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 10), std('#3a3f4b', { metalness: 0.5 }), { x: mb.x, y: 0.5, z: mb.z }));
  g.add(rbox(0.6, 0.66, 0.46, std('#d0553f', { roughness: 0.45 }), { x: mb.x, y: 1.26, z: mb.z }, 0.12));
  g.add(mesh(new THREE.BoxGeometry(0.36, 0.06, 0.02), std('#5b1a14'), { x: mb.x, y: 1.4, z: mb.z + 0.24, shadow: false }));
  // Guirlande lumineuse le long de la façade
  mats.bulbs = new THREE.MeshBasicMaterial({ color: '#efe6d2', toneMapped: false });
  const wire = [];
  const gz = fz + 0.12;
  const anchors = [-13.4, -9.9, -6.4, -2.9, 0.6, 4.1, 6.3];
  for (let a = 0; a < anchors.length - 1; a++) {
    const xa = anchors[a]; const xb = anchors[a + 1];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const p = new THREE.Vector3(lerp(xa, xb, t), 2.6 - Math.sin(t * Math.PI) * 0.32, gz);
      wire.push(p);
      if (i > 0 && i < 8) g.add(mesh(new THREE.SphereGeometry(0.05, 8, 6), mats.bulbs, { x: p.x, y: p.y - 0.06, z: p.z, shadow: false }));
    }
  }
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(wire), new THREE.LineBasicMaterial({ color: '#3a3530' })));
  // Bornes lumineuses au bord de la terrasse
  for (const px of [140, 440, 720, 1000, 1300]) {
    const b = to3(px, 906);
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.5, 10), std('#3a3f4b', { metalness: 0.4 }), { x: b.x, y: 0.25, z: b.z }));
    g.add(mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.08, 10), mats.bulbs, { x: b.x, y: 0.54, z: b.z, shadow: false }));
  }
  // Arbres et buissons (derrière et sur les côtés, sans cacher les pièces)
  for (const [x, z, s] of [[-14.6, -9.6, 1.3], [-8.5, -9.8, 1.1], [-2, -9.9, 1.25], [4.6, -9.8, 1.15], [9.5, -9.9, 1.0], [14.8, -9.4, 1.3], [-15.0, -3.5, 0.95], [-15.1, 3.2, 1.0], [15.1, -4.6, 0.95]]) tree(g, x, z, s);
  for (const [x, z, s] of [[-11.5, 9.9, 1], [-5.2, 10, 0.9], [1.6, 9.9, 1.05], [8.4, 10, 0.95], [14.9, 9.6, 1.1], [15.1, 2.2, 0.9], [-15.1, 7.8, 0.9]]) bush(g, x, z, s);
  return g;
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
  return { obj, say, emote, dots, name, shown: { say: null, len: -1, emote: null, dots: null, name: true } };
}

// Vers quoi regarder quand on est arrêté près d'un endroit (sinon : vers l'avant).
const LOOK = [
  ...Object.entries(DESKS).map(([id, [x, y]]) => ({ at: { x, y: y + (id === 'superviseur' ? 66 : 54) }, r: 32, look: { x, y } })),
  { at: SPOTS.coffee, r: 48, look: { x: 160, y: 630 } },
  { at: SPOTS.whiteboard, r: 40, look: { x: 330, y: 40 } },
  { at: SPOTS.printer, r: 32, look: { x: 70, y: 349 } },
  { at: SPOTS.bookshelf, r: 32, look: { x: 57, y: 125 } },
  { at: SPOTS.plant, r: 32, look: { x: 1010, y: 70 } },
  { at: SPOTS.mailbox, r: 32, look: { x: 71, y: 894 } },
];
function idleHeading(p) {
  for (const l of LOOK) {
    if (Math.hypot(p.x - l.at.x, p.y - l.at.y) < l.r) return Math.atan2(l.look.x - p.x, l.look.y - p.y);
  }
  return 0;
}

// Points de vue (cible, position de la caméra).
const PRESETS = {
  villa: { t: [-0.3, 0, -0.5], p: [5.7, 28, 32.8] },
  bureaux: { t: [-3.6, 0, -3.2], p: [-1.2, 17, 16.5] },
  direction: { t: [10, 0, -5.7], p: [12.4, 8.5, 3.8] },
  dortoir: { t: [10, 0, -0.2], p: [12.4, 8.5, 9.4] },
  terrasse: { t: [0.3, 0, 3.7], p: [3.2, 21.3, 35.1] },
};

export default function Scene3D({ brain, focus = 'villa' }) {
  const box3d = useRef(null);
  const brainRef = useRef(brain);
  brainRef.current = brain;
  const focusRef = useRef({ name: focus, applied: null });
  focusRef.current.name = focus;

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

    const camera = new THREE.PerspectiveCamera(26, 16 / 9, 0.5, 200);
    const start = PRESETS[focusRef.current.name] || PRESETS.villa;
    camera.position.set(...start.p);
    const controls = new OrbitControls(camera, labels.domElement);
    controls.target.set(...start.t);
    focusRef.current.applied = focusRef.current.name;
    controls.enableDamping = true;
    controls.screenSpacePanning = false;
    controls.minDistance = 6;
    controls.maxDistance = 62;
    controls.minPolarAngle = 0.3;
    controls.maxPolarAngle = 1.25;
    controls.minAzimuthAngle = -1.2;
    controls.maxAzimuthAngle = 1.2;
    controls.update();
    let fly = null;
    controls.addEventListener('start', () => { fly = null; });

    // Lumières : jour (soleil, ciel) et nuit (lune, lampes chaudes, piscine éclairée)
    const hemi = new THREE.HemisphereLight('#fff4e4', '#b8957a', 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffe7c4', 2.6);
    sun.position.set(-10, 22, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 17, bottom: -17, near: 1, far: 80 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    scene.add(sun);
    const lamps = [
      { pos: [-8.5, 2.6, -3.4], col: '#ffd6a8', day: 3, night: 8, dist: 10 },
      { pos: [0.5, 2.6, -3.4], col: '#ffd6a8', day: 3, night: 8, dist: 10 },
      { pos: [10, 2.4, -5.6], col: '#ffd6a8', day: 3, night: 7, dist: 8 },
      { pos: [10, 2.0, -0.2], col: '#b9a6ff', day: 0.8, night: 1.4, dist: 6 },
      { pos: [-11.2, 2.0, 3.8], col: '#ffc98a', day: 0.5, night: 6, dist: 7 },
      { pos: [-4.4, 2.2, 5.6], col: '#ffc98a', day: 0.3, night: 5, dist: 8 },
      { pos: [to3(940, 0).x, -0.7, to3(0, 737).z], col: '#5fe0ff', day: 0, night: 8, dist: 8 },
      { pos: [to3(890, 0).x, 2.4, to3(0, 80).z], col: '#ff9e6e', day: 3, night: 5, dist: 6 },
    ].map((l) => {
      const p = new THREE.PointLight(l.col, l.day, l.dist, 1.6);
      p.position.set(...l.pos);
      scene.add(p);
      return { ...l, light: p };
    });

    const T = makeTextures();
    const mats = {};
    buildVilla(scene, T, mats);
    buildTerrace(scene, T, mats);
    const beds = buildBeds(scene);
    const logos = Object.fromEntries(TEAM.filter((a) => DESKS[a.id]).map((a) => [a.id, a.id === 'superviseur' ? buildBossOffice(scene, a) : buildDesk(scene, a.id, a)]));
    const ringMat = () => new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
    const people = Object.fromEntries(TEAM.map((a, i) => {
      const c = makeChibi(a.look);
      c.root.scale.setScalar(1.15);
      scene.add(c.root);
      const lbl = makeLabel(a);
      scene.add(lbl.obj);
      const ring = mesh(new THREE.RingGeometry(0.42, 0.5, 32), ringMat(), { y: -0.12, rx: -Math.PI / 2, shadow: false, receive: false });
      ring.visible = false;
      scene.add(ring);
      return [a.id, { ...c, lbl, ring, heading: 0, seat: 0, lie: 0, swim: 0, phase: i * 0.53 }];
    }));

    const resize = () => {
      const w = host.clientWidth;
      const h = Math.round(w * 0.6);
      host.style.height = `${h}px`;
      renderer.setSize(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const cDay = { hemi: new THREE.Color('#fff4e4'), ground: new THREE.Color('#b8957a'), sun: new THREE.Color('#ffe7c4'), bulb: new THREE.Color('#efe6d2') };
    const cNight = { hemi: new THREE.Color('#6f7fb8'), ground: new THREE.Color('#20263d'), sun: new THREE.Color('#9fb4ff'), bulb: new THREE.Color('#ffc65c') };
    let k = brainRef.current.night ? 1 : 0;
    let winNight = null;
    const v = new THREE.Vector3();
    let raf;
    const clock = new THREE.Clock();
    let lastT = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      const nowMs = Date.now();
      const { rt, speakers, night } = brainRef.current;
      // Changement de point de vue demandé
      const f = focusRef.current;
      if (f.name !== f.applied) {
        f.applied = f.name;
        const pr = PRESETS[f.name] || PRESETS.villa;
        fly = { t: new THREE.Vector3(...pr.t), p: new THREE.Vector3(...pr.p) };
      }
      const dt = Math.min(0.25, t - lastT);
      lastT = t;
      if (fly) {
        const kf = 1 - Math.exp(-dt * 4.5);
        controls.target.lerp(fly.t, kf);
        camera.position.lerp(fly.p, kf);
        if (camera.position.distanceTo(fly.p) < 0.05) fly = null;
      }
      // Jour / nuit
      k += ((night ? 1 : 0) - k) * (1 - Math.exp(-dt * 1.5));
      hemi.intensity = lerp(0.9, 0.3, k);
      hemi.color.copy(cDay.hemi).lerp(cNight.hemi, k);
      hemi.groundColor.copy(cDay.ground).lerp(cNight.ground, k);
      sun.intensity = lerp(2.6, 0.55, k);
      sun.color.copy(cDay.sun).lerp(cNight.sun, k);
      scene.environmentIntensity = lerp(0.55, 0.1, k);
      for (const l of lamps) l.light.intensity = lerp(l.day, l.night, k) * (l.col === '#ff9e6e' ? 1 + Math.sin(t * 3) * 0.08 : 1);
      mats.bulbs.color.copy(cDay.bulb).lerp(cNight.bulb, k);
      mats.water.emissiveIntensity = 0.9 * k;
      mats.water.map.offset.set(t * 0.012, t * 0.007);
      if ((k > 0.5) !== winNight) { winNight = k > 0.5; mats.win.map = winNight ? T.skyNight : T.skyDay; mats.win.needsUpdate = true; host.classList.toggle('night', winNight); }

      const camDist = camera.position.distanceTo(controls.target);
      for (const a of TEAM) {
        const s = rt[a.id];
        const p = people[a.id];
        const pos = positionAt(s, nowMs);
        const { x, z } = to3(pos.x, pos.y);
        const moving = s.walking && nowMs < s.t0 + s.dur * 1000;
        const posed = s.walking ? null : s.pose;
        const atDesk = s.at === 'seat' && !s.walking;
        const working = nowMs < s.busyUntil && atDesk;
        const inBed = posed === 'lie' && s.poseH > 0.45;
        const sleeping = s.sleeping && !s.walking;
        p.seat += ((atDesk || posed === 'sit' ? 1 : 0) - p.seat) * 0.12;
        p.lie += ((posed === 'lie' ? 1 : 0) - p.lie) * 0.1;
        p.swim += ((posed === 'swim' ? 1 : 0) - p.swim) * 0.08;
        // Orientation
        let target;
        if (moving) {
          const d = to3(s.x, s.y);
          const fr = to3(s.fx, s.fy);
          target = Math.atan2(d.x - fr.x, d.z - fr.z);
        } else if (posed === 'lie') target = s.poseDir > 0 ? Math.PI : 0;
        else if (atDesk || posed) target = 0;
        else target = idleHeading(pos);
        let diff = target - p.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        p.heading += diff * (posed === 'lie' ? 0.25 : 0.16);
        p.root.rotation.y = p.heading;
        // Hauteur et pose
        const jt = (nowMs - s.jumpAt) / 700;
        const hop = jt >= 0 && jt < 1 ? Math.abs(Math.sin(jt * Math.PI * 2)) * 0.35 : 0;
        const sitY = posed === 'sit' ? s.poseH - 0.51 : -0.06;
        const bob = Math.sin(t * 2.2 + p.phase) * 0.035;
        const y = hop + p.seat * sitY + p.lie * (s.poseH || 0.5) + p.swim * (-1.25 + bob);
        p.root.position.set(x, y, z);
        p.root.scale.setScalar(lerp(1.15, inBed ? 0.9 : 1.0, p.lie));
        const incline = inBed ? 0 : 0.5;
        p.body.rotation.x = p.lie * (-Math.PI / 2 + incline);
        const lift = (inBed ? 0.28 : 0.12) * p.lie;
        const w = t * 12;
        if (moving) {
          p.parts.legL.rotation.x = Math.sin(w) * 0.65;
          p.parts.legR.rotation.x = -Math.sin(w) * 0.65;
          p.parts.armL.rotation.x = -Math.sin(w) * 0.55;
          p.parts.armR.rotation.x = Math.sin(w) * 0.55;
          p.parts.armL.rotation.z = -0.2;
          p.parts.armR.rotation.z = 0.2;
          p.body.position.y = Math.abs(Math.sin(w)) * 0.055;
          p.body.rotation.z = Math.sin(w) * 0.03;
        } else if (p.swim > 0.5) {
          p.parts.legL.rotation.x = Math.sin(t * 6) * 0.35;
          p.parts.legR.rotation.x = -Math.sin(t * 6) * 0.35;
          p.parts.armL.rotation.x = -1.5 + Math.sin(t * 3.2) * 0.8;
          p.parts.armR.rotation.x = -1.5 + Math.sin(t * 3.2 + Math.PI) * 0.8;
          p.body.position.y = 0;
          p.body.rotation.z *= 0.85;
        } else {
          const legs = -1.45 * p.seat;
          p.parts.legL.rotation.x += (legs - p.parts.legL.rotation.x) * 0.2;
          p.parts.legR.rotation.x += (legs - p.parts.legR.rotation.x) * 0.2;
          const lounging = p.lie > 0.5 && !inBed;
          const typing = working ? -1.05 : lounging ? -2.75 : 0;
          p.parts.armL.rotation.x = typing + (working ? Math.sin(t * 22) * 0.13 : lounging ? 0 : Math.sin(t * 1.6 + p.phase) * 0.05);
          p.parts.armR.rotation.x = typing + (working ? Math.sin(t * 22 + 1.6) * 0.13 : lounging ? 0 : -Math.sin(t * 1.6 + p.phase) * 0.05);
          p.parts.armL.rotation.z = lounging ? 0.5 : -0.2;
          p.parts.armR.rotation.z = lounging ? -0.5 : 0.2;
          p.body.position.y = lift + (p.lie > 0.5 ? Math.sin(t * 1.2 + p.phase) * 0.006 : Math.sin(t * 2 + p.phase) * 0.008);
          p.body.rotation.z *= 0.85;
        }
        p.parts.head.rotation.z = working ? Math.sin(t * 1.2 + p.phase) * 0.05 : Math.sin(t * 0.7 + p.phase) * 0.03;
        p.parts.head.rotation.x = working ? 0.08 : 0;
        p.parts.eyes.scale.y = sleeping || (t + p.phase) % 4.2 < 0.12 ? 0.12 : 1;
        p.parts.blob.visible = p.lie < 0.5 && p.swim < 0.5;
        // Rond dans l'eau autour du nageur
        p.ring.visible = p.swim > 0.6;
        if (p.ring.visible) {
          const rt2 = ((t + p.phase) % 1.8) / 1.8;
          p.ring.position.set(x, -0.12, z);
          p.ring.scale.setScalar(0.7 + rt2 * 1.2);
          p.ring.material.opacity = 0.7 * (1 - rt2);
        }
        if (logos[a.id]) logos[a.id].opacity += ((working ? 1 : 0.15) - logos[a.id].opacity) * 0.08;
        // Étiquette au-dessus de la tête
        p.root.updateMatrixWorld(true);
        p.parts.head.getWorldPosition(v);
        p.lbl.obj.position.set(v.x, v.y + 0.72, v.z);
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
        // Dans le dortoir vu de loin, les noms des dormeurs se chevauchent : on ne garde que 💤.
        const showName = !(sleeping && !speaking && camDist > 20);
        if (showName !== l.shown.name) { l.shown.name = showName; l.name.style.display = showName ? '' : 'none'; }
      }
      // Lits : couette bombée quand son propriétaire dort
      for (const b of beds) {
        const s = b.owner && rt[b.owner];
        const asleep = !!(s && s.sleeping && !s.walking && people[b.owner].lie > 0.6);
        b.lump.visible = asleep;
        b.flat.visible = !asleep;
        b.fold.visible = !asleep;
      }
      controls.update();
      // La cible reste dans la villa (déplacement latéral permis)
      const tx = Math.max(-14, Math.min(14, controls.target.x));
      const tz = Math.max(-9.5, Math.min(9.5, controls.target.z));
      if (tx !== controls.target.x || tz !== controls.target.z || controls.target.y !== 0) {
        camera.position.x += tx - controls.target.x;
        camera.position.z += tz - controls.target.z;
        controls.target.set(tx, 0, tz);
      }
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      const shared = new Set(cache.values());
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        for (const m of [].concat(o.material || [])) {
          if (shared.has(m)) continue;
          if (m.map) m.map.dispose();
          m.dispose();
        }
      });
      for (const tex of Object.values(T)) tex.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
      host.innerHTML = '';
    };
  }, []);

  return <div className="scene3d" ref={box3d} title="Fais glisser pour tourner, clic droit pour te déplacer, molette pour zoomer" />;
}
