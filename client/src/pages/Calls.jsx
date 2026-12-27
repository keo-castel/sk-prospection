// Mode appel : une entreprise à la fois, la plus utile d'abord, avec le script, l'aperçu à envoyer pendant l'appel et
// le compte rendu en un geste. Pensé d'abord pour le téléphone, celui qui sert à appeler.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtTime } from '../api.js';
import { Empty, ScorePill, Field, Spinner, copy } from '../ui.jsx';
import { CompanyCard, AuditCard } from '../Prospect.jsx';

const telHref = (t) => `tel:${String(t || '').replace(/[^\d+]/g, '')}`;
const smsHref = (t, corps) => `sms:${String(t || '').replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(corps)}`;
const quand = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// Valeur d'un champ date-heure, à l'heure de l'appareil.
const champ = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const dans = (jours, heure) => { const d = new Date(); d.setDate(d.getDate() + jours); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1); d.setHours(heure, 0, 0, 0); return d; };
const raccourcis = () => [
  ...(new Date().getHours() < 15 ? [["Aujourd'hui 17 h", dans(0, 17)]] : []),
  ['Demain 9 h', dans(1, 9)], ['Demain 14 h', dans(1, 14)], ['Dans 3 jours', dans(3, 10)], ['Dans une semaine', dans(7, 10)], ['Dans un mois', dans(30, 10)],
];
// Rendez-vous à ajouter à l'agenda (Google Agenda, une heure).
const agenda = (p) => {
  const f = (d) => new Date(d).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `RDV ${p.nom}`, dates: `${f(p.rdv_le)}/${f(new Date(p.rdv_le).getTime() + 3600_000)}`, details: [p.telephone, p.ville, (p.appels || []).at(-1)?.notes].filter(Boolean).join('\n') });
  return `https://calendar.google.com/calendar/render?${q}`;
};
const contact = (p) => (p.dirigeant?.nom ? `${p.dirigeant.prenom || ''} ${p.dirigeant.nom}`.trim() : '');

// Script : chaque étape se lit d'un coup d'œil ; les réponses aux objections s'ouvrent quand on en a besoin.
function Script({ texte }) {
  const etapes = String(texte || '').split('\n\n').map((b) => { const [titre, ...reste] = b.split('\n'); return { titre, corps: reste.join('\n') }; });
  return (
    <div className="script">
      {etapes.map((e) => (
        <details key={e.titre} open={/^[1-4]\./.test(e.titre)}>
          <summary>{e.titre}</summary>
          <div className="pre">{e.corps}</div>
        </details>
      ))}
    </div>
  );
}

