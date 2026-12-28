import React, { useEffect, useState } from 'react';
import { api, adresseValide } from '../api.js';
import { Field, Spinner, Chargement, Technique } from '../ui.jsx';

export default function Settings({ status, notify, refresh }) {
  const [s, setS] = useState(null);
  const [opp, setOpp] = useState([]);
  const [newOpp, setNewOpp] = useState('');
  const [checks, setChecks] = useState(null);
  const [checking, setChecking] = useState(false);
  const [couts, setCouts] = useState(null);
  const [coutsErreur, setCoutsErreur] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [apercuKo, setApercuKo] = useState(null);
  const chargerCouts = () => api.get('/ia/couts').then((c) => { setCouts(c); setCoutsErreur(null); }).catch((e) => setCoutsErreur(e.message || 'erreur inconnue'));
  const runChecks = async () => {
    setChecking(true);
    try { setChecks(await api.post('/check')); } catch (err) { notify(err.message, true); } finally { setChecking(false); }
  };

  const charger = () => Promise.all([
    api.get('/settings').then((r) => { setS(r); setErreur(null); }).catch(setErreur),
    api.get('/opposition').then(setOpp).catch(() => {}),
  ]);
  useEffect(() => { charger(); chargerCouts(); }, []);

  const save = async (patch) => {
    try {
      setS(await api.patch('/settings', patch));
      notify('Enregistré');
      refresh();
      return true;
    } catch (err) {
      notify(err.message, true);
      return err.message;
    }
  };
  // Adresses e-mail des alertes : plusieurs possibles, séparées par une virgule.
  const adresses = (k) => (e) => {
    const v = e.target.value.trim();
    if (v === (s.alertes?.[k] || '')) return;
    const fausse = v.split(/[\s,;]+/).filter(Boolean).find((x) => !adresseValide(x));
    if (fausse) notify(`« ${fausse} » n'est pas une adresse complète : il faut par exemple prenom@exemple.fr`, true);
    else save({ alertes: { [k]: v } });
  };
  const opposer = async () => { try { setOpp(await api.post('/opposition', { value: newOpp })); setNewOpp(''); notify("Ajouté : plus aucun message ne partira vers cette adresse"); } catch (e) { notify(e.message, true); } };
  const retirer = async (o) => {
    if (!confirm(`Retirer « ${o} » de la liste d'opposition ?\n\nCette personne a demandé à ne plus être contactée. Ne la retire que si elle a changé d'avis.`)) return;
    try { setOpp(await api.del(`/opposition/${encodeURIComponent(o)}`)); notify(`${o} retiré de la liste`); } catch (e) { notify(e.message, true); }
  };
  const num = (k) => ({ type: 'number', defaultValue: s[k], onBlur: (e) => +e.target.value !== s[k] && save({ [k]: +e.target.value }) });
  const check = (k, label, extra) => (
    <label className="check"><input type="checkbox" checked={!!s[k]} onChange={(e) => save({ [k]: e.target.checked })} /> {label}{extra}</label>
  );

  if (!s) return <Chargement erreur={erreur} onRetry={charger} quoi="les réglages" lignes={6} />;
  const sd = s.sender;
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Réglages</h1>
        <p className="subtitle">Chaque réglage s'enregistre dès que tu quittes la case.</p>
      </div>

      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Signature</p>
        <div className="grid g3">
          {[['nom', 'Prénom et nom'], ['fonction', 'Fonction'], ['societe', 'Société'], ['telephone', 'Téléphone'], ['site', 'Site'], ['email', 'E-mail (affiché)'], ['appelant', 'Prénom de celui qui appelle'], ['base', 'Basés à (ex. Vernon et Elbeuf)']].map(([k, l]) => (
            <Field key={k} label={l}><input defaultValue={sd[k]} onBlur={(e) => e.target.value !== sd[k] && save({ sender: { [k]: e.target.value } })} /></Field>
          ))}
        </div>
        {!sd.nom && <div className="notice">Renseigne ton nom : le contrôle bloque les messages sans signature.</div>}
      </div>

      <div className="grid g2">
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Envoi automatique</p>
          {check('autoApprove', 'Approuver seuls les messages sans aucun défaut')}
          {check('autoRelance', 'Relancer tout seul ceux qui ne répondent pas (4 jours après, puis 10 jours après)')}
          {check('appelApresSequence', 'Sans réponse après les relances : passer la fiche dans « À appeler » (si un téléphone est connu)')}
          {check('dryRun', 'Mode test (les e-mails arrivent dans ma boîte, pas chez le prospect)')}
          {check('warmup', 'Augmenter peu à peu le nombre d\'e-mails par jour (conseillé pour une boîte neuve)')}
          {check('joursOuvres', 'Jours ouvrés seulement')}
          <div className="grid g2">
            <Field label="Nouveaux e-mails par jour (max)"><input {...num('dailyCap')} /></Field>
            <Field label="Relances par jour (max)"><input {...num('relanceCap')} /></Field>
            <Field label="Score minimum pour écrire (sur 100)"><input {...num('minScore')} /></Field>
            <Field label="Envoyer à partir de (heure)"><input {...num('activeFrom')} /></Field>
            <Field label="Jusqu'à (heure)"><input {...num('activeTo')} /></Field>
            <Field label="Attente entre deux e-mails, au moins (minutes)"><input {...num('minDelayMin')} /></Field>
            <Field label="Au plus (minutes)"><input {...num('maxDelayMin')} /></Field>
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Chasse automatique</p>
            <label className="check"><input type="checkbox" checked={s.dailyHunt.enabled} onChange={(e) => save({ dailyHunt: { enabled: e.target.checked } })} /> Chaque jour ouvré, chercher de nouvelles entreprises</label>
            <Field label="Heure"><input type="number" defaultValue={s.dailyHunt.hour} onBlur={(e) => save({ dailyHunt: { hour: +e.target.value } })} /></Field>
            <label className="check"><input type="checkbox" checked={s.dailyHunt.adaptee !== false} onChange={(e) => save({ dailyHunt: { adaptee: e.target.checked } })} /> Adapter la chasse à la file d'attente</label>
            <p className="small">Coché : la chasse garde environ une semaine de messages d'avance. Elle cherche moins d'entreprises, ou saute un jour, quand assez de messages attendent déjà. Décoché : elle cherche chaque jour le nombre réglé dans l'onglet Chasse.</p>
            <p className="small">Secteurs, zones et nombre : ceux du dernier lancement dans l'onglet Chasse.</p>
          </div>
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>SMS et LinkedIn</p>
            {check('sms', 'SMS pour les entreprises sans e-mail (portables uniquement)', !status?.sms.configured ? <span className="small"> · service d'envoi pas encore branché</span> : null)}
            <div className="grid g2">
              <Field label="SMS par jour"><input {...num('smsDailyCap')} /></Field>
              <Field label="Invitations LinkedIn / jour"><input {...num('linkedinDaily')} /></Field>
            </div>
          </div>
        </div>
      </div>

      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Alertes par e-mail</p>
        <p className="small" style={{ margin: 0 }}>Pour ne pas garder le QG ouvert : Inès t'écrit quand quelque chose de grave arrive (autopilote en pause, réponse sans suite depuis 24 h, facture en retard…) et t'envoie le résumé de la journée à l'heure de fin des envois.</p>
        <label className="check"><input type="checkbox" checked={!!s.alertes?.parEmail} onChange={(e) => save({ alertes: { parEmail: e.target.checked } })} /> M'écrire en cas d'alerte grave</label>
        <label className="check"><input type="checkbox" checked={!!s.alertes?.resume} onChange={(e) => save({ alertes: { resume: e.target.checked } })} /> M'envoyer le résumé du soir</label>
        <Field label="Adresse qui reçoit les alertes">
          <input type="email" defaultValue={s.alertes?.email || ''} placeholder="Vide : la boîte d'envoi du QG" onBlur={adresses('email')} />
        </Field>
        <Field label="Adresse de la personne qui appelle" hint="Elle reçoit la liste des appels chaque matin, les jours ouvrés. Vide : pas d'e-mail.">
          <input type="email" multiple inputMode="email" autoCapitalize="none" defaultValue={s.alertes?.appelant || ''} placeholder="prenom@exemple.fr" onBlur={adresses('appelant')} />
        </Field>
      </div>

      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Aperçu privé</p>
        <p className="small" style={{ margin: 0 }}>Une page préparée pour chaque entreprise, qui lui montre à quoi son site pourrait ressembler. Seul le lien permet de l'ouvrir, et le QG te dit quand elle a été regardée.</p>
        <label className="check"><input type="checkbox" checked={s.apercu?.actif !== false} onChange={(e) => save({ apercu: { actif: e.target.checked } })} /> Mettre le lien dans les relances et les réponses</label>
        <Field label="Adresse publique des aperçus" hint="L'adresse de ton site suivie de /apercu. Tant que c'est vide, les messages partent sans lien.">
          <input type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" defaultValue={s.apercu?.base || ''} placeholder="https://ton-site.fr/apercu" onBlur={async (e) => {
            const v = e.target.value.trim();
            if (v === (s.apercu?.base || '')) { setApercuKo(null); return; }
            const r = await save({ apercu: { base: v } });
            setApercuKo(r === true ? null : r);
          }} />
        </Field>
        {apercuKo && <p className="small alerte" style={{ margin: 0 }}>Pas enregistré : {apercuKo}</p>}
        {s.apercu?.base && !apercuKo && <p className="small" style={{ margin: 0 }}>Pour vérifier que l'adresse marche : « Tester les connexions », plus bas.</p>}
      </div>

      <div className="grid g2">
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Prix (affichés dans Arguments)</p>
          {[['site', 'Site web'], ['crm', 'CRM'], ['automation', 'Automatisations']].map(([k, l]) => (
            <Field key={k} label={l}><input defaultValue={s.prix[k]} placeholder="ex. à partir de …" onBlur={(e) => e.target.value !== s.prix[k] && save({ prix: { [k]: e.target.value } })} /></Field>
          ))}
          <Field label="Mes disponibilités pour un appel">
            <input defaultValue={s.disponibilites || ''} placeholder="ex. mardi et jeudi, 14 h–17 h" onBlur={(e) => e.target.value.trim() !== (s.disponibilites || '') && save({ disponibilites: e.target.value.trim() })} />
          </Field>
          <p className="small">Proposées dans les réponses aux prospects. Vide : la réponse leur demande le meilleur moment pour les appeler.</p>
        </div>
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Liste d'opposition ({opp.length})</p>
          <p className="small">Adresses, domaines ou numéros à ne jamais contacter. Une réponse « stop » les ajoute toute seule.</p>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input value={newOpp} onChange={(e) => setNewOpp(e.target.value)} placeholder="contact@exemple.fr, exemple.fr, 0612345678" />
            <button className="btn" disabled={!newOpp.trim()} onClick={opposer}>Ajouter</button>
          </div>
          <div className="chips">
            {opp.map((o) => <button key={o} className="chip" aria-label={`Retirer ${o} de la liste`} onClick={() => retirer(o)}>{o} ✕</button>)}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row between">
          <p className="eyebrow" style={{ margin: 0 }}>Connexions</p>
          <button className="btn sm" disabled={checking} onClick={runChecks}>{checking ? <Spinner /> : null}Tester les connexions</button>
        </div>
        {checks && (
          <div className="stack" style={{ gap: 6, margin: '12px 0' }}>
            {checks.map((c) => (
              <div key={c.label} className={`chk ${c.ok ? '' : c.skipped ? 'warn' : 'bad'}`}>
                <span>{c.ok ? '✓' : c.skipped ? '–' : '✕'}</span>
                <span><b style={{ color: 'var(--cream)' }}>{c.label}</b> : {c.detail}</span>
              </div>
            ))}
          </div>
        )}
        <div className="signals" style={{ marginTop: 10 }}>
          <div>IA : <b>{status?.ai.label} {status?.ai.configured ? `(${status.ai.model})` : '(pas encore branchée)'}</b></div>
          <div>Recherche de sites : <b>{status?.search.configured ? 'Tavily' : status?.ai.configured && status.ai.provider !== 'ollama' ? 'IA (recherche web)' : 'aucune'}</b></div>
          <div>Envoi : <b>{status?.autopilot.smtp ? (status.autopilot.boites?.length > 1 ? status.autopilot.boites.map((b) => `${b.adresse}${b.nouvelles ? ' (nouvelles conversations)' : ' (conversations en cours)'}`).join(' · ') : status.autopilot.from) : 'pas encore branché'}</b></div>
          <div>Réponses : <b>{status?.autopilot.imap ? 'lues automatiquement' : 'pas encore branché'}</b></div>
          <div>SMS : <b>{status?.sms.configured ? 'Brevo' : 'pas encore branché'}</b></div>
        </div>
        <Technique titre="Où mettre les clés">Les clés (IA, boîte mail, Tavily pour la recherche, Brevo pour les SMS) sont des variables : dans Netlify pour le site en ligne, dans le fichier .env sur ton ordinateur. Elles ne s'affichent jamais ici.</Technique>
        {status?.ai.routage?.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary className="small" style={{ cursor: 'pointer' }}>Quel modèle pour quelle tâche (le moins cher qui fait bien le travail)</summary>
            <table className="small" style={{ width: '100%', marginTop: 8, borderCollapse: 'collapse' }}>
              <tbody>
                {status.ai.routage.map((t) => (
                  <tr key={t.id} style={{ borderTop: '1px solid rgba(255,255,255,.08)' }}>
                    <td style={{ padding: '5px 6px 5px 0' }}><b>{t.qui}</b> · {t.quoi}</td>
                    <td style={{ padding: '5px 0', whiteSpace: 'nowrap', textAlign: 'right' }}>{t.niveauLabel} · effort {t.effort}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </div>

      {couts && (
        <CoutIA c={couts}>
          <Field label="Budget de l'IA par mois ($, 0 = sans limite)">
            <input type="number" min="0" defaultValue={s.budgetIA} onBlur={async (e) => {
              if (+e.target.value === s.budgetIA) return;
              await save({ budgetIA: +e.target.value });
              chargerCouts();
            }} />
          </Field>
        </CoutIA>
      )}
      {!couts && coutsErreur && (
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Coût de l'IA</p>
          <p style={{ margin: 0 }}>Le coût de l'IA n'a pas pu être chargé : {coutsErreur}. L'IA continue de tourner, seul l'affichage manque. La facture reste visible dans la console Anthropic.</p>
          <div><button className="btn sm ghost" onClick={chargerCouts}>Réessayer</button></div>
        </div>
      )}
    </div>
  );
}

// Coût de l'IA calculé par le QG à chaque appel (jetons × grille officielle). La facture qui fait foi est dans la console Anthropic.
const dollars = (v) => `${(v || 0).toFixed(2).replace('.', ',')} $`;
const jourFr = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
function CoutIA({ c, children }) {
  const debutMois = c.depuis && !c.depuis.endsWith('-01');
  const b = c.budget;
  const part = b ? Math.min(100, Math.round((100 * c.mois) / b.budget)) : 0;
  const taux = c.site.essais ? Math.round((100 * c.site.succes) / c.site.essais) : null;
  return (
    <div className="card stack">
      <p className="eyebrow" style={{ margin: 0 }}>Coût de l'IA</p>
      <div className="signals">
        <div>Aujourd'hui : <b>{dollars(c.aujourdhui)}</b></div>
        <div>Ce mois-ci : <b>{dollars(c.mois)}</b>{b ? ` sur ${b.budget} $ de budget (${part} %)` : ''}{debutMois ? ` (compté depuis le ${jourFr(c.depuis)})` : ''}</div>
        {taux !== null && <div>Sites trouvés par l'IA : <b>{taux} %</b> ({c.site.succes} sur {c.site.essais} recherches ; 36 % début décembre)</div>}
      </div>
      {children}
      {b && (
        <p className="small" style={{ margin: 0 }}>
          {b.fichesParJour < 5
            ? 'Budget du mois presque atteint : plus de chasse automatique jusqu\'au 1er. Les relances et les réponses continuent.'
            : b.fichesParJour < c.chasseMax
              ? `Pour tenir le budget, la chasse du jour est limitée à ${b.fichesParJour} entreprises (au lieu de ${c.chasseMax}).`
              : `Le budget laisse de la marge : jusqu'à ${b.fichesParJour} entreprises par jour de chasse d'ici la fin du mois.`}
          {` Coût d'une entreprise chassée : ${dollars(b.coutFiche)}${b.mesure ? ' (mesuré ce mois-ci)' : ' (estimation, mesuré dès 30 entreprises)'}.`}
        </p>
      )}
      {c.parTache.length > 0 ? (
        <table className="small" style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th style={{ padding: '4px 6px 4px 0', fontWeight: 600 }}>Ce mois-ci, par tâche</th>
              <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>Appels</th>
              <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>Recherches web</th>
              <th style={{ padding: '4px 0', fontWeight: 600, textAlign: 'right' }}>Coût</th>
            </tr>
          </thead>
          <tbody>
            {c.parTache.map((t) => (
              <tr key={t.tache} style={{ borderTop: '1px solid rgba(255,255,255,.08)' }}>
                <td style={{ padding: '5px 6px 5px 0' }}>{t.nom}</td>
                <td style={{ padding: '5px 6px', textAlign: 'right' }}>{t.appels}</td>
                <td style={{ padding: '5px 6px', textAlign: 'right' }}>{t.recherches || '–'}</td>
                <td style={{ padding: '5px 0', textAlign: 'right', whiteSpace: 'nowrap' }}>{dollars(t.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="small" style={{ margin: 0 }}>Aucun appel compté pour l'instant ce mois-ci.</p>
      )}
      <p className="small" style={{ margin: 0 }}>Calculé par le QG à partir des jetons de chaque appel et des prix officiels. La facture exacte est dans la console Anthropic (console.anthropic.com, rubrique Coûts).</p>
    </div>
  );
}
