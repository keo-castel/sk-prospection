// Le ciel, la mer, la ville au loin et la lumière, selon l'heure de Paris : journée dorée, soir cuivré, nuit.
import * as THREE from 'three';
import { Water } from 'three/examples/jsm/objects/Water.js';

const AMBIANCES = {
  jour: { haut: '#4f82bd', milieu: '#a9c6df', horizon: '#e9e2d6', soleil: '#ffe6c4', force: 3.4, ciel: 0.8, env: 0.8, dedans: 0.62, lampes: 0.1, enseigne: 0.1, mer: '#1d5d70', sable: '#d3bd97', etoiles: 0, dir: [-0.5, 0.72, 0.66], pose: 0.95 },
  soir: { haut: '#5877a6', milieu: '#a9b3cb', horizon: '#ecc3a6', soleil: '#ffb27c', force: 1.9, ciel: 0.75, env: 0.75, dedans: 0.95, lampes: 0.8, enseigne: 0.7, mer: '#1d4256', sable: '#e2cfb2', etoiles: 0, dir: [-0.8, 0.34, 0.6], pose: 1.0 },
  nuit: { haut: '#070d22', milieu: '#16204a', horizon: '#3d3f63', soleil: '#8ea6e8', force: 0.8, ciel: 0.4, env: 0.4, dedans: 1.05, lampes: 1, enseigne: 1.0, mer: '#0a1d30', sable: '#6d6a78', etoiles: 1, dir: [0.5, 0.75, 0.55], pose: 1.1 },
};
const JALONS = [[0, 'nuit'], [6.4, 'nuit'], [7.6, 'soir'], [9, 'jour'], [16.5, 'jour'], [18.6, 'soir'], [20.2, 'soir'], [21.2, 'nuit'], [24, 'nuit']];
const teinte = new THREE.Color();

export function ambiance(heure) {
  let i = 0;
  while (i < JALONS.length - 2 && heure > JALONS[i + 1][0]) i++;
  const [h0, a] = JALONS[i]; const [h1, b] = JALONS[i + 1];
  const k = Math.max(0, Math.min(1, (heure - h0) / (h1 - h0)));
  const A = AMBIANCES[a]; const B = AMBIANCES[b]; const r = {};
  for (const c of Object.keys(A)) {
    if (typeof A[c] === 'number') r[c] = A[c] + (B[c] - A[c]) * k;
    else if (Array.isArray(A[c])) r[c] = A[c].map((v, j) => v + (B[c][j] - v) * k);
    else r[c] = new THREE.Color(A[c]).lerp(teinte.set(B[c]), k);
  }
  return r;
}

