// Vue 3D du bureau (Three.js) : personnages chibi modélisés en volumes simples, ombres, caméra orientable.
// Le cerveau partagé (brain.js) décide des trajets ; ici on interpole les positions à chaque image
// et on anime jambes, bras, sauts et clignements. Les bulles sont des étiquettes HTML posées au-dessus des têtes.
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { TEAM } from './team.js';
import { DESKS, W, positionAt } from './brain.js';

const S = 50; // unités du plan par mètre
const to3 = (x, y) => ({ x: (x - W / 2) / S, z: (y - 330) / S });

// ---------- Matériaux ----------
const mats = new Map();
function mat(color, opts = {}) {
  const key = `${color}|${JSON.stringify(opts)}`;
  if (!mats.has(key)) mats.set(key, new THREE.MeshToonMaterial({ color, ...opts }));
  return mats.get(key);
}
function mesh(geo, material, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shadow = true } = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.scale.set(sx, sy, sz);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}
const box = (w, h, d, color, o) => mesh(new THREE.BoxGeometry(w, h, d), mat(color), o);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------- Personnage chibi ----------
function makeChibi(look) {
  const { skin, hair = 'short', hairColor = '#2b1d14', beard, glasses, hijab, shirt, pants = '#2c3142', headset, bigForehead } = look;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const parts = {};
  const dark = mat('#1b1b22');
  const skinM = mat(skin);
  const hairM = mat(hairColor, { side: THREE.DoubleSide });

  // Jambes (pivot à la hanche)
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(0.11 * side, 0.42, 0);
    leg.add(mesh(new THREE.CapsuleGeometry(0.085, 0.2, 4, 10), mat(pants), { y: -0.16 }));
    leg.add(mesh(new THREE.SphereGeometry(0.1, 12, 8), dark, { y: -0.36, z: 0.03, sx: 1, sy: 0.6, sz: 1.4 }));
    body.add(leg);
    parts[side < 0 ? 'legL' : 'legR'] = leg;
  }
  // Corps
  body.add(mesh(new THREE.CapsuleGeometry(0.25, 0.2, 6, 14), mat(shirt), { y: 0.66, sz: 0.85 }));
  // Bras (pivot à l'épaule)
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0.3 * side, 0.82, 0);
    arm.rotation.z = 0.18 * side;
    arm.add(mesh(new THREE.CapsuleGeometry(0.075, 0.18, 4, 8), mat(shirt), { y: -0.13 }));
    arm.add(mesh(new THREE.SphereGeometry(0.075, 10, 8), skinM, { y: -0.29 }));
    body.add(arm);
    parts[side < 0 ? 'armL' : 'armR'] = arm;
  }
  // Voile : drapé autour du cou et des épaules
  if (hijab) body.add(mesh(new THREE.CylinderGeometry(0.28, 0.43, 0.36, 22), mat(hijab), { y: 0.86 }));

  // Tête
  const head = new THREE.Group();
  head.position.y = bigForehead ? 1.2 : 1.17;
  body.add(head);
  parts.head = head;
  head.add(mesh(new THREE.SphereGeometry(0.42, 32, 24), skinM, { sy: bigForehead ? 1.08 : 1 }));
  const eyeY = bigForehead ? -0.07 : -0.02;
  if (!hijab) for (const side of [-1, 1]) head.add(mesh(new THREE.SphereGeometry(0.075, 10, 8), skinM, { x: 0.41 * side, y: eyeY }));

  // Visage
  const eyes = new THREE.Group();
  for (const side of [-1, 1]) {
    eyes.add(mesh(new THREE.SphereGeometry(0.06, 14, 10), mat('#24180f'), { x: 0.14 * side, y: eyeY, z: 0.385, sy: 1.3, sz: 0.5, shadow: false }));
    eyes.add(mesh(new THREE.SphereGeometry(0.02, 8, 6), mat('#ffffff'), { x: 0.14 * side + 0.02, y: eyeY + 0.03, z: 0.415, shadow: false }));
    head.add(mesh(new THREE.SphereGeometry(0.05, 10, 8), mat('#ff8a8a', { transparent: true, opacity: 0.45 }), { x: 0.23 * side, y: eyeY - 0.11, z: 0.34, sx: 1.4, sy: 0.7, sz: 0.4, shadow: false }));
  }
  head.add(eyes);
  parts.eyes = eyes;
  const mouthY = beard ? eyeY - 0.19 : eyeY - 0.15;
  head.add(mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 14, Math.PI), mat(beard ? '#f0c9a8' : '#5a2e1e'), { y: mouthY, z: beard ? 0.43 : 0.395, rz: Math.PI, shadow: false }));

  // Cheveux / voile
  const cap = (theta, opts = {}) => mesh(new THREE.SphereGeometry(0.445, 28, 16, opts.phiStart || 0, opts.phiLength || Math.PI * 2, 0, theta), hairM, opts.t || {});
  if (hijab) {
    // Voile : couvre toute la tête sauf le visage
    head.add(mesh(new THREE.SphereGeometry(0.475, 30, 20, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.8), mat(hijab, { side: THREE.DoubleSide })));
  } else if (hair === 'receding') {
    // Grand front : cheveux sur les côtés et à l'arrière seulement
    head.add(cap(Math.PI * 0.62, { phiStart: Math.PI / 2 + 1.05, phiLength: Math.PI * 2 - 2.1, t: { sy: bigForehead ? 1.08 : 1 } }));
    head.add(mesh(new THREE.ConeGeometry(0.035, 0.1, 6), hairM, { y: 0.47, z: 0.05, rx: 0.3 }));
  } else {
    const theta = { short: 0.5, buzz: 0.42, puffs: 0.46, long: 0.52, bun: 0.46 }[hair] || 0.46;
    head.add(cap(Math.PI * theta, { t: { rx: -0.32 } }));
    if (hair === 'short') for (let i = -2; i <= 2; i++) head.add(mesh(new THREE.ConeGeometry(0.07, 0.17, 6), hairM, { x: i * 0.09, y: 0.36 - Math.abs(i) * 0.03, z: 0.2, rx: 0.9, rz: -i * 0.25 }));
    if (hair === 'puffs') for (const side of [-1, 1]) head.add(mesh(new THREE.SphereGeometry(0.2, 16, 12), hairM, { x: 0.34 * side, y: 0.32, z: -0.05 }));
    if (hair === 'bun') head.add(mesh(new THREE.SphereGeometry(0.17, 16, 12), hairM, { y: 0.42, z: -0.14 }));
    if (hair === 'long') head.add(mesh(new THREE.CapsuleGeometry(0.34, 0.32, 6, 14), hairM, { y: -0.26, z: -0.16, sx: 1.2, sz: 0.6 }));
  }
  if (beard) {
    head.add(mesh(new THREE.SphereGeometry(0.435, 28, 12, Math.PI / 2 - 1.25, 2.5, Math.PI * 0.55, Math.PI * 0.33), hairM, { sy: bigForehead ? 1.08 : 1 }));
    head.add(mesh(new THREE.CapsuleGeometry(0.022, 0.12, 4, 8), hairM, { y: mouthY + 0.05, z: 0.41, rz: Math.PI / 2 }));
  }
  if (glasses) {
    const g = mat('#151515');
    for (const side of [-1, 1]) head.add(mesh(new THREE.TorusGeometry(0.095, 0.016, 6, 18), g, { x: 0.14 * side, y: eyeY, z: 0.42, shadow: false }));
    head.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 6), g, { y: eyeY, z: 0.43, rz: Math.PI / 2, shadow: false }));
  }
  if (headset) {
    const hm = mat('#2a2a2a');
    head.add(mesh(new THREE.TorusGeometry(0.49, 0.025, 6, 24, Math.PI), hm));
    for (const side of [-1, 1]) head.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.07, 14), hm, { x: 0.48 * side, rz: Math.PI / 2 }));
    head.add(mesh(new THREE.CapsuleGeometry(0.012, 0.28, 4, 6), hm, { x: -0.36, y: -0.2, z: 0.22, rx: 1.2, rz: -0.6 }));
    head.add(mesh(new THREE.SphereGeometry(0.03, 8, 6), mat('#e08a7e'), { x: -0.2, y: -0.27, z: 0.36 }));
  }
  return { root, body, parts };
}

