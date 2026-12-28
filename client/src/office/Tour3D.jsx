// Vue 3D du bureau : la tour SK, en direct. On voit la tour entière depuis la mer, ou un étage ouvert avec ses
// agents. Les déplacements viennent du « cerveau » partagé avec la vue 2D (brain.js) : personne ne bouge sans raison.
// Le bâtiment et les habitants sont dans ./tour (réutilisables pour une visite à la première personne).
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { TEAM } from './team.js';
import { parisClock } from './brain.js';
import { creerMonde } from './tour/monde.js';
import { creerVie } from './tour/vie.js';
import { NIVEAUX, PAR_NIVEAU, PAR_VUE, CORPS, FONDATEURS, POSTES, icone } from './tour/lieux.js';
import { empiler } from './tour/bulles.js';

const IDS = TEAM.map((a) => a.id);
const calme = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// Téléphone ou petite machine : moins de détails, même contenu.
const estLeger = () => window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 760 || (navigator.hardwareConcurrency || 8) <= 4;

// ---------- Étiquettes (bulle, icône, nom) ----------
function creerEtiquette(nom, couleur) {
  const el = document.createElement('div');
  el.className = 'lbl3d';
  el.style.setProperty('--agent', couleur);
  const morceau = (c) => { const d = document.createElement('div'); d.className = c; el.append(d); return d; };
  const say = morceau('say3d'); const emote = morceau('emote3d'); const dots = morceau('typing-dots');
  dots.innerHTML = '<i></i><i></i><i></i>';
  const name = morceau('name3d');
  name.textContent = nom;
  say.dataset.nom = nom;
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 1);
  return { obj, say, emote, dots, name, vu: { say: null, len: -1, emote: null, dots: null, nom: true, monte: 0 }, depuis: 0 };
}
function majEtiquette(l, { texte, emote, dots, nom }, t) {
  if (texte !== l.vu.say) { l.vu.say = texte; l.vu.len = -1; l.depuis = t; l.say.style.display = texte ? 'block' : 'none'; }
  if (texte) {
    const len = Math.min(texte.length, Math.floor((t - l.depuis) / 9));
    if (len !== l.vu.len) { l.vu.len = len; l.say.textContent = texte.slice(0, len); }
  }
  if (emote !== l.vu.emote) { l.vu.emote = emote; l.emote.textContent = emote || ''; l.emote.style.display = emote ? 'block' : 'none'; }
  if (dots !== l.vu.dots) { l.vu.dots = dots; l.dots.style.display = dots ? 'flex' : 'none'; }
  if (nom !== l.vu.nom) { l.vu.nom = nom; l.name.style.display = nom ? '' : 'none'; }
}

// Deux voisins parlent : leurs bulles s'empilent, et celle qui monte rappelle qui parle.
function rangerBulles(liste, camera, w, h, v) {
  const actives = liste.filter((l) => l.obj.visible && l.vu.say);
  const monte = actives.length < 2 ? [] : empiler(actives.map((l) => {
    v.copy(l.obj.position).project(camera);
    return { x: (v.x * 0.5 + 0.5) * w, bas: (0.5 - v.y * 0.5) * h - l.name.offsetHeight - 3, l: l.say.offsetWidth, h: l.say.offsetHeight };
  }));
  for (const l of liste) {
    const m = monte[actives.indexOf(l)] || 0;
    if (Math.abs(m - l.vu.monte) < 2 && (m > 0) === (l.vu.monte > 0)) continue;
    l.vu.monte = m; l.say.style.marginBottom = m ? `${m}px` : ''; l.say.classList.toggle('haute', m > 0);
  }
}