const cielMat = () => new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { haut: { value: new THREE.Color() }, milieu: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, soleil: { value: new THREE.Color() }, dir: { value: new THREE.Vector3(0, 1, 0) }, etoiles: { value: 0 }, halo: { value: 1 } },
  vertexShader: 'varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `varying vec3 v; uniform vec3 haut, milieu, horizon, soleil, dir; uniform float etoiles, halo;
    float h(vec3 p){ p = fract(p*vec3(443.9,397.3,491.2)); p += dot(p, p.yzx+19.2); return fract((p.x+p.y)*p.z); }
    void main(){ vec3 d = normalize(v); float y = max(d.y, 0.);
      vec3 c = mix(horizon, milieu, smoothstep(0.,.2,y)); c = mix(c, haut, smoothstep(.12,.75,y));
      float s = max(dot(d, normalize(dir)), 0.); c += soleil * (pow(s, 6.)*.22 + pow(s, 60.)*.6 + pow(s, 900.)*6.) * halo;
      vec3 g = floor(d*420.); float e = h(g); c += etoiles * step(.9984, e) * smoothstep(.02,.3,y) * (.35+.65*fract(e*917.));
      gl_FragColor = vec4(c, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

// Vaguelettes : une carte de relief sans raccord, faite d'une somme d'ondes.
function relief(n = 256) {
  const h = new Float32Array(n * n);
  let g = 5; const r = () => { g = (g * 16807) % 2147483647; return g / 2147483647; };
  for (let o = 0; o < 46; o++) {
    const a = Math.round((r() - 0.5) * 26); const b = Math.round((r() - 0.5) * 26); const p = r() * 6.28; const f = 1 / (1.5 + Math.hypot(a, b));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] += f * Math.sin((2 * Math.PI * (a * x + b * y)) / n + p);
  }
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)]; const dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
      const l = Math.hypot(dx, dy, 0.55); const i = (y * n + x) * 4;
      d[i] = 127.5 - (dx / l) * 127; d[i + 1] = 127.5 - (dy / l) * 127; d[i + 2] = 127.5 + (0.55 / l) * 127; d[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function ville() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const x = c.getContext('2d'); let g = 9; const r = () => { g = (g * 16807) % 2147483647; return g / 2147483647; };
  x.fillStyle = '#000'; x.fillRect(0, 0, 64, 128);
  for (let j = 0; j < 32; j++) for (let i = 0; i < 12; i++) if (r() < 0.36) { x.fillStyle = `rgba(255,${190 + r() * 50 | 0},${130 + r() * 60 | 0},${0.35 + r() * 0.65})`; x.fillRect(i * 5.33 + 1, j * 4 + 1, 3.4, 2.1); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ color: '#a99f9b', roughness: 0.8, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.4 });
  const n = 46; const o = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), m, n);
  const M = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const a = (i / n - 0.5) * 2.5; const loin = 240 + r() * 190; const large = 13 + r() * 17;
    M.makeRotationY(r() * 0.6).setPosition(Math.sin(a) * loin * 1.15, -1, -Math.cos(a) * loin);
    M.scale(new THREE.Vector3(large, 14 + r() * r() * 88 + (r() > 0.85 ? 34 : 0), large * (0.7 + r() * 0.5)));
    o.setMatrixAt(i, M);
  }
  return { objet: o, texture: t, matiere: m };
}

