import React, { useCallback, useEffect, useState } from 'react';
import { api, download, STATUT_LABELS, CANAL_LABELS, fmtDate } from '../api.js';
import { StatutPill, ScorePill, Field, Spinner, copy, Empty } from '../ui.jsx';
import { CompanyCard, AuditCard, MessageEditor, History } from '../Prospect.jsx';

const FILTRES = [['', 'Tout'], ['chauds', 'Conversations'], ['en_cours', 'Envoyés'], ['relance_due', 'Relance due'], ['approuve', 'En file'], ['erreur', 'Erreurs'], ['stop', 'Stop'], ['ecarte', 'Écartés']];

export default function Tracker({ rules, notify, refresh, go }) {
  const [filtre, setFiltre] = useState('chauds');
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);
  const [reponse, setReponse] = useState('');
  const [sugg, setSugg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get(`/prospects?statut=${filtre}&q=${encodeURIComponent(q)}`).then(setList), [filtre, q]);
  useEffect(() => { load(); }, [load]);

  const open = async (id) => {
    const p = await api.get(`/prospects/${id}`);
    setSel(p);
    setReponse(p.reponse_extrait || '');
    setSugg(null);
  };

  const patch = async (body, ok) => {
    try {
      const p = await api.patch(`/prospects/${sel.id}`, body);
      setSel({ ...sel, ...p });
      notify(ok || 'Enregistré');
      load();
      refresh();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const suggest = async () => {
    setBusy(true);
    try {
      setSugg(await api.post(`/prospects/${sel.id}/suggest`, { reponse }));
      load();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row between">
        <div>
          <h1 className="title">Suivi</h1>
          <p className="subtitle" style={{ margin: 0 }}>Tous les prospects, leurs envois, relances et réponses. Les réponses sont détectées seules si la boîte de réception est branchée (IMAP).</p>
        </div>
        <button className="btn" onClick={() => download('/export.csv').catch((e) => notify(e.message, true))}>Exporter (CSV)</button>
      </div>
      <div className="row">
        <div className="chips">{FILTRES.map(([k, l]) => <button key={k} className={`chip ${filtre === k ? 'on' : ''}`} onClick={() => setFiltre(k)}>{l}</button>)}</div>
        <input style={{ maxWidth: 260 }} placeholder="Rechercher (nom, ville, e-mail…)" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {sel ? (
        <div className="stack">
          <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setSel(null)}>← Retour à la liste</button>
          <CompanyCard p={sel} rules={rules} />
          <div className="split">
            <div className="stack">
              <div className="card">
                <p className="eyebrow">Statut</p>
                <div className="chips">
                  {['repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop'].map((s) => (
                    <button key={s} className={`chip ${sel.statut === s ? 'on' : ''}`} onClick={() => patch({ statut: s }, `Statut : ${STATUT_LABELS[s]}`)}>{STATUT_LABELS[s]}</button>
                  ))}
                </div>
                {sel.statut === 'stop' && <p className="small">Adresse ajoutée à la liste d'opposition : plus aucun envoi.</p>}
                {['repondu', 'rdv', 'devis', 'signe'].includes(sel.statut) && (
                  <button className="btn primary" style={{ marginTop: 10 }} onClick={async () => {
                    try {
                      const c = await api.post(`/gestion/clients/from-prospect/${sel.id}`);
                      sessionStorage.setItem('gestion-devis-client', c.id);
                      notify(`Client ${c.nom} prêt : à toi le devis`);
                      go('gestion');
                    } catch (e) { notify(e.message, true); }
                  }}>Créer le client et un devis</button>
                )}
                <Field label="Notes"><textarea rows={3} defaultValue={sel.notes || ''} onBlur={(e) => e.target.value !== (sel.notes || '') && patch({ notes: e.target.value }, 'Notes enregistrées')} /></Field>
              </div>
              <div className="card">
                <p className="eyebrow">Réponse du prospect</p>
                <textarea rows={5} value={reponse} onChange={(e) => setReponse(e.target.value)} placeholder="Colle sa réponse ici (détectée seule avec IMAP)" />
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn primary" disabled={busy || !reponse} onClick={suggest}>{busy ? <Spinner /> : '✦'} Proposer une réponse</button>
                </div>
                {sugg && (
                  <div className="mail" style={{ marginTop: 12 }}>
                    <div className="row between"><span className="small">Intention : <b>{sugg.intention}</b> · Prochaine étape : {sugg.prochaine_etape}</span>
                      <button className="btn sm" onClick={() => copy(sugg.reponse, notify)}>Copier</button></div>
                    <div className="pre" style={{ marginTop: 8 }}>{sugg.reponse}</div>
                  </div>
                )}
              </div>
              <History p={sel} />
            </div>
            <div className="stack">
              {['a_valider', 'approuve'].includes(sel.statut) ? (
                <MessageEditor p={sel} rules={rules} notify={notify} onChange={setSel} onDone={(p) => { setSel(p); load(); refresh(); }} />
              ) : (
                <div className="card">
                  <p className="eyebrow">Envoyé le {fmtDate(sel.date_envoi)} · {CANAL_LABELS[sel.canal]}</p>
                  <div className="mail">
                    {sel.canal === 'sms' ? <div className="pre">{sel.sms}</div> : <><div className="subject">{sel.objet}</div><div className="pre">{sel.message}</div></>}
                  </div>
                  {(sel.relances || []).map((r, i) => (
                    <div key={i} className="mail" style={{ marginTop: 10 }}><div className="subject">Relance {i + 1} · {fmtDate(r.date)}</div><div className="pre small">{r.texte}</div></div>
                  ))}
                  {sel.relance_due > 0 && <button className="btn" style={{ marginTop: 10 }} onClick={async () => { await api.post(`/prospects/${sel.id}/relance`).catch((e) => notify(e.message, true)); open(sel.id); }}>Envoyer la relance {sel.relance_due} maintenant</button>}
                  {sel.erreur && <div className="notice" style={{ marginTop: 10 }}>{sel.erreur}</div>}
                </div>
              )}
              <AuditCard p={sel} rules={rules} />
            </div>
          </div>
        </div>
      ) : !list ? null : !list.length ? <Empty>Aucune fiche pour ce filtre.</Empty> : (
        <div className="card" style={{ padding: 0, overflow: 'auto' }}>
          <table className="t">
            <thead><tr><th>Entreprise</th><th>Secteur</th><th>Contact</th><th>Score</th><th>Statut</th><th>Envoi</th><th>Relances</th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className="click" onClick={() => open(p.id)}>
                  <td><b>{p.nom}</b><div className="small">{p.ville}</div></td>
                  <td className="small">{rules.SECTEURS.find((s) => s.id === p.secteur)?.label || '—'}</td>
                  <td className="small">{p.email || p.telephone || '—'}<div className="faint">{CANAL_LABELS[p.canal]}</div></td>
                  <td><ScorePill score={p.score} temperature={p.temperature} /></td>
                  <td><StatutPill statut={p.statut} />{p.relance_due > 0 && <div className="small" style={{ color: 'var(--amber)' }}>relance due</div>}</td>
                  <td className="small">{fmtDate(p.date_envoi)}</td>
                  <td className="small">{(p.relances || []).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
