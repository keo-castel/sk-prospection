// Recettes de chaque micro-entreprise : livre des recettes (et son fichier), seuils à ne pas dépasser, déclaration Urssaf.
import React, { useEffect, useState } from 'react';
import { api, download } from '../api.js';
import { Empty, Pill, Spinner } from '../ui.jsx';
import { euro, dateFr, MODES_PAIEMENT } from './format.js';

const TON = { ok: 'green', proche: 'amber', depasse: 'red' };
const MOT = { ok: 'Tout va bien', proche: 'Seuil proche', depasse: 'Seuil dépassé' };

export default function Recettes({ notify, choose, open }) {
  const [personnes, setPersonnes] = useState(null);
  const [q, setQ] = useState({ prestataire: 'principal', annee: '' });
  const [livre, setLivre] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/gestion/dashboard').then((d) => setPersonnes(d.personnes)).catch((e) => notify(e.message, true)); }, [notify]);
  useEffect(() => { api.get(`/gestion/recettes?${new URLSearchParams(q)}`).then(setLivre).catch((e) => notify(e.message, true)); }, [q, notify]);
  const declare = async (cle, fait) => { setBusy(true); try { setPersonnes(await api.post('/gestion/urssaf', { cle, fait })); notify(fait ? 'Déclaration notée' : 'Rappel réactivé'); } catch (e) { notify(e.message, true); } finally { setBusy(false); } };
  const fichier = async () => { setBusy(true); try { await download(`/gestion/recettes.csv?${new URLSearchParams({ prestataire: livre.prestataire, annee: livre.annee })}`); } catch (e) { notify(e.message, true); } finally { setBusy(false); } };
  if (!personnes || !livre) return <Spinner />;
  return (
    <div className="stack">
      <div className={personnes.length > 1 ? 'grid g2' : ''}>{personnes.map((p) => <Personne key={p.id} p={p} busy={busy} declare={declare} choose={choose} />)}</div>
      <div className="card" style={{ margin: 0 }}>
        <div className="row between">
          <p className="eyebrow" style={{ margin: 0 }}>Livre des recettes</p>
          <button className="btn" disabled={busy || !livre.lignes.length} onClick={fichier}>Télécharger pour le comptable (CSV)</button>
        </div>
        <p className="small">Tout ce qui a été réellement encaissé, dans l'ordre des dates. À garder 10 ans.</p>
        <div className="row filtres">
          {livre.personnes.length > 1 && <div className="chips">{livre.personnes.map((p) => <button key={p.id} className={`chip ${livre.prestataire === p.id ? 'on' : ''}`} onClick={() => setQ({ ...q, prestataire: p.id })}>{p.nom}</button>)}</div>}
          <select aria-label="Année" value={livre.annee} onChange={(e) => setQ({ ...q, annee: e.target.value })}>{livre.annees.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        </div>
        {livre.sansMode > 0 && <div className="notice">{livre.sansMode} paiement{livre.sansMode > 1 ? 's' : ''} sans moyen de paiement (chèque, virement…) : ouvre la facture, touche « Paiement noté par erreur », puis « Marquer payée » en le précisant.</div>}
        {!livre.lignes.length ? <Empty>Aucun paiement reçu en {livre.annee}.</Empty> : (
          <table className="t cartes-tel">
            <thead><tr><th>Date</th><th>Facture</th><th>Client</th><th>Prestation</th><th>Moyen</th><th className="droite">Montant</th></tr></thead>
            <tbody>
              {livre.lignes.map((l) => (
                <tr key={l.id} className="click" onClick={() => open(l.id)}>
                  <td className="court">{dateFr(l.date)}</td><td className="court"><b>{l.reference}</b></td><td>{l.client}</td><td className="small">{l.nature}</td>
                  <td className="small court">{MODES_PAIEMENT[l.mode] || 'Non précisé'}</td><td className="court droite"><b>{euro(l.montant)}</b></td>
                </tr>
              ))}
              <tr className="total"><td colSpan={5}>Total {livre.annee}{livre.especes ? ` (dont espèces : ${euro(livre.especes)})` : ''}</td><td className="droite"><b>{euro(livre.total)}</b></td></tr>
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Personne({ p, busy, declare, choose }) {
  const d = p.declaration;
  return (
    <div className="card stack" style={{ margin: 0 }}>
      <div className="row between"><p className="eyebrow" style={{ margin: 0 }}>{p.nom}</p><b>{euro(p.encaisse)} encaissés en {p.annee}</b></div>
      {p.seuils.map((s) => (
        <div key={s.cle} className="seuil">
          <div className="row between"><span>{s.label}</span><Pill tone={TON[s.niveau]}>{MOT[s.niveau]}</Pill></div>
          <div className={`bar ${s.niveau}`} role="img" aria-label={`${s.pct} % du seuil`}><div style={{ width: `${Math.min(100, s.pct)}%` }} /></div>
          <p className="small">{s.pct} % de {euro(s.seuil)}{s.ramene ? ` (${euro(s.annuel)} pour une année entière, ramené à tes jours d'activité)` : ''} : {s.consequence}.</p>
        </div>
      ))}
      {p.seuils.some((s) => s.aConfirmer) && <p className="small" style={{ color: 'var(--amber)' }}>Montants {p.annee} à confirmer sur service-public.gouv.fr.</p>}
      {!p.debut && <p className="small">Première année ? <Lien onClick={() => choose('reglages')}>Indique la date de début d'activité</Lien> : les seuils sont plus bas la première année.</p>}
      <div className="encadre stack">
        {!p.periodicite ? <p className="small" style={{ margin: 0 }}>Rappel Urssaf éteint. <Lien onClick={() => choose('reglages')}>Choisis la périodicité</Lien> (chaque mois ou chaque trimestre) pour être prévenu.</p>
          : !d ? <p className="small" style={{ margin: 0 }}>Rien à déclarer pour l'instant : l'activité commence après la dernière période.</p> : (
            <>
              <span>{d.fait ? 'Déclaré' : 'À déclarer'} à l'Urssaf, {d.libelle} : <b>{euro(d.montant)}</b></span>
              <p className="small" style={{ margin: 0 }}>{d.fait ? `Noté le ${dateFr(d.fait)}.` : d.passee ? `La date limite était le ${dateFr(d.limite)}. Si c'est fait, note-le ici.` : `Avant le ${dateFr(d.limite)}, sur autoentrepreneur.urssaf.fr${d.montant === 0 ? ', même à zéro' : ''}.`}</p>
              <div className="row">{d.fait ? <button className="btn ghost" disabled={busy} onClick={() => declare(d.cle, false)}>Pas encore, en fait</button> : <button className="btn" disabled={busy} onClick={() => declare(d.cle, true)}>C'est déclaré</button>}</div>
            </>
          )}
        {p.enCours && <p className="small">Période en cours, {p.enCours.libelle} : {euro(p.enCours.montant)} encaissés jusqu'ici, à déclarer avant le {dateFr(p.enCours.limite)}.</p>}
      </div>
    </div>
  );
}
const Lien = ({ onClick, children }) => <a href="#gestion" onClick={(e) => { e.preventDefault(); onClick(); }}>{children}</a>;
