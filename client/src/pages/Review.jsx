import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ScorePill, Empty, Pill, Chargement, versFiche } from '../ui.jsx';
import { CompanyCard, AuditCard, ApercuCard, MessageEditor } from '../Prospect.jsx';

export default function Review({ rules, notify, refresh, go }) {
  const [list, setList] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [selId, setSelId] = useState(null);
  const [sel, setSel] = useState(null);
  const [selErreur, setSelErreur] = useState(null);

  const load = useCallback(async () => {
    try {
      const l = await api.get('/prospects?statut=a_valider&limit=1000');
      l.sort((a, b) => (b.score || 0) - (a.score || 0));
      setList(l); setErreur(null);
      setSelId((x) => (l.some((p) => p.id === x) ? x : l[0]?.id || null));
    } catch (e) { setErreur(e); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const lire = useCallback((id) => { setSelErreur(null); return api.get(`/prospects/${id}`).then((p) => setSel((x) => (!x || x.id === id ? p : x))).catch(setSelErreur); }, []);
  // La ligne choisie s'affiche tout de suite, le détail arrive ensuite.
  useEffect(() => { if (!selId) { setSel(null); return; } const l = (list || []).find((p) => p.id === selId); setSel(l ? { ...l, partiel: true } : null); lire(selId); }, [selId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fiche = useRef(null);
  const open = (id) => { setSelId(id); versFiche(fiche); };
  // Traitée : la suivante prend sa place, et l'écran remonte à son début.
  const done = (p) => {
    refresh();
    if (p?.statut === 'a_valider') { load(); return; }
    const i = list.findIndex((x) => x.id === sel.id);
    const reste = list.filter((x) => x.id !== sel.id);
    setList(reste); setSelId((reste[i] || reste[0])?.id || null);
    if (reste.length) versFiche(fiche, { toujours: true }); else load();
  };

  if (!list) return <Chargement erreur={erreur} onRetry={load} quoi="les messages à valider" />;
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 className="title">À valider</h1>
        <p className="subtitle">
          Les messages sans défaut partent seuls. Restent ceux où le contrôle a un doute : un détail pas retrouvé sur le site,
          un chiffre à vérifier, une adresse qui manque… Corrige, approuve ou écarte. Tes corrections servent d'exemple à l'IA.
        </p>
      </div>
      {!list.length ? <Empty>Rien à valider : tout est relu. <button className="btn sm" onClick={() => go('hunt')}>Chercher d'autres entreprises</button></Empty> : (
        <div className="split liste-detail">
          <div className="list">
            {list.map((p) => (
              <button type="button" key={p.id} className={`item ${selId === p.id ? 'on' : ''}`} aria-current={selId === p.id ? 'true' : undefined} onClick={() => open(p.id)}>
                <span className="row between"><span className="name">{p.nom}</span><ScorePill score={p.score} temperature={p.temperature} /></span>
                <span className="small">{[p.ville, rules.BESOINS[p.besoin_principal]?.label].filter(Boolean).join(' · ')}</span>
                {p.validation?.errors?.[0] && <Pill tone="red">{p.validation.errors[0]}</Pill>}
                {!p.validation?.errors?.length && p.validation?.warnings?.[0] && <Pill tone="amber">{p.validation.warnings[0]}</Pill>}
              </button>
            ))}
          </div>
          {sel && (
            <div className="stack" ref={fiche} style={{ scrollMarginTop: 12 }}>
              <CompanyCard p={sel} rules={rules} notify={notify} onChange={setSel} />
              {sel.partiel ? <Chargement erreur={selErreur} onRetry={() => lire(sel.id)} quoi="cette fiche" /> : (
                <>
                  <MessageEditor p={sel} rules={rules} notify={notify} onChange={setSel} onDone={done} />
                  <AuditCard p={sel} rules={rules} />
                  <ApercuCard p={sel} notify={notify} onChange={(p) => setSel((x) => ({ ...x, ...p }))} />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
