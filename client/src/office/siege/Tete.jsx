// Portraits, pris dans la planche commune, et pastilles des pages.
import React from 'react';
import { BY_ID } from '../team.js';
import { AUTRES, portrait } from './lieux.js';

export default function Tete({ id }) {
  const p = portrait(id);
  return p ? <span className="siege-tete" style={p} aria-hidden="true" /> : null;
}
// Un agent, un fondateur ou un objet de la tour : son nom, son rôle, le ou les visages qui vont avec.
export const quiEst = (id) => { const a = BY_ID[id]; return a ? { nom: a.nom, court: a.nom, role: a.role, tetes: [id] } : AUTRES[id]; };
export const Tetes = ({ id }) => { const { tetes } = quiEst(id); return tetes.length ? <span className="siege-tetes">{tetes.map((t) => <Tete key={t} id={t} />)}</span> : null; };
export const Tete1 = ({ id }) => <Tete id={portrait(id) ? id : quiEst(id).tetes[0]} />;

// Pastille d'une page : un nombre à traiter, ou un simple point quand quelque chose tourne (chasse, autopilote).
export function Pastille({ n }) {
  if (!n) return null;
  return typeof n === 'number' ? <span className="count">{n}</span> : <span className="dot on" title="En cours" />;
}
