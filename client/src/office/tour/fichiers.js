// Chargement des fichiers 3D de la tour (client/public/tour) : décors, mobilier, étages, personnages.
// Les fichiers sont compressés en gzip et décompressés ici, sans module WebAssembly : la politique de sécurité du
// site (netlify.toml) interdit d'en exécuter. Chaque fichier n'est demandé qu'une fois.
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const BASE = `${import.meta.env?.BASE_URL || '/'}tour/`;
const gltf = new GLTFLoader();
const cache = new Map();

async function degonfler(octets) {
  const u = new Uint8Array(octets);
  // Certains serveurs livrent le fichier déjà décompressé.
  if (u[0] !== 0x1f || u[1] !== 0x8b) return octets;
  if (typeof DecompressionStream !== 'undefined') {
    try {
      return await new Response(new Blob([octets]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    } catch { /* navigateur ancien : on passe par la version JavaScript */ }
  }
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  return gunzipSync(u).buffer;
}

async function lire(nom, avance) {
  const r = await fetch(BASE + nom);
  if (!r.ok) throw new Error(`${nom} : ${r.status}`);
  const total = +r.headers.get('content-length') || 0;
  if (!avance || !total || !r.body?.getReader) return r.arrayBuffer();
  const lecteur = r.body.getReader();
  const morceaux = []; let recu = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    morceaux.push(value); recu += value.length;
    avance(Math.min(1, recu / total));
  }
  return new Blob(morceaux).arrayBuffer();
}

const unefois = (cle, f) => {
  if (!cache.has(cle)) cache.set(cle, f().catch((e) => { cache.delete(cle); throw e; }));
  return cache.get(cle);
};

// Un fichier de formes → { nom: { matrice, parties: [{ geometrie, matiere }] } }
export const chargerFormes = (nom, avance) => unefois(nom, async () => {
  const octets = await degonfler(await lire(`${nom}.glb.gz`, avance));
  const { scene } = await gltf.parseAsync(octets, '');
  const formes = {};
  for (const o of scene.children) {
    o.updateMatrix();
    const meshes = o.isMesh ? [o] : o.children.filter((c) => c.isMesh);
    formes[o.userData.name || o.name] = { matrice: o.matrix.clone(), parties: meshes.map((m) => ({ geometrie: m.geometry, matiere: m.material.name })) };
  }
  return formes;
});

export const chargerPlan = () => unefois('plan', async () => (await fetch(`${BASE}plan.json`)).json());
export const chargerPoses = () => unefois('equipe.json', async () => (await fetch(`${BASE}equipe.json`)).json());
export const adresse = (nom) => BASE + nom;