export default function Calls({ rules, notify, refresh }) {
  const [vue, setVue] = useState(null);
  const [id, setId] = useState(null);
  const [p, setP] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [passes, setPasses] = useState([]);
  const [notes, setNotes] = useState('');
  const [mode, setMode] = useState(null); // 'rdv' | 'rappeler' | 'numero' | 'email'
  const [date, setDate] = useState('');
  const [numero, setNumero] = useState('');
  const [mail, setMail] = useState({ email: '', objet: '', message: '' });
  const [busy, setBusy] = useState(null);
  const haut = useRef(null);
  const prets = useRef(new Map());

  const charger = useCallback((x) => {
    if (!prets.current.has(x)) prets.current.set(x, api.get(`/telephone/${x}`).catch((e) => { prets.current.delete(x); throw e; }));
    return prets.current.get(x);
  }, []);

  const load = useCallback(async (suivant = null, ignorer = []) => {
    const v = await api.get('/telephone').catch((e) => { setErreur(e.message); return null; });
    if (!v) return;
    setErreur(null);
    setVue(v);
    const libre = v.file.filter((x) => !ignorer.includes(x.id));
    const cible = (suivant && [...v.file, ...v.plusTard].find((x) => x.id === suivant)?.id) || libre[0]?.id || v.file[0]?.id || null;
    setId(cible);
    // La suivante est préparée d'avance (script et aperçu) : pas d'attente entre deux appels.
    const apres = libre[libre.findIndex((x) => x.id === cible) + 1];
    if (apres) charger(apres.id).catch(() => {});
  }, [charger]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    setNotes(''); setMode(null); setDate(''); setNumero('');
    if (!id) { setP(null); return undefined; }
    let actif = true;
    setP((x) => (x?.id === id ? x : null));
    charger(id).then((r) => { if (actif) { setP(r); setMail({ email: r.email || '', ...r.suivi }); } }).catch((e) => { if (actif) notify(e.message, true); });
    return () => { actif = false; };
  }, [id, charger, notify]);

  const suivante = () => {
    const ignorer = [...passes, id];
    setPasses(ignorer);
    const reste = (vue?.file || []).filter((x) => !ignorer.includes(x.id));
    if (!reste.length) { setPasses([]); notify('Tu es revenu au début de la liste'); setId(vue.file[0]?.id || null); } else setId(reste[0].id);
    haut.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const noter = async (resultat, extra = {}) => {
    const fait = p;
    setBusy(resultat);
    try {
      const r = await api.post(`/prospects/${fait.id}/appel`, { resultat, notes, ...extra });
      prets.current.delete(fait.id);
      const msg = {
        rdv: r.rdv_le ? `RDV noté : ${quand(r.rdv_le)}` : 'RDV noté',
        rappeler: `À rappeler : ${r.rappel_le ? quand(r.rappel_le) : ''}`,
        injoignable: r.statut === 'ecarte' ? 'Quatre essais sans réponse : on arrête' : `Pas joint : nouvel essai ${quand(r.rappel_le)}`,
        pas_interesse: 'Noté : pas intéressé',
        mauvais_numero: r.telephone && r.statut !== 'ecarte' ? `On essaie le ${r.telephone}` : 'Mauvais numéro noté',
      }[resultat];
      notify(msg, false, { label: 'Annuler', run: async () => {
        try { await api.post(`/prospects/${fait.id}/appel/annuler`); prets.current.delete(fait.id); notify('Annulé'); await load(fait.id); refresh(); } catch (e) { notify(e.message, true); }
      } });
      setMode(null);
      refresh();
      const memeFiche = resultat === 'mauvais_numero' && r.telephone && r.statut !== 'ecarte';
      if (memeFiche) { setP(null); setId(null); }
      await load(memeFiche ? fait.id : null, passes);
      haut.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };

  const envoyer = async () => {
    setBusy('email');
    try {
      await api.post(`/prospects/${p.id}/appel/email`, { ...mail, notes });
      prets.current.delete(p.id);
      notify(`E-mail envoyé à ${mail.email}`);
      refresh();
      await load(null, passes);
      haut.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };

  if (erreur) return <div className="notice">{erreur}</div>;
  if (!vue) return <div className="row"><Spinner /> <span className="small">Chargement des appels…</span></div>;
  const ligne = [...vue.file, ...vue.plusTard].find((x) => x.id === id);
  const c = vue.compteurs;
  const autres = (p?.phones || []).filter((t) => t !== p.telephone);

  return (
    <div className="stack" style={{ gap: 16 }} ref={haut}>
      <div className="row between">
        <h1 className="title" style={{ margin: 0 }}>À appeler</h1>
        <span className="small" title="Appels notés, personnes eues au téléphone, RDV pris">
          Aujourd'hui : <b>{c.jour.appels}</b> appel{c.jour.appels > 1 ? 's' : ''}, <b>{c.jour.joints}</b> joint{c.jour.joints > 1 ? 's' : ''}, <b>{c.jour.rdv}</b> RDV · 7 jours : {c.semaine.appels} / {c.semaine.joints} / {c.semaine.rdv}
        </span>
      </div>

      {vue.rdv.length > 0 && (
        <div className="notice ok">
          {vue.rdv.map((x) => <div key={x.id} className="row between"><span>RDV {quand(x.rdv_le)} : <b>{x.nom}</b>{x.telephone ? `, ${x.telephone}` : ''}</span><a href={agenda(x)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a></div>)}
        </div>
      )}

      {!vue.file.length && !ligne ? <Empty>Personne à appeler pour l'instant.{vue.plusTard.length ? ` Prochain rappel : ${quand(vue.plusTard[0].rappel_le)}.` : ''}</Empty> : (
        <div className="split appel">
          <div className="stack">
            {!p || !ligne ? <div className="card raised row"><Spinner /> <span className="small">Préparation du script et de l'aperçu…</span></div> : (
              <>
                <div className="card raised">
                  <p className="appel-motif">{ligne.motif || (ligne.rappel_le ? `Rappel prévu ${quand(ligne.rappel_le)}` : '')}</p>
                  <h2 className="h3" style={{ marginTop: 6 }}>{p.nom}</h2>
                  <p className="small">{[contact(p), p.ville, rules.SECTEURS.find((x) => x.id === p.secteur)?.label].filter(Boolean).join(' · ')}</p>
                  <a className="btn primary appel-bouton" href={telHref(p.telephone)}>Appeler {p.telephone}</a>
                  {autres.length > 0 && <p className="small" style={{ marginTop: 8 }}>Autre numéro : {autres.map((t) => <a key={t} href={telHref(t)} style={{ marginRight: 10 }}>{t}</a>)}</p>}
                  {p.site_douteux && <div className="notice" style={{ marginTop: 12 }}>Le site trouvé n'est peut-être pas le leur : ne parle pas de leur site avant d'avoir vérifié avec eux.</div>}
                  {p.rappel_demande?.message && <div className="notice info" style={{ marginTop: 12 }}>Son message : « {p.rappel_demande.message} »</div>}
                  {p.reponse_extrait && !p.rappel_demande && <div className="notice info" style={{ marginTop: 12 }}>Sa réponse : « {p.reponse_extrait.slice(0, 400)} »</div>}
                  {(p.appels || []).slice(-3).map((a) => <p key={a.date} className="small faint" style={{ marginTop: 6 }}>{fmtTime(a.date)} : {({ rdv: 'RDV pris', rappeler: 'à rappeler', injoignable: 'pas joint', email: 'e-mail envoyé', mauvais_numero: 'mauvais numéro', pas_interesse: 'pas intéressé' })[a.resultat] || a.resultat}{a.notes ? `. ${a.notes}` : ''}</p>)}
                </div>

                <div className="card">
                  <Script texte={p.script} />
                  <button className="btn ghost sm" onClick={() => copy(p.script, notify)}>Copier le script</button>
                </div>

                <div className="card">
                  <h3 className="appel-titre">L'aperçu, pendant l'appel</h3>
                  {p.apercu_lien ? (
                    <div className="row">
                      {p.mobile && <a className="btn" href={smsHref(p.mobile, p.sms)}>Envoyer par SMS</a>}
                      <button className={`btn ${mode === 'email' ? 'primary' : ''}`} onClick={() => setMode(mode === 'email' ? null : 'email')}>Envoyer par e-mail</button>
                      <a className="btn ghost" href={`${p.apercu_lien}#qg`} target="_blank" rel="noreferrer">Voir l'aperçu</a>
                    </div>
                  ) : (
                    <div className="row"><button className="btn" onClick={() => setMode(mode === 'email' ? null : 'email')}>Il veut un e-mail</button><span className="small">L'aperçu s'ajoutera ici une fois son adresse réglée (Réglages › Aperçu).</span></div>
                  )}
                  {mode === 'email' && (
                    <div className="stack" style={{ marginTop: 14 }}>
                      <Field label="Son adresse, à faire épeler"><input type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" value={mail.email} onChange={(e) => setMail({ ...mail, email: e.target.value })} placeholder="prenom@entreprise.fr" /></Field>
                      <Field label="Objet"><input value={mail.objet} onChange={(e) => setMail({ ...mail, objet: e.target.value })} /></Field>
                      <Field label="Message"><textarea rows={11} value={mail.message} onChange={(e) => setMail({ ...mail, message: e.target.value })} /></Field>
                      <button className="btn primary" disabled={!!busy || !mail.email.trim()} onClick={envoyer}>{busy === 'email' ? <Spinner /> : null} Envoyer maintenant</button>
                    </div>
                  )}
                </div>

                <div className="card raised">
                  <h3 className="appel-titre">Après l'appel</h3>
                  <Field label="Notes (facultatif)"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ce qu'il a dit, ce qu'il veut…" /></Field>
                  <div className="appel-resultats">
                    <button className={`btn ${mode === 'rdv' ? 'primary' : 'green'}`} disabled={!!busy} onClick={() => { setMode(mode === 'rdv' ? null : 'rdv'); setDate(champ(dans(2, 10))); }}>RDV pris</button>
                    <button className={`btn ${mode === 'rappeler' ? 'primary' : ''}`} disabled={!!busy} onClick={() => { setMode(mode === 'rappeler' ? null : 'rappeler'); setDate(champ(dans(1, 10))); }}>À rappeler</button>
                    <button className="btn" disabled={!!busy} onClick={() => noter('injoignable')}>{busy === 'injoignable' ? <Spinner /> : null} Pas joint</button>
                    <button className="btn danger" disabled={!!busy} onClick={() => noter('pas_interesse')}>{busy === 'pas_interesse' ? <Spinner /> : null} Pas intéressé</button>
                    <button className={`btn ${mode === 'numero' ? 'primary' : ''}`} disabled={!!busy} onClick={() => setMode(mode === 'numero' ? null : 'numero')}>Mauvais numéro</button>
                    <button className="btn ghost" disabled={!!busy} onClick={suivante}>Passer</button>
                  </div>
                  {mode === 'rappeler' && (
                    <div className="stack" style={{ marginTop: 14 }}>
                      <div className="chips">{raccourcis().map(([label, d]) => <button key={label} className="chip" disabled={!!busy} onClick={() => noter('rappeler', { rappel_le: d.toISOString() })}>{label}</button>)}</div>
                      <div className="row"><input type="datetime-local" aria-label="Date et heure du rappel" value={date} onChange={(e) => setDate(e.target.value)} style={{ flex: 1 }} /><button className="btn primary" disabled={!!busy || !date} onClick={() => noter('rappeler', { rappel_le: new Date(date).toISOString() })}>Noter ce rappel</button></div>
                    </div>
                  )}
                  {mode === 'rdv' && (
                    <div className="row" style={{ marginTop: 14 }}><input type="datetime-local" aria-label="Date et heure du RDV" value={date} onChange={(e) => setDate(e.target.value)} style={{ flex: 1 }} /><button className="btn primary" disabled={!!busy || !date} onClick={() => noter('rdv', { rdv_le: new Date(date).toISOString() })}>Noter le RDV</button></div>
                  )}
                  {mode === 'numero' && (
                    <div className="row" style={{ marginTop: 14 }}><input type="tel" inputMode="tel" aria-label="Bon numéro, si tu l'as" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Bon numéro, si tu l'as" style={{ flex: 1 }} /><button className="btn primary" disabled={!!busy} onClick={() => noter('mauvais_numero', numero.trim() ? { telephone: numero.trim() } : {})}>Enregistrer</button></div>
                  )}
                </div>

                <details className="appel-fiche">
                  <summary>Voir la fiche complète</summary>
                  <div className="stack" style={{ marginTop: 12 }}>
                    <CompanyCard p={p} rules={rules} notify={notify} onChange={(x) => { prets.current.delete(x.id); setP({ ...p, ...x }); }} />
                    <AuditCard p={p} rules={rules} />
                  </div>
                </details>
              </>
            )}
          </div>

          <div className="stack">
            <h2 className="appel-titre">La suite ({vue.file.length})</h2>
            <div className="list">
              {vue.file.slice(0, 40).map((x) => (
                <button type="button" key={x.id} className={`item ${x.id === id ? 'on' : ''}`} aria-current={x.id === id ? 'true' : undefined} onClick={() => { setId(x.id); haut.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                  <span className="row between"><span className="name">{x.nom}</span><ScorePill score={x.score} temperature={x.temperature} /></span>
                  <span className="small">{x.motif}{x.ville ? ` · ${x.ville}` : ''}</span>
                </button>
              ))}
            </div>
            {vue.file.length > 40 && <p className="small">Et {vue.file.length - 40} autres, par ordre de priorité.</p>}
            {vue.plusTard.length > 0 && (
              <details>
                <summary className="appel-titre">Rappels prévus ({vue.plusTard.length})</summary>
                <div className="list" style={{ marginTop: 10 }}>
                  {vue.plusTard.map((x) => <button type="button" key={x.id} className={`item ${x.id === id ? 'on' : ''}`} onClick={() => setId(x.id)}><span className="name">{x.nom}</span><span className="small">{quand(x.rappel_le)}{(x.appels || []).at(-1)?.notes ? ` · ${x.appels.at(-1).notes.slice(0, 80)}` : ''}</span></button>)}
                </div>
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