// Quelle pose, selon ce que fait vraiment la personne.
function poseDe(g, p, { travaille, sautille, t, phase }) {
  if (g.etat === 'marche' || (g.etat === 'monte' && g.pts.length)) return { pose: 'debout', marche: 1, vitesse: 2.6 };
  if (g.etat !== 'la') return { pose: 'debout' };
  if (g.lieu.pose === 'dort') return { pose: 'dort', vif: 2 };
  if (sautille) return { pose: g.lieu.pose === 'assis' ? 'repos' : 'salut', vif: 12 };
  const moment = Math.floor((t + phase * 3) / 3.4);
  const regard = Math.sin(t * 0.37 + phase) * Math.sin(t * 0.19 + phase * 2) * 0.45;
  const auPoste = g.destin.quoi === 'poste';
  if (g.lieu.pose === 'assis') {
    if (!auPoste || !travaille) return { pose: 'repos', regard, vif: 4 };
    if (moment % 4 === 3) return { pose: moment % 8 === 3 ? 't2' : 't3', vif: 5 };
    return { pose: Math.sin(t * 13 + phase) + Math.sin(t * 7.3 + phase) > 0 ? 't0' : 't1', vif: 16 };
  }
  if (auPoste) {
    if (p.poses.ha && travaille) return { pose: ['ha', 'hb', 'hc', 'hd'][moment % 4], vif: 3.2 };
    if (p.poses.poste) return { pose: 'poste', regard: travaille ? 0 : regard };
    return { pose: travaille ? ['parle', 'montre'][moment % 2] : 'debout', regard, vif: 4 };
  }
  if (g.destin.quoi === 'visite') return { pose: moment % 2 ? 'parle' : 'debout', vif: 4 };
  if (g.destin.quoi === 'tableau') return { pose: moment % 2 ? 'montre' : 'debout', vif: 4 };
  return { pose: 'debout', regard, vif: 4 };
}

