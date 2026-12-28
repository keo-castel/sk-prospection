// Mode appel : une entreprise à la fois, la plus utile d'abord, avec le script, l'aperçu à envoyer pendant l'appel et
// le compte rendu en une touche. Pensé d'abord pour le téléphone, celui qui sert à appeler : la barre du bas reste sous
// le pouce, la fiche suivante arrive tout de suite, et rien ne se perd si le réseau coupe (voir appels-local.js).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtTime, couper, RESULTAT_LABELS } from '../api.js';
import { Empty, ScorePill, Spinner, Chargement, Erreur } from '../ui.jsx';
import { CompanyCard, AuditCard } from '../Prospect.jsx';
import { quand, heure, smsHref, telHref, agenda } from '../rdv.js';
import { DemandeSite, Decommander } from '../Demande.jsx';
import { lireBrouillon, garderBrouillon, effacerBrouillon, purgerBrouillons, lireSeance, garderSeance, lireEnvois, useEnvois, nouvelleCle } from '../appels-local.js';
import Script from '../appels/Script.jsx';
import Barre from '../appels/Barre.jsx';
import Bilan from '../appels/Bilan.jsx';

const contact = (p) => (p.dirigeant?.nom ? `${p.dirigeant.prenom || ''} ${p.dirigeant.nom}`.trim() : '');
const JOINTS = ['rdv', 'rappeler', 'pas_interesse', 'email'];
const s = (n) => (n > 1 ? 's' : '');

