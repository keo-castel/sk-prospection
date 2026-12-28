// À visiter : les entreprises autour de nous, ville par ville, avec l'itinéraire et le compte rendu en un geste.
// Pensée pour le téléphone, dans la rue : de gros boutons, l'adresse et la carte tout de suite.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Spinner, Empty, Pill, Field } from '../ui.jsx';
import { Lieu, Decommander } from '../Demande.jsx';

const quand = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const FAITS = { absent: 'Absent', interesse: 'Intéressé', rdv: 'RDV pris', pas_interesse: 'Pas intéressé', ferme: 'Fermé' };

function Fiche({ p, onNoter, go }) {
  const [mode, setMode] = useState(null); // 'interesse' | 'rdv' | 'non'
  const [f, setF] = useState({ telephone: p.telephone || '', email: p.email || '', date: '', notes: '', confirmer: true, lieu: 'sur_place' });
  const [busy, setBusy] = useState(false);
  const champ = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const envoyer = async (resultat, extra = {}) => { setBusy(true); try { await onNoter(p, { resultat, notes: f.notes, ...extra }); } finally { setBusy(false); } };
  const date = f.date ? new Date(f.date).toISOString() : null;
  const derniere = p.visites.at(-1);
  return (
    <article className="visite">
      <div className="visite-tete">
        <button className="visite-nom" onClick={() => go('tracker', p.id)}>{p.nom}</button>
        <span className="small">{[p.secteur, p.dirigeant, p.effectif].filter(Boolean).join(' · ')}</span>
        <span className="visite-adresse">{p.adresse}</span>
        <span className="row" style={{ gap: 6 }}>
          {p.sans_contact && <Pill tone="copper">Ni e-mail ni téléphone</Pill>}
          {derniere && <Pill>{FAITS[derniere.resultat]} le {new Date(derniere.date).toLocaleDateString('fr-FR')}</Pill>}
        </span>
        {p.domicile && <span className="small">Peut-être un domicile : pas de salarié, et pas de local qui reçoit du public. Appelle plutôt, si tu as un numéro.</span>}
      </div>
      <div className="visite-actions">
        <a className="btn visite-aller" href={p.carte} target="_blank" rel="noreferrer">Y aller</a>
        <button className={`btn ${mode === 'rdv' ? 'primary' : ''}`} aria-expanded={mode === 'rdv'} onClick={() => setMode(mode === 'rdv' ? null : 'rdv')}>RDV pris</button>
        <button className={`btn ${mode === 'interesse' ? 'primary' : ''}`} aria-expanded={mode === 'interesse'} onClick={() => setMode(mode === 'interesse' ? null : 'interesse')}>Intéressé</button>
        <button className="btn" disabled={busy} onClick={() => envoyer('absent')}>Absent</button>
        <button className={`btn ${mode === 'non' ? 'primary' : ''}`} aria-expanded={mode === 'non'} onClick={() => setMode(mode === 'non' ? null : 'non')}>Autre</button>
      </div>
      {(mode === 'rdv' || mode === 'interesse') && (
        <form className="visite-form" onSubmit={(e) => { e.preventDefault(); envoyer(mode, { telephone: f.telephone, email: f.email, ...(mode === 'rdv' ? { rdv_le: date, rdv_mode: f.lieu, confirmer: f.confirmer && !!f.email } : { rappel_le: date }) }); }}>
          <Field label="Téléphone"><input type="tel" inputMode="tel" autoComplete="off" required={mode === 'interesse'} placeholder="06 12 34 56 78" {...champ('telephone')} /></Field>
          <Field label="E-mail"><input type="email" inputMode="email" autoComplete="off" placeholder="Facultatif" {...champ('email')} /></Field>
          <Field label={mode === 'rdv' ? 'Date du RDV' : 'Rappeler le (sinon dans deux jours)'}><input type="datetime-local" required={mode === 'rdv'} {...champ('date')} /></Field>
          {mode === 'rdv' && <Lieu valeur={f.lieu} onChange={(lieu) => setF({ ...f, lieu })} />}
          <Field label="Ce qu'on s'est dit"><textarea rows={3} {...champ('notes')} /></Field>
          {mode === 'rdv' && f.email && <label className="row small"><input type="checkbox" checked={f.confirmer} onChange={(e) => setF({ ...f, confirmer: e.target.checked })} /> Envoyer la confirmation par e-mail</label>}
          <button className="btn primary" disabled={busy}>{mode === 'rdv' ? 'Noter le RDV' : 'Mettre dans « À appeler »'}</button>
        </form>
      )}
      {mode === 'non' && (
        <div className="visite-form">
          <Field label="Note (facultatif)"><textarea rows={2} {...champ('notes')} /></Field>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => envoyer('pas_interesse')}>Pas intéressé</button>
            <button className="btn" disabled={busy} onClick={() => envoyer('ferme')}>Plus rien à cette adresse</button>
          </div>
        </div>
      )}
    </article>
  );
}

