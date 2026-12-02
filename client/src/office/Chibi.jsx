// Petit personnage chibi en SVG (grosse tête, petit corps), construit à partir de quelques traits :
// teint, coiffure, barbe, lunettes, voile, casque, couleurs. Les animations (marche, frappe au clavier,
// clignement des yeux) sont en CSS (classes walking / typing).
import React from 'react';

const HAIR_FRONT = {
  short: 'M12,27 Q11,7 32,6 Q53,7 52,27 Q49,18 44,16 L41,21 L37,15 L31,20 L26,14 L22,20 Q15,19 12,27Z',
  buzz: 'M12.5,25 Q14,7.5 32,7.5 Q50,7.5 51.5,25 Q47,15 32,14 Q17,15 12.5,25Z',
  puffs: 'M12,24 Q14,8 32,8 Q50,8 52,24 Q44,14 32,15 Q20,14 12,24Z',
  long: 'M12,30 Q10,6 32,7 Q54,6 52,30 Q50,16 40,14 Q30,22 16,20 Q13,24 12,30Z',
  bun: 'M12,25 Q13,8 32,8 Q51,8 52,25 Q46,13 32,13 Q18,13 12,25Z',
  locs: 'M12,27 Q11,7 32,7 Q53,7 52,27 Q49,17 43,16 Q38,12 32,15 Q26,12 21,16 Q15,17 12,27Z',
  curly: 'M13,26 Q12,9 32,9 Q52,9 51,26 Q47,16 40,17 Q36,13 32,16 Q28,13 24,17 Q17,16 13,26Z',
  // Front dégagé : cheveux seulement sur les côtés, une petite mèche au sommet.
  receding: 'M12,31 Q9,14 18,9 Q14.5,19 15.5,31Z M52,31 Q55,14 46,9 Q49.5,19 48.5,31Z M29,6.2 Q32,3.6 35,6.2 Q32,5.4 29,6.2Z',
};

