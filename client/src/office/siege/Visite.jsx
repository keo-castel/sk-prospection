// Une pièce de la tour en image à 360°. On clique sur quelqu'un, sur son bureau ou sur un objet : ses pages s'ouvrent à
// côté, et l'image se tourne vers lui dans la place qui reste.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BY_ID } from '../team.js';
import { pageDuQG } from '../../rubriques.js';
import { surveiller } from '../../mode.js';
import { ETAGES, ORDRE, PAGES_DE, PIECES, direction } from './lieux.js';
import { Tete1, quiEst } from './Tete.jsx';
import { etatDe } from './activite.js';
import { Vue360 } from './vue360.js';

const CHAMP = 88;
const LENT = 50; // millisecondes par image : au-dessus, ça se voit
const calme = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const borner = (v, a, b) => Math.max(a, Math.min(b, v));
const degres = (r) => (r * 180) / Math.PI;

async function lire(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error(`${src} : ${r.status}`);
  return createImageBitmap(await r.blob());
}
// Aperçus légers, gardés : ils servent d'image d'attente et se chargent à l'avance.
const apercus = new Map();
export function apercu(piece) {
  if (!apercus.has(piece)) apercus.set(piece, lire(`/siege/360-${piece}-s.webp`).catch((e) => { apercus.delete(piece); throw e; }));
  return apercus.get(piece);
}

// Ce sur quoi on peut cliquer : l, h (degrés dans l'image), demi-largeur, et ce qu'il y a au-dessus et en dessous du repère.
// Une personne compte avec son bureau : 1,1 m de chaque côté, de la tête aux genoux.
function reperes(piece) {
  const P = PIECES[piece];
  const gens = P.gens.map((g) => { const [l, h] = direction(P, g); const d = Math.hypot(g[1] - P.cam[0], g[2] - P.cam[1]); return { id: g[0], l, h, d, dl: degres(Math.atan(1.1 / d)), haut: degres(0.1 / d), bas: degres(1.7 / d) }; });
  return [...gens, ...(P.objets || []).map(([id, l, h, dl, dh]) => ({ id, l, h: h + dh * 0.5, d: 5, dl, haut: dh * 0.5, bas: dh * 1.5, objet: true }))];
}

