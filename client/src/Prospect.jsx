// Fiche entreprise complète : identité, examen du site, besoins, coordonnées, aperçu privé, message et contrôle.
import React, { useEffect, useRef, useState } from 'react';
import { api, CANAL_LABELS, fmtDate, fmtTime, annulerStatut, adresseValide, lireAction } from './api.js';
import { telHref, smsHref, quand, agenda } from './rdv.js';
import { DemandeSite, Decommander } from './Demande.jsx';
import { Pill, StatutPill, ScorePill, Checks, Field, Spinner, copy, googleUrl, linkedinSearchUrl } from './ui.jsx';
import { adresseWeb, lienLinkedin } from '../../partage/liens.js';

// Adresse lue sur un site inconnu : cliquable seulement si c'est une vraie adresse web.
const Lien = ({ href, children }) => (href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>);
// D'où vient l'adresse : à dire si la personne le demande.
const ORIGINE_EMAIL = { site: 'lue sur son site', annuaire: 'liste publique', demande: 'donnée sur notre site', appel: 'donnée au téléphone', visite: 'donnée sur place', manuel: 'saisie à la main' };
const VISITES = { absent: 'absent', interesse: 'intéressé', rdv: 'RDV pris', pas_interesse: 'pas intéressé', ferme: 'plus rien à cette adresse' };
const yesNo = (v) => (v ? 'oui' : 'non');

