// Vue 2D de la villa (plan vu du dessus, personnages chibi en SVG, déplacements par transitions CSS).
import React, { useEffect, useRef, useState } from 'react';
import Chibi from './Chibi.jsx';
import { TEAM, BY_ID } from './team.js';
import { W, H, DESKS, BED_OF } from './brain.js';
import { ROOMS, WALLS, FURNITURE, LOUNGERS, BEDS, DOORS, PARASOL } from './villa.js';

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

const R = (r, props) => <rect x={r.x0} y={r.y0} width={r.x1 - r.x0} height={r.y1 - r.y0} {...props} />;
const glass = (w) => (w.y0 > 590 && w.x1 <= 1040) || (w.x0 > 1030 && w.x1 < 1050 && w.y1 <= 330);
const OWNER = Object.fromEntries(Object.entries(BED_OF).map(([id, i]) => [i, id]));

function Palm({ x, y, s = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <circle r="18" fill="#c9b89a" />
      {[0, 60, 120, 180, 240, 300].map((a) => <ellipse key={a} cx="0" cy="-22" rx="9" ry="26" fill={a % 120 ? '#3f8a5a' : '#4fa06a'} transform={`rotate(${a})`} />)}
      <circle r="7" fill="#7a5a3a" />
    </g>
  );
}
function Tree({ x, y, r = 46 }) {
  return <g><circle cx={x + 6} cy={y + 8} r={r} fill="rgba(0,0,0,.18)" /><circle cx={x} cy={y} r={r} fill="#3f7f4a" /><circle cx={x - r * 0.3} cy={y - r * 0.25} r={r * 0.55} fill="#4f9a5a" /></g>;
}

