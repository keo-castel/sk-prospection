// Gestion : clients, devis (signés en ligne), contrats, factures (acompte, solde, abonnements) et réglages.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field, Pill, Spinner, Stat, Empty, copy } from '../ui.jsx';
import DocView from '../gestion/DocView.jsx';
import SignaturePad from '../gestion/SignaturePad.jsx';
import { euro, dateFr, STATUTS_DOC, KINDS } from '../gestion/format.js';

const SUBS = [['dash', 'Tableau de bord'], ['clients', 'Clients'], ['devis', 'Devis'], ['factures', 'Factures'], ['contrats', 'Contrats'], ['reglages', 'Réglages']];
const StatutDoc = ({ s }) => { const [l, t] = STATUTS_DOC[s] || [s, '']; return <Pill tone={t}>{l}</Pill>; };

export default function Gestion({ notify, go }) {
  const [sub, setSub] = useState(() => sessionStorage.getItem('gestion-sub') || 'dash');
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(null); // document ouvert (id)
  const [newDevisFor, setNewDevisFor] = useState(() => sessionStorage.getItem('gestion-devis-client'));
  const choose = (s) => { setSub(s); setOpen(null); sessionStorage.setItem('gestion-sub', s); };
  const loadSettings = useCallback(() => api.get('/gestion/settings').then(setSettings).catch((e) => notify(e.message, true)), [notify]);
  useEffect(() => { loadSettings(); }, [loadSettings]);
  useEffect(() => { if (newDevisFor) { sessionStorage.removeItem('gestion-devis-client'); choose('devis'); } }, []); // eslint-disable-line

  if (!settings) return <Spinner />;
  const ctx = { notify, settings, loadSettings, open: (id) => setOpen(id), choose, newDevisFor, clearNewDevis: () => setNewDevisFor(null), startDevis: (clientId) => { setNewDevisFor(clientId); choose('devis'); } };
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div>
        <h1 className="title">Gestion</h1>
        <p className="subtitle" style={{ margin: 0 }}>Clients, devis signés en ligne, contrats et factures, au même endroit que la prospection.</p>
      </div>
      {settings.manques.length > 0 && (
        <div className="notice">
          Pour émettre des factures, il manque {settings.manques.join(', ')}. Les devis et contrats fonctionnent déjà (« SIRET en cours d'attribution »).{' '}
          <a href="#gestion" onClick={(e) => { e.preventDefault(); choose('reglages'); }}>Compléter</a>
        </div>
      )}
      <div className="chips">{SUBS.map(([k, l]) => <button key={k} className={`chip ${sub === k && !open ? 'on' : ''}`} onClick={() => choose(k)}>{l}</button>)}</div>
      {open ? <DocDetail id={open} {...ctx} onClose={() => setOpen(null)} /> : (
        <>
          {sub === 'dash' && <Dashboard {...ctx} />}
          {sub === 'clients' && <Clients {...ctx} />}
          {sub === 'devis' && <DevisSection {...ctx} />}
          {sub === 'factures' && <Documents type="facture" {...ctx} />}
          {sub === 'contrats' && <Documents type="contrat" {...ctx} />}
          {sub === 'reglages' && <Reglages {...ctx} />}
        </>
      )}
    </div>
  );
}