export function CompanyCard({ p, rules, notify, onChange }) {
  const secteur = rules.SECTEURS.find((s) => s.id === p.secteur);
  const tels = [...new Set([p.telephone, ...(p.phones || [])])].filter((t) => t && !(p.phones_ko || []).includes(t));
  const [confirme, setConfirme] = useState(false);
  // « C'est bien son site » : tu as vérifié, le doute est levé (le message peut partir, les relances reprennent).
  const confirmerSite = async () => {
    setConfirme(true);
    try {
      const r = await api.post(`/prospects/${p.id}/site-ok`);
      notify?.(p.relance_suspendue ? 'Site confirmé : les relances reprennent' : 'Site confirmé');
      onChange?.(r);
    } catch (e) { notify?.(e.message, true); } finally { setConfirme(false); }
  };
  return (
    <div className="card">
      <div className="row between">
        <div>
          <p className="eyebrow">{secteur?.label || p.naf || 'Secteur inconnu'}</p>
          <h2 className="h3">{p.nom}</h2>
          <div className="small">
            {[p.raison_sociale !== p.nom ? p.raison_sociale : null, p.ville && `${p.ville} (${p.code_postal})`, p.effectif_label, p.siren && `SIREN ${p.siren}`].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="row">
          <StatutPill statut={p.statut} />
          <ScorePill score={p.score} temperature={p.temperature} />
          {p.canal && <Pill>{CANAL_LABELS[p.canal]}</Pill>}
        </div>
      </div>
      {(p.demande_site || p.rdv_a_decommander) && <div className="stack" style={{ marginTop: 12, gap: 8 }}><Decommander p={p} notify={notify} onChange={onChange} /><DemandeSite p={p} /></div>}
      {p.rdv_le && (p.statut === 'rdv' || (['devis', 'signe'].includes(p.statut) && new Date(p.rdv_le) > new Date())) && (
        <div className="notice ok row between" style={{ marginTop: 12 }}><span>RDV {quand(p.rdv_le)}{p.rdv_confirme?.le === p.rdv_le ? ', confirmé par e-mail' : p.rdv_confirmer ? ', confirmation prête à partir' : ''}</span><a href={agenda(p)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a></div>
      )}
      <hr className="rule" style={{ margin: '14px 0' }} />
      <div className="signals">
        <div>Dirigeant : <b>{p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}` : 'inconnu'}</b>{p.dirigeant?.qualite ? ` (${p.dirigeant.qualite})` : ''}</div>
        <div>Créée : <b>{p.date_creation ? new Date(p.date_creation).getFullYear() : 'date inconnue'}</b></div>
        <div>Site : {p.site ? <Lien href={adresseWeb(p.site)}>{p.site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</Lien> : <b>aucun trouvé</b>}</div>
        <div>LinkedIn : {lienLinkedin(p.linkedin_url) ? <Lien href={lienLinkedin(p.linkedin_url)}>profil</Lien> : <b>pas trouvé</b>}</div>
        <div>Téléphone : {tels.length ? tels.map((t) => <a key={t} className="lien-tel" href={telHref(t)}>{t}</a>) : <b>pas trouvé</b>}</div>
        {p.email && <div>E-mail : <b className="mot-long">{p.email}</b>{ORIGINE_EMAIL[p.email_source] ? ` (${ORIGINE_EMAIL[p.email_source]})` : ''}</div>}
        {(p.visites || []).length > 0 && <div>Visite : <b>{VISITES[p.visites.at(-1).resultat] || p.visites.at(-1).resultat}</b>, le {fmtDate(p.visites.at(-1).date)}{p.visites.at(-1).notes ? ` : ${p.visites.at(-1).notes}` : ''}</div>}
        <div>Ajouté : <b>{fmtDate(p.date_ajout)}</b>{p.source ? ` (${p.source})` : ''}</div>
      </div>
      {p.site_douteux && (
        <div className="notice" style={{ marginTop: 10 }}>
          Ce site n'est sans doute pas celui de cette entreprise : l'adresse, l'examen du site et le script d'appel viennent peut-être d'une autre société.
          {p.relance_suspendue ? ' Les relances sont suspendues en attendant ta réponse.' : ''}{' '}
          <a href={googleUrl(`${p.nom} ${p.ville || ''}`)} target="_blank" rel="noreferrer">Vérifie sur Google</a>, puis confirme, corrige le site ou écarte la fiche (« Mauvais site associé »).
          {onChange && (
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn sm" disabled={confirme} onClick={confirmerSite}>{confirme ? <Spinner /> : '✓'} C'est bien son site</button>
            </div>
          )}
        </div>
      )}
      {!p.site && (
        <div className="row" style={{ marginTop: 10 }}>
          <a className="btn sm" href={googleUrl(`${p.nom} ${p.ville || ''}`)} target="_blank" rel="noreferrer">Vérifier sur Google</a>
          <span className="small">Pas de site trouvé ne veut pas dire pas de site : vérifie avant d'envoyer.</span>
        </div>
      )}
    </div>
  );
}

export function AuditCard({ p, rules }) {
  const a = p.audit;
  return (
    <div className="card">
      <p className="eyebrow">Ce qui lui manque</p>
      <div className="chips" style={{ marginBottom: 12 }}>
        {(p.besoins || []).length ? p.besoins.map((b) => (
          <Pill key={b} tone={b === p.besoin_principal ? 'copper' : ''}>{rules.BESOINS[b]?.label} · {rules.OFFRES[rules.BESOINS[b]?.offre]?.label}</Pill>
        )) : <span className="small">Rien de visible depuis l'extérieur.</span>}
      </div>
      {a && !a.error && (
        <div className="signals">
          <div>Lisible sur téléphone : <b>{yesNo(a.mobile)}</b></div>
          <div>Site sécurisé : <b>{yesNo(a.https)}</b></div>
          <div>Année affichée : <b>{a.copyrightYear || 'inconnue'}</b></div>
          <div>Fait avec : <b>{a.cms || 'inconnu'}{a.wpVersion ? ` ${a.wpVersion}` : ''}</b></div>
          <div>S'affiche en : <b>{a.loadMs ? `${(a.loadMs / 1000).toFixed(1).replace('.', ',')} s` : 'inconnu'}</b></div>
          <div>Formulaire : <b>{yesNo(a.contactForm)}</b></div>
          <div>Devis en ligne : <b>{yesNo(a.devisCta)}</b></div>
          <div>RDV en ligne : <b>{yesNo(a.booking)}</b></div>
          <div>Discussion en ligne : <b>{yesNo(a.chat)}</b></div>
          <div>Outils de suivi client : <b>{(a.crm || []).join(', ') || 'aucun'}</b></div>
          <div>Avis clients : <b>{yesNo(a.reviews)}</b></div>
          <div>Réalisations : <b>{yesNo(a.realisations)}</b></div>
        </div>
      )}
      {a?.error && <div className="notice">Le site n'a pas pu être lu : {a.error}</div>}
    </div>
  );
}

// Aperçu privé : la page préparée pour cette entreprise. La préparer, la voir, l'envoyer, et savoir s'il l'a regardée.
export function ApercuCard({ p, notify, onChange }) {
  const [busy, setBusy] = useState(false);
  const a = p.apercu;
  const lien = a?.contenu && p.apercu_lien ? new URL(p.apercu_lien, location.origin).href : null;
  const preparer = async (refaire) => {
    setBusy(true);
    try {
      const r = await api.post(`/prospects/${p.id}/apercu`, refaire ? { refaire: true } : {});
      notify(refaire ? 'Aperçu refait, même lien' : 'Aperçu prêt');
      onChange?.(r);
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  if (['stop', 'refuse'].includes(p.statut)) return null;
  return (
    <div className="card stack">
      <p className="eyebrow" style={{ margin: 0 }}>Aperçu privé</p>
      {!lien ? (
        <>
          <p className="small" style={{ margin: 0 }}>Une page rien que pour eux, qui montre à quoi leur site pourrait ressembler. Seul le lien permet de l'ouvrir.</p>
          <div className="row"><button className="btn primary" disabled={busy} onClick={() => preparer(false)}>{busy ? <Spinner /> : null} Préparer l'aperçu</button></div>
        </>
      ) : (
        <>
          <p style={{ margin: 0 }} className={a.derniere_vue ? 'vert' : 'small'}>
            {a.derniere_vue
              ? <><b>Il l'a regardé{a.vues > 1 ? ` ${a.vues} fois` : ''}</b>, {a.vues > 1 ? 'la dernière fois ' : ''}{quand(a.derniere_vue)}{a.essaye ? ". Il a aussi essayé la démonstration." : '.'}</>
              : "Il ne l'a pas encore regardé."}
          </p>
          <div className="row">
            <a className="btn" href={`${lien}#qg`} target="_blank" rel="noreferrer">Voir</a>
            {p.mobile && p.sms && <a className="btn" href={smsHref(p.mobile, p.sms)}>Envoyer par SMS</a>}
            <button className="btn" onClick={() => copy(lien, notify, 'Lien copié')}>Copier le lien</button>
            <button className="btn ghost" disabled={busy} title="Remet la page à jour avec ce qu'on sait maintenant ; le lien ne change pas" onClick={() => preparer(true)}>{busy ? <Spinner /> : null} Refaire</button>
          </div>
          {!p.apercu_public && <p className="small" style={{ margin: 0 }}>Avant de l'envoyer, remplis l'adresse publique des aperçus dans Réglages : ce lien-ci passe par le QG.</p>}
        </>
      )}
    </div>
  );
}

