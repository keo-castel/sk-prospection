// Vue 2D du bureau (personnages chibi en SVG, déplacements par transitions CSS).
import React, { useEffect, useRef, useState } from 'react';
import Chibi from './Chibi.jsx';
import { TEAM, BY_ID } from './team.js';
import { W, H, DESKS } from './brain.js';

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
      {/* Bureau vitré d'Inès (direction) */}
      <rect x="1080" y="132" width="180" height="243" fill="#2a3550" opacity=".35" />
      <ellipse cx="1170" cy="250" rx="70" ry="38" fill="#2f3e63" />
      <path d="M1080,132 V300 M1080,360 V375 H1260" stroke="#bfe3ff" strokeWidth="4" opacity=".8" fill="none" />
      <rect x="1120" y="380" width="100" height="22" rx="4" fill="#24304a" />
      <text x="1170" y="395" textAnchor="middle" fontSize="11" fill="#f0a3c0" fontFamily="Montserrat, sans-serif" fontWeight="700">DIRECTION</text>
      {/* Plantes */}
      <rect x="30" y="160" width="34" height="34" rx="6" fill="#8b5a3c" /><circle cx="47" cy="146" r="22" fill="#3f8a5a" /><circle cx="34" cy="154" r="14" fill="#4fa06a" />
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

export default function Scene2D({ brain }) {
  const { rt, now, speakers } = brain;
  return (
    <div className="scene">
      <Decor />
      {Object.keys(DESKS).map((id) => <Desk key={id} id={id} active={now < rt[id].busyUntil && rt[id].at === 'seat'} />)}
      {TEAM.map((a) => {
        const s = rt[a.id];
        const working = now < s.busyUntil;
        const speaking = speakers.has(a.id);
        const edge = s.x < 140 ? 'left' : s.x > W - 140 ? 'right' : '';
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
  );
}
