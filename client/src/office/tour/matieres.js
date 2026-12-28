// Matières de la tour. La couleur est portée par les sommets ; leur quatrième composante donne la rugosité, ce qui
// permet de dessiner tout un étage avec une poignée de matières. L'éclairage intérieur (lampes, réflexions sur les
// murs) est calculé dans la matière : bien plus léger que des dizaines de lampes.
import * as THREE from 'three';

const DEDANS = /* glsl */`
  vec3 nMonde = inverseTransformDirection(normal, viewMatrix);
  float dans = step(abs(vMonde.x), 13.95) * step(-9.9, vMonde.z) * step(vMonde.z, 10.12) * step(0.1, vMonde.y) * step(vMonde.y, 53.3);
  float hEtage = vMonde.y < 6.5 ? vMonde.y - 0.15 : mod(vMonde.y - 6.55, 3.6) - 0.1;
  float lumiere = 0.66 + 0.34 * nMonde.y + 0.1 * nMonde.z;
  // Près du sol, l'ombre douce des meubles (calculée d'avance, étage par étage).
  float auSol = (1.0 - smoothstep(0.05, 0.16, hEtage)) * step(0.8, nMonde.y);
  vec2 uvSol = vec2((vMonde.x + 14.1) / 28.2, (10.2 - vMonde.z) / 20.4);
  float ombre = mix(1.0, texture2D(uOmbres, uvSol).r, uOmbresForce * step(abs(vMonde.y - uOmbresY), 0.3) * auSol);
  float coin = smoothstep(0.0, 0.9, hEtage) * 0.22 + 0.78;
  lumiere *= mix(coin, 1.0, auSol) * ombre;
  totalEmissiveRadiance += diffuseColor.rgb * uChaud * uDedans * lumiere * dans;
`;

export function creerMatieres() {
  const blanc = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blanc.needsUpdate = true;
  const u = {
    uDedans: { value: 0.5 },
    uChaud: { value: new THREE.Color('#ffe2bd') },
    uOmbres: { value: blanc },
    uOmbresForce: { value: 0 },
    uOmbresY: { value: 0 },
    uCoupe: { value: new THREE.Color('#1a2140') },
    uEnseigne: { value: 0.3 },
    uReflet: { value: 1 },
    uOuvert: { value: 0 },
  };

  const adapter = (m, { rugosite, dedans, coupe, enseigne, verre, srvb = rugosite || enseigne }) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMonde;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 pMonde = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            pMonde = instanceMatrix * pMonde;
          #endif
          vMonde = (modelMatrix * pMonde).xyz;`);
      let f = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vMonde;
        uniform float uDedans; uniform vec3 uChaud; uniform sampler2D uOmbres; uniform float uOmbresForce; uniform float uOmbresY;
        uniform vec3 uCoupe; uniform float uEnseigne; uniform float uReflet; uniform float uOuvert;`);
      // Les couleurs des sommets sont enregistrées telles qu'à l'écran (sRVB) : on les convertit pour l'éclairage.
      if (srvb) f = f.replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor.rgb * (vColor.rgb * (vColor.rgb * 0.305306011 + 0.682171111) + 0.012522878);');
      if (rugosite) f = f.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vColor.a;');
      if (dedans) f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${DEDANS}`);
      if (enseigne) f = f.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pow(diffuseColor.rgb, vec3(1.5)) * uEnseigne;');
      // Une cloison coupée montre une tranche unie, pas son intérieur creux.
      if (coupe) f = f.replace('#include <opaque_fragment>', 'if (!gl_FrontFacing) { if (uOuvert < 0.01) discard; outgoingLight = uCoupe; }\n#include <opaque_fragment>');
      // Le verre reflète davantage quand on le regarde de biais.
      if (verre) f = f.replace('#include <opaque_fragment>', 'diffuseColor.a = mix(diffuseColor.a, 0.85, uReflet * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 3.0));\n#include <opaque_fragment>');
      s.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `tour-${[rugosite, dedans, coupe, enseigne, verre, srvb].map((x) => (x ? 1 : 0)).join('')}`;
    return m;
  };

  const lueur = new THREE.Color('#ffd9a6');
  // Un jeu de matières par ensemble de pièces : chacun a son propre plan de coupe.
  const jeu = ({ plans = null, coupe = false } = {}) => {
    const commun = { clippingPlanes: plans, clipShadows: true, vertexColors: true, side: coupe ? THREE.DoubleSide : THREE.FrontSide };
    return {
      mat: adapter(new THREE.MeshStandardMaterial({ ...commun, roughness: 1, metalness: 0 }), { rugosite: true, dedans: true, coupe }),
      metal: adapter(new THREE.MeshStandardMaterial({ ...commun, roughness: 1, metalness: 0.82 }), { rugosite: true, dedans: true, coupe }),
      peinture: adapter(new THREE.MeshStandardMaterial({ ...commun, roughness: 1, metalness: 0.15, envMapIntensity: 1.3 }), { rugosite: true, srvb: false }),
      verre: adapter(new THREE.MeshStandardMaterial({ clippingPlanes: plans, color: '#8fb0c0', roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.13, depthWrite: false, envMapIntensity: 1.25 }), { verre: true }),
      // Vitres de façade : teintées, on devine l'intérieur sans le voir en plein jour.
      fume: adapter(new THREE.MeshStandardMaterial({ clippingPlanes: plans, color: '#1b2836', roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.62, depthWrite: false, envMapIntensity: 1.1 }), { verre: true }),
      depoli: new THREE.MeshStandardMaterial({ clippingPlanes: plans, color: '#eef2f3', roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false }),
      lueur: new THREE.MeshBasicMaterial({ clippingPlanes: plans, color: lueur }),
      ecran: new THREE.MeshBasicMaterial({ clippingPlanes: plans, color: '#8fbdf0' }),
      enseigne: adapter(new THREE.MeshStandardMaterial({ ...commun, roughness: 0.4, metalness: 0 }), { enseigne: true }),
      gens: adapter(new THREE.MeshStandardMaterial({ clippingPlanes: plans, vertexColors: true, side: THREE.DoubleSide, roughness: 1 }), { rugosite: true, dedans: true }),
    };
  };
  const jeux = [];
  return {
    u,
    jeu: (o) => { const j = jeu(o); jeux.push(j); return j; },
    // Lampes et écrans : plus forts quand le jour baisse.
    fumer: (o) => { for (const j of jeux) j.fume.opacity = o; },
    eclat: (k) => { for (const j of jeux) { j.lueur.color.copy(lueur).multiplyScalar(0.9 + 1.5 * k); j.ecran.color.set('#8fbdf0').multiplyScalar(0.85 + 0.5 * k); } },
    detruire: () => { blanc.dispose(); for (const j of jeux) Object.values(j).forEach((m) => m.dispose()); },
  };
}