export default function Chibi({ look, walking = false, typing = false }) {
  const { skin, hair = 'short', hairColor = '#2b1d14', beard, glasses, hijab, shirt, pants = '#2c3142', headset, bigForehead, cap } = look;
  const headCy = bigForehead ? 27 : 28;
  const headRy = bigForehead ? 22 : 20;
  const eyeY = bigForehead ? 34 : 32;
  const mouthY = beard ? eyeY + 10 : eyeY + 8;
  return (
    <svg viewBox="0 0 64 88" className={`chibi ${walking ? 'walking' : ''} ${typing ? 'typing' : ''}`} aria-hidden="true">
      <ellipse cx="32" cy="85" rx="15" ry="3" fill="rgba(0,0,0,.35)" />
      <g className="leg leg-l"><rect x="23" y="64" width="8" height="16" rx="3.5" fill={pants} /><ellipse cx="27" cy="81" rx="5.5" ry="3" fill="#1b1b22" /></g>
      <g className="leg leg-r"><rect x="33" y="64" width="8" height="16" rx="3.5" fill={pants} /><ellipse cx="37" cy="81" rx="5.5" ry="3" fill="#1b1b22" /></g>
      {hijab && <path d="M10,30 Q8,58 20,62 L44,62 Q56,58 54,30 Z" fill={hijab} />}
      {hair === 'long' && !hijab && <path d="M11,26 Q8,62 20,60 L44,60 Q56,62 53,26 Z" fill={hairColor} />}
      <rect x="17" y="45" width="30" height="24" rx="11" fill={shirt} />
      <path d="M26,46 L32,52 L38,46" fill="none" stroke="rgba(0,0,0,.18)" strokeWidth="1.5" />
      <g className="arm arm-l"><rect x="11" y="47" width="8" height="15" rx="4" fill={shirt} /><circle cx="15" cy="63" r="3.6" fill={skin} /></g>
      <g className="arm arm-r"><rect x="45" y="47" width="8" height="15" rx="4" fill={shirt} /><circle cx="49" cy="63" r="3.6" fill={skin} /></g>
      {hair === 'puffs' && !hijab && <><circle cx="13" cy="12" r="8.5" fill={hairColor} /><circle cx="51" cy="12" r="8.5" fill={hairColor} /></>}
      {hair === 'bun' && !hijab && <circle cx="32" cy="7" r="8" fill={hairColor} />}
      {hair === 'locs' && !hijab && [10, 15, 20, 44, 49, 54].map((x) => <rect key={x} x={x - 2.5} y={20} width={5} height={x < 32 ? 30 - (20 - x) : 30 - (x - 44)} rx={2.5} fill={hairColor} />)}
      {hair === 'curly' && !hijab && [[14, 16, 9], [22, 8, 9], [32, 5, 9], [42, 8, 9], [50, 16, 9], [10, 28, 7.5], [54, 28, 7.5], [12, 40, 7], [52, 40, 7]].map(([cx, cy, r]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill={hairColor} />)}
      {hijab ? (
        <>
          <ellipse cx="32" cy="28" rx="22" ry="22" fill={hijab} />
          <ellipse cx="32" cy="31" rx="15.5" ry="16" fill={skin} />
          <path d="M16.5,23 Q32,11 47.5,23" fill="none" stroke="rgba(0,0,0,.22)" strokeWidth="2" />
        </>
      ) : (
        <>
          <circle cx="12.5" cy={eyeY} r="3.5" fill={skin} />
          <circle cx="51.5" cy={eyeY} r="3.5" fill={skin} />
          <ellipse cx="32" cy={headCy} rx="20" ry={headRy} fill={skin} />
          {bigForehead && <path d="M24,14 Q32,11 40,14" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="1.6" strokeLinecap="round" />}
          <path d={HAIR_FRONT[hair] || HAIR_FRONT.short} fill={hairColor} />
        </>
      )}
      {beard && (
        <>
          <path d="M13,30 Q13,51 32,52 Q51,51 51,30 Q48,41 42,43 Q37,45 32,45 Q27,45 22,43 Q16,41 13,30Z" fill={hairColor} />
          <path d="M25.5,41.5 Q32,38 38.5,41.5 Q32,40.5 25.5,41.5Z" fill={hairColor} />
        </>
      )}
      <g className="eyes">
        <ellipse cx="25" cy={eyeY} rx="3" ry="3.8" fill="#24180f" />
        <ellipse cx="39" cy={eyeY} rx="3" ry="3.8" fill="#24180f" />
        <circle cx="26" cy={eyeY - 1.5} r="1.1" fill="#fff" />
        <circle cx="40" cy={eyeY - 1.5} r="1.1" fill="#fff" />
      </g>
      <ellipse cx="19.5" cy={eyeY + 6} rx="3.2" ry="1.8" fill="#ff7a7a" opacity=".35" />
      <ellipse cx="44.5" cy={eyeY + 6} rx="3.2" ry="1.8" fill="#ff7a7a" opacity=".35" />
      <path d={`M29,${mouthY} Q32,${mouthY + 2.6} 35,${mouthY}`} stroke={beard ? '#f0c9a8' : '#5a2e1e'} strokeWidth="1.4" fill="none" strokeLinecap="round" />
      {glasses && (
        <g fill="rgba(200,230,255,.16)" stroke="#161616" strokeWidth="1.7">
          <circle cx="25" cy={eyeY} r="5.6" />
          <circle cx="39" cy={eyeY} r="5.6" />
          <path d={`M30.6,${eyeY} L33.4,${eyeY} M19.4,${eyeY - 1} L13,${eyeY - 3} M44.6,${eyeY - 1} L51,${eyeY - 3}`} fill="none" />
        </g>
      )}
      {cap && (
        // Casquette à l'envers : calotte, ouverture de réglage sur le front, visière derrière.
        <g>
          <path d="M11.5,25 Q11,5 32,4.5 Q53,5 52.5,25 Q46,17.5 32,17 Q18,17.5 11.5,25Z" fill={cap} />
          <path d="M26,18 Q32,13.5 38,18" fill="none" stroke="rgba(255,255,255,.5)" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="32" cy="5" r="1.8" fill="rgba(255,255,255,.35)" />
        </g>
      )}
      {headset && (
        <g fill="none" stroke="#2a2a2a" strokeLinecap="round">
          <path d="M9,30 Q32,-4 55,30" strokeWidth="2.6" />
          <rect x="6.5" y="26" width="6" height="10" rx="2.5" fill="#2a2a2a" />
          <rect x="51.5" y="26" width="6" height="10" rx="2.5" fill="#2a2a2a" />
          <path d="M10,35 Q12,45 24,44" strokeWidth="1.8" />
          <circle cx="25" cy="44" r="1.8" fill="#e08a7e" stroke="none" />
        </g>
      )}
    </svg>
  );
}