// ---------- Décor ----------
function buildOffice(scene) {
  const room = new THREE.Group();
  scene.add(room);
  // Sol en lames de bois
  const wood = canvasTexture(512, 512, (g) => {
    g.fillStyle = '#4a3426';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 16; i++) {
      g.fillStyle = i % 2 ? '#523a2b' : '#47321f';
      g.fillRect(0, i * 32, 512, 31);
      g.fillStyle = '#2e2017';
      g.fillRect(((i * 197) % 512), i * 32, 3, 32);
    }
  });
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
  wood.repeat.set(5.5, 3.3);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 18), new THREE.MeshToonMaterial({ map: wood }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, 4.6);
  floor.receiveShadow = true;
  room.add(floor);
  // Murs
  room.add(box(30, 6, 0.2, '#1e2537', { y: 3, z: -4.4, shadow: false }));
  room.add(box(30, 0.16, 0.24, '#141a28', { y: 0.08, z: -4.28, shadow: false }));
  // Fenêtres
  for (const x of [-1.6, 1.6]) {
    room.add(box(2.1, 1.7, 0.08, '#59627a', { x, y: 2.1, z: -4.28, shadow: false }));
    room.add(mesh(new THREE.PlaneGeometry(1.9, 1.5), new THREE.MeshBasicMaterial({ color: '#a8cdf5' }), { x, y: 2.1, z: -4.23, shadow: false }));
    room.add(box(0.06, 1.5, 0.04, '#59627a', { x, y: 2.1, z: -4.21, shadow: false }));
    room.add(box(1.9, 0.06, 0.04, '#59627a', { x, y: 2.1, z: -4.21, shadow: false }));
  }
  // Tableau blanc
  const board = canvasTexture(512, 256, (g) => {
    g.fillStyle = '#eef1f6';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#24304a';
    g.font = 'bold 40px Montserrat, sans-serif';
    g.fillText('OBJECTIF DU MOIS', 30, 70);
    g.fillStyle = '#c0392b';
    g.font = '34px Montserrat, sans-serif';
    g.fillText('40 RDV · BTP · Immo', 30, 125);
    g.strokeStyle = '#2f6f68';
    g.lineWidth = 8;
    g.beginPath();
    [[40, 220], [130, 190], [210, 225], [300, 160], [390, 175], [470, 110]].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  });
  room.add(box(3.2, 1.7, 0.08, '#9aa3b5', { x: -6.2, y: 2.05, z: -4.28, shadow: false }));
  room.add(mesh(new THREE.PlaneGeometry(3, 1.5), new THREE.MeshBasicMaterial({ map: board }), { x: -6.2, y: 2.05, z: -4.23, shadow: false }));
  // Logo SK
  new THREE.TextureLoader().load('/sk-mark.png', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    room.add(mesh(new THREE.PlaneGeometry(1.9, 1.2), new THREE.MeshBasicMaterial({ map: t, transparent: true }), { x: 4.4, y: 2.2, z: -4.28, shadow: false }));
  });
  // Horloge
  room.add(mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 28), mat('#eef1f6'), { x: 6.9, y: 2.4, z: -4.27, rx: Math.PI / 2, shadow: false }));
  room.add(box(0.04, 0.3, 0.02, '#24304a', { x: 6.9, y: 2.52, z: -4.22, shadow: false }));
  room.add(box(0.22, 0.04, 0.02, '#24304a', { x: 7.0, y: 2.4, z: -4.22, shadow: false }));
  // Coin café
  room.add(box(2.6, 0.9, 0.8, '#5a4636', { x: 8.6, y: 0.45, z: -3.6 }));
  room.add(box(2.7, 0.06, 0.86, '#cfc6b8', { x: 8.6, y: 0.93, z: -3.6 }));
  room.add(box(0.45, 0.6, 0.4, '#2f2f36', { x: 8.6, y: 1.26, z: -3.7 }));
  room.add(box(0.2, 0.1, 0.02, '#e08a7e', { x: 8.6, y: 1.4, z: -3.49, shadow: false }));
  room.add(mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.16, 12), mat('#f2f2f2'), { x: 7.8, y: 1.04, z: -3.5 }));
  room.add(mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.16, 12), mat('#c99272'), { x: 9.4, y: 1.04, z: -3.5 }));
  // Tapis et canapé
  room.add(mesh(new THREE.CircleGeometry(2, 40), mat('#2a3550'), { x: 8.1, y: 0.01, z: 1.1, rx: -Math.PI / 2, sx: 1.2, shadow: false }));
  room.add(box(2.8, 0.45, 0.9, '#6c4f8a', { x: 8.1, y: 0.25, z: 0.55 }));
  room.add(box(2.8, 0.7, 0.3, '#7d5ea0', { x: 8.1, y: 0.6, z: 0.05 }));
  for (const side of [-1, 1]) room.add(box(0.3, 0.6, 0.9, '#7d5ea0', { x: 8.1 + 1.4 * side, y: 0.35, z: 0.55 }));
  // Imprimante
  room.add(box(0.9, 0.75, 0.7, '#4a4f5c', { x: -9.6, y: 0.38, z: 0.5 }));
  room.add(box(0.95, 0.4, 0.75, '#d7dbe3', { x: -9.6, y: 0.95, z: 0.5 }));
  room.add(box(0.5, 0.02, 0.3, '#ffffff', { x: -9.6, y: 1.16, z: 0.6 }));
  // Boîte aux lettres
  room.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8), mat('#4a4f5c'), { x: 9.5, y: 0.5, z: 3.9 }));
  room.add(box(0.6, 0.7, 0.5, '#c0392b', { x: 9.5, y: 1.3, z: 3.9 }));
  room.add(box(0.36, 0.06, 0.02, '#5b1a14', { x: 9.5, y: 1.45, z: 4.16, shadow: false }));
  // Plantes
  for (const [x, z, s] of [[-9.8, -3.5, 1.2], [6.2, 4.1, 1], [-9.8, 4.0, 0.9]]) {
    room.add(mesh(new THREE.CylinderGeometry(0.28 * s, 0.22 * s, 0.5 * s, 14), mat('#8b5a3c'), { x, y: 0.25 * s, z }));
    room.add(mesh(new THREE.SphereGeometry(0.5 * s, 14, 10), mat('#3f8a5a'), { x, y: 0.85 * s, z }));
    room.add(mesh(new THREE.SphereGeometry(0.34 * s, 12, 8), mat('#4fa06a'), { x: x + 0.25 * s, y: 1.1 * s, z: z + 0.1 }));
  }
  return room;
}