export function creerDecor(scene, renderer, { legere }) {
  const ciel = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), cielMat());
  ciel.frustumCulled = false; ciel.renderOrder = -10;
  scene.add(ciel);
  const soleil = new THREE.DirectionalLight('#fff', 3);
  soleil.castShadow = true;
  soleil.shadow.mapSize.setScalar(legere ? 1024 : 2048);
  soleil.shadow.bias = -0.0004; soleil.shadow.normalBias = 0.05;
  const voute = new THREE.HemisphereLight('#fff', '#b08f70', 0.6);
  scene.add(soleil, soleil.target, voute);
  scene.fog = new THREE.Fog('#fff', 160, 560);

  const sable = new THREE.Mesh(new THREE.PlaneGeometry(1400, 700), new THREE.MeshStandardMaterial({ color: '#c3a67c', roughness: 1 }));
  sable.rotation.x = -Math.PI / 2; sable.position.set(0, -0.12, 34.4 - 350); sable.receiveShadow = !legere;
  scene.add(sable);
  const loin = ville();
  scene.add(loin.objet);

  // La mer : reflets de la tour sur ordinateur, reflets du ciel seulement en version légère.
  const vagues = relief();
  const surface = new THREE.PlaneGeometry(1600, 800);
  let mer;
  if (legere) {
    vagues.repeat.set(70, 35);
    mer = new THREE.Mesh(surface, new THREE.MeshStandardMaterial({ color: '#1b5a6b', roughness: 0.16, metalness: 0.25, normalMap: vagues, normalScale: new THREE.Vector2(0.45, 0.45) }));
  } else {
    mer = new Water(surface, { textureWidth: 512, textureHeight: 512, waterNormals: vagues, sunColor: 0xffffff, waterColor: 0x1b5a6b, distortionScale: 2.2, fog: true, clipBias: 0.02 });
    mer.material.uniforms.size.value = 2.6;
  }
  mer.rotation.x = -Math.PI / 2; mer.position.set(0, -0.75, 34.4 + 400);
  scene.add(mer);

  // Reflets sur la tour : une image du ciel, refaite quand la lumière change vraiment.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = new THREE.Scene();
  const cielStudio = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), cielMat());
  const solStudio = new THREE.Mesh(new THREE.CircleGeometry(49, 24), new THREE.MeshBasicMaterial({ color: '#8d7a66' }));
  solStudio.rotation.x = -Math.PI / 2; solStudio.position.y = -1.5;
  studio.add(cielStudio, solStudio);
  let cible = null; let heureEnv = null; let a = ambiance(18.6);

  const reglerCiel = (m, halo) => {
    for (const c of ['haut', 'milieu', 'horizon', 'soleil']) m.uniforms[c].value.copy(a[c]);
    m.uniforms.dir.value.set(...a.dir); m.uniforms.etoiles.value = a.etoiles; m.uniforms.halo.value = halo;
  };

  // Dans un étage ouvert, le soleil et le ciel comptent moins que les lampes, et le dehors s'efface dans la brume.
  let dose = 0;
  const doser = (k) => {
    dose = k;
    soleil.intensity = a.force * (1 - 0.62 * k);
    voute.intensity = a.ciel * (1 - 0.45 * k);
    scene.environmentIntensity = a.env * (1 - 0.5 * k);
    scene.fog.near = 160 - 96 * k; scene.fog.far = 560 - 400 * k;
  };

  const regler = (heure) => {
    a = ambiance(heure);
    reglerCiel(ciel.material, a.etoiles > 0.5 ? 0.35 : 1);
    soleil.color.copy(a.soleil); 
    voute.color.copy(a.milieu).lerp(teinte.set('#fff'), 0.35); 
    scene.fog.color.copy(a.horizon).lerp(a.milieu, 0.25);
    loin.matiere.emissiveIntensity = 0.15 + 1.5 * a.lampes;
    sable.material.color.copy(a.sable);
    if (legere) mer.material.color.copy(a.mer);
    else {
      mer.material.uniforms.waterColor.value.copy(a.mer); mer.material.uniforms.sunColor.value.copy(a.soleil).multiplyScalar(0.55 * Math.min(1, a.force / 2.5));
      mer.material.uniforms.sunDirection.value.set(...a.dir).normalize();
    }
    if (heureEnv === null || Math.abs(heureEnv - heure) > 0.2) {
      heureEnv = heure;
      reglerCiel(cielStudio.material, 0.5);
      solStudio.material.color.set('#8d7a66').multiplyScalar(0.15 + 0.6 * Math.min(1, a.force / 2.6));
      const neuf = pmrem.fromScene(studio, 0.03, 0.1, 100);
      scene.environment = neuf.texture;
      cible?.dispose(); cible = neuf;
    }
    doser(dose);
    return a;
  };


  // L'ombre portée suit ce que l'on regarde : toute la tour, ou un seul étage.
  const cadrerOmbre = (x, y, z, r, hautMini = 0) => {
    const d = new THREE.Vector3(...a.dir).normalize();
    if (d.y < hautMini) { d.y = hautMini; d.normalize(); }
    soleil.target.position.set(x, y, z);
    soleil.position.copy(soleil.target.position).addScaledVector(d, r * 2.4);
    const c = soleil.shadow.camera;
    c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = r * 0.3; c.far = r * 5;
    c.updateProjectionMatrix();
  };

  return {
    regler, doser, cadrerOmbre, soleil,
    get ambiance() { return a; },
    montrerMer: (oui) => { mer.visible = oui; },
    animer: (t) => { if (legere) vagues.offset.set(t * 0.012, t * 0.008); else mer.material.uniforms.time.value = t * 0.35; },
    detruire: () => {
      for (const o of [ciel, sable, mer, cielStudio, solStudio, loin.objet]) { o.geometry.dispose(); o.material.dispose(); }
      loin.objet.dispose(); loin.texture.dispose(); vagues.dispose(); cible?.dispose(); pmrem.dispose(); soleil.shadow.map?.dispose();
    },
  };
}