export default function Tour3D({ brain, focus = 'tour', onFocus }) {
  const boite = useRef(null);
  const cerveau = useRef(brain);
  cerveau.current = brain;
  const vueRef = useRef(focus);
  vueRef.current = focus;
  const aller = useRef(onFocus);
  aller.current = onFocus;
  const [avance, setAvance] = useState(0);
  const [etat, setEtat] = useState('charge'); // charge · pret · erreur

  useEffect(() => {
    const hote = boite.current;
    const legere = estLeger();
    let fini = false;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setEtat('erreur');
      return undefined;
    }
    let finesse = Math.min(window.devicePixelRatio || 1, legere ? 1.5 : 2);
    renderer.setPixelRatio(finesse);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    hote.append(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = 'labels3d';
    hote.append(labels.domElement);
    const ailleurs = document.createElement('button');
    ailleurs.type = 'button'; ailleurs.className = 'ailleurs3d'; ailleurs.style.display = 'none';
    hote.append(ailleurs);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1.6, 0.5, 1500);
    const controls = new OrbitControls(camera, labels.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08; controls.zoomToCursor = false;
    controls.screenSpacePanning = false;

    // ---------- Points de vue ----------
    const cadrage = (vue) => {
      const a = camera.aspect;
      const e = PAR_VUE[vue];
      if (!e) {
        const loin = Math.max(1, 0.8 / a) * 156;
        const d = new THREE.Vector3(0.42, 0.03, 0.91).normalize();
        const t = new THREE.Vector3(a > 1.2 ? 9 : 5, 35, 0);
        return { t, p: t.clone().addScaledVector(d, loin).setY(13), min: 45, max: 190, polaire: [0.7, 1.62] };
      }
      const t = new THREE.Vector3(0, e.sol + 0.4, a > 1.1 ? 0.6 : -0.6);
      // Écran large : l'étage vu de la mer. Téléphone : vu du petit côté, pour qu'il remplisse la hauteur.
      const d = (a > 1.1 ? new THREE.Vector3(0.1, 0.8, 0.74) : new THREE.Vector3(0.7, 0.9, 0.05)).normalize();
      return { t, p: t.clone().addScaledVector(d, a > 1.1 ? Math.max(33, 33 * (1.56 / a) ** 0.92) : (0.82 / a) * 47), min: 8, max: 75, polaire: [0.05, 1.2] };
    };
    let vol = null; let vueActive = null;
    const viserVue = (direct) => {
      vueActive = vueRef.current;
      const c = cadrage(vueActive);
      controls.minDistance = 1; controls.maxDistance = 400; controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI;
      if (direct || calme()) { controls.target.copy(c.t); camera.position.copy(c.p); vol = null; bornes(c); } else vol = { ...c, t0: controls.target.clone(), p0: camera.position.clone(), k: 0 };
    };
    const bornes = (c) => { controls.minDistance = c.min; controls.maxDistance = Math.max(c.max, c.p.distanceTo(c.t) * 1.15); [controls.minPolarAngle, controls.maxPolarAngle] = c.polaire; };

    const taille = () => {
      const w = hote.clientWidth || 600;
      const h = Math.round(w < 620 ? w * 1.22 : w * 0.62);
      hote.style.height = `${h}px`;
      renderer.setSize(w, h); labels.setSize(w, h);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    taille();
    viserVue(true);

    // Clic sur un étage de la tour : on y entre.
    const souris = new THREE.Vector2(); const rayon = new THREE.Raycaster(); let appui = null;
    const surAppui = (e) => { appui = [e.clientX, e.clientY]; };
    const etageSous = (e) => {
      const r = labels.domElement.getBoundingClientRect();
      souris.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      rayon.setFromCamera(souris, camera);
      return monde.etageTouche(rayon.ray);
    };
    const surRelache = (e) => {
      if (!appui || !monde || vueActive !== 'tour' || e.target.closest?.('button') || Math.hypot(e.clientX - appui[0], e.clientY - appui[1]) > 6) return;
      const n = etageSous(e);
      if (n !== null) aller.current?.(PAR_NIVEAU[n].vue);
    };
    const surSurvol = (e) => { if (monde && !e.buttons && e.pointerType === 'mouse') labels.domElement.style.cursor = vueActive === 'tour' && etageSous(e) !== null ? 'pointer' : ''; };
    labels.domElement.addEventListener('pointerdown', surAppui);
    labels.domElement.addEventListener('pointerup', surRelache);
    labels.domElement.addEventListener('pointermove', surSurvol);

    let monde = null; let vie = null; let gens = {}; const etiquettes = {}; const butVu = {};
    const pancartes = {};
    const ajouterEtiquettes = () => {
      for (const a of [...TEAM, ...FONDATEURS]) {
        const l = creerEtiquette(a.nom, a.color);
        l.obj.visible = false;
        scene.add(l.obj);
        etiquettes[a.id] = l;
      }
      for (const e of NIVEAUX) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'etage3d';
        b.innerHTML = `<b>${e.nom}</b><span></span>`;
        b.addEventListener('click', () => aller.current?.(e.vue));
        const o = new CSS2DObject(b);
        o.center.set(1, 0.5); o.position.set(-15.4, e.sol + (e.n ? 1.6 : 2.6), 10.4);
        scene.add(o);
        pancartes[e.n] = { o, texte: b.querySelector('span'), dit: null };
      }
    };
    let versAilleurs = null;
    ailleurs.addEventListener('click', () => { if (versAilleurs !== null) aller.current?.(PAR_NIVEAU[versAilleurs].vue); });

    // ---------- Chargement : la tour d'abord, le reste ensuite ----------
    (async () => {
      const m = await creerMonde({ scene, renderer, legere, avance: (k) => { if (!fini) setAvance(k); } });
      if (fini) { m.detruire(); return; }
      monde = m;
      vie = creerVie({ grilles: m.grilles, ids: IDS });
      ajouterEtiquettes();
      monde.regler(parisClock().hour);
      monde.montrer(PAR_VUE[vueRef.current]?.n ?? null, { direct: true });
      setEtat('pret');
      await new Promise((r) => { setTimeout(r, 60); });
      const n = PAR_VUE[vueRef.current]?.n;
      if (n !== undefined) await monde.chargerNiveau(n);
      const p = await monde.chargerGens({ ...CORPS, keo: 'keo', samba: 'samba' });
      if (fini) return;
      gens = p;
      // Sur ordinateur, on prépare tous les étages ; sur téléphone, chacun à sa première visite.
      for (const e of [14, 13, 12, 11, 10, 9, 0]) {
        if (fini || (legere && e !== 14)) break;
        await monde.chargerNiveau(e);
      }
    })().catch((e) => { console.error('Tour 3D', e); if (!fini) setEtat('erreur'); });

    // ---------- Boucle ----------
    const horloge = new THREE.Timer();
    let raf = 0; let image = 0; let visible = true; let heure = null; let derniere = Date.now();
    let mesure = { n: 0, s: 0 }; let paliers = 0;
    const v = new THREE.Vector3();
    const regarder = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { rootMargin: '80px' });
    regarder.observe(hote);

    // Trop lent : on réduit la finesse, puis les ombres et les reflets.
    const surveiller = (dt) => {
      mesure.n++; mesure.s += dt;
      if (mesure.n < 45 && mesure.s < 6) return;
      const ms = (mesure.s / mesure.n) * 1000;
      mesure = { n: 0, s: 0 };
      hote.dataset.ips = (1000 / ms).toFixed(1); hote.dataset.dessins = `${renderer.info.render.calls} dessins, ${renderer.info.render.triangles} triangles`;
      if (ms < 30 || paliers >= 4) return;
      paliers++;
      if (paliers <= 2) { finesse = Math.max(0.75, finesse * 0.75); renderer.setPixelRatio(finesse); taille(); } else if (paliers === 3) { monde.decor.soleil.shadow.mapSize.setScalar(1024); monde.decor.soleil.shadow.map?.dispose(); monde.decor.soleil.shadow.map = null; } else finesse = 0.75;
    };

    const boucle = () => {
      raf = requestAnimationFrame(boucle);
      horloge.update();
      const brut = horloge.getDelta();
      if (!visible || !monde) return;
      const dt = Math.min(0.1, brut); const t = horloge.getElapsed(); const maintenant = Date.now();
      image++;
      const { rt, speakers } = cerveau.current;
      const pause = maintenant - derniere > 8000; // onglet resté caché : chacun est déjà là où il doit être
      derniere = maintenant;

      // Lumière selon l'heure de Paris
      if (image % 90 === 1) { const h = parisClock().hour; if (heure === null || Math.abs(h - heure) > 0.04) { heure = h; monde.regler(h); renderer.shadowMap.needsUpdate = true; } }
      // Changement de vue
      if (vueRef.current !== vueActive) {
        const n = PAR_VUE[vueRef.current]?.n ?? null;
        monde.montrer(n, { direct: calme() });
        if (n !== null) monde.chargerNiveau(n).catch((e) => console.error('Tour 3D', e));
        viserVue(false);
      }
      if (vol) {
        vol.k = Math.min(1, vol.k + Math.min(0.4, brut) / 1.5);
        const k = vol.k < 0.5 ? 4 * vol.k ** 3 : 1 - (-2 * vol.k + 2) ** 3 / 2;
        controls.target.lerpVectors(vol.t0, vol.t, k); camera.position.lerpVectors(vol.p0, vol.p, k);
        if (vol.k >= 1) { bornes(vol); vol = null; }
      }
      const coupe = monde.animer(Math.min(0.4, brut), t);

      // Les agents
      const vue = monde.vue; const loin = vue === null;
      const travail = Object.fromEntries(NIVEAUX.map((e) => [e.n, 0]));
      for (const id of IDS) {
        const s = rt[id];
        if (butVu[id] !== s.but || pause) { butVu[id] = s.but; vie.viser(id, s.but, { tout: pause }); }
        if (maintenant < s.busyUntil) travail[POSTES[id].niveau]++;
      }
      // Même sur une machine lente, on marche au vrai rythme : on avance par petits pas.
      for (let reste = Math.min(0.6, brut); reste > 0; reste -= 0.1) vie.pas(Math.min(0.1, reste));
      vie.cabines.forEach((c, i) => { monde.cabines[i].position.y = c.y; });
      let parle = null;
      for (const id of IDS) {
        const g = vie.gens[id]; const p = gens[id]; const l = etiquettes[id]; const s = rt[id];
        const ici = !loin && Math.abs(g.y - PAR_NIVEAU[vue].sol) < 3;
        const auTravail = maintenant < s.busyUntil && g.etat === 'la' && g.destin.quoi === 'poste';
        const saut = (maintenant - s.jumpAt) / 700; const sautille = saut >= 0 && saut < 1;
        const dy = g.etat === 'la' && g.lieu.siege ? (g.lieu.siege - 0.45) * 0.7 : 0;
        if (p) {
          p.racine.visible = ici; // de loin, personne ne se voit derrière les vitres
          if (p.racine.visible) {
            const r = p.racine;
            r.position.set(g.x, g.y + dy + (sautille ? Math.abs(Math.sin(saut * Math.PI * 2)) * 0.28 : 0), g.z);
            let d = g.cap - r.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
            r.rotation.y += d * (1 - Math.exp(-dt * 9));
            p.maj(dt, t, poseDe(g, p, { travaille: auTravail, sautille, t, phase: IDS.indexOf(id) * 1.7 }));
          }
        }
        // Bulle au-dessus de la tête ; si on ne voit pas la personne, son message passe en bas de l'image.
        const dit = speakers.has(id) ? s.say : null;
        if (dit && !ici) parle = parle && rt[parle].sayAt > s.sayAt ? parle : id;
        l.obj.visible = !loin && ici && !coupe && (g.etat !== 'monte' || Math.abs(g.y - PAR_NIVEAU[vue].sol) < 0.4);
        if (l.obj.visible) {
          if (p?.racine.visible) { p.tete.getWorldPosition(v); l.obj.position.set(v.x, v.y + 0.36, v.z); } else l.obj.position.set(g.x, g.y + 1.9, g.z);
          const emote = !dit && s.emote && !s.walking ? icone(s.emote) : null;
          majEtiquette(l, { texte: dit, emote, dots: !dit && !emote && auTravail, nom: true }, maintenant);
        }
      }
      // Samba et Kéo, chez eux au 13e (la nuit, ils sont rentrés).
      for (const f of FONDATEURS) {
        const p = gens[f.id]; const l = etiquettes[f.id];
        const la = !cerveau.current.night && vue === f.niveau;
        if (p) {
          p.racine.visible = la;
          if (la) { p.racine.position.set(f.x, PAR_NIVEAU[f.niveau].sol, f.z); p.racine.rotation.y = f.cap; p.maj(dt, t, { pose: f.pose === 'assis' ? 'repos' : 'debout', regard: Math.sin(t * 0.3 + f.x) * 0.3, vif: 4 }); }
        }
        l.obj.visible = !!p && la && !coupe;
        if (l.obj.visible) { p.tete.getWorldPosition(v); l.obj.position.set(v.x, v.y + 0.36, v.z); majEtiquette(l, { texte: null, emote: null, dots: false, nom: true }, maintenant); }
      }
      rangerBulles(IDS.map((id) => etiquettes[id]), camera, hote.clientWidth, hote.clientHeight, v);
      for (const e of NIVEAUX) {
        const q = pancartes[e.n]; q.o.visible = loin && !vol;
        const dit = travail[e.n];
        if (dit !== q.dit) { q.dit = dit; q.texte.innerHTML = dit ? `${dit}<i> au travail</i>` : ''; }
      }
      // Quelqu'un parle hors de vue : on le signale, un clic mène à son étage.
      const cle = parle ? `${parle}:${rt[parle].sayAt}` : '';
      if (ailleurs.dataset.cle !== cle) {
        ailleurs.dataset.cle = cle;
        ailleurs.style.display = parle ? '' : 'none';
        if (parle) { const a = TEAM.find((q) => q.id === parle); versAilleurs = vie.gens[parle].niveau; ailleurs.style.setProperty('--agent', a.color); ailleurs.textContent = ''; const b = document.createElement('b'); b.textContent = `${a.nom} · ${PAR_NIVEAU[versAilleurs].nom}`; ailleurs.append(b, ` ${rt[parle].say}`); }
      }

      controls.update();
      // On reste autour de la tour.
      const c = vueActive === 'tour' ? { x: 30, y0: 6, y1: 56, z: 30 } : { x: 14, y0: controls.target.y, y1: controls.target.y, z: 10 };
      v.set(Math.max(-c.x, Math.min(c.x, controls.target.x)), Math.max(c.y0, Math.min(c.y1, controls.target.y)), Math.max(-c.z, Math.min(c.z, controls.target.z)));
      if (!vol && !v.equals(controls.target)) { camera.position.add(v).sub(controls.target); controls.target.copy(v); }
      if (camera.position.y < 1.2) camera.position.y = 1.2;
      hote.classList.toggle('night', cerveau.current.night);
      if (coupe || (loin ? image % 40 === 2 : !legere || image % 3 === 0)) renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      labels.render(scene, camera);
      if (brut < 1) surveiller(brut);
    };
    boucle();
    const suivre = new ResizeObserver(() => { taille(); if (!vol) { const c = cadrage(vueActive); bornes(c); } });
    suivre.observe(hote);
    const perdu = (e) => { e.preventDefault(); setEtat('erreur'); };
    renderer.domElement.addEventListener('webglcontextlost', perdu);

    return () => {
      fini = true;
      cancelAnimationFrame(raf);
      suivre.disconnect(); regarder.disconnect(); controls.dispose();
      Object.values(gens).forEach((p) => p.detruire());
      monde?.detruire();
      renderer.domElement.removeEventListener('webglcontextlost', perdu);
      renderer.dispose();
      [renderer.domElement, labels.domElement, ailleurs].forEach((n) => n.remove());
    };
  }, []);

  return (
    <div className="scene3d tour3d" ref={boite} title={etat === 'pret' ? 'Fais glisser pour tourner, molette pour zoomer' : undefined}>
      {etat !== 'pret' && (
        <div className="attente3d" role="status">
          {etat === 'erreur' ? 'La tour 3D ne peut pas s\'afficher ici. Passe en 2D avec le bouton en haut.' : `Chargement de la tour… ${avance ? `${Math.round(avance * 100)} %` : ''}`}
        </div>
      )}
    </div>
  );
}
