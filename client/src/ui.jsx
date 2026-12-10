import React from 'react';
import { STATUT_LABELS, STATUT_TONE, TEMP_LABELS } from './api.js';

export const Pill = ({ tone = '', children, title }) => <span className={`pill ${tone}`} title={title}>{children}</span>;
export const StatutPill = ({ statut }) => <Pill tone={STATUT_TONE[statut]}>{STATUT_LABELS[statut] || statut}</Pill>;

export function ScorePill({ score, temperature }) {
  const tone = { chaud: 'green', tiede: 'amber', froid: 'line' }[temperature] || '';
  return <Pill tone={tone} title={`Score ${score}/100`}>{TEMP_LABELS[temperature] || '—'} · {score ?? '—'}</Pill>;
}

export function Field({ label, children, hint }) {
  return (
    <label className="f">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export const Spinner = () => <span className="spin" />;

// « Copié » ne s'affiche que si le navigateur a vraiment copié (il refuse parfois, surtout sur téléphone).
// Renvoie true si la copie a réussi.
export async function copy(text, notify, msg = 'Copié') {
  try {
    await navigator.clipboard.writeText(text);
    notify?.(msg);
    return true;
  } catch {
    notify?.("Le navigateur a refusé de copier : sélectionne le texte à la main", true);
    return false;
  }
}

// Sur un écran étroit, la fiche s'affiche sous la liste : on y amène l'écran quand on choisit une ligne.
export function versFiche(ref) {
  if (!window.matchMedia?.('(max-width: 900px)').matches) return;
  setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}

export function Checks({ validation }) {
  if (!validation) return null;
  return (
    <div className="checks">
      {validation.checks.map((c) => (
        <div key={c.id} className={`chk ${c.ok ? '' : c.severity === 'warning' ? 'warn' : 'bad'}`}>
          <span>{c.ok ? '✓' : c.severity === 'warning' ? '!' : '✕'}</span>
          <span>{c.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Stat({ label, value, tone }) {
  return (
    <div className={`stat ${tone || ''}`}>
      <b>{value ?? '—'}</b>
      <span>{label}</span>
    </div>
  );
}

// Lien vers une recherche Google pour vérifier à la main (site, coordonnées).
export const googleUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
export const linkedinSearchUrl = (p) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${p.dirigeant?.prenom || ''} ${p.dirigeant?.nom || ''} ${p.nom}`.trim())}`;
