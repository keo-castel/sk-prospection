// Barre du bas pendant les appels. Avant : « Appeler ». Dès qu'on a appuyé, elle demande ce que ça a donné : une touche
// et l'on passe au suivant. Sur ordinateur, tout reste visible sous la fiche.
import React, { useEffect, useRef, useState } from 'react';
import { adresseValide } from '../api.js';
import { Field, Spinner } from '../ui.jsx';
import { telHref, champ, dans, raccourcis, quand, agenda } from '../rdv.js';
import { Lieu } from '../Demande.jsx';

// Clavier ouvert : la barre remonte au-dessus au lieu de rester cachée derrière.
function useClavier(ref) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const f = () => ref.current?.style.setProperty('--clavier', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
    vv.addEventListener('resize', f); vv.addEventListener('scroll', f);
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); };
  }, [ref]);
}

export default function Barre({ p, brouillon, maj, mode, setMode, busy, rdvNote, onAppeler, onNoter, onNumero, onEmail, onPasser, onSuivant }) {
  const el = useRef(null);
  useClavier(el);
  const [date, setDate] = useState('');
  const [numero, setNumero] = useState('');
  const [lieu, setLieu] = useState(null);
  const mail = brouillon.mail || {};
  const adresse = mail.email ?? (p.bounce ? '' : p.email) ?? '';
  // Proposée d'office quand on a son adresse ; un RDV confirmé par écrit est bien plus souvent tenu.
  const [voulu, setConfirmer] = useState(null);
  const confirmer = voulu ?? !!adresse;
  const ouvrir = (m, d) => { setMode(mode === m ? null : m); if (d) setDate(champ(d)); };
  const vers = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };

  if (rdvNote) {
    return (
      <div className="appel-barre" ref={el} role="status">
        <p className="appel-question"><b>RDV noté avec {rdvNote.nom}</b><br />{quand(rdvNote.rdv_le)}</p>
        <div className="appel-ligne">
          <a className="btn" href={agenda(rdvNote)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a>
          <button type="button" className="btn primary" onClick={onSuivant}>Appeler le suivant</button>
        </div>
      </div>
    );
  }

  return (
    <div className={`appel-barre ${brouillon.appele || mode ? 'apres' : ''}`} ref={el}>
      <div className="appel-ligne appel-avant">
        <a className="btn primary appel-bouton" href={telHref(p.telephone)} onClick={onAppeler}>
          <span>{brouillon.appele ? 'Rappeler' : 'Appeler'}</span> <span className="appel-numero">{p.telephone}</span>
        </a>
        {!brouillon.appele && <button type="button" className="btn appel-noter" onClick={() => maj({ appele: true })}>Noter</button>}
        <button type="button" className="btn ghost" disabled={!!busy} onClick={onPasser}>Passer</button>
      </div>

      <div className="appel-apres">
        <textarea className="appel-saisie" rows={brouillon.notes?.length > 60 ? 3 : 1} value={brouillon.notes || ''} onChange={(e) => maj({ notes: e.target.value })} placeholder="Note : ce qu'il a dit, ce qu'il veut…" aria-label="Note sur l'appel" />
        {!mode && (
          <div className="appel-grille">
            <div className="appel-resultats">
              <button type="button" className="btn" disabled={!!busy} onClick={() => onNoter('injoignable')}>Pas joint</button>
              <button type="button" className="btn" disabled={!!busy} onClick={() => ouvrir('rappeler', dans(1, 10))}>À rappeler</button>
              <button type="button" className="btn green" disabled={!!busy} onClick={() => ouvrir('rdv', dans(2, 10))}>RDV pris</button>
              <button type="button" className="btn danger" disabled={!!busy} onClick={() => onNoter('pas_interesse')}>Pas intéressé</button>
            </div>
            <div className="appel-resultats petits">
              <button type="button" className="btn sm" disabled={!!busy} onClick={() => ouvrir('email')}>Il veut un e-mail</button>
              <button type="button" className="btn sm" disabled={!!busy} onClick={() => ouvrir('numero')}>Mauvais numéro</button>
            </div>
          </div>
        )}
        {mode === 'rappeler' && (
          <div className="stack appel-choix">
            <Retour titre="Le rappeler quand ?" onClick={() => setMode(null)} />
            <div className="chips">{raccourcis().map(([label, d]) => <button type="button" key={label} className="chip" onClick={() => onNoter('rappeler', { rappel_le: d.toISOString() })}>{label}</button>)}</div>
            <div className="appel-ligne"><input type="datetime-local" aria-label="Autre date et heure du rappel" value={date} onChange={(e) => setDate(e.target.value)} /><button type="button" className="btn primary" disabled={!vers(date)} onClick={() => onNoter('rappeler', { rappel_le: vers(date) })}>Noter</button></div>
          </div>
        )}
        {mode === 'rdv' && (
          <div className="stack appel-choix">
            <Retour titre="Le RDV, c'est quand ?" onClick={() => setMode(null)} />
            <input type="datetime-local" aria-label="Date et heure du RDV" value={date} onChange={(e) => setDate(e.target.value)} />
            <Lieu valeur={lieu} onChange={setLieu} />
            <label className="row appel-confirmer"><input type="checkbox" checked={confirmer} onChange={(e) => setConfirmer(e.target.checked)} /> <span>Lui confirmer par e-mail</span></label>
            {confirmer && <input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck="false" aria-label="Son adresse e-mail pour la confirmation" value={adresse} onChange={(e) => maj({ mail: { ...mail, email: e.target.value } })} placeholder="Son adresse e-mail" />}
            {confirmer && adresse.trim().length > 5 && !adresseValide(adresse) && <span className="small alerte">Adresse incomplète : il faut par exemple contact@entreprise.fr</span>}
            <button type="button" className="btn primary" disabled={!vers(date) || (confirmer && (!lieu || !adresseValide(adresse)))} onClick={() => onNoter('rdv', { rdv_le: vers(date), rdv_mode: lieu, confirmer, ...(confirmer ? { email: adresse.trim() } : {}) })}>Noter le RDV</button>
            <span className="small">{!confirmer ? 'Aucun e-mail ne partira.' : !lieu ? 'Choisis où se passe le RDV : c\'est écrit dans la confirmation.' : !adresseValide(adresse) ? 'Demande-lui son adresse, ou décoche la confirmation.' : 'La confirmation part dans cinq minutes, le temps d\'annuler si tu t\'es trompé. Un rappel part la veille.'}</span>
          </div>
        )}
        {mode === 'numero' && (
          <div className="stack appel-choix">
            <Retour titre="Ce n'est pas le bon numéro" onClick={() => setMode(null)} />
            <div className="appel-ligne"><input type="tel" inputMode="tel" aria-label="Le bon numéro, si tu l'as" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Le bon numéro, si tu l'as" /><button type="button" className="btn primary" disabled={!!busy} onClick={() => onNumero(numero.trim())}>{busy === 'numero' ? <Spinner /> : null}{numero.trim() ? 'Enregistrer' : "Je ne l'ai pas"}</button></div>
          </div>
        )}
        {mode === 'email' && (
          <div className="stack appel-choix">
            <Retour titre="Lui envoyer un e-mail maintenant" onClick={() => setMode(null)} />
            <input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck="false" aria-label="Son adresse e-mail, à faire épeler" value={adresse} onChange={(e) => maj({ mail: { ...mail, email: e.target.value } })} placeholder="Son adresse, à faire épeler" />
            {adresse.trim().length > 5 && !adresseValide(adresse) && <span className="small alerte">Adresse incomplète : il faut par exemple contact@entreprise.fr</span>}
            <details className="technique">
              <summary>Relire le message</summary>
              <div className="stack" style={{ marginTop: 8 }}>
                <Field label="Objet"><input value={mail.objet ?? p.suivi?.objet ?? ''} onChange={(e) => maj({ mail: { ...mail, objet: e.target.value } })} /></Field>
                <Field label="Message"><textarea rows={9} value={mail.message ?? p.suivi?.message ?? ''} onChange={(e) => maj({ mail: { ...mail, message: e.target.value } })} /></Field>
              </div>
            </details>
            <button type="button" className="btn primary" disabled={!!busy || !p.suivi || !adresseValide(adresse)} onClick={() => onEmail({ email: adresse.trim(), objet: mail.objet ?? p.suivi.objet, message: mail.message ?? p.suivi.message })}>{busy === 'email' ? <Spinner /> : null} Envoyer maintenant</button>
          </div>
        )}
      </div>
    </div>
  );
}

const Retour = ({ titre, onClick }) => <div className="row between" style={{ flexWrap: 'nowrap' }}><b>{titre}</b><button type="button" className="btn sm ghost" onClick={onClick}>Retour</button></div>;
