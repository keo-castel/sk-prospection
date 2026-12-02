// Le bureau : l'équipe en petits personnages qui se déplacent vraiment.
// Chaque événement réel de l'outil (journal des agents) déclenche une action : travailler à son poste,
// apporter un dossier à un collègue, aller poster le courrier… Sans travail, ils flânent (café, canapé, fenêtre).
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Chibi from '../office/Chibi.jsx';
import { TEAM, BY_ID } from '../office/team.js';

// Coordonnées de la scène (1000 × 560) ; y = position des pieds.
const W = 1000;
const H = 560;
const DESKS = {
  chasseur: [140, 250], enqueteur: [320, 250], auditeur: [500, 250], linkedin: [680, 250],
  redacteur: [140, 440], validateur: [320, 440], facteur: [500, 440], standardiste: [680, 440],
};
const SPOTS = {
  coffee: { x: 905, y: 205 }, couch: { x: 905, y: 365 }, window: { x: 470, y: 160 }, whiteboard: { x: 215, y: 160 },
  printer: { x: 75, y: 355 }, mailbox: { x: 930, y: 520 }, plant: { x: 60, y: 185 },
};
const seat = (id) => ({ x: DESKS[id][0], y: DESKS[id][1] - 6 });
const front = (id) => ({ x: DESKS[id][0] + (Math.random() * 40 - 20), y: DESKS[id][1] + 46 });
const jitter = (p, r = 22) => ({ x: p.x + (Math.random() * 2 - 1) * r, y: p.y + (Math.random() * 2 - 1) * (r / 2) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUSY_MS = 45_000;
const SAY_MS = 8_000;
const MAX_BUBBLES = 2;

// Ce que fait chaque agent selon le message (le reste du temps : il travaille à son poste).
function plan(id, msg) {
  const go = (to, emote, wait = 2200) => [{ to, emote }, { wait }, { to: 'seat', emote: null }];
  if (id === 'chasseur' && /fouille/i.test(msg)) return go(SPOTS.whiteboard, '🗺️', 2600);
  if (id === 'chasseur' && /nouvelles entreprises/i.test(msg)) return go('desk:enqueteur', '📋');
  if (id === 'enqueteur' && /Trouvé|Aucun site/i.test(msg)) return go('desk:auditeur', '📁');
  if (id === 'auditeur' && /J'analyse/i.test(msg)) return Math.random() < 0.4 ? go(SPOTS.printer, '🖨️', 1800) : go('desk:redacteur', '📄');
  if (id === 'linkedin' && /trouvé/i.test(msg)) return [{ to: 'seat', emote: '💼' }];
  if (id === 'validateur' && /validé/i.test(msg)) return go('desk:facteur', '✅');
  if (id === 'facteur' && /envoy|Relance|déposé/i.test(msg)) return go(SPOTS.mailbox, '✉️', 1600);
  if (id === 'standardiste' && /répondu/i.test(msg)) return [{ jump: true, emote: '🔥' }, { wait: 900 }, ...go('desk:chasseur', '🔥', 2600)];
  if (id === 'standardiste' && /relève/i.test(msg)) return go(SPOTS.mailbox, '📬', 1400);
  return [{ to: 'seat', emote: null }];
}

const IDLE = ['coffee', 'couch', 'window', 'plant', 'seat', 'seat', 'seat', 'visit'];
const IDLE_EMOTE = { coffee: '☕', couch: '😌', window: '🌤️', plant: '🪴', visit: '💬' };

function Typewriter({ text }) {
  const [shown, setShown] = useState(text);
  const prev = useRef(text);
  useEffect(() => {
    if (text === prev.current) return undefined;
    prev.current = text;
    let i = 0;
    setShown('');
    const t = setInterval(() => { i += 2; setShown(text.slice(0, i)); if (i >= text.length) clearInterval(t); }, 18);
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

function Decor() {
  return (
    <svg className="scene-bg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fb0e8" /><stop offset="1" stopColor="#d9ecff" /></linearGradient>
        <pattern id="wood" width="120" height="28" patternUnits="userSpaceOnUse">
          <rect width="120" height="28" fill="#3b2a20" /><rect y="27" width="120" height="1" fill="#2c1f18" /><rect x="60" width="1" height="28" fill="#2c1f18" />
        </pattern>
      </defs>
      {/* Mur */}
      <rect width={W} height="130" fill="#1b2133" />
      <rect y="126" width={W} height="6" fill="#121726" />
      {/* Tableau blanc */}
      <rect x="120" y="22" width="190" height="88" rx="4" fill="#eef1f6" stroke="#9aa3b5" strokeWidth="3" />
      <text x="135" y="48" fontSize="13" fill="#24304a" fontFamily="Montserrat, sans-serif" fontWeight="700">OBJECTIF DU MOIS</text>
      <text x="135" y="70" fontSize="12" fill="#c0392b" fontFamily="Montserrat, sans-serif">40 RDV · BTP · Immo</text>
      <path d="M140,88 L170,80 L200,92 L235,72 L270,78 L295,60" fill="none" stroke="#2f6f68" strokeWidth="3" />
      {/* Fenêtres */}
      {[400, 520].map((x) => (
        <g key={x}><rect x={x} y="20" width="100" height="92" rx="4" fill="url(#sky)" stroke="#59627a" strokeWidth="5" /><path d={`M${x + 50},20 V112 M${x},66 H${x + 100}`} stroke="#59627a" strokeWidth="4" /></g>
      ))}
      {/* Logo */}
      <image href="/sk-mark.png" x="680" y="34" width="96" height="62" opacity=".9" />
      {/* Horloge */}
      <circle cx="840" cy="62" r="24" fill="#eef1f6" stroke="#59627a" strokeWidth="4" /><path d="M840,62 V46 M840,62 L852,68" stroke="#24304a" strokeWidth="3" strokeLinecap="round" />
      {/* Sol */}
      <rect y="132" width={W} height={H - 132} fill="url(#wood)" />
      <ellipse cx="905" cy="390" rx="90" ry="46" fill="#2a3550" opacity=".85" />
      {/* Coin café */}
      <rect x="850" y="140" width="130" height="52" rx="6" fill="#5a4636" /><rect x="850" y="136" width="130" height="10" rx="4" fill="#cfc6b8" />
      <rect x="900" y="104" width="34" height="40" rx="5" fill="#2f2f36" /><rect x="908" y="114" width="18" height="10" rx="2" fill="#e08a7e" />
      <rect x="868" y="124" width="14" height="16" rx="3" fill="#f2f2f2" /><rect x="945" y="126" width="14" height="14" rx="3" fill="#c99272" />
      {/* Canapé */}
      <rect x="838" y="318" width="134" height="40" rx="14" fill="#6c4f8a" /><rect x="830" y="300" width="150" height="26" rx="12" fill="#7d5ea0" />
      {/* Imprimante */}
      <rect x="40" y="300" width="70" height="36" rx="6" fill="#d7dbe3" /><rect x="50" y="292" width="50" height="12" rx="3" fill="#aab1c0" /><rect x="52" y="330" width="46" height="8" fill="#fff" />
      {/* Boîte aux lettres */}
      <rect x="950" y="455" width="40" height="52" rx="8" fill="#c0392b" /><rect x="957" y="472" width="26" height="5" rx="2" fill="#5b1a14" /><rect x="966" y="507" width="8" height="30" fill="#4a4f5c" />
      {/* Plantes */}
      <rect x="30" y="160" width="34" height="34" rx="6" fill="#8b5a3c" /><circle cx="47" cy="146" r="22" fill="#3f8a5a" /><circle cx="34" cy="154" r="14" fill="#4fa06a" />
      <rect x="800" y="500" width="30" height="30" rx="6" fill="#8b5a3c" /><circle cx="815" cy="488" r="19" fill="#3f8a5a" />
    </svg>
  );
}

function Desk({ id, active }) {
  const [x, y] = DESKS[id];
  const agent = BY_ID[id];
  return (
    <div className="desk-obj" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, zIndex: y + 1 }}>
      <svg viewBox="0 0 150 70" aria-hidden="true">
        <rect x="6" y="18" width="138" height="14" rx="4" fill="#8a6a4f" />
        <rect x="6" y="28" width="138" height="34" rx="3" fill="#6b4f3a" />
        <rect x="16" y="60" width="8" height="10" fill="#4a3628" /><rect x="126" y="60" width="8" height="10" fill="#4a3628" />
        {/* Ordinateur portable (vu de dos) */}
        <path d="M22,18 L30,0 L66,0 L74,18 Z" fill={active ? agent.color : '#3a4152'} opacity={active ? 0.95 : 1} />
        <circle cx="48" cy="9" r="3" fill="#fff" opacity=".7" />
        {/* Tasse, papiers */}
        <rect x="104" y="8" width="11" height="11" rx="2" fill="#efe9df" /><path d="M115,11 q5,2 0,6" fill="none" stroke="#efe9df" strokeWidth="2" />
        <rect x="84" y="13" width="16" height="6" rx="1" fill="#f6f2ea" transform="rotate(-6 92 16)" />
        {/* Plaque */}
        <rect x="52" y="38" width="46" height="13" rx="3" fill="#1b2133" />
        <text x="75" y="48" textAnchor="middle" fontSize="9" fill={agent.color} fontFamily="Montserrat, sans-serif" fontWeight="700">{agent.nom}</text>
      </svg>
    </div>
  );
}

export default function Office({ go }) {
  const [events, setEvents] = useState([]);
  const [state, setState] = useState({});
  const [, setFrame] = useState(0);
  const [now, setNow] = useState(Date.now());
  const lastId = useRef(0);
  const loaded = useRef(false);
  const rt = useRef(null);
  if (!rt.current) {
    rt.current = Object.fromEntries(TEAM.map((a) => {
      const p = jitter(SPOTS[['coffee', 'window', 'couch', 'plant'][Math.floor(Math.random() * 4)]], 40);
      const start = Math.random() < 0.6 ? seat(a.id) : p;
      return [a.id, { ...start, facing: 1, walking: false, dur: 0, emote: null, say: null, sayAt: 0, busyUntil: 0, seq: 0, nextIdle: Date.now() + 1500 + Math.random() * 5000, jump: false, at: 'seat' }];
    }));
  }
  const bump = () => setFrame((f) => f + 1);

  const moveTo = async (id, target) => {
    const a = rt.current[id];
    const p = target === 'seat' ? seat(id) : typeof target === 'string' && target.startsWith('desk:') ? front(target.slice(5)) : target;
    const dist = Math.hypot(p.x - a.x, p.y - a.y);
    if (dist < 3) return;
    const dur = Math.max(0.6, dist / 170);
    if (Math.abs(p.x - a.x) > 2) a.facing = p.x < a.x ? -1 : 1;
    Object.assign(a, { x: p.x, y: p.y, walking: true, dur, at: target === 'seat' ? 'seat' : 'away' });
    bump();
    await sleep(dur * 1000);
    a.walking = false;
    bump();
  };

  const run = async (id, steps) => {
    const a = rt.current[id];
    const my = ++a.seq;
    for (const st of steps) {
      if (a.seq !== my) return;
      if ('emote' in st) { a.emote = st.emote; bump(); }
      if (st.jump) { a.jump = true; bump(); await sleep(700); a.jump = false; bump(); }
      if (st.to) await moveTo(id, st.to);
      if (st.wait) await sleep(st.wait);
    }
  };

  // Nouvel événement réel → l'agent concerné agit.
  const onEvent = (e, animate) => {
    const a = rt.current[e.agent];
    if (!a) return;
    const t = new Date(e.date).getTime();
    a.say = e.msg;
    a.sayAt = animate ? Date.now() : t;
    a.busyUntil = Math.max(a.busyUntil, t + BUSY_MS);
    if (animate) run(e.agent, plan(e.agent, e.msg));
    else if (Date.now() - t < BUSY_MS) run(e.agent, [{ to: 'seat', emote: null }]);
  };

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api.get(`/activity${lastId.current ? `?after=${lastId.current}` : ''}`);
        if (stop) return;
        setState({ autopilot: r.autopilot, hunt: r.hunt });
        if (r.events.length) {
          lastId.current = Math.max(lastId.current, ...r.events.map((e) => e.id || 0));
          // Du plus ancien au plus récent ; au premier chargement, pas d'animation pour l'historique.
          [...r.events].reverse().forEach((e) => onEvent(e, loaded.current));
          setEvents((old) => [...r.events, ...old].slice(0, 200));
        }
        loaded.current = true;
      } catch { /* hors ligne : on réessaie au prochain tour */ }
    };
    load();
    const poll = setInterval(load, 2500);
    // Flânerie : un agent sans travail change d'endroit toutes les quelques secondes.
    const idle = setInterval(() => {
      const t = Date.now();
      setNow(t);
      for (const a of TEAM) {
        const s = rt.current[a.id];
        if (s.walking || t < s.busyUntil || t < s.nextIdle) continue;
        const pick = IDLE[Math.floor(Math.random() * IDLE.length)];
        let target = pick === 'seat' ? 'seat' : pick === 'visit' ? `desk:${TEAM[Math.floor(Math.random() * TEAM.length)].id}` : jitter(SPOTS[pick]);
        if (target === `desk:${a.id}`) target = 'seat';
        s.nextIdle = t + 6000 + Math.random() * 9000;
        run(a.id, [{ to: target, emote: pick === 'seat' ? null : IDLE_EMOTE[pick] }]);
      }
    }, 1000);
    return () => { stop = true; clearInterval(poll); clearInterval(idle); };
  }, []);

  const busy = TEAM.filter((a) => now < rt.current[a.id].busyUntil).length;
  // Seules les bulles les plus récentes s'affichent (sinon elles cachent toute l'équipe).
  const speakers = new Set(TEAM.map((a) => a.id).filter((id) => rt.current[id].say && now - rt.current[id].sayAt < SAY_MS)
    .sort((x, y) => rt.current[y].sayAt - rt.current[x].sayAt).slice(0, MAX_BUBBLES));

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row between">
        <div>
          <h1 className="title">Le <em>bureau</em></h1>
          <p className="subtitle" style={{ margin: 0 }}>L'équipe en direct : chaque action réelle de l'outil fait bouger quelqu'un.</p>
        </div>
        <div className="row">
          <span className="pill"><span className={`dot ${busy ? 'on' : ''}`} /> {busy ? `${busy} au travail` : 'Pause café générale'}</span>
          {state.hunt?.running && <span className="pill copper">Chasse : {state.hunt.examined || 0}/{state.hunt.target || '?'}</span>}
          <span className="pill">{state.autopilot?.sentToday ?? 0}/{state.autopilot?.emailCap ?? '–'} e-mails aujourd'hui</span>
        </div>
      </div>

      <div className="office">
        <div className="stack" style={{ gap: 14 }}>
          <div className="scene">
            <Decor />
            {Object.keys(DESKS).map((id) => <Desk key={id} id={id} active={now < rt.current[id].busyUntil && rt.current[id].at === 'seat'} />)}
            {TEAM.map((a) => {
              const s = rt.current[a.id];
              const working = now < s.busyUntil;
              const speaking = speakers.has(a.id);
              const edge = s.x < 140 ? 'left' : s.x > 860 ? 'right' : '';
              return (
                <div key={a.id} className={`chibi-wrap ${s.jump ? 'jump' : ''}`}
                  style={{ left: `${(s.x / W) * 100}%`, top: `${(s.y / H) * 100}%`, zIndex: Math.round(s.y), transitionDuration: `${s.dur}s`, '--agent': a.color }}>
                  {speaking && <div className={`say ${edge}`}><Typewriter text={s.say} /></div>}
                  {!speaking && s.emote && <div className="emote">{s.emote}</div>}
                  {!speaking && !s.emote && working && s.at === 'seat' && <div className="emote typing-dots"><i /><i /><i /></div>}
                  <div className="chibi-flip" style={{ transform: `scaleX(${s.facing})` }}>
                    <Chibi look={a.look} walking={s.walking} typing={working && s.at === 'seat' && !s.walking} />
                  </div>
                  <div className="name-tag">{a.nom}</div>
                </div>
              );
            })}
          </div>
          <div className="team">
            {TEAM.map((a) => (
              <div key={a.id} className="team-card" style={{ '--agent': a.color }}>
                <div className="team-face"><Chibi look={a.look} /></div>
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
                    <span className="feed-face">{a.look && <Chibi look={a.look} />}</span>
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
