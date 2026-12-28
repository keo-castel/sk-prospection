// Projets : le travail de Karim. Chaque devis signé devient un projet ; Karim écrit le cahier des charges,
// puis Le QG déclenche sa session Claude Code (tâche planifiée avec déclencheur API, sur l'abonnement Claude).
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Spinner, Empty, Pill, Chargement, copy } from '../ui.jsx';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';
import { adresseWeb } from '../../../partage/liens.js';

const TONE = { brief: '', pret: 'copper', lance: 'green', a_relire: 'copper', livre: 'green', annule: '' };
const dateFr = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

function Brancher({ v, notify, load }) {
  const [form, setForm] = useState({ fireUrl: '', token: '' });
  const [open, setOpen] = useState(!v.config.pret);
  const save = async () => {
    try { await api.put('/projets/config', form); setForm({ fireUrl: '', token: '' }); notify('Karim est branché'); load(); } catch (e) { notify(e.message, true); }
  };
  const off = async () => { if (!confirm('Débrancher Karim ?')) return; try { await api.del('/projets/config'); load(); } catch (e) { notify(e.message, true); } };
  return (
    <div className="card">
      <div className="row between">
        <div>
          <p className="eyebrow">Branchement</p>
          <b>{v.config.pret ? `Karim est branché (tâche ${v.config.tache}${v.config.source === 'netlify' ? ', réglée dans Netlify' : ''})` : "Karim n'est pas encore branché"}</b>
        </div>
        <div className="row">
          <button className="btn sm ghost" onClick={() => setOpen(!open)}>{open ? 'Masquer' : 'Comment faire'}</button>
          {v.config.pret && v.config.source === 'qg' && <button className="btn sm ghost" onClick={off}>Débrancher</button>}
        </div>
      </div>
      {open && (
        <div className="stack" style={{ gap: 10, marginTop: 12 }}>
          <ol className="small" style={{ lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
            <li>Sur GitHub, crée un dépôt privé <code>sk-clients</code> (Karim y range un dossier par client).</li>
            <li>Sur claude.ai/code, crée une tâche planifiée avec ce dépôt et colle la consigne ci-dessous.</li>
            <li>Dans la tâche, ajoute un déclencheur « API », puis génère le jeton (il ne s'affiche qu'une fois).</li>
            <li>Colle l'adresse du déclencheur et le jeton ici. Le jeton reste dans Le QG et n'est jamais réaffiché.</li>
          </ol>
          <div className="row"><button className="btn sm" onClick={() => copy(v.consigne, notify, 'Consigne copiée')}>Copier la consigne de la tâche</button></div>
          <input placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_…/fire" value={form.fireUrl} onChange={(e) => setForm({ ...form, fireUrl: e.target.value })} />
          <input type="password" autoComplete="off" placeholder={v.config.pret ? 'Jeton (laisser vide pour garder le jeton actuel)' : 'Jeton du déclencheur'} value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} />
          <div className="row"><button className="btn primary" disabled={!form.fireUrl} onClick={save}>Enregistrer</button></div>
        </div>
      )}
    </div>
  );
}

// Projet sans devis : une maquette pour convaincre un prospect, ou un travail convenu sans devis.
function Libre({ notify, load }) {
  const vide = { cible: '', nom: '', demande: '', type: 'demo' };
  const [open, setOpen] = useState(false);
  const [c, setC] = useState(null);
  const [f, setF] = useState(vide);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && !c) api.get('/projets/cibles').then(setC).catch((e) => notify(e.message, true)); }, [open, c, notify]);
  const creer = async () => {
    const [k, id] = f.cible.split(':');
    setBusy(true);
    try {
      await api.post('/projets/libre', { ...(k === 'a' ? { compte_id: id } : k === 'c' ? { client_id: id } : k === 'p' ? { prospect_id: id } : { nom: f.nom }), demande: f.demande, type: f.type });
      notify('Karim écrit le cahier des charges : relis-le avant de le lancer');
      setF(vide); setOpen(false); load();
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  if (!open) return <div className="row"><button className="btn" onClick={() => setOpen(true)}>Projet libre ou démo</button><span className="small">Une maquette pour un prospect, ou un travail sans devis signé.</span></div>;
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between">
        <p className="eyebrow" style={{ margin: 0 }}>Projet libre ou démo</p>
        <button className="btn sm ghost" onClick={() => setOpen(false)}>Fermer</button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <label className="small" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}><input type="radio" name="type-libre" style={{ width: 'auto', flex: 'none', margin: '2px 0 0' }} checked={f.type === 'demo'} onChange={() => setF({ ...f, type: 'demo' })} /> Maquette de démonstration (non publiée, bandeau « Maquette »)</label>
        <label className="small" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}><input type="radio" name="type-libre" style={{ width: 'auto', flex: 'none', margin: '2px 0 0' }} checked={f.type === 'libre'} onChange={() => setF({ ...f, type: 'libre' })} /> Projet convenu sans devis</label>
      </div>
      {!c ? <Spinner /> : (
        <select value={f.cible} onChange={(e) => setF({ ...f, cible: e.target.value })}>
          <option value="">Une entreprise qui n'est pas dans le QG (tape son nom)</option>
          {c.comptes.length > 0 && <optgroup label="Analyses de comptes (Awa)">{c.comptes.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.nom}</option>)}</optgroup>}
          {c.clients.length > 0 && <optgroup label="Clients">{c.clients.map((x) => <option key={x.id} value={`c:${x.id}`}>{x.nom}</option>)}</optgroup>}
          {c.prospects.length > 0 && <optgroup label="Prospects en cours">{c.prospects.map((x) => <option key={x.id} value={`p:${x.id}`}>{x.nom}{x.ville ? ` (${x.ville})` : ''}</option>)}</optgroup>}
        </select>
      )}
      {!f.cible && <input placeholder="Nom de l'entreprise" value={f.nom} onChange={(e) => setF({ ...f, nom: e.target.value })} />}
      <textarea rows={5} placeholder={f.type === 'demo' ? "Ce que Karim doit montrer (ex. une page d'accueil pour téléphone avec le menu, un formulaire de réservation pour les groupes et les événements)" : 'Ce que Karim doit réaliser, et ce qui a été convenu avec le client'} value={f.demande} onChange={(e) => setF({ ...f, demande: e.target.value })} />
      <div className="row between">
        <span className="small">Karim écrit le cahier des charges ; tu le relis et tu le lances toi-même.</span>
        <button className="btn primary" disabled={busy || f.demande.trim().length < 15 || (!f.cible && !f.nom.trim())} onClick={creer}>{busy ? <Spinner /> : 'Demander le cahier des charges'}</button>
      </div>
    </div>
  );
}

