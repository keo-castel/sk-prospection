// Inès, la superviseure : vos questions en attente (réponse en un clic), ce qu'elle a fait seule, ses réglages.
import React, { useCallback, useState } from 'react';
import { api, fmtTime } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Spinner, Empty, Pill } from '../ui.jsx';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';

const TYPES = { message: 'Message à valider', reponse: 'Réponse de prospect', envoi: 'Envoi à vérifier', devis: 'Devis sans réponse', acompte: "Facture d'acompte", retard: 'Paiement en retard', facture: 'Facture à envoyer', seuil: 'Seuil à surveiller', urssaf: 'Déclaration Urssaf', projet: 'Projet à lancer', projet_fin: 'Session de Karim', projet_relu: 'Projet à relire' };

// Questions qui parlent d'une entreprise : sa fiche s'ouvre à côté, pour décider en connaissance de cause.
const AVEC_FICHE = ['message', 'reponse', 'envoi'];

function Question({ q, notify, onDone, go }) {
  const [texte, setTexte] = useState(q.texte || '');
  const [objet, setObjet] = useState(q.objet || '');
  const [busy, setBusy] = useState(null);
  const answer = async (choix) => {
    setBusy(choix);
    try {
      const r = await api.post(`/ines/questions/${q.id}`, { choix, texte, objet, baseUrl: location.origin });
      notify(r.resultat || 'C\'est noté');
      onDone();
    } catch (e) { notify(e.message, true); } finally { setBusy(null); }
  };
  // Relance d'impayé : le texte est proposé, à relire (rien ne part au client sans un clic après le premier rappel).
  const relance = q.type === 'retard' && !!q.texte;
  const editable = relance || q.type === 'message' || q.type === 'reponse' || q.type === 'projet_relu';
  return (
    <div className={`card ines-q ${q.urgence === 'haute' ? 'urgent' : ''}`}>
      <div className="row between">
        <div className="row"><Pill tone={q.urgence === 'haute' ? 'red' : 'copper'}>{TYPES[q.type] || q.type}</Pill><span className="small">{fmtTime(q.created_at)}</span></div>
      </div>
      <h3 className="h3" style={{ margin: '10px 0 6px' }}>{q.titre}</h3>
      {q.detail && <p className="small" style={{ lineHeight: 1.6, margin: '0 0 10px', whiteSpace: 'pre-line' }}>{q.detail}</p>}
      {editable && (
        <div className="stack" style={{ gap: 8 }}>
          {objet && <input value={objet} onChange={(e) => setObjet(e.target.value)} />}
          <textarea rows={q.type === 'reponse' ? 6 : q.type === 'projet_relu' ? 4 : relance ? 12 : 10} value={texte} onChange={(e) => setTexte(e.target.value)} placeholder={q.type === 'reponse' ? 'Écris ta réponse (Inès n\'a pas pu en proposer une)' : q.type === 'projet_relu' ? 'Corrections à demander à Karim (seulement si tu choisis « corriger »)' : ''} />
        </div>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        {q.options.map((o) => <button key={o.id} className={`btn ${o.tone || ''}`} disabled={!!busy} onClick={() => answer(o.id)}>{busy === o.id ? <Spinner /> : null}{o.label}</button>)}
        {AVEC_FICHE.includes(q.type) && q.ref && <button className="btn ghost" onClick={() => go('tracker', q.ref)}>Voir la fiche</button>}
      </div>
    </div>
  );
}

export default function Ines({ notify, refresh, go }) {
  const [v, setV] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get('/ines').then(setV).catch((e) => notify(e.message, true)), [notify]);
  useRafraichir(load, 20000);
  if (!v) return <Spinner />;
  const ines = BY_ID.superviseur;
  const ronde = async () => {
    setBusy(true);
    try { const r = await api.post('/ines/ronde'); notify(`Ronde faite : ${r.revus} message(s) relu(s), ${r.questions} question(s) en attente`); load(); refresh?.(); } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  const setR = async (patch) => { try { await api.patch('/ines/reglages', patch); load(); } catch (e) { notify(e.message, true); } };
  const r = v.reglages;
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row between">
        <div className="row" style={{ gap: 14 }}>
          <div style={{ width: 56 }}><Chibi look={ines.look} /></div>
          <div>
            <h1 className="title" style={{ margin: 0 }}>Inès, <em>ta superviseure</em></h1>
            <p className="subtitle" style={{ margin: 0 }}>Elle valide ce qui est sans risque à ta place, et te demande quand il y a un vrai choix à faire.</p>
          </div>
        </div>
        <button className="btn" disabled={busy} onClick={ronde}>{busy ? <Spinner /> : '🔎'} Faire le point maintenant</button>
      </div>
      {!v.ia && <div className="notice">Sans IA, Inès ne relit pas les messages elle-même : elle te les pose en question. Ajoute la clé Claude pour qu'elle les valide seule.</div>}

      <div className="stack">
        <p className="eyebrow" style={{ margin: 0 }}>Ses questions ({v.questions.length})</p>
        {!v.questions.length ? <Empty>Rien à te demander pour l'instant. Inès fait une ronde toutes les heures en journée.</Empty>
          : v.questions.map((q) => <Question go={go} key={q.id} q={q} notify={notify} onDone={() => { load(); refresh?.(); }} />)}
      </div>

      <div className="split">
        <div className="card">
          <p className="eyebrow">Ce qu'elle a fait pour toi</p>
          {!v.fait.length ? <p className="small">Rien encore.</p> : (
            <div className="log">{v.fait.map((f, i) => <div key={i}><time>{fmtTime(f.date)}</time>{f.action}{f.detail ? <span className="faint"> · {f.detail}</span> : null}</div>)}</div>
          )}
        </div>
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Ce qu'Inès peut faire seule</p>
          <label className="check"><input type="checkbox" checked={r.approuverMessages} onChange={(e) => setR({ approuverMessages: e.target.checked })} /> Relire et approuver les messages sans risque</label>
          <label className="check"><input type="checkbox" checked={r.corrigerMessages} onChange={(e) => setR({ corrigerMessages: e.target.checked })} /> Corriger une phrase douteuse avant d'approuver</label>
          <label className="check"><input type="checkbox" checked={!!r.deciderMessages} onChange={(e) => setR({ deciderMessages: e.target.checked })} /> Trancher seule sur les messages douteux, sans me demander : corriger le texte, passer au téléphone, ou écarter la fiche. Une adresse sur un autre domaine que le site est gardée si c'est visiblement la même entreprise (initiales, groupe)</label>
          <label className="check"><input type="checkbox" checked={r.classerRefus} onChange={(e) => setR({ classerRefus: e.target.checked })} /> Classer les « stop » et les « pas intéressé » (sans leur répondre)</label>
          <label className="check"><input type="checkbox" checked={!!r.lancerProjets} onChange={(e) => setR({ lancerProjets: e.target.checked })} /> Lancer Karim seule quand le cahier des charges est prêt et l'acompte payé</label>
          <label className="check"><input type="checkbox" checked={!!r.repondreSansMoi} onChange={(e) => setR({ repondreSansMoi: e.target.checked })} /> Répondre seule à un prospect intéressé ou qui pose une question, si je n'ai rien dit en 2 h (jamais si je lui ai déjà répondu)</label>
          <label className="check"><input type="checkbox" checked={!!r.telephoneSiAdresse} onChange={(e) => setR({ telephoneSiAdresse: e.target.checked })} /> Passer dans « À appeler » les fiches dont l'adresse n'est pas celle de l'entreprise</label>
          <label className="check"><input type="checkbox" checked={!!r.relancerDevis} onChange={(e) => setR({ relancerDevis: e.target.checked })} /> Relancer une fois un devis resté 5 jours sans signature</label>
          <label className="check"><input type="checkbox" checked={!!r.rappelerPaiements} onChange={(e) => setR({ rappelerPaiements: e.target.checked })} /> Envoyer le premier rappel d'une facture en retard</label>
          <label className="check"><input type="checkbox" checked={!!r.monterPlafond} onChange={(e) => setR({ monterPlafond: e.target.checked })} /> Ajuster chaque semaine le plafond d'e-mails (+5 jusqu'à 50 si presque rien ne revient en erreur)</label>
          <label className="check"><input type="checkbox" checked={r.notifierEmail} onChange={(e) => setR({ notifierEmail: e.target.checked })} /> M'écrire quand c'est urgent (prospect intéressé, réponse qu'elle va envoyer, paiement en retard)</label>
          <p className="small">Elle ne te demande que ce qui compte vraiment : répondre à une objection, relancer un devis une deuxième fois, émettre une facture, lancer ou livrer un projet (sauf réglage ci-dessus). Ses décisions sur les messages sont dans « Ce qu'elle a fait », dans « À appeler » et dans les fiches écartées.</p>
          {v.traitees.length > 0 && (
            <>
              <p className="eyebrow" style={{ margin: '8px 0 0' }}>Tes dernières réponses</p>
              <div className="log">{v.traitees.slice(0, 8).map((q) => <div key={q.id}><time>{fmtTime(q.reponse?.date)}</time>{q.reponse?.resultat || q.titre}</div>)}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
