// Le bureau : l'équipe en petits personnages qui se déplacent vraiment, sur un plan ou en 3D (Three.js, plus lourd).
// Chaque événement réel de l'outil (journal des agents) déclenche une action ; sans travail, ils flânent.
import React, { Suspense, lazy, useState } from 'react';
import Scene2D from '../office/Scene2D.jsx';
import { TEAM, BY_ID } from '../office/team.js';
import { useOfficeBrain } from '../office/brain.js';
import { NIVEAUX, POSTES } from '../office/tour/lieux.js';
import Tete from '../office/siege/Tete.jsx';

// Chargée à part : Three.js ne pèse que sur cet onglet.
const Tour3D = lazy(() => import('../office/Tour3D.jsx'));

const webgl = (() => {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
})();

// Points de vue de la tour en 3D : la tour entière, puis les étages de SK, du hall au sommet.
const VUES = [{ vue: 'tour', nom: 'Tour' }, ...NIVEAUX];

const ago = (iso, now) => {
  const s = Math.max(0, Math.round((now - new Date(iso)) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

export default function Office({ go }) {
  const brain = useOfficeBrain();
  const { events, state, now, busy, night, sleeping } = brain;
  const [view, setView] = useState(() => { return webgl && localStorage.getItem('bureau-affichage') === '3d' ? '3d' : '2d'; });
  const [focus, setFocus] = useState('tour');
  const choose = (v) => { setView(v); localStorage.setItem('bureau-affichage', v); };

  // Étages où quelqu'un travaille en ce moment (un point sur le bouton de l'étage).
  const actifs = new Set(TEAM.filter((a) => now < brain.rt[a.id].busyUntil).map((a) => POSTES[a.id].niveau));

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row between">
        <div>
          <h1 className="title">L'équipe <em>en direct</em></h1>
          <p className="subtitle" style={{ margin: 0 }}>{`L'équipe en direct dans la tour SK : chaque action réelle de l'outil fait bouger quelqu'un ; la nuit, ceux qui ne travaillent pas dorment.${view === '3d' ? ' Clique sur un étage pour y entrer, fais glisser pour tourner.' : ''}`}</p>
        </div>
        <div className="row">
          {night && !busy
            ? <span className="pill">🌙 L'équipe dort{sleeping ? ` (${sleeping})` : ''}</span>
            : <span className="pill"><span className={`dot ${busy ? 'on' : ''}`} /> {busy ? `${busy} au travail` : 'Pause café générale'}</span>}
          {state.hunt?.running && <span className="pill copper">Chasse : {state.hunt.examined || 0}/{state.hunt.target || '?'}</span>}
          <span className="pill">{state.autopilot?.premiersToday ?? state.autopilot?.sentToday ?? 0}/{state.autopilot?.emailCap ?? '?'} nouveaux · {state.autopilot?.relancesToday ?? 0}/{state.autopilot?.relanceCap ?? '?'} relances</span>
          <div className="chips" role="group" aria-label="Affichage">
            {[['2d', 'Plan'], webgl && ['3d', '3D']].filter(Boolean).map(([id, nom]) => <button key={id} className={`chip ${view === id ? 'on' : ''}`} aria-pressed={view === id} onClick={() => choose(id)}>{nom}</button>)}
          </div>
        </div>
      </div>

      <div className="office">
        <div className="stack" style={{ gap: 14 }}>
          {view === '3d' && (
            <div className="office-views">
              {VUES.map(({ vue, nom, n }) => <button key={vue} className={`chip ${focus === vue ? 'on' : ''}`} onClick={() => setFocus(vue)}>{nom}{actifs.has(n) && <span className="dot on" title="Quelqu'un y travaille" />}</button>)}
            </div>
          )}
          {view === '3d'
            ? <Suspense fallback={<div className="scene3d loading">Chargement de la tour…</div>}><Tour3D brain={brain} focus={focus} onFocus={setFocus} /></Suspense>
            : <Scene2D brain={brain} />}
          <div className="team">
            {TEAM.map((a) => (
              <div key={a.id} className="team-card" style={{ '--agent': a.color }}>
                <Tete id={a.id} />
                <div><b>{a.nom}</b><span>{a.role}</span></div>
              </div>
            ))}
          </div>
        </div>

        <div className="feed card">
          <p className="eyebrow">En direct</p>
          {!events.length ? (
            <div className="small" style={{ lineHeight: 1.6 }}>
              Personne n'a encore travaillé. <a href="#hunt" onClick={(e) => { e.preventDefault(); go('hunt'); }}>Lance une chasse</a> pour voir l'équipe se mettre au boulot.
            </div>
          ) : (
            <div className="feed-list">
              {events.slice(0, 80).map((e) => {
                const a = BY_ID[e.agent] || { nom: e.agent, color: '#a39d94', look: null };
                return (
                  <div key={e.id} className={`feed-item ${e.level === 'error' ? 'error' : ''}`} style={{ '--agent': a.color }}>
                    <Tete id={e.agent} />
                    <div>
                      <div className="feed-meta"><b>{a.nom}</b> · {ago(e.date, now)}</div>
                      <div>{e.msg}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