function buildDesk(scene, id, agent) {
  const [x0, y0] = DESKS[id];
  const { x, z } = to3(x0, y0);
  const g = new THREE.Group();
  g.position.set(x, 0, z + 0.42);
  scene.add(g);
  g.add(box(2.5, 0.08, 0.8, '#8a6a4f', { y: 0.78 }));
  for (const [lx, lz] of [[-1.15, -0.32], [1.15, -0.32], [-1.15, 0.32], [1.15, 0.32]]) g.add(box(0.08, 0.76, 0.08, '#4a3628', { x: lx, y: 0.38, z: lz }));
  g.add(box(2.4, 0.5, 0.04, '#6b4f3a', { y: 0.5, z: 0.36 }));
  // Portable : clavier côté personnage, écran tourné vers lui (on en voit le dos)
  g.add(box(0.62, 0.03, 0.42, '#3a4152', { x: -0.55, y: 0.835, z: -0.1 }));
  const lidMat = new THREE.MeshToonMaterial({ color: '#3a4152', emissive: new THREE.Color(agent.color), emissiveIntensity: 0 });
  g.add(mesh(new THREE.BoxGeometry(0.62, 0.42, 0.03), lidMat, { x: -0.55, y: 1.05, z: 0.12, rx: -0.25 }));
  // Tasse, papiers, plante
  g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 12), mat('#efe9df'), { x: 0.75, y: 0.88, z: 0.05 }));
  g.add(box(0.3, 0.01, 0.22, '#f6f2ea', { x: 0.25, y: 0.83, z: 0.05, ry: 0.2 }));
  // Plaque au nom de l'agent
  const plate = canvasTexture(256, 64, (c) => {
    c.fillStyle = '#1b2133';
    c.fillRect(0, 0, 256, 64);
    c.fillStyle = agent.color;
    c.font = 'bold 34px Montserrat, sans-serif';
    c.textAlign = 'center';
    c.fillText(agent.nom, 128, 44);
  });
  g.add(mesh(new THREE.PlaneGeometry(0.62, 0.16), new THREE.MeshBasicMaterial({ map: plate }), { y: 0.55, z: 0.385, shadow: false }));
  return lidMat;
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
  obj.position.set(0, 1.78, 0);
  return { obj, say, emote, dots, shown: { say: null, len: -1, emote: null, dots: null } };
}

