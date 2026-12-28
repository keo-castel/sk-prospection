// Marché : le travail de Malik. Besoins réels des prospects (calculés sur les audits) et prix du marché
// (recherche web + synthèse), avec des prix conseillés à appliquer au catalogue des devis.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Spinner, Empty, Pill, Chargement } from '../ui.jsx';
import Chibi from '../office/Chibi.jsx';
import { BY_ID } from '../office/team.js';
import { euro, dateFr } from '../gestion/format.js';
import { adresseWeb } from '../../../partage/liens.js';

const CATALOGUE = { 'site-vitrine': 'Site vitrine', 'site-devis': 'Formulaire de devis connecté', crm: 'Mise en place du CRM', automatisation: 'Automatisation sur mesure', maintenance: 'Maintenance (par mois)', 'crm-abonnement': 'CRM et automatisations (par mois)' };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

export default function Marche({ notify, go }) {
  const [m, setM] = useState(null);
  const [choix, setChoix] = useState(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/marche').then((r) => { setM(r); setErreur(null); setChoix((c) => c || new Set((r.recommandations || []).map((x) => x.catalogue))); }).catch(setErreur), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!m?.enCours) return undefined; const t = setInterval(load, 5000); return () => clearInterval(t); }, [m?.enCours, load]);

  if (!m) return <Chargement erreur={erreur} onRetry={load} quoi="le marché" />;
  const malik = BY_ID.analyste;
  const lancer = async () => {
    setBusy(true);
    try { const r = await api.post('/marche/etude'); notify(r.deja ? "L'étude est déjà en cours" : 'Malik lance l\'étude (une à deux minutes)'); load(); } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  const appliquer = async () => {
    try { const r = await api.post('/marche/appliquer', { ids: [...choix] }); notify(`${r.appliques} prix appliqué${r.appliques > 1 ? 's' : ''} au catalogue des devis`); } catch (e) { notify(e.message, true); }
  };
  const groupes = Object.values(m.besoinsReels || {});

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="row between">
        <div className="row" style={{ gap: 14 }}>
          <div style={{ width: 54 }}><Chibi look={malik.look} /></div>
          <div>
            <h1 className="title" style={{ margin: 0 }}>Le marché <em>selon Malik</em></h1>
            <p className="subtitle" style={{ margin: 0 }}>Ce dont tes prospects ont vraiment besoin, et à quel prix vendre tes solutions.</p>
          </div>
        </div>
        <div className="row">
          <div className="chips" title="Niveau de prix visé pour les prix conseillés">
            {Object.entries(m.positionnements || {}).map(([k, p]) => (
              <button key={k} className={`chip ${m.positionnement === k ? 'on' : ''}`} onClick={async () => { try { setM(await api.post('/marche/positionnement', { positionnement: k })); setChoix(null); notify(`Niveau de prix : ${p.label}`); } catch (e) { notify(e.message, true); } }}>{p.label}</button>
            ))}
          </div>
          {m.date && <span className="small">Étude du {dateFr(m.date)}</span>}
          <button className="btn primary" disabled={busy || m.enCours || !m.iaPrete} onClick={lancer}>{m.enCours ? <><Spinner /> Étude en cours…</> : m.date ? "Relancer l'étude" : "Lancer l'étude"}</button>
        </div>
      </div>
      {!m.iaPrete && <div className="notice">L'étude des prix a besoin de l'IA, qui n'est pas branchée. Les besoins réels ci-dessous, eux, sont calculés sans IA.</div>}

      <div className="card">
        <p className="eyebrow">Besoins réels de tes prospects</p>
        {!groupes.length ? <Empty>Pas encore de données : <a href="#hunt" onClick={(e) => { e.preventDefault(); go('hunt'); }}>lance une chasse</a>, Malik calculera les besoins à partir des sites analysés.</Empty> : (
          <div className="grid g2">
            {groupes.map((g) => (
              <div key={g.label} className="card raised">
                <div className="row between"><b>{g.label}</b><span className="small">{g.entreprises} entreprises · {g.sansSite} % sans site{g.contactes ? ` · ${g.tauxReponse} % de réponses` : ''}</span></div>
                <div className="stack" style={{ gap: 7, marginTop: 10 }}>
                  {g.besoins.slice(0, 6).map((b) => (
                    <div key={b.id}>
                      <div className="row between small" style={{ flexWrap: 'nowrap', alignItems: 'flex-end', marginBottom: 4 }}><span>{b.label}</span><span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b style={{ color: 'var(--cream)' }}>{b.part} %</b>{b.contactes ? ` · ${b.reponses} % répondent` : ''}</span></div>
                      <div className="bar"><div style={{ width: `${b.part}%`, background: b.offre === 'site' ? '#8fb3e6' : b.offre === 'crm' ? '#7fbf95' : '#e2b866' }} /></div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="small" style={{ marginTop: 10 }}>Couleurs : <span style={{ color: '#8fb3e6' }}>site web</span> · <span style={{ color: '#7fbf95' }}>CRM</span> · <span style={{ color: '#e2b866' }}>automatisations</span>. « Répondent » : part des prospects contactés sur ce besoin qui ont répondu.</p>
      </div>

      {!m.date ? (!m.enCours && <Empty>Malik n'a pas encore étudié les prix. Lance l'étude : il cherche les tarifs pratiqués en France et te propose une grille de prix.</Empty>) : (
        <>
          {m.resume && <div className="notice info">{m.resume}</div>}
          <div className="card">
            <p className="eyebrow">Prix pratiqués en France</p>
            <table className="t cartes-tel">
              <thead><tr><th>Offre</th><th>Bas</th><th>Milieu</th><th>Haut</th><th>À retenir</th></tr></thead>
              <tbody>{(m.offres || []).map((o) => (
                <tr key={o.offre}>
                  <td><b>{o.offre}</b><div className="small">{o.mode === 'mensuel' ? 'par mois' : 'une fois'}</div></td>
                  <td className="court" data-label="Bas">{euro(o.bas)}</td><td className="court" data-label="Milieu"><b>{euro(o.median)}</b></td><td className="court" data-label="Haut">{euro(o.haut)}</td>
                  <td className="small">{o.commentaire}{o.sources?.length ? <div style={{ marginTop: 4 }}>{o.sources.map(adresseWeb).filter(Boolean).slice(0, 3).map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" style={{ marginRight: 8 }}>{host(u)}</a>)}</div> : null}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="split">
            <div className="card">
              <p className="eyebrow">Prix conseillés pour ton catalogue · {(m.positionnements?.[m.positionnement]?.label || '').toLowerCase()}</p>
              <p className="small" style={{ marginTop: 0 }}>Jamais sous le prix du milieu ; ton offre se vend sur ce qu'elle rapporte (un chantier ou un mandat de plus rembourse le site).</p>
              <table className="t"><tbody>{(m.recommandations || []).map((r) => (
                <tr key={r.catalogue}>
                  <td style={{ width: 30 }}><input type="checkbox" aria-label={`Appliquer le prix : ${CATALOGUE[r.catalogue] || r.catalogue}`} checked={choix?.has(r.catalogue)} onChange={(e) => { const c = new Set(choix); if (e.target.checked) c.add(r.catalogue); else c.delete(r.catalogue); setChoix(c); }} /></td>
                  <td><b>{CATALOGUE[r.catalogue] || r.catalogue}</b><div className="small">{r.justification}</div></td>
                  <td style={{ whiteSpace: 'nowrap' }}><Pill tone="copper">{euro(r.prix)}</Pill></td>
                </tr>
              ))}</tbody></table>
              <button className="btn primary" style={{ marginTop: 12 }} disabled={!choix?.size} onClick={appliquer}>Appliquer au catalogue des devis</button>
            </div>
            <div className="card">
              <p className="eyebrow">Besoins et arguments par type de client</p>
              <div className="stack" style={{ gap: 10 }}>
                {(m.besoins || []).map((b, i) => (
                  <div key={i}><Pill>{b.segment}</Pill> <b>{b.besoin}</b><div className="small" style={{ marginTop: 3 }}>{b.argument}</div></div>
                ))}
              </div>
            </div>
          </div>
          {m.sources?.length > 0 && <p className="small">Sources consultées : {m.sources.slice(0, 12).map(host).join(' · ')}{m.sources.length > 12 ? '…' : ''}. Prix indicatifs relevés sur le web : à confronter à tes premiers devis.</p>}
        </>
      )}
    </div>
  );
}
