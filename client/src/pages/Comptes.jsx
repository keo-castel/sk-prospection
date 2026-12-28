// Comptes : le travail d'Awa (ce qu'on peut proposer à chaque client) et de Samir (chiffre d'affaires → offre adaptée).
import React, { useCallback, useState } from 'react';
import { api } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Spinner, Empty, Pill, Chargement, copy } from '../ui.jsx';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';

const Face = ({ id }) => <span style={{ display: 'inline-block', width: 44, verticalAlign: 'middle' }}><Chibi look={BY_ID[id].look} /></span>;
const liste = (l) => (l?.length ? <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>{l.map((x, i) => <li key={i}>{x}</li>)}</ul> : null);

function Analyse({ a, notify, load }) {
  const x = a.analyse;
  const [choix, setChoix] = useState(() => new Set((x?.pistes || []).map((_, i) => i).filter((i) => (x.pistes[i].priorite || 1) <= 2)));
  const act = async (fn, msg) => { try { const r = await fn(); notify(typeof msg === 'function' ? msg(r) : msg); load(); } catch (e) { notify(e.message, true); } };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between">
        <div><b>{a.nom}</b> <span className="small">· {new Date(a.created_at).toLocaleDateString('fr-FR')}{a.palier ? ` · niveau ${a.palier}` : ''}</span></div>
        {a.statut === 'en_cours' ? <Pill><Spinner /> Awa analyse</Pill> : a.statut === 'erreur' ? <Pill>Erreur</Pill> : <Pill tone="green">{x.pistes.length} piste{x.pistes.length > 1 ? 's' : ''}</Pill>}
      </div>
      {a.statut === 'erreur' && <div className="notice small">{a.erreur}</div>}
      {x && (
        <>
          <p className="small" style={{ margin: 0 }}>{x.resume}</p>
          <div className="grid g2">
            <div><p className="eyebrow">Points forts</p>{liste(x.forces) || <span className="small">Rien relevé</span>}</div>
            <div><p className="eyebrow">Ce qui lui manque</p>{liste(x.manques) || <span className="small">Rien relevé</span>}</div>
          </div>
          <div>
            <p className="eyebrow">Ce qu'on peut lui proposer</p>
            <div className="stack" style={{ gap: 6 }}>
              {x.pistes.map((p, i) => (
                <label key={i} className="row small" style={{ alignItems: 'flex-start', gap: 10, cursor: 'pointer', flexWrap: 'nowrap', minHeight: 44 }}>
                  <input type="checkbox" checked={choix.has(i)} onChange={() => setChoix((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; })} />
                  <span><b>{p.priorite}. {p.offre}</b>{p.prix ? ` · ${p.prix} €${p.mode === 'mensuel' ? '/mois' : ''} HT` : ' · à chiffrer'}<br />{p.pourquoi} <i>→ {p.valeur}</i></span>
                </label>
              ))}
            </div>
          </div>
          {a.offre?.alerte && <div className="notice small">{a.offre.alerte}</div>}
          <p className="small" style={{ margin: 0 }}><b>Premier pas :</b> {x.premier_pas}</p>
          <div className="notice info small" style={{ whiteSpace: 'pre-wrap' }}>{x.message}</div>
          {x.questions?.length > 0 && <div><p className="eyebrow">À lui demander</p>{liste(x.questions)}</div>}
          {a.sources?.length > 0 && <p className="small" style={{ margin: 0, opacity: 0.7 }}>Sources : {a.sources.join(' · ')} · {a.modele}</p>}
          <div className="row">
            <button className="btn sm" onClick={() => copy(x.message, notify, 'Message copié')}>Copier le message</button>
            {a.devis_id ? <Pill tone="green">Devis brouillon créé (dans Gestion)</Pill>
              : <button className="btn sm primary" disabled={!choix.size} onClick={() => act(() => api.post(`/comptes/${a.id}/devis`, { pistes: [...choix] }), (d) => `Devis brouillon ${d.numero || ''} créé : vérifie-le dans Gestion`)}>Préparer le devis ({choix.size})</button>}
            <button className="btn sm ghost" onClick={() => confirm('Supprimer cette analyse ?') && act(() => api.del(`/comptes/${a.id}`), 'Analyse supprimée')}>Supprimer</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function Comptes({ notify }) {
  const [v, setV] = useState(null);
  const [f, setF] = useState({ cible: '', nom: '', liens: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/comptes').then((r) => { setV(r); setErreur(null); }).catch(setErreur), []);
  useRafraichir(load, 15000);
  if (!v) return <Chargement erreur={erreur} onRetry={load} quoi="les comptes" />;
  const lancer = async () => {
    const [type, id] = f.cible.split(':');
    setBusy(true);
    try {
      await api.post('/comptes', { ...(type === 'c' ? { client_id: id } : type === 'p' ? { prospect_id: id } : { nom: f.nom }), liens: f.liens, notes: f.notes });
      notify('Awa analyse le compte (une minute environ)');
      setF({ cible: '', nom: '', liens: '', notes: '' }); load();
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  const chiffres = async () => { try { const r = await api.post('/finances/lot'); notify(r.ajoutes ? `Samir lit les chiffres de ${r.ajoutes} entreprise${r.ajoutes > 1 ? 's' : ''}` : 'Rien de nouveau à lire'); } catch (e) { notify(e.message, true); } };
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Les <em>comptes</em></h1>
        <p className="subtitle" style={{ margin: 0 }}>Awa regarde tout ce qu'on sait d'une entreprise et dit ce qu'on peut lui proposer ; Samir lit son chiffre d'affaires pour adapter l'offre et le prix.</p>
      </div>
      <div className="card stack" style={{ gap: 10 }}>
        <p className="eyebrow"><Face id="comptes" /> Nouvelle analyse</p>
        <select aria-label="Entreprise à analyser" value={f.cible} onChange={(e) => setF({ ...f, cible: e.target.value })}>
          <option value="">Une entreprise qui n'est pas dans le QG (tape son nom)</option>
          {v.clients.length > 0 && <optgroup label="Clients">{v.clients.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nom}</option>)}</optgroup>}
          {v.prospects.length > 0 && <optgroup label="Prospects en cours">{v.prospects.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.nom}{p.ville ? ` (${p.ville})` : ''}</option>)}</optgroup>}
        </select>
        {!f.cible && <input placeholder="Nom de l'entreprise (ex. À l'Africaine, Le Havre)" value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} />}
        <input placeholder="Liens : site, page Instagram, Facebook… (séparés par des espaces)" value={f.liens} onChange={(e) => setF({ ...f, liens: e.target.value })} />
        <textarea rows={3} placeholder="Ce que tu sais déjà (ce qu'il t'a dit, ce que tu as vu…)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <div className="row between">
          <span className="small">{v.ia.configured ? `IA : ${v.ia.label}, avec recherche web` : 'Sans IA : pistes tirées du catalogue et des chiffres'}</span>
          <button className="btn primary" disabled={busy || (!f.cible && !f.nom.trim())} onClick={lancer}>{busy ? <Spinner /> : 'Analyser le compte'}</button>
        </div>
      </div>
      <div className="card row between">
        <span className="small"><Face id="financier" /> Samir lit le chiffre d'affaires publié (annuaire officiel des entreprises) des prospects en cours et choisit le niveau de prix : Essentiel, Croissance (+15 %), Performance (+35 %), Sur mesure (+60 %).</span>
        <button className="btn sm" onClick={chiffres}>Lire les chiffres</button>
      </div>
      {!v.analyses.length ? <Empty>Aucune analyse pour l'instant.</Empty> : v.analyses.map((a) => <Analyse key={`${a.id}${a.statut}`} a={a} notify={notify} load={load} />)}
    </div>
  );
}
