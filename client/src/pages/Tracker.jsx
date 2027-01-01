import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, download, STATUT_LABELS, CANAL_LABELS, fmtDate, fmtTime, annulerStatut, adresseValide, couper } from '../api.js';
import { StatutPill, ScorePill, Pill, Field, Spinner, copy, Empty, Chargement } from '../ui.jsx';
import { defilement, defilerA, largeur } from '../cadre.js';
import { CompanyCard, AuditCard, ApercuCard, MessageEditor, History } from '../Prospect.jsx';
import { quand, heure, agenda, champ } from '../rdv.js';
import { Lieu } from '../Demande.jsx';

const FILTRES = [['chauds', 'Conversations'], ['en_cours', 'Envoyés'], ['relance_due', 'À relancer'], ['approuve', 'Prêts à partir'], ['erreur', 'Erreurs'], ['stop', 'Stop'], ['ecarte', 'Écartés'], ['', 'Tout']];
const INTENTIONS = { interesse: 'intéressé', question: 'pose une question', objection: 'hésite', pas_interesse: 'pas intéressé', stop: 'ne veut plus être contacté', autre: 'à lire' };
const VIDES = { chauds: 'Personne n\'a encore répondu. Les réponses arriveront ici toutes seules.', relance_due: 'Aucune relance à envoyer aujourd\'hui.', approuve: 'Aucun message prêt à partir.', erreur: 'Aucune erreur.' };

