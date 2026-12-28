import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtTime, STATUT_LABELS } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Field, Spinner, Chargement } from '../ui.jsx';

export default function Hunt({ status, rules, notify, refresh, go }) {
  const [s, setS] = useState(null);
  const [secteurs, setSecteurs] = useState([]);
  const [zones, setZones] = useState('');
  const [tranches, setTranches] = useState([]);
  const [max, setMax] = useState(25);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState({ siren: '', site: '', nom: '', ville: '' });
  const [hunt, setHunt] = useState(status?.hunt || null);

  // Journal complet de la chasse (le statut général n'en garde que les dernières lignes) : toutes les 4 secondes
  // pendant une chasse, toutes les 20 secondes sinon.
  const chargerChasse = useCallback(() => api.get('/hunt').then(setHunt).catch(() => {}), []);
  useRafraichir(chargerChasse, hunt?.running ? 4000 : 20000);

  const [erreur, setErreur] = useState(null);
  const charger = useCallback(() => api.get('/settings').then((st) => {
      setS(st); setErreur(null);
      setSecteurs(st.hunt.secteurs);
      setZones(st.hunt.zones.join(', '));
      setTranches(st.hunt.tranches);
      setMax(st.hunt.max);
    }).catch(setErreur), []);
  useEffect(() => { charger(); }, [charger]);

  const toggle = (list, set, v) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const launch = async () => {
    setBusy(true);
    try {
      setHunt(await api.post('/hunt', { secteurs, zones: zones.split(/[,;]+/).map((z) => z.trim()).filter(Boolean), tranches, max, remember: true }));
      notify('Chasse lancée : les entreprises sont analysées en arrière-plan');
      refresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const addManual = async () => {
    setBusy(true);
    try {
      const p = await api.post('/prospects', manual);
      notify(`${p.nom} ajouté (${p.statut === 'approuve' ? 'approuvé' : (STATUT_LABELS[p.statut] || p.statut).toLowerCase()})`);
      setManual({ siren: '', site: '', nom: '', ville: '' });
      refresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(false);
    }
  };

  if (!s) return <Chargement erreur={erreur} onRetry={charger} quoi="la chasse" />;
  const groups = Object.entries(rules.GROUPES);
  const pct = hunt?.target ? Math.round((hunt.examined / hunt.target) * 100) : 0;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Chasse</h1>
        <p className="subtitle">
          Choisis des métiers et une zone : le QG trouve les entreprises dans l'annuaire officiel, regarde leur site,
          repère ce qui leur manque et leur écrit un message. Les messages sans défaut partent seuls.
          {status && !status.search.configured && !status.ai.configured ? ' Les sites ne sont pas cherchés tant que la recherche web n\'est pas branchée (Réglages).' : ''}
        </p>
      </div>

      <div className="split">
        <div className="card stack">
          {groups.map(([g, label]) => (
            <div key={g}>
              <p className="eyebrow">{label}</p>
              <div className="chips">
                {rules.SECTEURS.filter((x) => x.groupe === g).map((x) => (
                  <button key={x.id} className={`chip ${secteurs.includes(x.id) ? 'on' : ''}`} onClick={() => toggle(secteurs, setSecteurs, x.id)}>{x.label}</button>
                ))}
              </div>
            </div>
          ))}
          <Field label="Zones" hint="Départements (76, 27), codes postaux (76000) ou villes (Rouen), séparés par des virgules.">
            <input value={zones} onChange={(e) => setZones(e.target.value)} placeholder="76, 27, Paris" />
          </Field>
          <div>
            <p className="eyebrow">Taille</p>
            <div className="chips">
              {rules.TRANCHES_ORDRE.map((code) => [code, rules.TRANCHES[code]]).map(([code, label]) => (
                <button key={code} className={`chip ${tranches.includes(code) ? 'on' : ''}`} onClick={() => toggle(tranches, setTranches, code)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="row">
            <Field label="Nombre d'entreprises"><input type="number" min="1" max="200" value={max} onChange={(e) => setMax(+e.target.value)} style={{ width: 120 }} /></Field>
            <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={busy || hunt?.running || !secteurs.length} onClick={launch}>
              {hunt?.running ? <><Spinner /> En cours…</> : 'Lancer la chasse'}
            </button>
          </div>
          <p className="small">Ces choix servent aussi à la chasse automatique quotidienne ({s.dailyHunt.enabled ? `chaque jour ouvré à ${s.dailyHunt.hour} h` : 'désactivée'}, voir Réglages).</p>
        </div>

        <div className="stack">
          <div className="card">
            <div className="row between">
              <p className="eyebrow" style={{ margin: 0 }}>Dernière chasse</p>
              {hunt?.startedAt && <span className="small">{fmtTime(hunt.startedAt)}</span>}
            </div>
            {hunt?.startedAt ? (
              <>
                <div className="row between" style={{ margin: '10px 0 6px' }}>
                  <span>{hunt.examined} / {hunt.target} analysées · <b>{hunt.added}</b> ajoutées</span>
                  {hunt.running
                    ? <button className="btn sm danger" onClick={async () => { try { setHunt(await api.post('/hunt/cancel')); notify('Chasse arrêtée'); } catch (e) { notify(e.message, true); } }}>Arrêter</button>
                    : <button className="btn sm" onClick={() => go('review')}>Voir les messages</button>}
                </div>
                <div className="bar"><div style={{ width: `${hunt.running ? pct : 100}%` }} /></div>
                <div className="log" style={{ marginTop: 12 }}>
                  {hunt.log.slice().reverse().map((l, i) => <div key={i}><time>{new Date(l.date).toLocaleTimeString('fr-FR')}</time>{l.msg}</div>)}
                </div>
              </>
            ) : <p className="small">Aucune chasse lancée depuis le démarrage.</p>}
            {status?.search.configured && status.search.quota.limit != null && (
              <p className="small" style={{ marginTop: 10 }}>Recherches web : {status.search.quota.used} sur {status.search.quota.limit} ce mois-ci.</p>
            )}
          </div>

          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Ajouter une entreprise précise</p>
            <div className="grid g2">
              <Field label="Site"><input value={manual.site} onChange={(e) => setManual({ ...manual, site: e.target.value })} placeholder="dupont-batiment.fr" /></Field>
              <Field label="Numéro SIREN"><input value={manual.siren} onChange={(e) => setManual({ ...manual, siren: e.target.value })} placeholder="123 456 789" /></Field>
              <Field label="Nom"><input value={manual.nom} onChange={(e) => setManual({ ...manual, nom: e.target.value })} /></Field>
              <Field label="Ville"><input value={manual.ville} onChange={(e) => setManual({ ...manual, ville: e.target.value })} /></Field>
            </div>
            <button className="btn" disabled={busy || !(manual.site || manual.siren || manual.nom)} onClick={addManual}>{busy ? <Spinner /> : '+'} Analyser et ajouter</button>
          </div>
        </div>
      </div>
    </div>
  );
}
