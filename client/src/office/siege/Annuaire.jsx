// L'annuaire de l'immeuble : on cherche n'importe quoi en haut, et toutes les pages du QG sont dessous, étage par étage.
import React from 'react';
import { pageDuQG } from '../../rubriques.js';
import { ETAGES, PLACE, pagesDeLEtage } from './lieux.js';
import { Feuille } from './Panneau.jsx';
import Recherche from '../../Recherche.jsx';
import { Pastille, Tetes, quiEst } from './Tete.jsx';

const NIVEAUX = ETAGES.map((e, i) => ({ ...e, i, pages: pagesDeLEtage(i) })).filter((e) => e.pages.length).reverse();

export default function Annuaire({ status, nbAppels, page, go, ouvrir, viser, visiter, fermer, simple, onLogout, voyants }) {
  return (
    <Feuille classe="annuaire" nom="Annuaire de l'immeuble" fermer={fermer} tete={<div className="panneau-qui"><b className="annuaire-titre">Annuaire</b></div>}>
      <div className="panneau-corps">
        <Recherche viser={viser} tour go={go} ouvrir={ouvrir} fermer={fermer}>
        {NIVEAUX.map((e) => (
          <section key={e.i} className="annuaire-etage" aria-label={`${e.nom}, ${e.titre}`}>
            <button type="button" className="annuaire-niveau" onClick={() => visiter(e.piece)} title={`Aller voir : ${e.titre}`}><b>{e.i === ETAGES.length - 1 ? 'Toit' : e.court}</b><span>{e.titre}</span></button>
            <div>
              {e.pages.map((id) => {
                const p = pageDuQG(id, status, nbAppels); const qui = PLACE[id][1];
                return (
                  <button key={id} type="button" className="annuaire-page" aria-current={id === page ? 'page' : undefined} onClick={() => go(id)}>
                    <Tetes id={qui} /><span><b>{p.label}</b><small>{quiEst(qui).nom}</small></span><Pastille n={p.n} />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        <div className="annuaire-pied">
          {voyants}
          <button type="button" className="btn" onClick={simple}>Version simple</button>
          {onLogout && <button type="button" className="btn ghost" onClick={onLogout}>Déconnexion</button>}
        </div>
        </Recherche>
      </div>
    </Feuille>
  );
}
