// Ce que la personne a écrit sur notre site, et le mot à envoyer quand un rendez-vous confirmé par écrit est annulé.
// Partagé par la page Appels, la fiche entreprise et la page Visites.
import React, { useState } from 'react';
import { api } from './api.js';
import { telHref, quand } from './rdv.js';
import { Spinner } from './ui.jsx';

export function DemandeSite({ p }) {
  const d = p.demande_site;
  if (!d) return null;
  const autres = [d.telephone && d.telephone !== p.telephone && <a key="t" className="lien-tel" href={telHref(d.telephone)}>{d.telephone}</a>, d.email && d.email !== p.email && <b key="e" className="mot-long">{d.email}</b>].filter(Boolean);
  return (
    <div className="notice info">
      <div>Demande laissée sur notre site {quand(d.date)}{d.nom ? `, par ${d.nom}` : ''}{d.besoin ? ` : ${d.besoin.charAt(0).toLowerCase()}${d.besoin.slice(1)}` : ''}</div>
      {d.message && <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>« {d.message} »</div>}
      {d.email_a_corriger && <div style={{ marginTop: 6 }}>Son adresse e-mail est mal tapée : <b className="mot-long">{d.email_a_corriger}</b>. Demande-lui la bonne.</div>}
      {d.a_confirmer && autres.length > 0 && <div style={{ marginTop: 6 }}>Coordonnées différentes de la fiche : {autres.map((x, i) => <React.Fragment key={x.key}>{i ? ' et ' : ''}{x}</React.Fragment>)}. Vérifie que c'est bien la même personne avant de les reprendre.</div>}
    </div>
  );
}

export function Decommander({ p, notify, onChange }) {
  const [busy, setBusy] = useState(null);
  const d = p.rdv_a_decommander;
  if (!d) return null;
  const faire = async (ignorer) => {
    setBusy(ignorer ? 'non' : 'oui');
    try {
      const r = await api.post(`/prospects/${p.id}/rdv/decommander`, { ignorer });
      notify?.(ignorer ? "D'accord, rien n'est envoyé" : `${p.nom} est prévenu par e-mail`);
      onChange?.(r);
    } catch (e) { notify?.(e.message, true); } finally { setBusy(null); }
  };
  return (
    <div className="notice" role="status">
      <div>Le RDV du {quand(d.le)} est annulé ici, mais sa confirmation par e-mail était déjà partie{d.email ? ` à ${d.email}` : ''}.</div>
      <div className="row" style={{ marginTop: 8 }}>
        <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => faire(false)}>{busy === 'oui' ? <Spinner /> : null} Le prévenir par e-mail</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => faire(true)}>Inutile</button>
      </div>
    </div>
  );
}

const LIEUX = [['sur_place', 'Sur place'], ['telephone', 'Au téléphone'], ['visio', 'En visio']];
export const Lieu = ({ valeur, onChange }) => (
  <div className="chips lieux" role="group" aria-label="Où se passe le RDV">
    {LIEUX.map(([id, label]) => <button type="button" key={id} className={`chip ${valeur === id ? 'on' : ''}`} aria-pressed={valeur === id} onClick={() => onChange(id)}>{label}</button>)}
  </div>
);
