// Le bureau : chaque étape de l'outil est un agent à son poste. Il s'anime quand il travaille,
// sa bulle raconte ce qu'il fait en direct, et un fil d'activité défile à côté.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const AGENTS = [
  { id: 'chasseur', nom: 'Chasseur', role: "Fouille l'annuaire des entreprises", emoji: '🕵️', color: '#c99272' },
  { id: 'enqueteur', nom: 'Enquêteur', role: 'Trouve le site officiel', emoji: '🔎', color: '#8fb3e6' },
  { id: 'auditeur', nom: 'Auditeur', role: 'Analyse chaque site', emoji: '🧪', color: '#b59be6' },
  { id: 'linkedin', nom: 'Agent LinkedIn', role: 'Trouve les dirigeants', emoji: '💼', color: '#6fa8dc' },
  { id: 'redacteur', nom: 'Rédacteur', role: 'Écrit les messages avec Claude', emoji: '✍️', color: '#e2b866' },
  { id: 'validateur', nom: 'Validateur', role: 'Relit avant envoi', emoji: '✅', color: '#7fbf95' },
  { id: 'facteur', nom: 'Facteur', role: 'Envoie e-mails et relances', emoji: '📮', color: '#e08a7e' },
  { id: 'standardiste', nom: 'Standardiste', role: 'Relève les réponses', emoji: '📥', color: '#9fd3c7' },
];
const BY_ID = Object.fromEntries(AGENTS.map((a) => [a.id, a]));
const ACTIVE_MS = 45_000;

// Texte qui s'écrit lettre par lettre quand il change.
function Typewriter({ text }) {
  const [shown, setShown] = useState(text);
  const prev = useRef(text);
  useEffect(() => {
    if (text === prev.current) return undefined;
    prev.current = text;
    let i = 0;
    setShown('');
    const t = setInterval(() => {
      i += 2;
      setShown(text.slice(0, i));
      if (i >= text.length) clearInterval(t);
    }, 18);
    return () => clearInterval(t);
  }, [text]);
  return <>{shown}</>;
}

const ago = (iso, now) => {
  const s = Math.max(0, Math.round((now - new Date(iso)) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

function idleText(agent, state) {
  if (agent.id === 'facteur') {
    if (!state.autopilot?.running) return 'Autopilote arrêté, j\'attends le feu vert';
    if (!state.autopilot.inWindow) return 'Hors heures de bureau 🌙';
    if (state.autopilot.nextAt && state.autopilot.nextAt > Date.now()) return `Prochain envoi dans ~${Math.max(1, Math.round((state.autopilot.nextAt - Date.now()) / 60000))} min`;
  }
  if (agent.id === 'chasseur' && state.hunt?.running) return `Équipe sur le coup : ${state.hunt.examined || 0}/${state.hunt.target || '?'}`;
  return 'En pause café ☕';
}

function Desk({ agent, last, count, state, now }) {
  const active = last && now - new Date(last.date) < ACTIVE_MS;
  const text = active ? last.msg : idleText(agent, state);
  return (
    <div className={`desk ${active ? 'active' : ''}`} style={{ '--agent': agent.color }}>
      <div className="bubble-say">
        <span className="clip"><Typewriter text={text} />{active && <span className="typing"><i /><i /><i /></span>}</span>
      </div>
      <div className="avatar"><span>{agent.emoji}</span></div>
      <div className="desk-top">
        <div className="screen"><i /><i /><i /></div>
      </div>
      <div className="desk-name">
        <b>{agent.nom}</b>
        <span>{agent.role}</span>
      </div>
      <div className="desk-count">{count} action{count > 1 ? 's' : ''} aujourd'hui{last && !active ? ` · ${ago(last.date, now)}` : ''}</div>
    </div>
  );
}

export default function Office({ go }) {
  const [events, setEvents] = useState([]);
  const [state, setState] = useState({});
  const [now, setNow] = useState(Date.now());
  const lastId = useRef(0);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api.get(`/activity${lastId.current ? `?after=${lastId.current}` : ''}`);
        if (stop) return;
        setState({ autopilot: r.autopilot, hunt: r.hunt });
        if (r.events.length) {
          lastId.current = Math.max(lastId.current, ...r.events.map((e) => e.id || 0));
          setEvents((old) => [...r.events, ...old].slice(0, 200));
        }
      } catch { /* hors ligne : on réessaie au prochain tour */ }
    };
    load();
    const t = setInterval(load, 2500);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop = true; clearInterval(t); clearInterval(c); };
  }, []);

  const today = new Date().toISOString().slice(0, 10);
  const lastBy = {};
  const countBy = {};
  for (const e of events) {
    if (!lastBy[e.agent]) lastBy[e.agent] = e;
    if ((e.date || '').startsWith(today)) countBy[e.agent] = (countBy[e.agent] || 0) + 1;
  }
  const busy = AGENTS.filter((a) => lastBy[a.id] && now - new Date(lastBy[a.id].date) < ACTIVE_MS).length;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row between">
        <div>
          <h1 className="title">Le <em>bureau</em></h1>
          <p className="subtitle" style={{ margin: 0 }}>Ton équipe en direct : chaque agent s'anime quand il travaille et raconte ce qu'il fait.</p>
        </div>
        <div className="row">
          <span className="pill"><span className={`dot ${busy ? 'on' : ''}`} /> {busy ? `${busy} agent${busy > 1 ? 's' : ''} au travail` : 'Calme plat'}</span>
          {state.hunt?.running && <span className="pill copper">Chasse : {state.hunt.examined || 0}/{state.hunt.target || '?'}</span>}
          <span className="pill">{state.autopilot?.sentToday ?? 0}/{state.autopilot?.emailCap ?? '–'} e-mails aujourd'hui</span>
        </div>
      </div>

      <div className="office">
        <div className="floor">
          {AGENTS.map((a) => <Desk key={a.id} agent={a} last={lastBy[a.id]} count={countBy[a.id] || 0} state={state} now={now} />)}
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
                const a = BY_ID[e.agent] || { emoji: '•', nom: e.agent, color: '#a39d94' };
                return (
                  <div key={e.id} className={`feed-item ${e.level === 'error' ? 'error' : ''}`} style={{ '--agent': a.color }}>
                    <span className="feed-emoji">{a.emoji}</span>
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
