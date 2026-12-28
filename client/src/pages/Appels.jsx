// Rendez-vous : avant, Hugo prépare un brief (qui, chiffres de Samir, offre adaptée, questions, objections) ;
// après, Mei retranscrit l'appel Google Meet et en tire ce que le client a demandé et accepté (Karim s'en sert).
import React, { useCallback, useState } from 'react';
import { api } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Spinner, Empty, Pill, Chargement, copy } from '../ui.jsx';
import { telHref, quand, agenda } from '../rdv.js';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';

const euros = (n) => (n == null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} M€` : `${Math.round(n / 1000)} k€`);
const liste = (l) => (l?.length ? <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>{l.map((x, i) => <li key={i}>{x}</li>)}</ul> : null);
const Face = ({ id }) => <span style={{ display: 'inline-block', width: 44, verticalAlign: 'middle' }}><Chibi look={BY_ID[id].look} /></span>;

function Brief({ p, notify, load }) {
  const b = p.brief_appel;
  const preparer = async () => { try { await api.post(`/prospects/${p.id}/brief-appel`); notify('Hugo prépare le rendez-vous'); load(); } catch (e) { notify(e.message, true); } };
  const texte = () => [
    `BRIEF D'APPEL · ${p.nom}`, `Objectif : ${b.objectif}`, b.en_bref, `Accroche : « ${b.accroche} »`,
    'Questions :', ...b.questions.map((q) => `- ${q}`), `Offre : ${b.offre}`,
    'Objections :', ...b.objections.map((o) => `- « ${o.objection} » → ${o.reponse}`), `Pour conclure : ${b.conclusion}`,
  ].join('\n');
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between">
        <div><b>{p.nom}</b>{p.ville ? ` · ${p.ville}` : ''} {p.telephone && <a className="lien-tel" href={telHref(p.telephone)}>{p.telephone}</a>}
          {p.statut === 'rdv' && p.rdv_le && <div className="small">RDV {quand(p.rdv_le)} · <a className="lien-tel" href={agenda(p)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a></div>}</div>
        <div className="row">
          <Pill tone={p.statut === 'rdv' ? 'copper' : ''}>{p.statut === 'rdv' ? 'Rendez-vous' : p.statut === 'devis' ? 'Devis en cours' : 'A répondu'}</Pill>
          {p.finances && <Pill title="Chiffres lus par Samir">{p.finances.ca != null ? `CA ${euros(p.finances.ca)} (${p.finances.annee})` : 'CA non publié'}</Pill>}
        </div>
      </div>
      {!b ? <div className="row"><button className="btn sm primary" onClick={preparer}>Préparer le rendez-vous</button></div> : (
        <details>
          <summary style={{ cursor: 'pointer' }}><b>Objectif :</b> {b.objectif}</summary>
          <div className="stack" style={{ gap: 8, marginTop: 8 }}>
            <p className="small" style={{ margin: 0 }}>{b.en_bref}</p>
            <div className="notice info small">Accroche : « {b.accroche} »</div>
            <div className="grid g2">
              <div><p className="eyebrow">Ce qu'on a vu</p>{liste(b.ce_quon_a_vu)}</div>
              <div><p className="eyebrow">Besoins probables</p>{liste(b.besoins_probables)}</div>
              <div><p className="eyebrow">Questions à poser</p>{liste(b.questions)}</div>
              <div><p className="eyebrow">Objections</p>{liste(b.objections.map((o) => `« ${o.objection} » → ${o.reponse}`))}</div>
            </div>
            <div><p className="eyebrow">Offre conseillée ({b.offre_adaptee?.label})</p><p className="small" style={{ margin: 0 }}>{b.offre}</p>
              {b.offre_adaptee?.alerte && <div className="notice small" style={{ marginTop: 6 }}>{b.offre_adaptee.alerte}</div>}</div>
            <div><p className="eyebrow">À éviter</p>{liste(b.a_eviter)}</div>
            <p className="small" style={{ margin: 0 }}><b>Pour conclure :</b> {b.conclusion}</p>
            <div className="row"><button className="btn sm" onClick={() => copy(texte(), notify, 'Préparation copiée')}>Copier</button><button className="btn sm ghost" onClick={preparer}>Refaire</button></div>
          </div>
        </details>
      )}
    </div>
  );
}