export default function Calls({ rules, notify, go, detail, setNbAppels }) {
  const [vue, setVue] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [seance, setSeance] = useState(lireSeance);
  const [id, setId] = useState(null);
  const [fiche, setFiche] = useState(null); // script, aperçu, message : préparés par le serveur
  const [ficheErreur, setFicheErreur] = useState(null);
  const [brouillon, setBrouillon] = useState({});
  const [mode, setMode] = useState(null); // 'rdv' | 'rappeler' | 'numero' | 'email'
  const [rdvNote, setRdvNote] = useState(null);
  const [liste, setListe] = useState(false); // téléphone : la liste à la place de la fiche
  const [busy, setBusy] = useState(null);
  const haut = useRef(null);
  const prets = useRef(new Map()); // fiches demandées au serveur, dont la suivante préparée d'avance
  const enregistres = useRef(new Map()); // compte rendu bien arrivé au serveur : fiche → heure
  const dernier = useRef(null);
  const charge = useRef(0);
  const change = useRef(0);
  const courant = useRef(null);
  courant.current = id;

  const majSeance = useCallback((fn) => setSeance((x) => { const n = fn(x); garderSeance(n); return n; }), []);
  const charger = useCallback((x) => {
    if (!prets.current.has(x)) prets.current.set(x, api.get(`/telephone/${encodeURIComponent(x)}`).catch((e) => { prets.current.delete(x); throw e; }));
    return prets.current.get(x);
  }, []);

  // ---------- Passer d'une fiche à l'autre ----------
  const ouvrir = useCallback((x) => {
    change.current = Date.now();
    setMode(null); setRdvNote(null); setListe(false); setFicheErreur(null);
    setBrouillon(x ? lireBrouillon(x) : {});
    setId(x);
    majSeance((z) => ({ ...z, courant: x, passes: z.passes.filter((y) => y !== x) }));
    setTimeout(() => haut.current?.scrollIntoView({ block: 'start' }), 0);
  }, [majSeance]);

  const load = useCallback(async () => {
    const t0 = Date.now();
    try {
      const v = await api.get('/telephone', { delai: 30000 });
      // Déjà notées ici, mais pas encore vues par cette réponse du serveur : elles ne reviennent pas dans la liste.
      const faites = new Set([...lireEnvois().filter((e) => !e.refus).map((e) => e.id), ...[...enregistres.current].filter(([, t]) => t > t0).map(([x]) => x)]);
      setVue({ ...v, file: v.file.filter((x) => !faites.has(x.id)), plusTard: v.plusTard.filter((x) => !faites.has(x.id)) });
      setErreur(null);
      charge.current = Date.now();
      // Onglet resté ouvert depuis hier : la séance repart de zéro.
      setSeance((z) => { const n = lireSeance(); return n.jour === z.jour ? z : n; });
    } catch (e) { setErreur(e); }
  }, []);
  useEffect(() => { purgerBrouillons(); load(); }, [load]);
  // Au retour sur la page (après un appel, par exemple), la liste n'est relue que si elle date de plus de trois minutes.
  useEffect(() => {
    const retour = () => { if (!document.hidden && Date.now() - charge.current > 180_000) load(); };
    document.addEventListener('visibilitychange', retour);
    return () => document.removeEventListener('visibilitychange', retour);
  }, [load]);

  const premiere = (file, z, sauf = null) => file.find((x) => x.id !== sauf && !z.passes.includes(x.id))?.id || null;

  // Première fiche : celle demandée (depuis Suivi ou l'accueil), celle dont l'appel était en cours, sinon la plus utile.
  useEffect(() => { if (detail) { ouvrir(detail); go('calls', null, { replace: true }); } }, [detail, go, ouvrir]);
  useEffect(() => {
    if (!vue || id || detail) return;
    const reprise = seance.courant && lireBrouillon(seance.courant).appele && [...vue.file, ...vue.plusTard].some((x) => x.id === seance.courant) ? seance.courant : null;
    const x = reprise || premiere(vue.file, seance);
    if (x) ouvrir(x);
  }, [vue]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (vue) setNbAppels?.(vue.file.length); }, [vue, setNbAppels]);

  // Script et aperçu de la fiche ouverte, puis ceux de la suivante, d'avance.
  const suivanteId = vue ? premiere(vue.file, seance, id) : null;
  const lireFiche = useCallback((x) => charger(x).then((r) => { if (courant.current === x) { setFiche(r); setFicheErreur(null); } }).catch((e) => { if (courant.current === x) setFicheErreur(e); }), [charger]);
  useEffect(() => { if (id) lireFiche(id); }, [id, lireFiche]);
  // Réseau revenu : le script qui manquait se recharge tout seul.
  useEffect(() => {
    if (!ficheErreur || !id) return undefined;
    const encore = () => lireFiche(id);
    window.addEventListener('online', encore);
    return () => window.removeEventListener('online', encore);
  }, [ficheErreur, id, lireFiche]);
  useEffect(() => { if (suivanteId && fiche?.id === id) charger(suivanteId).catch(() => {}); }, [suivanteId, fiche, id, charger]);

  const majBrouillon = (patch) => { setBrouillon((b) => ({ ...b, ...patch })); garderBrouillon(id, patch); };

  // ---------- Compte rendu ----------
  const compter = (x, resultat, cle, rdvLe = null) => {
    majSeance((z) => ({ ...z, faits: [...z.faits, { cle, id: x.id, nom: x.nom, resultat }] }));
    setVue((v) => {
      const j = v.compteurs; const joint = JOINTS.includes(resultat) ? 1 : 0; const rdv = resultat === 'rdv' ? 1 : 0;
      const plus = (c) => ({ appels: c.appels + 1, joints: c.joints + joint, rdv: c.rdv + rdv });
      return {
        ...v, file: v.file.filter((y) => y.id !== x.id), plusTard: v.plusTard.filter((y) => y.id !== x.id),
        rdv: rdvLe ? [...v.rdv, { ...x, rdv_le: rdvLe }].sort((a, b) => a.rdv_le.localeCompare(b.rdv_le)) : v.rdv,
        compteurs: { jour: plus(j.jour), semaine: plus(j.semaine) },
      };
    });
  };
  const avancer = (sauf) => ouvrir(premiere(vue.file, seance, sauf));

  // Le serveur a enregistré : le message dit la date exacte du prochain essai.
  const envois = useEnvois((e, r) => {
    enregistres.current.set(e.id, Date.now());
    prets.current.delete(e.id);
    if (dernier.current?.cle === e.cle) {
      notify({
        rdv: `RDV noté : ${r.rdv_le ? quand(r.rdv_le) : r.nom}`,
        rappeler: `${r.nom} : à rappeler ${r.rappel_le ? quand(r.rappel_le) : ''}`,
        injoignable: r.statut === 'ecarte' ? `${r.nom} : quatre essais sans réponse, on arrête` : `${r.nom} : pas joint, nouvel essai ${quand(r.rappel_le)}`,
        pas_interesse: `${r.nom} : pas intéressé, c'est noté`,
      }[e.corps.resultat], false, { label: 'Annuler', run: dernier.current.defaire });
    }
    if (!lireEnvois().length && (enregistres.current.size % 10 === 0 || !vue?.file.length)) load();
  });

  const defaire = async (e, x, notes) => {
    dernier.current = null;
    try {
      await envois.annuler(e);
      enregistres.current.delete(e.id); prets.current.delete(e.id);
      garderBrouillon(e.id, { notes, appele: true });
      majSeance((z) => ({ ...z, faits: z.faits.filter((f) => f.cle !== e.cle) }));
      setVue((v) => ({ ...v, file: [x, ...v.file.filter((y) => y.id !== x.id)], rdv: e.corps.resultat === 'rdv' ? v.rdv.filter((y) => y.id !== x.id) : v.rdv }));
      ouvrir(e.id);
      notify(`Annulé : tu es revenu sur ${e.nom}`);
      load();
    } catch (err) { notify(err.message, true); }
  };

  const noter = (resultat, corps = {}) => {
    // Double appui : le second ne doit pas compter pour l'entreprise suivante, qui vient d'arriver à l'écran.
    if (!base || Date.now() - change.current < 500) return;
    const x = base; const notes = brouillon.notes || '';
    const e = { cle: nouvelleCle(), id: x.id, nom: x.nom, fait_le: new Date().toISOString(), corps: { resultat, notes, ...corps } };
    dernier.current = { cle: e.cle, defaire: () => defaire(e, x, notes) };
    effacerBrouillon(x.id);
    notify(`${x.nom} : ${RESULTAT_LABELS[resultat]}, c'est noté`, false, { label: 'Annuler', run: dernier.current.defaire });
    compter(x, resultat, e.cle, corps.rdv_le);
    envois.ajouter(e);
    // Un RDV se met à l'agenda avant de continuer ; pour le reste, on enchaîne.
    if (resultat === 'rdv') { change.current = Date.now(); setMode(null); setBrouillon({}); setRdvNote({ ...x, rdv_le: corps.rdv_le }); } else avancer(x.id);
  };

  const mauvaisNumero = async (telephone) => {
    const x = base; const cle = nouvelleCle();
    setBusy('numero');
    try {
      const r = await api.post(`/prospects/${x.id}/appel`, { resultat: 'mauvais_numero', notes: brouillon.notes || '', cle, ...(telephone ? { telephone } : {}) }, { delai: 20000 });
      prets.current.delete(x.id);
      if (r.telephone && r.telephone !== x.telephone && r.statut !== 'ecarte') {
        setVue((v) => ({ ...v, file: v.file.map((y) => (y.id === x.id ? { ...y, telephone: r.telephone } : y)) }));
        if (courant.current === x.id) { setFiche((f) => (f?.id === x.id ? { ...f, telephone: r.telephone, phones: r.phones, appels: r.appels } : f)); setMode(null); majBrouillon({ appele: false }); lireFiche(x.id); }
        notify(`On essaie le ${r.telephone}`);
      } else {
        enregistres.current.set(x.id, Date.now());
        effacerBrouillon(x.id); compter(x, 'mauvais_numero', cle);
        notify(`${x.nom} : mauvais numéro, c'est noté`);
        if (courant.current === x.id) avancer(x.id);
      }
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };

  const envoyerEmail = async (mail) => {
    const x = base;
    setBusy('email');
    try {
      await api.post(`/prospects/${x.id}/appel/email`, { ...mail, notes: brouillon.notes || '' });
      enregistres.current.set(x.id, Date.now()); prets.current.delete(x.id);
      effacerBrouillon(x.id); compter(x, 'email', nouvelleCle());
      notify(`E-mail envoyé à ${mail.email}`);
      // Pendant l'envoi, tu as pu ouvrir une autre fiche : on n'y touche pas.
      if (courant.current === x.id) avancer(x.id);
    } catch (err) { notify(err.message, true); } finally { setBusy(null); }
  };

  const passer = () => {
    if (Date.now() - change.current < 500) return;
    const z = { ...seance, passes: [...seance.passes.filter((y) => y !== id), id] };
    const x = premiere(vue.file, z);
    ouvrir(x);
    majSeance((y) => ({ ...y, passes: z.passes }));
  };
  const reprendre = () => { const x = vue.file.find((y) => seance.passes.includes(y.id))?.id || null; majSeance((z) => ({ ...z, passes: [] })); setTimeout(() => ouvrir(x), 0); };

  // Deuxième appui trop rapide : il tomberait sur un bouton de résultat qui vient d'apparaître (voir change).
  if (!vue) return <div className="stack appel-page"><div className="appel-tete"><button type="button" className="btn ghost sm appel-tel" onClick={() => go('home')}>← Quitter</button><h1 className="title">À appeler</h1></div><Chargement erreur={erreur} onRetry={load} quoi="la liste des appels" /></div>;

  const ligne = [...vue.file, ...vue.plusTard].find((x) => x.id === id) || null;
  const p = fiche?.id === id ? fiche : null;
  // La ligne de la liste suffit pour appeler : le script peut arriver une seconde après.
  const base = rdvNote || (ligne || p ? { ...(ligne || {}), ...(p || {}), telephone: ligne?.telephone || p?.telephone } : null);
  const c = vue.compteurs;
  const total = seance.faits.length + vue.file.length;
  const position = Math.min(total, seance.faits.length + vue.file.filter((x) => seance.passes.includes(x.id)).length + (rdvNote ? 0 : 1));
  const fini = !id;
  const autres = (base?.phones || []).filter((t) => t !== base.telephone && !(base.phones_ko || []).includes(t));
  const appels = (base?.appels || []).slice().reverse();
  const note = appels.find((a) => a.notes);
  const avant = appels.filter((a) => a !== note);
  const rdvJour = vue.rdv.find((x) => new Date(x.rdv_le).toDateString() === new Date().toDateString() && new Date(x.rdv_le) > new Date());
  const compteurs = <>Aujourd'hui : <b>{c.jour.appels}</b> appel{s(c.jour.appels)}, <b>{c.jour.joints}</b> joint{s(c.jour.joints)}, <b>{c.jour.rdv}</b> RDV</>;

  return (
    <div className={`stack appel-page ${liste ? 'liste-ouverte' : ''} ${fini ? 'fini' : ''} ${brouillon.appele || mode ? 'apres' : ''}`} ref={haut}>
      <div className="appel-tete">
        <button type="button" className="btn ghost sm appel-tel" onClick={() => (liste ? setListe(false) : go('home'))}>{liste ? '← Retour à la fiche' : '← Quitter'}</button>
        <h1 className="title">À appeler</h1>
        {!fini && total > 0 && !liste && (ligne && vue.file.some((x) => x.id === id) || rdvNote ? <span className="appel-rang"><b>{position}</b> sur {total}</span> : <span className="appel-rang">Hors liste</span>)}
        <span className="small appel-pc">{compteurs} · sur 7 jours : {c.semaine.appels} appel{s(c.semaine.appels)}, {c.semaine.joints} joint{s(c.semaine.joints)}, {c.semaine.rdv} RDV</span>
        {!liste && <button type="button" className="btn sm appel-tel" onClick={() => setListe(true)}>Liste</button>}
      </div>
      {total > 0 && <div className="bar appel-tete-barre" aria-hidden="true"><div style={{ width: `${Math.round((seance.faits.length / total) * 100)}%` }} /></div>}

      {envois.attente.length > 0 && <EnAttente envois={envois} onRevoir={(e) => { garderBrouillon(e.id, { notes: e.corps.notes, appele: true }); envois.oublier(e.cle); majSeance((z) => ({ ...z, faits: z.faits.filter((f) => f.cle !== e.cle) })); load(); ouvrir(e.id); }} />}
      {erreur && <div className="notice small">La liste n'a pas pu être mise à jour : {erreur.message} <button type="button" className="btn sm" onClick={load}>Réessayer</button></div>}

      {rdvJour && !liste && !fini && <p className="small vert appel-tel" style={{ margin: 0 }}>Ton RDV du jour : {heure(rdvJour.rdv_le)}, {rdvJour.nom}</p>}
      {vue.rdv.length > 0 && (
        <div className="notice ok appel-rdv">
          {vue.rdv.map((x) => <div key={x.id} className="row between"><span>RDV {quand(x.rdv_le)} : <b>{x.nom}</b>{x.telephone ? <>, <a href={telHref(x.telephone)}>{x.telephone}</a></> : ''}</span><a href={agenda(x)} target="_blank" rel="noreferrer">Mettre dans l'agenda</a></div>)}
        </div>
      )}

      <div className="split appel">
        <div className="stack appel-fiche-col">
          {fini && (!seance.faits.length && !vue.file.length && !vue.plusTard.length && !vue.rdv.length
            ? <Empty>Personne à appeler pour l'instant. Les entreprises sans réponse à nos e-mails, et celles qui demandent un appel, arriveront ici toutes seules.</Empty>
            : <Bilan seance={seance} vue={vue} onReprendre={reprendre} onListe={() => setListe(true)} onAccueil={() => go('home')} />)}
          {!fini && !base && <Chargement erreur={ficheErreur} onRetry={() => lireFiche(id)} quoi="cette fiche" lignes={3} />}
          {!fini && base && (
            <>
              <div className="card raised appel-carte">
                <p className="appel-motif">{rdvNote ? `RDV pris ${quand(rdvNote.rdv_le)}` : ligne?.motif || (base.rappel_le ? `Rappel prévu ${quand(base.rappel_le)}` : 'Appel choisi par toi')}</p>
                <h2 className="h3">{base.nom}</h2>
                <p className="small" style={{ margin: 0 }}>{[contact(base), base.ville, rules.SECTEURS.find((x) => x.id === base.secteur)?.label].filter(Boolean).join(' · ')}</p>
                <DemandeSite p={base} />
                <Decommander p={base} notify={notify} onChange={(x) => { prets.current.delete(x.id); setFiche((f) => (f?.id === x.id ? { ...f, rdv_a_decommander: null } : f)); load(); }} />
                {base.rappel_demande?.message && <div className="notice info">Son message : « {base.rappel_demande.message} »</div>}
                {base.reponse_extrait && !base.rappel_demande && !base.demande_site && <div className="notice info">Sa réponse : « {couper(base.reponse_extrait, 400)} »</div>}
                {note && <div className="appel-note"><span className="small">Dernière note, {fmtTime(note.date)} ({RESULTAT_LABELS[note.resultat] || note.resultat})</span>{note.notes}</div>}
                {base.notes && <div className="appel-note"><span className="small">Note de la fiche</span>{base.notes}</div>}
                {base.site_douteux && <div className="notice">Le site trouvé n'est peut-être pas le leur : n'en parle pas avant d'avoir vérifié avec eux.</div>}
                {avant.length > 0 && (
                  <details className="technique">
                    <summary>{note ? 'Les autres appels' : avant.length > 1 ? `Les ${avant.length} appels d'avant` : "L'appel d'avant"}</summary>
                    {avant.slice(0, 6).map((a) => <p key={a.date} className="small" style={{ margin: '6px 0 0' }}>{fmtTime(a.date)} : {RESULTAT_LABELS[a.resultat] || a.resultat}{a.notes ? `. ${a.notes}` : ''}</p>)}
                  </details>
                )}
                {autres.length > 0 && <p className="small" style={{ margin: 0 }}>Autre numéro : {autres.map((t) => <a key={t} className="lien-tel" href={telHref(t)} onClick={() => majBrouillon({ appele: true })}>{t}</a>)}</p>}
              </div>

              {!p ? <Chargement erreur={ficheErreur} onRetry={() => lireFiche(id)} quoi="le script" lignes={3} /> : (
                <>
                  <Script key={id} texte={p.script} notify={notify} />
                  <div className="card">
                    <h3 className="appel-titre">L'aperçu à lui montrer</h3>
                    {p.apercu_lien ? (
                      <div className="row">
                        {p.mobile && p.sms && <a className="btn" href={smsHref(p.mobile, p.sms)}>Envoyer par SMS</a>}
                        <button type="button" className="btn" onClick={() => setMode('email')}>Envoyer par e-mail</button>
                        <a className="btn ghost" href={`${p.apercu_lien}#qg`} target="_blank" rel="noreferrer">Voir l'aperçu</a>
                      </div>
                    ) : <p className="small" style={{ margin: 0 }}>Il s'ajoutera ici une fois son adresse publique remplie (Réglages, « Aperçu privé »). En attendant, « Il veut un e-mail » envoie un mot sans lien.</p>}
                  </div>
                  <details className="appel-fiche">
                    <summary>Voir la fiche complète</summary>
                    <div className="stack" style={{ marginTop: 12 }}>
                      <CompanyCard p={p} rules={rules} notify={notify} onChange={(x) => { prets.current.delete(x.id); setFiche((f) => ({ ...f, ...x })); }} />
                      <AuditCard p={p} rules={rules} />
                    </div>
                  </details>
                </>
              )}
              <Barre key={`barre-${id}`} p={base} brouillon={brouillon} maj={majBrouillon} mode={mode} setMode={setMode} busy={busy} rdvNote={rdvNote}
                onAppeler={(e) => { if (Date.now() - change.current < 500) { e.preventDefault(); return; } change.current = Date.now(); majBrouillon({ appele: true }); }}
                onNoter={noter} onNumero={mauvaisNumero} onEmail={envoyerEmail} onPasser={passer} onSuivant={() => avancer(base.id)} />
            </>
          )}
        </div>

        <div className="stack appel-liste">
          <p className="small appel-tel" style={{ margin: 0 }}>{compteurs}.<br />Sur 7 jours : {c.semaine.appels} appel{s(c.semaine.appels)}, {c.semaine.joints} joint{s(c.semaine.joints)}, {c.semaine.rdv} RDV.</p>
          <h2 className="appel-titre">{vue.file.length ? `À appeler, dans cet ordre (${vue.file.length})` : 'Plus personne dans la liste'}</h2>
          <div className="list">
            {vue.file.slice(0, 40).map((x) => (
              <button type="button" key={x.id} className={`item ${x.id === id ? 'on' : ''}`} aria-current={x.id === id ? 'true' : undefined} onClick={() => ouvrir(x.id)}>
                <span className="row between"><span className="name">{x.nom}</span><ScorePill score={x.score} temperature={x.temperature} /></span>
                <span className="small">{x.motif}{x.ville ? ` · ${x.ville}` : ''}{seance.passes.includes(x.id) ? ' · passée tout à l\'heure' : ''}</span>
              </button>
            ))}
          </div>
          {vue.file.length > 40 && <p className="small">Et {vue.file.length - 40} autres, par ordre de priorité.</p>}
          {vue.plusTard.length > 0 && (
            <details open={!vue.file.length || undefined}>
              <summary className="appel-titre">Rappels prévus plus tard ({vue.plusTard.length})</summary>
              <div className="list" style={{ marginTop: 10 }}>
                {vue.plusTard.map((x) => <button type="button" key={x.id} className={`item ${x.id === id ? 'on' : ''}`} onClick={() => ouvrir(x.id)}><span className="name">{x.nom}</span><span className="small">{quand(x.rappel_le)}{(x.appels || []).at(-1)?.notes ? ` · ${couper(x.appels.at(-1).notes, 80)}` : ''}</span></button>)}
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

// Comptes rendus pas encore arrivés au serveur : on le dit, sans empêcher de continuer.
function EnAttente({ envois, onRevoir }) {
  const [essai, setEssai] = useState(false);
  const refus = envois.attente.filter((e) => e.refus);
  const reste = envois.attente.filter((e) => !e.refus && e.essais);
  if (!refus.length && !reste.length) return null;
  return (
    <div className="notice appel-attente" role="status">
      {reste.length > 0 && (
        <div className="row between">
          <span>{reste.length > 1 ? `${reste.length} résultats attendent` : `« ${reste[0].nom} : ${RESULTAT_LABELS[reste[0].corps.resultat]} » attend`} le réseau. Rien n'est perdu, tu peux continuer.</span>
          <button type="button" className="btn sm" disabled={essai} onClick={async () => { setEssai(true); await envois.vider(); setEssai(false); }}>{essai ? <Spinner /> : null} Réessayer</button>
        </div>
      )}
      {refus.map((e) => <div key={e.cle} className="row between"><span>{e.nom} : le résultat n'a pas été accepté ({e.refus})</span><button type="button" className="btn sm" onClick={() => onRevoir(e)}>Revoir</button></div>)}
    </div>
  );
}