export default function Visits({ notify, refresh, go }) {
  const [v, setV] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [depart, setDepart] = useState('');
  const [rayon, setRayon] = useState(20);
  const [saisie, setSaisie] = useState('');
  const [charge, setCharge] = useState(false);
  // Deux réglages changés vite : seule la réponse du dernier compte, même si une plus ancienne arrive après.
  const tour = useRef(0);
  const [annule, setAnnule] = useState(null); // visite annulée dont la confirmation de RDV était déjà partie
  const load = useCallback(async () => {
    const n = ++tour.current;
    setCharge(true);
    try {
      const x = await api.get(`/visites?rayon=${rayon}${depart ? `&depart=${depart}` : ''}`);
      if (n === tour.current) { setV(x); setErreur(null); }
    } catch (e) { if (n === tour.current) setErreur(e.message); } finally { if (n === tour.current) setCharge(false); }
  }, [depart, rayon]);
  useEffect(() => { load(); }, [load]);

  const noter = async (p, corps) => {
    try {
      const r = await api.post(`/prospects/${p.id}/visite`, corps);
      const msg = { absent: `${p.nom} : à refaire dans une semaine`, interesse: `${p.nom} : à rappeler ${r.rappel_le ? quand(r.rappel_le) : ''}`, rdv: `RDV noté avec ${p.nom}`, pas_interesse: `${p.nom} : noté, on n'insiste pas`, ferme: `${p.nom} : retiré des tournées` }[corps.resultat];
      notify(msg, false, { label: 'Annuler', run: async () => { try { const x = await api.post(`/prospects/${p.id}/visite/annuler`); setAnnule(x.rdv_a_decommander ? x : null); load(); refresh?.(); } catch (e) { notify(e.message, true); } } });
      await load(); refresh?.();
    } catch (e) { notify(e.message, true); }
  };
  if (erreur && !v) return <div className="notice row between"><span>{erreur}</span><button className="btn sm" onClick={load}>Réessayer</button></div>;
  if (!v) return <Spinner />;
  const cp = v.depart?.code_postal;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 className="title" style={{ margin: 0 }}>À <em>visiter</em></h1>
        <p className="subtitle" style={{ margin: 0 }}>Les entreprises autour de vous, surtout celles qu'on n'arrive pas à joindre autrement.</p>
      </div>
      <div className="card visite-reglages">
        <div className="chips" role="group" aria-label="Partir de">
          {v.bases.map((b) => <button key={b.code_postal} className={`chip ${cp === b.code_postal ? 'on' : ''}`} aria-pressed={cp === b.code_postal} onClick={() => setDepart(b.code_postal)}>{b.ville}</button>)}
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (/^\d{5}$/.test(saisie)) setDepart(saisie); else notify('Un code postal a cinq chiffres', true); }}>
            <input className="visite-cp" inputMode="numeric" maxLength={5} placeholder="Code postal" aria-label="Autre code postal" value={saisie} onChange={(e) => setSaisie(e.target.value.replace(/\D/g, ''))} /><button className="btn sm">OK</button>
          </form>
        </div>
        <div className="chips" role="group" aria-label="Rayon">
          {[10, 20, 40, 60].map((r) => <button key={r} className={`chip ${rayon === r ? 'on' : ''}`} aria-pressed={rayon === r} onClick={() => setRayon(r)}>{r} km</button>)}
          {charge && <Spinner />}
        </div>
      </div>
      <details className="card">
        <summary>Quoi dire en entrant</summary>
        <p>« Bonjour, je suis du coin, je travaille avec les entreprises de la région sur leur site internet et leurs demandes de devis. Je ne reste pas longtemps : aujourd'hui, vos nouveaux clients vous trouvent comment ? »</p>
        <p className="small">Écoute d'abord. Si la personne est occupée, demande un numéro et le bon moment pour rappeler. Pas de brochure laissée sans avoir parlé à quelqu'un.</p>
      </details>
      {erreur && <div className="notice row between" role="alert"><span>La liste n'a pas pu être mise à jour : {erreur}</span><button className="btn sm" onClick={load}>Réessayer</button></div>}
      {annule && <Decommander p={annule} notify={notify} onChange={() => setAnnule(null)} />}
      {v.panne && <div className="notice">{v.panne}</div>}
      {!v.panne && (v.a_situer > 0 || v.a_verifier > 0) && (
        <p className="small" style={{ margin: 0 }}>
          {v.a_situer > 0 && <>{v.a_situer > 1 ? `${v.a_situer} communes restent` : 'Une commune reste'} à placer sur la carte : rouvre la page pour compléter la liste. </>}
          {v.a_verifier > 0 && <>{v.a_verifier > 1 ? `${v.a_verifier} entreprises attendent` : 'Une entreprise attend'} la lecture du registre national (refuse-t-elle la prospection ?) : elles s'ajoutent le matin, au fil de l'entretien.</>}
        </p>
      )}
      {!v.panne && !v.total && <Empty>{cp ? `Personne à visiter à moins de ${v.rayon} km. Élargis le rayon, ou lance une chasse dans ce département.` : 'Ajoute ton adresse dans Clients › Réglages pour voir les entreprises proches, ou tape un code postal.'}</Empty>}
      {v.villes.map((c) => (
        <section key={`${c.code_postal}${c.ville}`}>
          <div className="row between" style={{ marginBottom: 10 }}>
            <div><h2 className="res-titre" style={{ margin: 0 }}>{c.ville}</h2><span className="small">{c.km ? `À ${c.km} km` : 'Sur place'} · {c.fiches.length} entreprise{c.fiches.length > 1 ? 's' : ''}</span></div>
            {c.itineraire && <a className="btn sm" href={c.itineraire} target="_blank" rel="noreferrer">Itinéraire ({c.arrets} arrêts)</a>}
          </div>
          <div className="visites">{c.fiches.map((p) => <Fiche key={p.id} p={p} onNoter={noter} go={go} />)}</div>
        </section>
      ))}
    </div>
  );
}