function Appel({ a, notify, load }) {
  const x = a.analyse;
  const act = async (fn, msg) => { try { const r = await fn(); notify(typeof msg === 'function' ? msg(r) : msg); load(); } catch (e) { notify(e.message, true); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between">
        <div><b>{a.titre}</b> · <span className="small">{new Date(a.date).toLocaleDateString('fr-FR')} · {a.source === 'audio' ? 'enregistrement' : 'transcription'}</span></div>
        {a.statut === 'a_analyser' ? <Pill><Spinner /> {a.source === 'audio' && !a.longueur ? 'Mei écoute' : 'Mei analyse'}</Pill> : a.statut === 'sans_ia' ? <Pill>Sans IA</Pill> : a.statut === 'erreur' ? <Pill>Erreur</Pill> : x?.accord?.accepte ? <Pill tone="green">Accord donné</Pill> : <Pill tone="copper">Pas encore d'accord</Pill>}
      </div>
      {a.statut === 'erreur' && <div className="notice small">{a.erreur}</div>}
      {a.statut === 'sans_ia' && <div className="notice small">Transcription enregistrée, mais il faut une IA (Gemini ou Claude) pour en tirer les décisions.</div>}
      {x && (
        <>
          <p className="small" style={{ margin: 0 }}>{x.resume}</p>
          {x.accord.accepte && <div className="notice info small"><b>Accord :</b> {x.accord.offre}{x.accord.prix ? ` · ${x.accord.prix}` : ''}{x.accord.delai ? ` · ${x.accord.delai}` : ''}{x.accord.citation ? <><br />« {x.accord.citation} »</> : null}{x.accord.conditions ? <><br />Conditions : {x.accord.conditions}</> : null}</div>}
          <div className="grid g2">
            <div><p className="eyebrow">Consignes pour Karim</p>{liste(x.consignes_dev)}</div>
            <div><p className="eyebrow">Décisions</p>{liste(x.decisions)}</div>
            {x.a_preciser.length > 0 && <div><p className="eyebrow">À faire confirmer</p>{liste(x.a_preciser)}</div>}
            <div><p className="eyebrow">Prochaines étapes</p>{liste(x.prochaines_etapes)}</div>
          </div>
        </>
      )}
      <div className="row">
        {x && a.client_id && <button className="btn sm" onClick={() => act(() => api.post(`/appels/${a.id}/projet`), (r) => (r.projet ? 'Ajouté au cahier des charges de Karim' : "Pas de projet en cours à compléter (ou déjà ajouté) : il sera repris à la création du projet"))}>Envoyer à Karim</button>}
        {a.statut !== 'a_analyser' && a.longueur > 0 && <button className="btn sm ghost" onClick={() => act(() => api.post(`/appels/${a.id}/analyser`), 'Mei relit la transcription')}>Réanalyser</button>}
        <button className="btn sm ghost" onClick={() => confirm('Supprimer cet appel ?') && act(() => api.del(`/appels/${a.id}`), 'Appel supprimé')}>Supprimer</button>
      </div>
    </div>
  );
}

function Nouveau({ v, notify, load }) {
  const [f, setF] = useState({ cible: '', titre: '', texte: '' });
  const [audio, setAudio] = useState(null);
  const [busy, setBusy] = useState(false);
  const fichier = async (file) => {
    if (!file) return;
    if (/^(audio|video)\//.test(file.type)) {
      if (!v.audio) return notify("Pour un fichier audio, il faut l'IA Gemini, qui n'est pas branchée. Colle plutôt la transcription Google Meet.", true);
      if (file.size > v.audioMax) return notify('Enregistrement trop lourd (4 Mo max) : colle la transcription Google Meet', true);
      const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(file); });
      setAudio({ data, mime: file.type, nom: file.name });
    } else {
      setF((x) => ({ ...x, texte: '' }));
      const t = await file.text();
      setF((x) => ({ ...x, texte: t.replace(/^WEBVTT.*$/m, '').replace(/^\d\d:\d\d[:.\d]* --> .*$/gm, '').replace(/\n{3,}/g, '\n\n').trim() }));
    }
  };
  const envoyer = async () => {
    const [type, id] = f.cible.split(':');
    setBusy(true);
    try {
      await api.post('/appels', { [type === 'c' ? 'client_id' : 'prospect_id']: id, titre: f.titre, texte: f.texte, audio });
      notify("Mei s'occupe de l'appel");
      setF({ cible: '', titre: '', texte: '' }); setAudio(null); load();
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <p className="eyebrow">Ajouter un rendez-vous passé</p>
      <p className="small" style={{ margin: 0, lineHeight: 1.6 }}>
        Fais tes rendez-vous sur Google Meet avec la transcription activée (Activités → Transcriptions, compte Google Workspace) et annonce l'enregistrement au client. Après l'appel, ouvre le document « Transcription » dans ton Drive, copie tout et colle-le ici (ou dépose le fichier texte, ou un enregistrement audio court).
      </p>
      <select aria-label="Avec qui était l'appel ?" value={f.cible} onChange={(e) => setF({ ...f, cible: e.target.value })}>
        <option value="">Avec qui ?</option>
        {v.clients?.length > 0 && <optgroup label="Clients">{v.clients.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nom}</option>)}</optgroup>}
        <optgroup label="Prospects">{v.aAppeler.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.nom}{p.ville ? ` (${p.ville})` : ''}</option>)}</optgroup>
      </select>
      <input placeholder="Titre (ex. Rendez-vous de cadrage)" value={f.titre} onChange={(e) => setF({ ...f, titre: e.target.value })} />
      {audio ? <div className="row small">🎙️ {audio.nom} <button className="btn sm ghost" onClick={() => setAudio(null)}>Retirer</button></div>
        : <textarea rows={8} placeholder="Colle ici la transcription Google Meet…" value={f.texte} onChange={(e) => setF({ ...f, texte: e.target.value })} />}
      <div className="row between">
        <input type="file" accept=".txt,.vtt,.sbv,.srt,.md,text/*,audio/*,video/mp4" onChange={(e) => fichier(e.target.files[0])} />
        <button className="btn primary" disabled={busy || !f.cible || (!audio && f.texte.trim().length < 80)} onClick={envoyer}>{busy ? <Spinner /> : 'Confier à Mei'}</button>
      </div>
    </div>
  );
}