// ---------- Tableau de bord ----------
function Dashboard({ notify, open, choose }) {
  const [d, setD] = useState(null);
  const [docs, setDocs] = useState([]);
  useEffect(() => {
    api.get('/gestion/dashboard').then(setD).catch((e) => notify(e.message, true));
    api.get('/gestion/documents').then(setDocs).catch(() => {});
  }, [notify]);
  if (!d) return <Spinner />;
  const aFaire = docs.filter((x) => (x.type === 'facture' && ['brouillon', 'en_retard'].includes(x.statut_affiche)) || (x.type === 'devis' && x.statut === 'envoye'));
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat label="Encaissé ce mois-ci" value={euro(d.encaisseMois)} tone="green" />
        <Stat label="Encaissé cette année" value={euro(d.encaisseAnnee)} />
        <Stat label="En attente de paiement" value={euro(d.enAttente)} tone="copper" />
        <Stat label="Abonnements (par mois)" value={euro(d.mrr)} tone="copper" />
      </div>
      {d.encaisseAnneeParPrestataire?.cotraitant > 0 && (
        <p className="small">Encaissé cette année par chaque micro-entreprise (à déclarer chacun à l'URSSAF) : toi {euro(d.encaisseAnneeParPrestataire.principal)} · ton associé {euro(d.encaisseAnneeParPrestataire.cotraitant)}.</p>
      )}
      {d.nbRetard > 0 && <div className="notice">{d.nbRetard} facture{d.nbRetard > 1 ? 's' : ''} en retard pour {euro(d.enRetard)}.</div>}
      <div className="card">
        <p className="eyebrow">À faire</p>
        {!aFaire.length ? <p className="small">Rien en attente. Pour commencer : <a href="#gestion" onClick={(e) => { e.preventDefault(); choose('devis'); }}>faire un devis</a>.</p> : (
          <table className="t"><tbody>{aFaire.map((x) => (
            <tr key={x.id} className="click" onClick={() => open(x.id)}>
              <td><b>{x.numero || 'Brouillon'}</b> · {x.type === 'devis' ? 'Devis' : KINDS[x.kind] || 'Facture'}</td>
              <td>{x.client?.nom}</td><td>{euro(x.montant)}</td><td><StatutDoc s={x.statut_affiche} /></td>
            </tr>
          ))}</tbody></table>
        )}
      </div>
    </div>
  );
}