// Répondre depuis la fiche : le texte préparé par Inès s'il existe, relu puis envoyé dans la même conversation.
function Reponse({ p, notify, onChange, onSuite }) {
  const q = p.question;
  const [recu, setRecu] = useState(p.reponse_extrait || '');
  const [sugg, setSugg] = useState(null);
  const [texte, setTexte] = useState(q?.texte || '');
  const [busy, setBusy] = useState(null);
  const [coller, setColler] = useState(!p.reponse_extrait);
  const proposer = async () => {
    setBusy('ia');
    try {
      const r = await api.post(`/prospects/${p.id}/suggest`, { reponse: recu });
      setSugg(r); setTexte(r.reponse || ''); setColler(false);
      if (recu !== p.reponse_extrait) onSuite();
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };
  const envoyer = async () => {
    setBusy('envoi');
    try {
      const r = await api.post(`/prospects/${p.id}/repondre`, { texte, objet: q?.objet || '' });
      notify(`Réponse envoyée à ${p.nom}`);
      setTexte(''); setSugg(null);
      onChange({ ...r, question: null });
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };
  const possible = adresseValide(p.email);
  return (
    <div className="card stack">
      <p className="eyebrow" style={{ margin: 0 }}>Sa réponse</p>
      {p.reponse_extrait && !coller && <div className="notice info pre">{p.date_reponse ? <span className="small" style={{ display: 'block' }}>{fmtTime(p.date_reponse)}</span> : null}{recu}</div>}
      {coller && <textarea rows={4} value={recu} onChange={(e) => setRecu(e.target.value)} placeholder="Colle ici ce qu'il a répondu" aria-label="Ce qu'il a répondu" />}
      {p.derniere_reponse && <details className="technique"><summary>Ta dernière réponse, {fmtTime(p.derniere_reponse.date)}</summary><div className="pre small">{p.derniere_reponse.texte}</div></details>}
      {q?.auto_at && <p className="small alerte" style={{ margin: 0 }}>Sans nouvelle de toi, Inès envoie sa réponse vers {heure(q.auto_at)}. Si tu réponds ici, elle n'envoie rien.</p>}
      {sugg && <p className="small" style={{ margin: 0 }}>Il est <b>{INTENTIONS[sugg.intention] || sugg.intention}</b>. Ensuite : {sugg.prochaine_etape}</p>}
      {recu && <Field label={q?.texte && !sugg ? 'Réponse préparée par Inès, à relire' : 'Ta réponse'}><textarea rows={texte ? 8 : 4} value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Écris ta réponse, ou demande une proposition" /></Field>}
      <div className="row">
        {recu && <button className="btn primary" disabled={!!busy || texte.trim().length < 10 || !possible} onClick={envoyer}>{busy === 'envoi' ? <Spinner /> : null} Envoyer</button>}
        <button className={`btn ${recu && !texte ? 'primary' : ''}`} disabled={!!busy || !recu.trim()} onClick={proposer}>{busy === 'ia' ? <><Spinner /> L'IA écrit…</> : texte ? 'Autre proposition' : 'Proposer une réponse'}</button>
        {texte && <button className="btn" onClick={() => copy(texte, notify, 'Réponse copiée')}>Copier</button>}
        {!coller && <button className="btn ghost" onClick={() => { setColler(true); setRecu(''); }}>Coller une autre réponse</button>}
      </div>
      {recu && <span className="small">{possible ? `Part vers ${p.email}, dans la même conversation.` : "Pas d'adresse e-mail complète sur la fiche : copie la réponse, ou appelle."}</span>}
    </div>
  );
}

// Date du rendez-vous, posée ou changée ici : la personne est prévenue par écrit si tu le demandes (et si elle avait déjà
// une confirmation à une autre heure, ce message dit qu'il la remplace).
function DateRdv({ p, poser }) {
  const avant = p.rdv_le ? champ(new Date(p.rdv_le)) : '';
  const [date, setDate] = useState(avant);
  const [lieu, setLieu] = useState(p.rdv_mode || null);
  const [email, setEmail] = useState(p.bounce || p.adresse_hors || p.rdv_revenu === p.email ? '' : p.email || '');
  const [confirmer, setConfirmer] = useState(!!(p.rdv_confirme || p.rdv_confirmer) || !p.rdv_le);
  const [ecrire, setEcrire] = useState(false); // même RDV, mais on veut lui écrire (jamais confirmé, ou à la mauvaise adresse)
  const [busy, setBusy] = useState(false);
  const autreRdv = date !== avant || lieu !== (p.rdv_mode || null);
  const change = !!date && (autreRdv || ecrire);
  const dejaRecu = !autreRdv && !!p.rdv_confirme && email.trim().toLowerCase() === (p.rdv_confirme.email || p.email);
  const pret = !confirmer ? autreRdv : lieu && adresseValide(email) && !dejaRecu;
  const noter = async () => {
    setBusy(true);
    try { await poser({ rdv_le: new Date(date).toISOString(), rdv_mode: lieu, confirmer, ...(confirmer ? { email: email.trim() } : {}) }); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <Field label="Date du RDV"><input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      {!change && p.rdv_le && new Date(p.rdv_le) > new Date() && (p.rdv_confirmer
        ? <span className="small">Sa confirmation par e-mail part dans quelques minutes.</span>
        : <div className="row"><button type="button" className="btn sm" onClick={() => { setEcrire(true); setConfirmer(true); }}>{p.rdv_confirme ? 'Confirmer à une autre adresse' : 'Lui confirmer par e-mail'}</button></div>)}
      {change && (
        <>
          <Lieu valeur={lieu} onChange={setLieu} />
          <label className="row appel-confirmer"><input type="checkbox" checked={confirmer} onChange={(e) => setConfirmer(e.target.checked)} /> <span>{p.rdv_confirme && autreRdv ? 'Lui écrire le changement' : 'Lui confirmer par e-mail'}</span></label>
          {confirmer && <input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck="false" aria-label="Son adresse e-mail pour la confirmation" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Son adresse e-mail" />}
          <div className="row"><button type="button" className="btn primary" disabled={busy || !pret} onClick={noter}>{busy ? <Spinner /> : null} {autreRdv ? 'Noter le RDV' : 'Envoyer la confirmation'}</button></div>
          <span className="small">{dejaRecu && confirmer ? 'Cette adresse a déjà reçu la confirmation : note la bonne.' : !confirmer ? (p.rdv_confirme && autreRdv ? 'Attention : il a déjà reçu une confirmation avec l\'ancienne date. Aucun e-mail ne partira.' : 'Aucun e-mail ne partira.') : !lieu ? 'Choisis où se passe le RDV : c\'est écrit dans la confirmation.' : !adresseValide(email) ? 'Il manque son adresse e-mail, ou décoche la case.' : 'L\'e-mail part dans cinq minutes environ.'}</span>
        </>
      )}
    </div>
  );
}

function Statut({ p, patch, poserRdv, creerDevis, appeler }) {
  return (
    <div className="card stack">
      <p className="eyebrow" style={{ margin: 0 }}>Où on en est</p>
      <div className="chips">
        {['repondu', 'rdv', 'devis', 'signe', 'refuse', 'stop'].map((x) => <button key={x} className={`chip ${p.statut === x ? 'on' : ''}`} aria-pressed={p.statut === x} onClick={() => patch({ statut: x }, `${p.nom} : ${STATUT_LABELS[x]}`)}>{STATUT_LABELS[x]}</button>)}
      </div>
      {p.statut === 'stop' && <p className="small" style={{ margin: 0 }}>Son adresse est dans la liste d'opposition : plus aucun envoi.</p>}
      {['rdv', 'devis', 'signe'].includes(p.statut) && <DateRdv key={[p.id, p.rdv_le, p.rdv_mode, p.rdv_note_le, p.rdv_confirme?.date].join()} p={p} poser={poserRdv} />}
      <div className="row">
        {(p.telephone || p.phones?.length > 0) && !['stop', 'refuse', 'ecarte'].includes(p.statut) && <button className="btn" onClick={appeler}>Appeler avec le script</button>}
        {['repondu', 'rdv', 'devis', 'signe'].includes(p.statut) && <button className="btn" onClick={creerDevis}>Créer le client et un devis</button>}
      </div>
      <Field label="Notes"><textarea rows={3} defaultValue={p.notes || ''} onBlur={(e) => e.target.value !== (p.notes || '') && patch({ notes: e.target.value }, 'Notes enregistrées')} /></Field>
    </div>
  );
}

export default function Tracker({ rules, notify, refresh, go, detail }) {
  const [filtre, setFiltre] = useState('chauds');
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [sel, setSel] = useState(null);
  const [selErreur, setSelErreur] = useState(null);
  const [relance, setRelance] = useState(false);

  // La liste arrive par pages de 200 (« Afficher plus ») : elle reste rapide même avec des milliers de fiches.
  const PAR_PAGE = 200;
  const [encore, setEncore] = useState(false);
  const url = useCallback((offset) => `/prospects?statut=${filtre}&q=${encodeURIComponent(q)}&limit=${PAR_PAGE}&offset=${offset}`, [filtre, q]);
  const demande = useRef('');
  const load = useCallback(() => {
    const u = url(0);
    demande.current = u;
    return api.get(u).then((l) => { if (demande.current === u) { setList(l); setEncore(l.length === PAR_PAGE); setErreur(null); } }).catch((e) => { if (demande.current === u) setErreur(e); });
  }, [url]);
  // La recherche attend la fin de la frappe : une demande, pas une par lettre.
  useEffect(() => { const t = setTimeout(load, q ? 350 : 0); return () => clearTimeout(t); }, [load, q]);
  const plus = async () => {
    try {
      const l = await api.get(url(list.length));
      setList((avant) => [...avant, ...l.filter((p) => !avant.some((x) => x.id === p.id))]);
      setEncore(l.length === PAR_PAGE);
    } catch (e) { notify(e.message, true); }
  };

  // La fiche ouverte est dans l'adresse (#tracker/…) : le bouton Retour du téléphone revient à la liste.
  const lire = useCallback(async (id) => {
    setSelErreur(null);
    try { const p = await api.get(`/prospects/${encodeURIComponent(id)}`); setSel((x) => (!x || x.id === id ? p : x)); } catch (e) { setSelErreur(e); }
  }, []);
  useEffect(() => {
    if (!detail) { setSel(null); return; }
    // Ce que la liste sait déjà s'affiche tout de suite ; le reste arrive ensuite.
    setSel(() => { const l = (list || []).find((x) => x.id === detail); return l ? { ...l, partiel: true } : null; });
    lire(detail);
  }, [detail]); // eslint-disable-line react-hooks/exhaustive-deps

  // Au retour, la liste reprend là où on l'avait laissée.
  const defil = useRef(0);
  const ouvrir = (id) => { defil.current = defilement(); go('tracker', id); };
  useLayoutEffect(() => { if (!detail && defil.current) { defilerA(defil.current); defil.current = 0; } }, [detail]);

  const maj = (p) => setSel((x) => (x?.id === p.id ? { ...x, ...p } : x));
  const patch = async (body, ok) => {
    try {
      const p = await api.patch(`/prospects/${sel.id}`, body);
      maj(p);
      // Stop et Refusé : quelques secondes pour annuler un clic de travers.
      const annulable = ['stop', 'refuse'].includes(body.statut) && p.statut_avant && p.statut_avant !== body.statut;
      notify(ok || 'Enregistré', false, annulable ? annulerStatut(p, notify, () => { lire(p.id); load(); refresh(); }) : null);
      load();
      refresh();
    } catch (err) {
      notify(err.message, true);
    }
  };

  const poserRdv = async (corps) => {
    try {
      const p = await api.post(`/prospects/${sel.id}/rdv`, corps);
      maj(p);
      notify(p.rdv_le === sel.rdv_le && p.rdv_confirmer ? `La confirmation part dans quelques minutes à ${p.email}` : `RDV noté : ${quand(p.rdv_le)}`);
      load();
      refresh();
    } catch (err) { notify(err.message, true); }
  };

  const remettreEnFile = async () => {
    try {
      maj(await api.post(`/prospects/${sel.id}/remettre-en-file`));
      notify("Remis en route : l'autopilote l'enverra");
      load();
      refresh();
    } catch (err) {
      notify(err.message, true);
    }
  };
  const envoyerRelance = async () => {
    if (!confirm(`Envoyer la relance à ${sel.nom} maintenant ? L'e-mail part tout de suite.`)) return;
    setRelance(true);
    try { maj(await api.post(`/prospects/${sel.id}/relance`)); notify(`Relance envoyée à ${sel.nom}`); load(); } catch (e) { notify(e.message, true); } finally { setRelance(false); }
  };
  const creerDevis = async () => {
    try {
      const c = await api.post(`/gestion/clients/from-prospect/${sel.id}`);
      sessionStorage.setItem('gestion-devis-client', c.id);
      notify(`Client ${c.nom} prêt : à toi le devis`);
      go('gestion');
    } catch (e) { notify(e.message, true); }
  };

  if (detail) {
    return (
      <div className="stack">
        <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => go('tracker', null, { retour: true })}>← Retour à la liste</button>
        {!sel ? <Chargement erreur={selErreur} onRetry={() => lire(detail)} quoi="cette fiche" /> : (
          <>
            <CompanyCard p={sel} rules={rules} notify={notify} onChange={maj} />
            {sel.partiel ? <Chargement erreur={selErreur} onRetry={() => lire(detail)} quoi="le détail de la fiche" /> : (
              <div className="split">
                <div className="stack">
                  {(sel.reponse_extrait || ['envoye', 'relance', 'repondu', 'rdv', 'devis'].includes(sel.statut)) && <Reponse key={`${sel.id}${sel.question?.id || ''}`} p={sel} notify={notify} onChange={(p) => { maj(p); load(); refresh(); }} onSuite={() => { lire(sel.id); load(); refresh(); }} />}
                  <Statut key={`statut-${sel.id}`} p={sel} patch={patch} poserRdv={poserRdv} creerDevis={creerDevis} appeler={() => go('calls', sel.id)} />
                  <ApercuCard p={sel} notify={notify} onChange={maj} />
                </div>
                <div className="stack">
                  {['a_valider', 'approuve'].includes(sel.statut) ? (
                    <MessageEditor p={sel} rules={rules} notify={notify} onChange={maj} onDone={(p) => { maj(p); load(); refresh(); }} />
                  ) : (sel.message || sel.sms) && (
                    <div className="card">
                      <p className="eyebrow">{sel.date_envoi ? `Envoyé le ${fmtDate(sel.date_envoi)}` : 'Message jamais envoyé'}{CANAL_LABELS[sel.canal] ? ` · ${CANAL_LABELS[sel.canal]}` : ''}</p>
                      {sel.erreur && <div className="notice" style={{ marginBottom: 10 }}>{sel.erreur}</div>}
                      {sel.statut === 'erreur' && sel.bounce && (
                        <Field label="L'e-mail est revenu : corrige l'adresse, puis renvoie-le">
                          <input type="email" inputMode="email" defaultValue={sel.email || ''} onBlur={(e) => { const v = e.target.value.trim(); if (!v || v === (sel.email || '')) return; if (!adresseValide(v)) notify('Adresse incomplète : il faut par exemple contact@entreprise.fr', true); else patch({ email: v }, 'Adresse corrigée'); }} />
                        </Field>
                      )}
                      {sel.statut === 'erreur' && <div className="row" style={{ margin: '10px 0 14px' }}><button className="btn primary" onClick={remettreEnFile}>Renvoyer</button></div>}
                      <details className="technique" open={largeur() > 640 || undefined}>
                        <summary>Relire le message</summary>
                        <div className="mail">
                          {sel.canal === 'sms' ? <div className="pre">{sel.sms}</div> : <><div className="subject">{sel.objet}</div><div className="pre">{sel.message}</div></>}
                        </div>
                      </details>
                      {(sel.relances || []).map((r, i) => (
                        <div key={i} className="mail" style={{ marginTop: 10 }}><div className="subject">Relance {i + 1} · {fmtDate(r.date)}</div><div className="pre small">{r.texte}</div></div>
                      ))}
                      {sel.relance_due > 0 && <button className="btn" style={{ marginTop: 10 }} disabled={relance} onClick={envoyerRelance}>{relance ? <Spinner /> : null} Envoyer la relance {sel.relance_due} maintenant</button>}
                    </div>
                  )}
                  <AuditCard p={sel} rules={rules} />
                  <History p={sel} />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  const conv = filtre === 'chauds';
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row between">
        <div>
          <h1 className="title">Suivi</h1>
          <p className="subtitle" style={{ margin: 0 }}>Toutes les entreprises contactées : ce qu'on leur a envoyé, ce qu'elles ont répondu.</p>
        </div>
        <button className="btn" onClick={() => download('/export.csv').catch((e) => notify(e.message, true))}>Exporter (Excel)</button>
      </div>
      <div className="row">
        <div className="chips">{FILTRES.map(([k, l]) => <button key={k} className={`chip ${filtre === k ? 'on' : ''}`} aria-pressed={filtre === k} onClick={() => { if (k === filtre) return; setList(null); setFiltre(k); }}>{l}</button>)}</div>
        <input type="search" className="recherche" placeholder="Rechercher un nom, une ville…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {!list || (erreur && !list.length) ? <Chargement erreur={erreur} onRetry={load} quoi="la liste" lignes={6} /> : !list.length ? <Empty>{q ? `Rien trouvé pour « ${q} »${filtre ? ' dans ce filtre : essaie « Tout »' : ''}.` : VIDES[filtre] || 'Aucune fiche ici.'}</Empty> : (
        <div className="card" style={{ padding: 0, overflow: 'auto' }}>
          <table className="t">
            <thead><tr><th>Entreprise</th><th className="tel-cache">{conv ? 'Sa réponse' : 'Métier'}</th><th className="tel-cache">Contact</th><th className="tel-cache">Score</th><th>Statut</th><th className="tel-cache">{conv ? 'Reçue' : 'Envoyé'}</th>{!conv && <th className="tel-cache">Relances</th>}</tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} className="click" onClick={() => ouvrir(p.id)}>
                  <td><button type="button" className="lien-ligne" onClick={(e) => { e.stopPropagation(); ouvrir(p.id); }}>{p.nom}</button><div className="small">{p.ville}</div>{conv && p.reponse_extrait && <div className="small tel-seul extrait">« {couper(p.reponse_extrait, 90)} »</div>}</td>
                  {conv ? <td className="small tel-cache extrait">{p.reponse_extrait ? `« ${couper(p.reponse_extrait, 120)} »` : ''}</td> : <td className="small tel-cache">{rules.SECTEURS.find((x) => x.id === p.secteur)?.label || 'inconnu'}</td>}
                  <td className="small tel-cache"><span className="mot-long">{p.email || p.telephone || 'aucun'}</span><div className="faint">{CANAL_LABELS[p.canal]}</div></td>
                  <td className="tel-cache"><ScorePill score={p.score} temperature={p.temperature} /></td>
                  <td>{p.a_traiter ? <Pill tone="red">À traiter</Pill> : <StatutPill statut={p.statut} />}
                    {p.statut === 'rdv' && p.rdv_le && <div className="small">{quand(p.rdv_le)} <a href={agenda(p)} target="_blank" rel="noreferrer" className="tel-cache" onClick={(e) => e.stopPropagation()}>Agenda</a></div>}
                    {p.a_traiter && p.date_reponse && <div className="small tel-seul">{fmtDate(p.date_reponse)}</div>}
                    {p.relance_due > 0 && <div className="small alerte">à relancer</div>}</td>
                  <td className="small tel-cache">{fmtDate(conv ? p.date_reponse : p.date_envoi)}</td>
                  {!conv && <td className="small tel-cache">{(p.relances || []).length}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {encore && <div className="row" style={{ padding: 12, justifyContent: 'center' }}><button className="btn" onClick={plus}>Afficher plus</button></div>}
        </div>
      )}
    </div>
  );
}