export default function Appels({ notify }) {
  const [v, setV] = useState(null);
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => Promise.all([api.get('/appels'), api.get('/comptes')]).then(([a, c]) => { setV({ ...a, clients: c.clients }); setErreur(null); }).catch(setErreur), []);
  useRafraichir(load, 15000);
  if (!v) return <Chargement erreur={erreur} onRetry={load} quoi="les rendez-vous" />;
  const rdv = v.aAppeler.filter((p) => p.statut === 'rdv');
  const autres = v.aAppeler.filter((p) => p.statut !== 'rdv');
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Les <em>rendez-vous</em></h1>
        <p className="subtitle" style={{ margin: 0 }}>Avant : Hugo prépare chaque rendez-vous. Après : Mei lit la transcription Google Meet, et Karim développe ce que le client a demandé et accepté.</p>
      </div>
      {!v.ia.configured && <div className="notice">Sans IA, Hugo prépare des fiches types et Mei garde les transcriptions sans les analyser.</div>}
      <div className="stack" style={{ gap: 12 }}>
        <p className="eyebrow"><Face id="briefeur" /> Hugo · avant le rendez-vous</p>
        {!rdv.length && !autres.length ? <Empty>Aucun rendez-vous pour l'instant : les entreprises qui en prennent un arriveront ici, avec leur fiche de préparation.</Empty> : null}
        {rdv.map((p) => <Brief key={p.id} p={p} notify={notify} load={load} />)}
        {autres.length > 0 && <details><summary className="small" style={{ cursor: 'pointer' }}>Autres contacts en cours ({autres.length})</summary><div className="stack" style={{ gap: 10, marginTop: 10 }}>{autres.map((p) => <Brief key={p.id} p={p} notify={notify} load={load} />)}</div></details>}
      </div>
      <div className="stack" style={{ gap: 12 }}>
        <p className="eyebrow"><Face id="scribe" /> Mei · après le rendez-vous</p>
        <Nouveau v={v} notify={notify} load={load} />
        {v.appels.map((a) => <Appel key={a.id} a={a} notify={notify} load={load} />)}
      </div>
    </div>
  );
}
