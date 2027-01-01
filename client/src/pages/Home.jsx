// Accueil : ce qu'il y a à faire maintenant, dans l'ordre. Ce qui attend quelqu'un d'abord, les chiffres ensuite.
import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtTime } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { noterVisite, resume } from '../absence.js';
import { Stat, Chargement, Technique } from '../ui.jsx';
import { quand, heure, telHref, agenda } from '../rdv.js';

const s = (n) => (n > 1 ? 's' : '');
const euros = (n) => (n ? `${Math.round(n).toLocaleString('fr-FR')} €` : '');

// Une ligne à faire : ce que c'est, et le bouton qui y mène.
function Ligne({ titre, sous, children }) {
  return <div className="faire-ligne"><div className="faire-texte"><b>{titre}</b>{sous ? <span className="small">{sous}</span> : null}</div><div className="row faire-actions">{children}</div></div>;
}
const Bloc = ({ titre, ton = '', children }) => <section className={`card faire ${ton}`}><h2 className="eyebrow">{titre}</h2>{children}</section>;

// Ce que le serveur sait de la journée. La tour le lit déjà : elle le passe à la page au lieu de le relire (actif : false).
export function useAccueil(setNbAppels, actif = true) {
  const [v, setV] = useState(null);
  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => { if (!actif) return; const d = noterVisite(); api.get(`/accueil${d ? `?depuis=${d}` : ''}`).then((r) => { setV(r); setErreur(null); }).catch(setErreur); }, [actif]);
  useRafraichir(load, 120000);
  useEffect(() => { if (v) setNbAppels?.(v.appels.total); }, [v, setNbAppels]);
  return { v, erreur, load };
}