function Decor({ night }) {
  const pool = FURNITURE.pool;
  return (
    <svg className="scene-bg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="grass" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#6ea45a" /><circle cx="8" cy="10" r="2" fill="#5f9450" /><circle cx="28" cy="30" r="2" fill="#7db368" /></pattern>
        <pattern id="wood" width="120" height="24" patternUnits="userSpaceOnUse"><rect width="120" height="24" fill="#d7b58c" /><rect y="23" width="120" height="1" fill="#b89470" /><rect x="70" width="1" height="24" fill="#b89470" /></pattern>
        <pattern id="teak" width="200" height="16" patternUnits="userSpaceOnUse"><rect width="200" height="16" fill="#b07a4f" /><rect y="15" width="200" height="1" fill="#8a5c38" /><rect x="130" width="1" height="16" fill="#8a5c38" /></pattern>
        <pattern id="carpet" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#33415f" /><circle cx="8" cy="8" r="1.2" fill="#3d4d70" /></pattern>
        <pattern id="dorm" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#b9aecb" /><circle cx="8" cy="8" r="1.2" fill="#c7bdd7" /></pattern>
        <linearGradient id="water" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5fd0ef" /><stop offset="1" stopColor="#2a9fd0" /></linearGradient>
      </defs>
      <rect width={W} height={H} fill="url(#grass)" />
      <Tree x={10} y={10} r={52} /><Tree x={1435} y={12} r={50} /><Tree x={1430} y={930} r={44} /><Tree x={8} y={930} r={40} />
      {/* Sols */}
      {R(ROOMS.bureaux, { fill: 'url(#wood)' })}
      {R(ROOMS.direction, { fill: 'url(#carpet)' })}
      {R(ROOMS.dortoir, { fill: 'url(#dorm)' })}
      {R(ROOMS.terrasse, { fill: 'url(#teak)' })}
      {[100, 270, 440].map((y) => <rect key={y} x="110" y={y} width="880" height="80" rx="10" fill="#c3ccd6" opacity=".55" />)}
      <ellipse cx="1220" cy="180" rx="120" ry="70" fill="#2a3756" />
      {/* Piscine */}
      <rect x={pool.x0 - 10} y={pool.y0 - 10} width={pool.x1 - pool.x0 + 20} height={pool.y1 - pool.y0 + 20} rx="14" fill="#e8e1d4" />
      <rect x={pool.x0} y={pool.y0} width={pool.x1 - pool.x0} height={pool.y1 - pool.y0} rx="8" fill="url(#water)" />
      <g className="ripples" stroke="rgba(255,255,255,.55)" strokeWidth="3" fill="none" strokeLinecap="round">
        {[[800, 690], [900, 760], [1010, 700], [1060, 790], [840, 800]].map(([x, y]) => <path key={x} d={`M${x},${y} q14,-8 28,0 t28,0`} />)}
      </g>
      <path d={`M${pool.x1 - 30},${pool.y0 + 6} v22 M${pool.x1 - 16},${pool.y0 + 6} v22`} stroke="#c7ccd6" strokeWidth="4" />
      {/* Transats */}
      {LOUNGERS.map((l) => <g key={l.x}>{R(l, { rx: 6, fill: '#f4efe7', stroke: '#c9b89a', strokeWidth: 2 })}<rect x={l.x0 + 4} y={l.y0 + 4} width={l.x1 - l.x0 - 8} height="24" rx="5" fill="#2f8a9a" /></g>)}
      <circle cx={PARASOL.x + 6} cy={PARASOL.y + 8} r="34" fill="rgba(0,0,0,.15)" /><circle cx={PARASOL.x} cy={PARASOL.y} r="34" fill="#f2c14e" opacity=".92" /><path d={`M${PARASOL.x - 34},${PARASOL.y} h68 M${PARASOL.x},${PARASOL.y - 34} v68`} stroke="#e0a83a" strokeWidth="2" /><circle cx={PARASOL.x} cy={PARASOL.y} r="4" fill="#8a5c38" />
      {/* Bar et salon de jardin */}
      {R(FURNITURE.bar, { rx: 6, fill: '#5f6f7f' })}
      <rect x="70" y="616" width="180" height="10" rx="3" fill="#f4efe7" />
      <rect x="110" y="622" width="22" height="22" rx="4" fill="#2c2c32" /><circle cx="160" cy="634" r="6" fill="#fffdf9" /><circle cx="190" cy="634" r="6" fill="#c99272" />
      {R(FURNITURE.sofa, { rx: 14, fill: '#5e8a7f' })}
      <rect x="418" y="748" width="164" height="26" rx="10" fill="#7aa89b" />
      {R(FURNITURE.tableBasse, { rx: 6, fill: '#a77b57' })}
      <Palm x={308} y={864} /><Palm x={1374} y={864} />
      {/* Boîte aux lettres */}
      <rect x="56" y="884" width="30" height="20" rx="5" fill="#d0553f" /><rect x="66" y="890" width="12" height="3" rx="1" fill="#5b1a14" />
      {/* Bureaux : bibliothèque, imprimante, tableau, plantes */}
      {R(FURNITURE.bookshelf, { fill: '#a77b57' })}
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => <rect key={i} x="48" y={76 + i * 11.5} width="18" height="8" rx="1" fill={['#c0533f', '#2f6f8a', '#f2c14e', '#3f8a5a', '#7d5ea0'][i % 5]} />)}
      {R(FURNITURE.printer, { rx: 6, fill: '#d7dbe3' })}<rect x="56" y="340" width="28" height="8" rx="2" fill="#fff" />
      <rect x="230" y="44" width="200" height="14" rx="3" fill="#fbfcfe" stroke="#9aa3b5" strokeWidth="2" />
      <text x="330" y="55" textAnchor="middle" fontSize="10" fill="#d0553f" fontFamily="Montserrat, sans-serif" fontWeight="700">OBJECTIF : 40 RDV</text>
      {[FURNITURE.plantBureaux1, FURNITURE.plantBureaux2, FURNITURE.bossPlant].map((p) => <g key={p.x0}><circle cx={(p.x0 + p.x1) / 2} cy={(p.y0 + p.y1) / 2} r="20" fill="#3f8a5a" /><circle cx={(p.x0 + p.x1) / 2 - 6} cy={(p.y0 + p.y1) / 2 - 6} r="11" fill="#5fb070" /></g>)}
      {/* Direction : meuble bas, fauteuils visiteurs */}
      {R(FURNITURE.bossCabinet, { rx: 4, fill: '#6b4630' })}
      {[FURNITURE.armchair1, FURNITURE.armchair2].map((a) => <React.Fragment key={a.x0}>{R(a, { rx: 8, fill: '#c99272' })}</React.Fragment>)}
      {/* Dortoir : lits (couette à la couleur de chacun) */}
      {BEDS.map((b, i) => {
        const owner = BY_ID[OWNER[i]];
        const headTop = b.dir < 0;
        return (
          <g key={i}>
            {R(b, { rx: 6, fill: '#efe9df', stroke: '#8a6446', strokeWidth: 3 })}
            <rect x={b.x0 + 6} y={headTop ? b.y0 + 6 : b.y1 - 22} width={b.x1 - b.x0 - 12} height="16" rx="5" fill="#fffdf9" />
            <rect x={b.x0 + 3} y={headTop ? b.y0 + 30 : b.y0 + 3} width={b.x1 - b.x0 - 6} height="58" rx="6" fill={owner?.color || '#9aa3b5'} opacity=".85" />
          </g>
        );
      })}
      {/* Murs (vitrés entre les bureaux et la terrasse, et autour de la direction) */}
      {WALLS.map((w, i) => <React.Fragment key={i}>{R(w, { fill: glass(w) ? '#bfe3ff' : '#2a2630', opacity: glass(w) ? 0.85 : 1 })}</React.Fragment>)}
      {[DOORS.baie1, DOORS.baie2].map((d) => <rect key={d.x} x={d.x - d.w / 2} y="597" width={d.w} height="6" fill="#8a6446" opacity=".5" />)}
      {Object.entries(ROOMS).map(([k, r]) => (
        <text key={k} x={k === 'terrasse' ? r.x0 + 300 : r.x0 + 14} y={k === 'terrasse' ? r.y1 - 12 : r.y0 + 26} fontSize="15" letterSpacing="3" fill={k === 'direction' ? '#f0a3c0' : k === 'terrasse' ? '#fff3df' : '#24304a'} opacity=".75" fontFamily="Montserrat, sans-serif" fontWeight="800">{r.label.toUpperCase()}</text>
      ))}
      {night && <rect width={W} height={H} fill="#0b1236" opacity=".5" />}
      {night && [[120, 40], [400, 20], [700, 30], [1100, 18], [1380, 40], [900, 910], [200, 915]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2.5" fill="#fff8d6" />)}
    </svg>
  );
}

