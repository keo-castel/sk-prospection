// Saisie d'un devis (nouveau, ou encore en brouillon). Ce qui est tapé est gardé sur l'appareil jusqu'à l'enregistrement.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Field, Pill, Spinner } from '../ui.jsx';
import { euro } from './format.js';
import { garderBrouillon, effacerBrouillon } from './brouillons.js';
import { useDialogue } from './Dialogue.jsx';

const n = (v) => Number(String(v ?? '').replace(',', '.')) || 0;
const VIDE = { client_id: '', objet: '', lignes: [], delai: '', notes: '', note_interne: '', retractation: false };
const CHAMPS = ['id', 'client_id', 'objet', 'lignes', 'acompte_pct', 'validite_jours', 'delai', 'notes', 'note_interne', 'retractation'];
// Champs modifiables d'un devis enregistré. La note des premiers devis d'Awa, mise dans les remarques, passe en note interne.
export function pourEdition(d) {
  const x = Object.fromEntries(CHAMPS.filter((k) => d[k] != null).map((k) => [k, d[k]]));
  return /^Préparé par Awa/.test(x.notes || '') ? { ...x, note_interne: [x.note_interne, x.notes].filter(Boolean).join('\n'), notes: '' } : x;
}

export default function DevisEditor({ notify, settings, initial, cle, repris, onDone }) {
  const [clients, setClients] = useState([]);
  const depart = useRef({ ...VIDE, acompte_pct: settings.acompte, validite_jours: settings.validiteDevis, ...initial });
  const [d, setD] = useState(depart.current);
  const [busy, setBusy] = useState(false);
  const [fenetre, demander] = useDialogue();
  const change = useRef(!!repris);
  useEffect(() => { api.get('/gestion/clients').then(setClients).catch(() => {}); }, []);
  const maj = (patch) => setD((x) => { const y = { ...x, ...patch }; change.current = true; garderBrouillon(cle, y); return y; });
  const setLigne = (i, patch) => maj({ lignes: d.lignes.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const co = settings.cotraitant?.actif;
  const prenom = (x, sinon) => (x || '').split(' ')[0] || sinon;
  const nomP = { principal: prenom(settings.emetteur?.nom, 'Toi'), cotraitant: prenom(settings.cotraitant?.nom, 'Associé') };
  const pct = Number(settings.partage ?? 50);
  const add = (item) => maj({ lignes: [...d.lignes, { libelle: item?.libelle || '', quantite: 1, prix: item?.prix || '', mode: item?.mode || 'unique', prestataire: co ? 'partage' : 'principal' }] });
  const total = (l) => Math.round(n(l.quantite) * n(l.prix) * 100) / 100;
  // Part d'un prestataire : ses lignes, plus sa part des lignes faites à deux (le principal arrondi au centime).
  const montant = (l, pid) => {
    const t = total(l);
    const k = l.prestataire || 'principal';
    if (k !== 'partage') return k === pid ? t : 0;
    const p = Math.round(t * (l.part ?? pct)) / 100;
    return pid === 'principal' ? p : t - p;
  };
  const somme = (mode, f = total) => d.lignes.filter((l) => (l.mode === 'mensuel') === (mode === 'mensuel')).reduce((t, l) => t + f(l), 0);
  const part = (pid, mode) => somme(mode, (l) => montant(l, pid));
  const unique = somme('unique');
  const mensuel = somme('mensuel');

  const save = async () => {
    setBusy(true);
    try {
      const body = { ...d, acompte_pct: n(d.acompte_pct), validite_jours: n(d.validite_jours), lignes: d.lignes.map((l) => ({ ...l, quantite: n(l.quantite), prix: n(l.prix) })) };
      const out = d.id ? await api.patch(`/gestion/devis/${d.id}`, body) : await api.post('/gestion/devis', body);
      effacerBrouillon(cle);
      notify('Devis enregistré (brouillon)');
      onDone(out);
    } catch (e) { notify(e.message, true); setBusy(false); }
  };
  const fermer = () => { if (change.current) garderBrouillon(cle, d, false); onDone(null); };
  const effacer = async () => {
    if (await demander({ titre: d.id ? 'Abandonner tes modifications ?' : 'Effacer cette saisie ?', texte: d.id ? 'Le devis enregistré reste comme avant.' : "Ce devis n'a jamais été enregistré : il sera perdu.", bouton: 'Effacer', danger: true })) { effacerBrouillon(cle); onDone(null); }
  };
  const sansPrix = d.lignes.some((l) => !(n(l.prix) > 0));
  return (
    <div className="card stack">
      {fenetre}
      <p className="eyebrow" style={{ margin: 0 }}>{d.id ? 'Modifier le devis' : 'Nouveau devis'}</p>
      {repris && <div className="notice info">Repris là où tu t'étais arrêté. Pense à enregistrer.</div>}
      <div className="grid g2">
        <Field label="Client">
          <select value={d.client_id} onChange={(e) => maj({ client_id: e.target.value })}>
            <option value="">Choisir…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select>
        </Field>
        <Field label="Objet"><input value={d.objet} onChange={(e) => maj({ objet: e.target.value })} placeholder="Création de votre site et automatisation des demandes de devis" /></Field>
      </div>
      <div>
        <p className="small">Ajouter depuis ton catalogue :</p>
        <div className="chips">{settings.catalogue.map((c) => <button key={c.id} className="chip" onClick={() => add(c)}>+ {c.libelle.split(' (')[0]} · {c.prix ? euro(c.prix) : 'prix à définir'}{c.mode === 'mensuel' ? '/mois' : ''}</button>)}<button className="chip" onClick={() => add()}>+ Ligne libre</button></div>
      </div>
      {d.lignes.length > 0 && (
        <table className={`t lignes-devis ${co ? 'a-deux' : ''}`}>
          <thead><tr><th>Désignation</th><th style={{ width: 80 }}>Qté</th><th style={{ width: 120 }}>Prix unitaire</th><th style={{ width: 130 }}>Facturation</th>{co && <th style={{ width: 150 }}>Réalisé par</th>}<th /></tr></thead>
          <tbody>{d.lignes.map((l, i) => (
            <tr key={i}>
              <td className="l-nom" data-label="Désignation"><input value={l.libelle} onChange={(e) => setLigne(i, { libelle: e.target.value })} aria-label="Désignation" /></td>
              <td className="l-qte" data-label="Quantité"><input type="number" inputMode="decimal" min="0" step="any" value={l.quantite} onChange={(e) => setLigne(i, { quantite: e.target.value })} aria-label="Quantité" /></td>
              <td className="l-prix" data-label="Prix unitaire (€)"><input type="number" inputMode="decimal" min="0" step="0.01" value={l.prix} onChange={(e) => setLigne(i, { prix: e.target.value })} aria-label="Prix unitaire" /></td>
              <td className="l-mode" data-label="Facturation"><select value={l.mode} onChange={(e) => setLigne(i, { mode: e.target.value })} aria-label="Facturation"><option value="unique">Une fois</option><option value="mensuel">Par mois</option></select></td>
              {co && <td className="l-qui" data-label="Réalisé par"><select value={l.prestataire || 'principal'} onChange={(e) => setLigne(i, { prestataire: e.target.value })} aria-label="Réalisé par"><option value="partage">À deux ({l.part ?? pct}/{100 - (l.part ?? pct)})</option><option value="principal">{nomP.principal}</option><option value="cotraitant">{nomP.cotraitant}</option></select></td>}
              <td className="l-suppr"><button className="btn sm ghost" onClick={() => maj({ lignes: d.lignes.filter((_, j) => j !== i) })} aria-label={`Supprimer la ligne ${l.libelle || i + 1}`}>✕</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className="row"><Pill tone="copper">Mise en place : {euro(unique)}</Pill>{mensuel > 0 && <Pill tone="copper">Mensuel : {euro(mensuel)}/mois</Pill>}{n(d.acompte_pct) > 0 && unique > 0 && <Pill>Acompte : {euro((unique * n(d.acompte_pct)) / 100)}</Pill>}</div>
      {co && d.lignes.some((l) => ['cotraitant', 'partage'].includes(l.prestataire)) && (
        <p className="small">Co-traitance : chacun facture sa part. {['principal', 'cotraitant'].map((pid) => `${nomP[pid]} : ${euro(part(pid, 'unique'))}${part(pid, 'mensuel') ? ` + ${euro(part(pid, 'mensuel'))}/mois` : ''}`).join(' · ')}</p>
      )}
      <div className="grid g3">
        <Field label="Acompte (%)"><input type="number" inputMode="numeric" min="0" max="100" value={d.acompte_pct} onChange={(e) => maj({ acompte_pct: e.target.value })} /></Field>
        <Field label="Validité (jours)"><input type="number" inputMode="numeric" min="1" value={d.validite_jours} onChange={(e) => maj({ validite_jours: e.target.value })} /></Field>
        <Field label="Délai de réalisation"><input value={d.delai} onChange={(e) => maj({ delai: e.target.value })} placeholder="3 semaines" /></Field>
      </div>
      <Field label="Remarques (affichées sur le devis)"><textarea rows={2} value={d.notes} onChange={(e) => maj({ notes: e.target.value })} /></Field>
      <Field label="Note pour vous deux" hint="Le client ne la voit jamais : ni sur le devis, ni dans les e-mails."><textarea rows={2} value={d.note_interne} onChange={(e) => maj({ note_interne: e.target.value })} /></Field>
      <div className="encadre stack">
        <label className="check"><input type="checkbox" checked={!!d.retractation} onChange={(e) => maj({ retractation: e.target.checked })} /> <span>Signé après un rendez-vous sur place, et client de 5 salariés ou moins</span></label>
        <p className="small">Dans ce cas, la loi donne souvent au client 14 jours pour changer d'avis. Si tu coches : le contrat reçoit l'article et le formulaire prévus, le client peut demander à commencer sans attendre, et aucun acompte n'est réclamé pendant 7 jours. Laisse décoché si vous ne vous êtes pas vus avant la signature.</p>
        {d.retractation && <div className="notice">Ce texte est à faire relire une fois par un juriste avant de t'y fier.</div>}
      </div>
      {sansPrix && d.lignes.length > 0 && <p className="small" style={{ color: 'var(--amber)' }}>Une ligne n'a pas de prix.</p>}
      <div className="row">
        <button className="btn primary" disabled={busy || !d.client_id || !d.lignes.length} onClick={save}>{busy ? <Spinner /> : null}Enregistrer</button>
        <button className="btn ghost" disabled={busy} onClick={fermer}>{change.current ? 'Finir plus tard' : 'Fermer'}</button>
        {change.current && <button className="btn ghost danger" disabled={busy} onClick={effacer}>{d.id ? 'Abandonner les modifications' : 'Effacer la saisie'}</button>}
      </div>
    </div>
  );
}
