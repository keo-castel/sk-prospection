// Résultats : ce qui marche vraiment, de l'e-mail parti au devis signé. D'abord quoi faire, ensuite les chiffres.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Spinner, Stat, Empty } from '../ui.jsx';

const nb = (n) => new Intl.NumberFormat('fr-FR').format(n || 0);
const pct = (n) => `${String(n).replace('.', ',')} %`;
const jour = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const OUVRIR = { calls: 'Voir la liste d\'appels', hunt: 'Ouvrir la chasse', autopilot: 'Ouvrir l\'autopilote' };

// Une seule mesure, une seule couleur : la barre redit le taux écrit à côté. Pas de barre quand il y a trop peu d'envois.
function Taux({ valeur, max, assez, titre }) {
  if (!assez) return <span className="small">trop tôt</span>;
  return <span className="res-taux" title={titre}><span className="res-barre" aria-hidden="true"><i style={{ width: `${max ? (valeur / max) * 100 : 0}%` }} /></span><span className="res-pct">{pct(valeur)}</span></span>;
}

export default function Results({ notify, go }) {
  const [r, setR] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [critere, setCritere] = useState('secteur');
  const charger = useCallback(() => { setErreur(null); api.get('/resultats').then(setR).catch((e) => setErreur(e.message)); }, []);
  useEffect(() => { charger(); }, [charger]);
  const [envoi, setEnvoi] = useState(false);
  const raccourcir = async () => {
    setEnvoi(true);
    try { const x = await api.post('/file/raccourcir'); setR((v) => ({ ...v, longs: { ...v.longs, encours: true } })); notify(`${x.n > 1 ? `${x.n} messages sont` : 'Un message est'} en cours de réécriture : quelques minutes`); }
    catch (e) { notify(e.message, true); } finally { setEnvoi(false); }
  };
  if (erreur) return <div className="notice row between"><span>{erreur}</span><button className="btn sm" onClick={charger}>Réessayer</button></div>;
  if (!r) return <Spinner />;
  const c = r.criteres.find((x) => x.id === critere) || r.criteres[0];
  const max = Math.max(0, ...c.lignes.filter((l) => l.assez).map((l) => l.taux));
  const t = r.total;
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title" style={{ margin: 0 }}>Ce qui <em>marche</em></h1>
        <p className="subtitle" style={{ margin: 0 }}>De l'e-mail parti au devis signé, et quoi faire ensuite.</p>
      </div>

      {!t.partis && !r.appels.total && !r.demandes && !r.origines.length ? <Empty>Rien n'est encore parti : les résultats s'afficheront après les premiers envois.</Empty> : (
        <>
          {r.conseils.length > 0 && (
            <div className="card">
              <h2 className="res-titre">À faire en priorité</h2>
              <ol className="res-conseils">
                {r.conseils.map((x) => <li key={x.texte}><span>{x.texte}</span>{OUVRIR[x.page] && <button className="btn sm" onClick={() => go(x.page)}>{OUVRIR[x.page]}</button>}</li>)}
              </ol>
            </div>
          )}

          {(r.longs?.n > 0 || r.longs?.encours) && (
            <div className="card row between">
              <div style={{ flex: '1 1 320px' }}>
                <h2 className="res-titre" style={{ marginBottom: 4 }}>{r.longs.encours ? 'Réécriture en cours' : `${r.longs.n > 1 ? `${r.longs.n} messages en file sont trop longs` : 'Un message en file est trop long'}`}</h2>
                <p className="small" style={{ margin: 0 }}>{r.longs.encours ? "Yasmine raccourcit les messages en file. L'ancien texte reste si le nouveau n'est pas meilleur." : `Plus de 90 mots, écrits avant la consigne « court ». Yasmine peut les réécrire en 45 à 75 mots avant leur départ : environ ${r.longs.n < 50 ? 'cinquante centimes' : 'un euro'} d'IA. Ceux que tu as retouchés à la main ne bougent pas.`}</p>
              </div>
              {!r.longs.encours && <button className="btn primary" disabled={envoi} onClick={raccourcir}>Les raccourcir</button>}
            </div>
          )}

          <div className="res-etapes">
            <Stat label="Premiers e-mails partis" value={nb(t.partis)} />
            <Stat label={`Réponses (${pct(t.taux)})`} value={nb(t.reponses)} tone={t.reponses ? 'copper' : ''} />
            <Stat label="Aperçus ouverts" value={nb(t.ouverts)} />
            <Stat label="Demandes du site" value={nb(r.demandes)} />
            <Stat label="Appels passés" value={nb(r.appels.total)} />
            <Stat label="RDV pris" value={nb(t.rdv)} />
            <Stat label="Devis signés" value={nb(t.signes)} tone={t.signes ? 'green' : ''} />
          </div>

          {r.origines.length > 0 && (
            <div className="card">
              <h2 className="res-titre">D'où viennent les rendez-vous et les clients ?</h2>
              <table className="res-table">
                <thead><tr><th scope="col">Moyen</th><th scope="col">Contactés</th><th scope="col">RDV</th><th scope="col">Devis</th><th scope="col">Signés</th></tr></thead>
                <tbody>{r.origines.map((o) => <tr key={o.id}><th scope="row">{o.nom}</th><td>{o.id === 'autre' ? '' : nb(o.contactes)}</td><td>{nb(o.rdv)}</td><td>{nb(o.devis)}</td><td>{nb(o.signes)}</td></tr>)}</tbody>
              </table>
              <p className="small" style={{ margin: '12px 0 0' }}>Chaque rendez-vous est compté une fois, pour le dernier geste qui l'a obtenu : un e-mail suivi d'un appel qui décroche le RDV compte pour l'appel.</p>
            </div>
          )}

          <div className="card">
            <div className="row between" style={{ marginBottom: 14 }}>
              <h2 className="res-titre" style={{ margin: 0 }}>Qui répond le plus ?</h2>
              <div className="chips" role="group" aria-label="Comparer par">
                {r.criteres.map((x) => <button key={x.id} className={`chip ${x.id === c.id ? 'on' : ''}`} aria-pressed={x.id === c.id} onClick={() => setCritere(x.id)}>{x.label}</button>)}
              </div>
            </div>
            {c.lignes.length ? (
              <table className="res-table">
                <thead><tr><th scope="col">{c.label}</th><th scope="col">Partis</th><th scope="col">Réponses</th><th scope="col">Taux</th><th scope="col" className="res-plus">Aperçus ouverts</th><th scope="col" className="res-plus">Non distribués</th></tr></thead>
                <tbody>
                  {c.lignes.map((l) => (
                    <tr key={l.nom}>
                      <th scope="row">{l.nom}</th><td>{nb(l.partis)}</td><td>{nb(l.reponses)}</td>
                      <td><Taux valeur={l.taux} max={max} assez={l.assez} titre={l.assez ? `${l.reponses} réponses pour ${l.partis} e-mails` : `Il faut au moins ${r.mini} e-mails pour comparer`} /></td>
                      <td className="res-plus">{nb(l.ouverts)}</td><td className="res-plus">{nb(l.revenus)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="small">Les e-mails sont jugés cinq jours après leur envoi : reviens dans quelques jours.</p>}
            <p className="small" style={{ margin: '12px 0 0' }}>Les e-mails des cinq derniers jours ne comptent pas encore. « Trop tôt » : moins de {r.mini} e-mails, la comparaison ne voudrait rien dire.</p>
          </div>

          <div className="grid g2 res-deux">
            <div className="card">
              <h2 className="res-titre">Semaine par semaine</h2>
              <table className="res-table">
                <thead><tr><th scope="col">Semaine du</th><th scope="col">Partis</th><th scope="col">Réponses</th><th scope="col">Non distribués</th></tr></thead>
                <tbody>{r.semaines.map((s) => <tr key={s.lundi}><th scope="row">{jour(s.lundi)}</th><td>{nb(s.partis)}</td><td>{nb(s.reponses)}</td><td>{nb(s.revenus)}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="card">
              <h2 className="res-titre">Quand décroche-t-on ?</h2>
              {r.appels.total ? (
                <table className="res-table">
                  <thead><tr><th scope="col">Moment</th><th scope="col">Appels</th><th scope="col">Joints</th><th scope="col">RDV</th></tr></thead>
                  <tbody>{r.appels.creneaux.map((x) => <tr key={x.id}><th scope="row">{x.nom}</th><td>{nb(x.total)}</td><td>{nb(x.joints)}</td><td>{nb(x.rdv)}</td></tr>)}</tbody>
                </table>
              ) : <p className="small">Aucun appel noté pour l'instant. Après une vingtaine d'appels par moment de la journée, on saura quand les gens décrochent.</p>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