export default function Home({ status, go, setNbAppels, accueil = null }) {
  const lu = useAccueil(setNbAppels, !accueil);
  const { v, erreur, load } = accueil || lu;
  if (!status) return <Chargement erreur={erreur} onRetry={load} quoi="l'accueil" />;
  const st = status.stats;
  const ap = status.autopilot;
  const gestion = (onglet) => { sessionStorage.setItem('gestion-sub', onglet); go('gestion'); };

  const brancher = [];
  if (!status.ai.configured) brancher.push(['Brancher l\'IA, pour des messages écrits pour chaque entreprise. Sans elle, le QG se sert de ses modèles.', 'settings', 'Variable ANTHROPIC_API_KEY (ou GEMINI_API_KEY), dans Netlify ou dans le fichier .env']);
  if (!ap.smtp) brancher.push(["Brancher la boîte d'envoi : sans elle, aucun e-mail ne part.", 'autopilot', "Variables SMTP_HOST, SMTP_USER et SMTP_PASS (mot de passe d'application)"]);
  if (!ap.imap && ap.smtp) brancher.push(['Brancher la lecture des réponses : les relances s\'arrêtent alors toutes seules quand quelqu\'un répond.', 'autopilot', 'Variable IMAP_HOST']);
  if (!status.search.configured) brancher.push(['Brancher la recherche web (gratuite), pour retrouver les sites et les profils LinkedIn des dirigeants.', 'settings', 'Variable TAVILY_API_KEY']);
  if (ap.smtp && !ap.running) brancher.push(["Démarrer l'autopilote : les messages approuvés partiront seuls, aux heures de bureau.", 'autopilot']);

  // Rappels et RDV du jour : un RDV n'est pas répété dans la liste des appels.
  const jour = v ? [...v.rdv.map((x) => ({ ...x, le: x.rdv_le, rdv: true })), ...v.rappels.map((x) => ({ ...x, le: x.rappel_le }))].sort((a, b) => a.le.localeCompare(b.le)) : [];
  const nDevis = v ? v.devis.aEnvoyer.length + v.factures.aEmettre.length + v.factures.enRetard.length : 0;
  const rien = v && !v.reponses.length && !jour.length && !v.appels.total && !st.aValider && !v.questions && !nDevis;

  return (
    <div className="stack accueil">
      <div>
        <h1 className="title" style={{ margin: 0 }}>À faire <em>maintenant</em></h1>
        {v?.absence && resume(v.absence) && <p className="subtitle" style={{ margin: '8px 0 0' }}>{resume(v.absence)}</p>}
      </div>

      {!v ? <Chargement erreur={erreur} onRetry={load} quoi="ce qu'il y a à faire" /> : (
        <>
          {rien && <section className="card faire"><b>Rien ne t'attend.</b><p className="small" style={{ margin: '4px 0 12px' }}>{ap.running ? "L'autopilote continue d'envoyer les messages prêts aux heures de bureau." : "L'autopilote est arrêté : rien ne part tout seul."}</p><button className="btn" onClick={() => go('hunt')}>Chercher d'autres entreprises</button></section>}

          {v.reponses.length > 0 && (
            <Bloc titre={v.nbReponses > 1 ? `${v.nbReponses} réponses attendent` : 'Une réponse attend'} ton="chaud">
              {v.reponses.map((x) => (
                <Ligne key={x.id} titre={x.nom} sous={<>{x.date ? `${fmtTime(x.date)} : ` : ''}{x.extrait ? `« ${x.extrait} »` : 'a répondu'}</>}>
                  {x.telephone && <button className={`btn ${x.rappel ? 'primary' : ''}`} onClick={() => go('calls', x.id)}>Appeler</button>}
                  {!x.rappel && <button className="btn primary" onClick={() => go('tracker', x.id)}>Répondre</button>}
                </Ligne>
              ))}
              {v.nbReponses > v.reponses.length && <button className="btn ghost" onClick={() => go('tracker')}>{v.nbReponses - v.reponses.length > 1 ? `Voir les ${v.nbReponses - v.reponses.length} autres` : "Voir l'autre"}</button>}
            </Bloc>
          )}

          {jour.length > 0 && (
            <Bloc titre="Rappels et RDV du jour">
              {jour.map((x) => (
                <Ligne key={`${x.id}${x.rdv ? 'r' : ''}`} titre={x.nom} sous={x.rdv ? `RDV à ${heure(x.le)}${x.ville ? `, ${x.ville}` : ''}` : x.du ? `À rappeler maintenant (prévu ${quand(x.le)})` : `À rappeler à ${heure(x.le)}`}>
                  {x.rdv && <a className="btn ghost" href={agenda(x)} target="_blank" rel="noreferrer">Agenda</a>}
                  {x.rdv ? x.telephone && <a className="btn" href={telHref(x.telephone)}>Appeler</a> : <button className="btn" onClick={() => go('calls', x.id)}>Appeler</button>}
                </Ligne>
              ))}
            </Bloc>
          )}

          {v.appels.total > 0 && (
            <Bloc titre="Appels">
              <Ligne titre={`${v.appels.total} entreprise${s(v.appels.total)} à appeler`} sous={`La première : ${v.appels.premier.nom}. ${v.appels.premier.motif}.`}><button className="btn primary" onClick={() => go('calls')}>Commencer</button></Ligne>
            </Bloc>
          )}

          {(st.aValider > 0 || v.questions > 0) && (
            <Bloc titre="À valider">
              {st.aValider > 0 && <Ligne titre={`${st.aValider} message${s(st.aValider)} à relire`} sous="Le contrôle a un doute : corrige, approuve ou écarte."><button className="btn" onClick={() => go('review')}>Relire</button></Ligne>}
              {v.questions > 0 && <Ligne titre={`${v.questions} question${s(v.questions)} d'Inès`} sous="Elle attend ton choix pour continuer."><button className="btn" onClick={() => go('ines')}>Répondre</button></Ligne>}
            </Bloc>
          )}

          {nDevis > 0 && (
            <Bloc titre="Devis et factures">
              {v.factures.enRetard.map((d) => <Ligne key={d.id} titre={`Facture en retard : ${d.client || d.numero}`} sous={[euros(d.montant), d.numero].filter(Boolean).join(' · ')}><button className="btn" onClick={() => gestion('factures')}>Voir</button></Ligne>)}
              {v.devis.aEnvoyer.map((d) => <Ligne key={d.id} titre={`Devis à envoyer : ${d.client || 'sans client'}`} sous={[euros(d.montant), 'brouillon'].filter(Boolean).join(' · ')}><button className="btn" onClick={() => gestion('devis')}>Voir</button></Ligne>)}
              {v.factures.aEmettre.map((d) => <Ligne key={d.id} titre={`Facture à envoyer : ${d.client || 'sans client'}`} sous={[euros(d.montant), 'brouillon'].filter(Boolean).join(' · ')}><button className="btn" onClick={() => gestion('factures')}>Voir</button></Ligne>)}
            </Bloc>
          )}

          {(v.rdvAVenir.length > 0 || v.devis.enAttente.length > 0) && (
            <Bloc titre="Bientôt">
              {v.rdvAVenir.map((x) => <Ligne key={x.id} titre={x.nom} sous={`RDV ${quand(x.rdv_le)}`}><a className="btn ghost" href={agenda(x)} target="_blank" rel="noreferrer">Agenda</a><button className="btn ghost" onClick={() => go('tracker', x.id)}>Voir la fiche</button></Ligne>)}
              {v.devis.enAttente.map((d) => <Ligne key={d.id} titre={`Devis ${d.numero || ''} : ${d.client}`} sous={[euros(d.montant), 'en attente de signature'].filter(Boolean).join(' · ')}><button className="btn ghost" onClick={() => gestion('devis')}>Voir</button></Ligne>)}
            </Bloc>
          )}
        </>
      )}

      {brancher.length > 0 && (
        <Bloc titre="Pour bien démarrer">
          {brancher.map(([t, page, detail]) => <div key={t} className="faire-ligne"><div className="faire-texte"><span>{t}</span>{detail && <Technique>{detail}</Technique>}</div><button className="btn" onClick={() => go(page)}>Ouvrir</button></div>)}
        </Bloc>
      )}

      <h2 className="eyebrow" style={{ margin: '10px 0 0' }}>Où on en est</h2>
      <div className="grid g4">
        <Stat label="Entreprises trouvées" value={st.total} />
        <Stat label="Ont reçu un e-mail" value={st.envoyes} tone="copper" />
        <Stat label="Ont répondu" value={st.repondus} tone="green" />
        <Stat label="RDV, devis ou signés" value={st.rdv} tone="green" />
      </div>
      <section className="card">
        <Ligne titre={ap.running ? (ap.dryRun ? "L'autopilote tourne, en mode test" : "L'autopilote tourne") : "L'autopilote est arrêté"}
          sous={`${ap.premiersToday ?? ap.sentToday} nouveaux e-mails sur ${ap.emailCap} aujourd'hui, ${ap.relancesToday ?? 0} relance${s(ap.relancesToday ?? 0)}${ap.inWindow ? '' : ', hors heures de bureau'}. ${st.approuves} message${s(st.approuves)} prêt${s(st.approuves)} à partir.`}>
          <button className="btn" onClick={() => go('autopilot')}>Voir</button>
        </Ligne>
        <Ligne titre={`LinkedIn : ${st.linkedinInvitesAujourdhui} invitation${s(st.linkedinInvitesAujourdhui)} envoyée${s(st.linkedinInvitesAujourdhui)} aujourd'hui`} sous={st.linkedinAInviter ? `${st.linkedinAInviter} prête${s(st.linkedinAInviter)} : copier, coller, envoyer.` : 'Aucune invitation prête.'}><button className="btn" onClick={() => go('linkedin')}>Voir</button></Ligne>
      </section>
    </div>
  );
}
