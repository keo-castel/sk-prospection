// Fenêtre de confirmation : dit ce qui va se passer (à qui, combien), et demande au besoin une date, un motif, un texte.
// const [fenetre, demander] = useDialogue();  puis  const v = await demander({ titre, … });  v vaut null si on annule.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Field } from '../ui.jsx';

export function useDialogue() {
  const [q, setQ] = useState(null);
  const demander = useCallback((o) => new Promise((resolve) => { setQ({ ...o, resolve }); }), []);
  const fermer = (v) => { q.resolve(v); setQ(null); };
  return [q ? <Dialogue key={q.titre} {...q} onFin={fermer} /> : null, demander];
}

function Dialogue({ titre, texte, details = [], alerte, champs = [], bouton = 'Confirmer', danger = false, onFin }) {
  const ref = useRef(null);
  const [v, setV] = useState(() => Object.fromEntries(champs.map((c) => [c.k, c.value ?? (c.type === 'check' ? false : '')])));
  // Le titre reçoit le curseur : sur téléphone, le clavier ne s'ouvre pas tout seul.
  useEffect(() => { ref.current?.showModal?.(); ref.current?.querySelector('h2')?.focus(); }, []);
  const manque = champs.some((c) => c.requis && !String(v[c.k] ?? '').trim());
  const set = (k, val) => setV((x) => ({ ...x, [k]: val }));
  return (
    <dialog ref={ref} className="dialogue" aria-label={titre} onCancel={(e) => { e.preventDefault(); onFin(null); }}>
      <form method="dialog" className="stack" onSubmit={(e) => { e.preventDefault(); if (!manque) onFin(v); }}>
        <h2 className="h3" tabIndex={-1}>{titre}</h2>
        {texte && <p className="dialogue-texte">{texte}</p>}
        {details.length > 0 && <ul className="dialogue-details">{details.map((d) => <li key={d}>{d}</li>)}</ul>}
        {alerte && <div className="notice">{alerte}</div>}
        {champs.map((c) => (c.type === 'check'
          ? <label key={c.k} className="check"><input type="checkbox" checked={!!v[c.k]} onChange={(e) => set(c.k, e.target.checked)} /> {c.label}</label>
          : (
            <Field key={c.k} label={c.label} hint={c.hint}>
              {c.type === 'select' ? <select value={v[c.k]} onChange={(e) => set(c.k, e.target.value)}>{Object.entries(c.options).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                : c.type === 'textarea' ? <textarea rows={c.rows || 10} value={v[c.k]} onChange={(e) => set(c.k, e.target.value)} />
                  : <input type={c.type || 'text'} min={c.min} max={c.max} step={c.step} value={v[c.k]} onChange={(e) => set(c.k, e.target.value)} />}
            </Field>
          )))}
        <div className="row dialogue-boutons">
          <button type="submit" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={manque}>{bouton}</button>
          <button type="button" className="btn ghost" onClick={() => onFin(null)}>Ne rien faire</button>
        </div>
      </form>
    </dialog>
  );
}
