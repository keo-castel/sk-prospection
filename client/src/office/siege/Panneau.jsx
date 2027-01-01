// Une page du QG, ouverte dans la pièce : qui s'en occupe, ses autres pages, et la page elle-même, avec tous ses boutons.
// À droite sur un ordinateur (la personne reste visible à gauche), en feuille sur un téléphone.
import React, { useEffect, useRef, useState } from 'react';
import { BY_ID } from '../team.js';
import { pageDuQG } from '../../rubriques.js';
import { PAGES_DE } from './lieux.js';
import { depuis, etatDe } from './activite.js';
import { Pastille, Tetes, quiEst } from './Tete.jsx';

const LARGE = 'qg-panneau-large';
// Cadre commun au panneau d'une page et à l'annuaire.
export function Feuille({ classe = '', nom, tete, fermer, large = null, children }) {
  const boite = useRef(null);
  useEffect(() => { if (!boite.current.contains(document.activeElement)) boite.current.focus({ preventScroll: true }); }, [nom]);
  return (
    <section ref={boite} className={`panneau ${classe}`} tabIndex={-1} aria-label={nom}>
      <header className="panneau-tete">
        {tete}
        <div className="panneau-boutons">
          {large}
          <button type="button" className="panneau-bouton" onClick={fermer}>Fermer</button>
        </div>
      </header>
      {children}
    </section>
  );
}

export default function Panneau({ qui, page, status, nbAppels, activite, go, fermer, classe, children }) {
  const [grand, setGrand] = useState(() => localStorage.getItem(LARGE) === '1');
  const onglets = useRef(null);
  const P = quiEst(qui); const s = BY_ID[qui] && etatDe(qui, activite); const pages = PAGES_DE[qui].map((id) => pageDuQG(id, status, nbAppels));
  useEffect(() => { onglets.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [page]);
  const changer = () => { setGrand(!grand); localStorage.setItem(LARGE, grand ? '0' : '1'); };
  return (
    <Feuille classe={`${classe}${grand ? ' large' : ''}`} nom={`${P.nom}, ${pageDuQG(page).label}`} fermer={fermer}
      large={<button type="button" className="panneau-bouton panneau-agrandir" onClick={changer}>{grand ? 'Réduire' : 'Agrandir'}</button>}
      tete={<>
        <Tetes id={qui} />
        <div className="panneau-qui">
          <b>{P.nom}</b>
          <span title={s?.msg || P.role}>{s?.occupe ? <><i className="dot on" /> {s.msg || 'Au travail en ce moment'}</> : s?.msg ? `${depuis(s.date, activite.now)} : ${s.msg}` : P.role}</span>
        </div>
      </>}>
      {pages.length > 1 && (
        <nav ref={onglets} className="panneau-onglets" aria-label={`Pages de ${P.nom}`}>
          {pages.map((p) => <button key={p.id} type="button" aria-current={p.id === page ? 'page' : undefined} onClick={() => p.id !== page && go(p.id)}>{p.label}<Pastille n={p.n} /></button>)}
        </nav>
      )}
      <div className="page panneau-corps">{children}</div>
    </Feuille>
  );
}
