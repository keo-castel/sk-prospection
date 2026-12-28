// Gestion : clients, devis (signés en ligne), contrats, factures (acompte, solde, abonnements, avoirs), recettes et réglages.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field, Spinner, Stat, Empty } from '../ui.jsx';
import SignaturePad from '../gestion/SignaturePad.jsx';
import DevisEditor, { pourEdition } from '../gestion/DevisEditor.jsx';
import DocDetail, { StatutDoc } from '../gestion/DocDetail.jsx';
import Recettes from '../gestion/Recettes.jsx';
import { useDialogue } from '../gestion/Dialogue.jsx';
import { lireBrouillons, effacerBrouillon, nouvelleCle } from '../gestion/brouillons.js';
import { euro, dateFr, KINDS } from '../gestion/format.js';
import '../gestion/gestion.css';

const SUBS = [['dash', 'Tableau de bord'], ['clients', 'Clients'], ['devis', 'Devis'], ['factures', 'Factures'], ['contrats', 'Contrats'], ['recettes', 'Recettes'], ['reglages', 'Réglages']];

export default function Gestion({ notify }) {
  const [sub, setSub] = useState(() => sessionStorage.getItem('gestion-sub') || 'dash');
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(null); // document ouvert (id)
  // Devis à saisir en arrivant dans la rubrique : { client_id } (nouveau) ou un devis en brouillon à modifier.
  const [aSaisir, setASaisir] = useState(() => { const c = sessionStorage.getItem('gestion-devis-client'); return c ? { client_id: c } : null; });
  const choose = (s) => { setSub(s); setOpen(null); sessionStorage.setItem('gestion-sub', s); };
  const loadSettings = useCallback(() => api.get('/gestion/settings').then(setSettings).catch((e) => notify(e.message, true)), [notify]);
  useEffect(() => { loadSettings(); }, [loadSettings]);
  useEffect(() => { if (aSaisir) { sessionStorage.removeItem('gestion-devis-client'); choose('devis'); } }, []); // eslint-disable-line

  if (!settings) return <Spinner />;
  const saisir = (d) => { setASaisir(d); choose('devis'); };
  const ctx = { notify, settings, loadSettings, open: (id) => setOpen(id), choose, aSaisir, clearASaisir: () => setASaisir(null), saisir };
  return (
    <div className="stack gestion" style={{ gap: 18 }}>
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
      {open ? <DocDetail key={open} id={open} {...ctx} modifier={(d) => saisir(pourEdition(d))} onClose={() => setOpen(null)} /> : (
        <>
          {sub === 'dash' && <Dashboard {...ctx} />}
          {sub === 'clients' && <Clients {...ctx} />}
          {sub === 'devis' && <DevisSection {...ctx} />}
          {sub === 'factures' && <Documents type="facture" {...ctx} />}
          {sub === 'contrats' && <Documents type="contrat" {...ctx} />}
          {sub === 'recettes' && <Recettes {...ctx} />}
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
  const lien = (s, texte) => <a href="#gestion" onClick={(e) => { e.preventDefault(); choose(s); }}>{texte}</a>;
  const aFaire = docs.filter((x) => (x.type === 'facture' && ['brouillon', 'en_retard', 'a_rembourser'].includes(x.statut_affiche)) || (x.type === 'devis' && ['brouillon', 'envoye', 'expire'].includes(x.statut_affiche)));
  const personnes = d.personnes || [];
  const seuils = personnes.flatMap((p) => p.seuils.filter((s) => s.niveau !== 'ok').map((s) => ({ ...s, nom: p.nom })));
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat label="Encaissé ce mois-ci" value={euro(d.encaisseMois)} tone="green" />
        <Stat label="Encaissé cette année" value={euro(d.encaisseAnnee)} />
        <Stat label="En attente de paiement" value={euro((d.enAttente || 0) + (d.enRetard || 0))} tone="copper" />
        <Stat label="Abonnements (par mois)" value={euro(d.mrr)} tone="copper" />
      </div>
      {personnes.length > 1 && <p className="small">Encaissé cette année par chaque micro-entreprise (à déclarer chacun à l'Urssaf) : {personnes.map((p) => `${p.nom} ${euro(p.encaisse)}`).join(' · ')}. {lien('recettes', 'Voir les recettes')}</p>}
      {d.nbRetard > 0 && <div className="notice">{d.nbRetard} facture{d.nbRetard > 1 ? 's' : ''} en retard, pour {euro(d.enRetard)} sur les {euro((d.enAttente || 0) + (d.enRetard || 0))} attendus.</div>}
      {d.aRembourser > 0 && <div className="notice">{euro(d.aRembourser)} à rembourser à la suite d'un avoir.</div>}
      {seuils.map((s) => <div key={s.nom + s.cle} className="notice">{s.nom}, {s.niveau === 'depasse' ? 'seuil dépassé' : 'seuil bientôt atteint'} : {s.label.charAt(0).toLowerCase() + s.label.slice(1)} ({euro(s.encaisse)} encaissés, seuil à {euro(s.seuil)}). {lien('recettes', 'Voir')}</div>)}
      <div className="card">
        <p className="eyebrow">À faire</p>
        {!aFaire.length ? <p className="small">Rien en attente. Pour commencer : {lien('devis', 'faire un devis')}.</p> : (
          <table className="t cartes-tel"><tbody>{aFaire.map((x) => (
            <tr key={x.id} className="click" onClick={() => open(x.id)}>
              <td><b>{x.numero || 'Brouillon'}</b> · {x.type === 'devis' ? 'Devis' : KINDS[x.kind] || 'Facture'}</td>
              <td>{x.client?.nom}</td><td className="court">{euro(x.montant)}</td><td className="court"><StatutDoc s={x.statut_affiche} /></td>
            </tr>
          ))}</tbody></table>
        )}
      </div>
    </div>
  );
}

// ---------- Clients ----------
const EMPTY_CLIENT = { nom: '', siren: '', adresse: '', contact: '', email: '', telephone: '', notes: '', particulier: false };
function Clients({ notify, saisir }) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get('/gestion/clients').then(setList).catch((e) => notify(e.message, true));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const save = async () => {
    setBusy(true);
    try {
      if (edit.id) await api.patch(`/gestion/clients/${edit.id}`, edit); else await api.post('/gestion/clients', edit);
      notify('Client enregistré');
      setEdit(null);
      load();
    } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  if (!list) return <Spinner />;
  return (
    <div className="split">
      <div className="card">
        <div className="row between"><p className="eyebrow" style={{ margin: 0 }}>Clients ({list.length})</p><button className="btn sm" onClick={() => setEdit({ ...EMPTY_CLIENT })}>+ Nouveau client</button></div>
        {!list.length ? <p className="small" style={{ marginTop: 10 }}>Aucun client. Depuis l'onglet Suivi, un prospect intéressé devient client en un clic (« Créer le client et un devis »).</p> : (
          <table className="t cartes-tel" style={{ marginTop: 8 }}><tbody>{list.map((c) => (
            <tr key={c.id} className="click" onClick={() => setEdit(c)}><td><b>{c.nom}</b><div className="small">{c.contact}</div></td><td className="small">{c.email}</td>
              <td><button className="btn sm" onClick={(e) => { e.stopPropagation(); saisir({ client_id: c.id }); }}>Devis</button></td></tr>
          ))}</tbody></table>
        )}
      </div>
      {edit && (
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>{edit.id ? 'Modifier le client' : 'Nouveau client'}</p>
          <Field label="Nom ou raison sociale"><input value={edit.nom || ''} onChange={(e) => setEdit({ ...edit, nom: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={!!edit.particulier} onChange={(e) => setEdit({ ...edit, particulier: e.target.checked })} /> <span>C'est un particulier (pas de SIREN)</span></label>
          {!edit.particulier && <Field label="SIREN" hint="9 chiffres. Obligatoire sur les factures à partir du 1er septembre 2027"><input inputMode="numeric" value={edit.siren || ''} onChange={(e) => setEdit({ ...edit, siren: e.target.value })} /></Field>}
          {[['adresse', 'Adresse (obligatoire sur les factures)'], ['contact', 'Contact (nom, fonction)'], ['email', 'E-mail'], ['telephone', 'Téléphone']].map(([k, l]) => (
            <Field key={k} label={l}><input type={{ email: 'email', telephone: 'tel' }[k] || 'text'} value={edit[k] || ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></Field>
          ))}
          <Field label="Notes"><textarea rows={3} value={edit.notes || ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
          {edit.id && <p className="small" style={{ margin: 0 }}>Les devis déjà envoyés, les contrats signés et les factures émises gardent les anciennes coordonnées.</p>}
          <div className="row"><button className="btn primary" disabled={busy || !edit.nom?.trim()} onClick={save}>{busy ? <Spinner /> : null}Enregistrer</button><button className="btn ghost" disabled={busy} onClick={() => setEdit(null)}>Annuler</button></div>
        </div>
      )}
    </div>
  );
}

// ---------- Devis ----------
// Une saisie commencée se retrouve ici : l'éditeur se rouvre s'il était à l'écran, sinon elle est proposée en haut de liste.
function DevisSection(props) {
  const { aSaisir, clearASaisir, open, notify } = props;
  const [editing, setEditing] = useState(() => {
    const gardes = Object.entries(lireBrouillons()).sort((a, b) => b[1].le.localeCompare(a[1].le));
    const reprise = ([cle, b]) => ({ cle, initial: b.d, repris: true });
    if (aSaisir) {
      const meme = gardes.find(([cle, b]) => (aSaisir.id ? cle === aSaisir.id : !b.d.id && b.d.client_id === aSaisir.client_id));
      return meme ? reprise(meme) : { cle: aSaisir.id || nouvelleCle(), initial: aSaisir };
    }
    const ouvert = gardes.find(([, b]) => b.ouvert);
    return ouvert ? reprise(ouvert) : null;
  });
  const [gardes, setGardes] = useState(lireBrouillons);
  const [fenetre, demander] = useDialogue();
  useEffect(() => { if (aSaisir) clearASaisir(); }, []); // eslint-disable-line
  if (editing) return <DevisEditor key={editing.cle} {...props} {...editing} onDone={(d) => { setEditing(null); setGardes(lireBrouillons()); if (d) open(d.id); }} />;
  const jeter = async (cle) => { if (await demander({ titre: 'Effacer cette saisie ?', texte: 'Ce qui n\'a pas été enregistré sera perdu.', bouton: 'Effacer', danger: true })) { effacerBrouillon(cle); setGardes(lireBrouillons()); notify('Saisie effacée'); } };
  return (
    <div className="stack">
      {fenetre}
      {Object.entries(gardes).map(([cle, b]) => (
        <div key={cle} className="card row between" style={{ margin: 0 }}>
          <span>{b.d.id ? 'Modifications non enregistrées' : 'Devis en cours de saisie'}{b.d.objet ? ` : ${b.d.objet}` : ''} <span className="small">({b.d.lignes?.length || 0} ligne{b.d.lignes?.length > 1 ? 's' : ''}, {dateFr(b.le)})</span></span>
          <div className="row"><button className="btn primary" onClick={() => setEditing({ cle, initial: b.d, repris: true })}>Reprendre</button><button className="btn ghost danger" onClick={() => jeter(cle)}>Effacer</button></div>
        </div>
      ))}
      <Documents type="devis" {...props} onNew={() => setEditing({ cle: nouvelleCle(), initial: {} })} />
    </div>
  );
}

// ---------- Listes ----------
const LIBRE = { client_id: '', prestataire: 'principal', prestation_le: '', lignes: [{ libelle: '', quantite: 1, prix: '', mode: 'unique' }] };
function Documents({ type, notify, open, onNew, settings }) {
  const [list, setList] = useState(null);
  const [clients, setClients] = useState([]);
  const [libre, setLibre] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.get(`/gestion/documents?type=${type}`).then(setList).catch((e) => notify(e.message, true));
  useEffect(() => { load(); if (type === 'facture') api.get('/gestion/clients').then(setClients).catch(() => {}); }, [type]); // eslint-disable-line
  const createLibre = async () => {
    setBusy(true);
    try { const f = await api.post('/gestion/factures', { ...libre, lignes: libre.lignes.map((l) => ({ ...l, prix: Number(l.prix) || 0 })) }); setLibre(null); open(f.id); } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  const setL = (patch) => setLibre({ ...libre, lignes: [{ ...libre.lignes[0], ...patch }] });
  if (!list) return <Spinner />;
  const titre = { devis: 'Devis', facture: 'Factures et avoirs', contrat: 'Contrats' }[type];
  const co = settings.cotraitant;
  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="row between">
        <p className="eyebrow" style={{ margin: 0 }}>{titre} ({list.length})</p>
        {onNew && <button className="btn sm primary" onClick={onNew}>+ Nouveau devis</button>}
        {type === 'facture' && !libre && <button className="btn sm" onClick={() => setLibre({ ...LIBRE })}>+ Facture sans devis</button>}
      </div>
      {libre && (
        <div className="encadre stack" style={{ margin: '12px 0' }}>
          <div className="grid g3">
            <Field label="Client"><select value={libre.client_id} onChange={(e) => setLibre({ ...libre, client_id: e.target.value })}><option value="">Choisir…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}</select></Field>
            <Field label="Désignation"><input value={libre.lignes[0].libelle} onChange={(e) => setL({ libelle: e.target.value })} /></Field>
            <Field label="Montant (€)"><input type="number" inputMode="decimal" min="0" step="0.01" value={libre.lignes[0].prix} onChange={(e) => setL({ prix: e.target.value })} /></Field>
            {co?.actif && <Field label="Qui facture"><select value={libre.prestataire} onChange={(e) => setLibre({ ...libre, prestataire: e.target.value })}><option value="principal">{settings.emetteur?.nom || 'Toi'}</option><option value="cotraitant">{co.nom || 'Ton associé'}</option></select></Field>}
            <Field label="Prestation achevée le" hint="Si ce n'est pas aujourd'hui"><input type="date" value={libre.prestation_le} onChange={(e) => setLibre({ ...libre, prestation_le: e.target.value })} /></Field>
          </div>
          <div className="row"><button className="btn primary" disabled={busy || !libre.client_id || !libre.lignes[0].libelle || !(Number(libre.lignes[0].prix) > 0)} onClick={createLibre}>{busy ? <Spinner /> : null}Créer le brouillon</button><button className="btn ghost" disabled={busy} onClick={() => setLibre(null)}>Annuler</button></div>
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

// ---------- Réglages ----------
function Reglages({ notify, settings, loadSettings }) {
  const [g, setG] = useState(settings);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setG({ ...g, [k]: v });
  const setE = (k, v) => setG({ ...g, emetteur: { ...g.emetteur, [k]: v } });
  const setB = (k, v) => setG({ ...g, banque: { ...g.banque, [k]: v } });
  const setC = (k, v) => setG({ ...g, cotraitant: { ...g.cotraitant, [k]: v } });
  const setCB = (k, v) => setG({ ...g, cotraitant: { ...g.cotraitant, banque: { ...g.cotraitant.banque, [k]: v } } });
  const setS = (qui, k, v) => setG({ ...g, suivi: { ...g.suivi, [qui]: { ...g.suivi?.[qui], [k]: v } } });
  const c = g.cotraitant || { banque: {} };
  const suivi = (qui) => (
    <div className="grid g2">
      <Field label="Début d'activité" hint="Les seuils sont plus bas la première année"><input type="date" value={g.suivi?.[qui]?.debut || ''} onChange={(e) => setS(qui, 'debut', e.target.value)} /></Field>
      <Field label="Déclaration Urssaf" hint="Inès prévient une semaine avant la date limite"><select value={g.suivi?.[qui]?.urssaf || ''} onChange={(e) => setS(qui, 'urssaf', e.target.value)}><option value="">Pas de rappel</option><option value="mensuel">Chaque mois</option><option value="trimestriel">Chaque trimestre</option></select></Field>
    </div>
  );
  const save = async () => {
    setBusy(true);
    try { const { manques, mention_tva, ...body } = g; setG(await api.patch('/gestion/settings', body)); notify('Réglages enregistrés'); loadSettings(); } catch (e) { notify(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="grid g2">
        <div className="card stack">
          <p className="eyebrow" style={{ margin: 0 }}>Ta micro-entreprise (interlocuteur du client)</p>
          <Field label="Marque commune" hint="En-tête des devis et contrats. Ce n'est pas une entreprise : chaque micro-entreprise facture à son nom."><input value={g.marque ?? ''} onChange={(e) => set('marque', e.target.value)} placeholder="SK Automation" /></Field>
          <Field label="Ton nom (prénom nom)"><input value={g.emetteur.nom} onChange={(e) => setE('nom', e.target.value)} /></Field>
          <p className="small" style={{ margin: 0 }}>« EI » est ajouté après ton nom sur chaque document et chaque e-mail : c'est obligatoire pour un entrepreneur individuel.</p>
          <Field label="Adresse"><input value={g.emetteur.adresse} onChange={(e) => setE('adresse', e.target.value)} /></Field>
          <Field label="SIRET" hint="14 chiffres, reçu après la création de la micro-entreprise"><input value={g.emetteur.siret} onChange={(e) => setE('siret', e.target.value)} /></Field>
          <div className="grid g2">
            <Field label="E-mail"><input value={g.emetteur.email} onChange={(e) => setE('email', e.target.value)} /></Field>
            <Field label="Téléphone"><input value={g.emetteur.telephone} onChange={(e) => setE('telephone', e.target.value)} /></Field>
          </div>
          <Field label="Site"><input value={g.emetteur.site} onChange={(e) => setE('site', e.target.value)} /></Field>
          <Field label="Ville (tribunal compétent, « fait à »)"><input value={g.ville} onChange={(e) => set('ville', e.target.value)} /></Field>
          {suivi('principal')}
        </div>
        <div className="stack">
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Paiement</p>
            <Field label="Titulaire du compte"><input value={g.banque.titulaire} onChange={(e) => setB('titulaire', e.target.value)} /></Field>
            <Field label="IBAN"><input value={g.banque.iban} onChange={(e) => setB('iban', e.target.value)} /></Field>
            <Field label="BIC"><input value={g.banque.bic} onChange={(e) => setB('bic', e.target.value)} /></Field>
            <div className="grid g2">
              <Field label="Acompte par défaut (%)"><input type="number" inputMode="numeric" min="0" max="100" value={g.acompte} onChange={(e) => set('acompte', e.target.value)} /></Field>
              <Field label="Délai de paiement (jours)" hint="0 : à réception de la facture. 60 au plus"><input type="number" inputMode="numeric" min="0" max="60" value={g.delaiPaiement} onChange={(e) => set('delaiPaiement', e.target.value)} /></Field>
              <Field label="Validité des devis (jours)"><input type="number" inputMode="numeric" min="1" value={g.validiteDevis} onChange={(e) => set('validiteDevis', e.target.value)} /></Field>
              <Field label="Préavis de résiliation (mois)"><input type="number" inputMode="numeric" min="0" value={g.preavisMois} onChange={(e) => set('preavisMois', e.target.value)} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={g.facturationAuto} onChange={(e) => set('facturationAuto', e.target.checked)} /> <span>Émettre et envoyer seules les factures d'abonnement au début du mois</span></label>
            <p className="small">TVA : franchise en base (micro-entreprise). La mention obligatoire est ajoutée seule sur chaque document, selon sa date : « {g.mention_tva} » aujourd'hui.</p>
          </div>
          <div className="card stack">
            <p className="eyebrow" style={{ margin: 0 }}>Ta signature (apposée sur les contrats)</p>
            <SignaturePad label="Signe une fois ici" value={g.signature} onChange={(v) => set('signature', v || null)} />
          </div>
        </div>
      </div>
      <div className="card stack">
        <p className="eyebrow" style={{ margin: 0 }}>Ton associé en co-traitance</p>
        <label className="check"><input type="checkbox" checked={!!c.actif} onChange={(e) => setC('actif', e.target.checked)} /> <span>Vous travaillez à deux : sur chaque ligne d'un devis, tu choisis qui la réalise, et chacun facture sa part depuis sa propre micro-entreprise</span></label>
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
              <Field label="Adresse"><input value={c.adresse} onChange={(e) => setC('adresse', e.target.value)} /></Field>
              <Field label="SIRET" hint="14 chiffres : obligatoire pour émettre ses factures"><input value={c.siret} onChange={(e) => setC('siret', e.target.value)} /></Field>
              <div className="grid g2">
                <Field label="E-mail"><input value={c.email} onChange={(e) => setC('email', e.target.value)} /></Field>
                <Field label="Téléphone"><input value={c.telephone} onChange={(e) => setC('telephone', e.target.value)} /></Field>
              </div>
              {suivi('cotraitant')}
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
