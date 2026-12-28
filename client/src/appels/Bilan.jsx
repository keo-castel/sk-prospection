// Fin de la liste : ce que la séance a donné, et la suite.
import React from 'react';
import { quand, agenda } from '../rdv.js';

const MOTS = [['rdv', 'RDV pris', 'RDV pris'], ['rappeler', 'à rappeler', 'à rappeler'], ['email', 'e-mail envoyé', 'e-mails envoyés'], ['injoignable', 'pas joint', 'pas joints'], ['pas_interesse', 'pas intéressé', 'pas intéressés'], ['mauvais_numero', 'mauvais numéro', 'mauvais numéros']];

export default function Bilan({ seance, vue, onReprendre, onListe, onAccueil }) {
  const n = seance.faits.length;
  const passes = vue.file.filter((x) => seance.passes.includes(x.id)).length;
  const compte = (r) => seance.faits.filter((f) => f.resultat === r).length;
  const rdv = vue.rdv.filter((x) => seance.faits.some((f) => f.id === x.id && f.resultat === 'rdv'));
  const prochain = vue.plusTard[0];
  return (
    <div className="card raised appel-bilan">
      <h2 className="h3">{n ? 'C\'est fini pour maintenant' : 'Personne à appeler pour l\'instant'}</h2>
      {n > 0 && (
        <>
          <p style={{ margin: 0 }}>{n} appel{n > 1 ? 's' : ''} noté{n > 1 ? 's' : ''} aujourd'hui sur cet appareil.</p>
          <div className="appel-bilan-chiffres">{MOTS.map(([r, un, des]) => { const c = compte(r); return c ? <div key={r} className={`stat ${r === 'rdv' ? 'green' : ''}`}><b>{c}</b><span>{c > 1 ? des : un}</span></div> : null; })}</div>
        </>
      )}
      {rdv.map((x) => <div key={x.id} className="row between"><span>RDV {quand(x.rdv_le)} : <b>{x.nom}</b></span><a className="btn sm" href={agenda(x)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a></div>)}
      {prochain && <p className="small" style={{ margin: 0 }}>Prochain rappel : <b>{prochain.nom}</b>, {quand(prochain.rappel_le)}.</p>}
      {!n && !prochain && <p className="small" style={{ margin: 0 }}>Les entreprises sans réponse à nos e-mails et celles qui demandent un appel arriveront ici toutes seules.</p>}
      <div className="stack">
        {passes > 0 && <button type="button" className="btn primary" onClick={onReprendre}>{passes > 1 ? `Reprendre les ${passes} entreprises passées` : "Reprendre l'entreprise passée"}</button>}
        {vue.plusTard.length > 0 && <button type="button" className="btn appel-tel" onClick={onListe}>Voir les rappels prévus</button>}
        <button type="button" className="btn" onClick={onAccueil}>Retour à l'accueil</button>
      </div>
    </div>
  );
}
