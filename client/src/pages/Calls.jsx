import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Empty, ScorePill, Field, copy, versFiche } from '../ui.jsx';
import { CompanyCard, AuditCard } from '../Prospect.jsx';

const RESULTATS = [
  ['rdv', 'RDV pris', 'primary'],
  ['email', 'Veut un e-mail', ''],
  ['rappeler', 'À rappeler', ''],
  ['injoignable', 'Injoignable', ''],
  ['pas_interesse', 'Pas intéressé', 'danger'],
];

// Le script est recalculé à l'ouverture : il suit toujours la dernière version et les réglages du moment.
const charger = async (id) => {
  const [p, s] = await Promise.all([api.get(`/prospects/${id}`), api.get(`/prospects/${id}/script`).catch(() => null)]);
  return s?.script ? { ...p, script_appel: s.script } : p;
};

// Entreprises sans e-mail : script d'appel et compte rendu en un clic.
export default function Calls({ rules, notify, refresh }) {
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);
  const [notes, setNotes] = useState('');
  const [email, setEmail] = useState('');

  const load = useCallback(async () => {
    const l = await api.get('/prospects?statut=a_appeler&limit=1000');
    // D'abord les entreprises qui ont déjà reçu nos e-mails (elles connaissent notre nom), puis par score.
    l.sort((a, b) => (b.fin_sequence ? 1 : 0) - (a.fin_sequence ? 1 : 0) || (b.score || 0) - (a.score || 0));
    setList(l);
    if (l[0]) setSel(await charger(l[0].id)); else setSel(null);
  }, []);
  useEffect(() => { load(); }, [load]);

  const fiche = useRef(null);
  const open = async (id) => { setSel(await charger(id)); setNotes(''); setEmail(''); versFiche(fiche); };

  const report = async (resultat) => {
    if (resultat === 'email' && !email) return notify("Note l'adresse e-mail donnée au téléphone", true);
    try {
      await api.post(`/prospects/${sel.id}/appel`, { resultat, notes, email });
      notify(resultat === 'email' ? 'E-mail préparé : il part avec l\'autopilote (ou dans « À valider »)' : 'Appel enregistré');
      setNotes(''); setEmail('');
      refresh();
      load();
    } catch (err) {
      notify(err.message, true);
    }
  };

  if (!list) return null;
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 className="title">À appeler</h1>
        <p className="subtitle">Les entreprises sans e-mail, celles dont l'e-mail est revenu, et celles qui n'ont pas répondu à nos 3 e-mails (en tête de liste). Le script reprend ce que l'audit a trouvé ; s'ils préfèrent un e-mail, note l'adresse et l'e-mail part tout seul.</p>
      </div>
      {!list.length ? <Empty>Aucun appel en attente.</Empty> : (
        <div className="split liste-detail">
          <div className="list">
            {list.map((p) => (
              <div key={p.id} className={`item ${sel?.id === p.id ? 'on' : ''}`} onClick={() => open(p.id)}>
                <div className="row between"><span className="name">{p.nom}</span><ScorePill score={p.score} temperature={p.temperature} /></div>
                <div className="small">{p.telephone || 'pas de numéro'} · {p.ville}</div>
                {p.fin_sequence && <div className="small faint">Rappel : 3 e-mails restés sans réponse</div>}
                {p.bounce && <div className="small faint">E-mail revenu : demander la bonne adresse</div>}
                {(p.appels || []).length > 0 && <div className="small faint">{p.appels.length} appel(s), dernier : {p.appels.at(-1).resultat}</div>}
              </div>
            ))}
          </div>
          {sel && (
            <div className="stack" ref={fiche} style={{ scrollMarginTop: 12 }}>
              <CompanyCard p={sel} rules={rules} notify={notify} onChange={setSel} />
              <div className="card raised">
                <div className="row between">
                  <p className="eyebrow" style={{ margin: 0 }}>Script d'appel</p>
                  {sel.telephone && <a className="btn sm primary" href={`tel:${sel.telephone.replace(/\s/g, '')}`}>Appeler {sel.telephone}</a>}
                </div>
                <div className="pre" style={{ marginTop: 12 }}>{sel.script_appel}</div>
                <hr className="rule" style={{ margin: '16px 0' }} />
                <div className="grid g2">
                  <Field label="Notes"><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
                  <Field label="E-mail donné au téléphone"><input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom@entreprise.fr" /></Field>
                </div>
                <div className="row" style={{ marginTop: 12 }}>
                  {RESULTATS.map(([k, label, tone]) => <button key={k} className={`btn ${tone}`} onClick={() => report(k)}>{label}</button>)}
                  <button className="btn ghost" onClick={() => copy(sel.script_appel, notify)}>Copier le script</button>
                </div>
              </div>
              <AuditCard p={sel} rules={rules} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