function Desk({ id, active }) {
  const [x, y] = DESKS[id];
  const agent = BY_ID[id];
  const boss = id === 'superviseur';
  return (
    <div className="desk-obj" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${((boss ? 175 : 150) / W) * 100}%`, zIndex: y + 1 }}>
      <svg viewBox="0 0 150 70" aria-hidden="true">
        <rect x="6" y="18" width="138" height="14" rx="4" fill={boss ? '#6b4630' : '#8a6a4f'} />
        <rect x="6" y="28" width="138" height="34" rx="3" fill={boss ? '#4f3322' : '#6b4f3a'} />
        <rect x="16" y="60" width="8" height="10" fill="#4a3628" /><rect x="126" y="60" width="8" height="10" fill="#4a3628" />
        {/* Ordinateur portable (vu de dos) ; Karim a deux écrans */}
        <path d="M22,18 L30,0 L66,0 L74,18 Z" fill={active ? agent.color : '#3a4152'} opacity={active ? 0.95 : 1} />
        <circle cx="48" cy="9" r="3" fill="#fff" opacity=".7" />
        {id === 'developpeur' && <path d="M78,18 L84,2 L112,2 L118,18 Z" fill={active ? agent.color : '#3a4152'} opacity={active ? 0.8 : 1} />}
        {id !== 'developpeur' && <><rect x="104" y="8" width="11" height="11" rx="2" fill="#efe9df" /><path d="M115,11 q5,2 0,6" fill="none" stroke="#efe9df" strokeWidth="2" /></>}
        <rect x="84" y="13" width="16" height="6" rx="1" fill="#f6f2ea" transform="rotate(-6 92 16)" />
        <rect x="52" y="38" width="46" height="13" rx="3" fill="#1b2133" />
        <text x="75" y="48" textAnchor="middle" fontSize="9" fill={agent.color} fontFamily="Montserrat, sans-serif" fontWeight="700">{agent.nom}</text>
      </svg>
    </div>
  );
}

// Dormeur : la tête sur l'oreiller, la couette remontée, des « z ».
function Sleeper({ agent, bed }) {
  const { look } = agent;
  const headTop = bed.dir < 0;
  const hy = headTop ? bed.y0 + 16 : bed.y1 - 16;
  return (
    <div className="sleeper" style={{ left: `${(bed.x / W) * 100}%`, top: `${(hy / H) * 100}%` }}>
      <svg viewBox="-20 -20 40 40" aria-hidden="true">
        <circle r="13" fill={look.hijab || look.skin} />
        {!look.hijab && <path d="M-13,-1 Q-12,-14 0,-14 Q12,-14 13,-1 Q8,-8 0,-8 Q-8,-8 -13,-1Z" fill={look.cap || look.hairColor} />}
        <path d="M-6,3 q2,2 4,0 M2,3 q2,2 4,0" stroke="#24180f" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      </svg>
      <span className="zzz">z<b>z</b><i>z</i></span>
    </div>
  );
}

export default function Scene2D({ brain }) {
  const { rt, now, speakers, night } = brain;
  return (
    <div className={`scene villa ${night ? 'night' : ''}`}>
      <Decor night={night} />
      {Object.keys(DESKS).map((id) => <Desk key={id} id={id} active={now < rt[id].busyUntil && rt[id].at === 'seat'} />)}
      {TEAM.map((a) => {
        const s = rt[a.id];
        if (s.sleeping && !s.walking) return <Sleeper key={a.id} agent={a} bed={BEDS[BED_OF[a.id]]} />;
        const working = now < s.busyUntil;
        const speaking = speakers.has(a.id);
        const edge = s.x < 160 ? 'left' : s.x > W - 160 ? 'right' : '';
        const pose = !s.walking && s.pose ? s.pose : '';
        return (
          <div key={a.id} className={`chibi-wrap ${s.jump ? 'jump' : ''} ${pose}`}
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
  );
}