export default function Scene3D({ brain }) {
  const box3d = useRef(null);
  const brainRef = useRef(brain);
  brainRef.current = brain;

  useEffect(() => {
    const host = box3d.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = 'labels3d';
    host.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0d0f16');
    scene.fog = new THREE.Fog('#0d0f16', 30, 52);
    const camera = new THREE.PerspectiveCamera(33, 16 / 9, 0.1, 100);
    camera.position.set(0, 12.5, 14);
    const controls = new OrbitControls(camera, labels.domElement);
    controls.target.set(0, 0.4, -0.4);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 7;
    controls.maxDistance = 24;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = 1.25;
    controls.minAzimuthAngle = -1;
    controls.maxAzimuthAngle = 1;
    controls.update();

    scene.add(new THREE.HemisphereLight('#dfe8ff', '#3b2a20', 1.6));
    const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
    sun.position.set(-6, 12, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 9, bottom: -9, near: 1, far: 40 });
    sun.shadow.bias = -0.0005;
    scene.add(sun);
    const lamp = new THREE.PointLight('#c99272', 8, 9);
    lamp.position.set(8.6, 2.4, -2.6);
    scene.add(lamp);

    buildOffice(scene);
    const lids = Object.fromEntries(TEAM.map((a) => [a.id, buildDesk(scene, a.id, a)]));
    const people = Object.fromEntries(TEAM.map((a, i) => {
      const c = makeChibi(a.look);
      c.root.scale.setScalar(1.2);
      const lbl = makeLabel(a);
      c.root.add(lbl.obj);
      scene.add(c.root);
      return [a.id, { ...c, lbl, heading: 0, blinkOffset: i * 0.53 }];
    }));

    const resize = () => {
      const w = host.clientWidth;
      const h = Math.round(w * 0.55);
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
        const working = nowMs < s.busyUntil && s.at === 'seat' && !moving;
        // Orientation : vers la destination en marche, vers la caméra sinon.
        let target = 0;
        if (moving) {
          const d = to3(s.x, s.y);
          const f = to3(s.fx, s.fy);
          target = Math.atan2(d.x - f.x, d.z - f.z);
        }
        let diff = target - p.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        p.heading += diff * 0.18;
        p.root.rotation.y = p.heading;
        // Saut de joie
        const jt = (nowMs - s.jumpAt) / 700;
        const hop = jt >= 0 && jt < 1 ? Math.abs(Math.sin(jt * Math.PI * 2)) * 0.35 : 0;
        p.root.position.set(x, hop, z);
        // Marche, frappe au clavier, repos
        const w = t * 13;
        if (moving) {
          p.parts.legL.rotation.x = Math.sin(w) * 0.6;
          p.parts.legR.rotation.x = -Math.sin(w) * 0.6;
          p.parts.armL.rotation.x = -Math.sin(w) * 0.5;
          p.parts.armR.rotation.x = Math.sin(w) * 0.5;
          p.body.position.y = Math.abs(Math.sin(w)) * 0.05;
        } else {
          p.parts.legL.rotation.x *= 0.8;
          p.parts.legR.rotation.x *= 0.8;
          const typing = working ? -0.95 : 0;
          p.parts.armL.rotation.x = typing + (working ? Math.sin(t * 24) * 0.12 : Math.sin(t * 1.6) * 0.04);
          p.parts.armR.rotation.x = typing + (working ? Math.sin(t * 24 + 1.5) * 0.12 : -Math.sin(t * 1.6) * 0.04);
          p.body.position.y = Math.sin(t * 2 + p.blinkOffset) * 0.008;
        }
        p.parts.head.rotation.z = working ? Math.sin(t * 1.3 + p.blinkOffset) * 0.04 : 0;
        // Clignement des yeux
        p.parts.eyes.scale.y = (t + p.blinkOffset) % 4.2 < 0.12 ? 0.15 : 1;
        // Écran allumé quand l'agent travaille à son poste
        lids[a.id].emissiveIntensity += ((working ? 0.9 : 0) - lids[a.id].emissiveIntensity) * 0.1;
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
      renderer.dispose();
      host.innerHTML = '';
    };
  }, []);

  return <div className="scene3d" ref={box3d} title="Fais glisser pour tourner, molette pour zoomer" />;
}