// Fenêtre « Demander des retouches » : ce qu'il faut changer, et les sites dont Karim peut s'inspirer.
function Retouches({ p, v, notify, load, fermer }) {
  const [texte, setTexte] = useState('');
  const [sources, setSources] = useState((p.sources || []).join('\n'));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && fermer();
    document.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, [fermer]);
  const envoyer = async () => {
    setBusy(true);
    try {
      await api.post(`/projets/${p.id}/lancer`, { baseUrl: location.origin, corrections: texte, sources: sources.split(/\s+/).filter(Boolean) });
      notify('Retouches envoyées : Karim repart dans une nouvelle session 🔧');
      fermer(); load();
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label={`Retouches pour ${p.client_nom}`} onClick={(e) => e.target === e.currentTarget && fermer()}
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div className="card stack" style={{ gap: 10, width: '100%', maxWidth: 620, maxHeight: '92vh', overflow: 'auto' }}>
        <div className="row between">
          <div><p className="eyebrow" style={{ margin: 0 }}>{p.ref} · retouches</p><b>{p.client_nom}</b></div>
          <button className="btn sm ghost" onClick={fermer} aria-label="Fermer">✕</button>
        </div>
        {(p.apercu_url || p.pr_url) && (
          <div className="small row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {p.apercu_url && <a href={adresseWeb(p.apercu_url)} target="_blank" rel="noreferrer">Tester l'aperçu ↗</a>}
            {p.pr_url && <a href={adresseWeb(p.pr_url)} target="_blank" rel="noreferrer">Voir le travail rendu sur GitHub ↗</a>}
          </div>
        )}
        <label className="small"><b>Ce que Karim doit changer</b></label>
        <textarea rows={8} autoFocus value={texte} onChange={(e) => setTexte(e.target.value)}
          placeholder={"Une retouche par ligne, le plus concret possible. Ex. :\n- Reprendre la carte et les prix du site actuel\n- Garder le logo et les photos des plats\n- Mettre le bouton Commander en vert"} />
        <label className="small"><b>Sites dont il peut s'inspirer</b> (une adresse par ligne) : Karim les lit à travers Le QG.</label>
        <textarea rows={3} value={sources} onChange={(e) => setSources(e.target.value)} placeholder="https://www.site-actuel-du-client.fr/" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
        <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="small">{v.config.pret ? 'Karim reprend la même branche : l\'aperçu se met à jour tout seul.' : "Karim n'est pas branché : fais d'abord l'étape « Branchement »."}</span>
          <div className="row">
            <button className="btn ghost" onClick={fermer}>Annuler</button>
            <button className="btn primary" disabled={busy || texte.trim().length < 5 || !v.config.pret} onClick={envoyer}>{busy ? <Spinner /> : 'Envoyer à Karim'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Projet({ p, v, notify, load }) {
  const [texte, setTexte] = useState(p.texte || '');
  const [edit, setEdit] = useState(false);
  const [retouches, setRetouches] = useState(false);
  const fermerRetouches = useCallback(() => setRetouches(false), []);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!edit) setTexte(p.texte || ''); }, [p.texte, edit]);
  const act = async (fn, msg) => { setBusy(true); try { const r = await fn(); if (msg) notify(typeof msg === 'function' ? msg(r) : msg); load(); } catch (e) { notify(e.message, true); } finally { setBusy(false); } };
  const session = (p.sessions || [])[0];
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between">
        <div>
          <p className="eyebrow">{p.ref} · {p.devis_numero || (p.type === 'demo' ? 'Démo, sans devis' : 'Sans devis')}</p>
          <b>{p.client_nom}</b> · {p.titre}
        </div>
        <Pill tone={TONE[p.statut]}>{v.statuts[p.statut]}</Pill>
      </div>
      {p.statut === 'brief' && <div className="small"><Spinner /> Karim écrit le cahier des charges…</div>}
      {p.texte && (
        edit ? (
          <>
            <textarea rows={16} value={texte} onChange={(e) => setTexte(e.target.value)} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }} />
            <div className="row"><button className="btn sm primary" disabled={busy} onClick={() => act(async () => { await api.patch(`/projets/${p.id}`, { texte }); setEdit(false); }, 'Cahier des charges enregistré')}>Enregistrer</button><button className="btn sm ghost" onClick={() => setEdit(false)}>Annuler</button></div>
          </>
        ) : (
          <details>
            <summary className="small" style={{ cursor: 'pointer' }}>Cahier des charges ({p.texte.length} caractères{p.appels_inclus?.length ? `, ${p.appels_inclus.length} appel${p.appels_inclus.length > 1 ? 's' : ''} client inclus` : ''})</summary>
            <pre className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>{p.texte}</pre>
            {['pret', 'a_relire'].includes(p.statut) && <button className="btn sm ghost" onClick={() => setEdit(true)}>Modifier</button>}
          </details>
        )
      )}
      {session && <div className="small">Dernière session : {dateFr(session.lance_le)} · <a href={adresseWeb(session.url)} target="_blank" rel="noreferrer">Regarder Karim travailler ↗</a></div>}
      {p.apercu_url && <div className="small"><a className="btn sm" href={adresseWeb(p.apercu_url)} target="_blank" rel="noreferrer">Tester le site ↗</a> <span style={{ opacity: 0.7 }}>aperçu Netlify, mis à jour à chaque retouche</span></div>}
      {p.pr_url && <div className="small">Travail rendu : <a className="lien-tel" href={adresseWeb(p.pr_url)} target="_blank" rel="noreferrer">{p.pr_url.replace('https://github.com/', '')} ↗</a>{p.resume ? ` · ${p.resume}` : ''}</div>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {p.statut === 'pret' && <button className="btn primary" disabled={busy || !v.config.pret} title={v.config.pret ? '' : "Branche d'abord Karim"} onClick={() => act(() => api.post(`/projets/${p.id}/lancer`, { baseUrl: location.origin }), 'Karim est lancé 🚀')}>Lancer Karim</button>}
        {p.statut === 'lance' && <button className="btn sm" disabled={busy} onClick={() => act(() => api.post(`/projets/${p.id}/statut`, { statut: 'a_relire' }), 'Projet à relire')}>Karim a fini : à relire</button>}
        {['a_relire', 'livre'].includes(p.statut) && <button className="btn" disabled={busy} onClick={() => setRetouches(true)}>Demander des retouches</button>}
        {p.statut === 'a_relire' && <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/projets/${p.id}/livrer`), (r) => (r.fait?.length ? `Livré : ${r.fait.join(', ')}` : 'Projet terminé'))}>{p.devis_id ? 'Livré au client' : p.type === 'demo' ? 'Maquette terminée' : 'Terminé'}</button>}
        {['brief', 'pret'].includes(p.statut) && <button className="btn sm ghost" disabled={busy} onClick={() => act(() => api.post(`/projets/${p.id}/brief`), 'Karim réécrit le cahier des charges')}>Réécrire le cahier des charges</button>}
        {!['livre', 'annule'].includes(p.statut) && <button className="btn sm ghost" disabled={busy} onClick={() => confirm('Annuler ce projet ?') && act(() => api.post(`/projets/${p.id}/statut`, { statut: 'annule' }), 'Projet annulé')}>Annuler</button>}
      </div>
      {retouches && <Retouches p={p} v={v} notify={notify} load={load} fermer={fermerRetouches} />}
    </div>
  );
}

export default function Projets({ notify }) {
  const [v, setV] = useState(null);
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/projets').then((r) => { setV(r); setErreur(null); }).catch(setErreur), []);
  useRafraichir(load, 15000);
  if (!v) return <Chargement erreur={erreur} onRetry={load} quoi="les projets" />;
  const karim = BY_ID.developpeur;
  const creer = async (id) => { try { await api.post('/projets', { devis_id: id }); notify('Projet créé : Karim écrit le cahier des charges'); load(); } catch (e) { notify(e.message, true); } };
  const actifs = v.projets.filter((p) => !['livre', 'annule'].includes(p.statut));
  const finis = v.projets.filter((p) => ['livre', 'annule'].includes(p.statut));
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row" style={{ gap: 14 }}>
        <div style={{ width: 64 }}><Chibi look={karim.look} /></div>
        <div>
          <h1 className="title">Les <em>projets</em></h1>
          <p className="subtitle" style={{ margin: 0 }}>Karim transforme chaque devis signé en cahier des charges, puis construit la solution dans une session Claude Code (sur ton abonnement Claude).</p>
        </div>
      </div>
      <Brancher v={v} notify={notify} load={load} />
      <Libre notify={notify} load={load} />
      {v.devisSansProjet.length > 0 && (
        <div className="notice info">
          Devis signés sans projet : {v.devisSansProjet.map((d) => <button key={d.id} className="btn sm" style={{ marginLeft: 8 }} onClick={() => creer(d.id)}>Créer le projet {d.numero}</button>)}
        </div>
      )}
      {!actifs.length && !finis.length ? <Empty>Aucun projet pour l'instant : dès qu'un devis est signé, Karim s'en occupe. Pour une maquette ou un travail sans devis, utilise « Projet libre ou démo ».</Empty> : null}
      {actifs.map((p) => <Projet key={p.id} p={p} v={v} notify={notify} load={load} />)}
      {finis.length > 0 && (
        <details>
          <summary className="small" style={{ cursor: 'pointer' }}>Projets livrés ou annulés ({finis.length})</summary>
          <div className="stack" style={{ gap: 12, marginTop: 12 }}>{finis.map((p) => <Projet key={p.id} p={p} v={v} notify={notify} load={load} />)}</div>
        </details>
      )}
    </div>
  );
}