export default function Visite({ piece, qui, ouvert, changer, ouvrir, activite, status, nbAppels, lent }) {
  const toile = useRef(null); const noeuds = useRef({}); const v = useRef(null); const nav = useRef(null);
  const [nu, setNu] = useState(false);
  const [geste, setGeste] = useState(true);
  const [note, setNote] = useState(null);
  const P = PIECES[piece]; const E = ETAGES[P.etage];
  const R = useMemo(() => reperes(piece), [piece]);
  // Ce qui attend chez quelqu'un, toutes ses pages comprises.
  const attente = (id) => (PAGES_DE[id] || []).reduce((a, p) => { const x = pageDuQG(p, status, nbAppels).n; return typeof x === 'number' ? a + x : a; }, 0);
  const dernier = useRef({}); dernier.current = { qui, ouvert, ouvrir, lent, R, nu };

  const reveiller = useCallback(() => { const m = v.current; if (m && !m.boucle) { m.dernier = performance.now(); m.brut = 0; m.boucle = requestAnimationFrame(m.image); } }, []);

  // Où regarder pour avoir quelqu'un dans la place que laisse le panneau : [lacet, tangage, champ].
  const cadrer = useCallback((id) => {
    const { vue } = v.current; const r = dernier.current.R.find((x) => x.id === id); if (!r) return null;
    const { clientWidth: W, clientHeight: H } = toile.current; const p = dernier.current.ouvert && document.querySelector('.panneau');
    const face = r.h - (r.objet ? r.haut : degres(0.46 / r.d)); // le visage est un peu sous le repère
    const ouvre = (demi, part) => borner(2 * degres(Math.atan(demi / part)), 40, 90);
    if (!p) return [...vue.regard(r.l, face, W / 2, H * 0.46, CHAMP), CHAMP];
    const [gauche, haut] = [p.offsetLeft, p.offsetTop];
    if (gauche > 80) { // panneau à droite : la personne et son bureau au milieu de ce qui reste
      const demi = r.objet ? Math.tan((r.dl * Math.PI) / 180) * 1.2 : 1.35 / r.d;
      const c = W >= H ? ouvre(demi, (0.8 * gauche) / W) : CHAMP; return [...vue.regard(r.l, face, gauche * 0.52, H * 0.44, c), c];
    }
    const c = r.objet ? 80 : ouvre(0.42 / r.d, (0.62 * haut) / H); return [...vue.regard(r.l, face, W * 0.8, haut * 0.52, c), c]; // panneau en bas : le visage dans la bande du haut
  }, []);
  const tourner = useCallback((id, duree = 900) => {
    const m = v.current; if (!m?.pret) return; const c = cadrer(id); if (!c) return; const { vue } = m;
    m.auto = false; m.vitesse = [0, 0]; m.zoom = null;
    if (calme() || !duree) { [vue.lacet, vue.tangage, vue.champ] = c; m.vise = null; } else {
      const ecart = ((((c[0] - vue.lacet) % 360) + 540) % 360) - 180; // par le plus court chemin
      m.vise = { t0: performance.now(), d: duree, de: [vue.lacet, vue.tangage, vue.champ], a: [vue.lacet + ecart, c[1], c[2]] };
    }
    reveiller();
  }, [cadrer, reveiller]);

  // Moteur : créé une fois, il vit tant que la visite est ouverte.
  useEffect(() => {
    const fini = surveiller();
    let vue;
    try { vue = new Vue360(toile.current); } catch { vue = null; }
    if (!vue?.ok) { fini(); dernier.current.lent('3d'); return undefined; }
    const c = toile.current; const doigts = new Map(); let avant = 0; let parcouru = 0; let ecart = 0; let survole = null;
    const m = { vue, vitesse: [0, 0], touche: false, auto: !calme(), boucle: 0, dernier: 0, brut: 0, images: 0, somme: 0, depuis: performance.now() + 1500, premier: true, zoom: null, vise: null };
    v.current = m;
    // Trop lent ? D'abord une image moins fine, puis on prévient la tour, qui passe la main à la version simple.
    const chrono = (t) => {
      const dt = t - m.brut; const suite = m.brut > 0; m.brut = t;
      if (!suite || t < m.depuis || document.hidden) return;
      m.images += 1; m.somme += Math.min(dt, 1000); // un onglet resté derrière ne compte pas pour plus d'une seconde
      if (m.somme < 3000) return;
      const moyenne = m.somme / m.images; m.images = 0; m.somme = 0;
      if (moyenne < LENT) return;
      if (vue.finesse > 0.75) { vue.finesse = vue.finesse > 1 && devicePixelRatio > 1 ? 1 : 0.75; m.depuis = t + 600; } else { m.depuis = Infinity; dernier.current.lent('lent'); }
    };
    m.image = (t) => {
      const dt = Math.min(0.05, (t - m.dernier) / 1000 || 0.016); m.dernier = t; let bouge = false;
      chrono(t);
      if (vue.fondu < 1) { vue.fondu = Math.min(1, vue.fondu + dt / (calme() ? 0.01 : 0.6)); bouge = true; }
      if (m.zoom) { const u = borner((t - m.zoom.t0) / m.zoom.d, 0, 1); vue.champ = m.zoom.a + (m.zoom.b - m.zoom.a) * (1 - (1 - u) ** 3); if (u === 1) m.zoom = null; bouge = true; }
      if (m.vise) {
        const u = borner((t - m.vise.t0) / m.vise.d, 0, 1); const k = u < 0.5 ? 4 * u ** 3 : 1 - ((-2 * u + 2) ** 3) / 2;
        [vue.lacet, vue.tangage, vue.champ] = m.vise.de.map((x, i) => x + (m.vise.a[i] - x) * k); if (u === 1) m.vise = null; bouge = true;
      }
      if (m.auto && !m.touche) { vue.lacet += 1.8 * dt; bouge = true; }
      if (!m.touche && Math.hypot(...m.vitesse) > 0.4) {
        vue.lacet += m.vitesse[0] * dt; vue.tangage += m.vitesse[1] * dt;
        const k = Math.exp(-3.4 * dt); m.vitesse = m.vitesse.map((x) => x * k); bouge = true;
      }
      vue.tangage = borner(vue.tangage, -70, 80); vue.dessiner();
      const vus = [];
      for (const { id, l, h } of dernier.current.R) {
        const n = noeuds.current[id]; if (!n) continue;
        const q = vue.place(l, h); n.hidden = !q;
        if (q) { n.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px)`; vus.push([n, ...q]); }
      }
      // Le message d'un agent s'arrête avant le nom du voisin ou le bord de l'écran ; trop serré, il ne reste que le nom.
      for (const [n, x, y] of vus) {
        const place = vus.reduce((a, [, x2, y2]) => (x2 > x && Math.abs(y2 - y) < 40 ? Math.min(a, x2 - x) : a), c.clientWidth - x + 14);
        n.style.setProperty('--place', `${Math.round(Math.min(320, place - 10))}px`); n.classList.toggle('serre', place < 230);
      }
      m.boucle = bouge || m.touche ? requestAnimationFrame(m.image) : 0;
    };
    // Qui est sous le doigt ou la souris ? Le plus proche, quand deux se recouvrent.
    const dessous = (e) => {
      if (!m.pret || dernier.current.nu) return null;
      const b = c.getBoundingClientRect(); const x = e.clientX - b.left; const y = e.clientY - b.top; let mieux = null; let loin = Infinity;
      for (const r of dernier.current.R) {
        const q = vue.place(r.l, r.h); const g = vue.place(r.l - r.dl, r.h); const d = vue.place(r.l + r.dl, r.h); const h = vue.place(r.l, r.h + r.haut); const p = vue.place(r.l, r.h - r.bas);
        if (!q || !g || !d || !h || !p) continue;
        const dx = Math.abs(x - q[0]); if (x < g[0] || x > d[0] || y < h[1] || y > Math.max(p[1], q[1] + 44) || dx >= loin) continue;
        mieux = r.id; loin = dx;
      }
      return mieux;
    };
    const montrer = (id) => { if (id === survole) return; noeuds.current[survole]?.classList.remove('survol'); survole = id; noeuds.current[id]?.classList.add('survol'); c.style.cursor = id ? 'pointer' : ''; };
    const champ = (d) => { vue.champ = borner(d, 40, 105); m.zoom = null; m.vise = null; reveiller(); };
    const poser = (e) => { c.setPointerCapture(e.pointerId); doigts.set(e.pointerId, [e.clientX, e.clientY]); m.touche = true; m.auto = false; m.vise = null; m.vitesse = [0, 0]; parcouru = 0; ecart = 0; avant = e.timeStamp; reveiller(); };
    const glisser = (e) => {
      const d = doigts.get(e.pointerId); if (!d) { if (e.pointerType === 'mouse') montrer(dessous(e)); return; }
      const [x, y] = d; doigts.set(e.pointerId, [e.clientX, e.clientY]);
      if (doigts.size === 2) { const [a, b] = [...doigts.values()]; const n = Math.hypot(a[0] - b[0], a[1] - b[1]); if (ecart) champ((vue.champ * ecart) / n); ecart = n; parcouru += 10; return; }
      const k = (vue.champ / Math.max(c.clientWidth, c.clientHeight)) * 1.15;
      const dx = -(e.clientX - x) * k; const dy = (e.clientY - y) * k; const dt = Math.max(0.008, (e.timeStamp - avant) / 1000); avant = e.timeStamp;
      vue.lacet += dx; vue.tangage += dy; parcouru += Math.abs(e.clientX - x) + Math.abs(e.clientY - y);
      m.vitesse = [m.vitesse[0] * 0.6 + (dx / dt) * 0.4, m.vitesse[1] * 0.6 + (dy / dt) * 0.4];
    };
    const lacher = (e) => {
      if (!doigts.delete(e.pointerId)) return;
      ecart = 0;
      if (!doigts.size) { m.touche = false; if (e.timeStamp - avant > 90 || calme()) m.vitesse = [0, 0]; }
      if (parcouru > 8) { setGeste(false); return; }
      m.vitesse = [0, 0]; if (e.type !== 'pointerup') return;
      if (dernier.current.nu) { setNu(false); return; }
      const id = dessous(e); if (id) dernier.current.ouvrir(id);
    };
    const sortie = () => montrer(null);
    const molette = (e) => { e.preventDefault(); champ(vue.champ + e.deltaY * 0.04); };
    const clavier = (e) => {
      const s = { ArrowLeft: [-70, 0], ArrowRight: [70, 0], ArrowUp: [0, 45], ArrowDown: [0, -45] }[e.key];
      if (s) { e.preventDefault(); m.auto = false; m.vise = null; m.vitesse = s; setGeste(false); reveiller(); }
      if (e.key === '+' || e.key === '-') champ(vue.champ + (e.key === '+' ? -6 : 6));
    };
    const taille = () => { if (dernier.current.ouvert && dernier.current.qui) tourner(dernier.current.qui, 0); else reveiller(); };
    const ecoute = [['pointerdown', poser], ['pointermove', glisser], ['pointerup', lacher], ['pointercancel', lacher], ['pointerleave', sortie], ['wheel', molette, { passive: false }], ['keydown', clavier]];
    ecoute.forEach(([n, f, o]) => c.addEventListener(n, f, o));
    addEventListener('resize', taille);
    vue.surRetour = () => { if (m.derniere) { vue.poser(m.derniere, false); reveiller(); } };
    return () => {
      cancelAnimationFrame(m.boucle); m.boucle = 0; v.current = null;
      ecoute.forEach(([n, f, o]) => c.removeEventListener(n, f, o)); removeEventListener('resize', taille); fini();
      vue.gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [reveiller, tourner]);

  // Changement de pièce : l'aperçu tout de suite, l'image nette dès qu'elle arrive.
  useEffect(() => {
    let parti = false; setNote(null);
    (async () => {
      const m = v.current; if (!m) return;
      try {
        const petite = await apercu(piece); if (parti || !v.current) return;
        const { vue } = m; const premier = m.premier; m.premier = false; m.pret = true; m.vise = null; m.zoom = null; m.vitesse = [0, 0];
        if (!premier) vue.poser(petite, true); // l'ancienne pièce se fond dans la nouvelle
        const c = (dernier.current.qui && cadrer(dernier.current.qui)) || [...((toile.current.clientWidth < toile.current.clientHeight && PIECES[piece].tel) || PIECES[piece].vue), CHAMP];
        [vue.lacet, vue.tangage, vue.champ] = c;
        if (premier) { vue.poser(petite, false); vue.fondu = 1; if (!calme()) { vue.champ = c[2] + 30; m.zoom = { t0: performance.now(), d: 1200, a: c[2] + 30, b: c[2] }; } }
        m.derniere = petite; m.auto = !calme() && !dernier.current.qui; reveiller();
        const grande = vue.max >= 6144 && innerWidth * devicePixelRatio > 1300 && (navigator.deviceMemory ?? 8) >= 8 && vue.finesse > 0.75;
        const nette = await lire(`/siege/360-${piece}-${grande ? 'l' : 'm'}.webp`);
        if (!parti && v.current) { vue.poser(nette, false); m.depuis = performance.now() + 800; m.brut = 0; reveiller(); }
        nette.close?.();
      } catch { if (!parti) setNote("Cette pièce ne s'est pas chargée en entier. Vérifie ta connexion, puis change de pièce pour réessayer."); }
    })();
    const b = nav.current?.querySelector('[aria-current]');
    if (b) nav.current.scrollLeft = b.offsetLeft - (nav.current.clientWidth - b.offsetWidth) / 2;
    return () => { parti = true; };
  }, [piece, reveiller, cadrer]);

  // Quelqu'un est choisi : on se tourne vers lui. Panneau refermé : on le remet au milieu de l'écran.
  const precedent = useRef(null);
  useLayoutEffect(() => {
    if (qui) { precedent.current = qui; tourner(qui); } else if (precedent.current) { tourner(precedent.current, 700); precedent.current = null; }
  }, [qui, ouvert, tourner]);
  useEffect(() => { if (!ouvert) toile.current?.focus({ preventScroll: true }); }, [ouvert]);
  useEffect(() => {
    if (!nu) return undefined;
    const f = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setNu(false); } };
    addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true);
  }, [nu]);

  return (
    <section className={`siege-visite${nu ? ' nu' : ''}`} aria-label={`${E.nom}, ${P.titre || E.titre}`}>
      <canvas ref={toile} tabIndex={0} aria-label={`${P.titre || E.titre} en image à 360 degrés. Glisse, ou utilise les flèches, pour regarder autour de toi.`} />
      <div className="siege-points">
        {R.map(({ id }) => {
          const s = BY_ID[id] && etatDe(id, activite); const n = attente(id);
          return (
            <div key={`${piece}-${id}`} ref={(x) => { noeuds.current[id] = x; }} hidden>
              <button type="button" className={`siege-point${s?.occupe ? ' vif' : ''}`} aria-expanded={qui === id} onClick={() => ouvrir(id)}>
                <i /><b>{quiEst(id).court}</b>{n > 0 && <small className="count">{n}</small>}{s?.occupe && <span>{s.msg || 'au travail'}</span>}
              </button>
            </div>
          );
        })}
      </div>
      <div className="siege-lieu"><p>{E.nom}</p><h2>{P.titre || E.titre}</h2></div>
      <div className="siege-bas">
        {geste && !ouvert && <p className="siege-geste">{P.gens.length ? "Clique sur quelqu'un pour ouvrir ses pages. Glisse pour regarder autour de toi." : 'Clique sur la table pour ouvrir ses pages. Glisse pour regarder autour de toi.'}</p>}
        <div className="siege-presents" role="group" aria-label="Dans cette pièce">
          {R.filter(({ id }) => quiEst(id).tetes.length).map(({ id }) => {
            const n = attente(id); const nom = quiEst(id).court;
            return <button key={id} type="button" title={quiEst(id).role} aria-label={n ? `${nom}, ${n} à traiter` : nom} onClick={() => ouvrir(id)}><Tete1 id={id} />{n > 0 && <small className="count">{n}</small>}<span>{nom}</span></button>;
          })}
        </div>
        <nav ref={nav} className="siege-pieces" aria-label="Pièces">
          {ORDRE.map((p) => <button key={p} type="button" aria-current={p === piece ? 'true' : undefined} onClick={() => p !== piece && changer(p)}>{PIECES[p].bouton}</button>)}
        </nav>
        <button type="button" className="siege-bouton" onClick={() => setNu(true)}>Masquer les textes</button>
      </div>
      {note && <p className="siege-note" role="alert">{note}</p>}
    </section>
  );
}
