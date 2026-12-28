import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Empty, ScorePill, Chargement, copy, linkedinSearchUrl } from '../ui.jsx';
import { lienLinkedin, profilLinkedin } from '../../../partage/liens.js';

// Pourquoi ce profil passe en premier (voir server/linkedin.js).
const RANG = { 0: 'A déjà reçu notre e-mail', 1: 'Dans la liste « À appeler »', 2: 'Message en attente d\'envoi', 3: 'Joignable seulement par LinkedIn' };

// LinkedIn en semi-automatique : l'outil prépare, tu cliques. Aucun robot ne touche à ton compte.
export default function LinkedIn({ rules, notify, refresh }) {
  const [data, setData] = useState(null);
  const [urls, setUrls] = useState({});

  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/linkedin').then((r) => { setData(r); setErreur(null); }).catch(setErreur), []);
  useEffect(() => { load(); }, [load]);

  const mark = async (p, statut, extra = {}) => {
    try {
      await api.post(`/prospects/${p.id}/linkedin`, { statut, ...extra });
      load();
      refresh();
    } catch (err) {
      notify(err.message, true);
    }
  };

  // Seule une vraie page LinkedIn s'ouvre (l'adresse a pu être lue sur le site de l'entreprise).
  const ouvrir = (p) => {
    const lien = lienLinkedin(p.linkedin_url);
    if (lien) window.open(lien, '_blank', 'noopener'); else notify("L'adresse enregistrée n'est pas une page LinkedIn : cherche le profil à la main", true);
  };
  const invite = (p) => {
    copy(p.linkedin_note, notify, 'Note copiée : colle-la dans « Ajouter une note »');
    ouvrir(p);
  };

  if (!data) return <Chargement erreur={erreur} onRetry={load} quoi="LinkedIn" />;
  const today = new Date().toISOString().slice(0, 10);
  const doneToday = data.invites.filter((p) => (p.linkedin_invite_at || '').startsWith(today)).length;
  const left = Math.max(0, data.objectif - doneToday);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">LinkedIn <em>du jour</em></h1>
        <p className="subtitle">
          LinkedIn interdit les robots et restreint les comptes qui en utilisent : ici, l'outil trouve le profil du dirigeant et rédige tout,
          et c'est toi qui envoies. « Inviter » copie la note et ouvre le profil : <b>Se connecter → Ajouter une note → coller → Envoyer</b>, puis « Invitation envoyée ».
          Objectif : {data.objectif} par jour (rester sous 100 par semaine).
        </p>
        <p className="subtitle small">
          Avant d'inviter, regarde le profil : une vraie photo, le bon poste dans la bonne entreprise, au moins une cinquantaine de relations.
          Sinon, « Mauvais profil ou inactif ». En compte gratuit, garde les invitations avec note (3 par mois) pour les profils actifs ;
          pour les autres, « Envoyer sans note ».
        </p>
      </div>

      <div className="notice info">{doneToday} invitation{doneToday > 1 ? 's' : ''} envoyée{doneToday > 1 ? 's' : ''} aujourd'hui · {left > 0 ? `encore ${left} pour l'objectif` : 'objectif atteint, à demain'}.</div>

      <div className="card">
        <p className="eyebrow">À inviter ({data.aInviter.length})</p>
        {!data.aInviter.length ? <Empty>Aucun profil en attente. Les profils sont cherchés pendant la chasse, si la recherche web est branchée ; tu peux aussi en coller plus bas.</Empty> : (
          <table className="t cartes-tel">
            <thead><tr><th>Dirigeant</th><th>Entreprise et activité</th><th>Note d'invitation</th><th /></tr></thead>
            <tbody>
              {data.aInviter.slice(0, Math.max(left, 5)).map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}` : 'Dirigeant inconnu'}</b><div className="small">{p.dirigeant?.qualite}</div>
                    {RANG[p.linkedin_rang] && <div className="small faint">{RANG[p.linkedin_rang]}</div>}
                    {p.linkedin_douteux && <div className="small" style={{ color: 'var(--amber, #b7791f)' }} title="Le nom du dirigeant n'apparaît pas dans l'adresse du profil">Profil à vérifier avant d'inviter</div>}
                  </td>
                  <td style={{ maxWidth: 360 }}>
                    <b>{p.nom}</b><div className="small">{p.ville} · <ScorePill score={p.score} temperature={p.temperature} /></div>
                    {p.activite && <div className="small" style={{ marginTop: 4 }}>{p.activite}</div>}
                    {(p.linkedin_signaux || []).map((x) => <div key={x} className="small" style={{ color: 'var(--green, #2f855a)' }}>✓ {x}</div>)}
                  </td>
                  <td className="small" style={{ maxWidth: 420 }}>{p.linkedin_note}</td>
                  <td>
                    <div className="stack" style={{ gap: 6 }}>
                      <button className="btn sm primary" onClick={() => invite(p)}>Inviter</button>
                      <button className="btn sm green" onClick={() => mark(p, 'invite')}>Invitation envoyée</button>
                      <button className="btn sm ghost" onClick={() => mark(p, 'introuvable')}>Mauvais profil ou inactif</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <p className="eyebrow">Invitations en attente ({data.invites.length})</p>
        <p className="small">Quand l'invitation est acceptée, passe-la en « Connecté » : le message de suivi apparaît ci-dessous.</p>
        <div className="chips" style={{ marginTop: 8 }}>
          {data.invites.map((p) => (
            <button key={p.id} className="chip" onClick={() => mark(p, 'connecte')} title="Marquer comme connecté">✓ {p.dirigeant?.prenom} {p.dirigeant?.nom} · {p.nom}</button>
          ))}
        </div>
      </div>

      <div className="card">
        <p className="eyebrow">Connectés : message à envoyer ({data.connectes.length})</p>
        {!data.connectes.length ? <p className="small">Personne pour l'instant.</p> : data.connectes.map((p) => (
          <div key={p.id} className="mail" style={{ marginBottom: 10 }}>
            <div className="row between"><b>{p.dirigeant?.prenom} {p.dirigeant?.nom} · {p.nom}</b>
              <div className="row">
                <button className="btn sm primary" onClick={() => { copy(p.linkedin_message, notify, 'Message copié'); ouvrir(p); }}>Copier et ouvrir</button>
                <button className="btn sm green" onClick={() => mark(p, 'message')}>Envoyé</button>
                <button className="btn sm" onClick={() => mark(p, 'repondu')}>A répondu</button>
              </div>
            </div>
            <div className="pre small" style={{ marginTop: 8 }}>{p.linkedin_message}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <p className="eyebrow">Dirigeants sans profil trouvé ({data.sansProfil.length})</p>
        <p className="small">Recherche à la main, colle l'adresse du profil : il passe dans la file « À inviter ».</p>
        <table className="t cartes-tel" style={{ marginTop: 8 }}>
          <tbody>
            {data.sansProfil.slice(0, 20).map((p) => (
              <tr key={p.id}>
                <td><b>{p.dirigeant.prenom} {p.dirigeant.nom}</b> · {p.nom}<div className="small">{p.ville}</div></td>
                <td><a className="btn sm" href={linkedinSearchUrl(p)} target="_blank" rel="noreferrer">Chercher</a></td>
                <td style={{ width: '45%' }}>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <input placeholder="https://www.linkedin.com/in/…" value={urls[p.id] || ''} onChange={(e) => setUrls({ ...urls, [p.id]: e.target.value })} />
                    <button className="btn sm" disabled={!profilLinkedin(urls[p.id])} onClick={() => mark(p, null, { url: urls[p.id] })}>OK</button>
                    <button className="btn sm ghost" onClick={() => mark(p, 'introuvable')}>✕</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