// Éditeur du message + contrôle + actions. onDone : rappelé après une action qui fait sortir la fiche de la file.
export function MessageEditor({ p, rules, notify, onChange, onDone, actions = true }) {
  const [objet, setObjet] = useState(p.objet || '');
  const [message, setMessage] = useState(p.message || '');
  const [sms, setSms] = useState(p.sms || '');
  const [email, setEmail] = useState(p.email || '');
  const [site, setSite] = useState(p.site || '');
  const [raisons, setRaisons] = useState([]);
  const [busy, setBusy] = useState(null);
  const [ecart, setEcart] = useState(false);
  // Les raisons d'écart s'affichent sous les boutons : on les amène à l'écran (sur téléphone, elles seraient cachées).
  const raisonsEcart = useRef(null);
  useEffect(() => { if (ecart) raisonsEcart.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [ecart]);
  // Le contrôle a refusé pour un point de style : on propose « Approuver quand même ».
  const [forcable, setForcable] = useState(false);

  useEffect(() => {
    setObjet(p.objet || ''); setMessage(p.message || ''); setSms(p.sms || ''); setEmail(p.email || ''); setSite(p.site || ''); setRaisons([]); setEcart(false); setForcable(false);
  }, [p.id, p.message, p.objet, p.sms, p.email, p.site]);

  const run = async (key, fn, ok) => {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) notify(ok);
      return r;
    } catch (err) {
      notify(err.message, true);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const edited = message !== (p.message_ia || p.message);
  const approuver = async (forcer = false) => {
    try {
      const r = await api.post(`/prospects/${p.id}/approve`, { objet, message, sms, raisons, forcer });
      setForcable(false);
      return r;
    } catch (err) {
      setForcable(!!err.data?.forcable);
      throw err;
    }
  };
  const saveField = (patch, ok) => run('save', () => api.patch(`/prospects/${p.id}`, patch), ok).then((r) => r && onChange?.(r));

  return (
    <div className="card raised">
      <div className="row between" style={{ marginBottom: 12 }}>
        <p className="eyebrow" style={{ margin: 0 }}>Message{CANAL_LABELS[p.canal] ? ` · ${CANAL_LABELS[p.canal]}` : ''}{p.ia === false ? ' · modèle (sans IA)' : ' · écrit par l\'IA'}</p>
        <div className="row">
          {p.canal !== 'email' && p.emails?.length > 0 && <button className="btn sm" onClick={() => saveField({ canal: 'email' })}>Passer en e-mail</button>}
          <button className="btn sm" disabled={!!busy} onClick={() => run('rw', () => api.post(`/prospects/${p.id}/rewrite`), 'Message réécrit').then((r) => r && onChange?.(r))}>
            {busy === 'rw' ? <Spinner /> : '↻'} Réécrire
          </button>
        </div>
      </div>
      {p.ia_erreur && <div className="notice" style={{ marginBottom: 10 }}>IA indisponible, modèle utilisé : {p.ia_erreur}</div>}

      <div className="grid g2" style={{ marginBottom: 12 }}>
        <Field label="Destinataire">
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck="false" list={`emails-${p.id}`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="adresse@entreprise.fr" />
            {email !== (p.email || '') && <button className="btn sm" disabled={!!email.trim() && !adresseValide(email)} onClick={() => saveField({ email: email.trim() || null }, 'Adresse enregistrée')}>OK</button>}
          </div>
          {email.trim() && !adresseValide(email) && <small className="alerte">Adresse incomplète : il faut par exemple contact@entreprise.fr</small>}
          <datalist id={`emails-${p.id}`}>{(p.emails || []).map((e) => <option key={e} value={e} />)}</datalist>
        </Field>
        <Field label="Site">
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://…" />
            {site !== (p.site || '') && <button className="btn sm" onClick={() => saveField({ site: site.trim() || null }, 'Site réanalysé')}>Analyser</button>}
          </div>
        </Field>
      </div>

      {p.canal === 'sms' ? (
        <Field label={`SMS (${sms.length}/300)`}>
          <textarea rows={4} value={sms} onChange={(e) => setSms(e.target.value)} />
        </Field>
      ) : (
        <div className="stack">
          <Field label="Objet"><input value={objet} onChange={(e) => setObjet(e.target.value)} /></Field>
          <Field label="Message"><textarea rows={14} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
        </div>
      )}

      {edited && (
        <div style={{ marginTop: 10 }}>
          <span className="small">Pourquoi cette modification ? (l'IA s'en servira pour les prochains)</span>
          <div className="chips" style={{ marginTop: 6 }}>
            {rules.RAISONS_MODIF.map((r) => (
              <button key={r} className={`chip ${raisons.includes(r) ? 'on' : ''}`} onClick={() => setRaisons((x) => (x.includes(r) ? x.filter((y) => y !== r) : [...x, r]))}>{r}</button>
            ))}
          </div>
        </div>
      )}

      <hr className="rule" style={{ margin: '14px 0' }} />
      <Checks validation={p.validation} />

      {actions && (
        <div className="row actions-fiche" style={{ marginTop: 16 }}>
          <button className="btn primary" disabled={!!busy} onClick={() => run('ok', () => approuver(), 'Approuvé : l\'autopilote l\'enverra').then((r) => r && onDone?.(r))}>
            {busy === 'ok' ? <Spinner /> : '✓'} Approuver
          </button>
          {forcable && (
            <button className="btn quand-meme" disabled={!!busy} title="Le contrôle bloque sur un point de style : tu peux passer outre pour ce message" onClick={() => run('force', () => approuver(true), 'Approuvé quand même : l\'autopilote l\'enverra').then((r) => r && onDone?.(r))}>
              {busy === 'force' ? <Spinner /> : '✓'} Approuver quand même
            </button>
          )}
          <button className="btn" disabled={!!busy} onClick={() => run('send', async () => {
            await approuver();
            const r = await api.post(`/prospects/${p.id}/send`);
            notify(r?.envoi_test ? 'Mode test : la copie est dans ta boîte, le prospect n\'a rien reçu' : 'Envoyé');
            return r;
          }).then((r) => r && onDone?.(r))}>
            {busy === 'send' ? <Spinner /> : '➤'} Envoyer maintenant
          </button>
          <button className="btn" onClick={() => copy(p.canal === 'sms' ? sms : `${objet}\n\n${message}`, notify)}>Copier</button>
          <button className="btn danger" onClick={() => setEcart((x) => !x)}>Écarter</button>
        </div>
      )}
      {ecart && (
        <div className="chips" ref={raisonsEcart} style={{ marginTop: 10 }}>
          {rules.RAISONS_ECART.map((r) => (
            <button key={r} className="chip" onClick={() => run('ec', () => api.post(`/prospects/${p.id}/ecarter`, { raison: r })).then((x) => {
              if (!x) return;
              notify(`Écarté : ${r}`, false, annulerStatut(x, notify, (fiche) => onDone?.(fiche)));
              onDone?.(x);
            })}>{r}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function History({ p }) {
  return (
    <div className="card">
      <p className="eyebrow">Historique</p>
      <div className="log">
        {(p.historique || []).slice().reverse().map((h, i) => (
          <div key={i}><time>{fmtTime(h.date)}</time>{lireAction(h.action)}</div>
        ))}
      </div>
    </div>
  );
}

export { linkedinSearchUrl };
