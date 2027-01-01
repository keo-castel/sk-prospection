// Le QG vécu dans la tour : dehors, on voit l'immeuble et ses étages ; dedans, on clique sur les gens et leurs pages
// s'ouvrent dans la pièce. L'adresse dit où l'on est : #home (dehors), #home/atelier (une pièce), #tracker (une page).
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { pageDuQG } from '../../rubriques.js';
import { mesurer, surveiller } from '../../mode.js';
import Secours from '../../Secours.jsx';
import { useAccueil } from '../../pages/Home.jsx';
import { resume } from '../../absence.js';
import { MAC, useRaccourci } from '../../Recherche.jsx';
import Siege, { PhraseEquipe, Visite } from './Siege.jsx';
import Annuaire from './Annuaire.jsx';
import Panneau from './Panneau.jsx';
import { PAGES_DE, PIECES, pieceDe, trouver } from './lieux.js';
import { useActivite } from './activite.js';

const s = (n) => (n > 1 ? 's' : '');

export default function Immeuble({ tab, detail, status, nbAppels, setNbAppels, go, simple, lent, onLogout, voyants, children }) {
  const activite = useActivite();
  const accueil = useAccueil(setNbAppels);
  const [annuaire, setAnnuaire] = useState(false); // false, true (la liste), ou un nombre : ouvert pour chercher
  const page = tab === 'home' ? null : tab;
  useEffect(() => { setAnnuaire(false); }, [tab, detail]); // on a bougé (bouton Retour compris) : l'annuaire a fait son travail

  // Où l'on est : la pièce, et la personne dont une page est ouverte. Se déduit de l'adresse et de l'endroit d'avant.
  const lieu = useRef({ piece: null, qui: null });
  if (!page) lieu.current = { piece: PIECES[detail] ? detail : null, qui: null };
  else { const [piece, qui] = trouver(page, lieu.current.piece, lieu.current.qui); lieu.current = { piece, qui }; }
  const { piece, qui } = lieu.current;

  // Cliquer sur quelqu'un : sa page qui a quelque chose à traiter, sinon sa première.
  const ouvrir = useCallback((id) => {
    if (id === 'annuaire') { setAnnuaire(true); return; }
    setAnnuaire(false);
    const pages = PAGES_DE[id]; const cible = pages.find((p) => typeof pageDuQG(p, status, nbAppels).n === 'number') || pages[0];
    lieu.current = { piece: lieu.current.piece || pieceDe(id), qui: id };
    go(cible);
  }, [go, nbAppels, status]);
  const chercher = () => setAnnuaire((a) => (+a || 1) + 1);
  useRaccourci(chercher);
  const visiter = useCallback((p) => { setAnnuaire(false); go('home', p); }, [go]);
  const fermer = useCallback(() => go('home', lieu.current.piece, { retour: true }), [go]);
  const sortir = useCallback(() => go('home', null, { retour: true }), [go]);

  useEffect(() => { document.documentElement.classList.add('siege-fige'); return () => document.documentElement.classList.remove('siege-fige'); }, []);
  // Échap referme ce qui est devant, puis la pièce. Pas pendant la saisie : on y perdrait son texte.
  useEffect(() => {
    const f = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) { e.target.blur(); return; }
      if (annuaire) setAnnuaire(false); else if (page) { if (!document.querySelector('.panneau [role="dialog"], .panneau dialog[open]')) fermer(); } else if (piece) sortir();
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [annuaire, page, piece, fermer, sortir]);

  // L'appareil suit-il ? On regarde une fois la tour affichée ; les pièces se surveillent elles-mêmes.
  useEffect(() => {
    let parti = false; const fini = surveiller();
    const t = setTimeout(async () => { const ms = await mesurer(); if (!parti && ms > 60) lent('lent'); }, 4000);
    return () => { parti = true; clearTimeout(t); fini(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- une seule mesure par ouverture

  // De retour dehors ou devant la liste du jour : les chiffres se remettent à jour (pas plus d'une fois toutes les 20 s).
  const lu = useRef(Date.now()); const { load } = accueil;
  useEffect(() => { if ((!page || page === 'jour') && Date.now() - lu.current > 20_000) { lu.current = Date.now(); load(); } }, [page, load]);

  // Ce qui attend, en un coup d'œil sur la tour.
  const { v } = accueil; const aValider = status?.stats.aValider || 0;
  const attend = v ? [
    v.nbReponses > 0 && [`${v.nbReponses} réponse${s(v.nbReponses)}`, 'tracker', true],
    v.appels.total > 0 && [`${v.appels.total} à appeler`, 'calls'],
    aValider > 0 && [`${aValider} à relire`, 'review'],
    v.questions > 0 && [`${v.questions} question${s(v.questions)} d'Inès`, 'ines'],
  ].filter(Boolean) : [];
  const devant = !!page || !!annuaire; const absence = resume(v?.absence);

  return (
    <div className={`immeuble${piece ? ' dedans' : ''}${devant ? ' ouvert' : ''}`}>
      <Siege activite={activite} status={status} nbAppels={nbAppels} go={go} ouvrir={ouvrir} visiter={visiter} arrivee={!page && !detail} piece={piece}>
        <h1>Le QG</h1>
        <p><PhraseEquipe activite={activite} /></p>
        {absence && <p className="siege-absence">{absence}</p>}
        <div className="siege-actions">
          {attend.map(([texte, id, chaud]) => <button key={id} type="button" className={`siege-bouton${chaud ? ' plein' : ''}`} onClick={() => go(id)}>{texte}</button>)}
          <button type="button" className="siege-bouton nu" onClick={() => go('jour')}>À faire maintenant</button>
        </div>
      </Siege>
      {piece && (
        <Suspense fallback={null}>
          <Visite piece={piece} qui={qui} ouvert={devant} changer={(p) => { setAnnuaire(false); go('home', p, { replace: !page }); }} ouvrir={ouvrir} activite={activite} status={status} nbAppels={nbAppels} lent={lent} />
        </Suspense>
      )}
      <header className="immeuble-barre">
        {piece
          ? <button type="button" className="siege-bouton" onClick={sortir}>← La tour</button>
          : <a className="logo" href="#home" onClick={(e) => { e.preventDefault(); go('home'); }}><img src="/sk-mark.png" alt="SK Automation" /><span>Le QG</span></a>}
        <button type="button" className="siege-bouton" aria-expanded={!!annuaire} onClick={() => setAnnuaire(!annuaire)}>Annuaire</button>
        <button type="button" className="siege-bouton nu siege-chercher" aria-label="Chercher" title={`Chercher (${MAC ? '⌘' : 'Ctrl'} K)`} onClick={chercher}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m12.8 12.8 4.4 4.4" /></svg><span>Chercher</span></button>
        {!piece && <div className="immeuble-droite">{voyants}<button type="button" className="siege-bouton nu" onClick={simple}>Version simple</button></div>}
      </header>
      {page && !annuaire && (
        <Panneau qui={qui} page={page} status={status} nbAppels={nbAppels} activite={activite} go={go} fermer={fermer} classe={`page-${page}${page === 'tracker' && detail ? ' avec-fiche' : ''}`}>
          <Secours key={page} repli={(encore) => <div className="notice row between" role="alert"><span>Cette page n'a pas pu s'afficher.</span><button type="button" className="btn sm" onClick={encore}>Réessayer</button></div>}>
            {children(page === 'jour' ? accueil : null)}
          </Secours>
        </Panneau>
      )}
      {annuaire && <Annuaire status={status} nbAppels={nbAppels} page={page} go={(...a) => { setAnnuaire(false); go(...a); }} ouvrir={ouvrir} viser={annuaire === true ? 0 : annuaire} visiter={visiter} fermer={() => setAnnuaire(false)} simple={simple} onLogout={onLogout} voyants={voyants} />}
    </div>
  );
}
