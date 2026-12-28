// Le script d'appel : une seule étape ouverte à la fois (celle où l'on en est), et les réponses aux trois objections
// courantes toujours sous le pouce, sans perdre sa place dans le script.
import React, { useState } from 'react';
import { copy } from '../ui.jsx';

const OBJECTIONS = [[/méfie/i, 'Il se méfie'], [/prix/i, 'Il demande le prix'], [/temps|intéressé/i, 'Pas le temps']];
export function decouper(texte) {
  const blocs = String(texte || '').split('\n\n').map((b) => { const [titre, ...reste] = b.split('\n'); return { titre: titre.trim(), corps: reste.join('\n').trim() }; }).filter((b) => b.titre);
  const etapes = blocs.filter((b) => /^[1-4]\./.test(b.titre)).map((b) => ({ ...b, titre: b.titre.replace(/^\d+\.\s*/, '') }));
  const objections = blocs.filter((b) => /^[5-9]\./.test(b.titre)).map((b) => ({ ...b, court: OBJECTIONS.find(([re]) => re.test(b.titre))?.[1] || b.titre.replace(/^\d+\.\s*/, '') }));
  // Un script d'une autre forme (ancien ou retouché) s'affiche quand même en entier.
  return { etapes: etapes.length ? etapes : blocs, objections, avant: etapes.length ? blocs.filter((b) => !/^\d\./.test(b.titre)) : [] };
}

export default function Script({ texte, notify }) {
  const [i, setI] = useState(0);
  const [obj, setObj] = useState(null);
  const { etapes, objections, avant } = decouper(texte);
  const o = objections[obj];
  return (
    <div className="card script">
      {objections.length > 0 && (
        <div className="script-objections" role="group" aria-label="S'il hésite, la réponse à lui donner">
          {objections.map((x, n) => <button key={x.titre} type="button" className={`chip ${obj === n ? 'on' : ''}`} aria-expanded={obj === n} onClick={() => setObj(obj === n ? null : n)}>{x.court}</button>)}
        </div>
      )}
      {o && (
        <div className="script-reponse">
          <div className="pre">{o.corps}</div>
          <button type="button" className="btn sm ghost" onClick={() => setObj(null)}>Reprendre le script</button>
        </div>
      )}
      <ol className="script-etapes">
        {etapes.map((e, n) => (
          <li key={e.titre} className={n === i ? 'on' : n < i ? 'faite' : ''}>
            <button type="button" className="script-titre" aria-expanded={n === i} onClick={() => setI(n === i ? -1 : n)}><span className="script-num">{n + 1}</span>{e.titre}</button>
            {n === i && (
              <div className="script-corps">
                <div className="pre">{e.corps}</div>
                {n < etapes.length - 1 && <button type="button" className="btn sm script-suite" onClick={() => setI(n + 1)}>Suite : {etapes[n + 1].titre}</button>}
              </div>
            )}
          </li>
        ))}
      </ol>
      <details className="technique">
        <summary>À savoir avant d'appeler</summary>
        {avant.map((b) => <div key={b.titre} className="pre small">{b.corps}</div>)}
        <button type="button" className="btn ghost sm" onClick={() => copy(texte, notify, 'Script copié')}>Copier tout le script</button>
      </details>
    </div>
  );
}
