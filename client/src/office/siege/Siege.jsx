// La tour vue de dehors : ses étages s'allument quand quelqu'un y travaille ; la fiche d'un étage dit qui fait quoi, ouvre
// ses pages et fait entrer dans la pièce.
import React, { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BY_ID } from '../team.js';
import { pageDuQG } from '../../rubriques.js';
import { BANDES } from './bandes.js';
import { ETAGES, PIECES, etageDe, pagesDeLEtage } from './lieux.js';
import Tete, { Pastille } from './Tete.jsx';
import { depuis, etatDe } from './activite.js';

const chargerVisite = () => import('./Visite.jsx');
export const Visite = lazy(chargerVisite);
const calme = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const attendre = (ms) => new Promise((r) => { setTimeout(r, ms); });
const VU = 'siege-arrivee-vue';
const DERNIER = ETAGES.length - 1;

const poly = (L) => L.map(([x, y]) => `${x},${y}`).join(' ');
const decoupe = (n) => `polygon(${[...n.b, ...[...n.h].reverse()].map(([x, y]) => `${x}% ${y}%`).join(',')})`;
const milieu = (n) => [(n.b[7][0] + n.h[7][0]) / 2, (n.b[7][1] + n.h[7][1]) / 2];

// piece : la pièce où l'on est, s'il y en a une ; la tour attend derrière, à l'étage de cette pièce.
export default function Siege({ activite, status, nbAppels, go, ouvrir, visiter, arrivee, piece, children }) {
  const boite = useRef(null); const film = useRef(null);
  const [format, setFormat] = useState('L');
  const [etage, setEtage] = useState(null); // null : aucun étage choisi, on voit la tour entière
  const [plonge, setPlonge] = useState(false);
  const [vol, setVol] = useState(() => arrivee && !calme() && !navigator.connection?.saveData && !sessionStorage.getItem(VU));
  const [pret, setPret] = useState(false);
  const bandes = BANDES[format];

  // Image en largeur ou en hauteur, selon la place réelle.
  useLayoutEffect(() => {
    const mesurer = () => { const { clientWidth: w, clientHeight: h } = boite.current; if (w && h) setFormat(w / h > 0.8 ? 'L' : 'P'); };
    mesurer(); const o = new ResizeObserver(mesurer); o.observe(boite.current); return () => o.disconnect();
  }, []);

  // Le vol d'arrivée, une fois par ouverture du QG. Trop long à charger, ou touché : on passe à la tour.
  const finVol = useCallback(() => { setVol(false); try { sessionStorage.setItem(VU, '1'); } catch { /* navigation privée */ } }, []);
  useEffect(() => {
    if (!vol) return undefined;
    const f = film.current; const lent = setTimeout(() => { if (f.currentTime < 0.05) finVol(); }, 5000);
    f.play()?.catch(finVol);
    return () => clearTimeout(lent);
  }, [vol, finVol]);

  // Qui travaille, étage par étage, du plus récent au plus ancien.
  const actifs = useMemo(() => ETAGES.flatMap((e) => e.agents || []).map((id) => ({ id, ...etatDe(id, activite) })).filter((a) => a.occupe)
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)), [activite]);
  const allumes = [...new Set(actifs.map((a) => etageDe(a.id)))];
  // À côté de la tour : les trois dernières actions, une par étage, rangées de haut en bas comme les étages.
  const signaux = allumes.slice(0, 3).sort((a, b) => b - a).map((i) => ({ ...actifs.find((a) => etageDe(a.id) === i), etage: i }));

  const choisir = useCallback((i) => { setEtage(Math.max(0, Math.min(DERNIER, i))); chargerVisite(); }, []);
  const E = etage === null ? null : ETAGES[etage];
  // Dernière action de l'étage : sur téléphone, elle remplace le détail de chacun.
  const dernier = E?.agents?.map((id) => ({ id, ...etatDe(id, activite) })).filter((a) => a.msg).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
  const [ox, oy] = milieu(bandes[etage ?? 13]);
  const [, haut] = milieu(bandes[DERNIER]); const [, bas] = milieu(bandes[0]);
  const auPlusPres = (clientY) => {
    const b = boite.current.querySelector('.siege-cadre').getBoundingClientRect(); const y = ((clientY - b.top) / b.height) * 100;
    return bandes.reduce((m, n, i) => (Math.abs(milieu(n)[1] - y) < Math.abs(milieu(bandes[m])[1] - y) ? i : m), 0);
  };
  const surTour = (e) => {
    if (vol) { finVol(); return; }
    const b = e.currentTarget.getBoundingClientRect(); const x = ((e.clientX - b.left) / b.width) * 100; const y = ((e.clientY - b.top) / b.height) * 100;
    if (x > bandes[7].b[0][0] - 2 && x < bandes[7].b[14][0] + 2 && y > haut - 4 && y < bas + 4) choisir(auPlusPres(e.clientY)); else setEtage(null);
  };
  const clavier = (e) => {
    const i = etage ?? 13;
    const k = { ArrowUp: i + 1, ArrowRight: i + 1, ArrowDown: i - 1, ArrowLeft: i - 1, PageUp: i + 3, PageDown: i - 3, Home: 0, End: DERNIER }[e.key];
    if (k !== undefined) { e.preventDefault(); choisir(k); }
    if (e.key === 'Enter' && E?.piece) entrer(E.piece);
    if (e.key === 'Escape') { e.preventDefault(); setEtage(null); }
  };

  // Entrer : la caméra fonce vers l'étage, puis la pièce s'ouvre.
  const entrer = async (p) => {
    if (plonge) return;
    setEtage(PIECES[p].etage);
    const preparer = chargerVisite().then((m) => m.apercu(p)).catch(() => {});
    if (!calme()) { setPlonge(true); await Promise.all([attendre(800), Promise.race([preparer, attendre(2500)])]); }
    visiter(p); setTimeout(() => setPlonge(false), 500);
  };

  useEffect(() => { if (piece) setEtage(PIECES[piece].etage); }, [piece]);

  const src = `/siege/tour-${format}.webp`; const srcAllumee = `/siege/tour-${format}-allumee.webp`;
  return (
    <section ref={boite} className={`siege${plonge ? ' plonge' : ''}${vol ? ' en-vol' : ''}${E ? ' choisi' : ''}${pret ? ' pret' : ''}`} aria-label="La tour SK Automation" inert={piece ? '' : undefined}>
      <div className="siege-pose">
        <div className="siege-cadre" style={{ transformOrigin: `${ox}% ${oy}%` }} onClick={surTour}>
          <img src={src} alt="La tour SK Automation au coucher du soleil, au bord de l'eau" onLoad={() => setPret(true)} />
          <div className="siege-ombre" />
          {allumes.filter((i) => i !== etage).map((i) => <img key={i} className="siege-allume vif" src={srcAllumee} alt="" style={{ clipPath: decoupe(bandes[i]) }} />)}
          <img className="siege-allume choix" src={srcAllumee} alt="" style={{ clipPath: decoupe(bandes[etage ?? 13]) }} />
          <svg className="siege-trait" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={poly(bandes[etage ?? 13].h)} /><polyline points={poly(bandes[etage ?? 13].b)} /></svg>
          {vol && <video ref={film} src={`/siege/arrivee-${format}.mp4`} muted playsInline preload="auto" onEnded={finVol} onError={finVol} />}
        </div>
      </div>
      <div className="siege-voile" />
      <div className="siege-pose dessus">
        {!vol && (
          <>
            {format === 'L' && !E && signaux.map((a, k) => (
              <button key={a.id} type="button" className="siege-signal" style={{ right: `${101.6 - bandes[11].b[0][0]}%`, top: `calc(${milieu(bandes[11])[1]}% + ${k - (signaux.length - 1) / 2} * max(7%, 54px))` }} onClick={() => choisir(a.etage)}>
                <span><b>{BY_ID[a.id].nom}, {a.etage ? `${ETAGES[a.etage].court}e` : 'accueil'}</b>{a.msg || 'Au travail en ce moment'}</span><Tete id={a.id} />
              </button>
            ))}
            <div className="siege-curseur" style={{ top: `${haut}%`, height: `${bas - haut}%` }} role="slider" tabIndex={0} aria-orientation="vertical" aria-label="Choisir un étage"
              aria-valuemin={0} aria-valuemax={DERNIER} aria-valuenow={etage ?? 13} aria-valuetext={E ? `${E.nom}, ${E.titre}` : 'Aucun étage choisi'} onKeyDown={clavier}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); choisir(auPlusPres(e.clientY)); }}
              onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) choisir(auPlusPres(e.clientY)); }}>
              <i className="siege-rail" />
              {ETAGES.map((e, i) => <i key={e.court} className={`siege-cran${e.piece ? ' ouvert' : ''}${allumes.includes(i) ? ' vif' : ''}`} style={{ top: `${((milieu(bandes[i])[1] - haut) / (bas - haut)) * 100}%` }} />)}
              <b className="siege-pouce" style={{ top: `${((milieu(bandes[etage ?? 13])[1] - haut) / (bas - haut)) * 100}%` }}>{E ? E.court : 'Étages'}</b>
            </div>
          </>
        )}
      </div>
      {!vol && (E ? (
        <div className="siege-fiche" key={etage}>
          <p className="siege-niveau">{E.nom}</p>
          <h2>{E.titre}</h2>
          {E.texte && <p className="siege-texte">{E.texte}</p>}
          {E.agents && (
            <ul>
              {E.agents.map((id) => { const s = etatDe(id, activite); return (
                <li key={id}><button type="button" className={s.occupe ? 'vif' : ''} onClick={() => ouvrir(id)}><Tete id={id} /><span className="siege-dit"><b>{BY_ID[id].nom}</b><span>{s.occupe ? s.msg || 'Au travail en ce moment' : s.msg ? `${depuis(s.date, activite.now)} : ${s.msg}` : BY_ID[id].role}</span></span></button></li>
              ); })}
            </ul>
          )}
          {E.agents && dernier && <p className="siege-dernier"><b>{BY_ID[dernier.id].nom}</b>, {dernier.occupe ? 'en ce moment' : depuis(dernier.date, activite.now)} : {dernier.msg}</p>}
          <div className="siege-actions">
            {E.piece && <button type="button" className="siege-bouton plein" onClick={() => entrer(E.piece)}>Entrer</button>}
            {pagesDeLEtage(etage).map((id) => { const p = pageDuQG(id, status, nbAppels); return <button key={id} type="button" className="siege-bouton" onClick={() => go(id)}>{p.label}<Pastille n={p.n} /></button>; })}
          </div>
          <button type="button" className="siege-fermer" onClick={() => setEtage(null)}>Voir toute la tour</button>
        </div>
      ) : <div className="siege-accueil">{children}</div>)}
      {vol && <button type="button" className="siege-bouton siege-passer" onClick={finVol}>Passer</button>}
    </section>
  );
}

// Une phrase vraie sur l'équipe : qui travaille, sinon la dernière action.
export function PhraseEquipe({ activite }) {
  const noms = [...new Set(ETAGES.flatMap((e) => e.agents || []).filter((id) => etatDe(id, activite).occupe).map((id) => BY_ID[id].nom))];
  if (noms.length) return <>{noms.length > 3 ? `${noms.length} agents travaillent` : `${noms.join(', ').replace(/, ([^,]*)$/, ' et $1')} ${noms.length > 1 ? 'travaillent' : 'travaille'}`} en ce moment.</>;
  const e = activite.events[0];
  return e && BY_ID[e.agent] ? <>Dernière action : {BY_ID[e.agent].nom}, {depuis(e.date, activite.now)}.</> : <>Personne ne travaille en ce moment.</>;
}
