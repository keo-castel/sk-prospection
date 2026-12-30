import React, { useState } from 'react';
import { largeur } from './cadre.js';
import { STATUT_LABELS, STATUT_TONE, TEMP_LABELS } from './api.js';

export const Pill = ({ tone = '', children, title }) => <span className={`pill ${tone}`} title={title}>{children}</span>;
export const StatutPill = ({ statut }) => <Pill tone={STATUT_TONE[statut]}>{STATUT_LABELS[statut] || statut}</Pill>;

export function ScorePill({ score, temperature }) {
  const tone = { chaud: 'green', tiede: 'amber', froid: 'line' }[temperature] || '';
  return <Pill tone={tone} title={`Score ${score}/100`}>{TEMP_LABELS[temperature] || 'Score'} · {score ?? '?'}</Pill>;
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

export const Spinner = () => <span className="spin" aria-hidden="true" />;

// Pendant un chargement : la forme de ce qui arrive, plutôt qu'un écran vide. Une panne se dit en clair, avec de quoi
// réessayer. erreur : ce que renvoie api (message en français, detail pour qui doit réparer).
export function Chargement({ erreur, onRetry, quoi = 'cette page', lignes = 4 }) {
  if (erreur) return <Erreur erreur={erreur} onRetry={onRetry} quoi={quoi} />;
  return (
    <div className="attente" role="status" aria-label="Chargement en cours">
      {Array.from({ length: lignes }, (_, i) => <div key={i} className="attente-ligne" />)}
    </div>
  );
}

export function Erreur({ erreur, onRetry, quoi = 'cette page' }) {
  const [essai, setEssai] = useState(false);
  const e = typeof erreur === 'string' ? { message: erreur } : erreur;
  const encore = async () => { setEssai(true); try { await onRetry(); } finally { setEssai(false); } };
  return (
    <div className="card panne" role="alert">
      <b>Impossible de charger {quoi}</b>
      <p className="small" style={{ margin: 0 }}>{e.message}</p>
      {onRetry && <button className="btn primary" disabled={essai} onClick={encore}>{essai ? <Spinner /> : null} Réessayer</button>}
      {e.detail && e.detail !== e.message && <Technique>{e.detail}</Technique>}
    </div>
  );
}

// Le détail pour qui installe ou répare l'outil : replié, il n'encombre pas les autres.
export const Technique = ({ children, titre = 'Détail technique' }) => (
  <details className="technique"><summary>{titre}</summary><div className="mono">{children}</div></details>
);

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
export function versFiche(ref, { toujours = false } = {}) {
  if (!toujours && largeur() > 900) return;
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
      <b>{value ?? '–'}</b>
      <span>{label}</span>
    </div>
  );
}

// Lien vers une recherche Google pour vérifier à la main (site, coordonnées).
export const googleUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
export const linkedinSearchUrl = (p) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${p.dirigeant?.prenom || ''} ${p.dirigeant?.nom || ''} ${p.nom}`.trim())}`;
