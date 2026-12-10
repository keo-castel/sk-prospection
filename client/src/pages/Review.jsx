import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ScorePill, Empty, Pill, versFiche } from '../ui.jsx';
import { CompanyCard, AuditCard, MessageEditor } from '../Prospect.jsx';

export default function Review({ rules, notify, refresh }) {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);

  const load = useCallback(async (keepId) => {
    const l = await api.get('/prospects?statut=a_valider&limit=1000');
    l.sort((a, b) => (b.score || 0) - (a.score || 0));
    setList(l);
    const id = keepId && l.find((x) => x.id === keepId) ? keepId : l[0]?.id;
    setSel(id ? await api.get(`/prospects/${id}`) : null);
  }, []);

  useEffect(() => { load(); }, [load]);

  const fiche = useRef(null);
  const open = async (id) => { setSel(await api.get(`/prospects/${id}`)); versFiche(fiche); };
  const done = () => { refresh(); load(); };

  if (!list) return null;
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 className="title">À valider</h1>
        <p className="subtitle">
          Les messages approuvés automatiquement ne passent pas par ici. Restent ceux où le validateur a un doute : détail non retrouvé sur le site,
          chiffre à vérifier, adresse manquante… Corrige, approuve ou écarte. Tes corrections servent d'exemple à l'IA.
        </p>
      </div>
      {!list.length ? <Empty>Rien à valider. Lance une chasse ou attends la prochaine chasse automatique.</Empty> : (
        <div className="split liste-detail">
          <div className="list">
            {list.map((p) => (
              <div key={p.id} className={`item ${sel?.id === p.id ? 'on' : ''}`} onClick={() => open(p.id)}>
                <div className="row between"><span className="name">{p.nom}</span><ScorePill score={p.score} temperature={p.temperature} /></div>
                <div className="small">{p.ville} · {rules.BESOINS[p.besoin_principal]?.label || '—'}</div>
                {p.validation?.errors?.[0] && <Pill tone="red">{p.validation.errors[0]}</Pill>}
                {!p.validation?.errors?.length && p.validation?.warnings?.[0] && <Pill tone="amber">{p.validation.warnings[0]}</Pill>}
              </div>
            ))}
          </div>
          {sel && (
            <div className="stack" ref={fiche} style={{ scrollMarginTop: 12 }}>
              <CompanyCard p={sel} rules={rules} notify={notify} onChange={setSel} />
              <MessageEditor p={sel} rules={rules} notify={notify} onChange={setSel} onDone={done} />
              <AuditCard p={sel} rules={rules} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