// ---------- Clients ----------
const EMPTY_CLIENT = { nom: '', siren: '', adresse: '', contact: '', email: '', telephone: '', notes: '' };
function Clients({ notify, choose, startDevis }) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const load = () => api.get('/gestion/clients').then(setList).catch((e) => notify(e.message, true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const save = async () => {
    try {
      if (edit.id) await api.patch(`/gestion/clients/${edit.id}`, edit); else await api.post('/gestion/clients', edit);
      notify('Client enregistré');
      setEdit(null);
      load();
    } catch (e) { notify(e.message, true); }
  };
  const devis = (c) => startDevis(c.id);
  if (!list) return <Spinner />;
  return (
    <div className="split">
      <div className="card">
        <div className="row between"><p className="eyebrow" style={{ margin: 0 }}>Clients ({list.length})</p><button className="btn sm" onClick={() => setEdit({ ...EMPTY_CLIENT })}>+ Nouveau client</button></div>
        {!list.length ? <p className="small" style={{ marginTop: 10 }}>Aucun client. Depuis l'onglet Suivi, un prospect intéressé devient client en un clic (« Créer le client et un devis »).</p> : (
          <table className="t cartes-tel" style={{ marginTop: 8 }}><tbody>{list.map((c) => (
            <tr key={c.id} className="click" onClick={() => setEdit(c)}><td><b>{c.nom}</b><div className="small">{c.contact}</div></td><td className="small">{c.email}</td>
              <td><button className="btn sm" onClick={(e) => { e.stopPropagation(); devis(c); }}>Devis</button></td></tr>
          ))}</tbody></table>
        )}
      </div>
      {edit && (
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>{edit.id ? 'Modifier le client' : 'Nouveau client'}</p>
          {[['nom', 'Nom ou raison sociale'], ['siren', 'SIREN'], ['adresse', 'Adresse (obligatoire sur les factures)'], ['contact', 'Contact (nom, fonction)'], ['email', 'E-mail'], ['telephone', 'Téléphone']].map(([k, l]) => (
            <Field key={k} label={l}><input value={edit[k] || ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></Field>
          ))}
          <Field label="Notes"><textarea rows={3} value={edit.notes || ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          <div className="row"><button className="btn primary" onClick={save}>Enregistrer</button><button className="btn ghost" onClick={() => setEdit(null)}>Annuler</button></div>
        </div>
      )}
    </div>
  );
}

// ---------- Devis ----------
function DevisSection(props) {
  const [editing, setEditing] = useState(props.newDevisFor ? { client_id: props.newDevisFor } : null);
  useEffect(() => { if (props.newDevisFor) props.clearNewDevis(); }, []); // eslint-disable-line
  if (editing) return <DevisEditor {...props} initial={editing} onDone={(d) => { setEditing(null); if (d) props.open(d.id); }} />;
  return <Documents type="devis" {...props} onNew={() => setEditing({})} />;
}

function DevisEditor({ notify, settings, initial, onDone }) {
  const [clients, setClients] = useState([]);
  const [d, setD] = useState({ client_id: '', objet: '', lignes: [], acompte_pct: settings.acompte, validite_jours: settings.validiteDevis, delai: '', notes: '', ...initial });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/gestion/clients').then(setClients).catch(() => {}); }, []);
  const setLigne = (i, patch) => setD({ ...d, lignes: d.lignes.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const co = settings.cotraitant?.actif;
  const prenom = (n, x) => (n || '').split(' ')[0] || x;
  const nomP = { principal: prenom(settings.emetteur?.nom, 'Toi'), cotraitant: prenom(settings.cotraitant?.nom, 'Associé') };
  const pct = Number(settings.partage ?? 50);
  const add = (item) => setD({ ...d, lignes: [...d.lignes, { libelle: item?.libelle || '', quantite: 1, prix: item?.prix || 0, mode: item?.mode || 'unique', prestataire: co ? 'partage' : 'principal' }] });
  // Part d'un prestataire : ses lignes, plus sa part des lignes faites à deux (le principal arrondi au centime).
  const montant = (l, pid) => {
    const t = (Number(l.quantite) || 0) * (Number(l.prix) || 0);
    const k = l.prestataire || 'principal';
    if (k !== 'partage') return k === pid ? t : 0;
    const p = Math.round(t * (l.part ?? pct)) / 100;
    return pid === 'principal' ? p : t - p;
  };
  const part = (pid, mode) => d.lignes.filter((l) => (l.mode === 'mensuel') === (mode === 'mensuel')).reduce((t, l) => t + montant(l, pid), 0);
  const unique = d.lignes.filter((l) => l.mode !== 'mensuel').reduce((t, l) => t + l.quantite * l.prix, 0);
  const mensuel = d.lignes.filter((l) => l.mode === 'mensuel').reduce((t, l) => t + l.quantite * l.prix, 0);
  const save = async () => {
    setBusy(true);
    try {
      const out = d.id ? await api.patch(`/gestion/devis/${d.id}`, d) : await api.post('/gestion/devis', d);
      notify('Devis enregistré (brouillon)');
      onDone(out);
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="card stack">
      <p className="eyebrow" style={{ margin: 0 }}>{d.id ? 'Modifier le devis' : 'Nouveau devis'}</p>
      <div className="grid g2">
        <Field label="Client">
          <select value={d.client_id} onChange={(e) => setD({ ...d, client_id: e.target.value })}>
            <option value="">Choisir…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select>
        </Field>
        <Field label="Objet"><input value={d.objet} onChange={(e) => setD({ ...d, objet: e.target.value })} placeholder="Création de votre site et automatisation des demandes de devis" /></Field>
      </div>
      <div>
        <p className="small">Ajouter depuis ton catalogue :</p>
        <div className="chips">{settings.catalogue.map((c) => <button key={c.id} className="chip" onClick={() => add(c)}>+ {c.libelle.split(' (')[0]} · {c.prix ? euro(c.prix) : 'prix à définir'}{c.mode === 'mensuel' ? '/mois' : ''}</button>)}<button className="chip" onClick={() => add()}>+ Ligne libre</button></div>
      </div>
      {d.lignes.length > 0 && (
        <table className="t lignes-tel">
          <thead><tr><th>Désignation</th><th style={{ width: 70 }}>Qté</th><th style={{ width: 120 }}>Prix unitaire</th><th style={{ width: 130 }}>Facturation</th>{co && <th style={{ width: 130 }}>Réalisé par</th>}<th /></tr></thead>
          <tbody>{d.lignes.map((l, i) => (
            <tr key={i}>
              <td data-label="Désignation"><input value={l.libelle} onChange={(e) => setLigne(i, { libelle: e.target.value })} aria-label="Désignation" /></td>
              <td data-label="Qté"><input type="number" inputMode="decimal" min="0" value={l.quantite} onChange={(e) => setLigne(i, { quantite: +e.target.value })} aria-label="Quantité" /></td>
              <td data-label="Prix (€)"><input type="number" inputMode="decimal" min="0" step="0.01" value={l.prix} onChange={(e) => setLigne(i, { prix: +e.target.value })} aria-label="Prix unitaire" /></td>
              <td data-label="Facturation"><select value={l.mode} onChange={(e) => setLigne(i, { mode: e.target.value })} aria-label="Facturation"><option value="unique">Une fois</option><option value="mensuel">Par mois</option></select></td>
              {co && <td data-label="Réalisé par"><select value={l.prestataire || 'principal'} onChange={(e) => setLigne(i, { prestataire: e.target.value })} aria-label="Réalisé par"><option value="partage">À deux ({l.part ?? pct}/{100 - (l.part ?? pct)})</option><option value="principal">{nomP.principal}</option><option value="cotraitant">{nomP.cotraitant}</option></select></td>}
              <td className="suppr"><button className="btn sm ghost" onClick={() => setD({ ...d, lignes: d.lignes.filter((_, j) => j !== i) })} aria-label="Supprimer la ligne">✕</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <div className="row"><Pill tone="copper">Mise en place : {euro(unique)}</Pill>{mensuel > 0 && <Pill tone="copper">Mensuel : {euro(mensuel)}/mois</Pill>}{d.acompte_pct > 0 && unique > 0 && <Pill>Acompte : {euro((unique * d.acompte_pct) / 100)}</Pill>}</div>
      {co && d.lignes.some((l) => ['cotraitant', 'partage'].includes(l.prestataire)) && (
        <p className="small">Co-traitance : chacun facture sa part. {['principal', 'cotraitant'].map((pid) => `${nomP[pid]} : ${euro(part(pid, 'unique'))}${part(pid, 'mensuel') ? ` + ${euro(part(pid, 'mensuel'))}/mois` : ''}`).join(' · ')}</p>
      )}
      <div className="grid g3">
        <Field label="Acompte (%)"><input type="number" min="0" max="100" value={d.acompte_pct} onChange={(e) => setD({ ...d, acompte_pct: +e.target.value })} /></Field>
        <Field label="Validité (jours)"><input type="number" min="1" value={d.validite_jours} onChange={(e) => setD({ ...d, validite_jours: +e.target.value })} /></Field>
        <Field label="Délai de réalisation"><input value={d.delai} onChange={(e) => setD({ ...d, delai: e.target.value })} placeholder="3 semaines" /></Field>
      </div>
      <Field label="Remarques (affichées sur le devis)"><textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></Field>
      <div className="row"><button className="btn primary" disabled={busy || !d.client_id || !d.lignes.length} onClick={save}>{busy ? <Spinner /> : null}Enregistrer</button><button className="btn ghost" onClick={() => onDone(null)}>Annuler</button></div>
    </div>
  );
}

// ---------- Listes ----------
function Documents({ type, notify, open, onNew }) {
  const [list, setList] = useState(null);
  const [clients, setClients] = useState([]);
  const [libre, setLibre] = useState(null);
  const load = () => api.get(`/gestion/documents?type=${type}`).then(setList).catch((e) => notify(e.message, true));
  useEffect(() => { load(); if (type === 'facture') api.get('/gestion/clients').then(setClients).catch(() => {}); }, [type]); // eslint-disable-line
  const createLibre = async () => {
    try { const f = await api.post('/gestion/factures', libre); setLibre(null); open(f.id); } catch (e) { notify(e.message, true); }
  };
  if (!list) return <Spinner />;
  const titre = { devis: 'Devis', facture: 'Factures', contrat: 'Contrats' }[type];
  return (
    <div className="card">
      <div className="row between">
        <p className="eyebrow" style={{ margin: 0 }}>{titre} ({list.length})</p>
        {onNew && <button className="btn sm primary" onClick={onNew}>+ Nouveau devis</button>}
        {type === 'facture' && <button className="btn sm" onClick={() => setLibre({ client_id: '', lignes: [{ libelle: '', quantite: 1, prix: 0, mode: 'unique' }] })}>+ Facture libre</button>}
      </div>
      {libre && (
        <div className="stack" style={{ margin: '12px 0' }}>
          <div className="grid g3">
            <Field label="Client"><select value={libre.client_id} onChange={(e) => setLibre({ ...libre, client_id: e.target.value })}><option value="">Choisir…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></Field>
            <Field label="Désignation"><input value={libre.lignes[0].libelle} onChange={(e) => setLibre({ ...libre, lignes: [{ ...libre.lignes[0], libelle: e.target.value }] })} /></Field>
            <Field label="Montant"><input type="number" min="0" step="0.01" value={libre.lignes[0].prix} onChange={(e) => setLibre({ ...libre, lignes: [{ ...libre.lignes[0], prix: +e.target.value }] })} /></Field>
          </div>
          <div className="row"><button className="btn primary" disabled={!libre.client_id || !libre.lignes[0].libelle} onClick={createLibre}>Créer le brouillon</button><button className="btn ghost" onClick={() => setLibre(null)}>Annuler</button></div>
        </div>
      )}
      {!list.length ? <Empty>{type === 'devis' ? 'Aucun devis pour l\'instant.' : type === 'facture' ? "Les factures d'acompte se créent seules à la signature d'un devis." : 'Les contrats se créent seuls à la signature d\'un devis.'}</Empty> : (
        <table className="t cartes-tel" style={{ marginTop: 8 }}>
          <thead><tr><th>N°</th><th>Client</th><th>{type === 'facture' ? 'Type' : 'Objet'}</th><th>Montant</th><th>Date</th><th>Statut</th></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id} className="click" onClick={() => open(x.id)}>
              <td><b>{x.numero || 'Brouillon'}</b></td>
              <td>{x.client?.nom}</td>
              <td className="small">{type === 'facture' ? `${KINDS[x.kind] || 'Facture'}${x.periode ? ` · ${x.periode}` : ''}` : x.objet || x.devis_numero}</td>
              <td className="court">{euro(x.montant)}{x.total_mensuel ? <div className="small">+ {euro(x.total_mensuel)}/mois</div> : null}</td>
              <td className="small court">{dateFr(x.date_doc)}</td>
              <td className="court"><StatutDoc s={x.statut_affiche} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

// ---------- Détail d'un document ----------
function DocDetail({ id, notify, onClose, open }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(null);
  const [debut, setDebut] = useState(new Date().toISOString().slice(0, 10));
  const load = useCallback(() => api.get(`/gestion/documents/${id}`).then(setD).catch((e) => notify(e.message, true)), [id, notify]);
  useEffect(() => { load(); }, [load]);
  const act = async (key, fn, ok) => {
    setBusy(key);
    try { const r = await fn(); if (ok) notify(typeof ok === 'function' ? await ok(r) : ok); await load(); return r; } catch (e) { notify(e.message, true); return null; } finally { setBusy(null); }
  };
  if (!d) return <Spinner />;
  const baseUrl = location.origin;
  const lien = d.token ? `${baseUrl}/${d.type === 'devis' ? 'signer' : 'doc'}/${d.token}` : null;
  return (
    <div className="stack">
      <div className="row between no-print">
        <button className="btn ghost" onClick={onClose}>← Retour</button>
        <div className="row">
          <StatutDoc s={d.statut_affiche} />
          {d.type === 'devis' && d.statut === 'brouillon' && (
            <button className="btn primary" disabled={!!busy} onClick={() => act('send', () => api.post(`/gestion/devis/${d.id}/send`, { baseUrl }), async (r) => { const copie = await copy(r.lien); return r.envoye ? `Devis envoyé à ${d.client?.email}${copie ? ' (lien copié)' : ''}` : copie ? 'Lien de signature copié : envoie-le au client' : 'Devis prêt : touche « Lien client » pour copier le lien de signature, puis envoie-le au client'; })}>{busy === 'send' ? <Spinner /> : '✍️'} Envoyer pour signature</button>
          )}
          {d.type === 'devis' && d.statut === 'envoye' && <button className="btn" onClick={() => act('send', () => api.post(`/gestion/devis/${d.id}/send`, { baseUrl }), async (r) => { const copie = await copy(r.lien); return r.envoye ? `Devis renvoyé${copie ? ' (lien copié)' : ''}` : copie ? 'Lien copié' : 'Le navigateur a refusé de copier : touche « Lien client » pour réessayer'; })}>Renvoyer / copier le lien</button>}
          {d.type === 'devis' && ['envoye', 'brouillon'].includes(d.statut) && <button className="btn ghost danger" onClick={() => act('refuse', () => api.post(`/gestion/devis/${d.id}/refuse`), 'Devis marqué refusé')}>Refusé</button>}
          {d.type === 'devis' && <button className="btn ghost" onClick={() => act('dup', () => api.post(`/gestion/devis/${d.id}/duplicate`), 'Copie créée').then((r) => r && open(r.id))}>Dupliquer</button>}
          {d.type === 'devis' && d.statut === 'signe' && d.total_unique > 0 && !d.liees.some((x) => x.kind === 'solde') && <button className="btn" onClick={() => act('solde', () => api.post(`/gestion/devis/${d.id}/solde`), (r) => (r.factures?.length > 1 ? `${r.factures.length} factures de solde préparées (une par micro-entreprise)` : 'Facture de solde préparée')).then((r) => r && open(r.id))}>Facture de solde (livraison)</button>}
          {d.type === 'facture' && d.statut === 'brouillon' && <button className="btn primary" disabled={!!busy} onClick={() => act('emit', () => api.post(`/gestion/factures/${d.id}/emit`, { baseUrl }), (r) => (r.envoye ? `Facture ${r.numero} émise et envoyée` : `Facture ${r.numero} émise`))}>{busy === 'emit' ? <Spinner /> : '🧾'} Émettre{d.client?.email ? ' et envoyer' : ''}</button>}
          {d.type === 'facture' && d.statut === 'emise' && <button className="btn green" onClick={() => act('paid', () => api.post(`/gestion/factures/${d.id}/paid`, {}), 'Paiement enregistré')}>Marquer payée</button>}
          {d.statut === 'brouillon' && d.type === 'facture' && <button className="btn ghost danger" onClick={() => act('del', () => api.del(`/gestion/documents/${d.id}`), 'Brouillon supprimé').then((r) => r && onClose())}>Supprimer</button>}
          {lien && <button className="btn ghost" onClick={() => copy(lien, notify, 'Lien client copié')}>Lien client</button>}
          <button className="btn ghost" onClick={() => window.print()}>Imprimer / PDF</button>
        </div>
      </div>
      {d.type === 'devis' && d.statut === 'signe' && d.total_mensuel > 0 && (
        <div className="card row between no-print">
          <span>Abonnement de <b>{euro(d.total_mensuel)}/mois</b> : {d.abonnement?.actif ? `actif depuis le ${dateFr(d.abonnement.debut)}, facturé le 1er de chaque mois.` : 'à démarrer à la mise en service.'}</span>
          {d.abonnement?.actif
            ? <button className="btn ghost danger" onClick={() => act('abo', () => api.post(`/gestion/devis/${d.id}/abonnement`, { actif: false }), 'Abonnement arrêté')}>Arrêter</button>
            : <div className="row"><input type="date" value={debut} onChange={(e) => setDebut(e.target.value)} style={{ width: 160 }} /><button className="btn primary" onClick={() => act('abo', () => api.post(`/gestion/devis/${d.id}/abonnement`, { actif: true, debut }), 'Abonnement démarré')}>Démarrer</button></div>}
        </div>
      )}
      {d.liees?.length > 0 && (
        <div className="card no-print">
          <p className="eyebrow">Documents liés</p>
          <div className="chips">{d.liees.map((x) => <button key={x.id} className="chip" onClick={() => open(x.id)}>{x.type === 'contrat' ? 'Contrat' : KINDS[x.kind] || 'Facture'} {x.numero || '(brouillon)'} · {euro(x.montant)} · {(STATUTS_DOC[x.statut_affiche] || [x.statut_affiche])[0]}</button>)}</div>
        </div>
      )}
      <DocView data={{ ...d, document: d }} />
      {d.type === 'devis' && d.articles && <><h2 className="public-h2">Contrat de prestation (joint au devis)</h2><DocView data={{ ...d, document: { type: 'contrat', numero: '(établi à la signature)', date_doc: d.date_doc, devis_numero: d.numero, articles: d.articles, signe_client: d.signe_client } }} /></>}
    </div>
  );
}

// ---------- Réglages ----------
function Reglages({ notify, settings, loadSettings }) {
  const [g, setG] = useState(settings);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setG({ ...g, [k]: v });
  const setE = (k, v) => setG({ ...g, emetteur: { ...g.emetteur, [k]: v } });
  const setB = (k, v) => setG({ ...g, banque: { ...g.banque, [k]: v } });
  const setC = (k, v) => setG({ ...g, cotraitant: { ...g.cotraitant, [k]: v } });
  const setCB = (k, v) => setG({ ...g, cotraitant: { ...g.cotraitant, banque: { ...g.cotraitant.banque, [k]: v } } });
  const c = g.cotraitant || { banque: {} };
  const save = async () => {
    setBusy(true);
    try { const { manques, ...body } = g; await api.patch('/gestion/settings', body); notify('Réglages enregistrés'); loadSettings(); } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="grid g2">
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Ta micro-entreprise (interlocuteur du client)</p>
          <Field label="Marque commune" hint="En-tête des devis et contrats. Ce n'est pas une entreprise : chaque micro-entreprise facture à son nom."><input value={g.marque ?? ''} onChange={(e) => set('marque', e.target.value)} placeholder="SK Automation" /></Field>
          <Field label="Ton nom (prénom nom)"><input value={g.emetteur.nom} onChange={(e) => setE('nom', e.target.value)} /></Field>
          <Field label="Mention" hint="Obligatoire pour un entrepreneur individuel : EI"><input value={g.emetteur.mention} onChange={(e) => setE('mention', e.target.value)} /></Field>
          <Field label="Adresse"><input value={g.emetteur.adresse} onChange={(e) => setE('adresse', e.target.value)} /></Field>
          <Field label="SIRET" hint="14 chiffres, reçu après la création de la micro-entreprise"><input value={g.emetteur.siret} onChange={(e) => setE('siret', e.target.value)} /></Field>
          <div className="grid g2">
            <Field label="E-mail"><input value={g.emetteur.email} onChange={(e) => setE('email', e.target.value)} /></Field>
            <Field label="Téléphone"><input value={g.emetteur.telephone} onChange={(e) => setE('telephone', e.target.value)} /></Field>
          </div>
          <Field label="Site"><input value={g.emetteur.site} onChange={(e) => setE('site', e.target.value)} /></Field>
          <Field label="Ville (tribunal compétent, « fait à »)"><input value={g.ville} onChange={(e) => set('ville', e.target.value)} /></Field>
        </div>
        <div className="stack">
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Paiement</p>
            <Field label="Titulaire du compte"><input value={g.banque.titulaire} onChange={(e) => setB('titulaire', e.target.value)} /></Field>
            <Field label="IBAN"><input value={g.banque.iban} onChange={(e) => setB('iban', e.target.value)} /></Field>
            <Field label="BIC"><input value={g.banque.bic} onChange={(e) => setB('bic', e.target.value)} /></Field>
            <div className="grid g2">
              <Field label="Acompte par défaut (%)"><input type="number" value={g.acompte} onChange={(e) => set('acompte', +e.target.value)} /></Field>
              <Field label="Délai de paiement (jours)"><input type="number" value={g.delaiPaiement} onChange={(e) => set('delaiPaiement', +e.target.value)} /></Field>
              <Field label="Validité des devis (jours)"><input type="number" value={g.validiteDevis} onChange={(e) => set('validiteDevis', +e.target.value)} /></Field>
              <Field label="Préavis de résiliation (mois)"><input type="number" value={g.preavisMois} onChange={(e) => set('preavisMois', +e.target.value)} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={g.facturationAuto} onChange={(e) => set('facturationAuto', e.target.checked)} /> Émettre et envoyer seules les factures d'abonnement le 1er du mois</label>
            <p className="small">TVA : franchise en base (micro-entreprise), mention « TVA non applicable, art. 293 B du CGI » sur chaque document.</p>
          </div>
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Ta signature (apposée sur les contrats)</p>
            <SignaturePad label="Signe une fois ici" value={g.signature} onChange={(v) => set('signature', v || null)} />
          </div>
        </div>
      </div>
      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Ton associé en co-traitance</p>
        <label className="check"><input type="checkbox" checked={!!c.actif} onChange={(e) => setC('actif', e.target.checked)} /> Vous travaillez à deux : sur chaque ligne d'un devis, tu choisis qui la réalise, et chacun facture sa part depuis sa propre micro-entreprise</label>
        {c.actif && (
          <Field label="Partage par défaut d'une prestation faite à deux (ta part, en %)" hint={`Ton associé prend le reste : ${100 - (Number(g.partage ?? 50) || 0)} %. Chaque ligne d'un devis peut aussi être attribuée à l'un de vous seul.`}><input type="number" min="0" max="100" value={g.partage ?? 50} onChange={(e) => setG({ ...g, partage: e.target.value })} /></Field>
        )}
        {c.actif && (
          <Field label="Interlocuteur du client" hint="Nommé dans les contrats comme interlocuteur unique, qui coordonne le projet"><select value={g.interlocuteur || 'principal'} onChange={(e) => setG({ ...g, interlocuteur: e.target.value })}><option value="principal">{g.emetteur?.nom || 'Toi'}</option><option value="cotraitant">{c.nom || 'Ton associé'}</option></select></Field>
        )}
        {c.actif && (
          <div className="grid g2">
            <div className="stack">
              <Field label="Nom (prénom nom)"><input value={c.nom} onChange={(e) => setC('nom', e.target.value)} /></Field>
              <Field label="Mention" hint="EI pour un entrepreneur individuel"><input value={c.mention} onChange={(e) => setC('mention', e.target.value)} /></Field>
              <Field label="Adresse"><input value={c.adresse} onChange={(e) => setC('adresse', e.target.value)} /></Field>
              <Field label="SIRET" hint="14 chiffres : obligatoire pour émettre ses factures"><input value={c.siret} onChange={(e) => setC('siret', e.target.value)} /></Field>
              <div className="grid g2">
                <Field label="E-mail"><input value={c.email} onChange={(e) => setC('email', e.target.value)} /></Field>
                <Field label="Téléphone"><input value={c.telephone} onChange={(e) => setC('telephone', e.target.value)} /></Field>
              </div>
            </div>
            <div className="stack">
              <Field label="Titulaire de son compte"><input value={c.banque?.titulaire || ''} onChange={(e) => setCB('titulaire', e.target.value)} /></Field>
              <Field label="Son IBAN"><input value={c.banque?.iban || ''} onChange={(e) => setCB('iban', e.target.value)} /></Field>
              <Field label="Son BIC"><input value={c.banque?.bic || ''} onChange={(e) => setCB('bic', e.target.value)} /></Field>
              <p className="eyebrow" style={{ margin: 0 }}>Sa signature (apposée sur les contrats)</p>
              <SignaturePad label="À faire signer une fois ici" value={c.signature} onChange={(v) => setC('signature', v || null)} />
            </div>
          </div>
        )}
        {c.actif && <p className="small">Ses factures ont leur propre numérotation (par exemple F-SD-2027-0001), séparée des tiennes.</p>}
      </div>
      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Catalogue de tes offres</p>
        <table className="t lignes-tel catalogue"><thead><tr><th>Désignation</th><th style={{ width: 120 }}>Prix (€)</th><th style={{ width: 130 }}>Facturation</th><th /></tr></thead>
          <tbody>{g.catalogue.map((c, i) => (
            <tr key={c.id || i}>
              <td data-label="Désignation"><input value={c.libelle} onChange={(e) => set('catalogue', g.catalogue.map((x, j) => (j === i ? { ...x, libelle: e.target.value } : x)))} aria-label="Désignation" /></td>
              <td data-label="Prix (€)"><input type="number" inputMode="decimal" min="0" value={c.prix} onChange={(e) => set('catalogue', g.catalogue.map((x, j) => (j === i ? { ...x, prix: +e.target.value } : x)))} aria-label="Prix" /></td>
              <td data-label="Facturation"><select aria-label="Facturation" value={c.mode} onChange={(e) => set('catalogue', g.catalogue.map((x, j) => (j === i ? { ...x, mode: e.target.value } : x)))}><option value="unique">Une fois</option><option value="mensuel">Par mois</option></select></td>
              <td className="suppr"><button className="btn sm ghost" onClick={() => set('catalogue', g.catalogue.filter((_, j) => j !== i))} aria-label="Supprimer l'offre">✕</button></td>
            </tr>
          ))}</tbody>
        </table>
        <button className="btn sm" onClick={() => set('catalogue', [...g.catalogue, { id: `offre-${Date.now()}`, libelle: '', prix: 0, mode: 'unique' }])}>+ Ajouter une offre</button>
      </div>
      <div className="row"><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : null}Enregistrer les réglages</button></div>
      <p className="small">Les modèles de devis et de contrat sont une base solide mais générique : fais-les relire une fois par un juriste ou ton expert-comptable avant tes premiers clients.</p>
    </div>
  );
}
