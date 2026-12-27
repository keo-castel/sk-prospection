// Fiche entreprise complète : identité, audit du site, besoins, coordonnées, message et validateur.
import React, { useEffect, useRef, useState } from 'react';
import { api, CANAL_LABELS, fmtDate, fmtTime, annulerStatut } from './api.js';
import { Pill, StatutPill, ScorePill, Checks, Field, Spinner, copy, googleUrl, linkedinSearchUrl } from './ui.jsx';
import { adresseWeb, lienLinkedin } from '../../partage/liens.js';

// Adresse lue sur un site inconnu : cliquable seulement si c'est une vraie adresse web.
const Lien = ({ href, children }) => (href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>);
const yesNo = (v) => (v ? 'oui' : 'non');

export function CompanyCard({ p, rules, notify, onChange }) {
  const secteur = rules.SECTEURS.find((s) => s.id === p.secteur);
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
      <hr className="rule" style={{ margin: '14px 0' }} />
      <div className="signals">
        <div>Dirigeant : <b>{p.dirigeant ? `${p.dirigeant.prenom} ${p.dirigeant.nom}` : '—'}</b>{p.dirigeant?.qualite ? ` (${p.dirigeant.qualite})` : ''}</div>
        <div>Créée : <b>{p.date_creation ? new Date(p.date_creation).getFullYear() : '—'}</b></div>
        <div>Site : {p.site ? <Lien href={adresseWeb(p.site)}>{p.site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</Lien> : <b>aucun trouvé</b>}</div>
        <div>LinkedIn : {lienLinkedin(p.linkedin_url) ? <Lien href={lienLinkedin(p.linkedin_url)}>profil</Lien> : <b>—</b>}</div>
        <div>Téléphone : <b>{(p.phones || []).join(' · ') || '—'}</b></div>
        <div>Ajouté : <b>{fmtDate(p.date_ajout)}</b>{p.source ? ` (${p.source})` : ''}</div>
      </div>
      {p.site_douteux && (
        <div className="notice" style={{ marginTop: 10 }}>
          Ce site n'est sans doute pas celui de cette entreprise : l'adresse, l'audit et le script d'appel viennent peut-être d'une autre société.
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
      <p className="eyebrow">Besoins détectés</p>
      <div className="chips" style={{ marginBottom: 12 }}>
        {(p.besoins || []).length ? p.besoins.map((b) => (
          <Pill key={b} tone={b === p.besoin_principal ? 'copper' : ''}>{rules.BESOINS[b]?.label} · {rules.OFFRES[rules.BESOINS[b]?.offre]?.label}</Pill>
        )) : <span className="small">Aucun besoin visible depuis l'extérieur.</span>}
      </div>
      {a && !a.error && (
        <div className="signals">
          <div>Mobile : <b>{yesNo(a.mobile)}</b></div>
          <div>HTTPS : <b>{yesNo(a.https)}</b></div>
          <div>Copyright : <b>{a.copyrightYear || '?'}</b></div>
          <div>Outil : <b>{a.cms || '?'}{a.wpVersion ? ` ${a.wpVersion}` : ''}</b></div>
          <div>Chargement : <b>{a.loadMs ? `${(a.loadMs / 1000).toFixed(1)} s` : '?'}</b></div>
          <div>Formulaire : <b>{yesNo(a.contactForm)}</b></div>
          <div>Devis en ligne : <b>{yesNo(a.devisCta)}</b></div>
          <div>RDV en ligne : <b>{yesNo(a.booking)}</b></div>
          <div>Chat : <b>{yesNo(a.chat)}</b></div>
          <div>CRM / outils : <b>{(a.crm || []).join(', ') || 'aucun'}</b></div>
          <div>Avis clients : <b>{yesNo(a.reviews)}</b></div>
          <div>Réalisations : <b>{yesNo(a.realisations)}</b></div>
        </div>
      )}
      {a?.error && <div className="notice">Site illisible : {a.error}</div>}
    </div>
  );
}

// Éditeur du message + validateur + actions. onDone : rappelé après une action qui fait sortir la fiche de la file.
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
  // Le validateur a refusé pour un point de style : on propose « Approuver quand même ».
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
        <p className="eyebrow" style={{ margin: 0 }}>Message · {CANAL_LABELS[p.canal] || '—'}{p.ia === false ? ' · modèle (sans IA)' : ' · rédigé par l\'IA'}</p>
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
            <input list={`emails-${p.id}`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="adresse@entreprise.fr" />
            {email !== (p.email || '') && <button className="btn sm" onClick={() => saveField({ email: email.trim() || null }, 'Adresse enregistrée')}>OK</button>}
          </div>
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
            <button className="btn quand-meme" disabled={!!busy} title="Le validateur bloque sur un point de style : tu peux passer outre pour ce message" onClick={() => run('force', () => approuver(true), 'Approuvé quand même : l\'autopilote l\'enverra').then((r) => r && onDone?.(r))}>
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
          <div key={i}><time>{fmtTime(h.date)}</time>{h.action}</div>
        ))}
      </div>
    </div>
  );
}

export { linkedinSearchUrl };
