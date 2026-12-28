// Un document ouvert dans Gestion : ce qu'on peut en faire, puis le document tel que le client le voit.
// Toute action qui part chez le client ou qui ne se défait pas est confirmée, avec le destinataire et le montant.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field, Pill, Spinner, copy } from '../ui.jsx';
import DocView from './DocView.jsx';
import { useDialogue } from './Dialogue.jsx';
import { euro, dateFr, addDays, aujourdhui, nomMois, STATUTS_DOC, KINDS, MODES_PAIEMENT } from './format.js';

export const StatutDoc = ({ s }) => { const [l, t] = STATUTS_DOC[s] || [s, '']; return <Pill tone={t}>{l}</Pill>; };
const montantDevis = (d) => [d.total_unique > 0 || !d.total_mensuel ? euro(d.total_unique) : null, d.total_mensuel > 0 ? `${euro(d.total_mensuel)} par mois` : null].filter(Boolean).join(' + ');
const nomDoc = (d) => (d.type === 'contrat' ? 'Contrat' : d.type === 'devis' ? 'Devis' : KINDS[d.kind] || 'Facture');
// Même règle que le contrat : le mois de la mise en service si elle a lieu un 1er, sinon le mois suivant.
const premierMois = (debut) => (debut.endsWith('-01') ? debut.slice(0, 7) : addDays(`${debut.slice(0, 7)}-28`, 5).slice(0, 7));
const champPaiement = [
  { k: 'date', label: 'Date du paiement', type: 'date', value: aujourdhui(), max: aujourdhui(), requis: true, hint: "Le jour où l'argent est arrivé sur le compte" },
  { k: 'mode', label: 'Moyen de paiement', type: 'select', options: MODES_PAIEMENT, value: 'virement' },
];

export default function DocDetail({ id, notify, settings, onClose, open, modifier }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(null);
  const [fenetre, demander] = useDialogue();
  const load = useCallback(() => api.get(`/gestion/documents/${id}`).then(setD).catch((e) => notify(e.message, true)), [id, notify]);
  useEffect(() => { setD(null); load(); }, [load]);
  if (!d) return <Spinner />;

  const baseUrl = location.origin;
  const lien = d.token ? `${baseUrl}/${d.type === 'devis' ? 'signer' : 'doc'}/${d.token}` : null;
  const nom = d.client?.nom || 'le client';
  const email = d.client?.email;
  // Une seule action à la fois : les boutons sont bloqués jusqu'à la réponse.
  const act = async (cle, fn, ok) => {
    if (busy) return null;
    setBusy(cle);
    try { const r = await fn(); const m = typeof ok === 'function' ? await ok(r) : ok; if (m) notify(m); await load(); return r || {}; } catch (e) { notify(e.message, true); await load(); return null; } finally { setBusy(null); }
  };
  const bouton = (cle, label, onClick, tone = '', extra = {}) => <button key={cle} className={`btn ${tone}`} disabled={!!busy} onClick={onClick} {...extra}>{busy === cle ? <Spinner /> : null}{label}</button>;
  const pasParti = (r) => r.erreur_envoi && `mais l'e-mail n'est pas parti : ${r.erreur_envoi}`;

  // ---------- Devis ----------
  const envoyerDevis = async () => {
    const renvoi = d.statut === 'envoye';
    const v = await demander({
      titre: `${renvoi ? 'Renvoyer' : 'Envoyer'} ce devis à ${nom} ?`,
      texte: email ? `${email} reçoit un e-mail avec le lien pour lire et signer le devis de ${montantDevis(d)}.` : `${nom} n'a pas d'adresse e-mail : rien ne partira. Le devis de ${montantDevis(d)} sera prêt, et le lien à lui envoyer sera copié.`,
      details: [
        `Valable ${d.validite_jours || 30} jours, jusqu'au ${dateFr(addDays(aujourdhui(), d.validite_jours || 30))}`,
        ...(d.retractation ? ['Droit de rétractation de 14 jours inclus dans le contrat'] : []),
        renvoi ? 'Les conditions du contrat reprennent tes réglages actuels' : 'Une fois envoyé, il ne se modifie plus (tu pourras le dupliquer)',
      ],
      alerte: d.lignes.some((l) => !(l.prix > 0)) ? 'Une ligne est à 0 € : vérifie les prix.' : null,
      bouton: renvoi ? 'Renvoyer le devis' : email ? 'Envoyer le devis' : 'Préparer le lien',
    });
    if (!v) return;
    await act('send', () => api.post(`/gestion/devis/${d.id}/send`, { baseUrl }), async (r) => {
      if (pasParti(r)) { notify(`Devis prêt, ${pasParti(r)}`, true); return null; }
      const copie = await copy(r.lien);
      return r.envoye ? `Devis envoyé à ${email}${copie ? ' (lien copié)' : ''}` : copie ? 'Lien de signature copié : envoie-le au client' : 'Devis prêt : touche « Copier le lien », puis envoie-le au client';
    });
  };
  const refuser = async () => {
    if (await demander({ titre: `Marquer ce devis comme refusé ?`, texte: `Le devis ${d.numero || ''} de ${montantDevis(d)} pour ${nom} ne pourra plus être signé. Aucun e-mail ne part.`, bouton: 'Marquer refusé', danger: true })) await act('refuse', () => api.post(`/gestion/devis/${d.id}/refuse`), 'Devis marqué refusé');
  };
  const supprimer = async () => {
    const v = await demander({ titre: 'Supprimer ce brouillon ?', texte: `${nomDoc(d)} de ${d.type === 'devis' ? montantDevis(d) : euro(d.montant)} pour ${nom}. Il n'a jamais été envoyé.`, details: d.kind === 'mensuelle' ? [`${nomMois(d.periode)} ne sera pas facturé`] : d.kind === 'acompte' ? ["Le solde vaudra alors le montant total de sa part"] : [], bouton: 'Supprimer', danger: true });
    if (!v) return;
    setBusy('del');
    try { await api.del(`/gestion/documents/${d.id}`); notify('Brouillon supprimé'); onClose(); } catch (e) { notify(e.message, true); setBusy(null); }
  };
  const solde = async () => {
    const v = await demander({ titre: 'Préparer la facture de solde ?', texte: `À faire quand le projet de ${nom} est livré. La facture reste en brouillon : tu la relis avant de l'envoyer.`, champs: [{ k: 'acheveeLe', label: 'Date de livraison', type: 'date', value: aujourdhui(), max: aujourdhui(), requis: true, hint: 'Elle figure sur la facture' }], bouton: 'Préparer le solde' });
    if (!v) return;
    const r = await act('solde', () => api.post(`/gestion/devis/${d.id}/solde`, v), (x) => (x.factures?.length > 1 ? `${x.factures.length} factures de solde préparées (une par micro-entreprise)` : 'Facture de solde préparée'));
    if (r?.id) open(r.id);
  };
  const dupliquer = async () => { const r = await act('dup', () => api.post(`/gestion/devis/${d.id}/duplicate`), 'Copie créée, en brouillon'); if (r?.id) open(r.id); };
  const demarrer = async () => {
    const v = await demander({ titre: `Démarrer l'abonnement de ${nom} ?`, texte: `${euro(d.total_mensuel)} par mois. Première facture : le mois de la mise en service si elle a lieu un 1er, sinon le mois suivant.`, champs: [{ k: 'debut', label: 'Date de mise en service', type: 'date', value: aujourdhui(), requis: true }], bouton: 'Démarrer' });
    if (v) await act('abo', () => api.post(`/gestion/devis/${d.id}/abonnement`, { actif: true, debut: v.debut }), `Abonnement démarré, première facture en ${nomMois(premierMois(v.debut))}`);
  };
  const arreter = async () => {
    const preavis = Number(settings.preavisMois) || 0;
    const fin = addDays(aujourdhui(), preavis * 30);
    const v = await demander({ titre: `Arrêter l'abonnement de ${nom} ?`, texte: `${euro(d.total_mensuel)} par mois. Les factures s'arrêtent après le mois de la date choisie${preavis ? ` (préavis de ${preavis} mois prévu au contrat)` : ''}. Aucun e-mail ne part.`, champs: [{ k: 'fin', label: "Dernier jour de l'abonnement", type: 'date', value: fin, min: aujourdhui(), requis: true }], bouton: "Arrêter l'abonnement", danger: true });
    if (v) await act('abo', () => api.post(`/gestion/devis/${d.id}/abonnement`, { actif: false, fin: v.fin }), `Dernier mois facturé : ${nomMois(v.fin.slice(0, 7))}`);
  };

  // ---------- Factures et avoirs ----------
  const emettre = async () => {
    const v = await demander({
      titre: `Émettre ${d.kind === 'acompte' ? "la facture d'acompte" : 'la facture'} de ${euro(d.montant)} ?`,
      texte: email ? `${nom} la reçoit par e-mail à ${email}.` : `${nom} n'a pas d'adresse e-mail : elle ne partira pas, il faudra lui envoyer le lien.`,
      details: [`Au nom de ${d.emetteur?.nom || 'ta micro-entreprise'}`, 'Elle reçoit un numéro définitif et ne se modifie plus (elle s\'annule par un avoir)', ...(d.controle?.conseils || [])],
      bouton: email ? 'Émettre et envoyer' : 'Émettre',
    });
    if (v) await act('emit', () => api.post(`/gestion/factures/${d.id}/emit`, { baseUrl }), (r) => { if (pasParti(r)) { notify(`Facture ${r.numero} émise, ${pasParti(r)}`, true); return null; } return r.envoye ? `Facture ${r.numero} émise et envoyée à ${email}` : `Facture ${r.numero} émise`; });
  };
  const renvoyer = async () => {
    if (await demander({ titre: `Renvoyer ${d.kind === 'avoir' ? "l'avoir" : 'la facture'} ${d.numero} ?`, texte: `${email} reçoit à nouveau l'e-mail avec le lien (${euro(Math.abs(d.montant))}). Le numéro ne change pas.`, bouton: "Renvoyer l'e-mail" })) await act('renvoi', () => api.post(`/gestion/factures/${d.id}/renvoyer`, { baseUrl }), (r) => `Renvoyée à ${r.a}`);
  };
  const payee = async () => {
    const v = await demander({ titre: `Paiement de ${euro(d.montant)} reçu ?`, texte: `Facture ${d.numero}, ${nom}. La date et le moyen servent au livre des recettes et à la déclaration Urssaf.`, champs: champPaiement, bouton: 'Marquer payée' });
    if (v) await act('paid', () => api.post(`/gestion/factures/${d.id}/paid`, v), 'Paiement enregistré');
  };
  const rembourse = async () => {
    const v = await demander({ titre: `Remboursement de ${euro(-d.montant)} fait ?`, texte: `Avoir ${d.numero}, ${nom}. Il sera déduit de tes recettes à cette date.`, champs: [{ ...champPaiement[0], label: 'Date du remboursement', hint: null }, champPaiement[1]], bouton: 'Marquer remboursé' });
    if (v) await act('paid', () => api.post(`/gestion/factures/${d.id}/paid`, v), 'Remboursement enregistré');
  };
  const impayee = async () => {
    if (await demander({ titre: 'Annuler ce paiement ?', texte: `${d.numero}, ${euro(Math.abs(d.montant))}, noté le ${dateFr(d.paye_le)}. ${d.kind === 'avoir' ? "L'avoir revient à rembourser." : 'La facture revient en attente de paiement'} et sort du livre des recettes.`, bouton: 'Annuler le paiement', danger: true })) await act('impayee', () => api.post(`/gestion/factures/${d.id}/impayee`), 'Paiement annulé');
  };
  const annuler = async () => {
    const v = await demander({
      titre: `Annuler la facture ${d.numero} par un avoir ?`,
      texte: `Une facture émise ne s'efface pas : un avoir de ${euro(d.montant)} l'annule en entier, avec son propre numéro. Les rappels de paiement s'arrêtent.`,
      details: d.statut === 'payee' ? [`${nom} a déjà payé : il faudra lui rendre ${euro(d.montant)}`] : [],
      champs: [{ k: 'motif', label: 'Motif (affiché sur l\'avoir)', value: '' }, ...(email ? [{ k: 'email', label: `Envoyer l'avoir à ${email}`, type: 'check', value: true }] : [])],
      bouton: "Faire l'avoir", danger: true,
    });
    if (!v) return;
    const r = await act('avoir', () => api.post(`/gestion/factures/${d.id}/avoir`, { motif: v.motif, email: !!v.email, baseUrl }), (x) => { if (pasParti(x)) { notify(`Avoir ${x.numero} fait, ${pasParti(x)}`, true); return null; } return `Avoir ${x.numero} fait${x.envoye ? ' et envoyé' : ''}`; });
    if (r?.id) open(r.id);
  };
  const refaire = async () => { const r = await act('refaire', () => api.post(`/gestion/factures/${d.id}/refaire`), `Nouvelle facture préparée, en brouillon${d.kind === 'libre' ? ' : modifie-la si besoin' : ''}`); if (r?.id) open(r.id); };
  const libre = d.type === 'facture' && d.kind === 'libre' && !d.devis_id && d.lignes?.length === 1;
  const corriger = async () => {
    setBusy('edit');
    const clients = await api.get('/gestion/clients').catch(() => []);
    setBusy(null);
    const l = d.lignes[0];
    const v = await demander({
      titre: 'Modifier cette facture', champs: [
        { k: 'client_id', label: 'Client', type: 'select', value: d.client_id, options: Object.fromEntries((clients.length ? clients : [d.client]).map((c) => [c.id || d.client_id, c.nom])) },
        { k: 'libelle', label: 'Désignation', value: l.libelle, requis: true },
        { k: 'quantite', label: 'Quantité', type: 'number', step: 'any', min: 0, value: l.quantite, requis: true },
        { k: 'prix', label: 'Prix unitaire (€)', type: 'number', step: '0.01', min: 0, value: l.prix, requis: true },
        ...(settings.cotraitant?.actif ? [{ k: 'prestataire', label: 'Qui facture', type: 'select', value: d.prestataire || 'principal', options: { principal: settings.emetteur?.nom || 'Toi', cotraitant: settings.cotraitant.nom || 'Ton associé' } }] : []),
      ], bouton: 'Enregistrer',
    });
    if (v) await act('edit', () => api.patch(`/gestion/factures/${d.id}`, { client_id: v.client_id, prestataire: v.prestataire, lignes: [{ ...l, libelle: v.libelle, quantite: Number(v.quantite), prix: Number(v.prix) }] }), 'Facture modifiée');
  };
  const relancer = async () => {
    setBusy('relance');
    let p;
    try { p = await api.get(`/gestion/factures/${d.id}/relance?baseUrl=${encodeURIComponent(baseUrl)}`); } catch (e) { notify(e.message, true); } finally { setBusy(null); }
    if (!p) return;
    if (!p.niveau) { notify('La mise en demeure est déjà partie. La suite se passe hors du QG : conciliateur de justice (gratuit) ou injonction de payer.', true); return; }
    if (!p.a) { notify(`${nom} n'a pas d'adresse e-mail : complète sa fiche`, true); return; }
    const v = await demander({
      titre: `Envoyer ${p.niveau === 1 ? 'un rappel' : `une ${p.nom}`} à ${nom} ?`, texte: `${p.a} reçoit ce message pour la facture ${d.numero} de ${euro(d.montant)}. Relis-le et corrige-le si tu veux.`,
      alerte: p.niveau === 3 ? `Une mise en demeure a plus de poids en lettre recommandée : tu peux aussi copier ce texte et l'imprimer.${p.penalites?.aConfirmer ? ' Le taux légal a changé : vérifie le montant des pénalités sur service-public.gouv.fr.' : ''}` : null,
      champs: [{ k: 'objet', label: 'Objet', value: p.objet, requis: true }, { k: 'texte', label: 'Message', type: 'textarea', rows: 14, value: p.texte, requis: true }], bouton: 'Envoyer',
    });
    if (v) await act('relance', () => api.post(`/gestion/factures/${d.id}/relancer`, { baseUrl, ...v }), (r) => `Message envoyé (${r.nom})`);
  };

  const brouillon = d.statut === 'brouillon';
  const facture = d.type === 'facture';
  const actions = [
    d.type === 'devis' && brouillon && bouton('send', '✍️ Envoyer pour signature', envoyerDevis, 'primary'),
    d.type === 'devis' && brouillon && bouton('edit', 'Modifier', () => modifier(d)),
    d.type === 'devis' && d.statut === 'envoye' && bouton('send', d.statut_affiche === 'expire' ? 'Renvoyer (nouvelle date)' : 'Renvoyer', envoyerDevis, d.statut_affiche === 'expire' ? 'primary' : ''),
    d.type === 'devis' && d.statut === 'signe' && d.total_unique > 0 && !d.liees.some((x) => x.kind === 'solde' && x.statut !== 'annulee') && bouton('solde', 'Facture de solde (livraison)', solde),
    facture && brouillon && bouton('emit', `🧾 Émettre${email ? ' et envoyer' : ''}`, emettre, 'primary', d.controle?.bloquants?.length ? { disabled: true, title: d.controle.bloquants.join(' ') } : {}),
    brouillon && libre && bouton('edit', 'Modifier', corriger),
    facture && d.kind !== 'avoir' && d.statut === 'emise' && bouton('paid', 'Marquer payée', payee, 'green'),
    d.statut_affiche === 'a_rembourser' && bouton('paid', 'Marquer remboursé', rembourse, 'green'),
    d.statut_affiche === 'en_retard' && bouton('relance', 'Relancer', relancer),
    facture && ['emise', 'payee'].includes(d.statut) && email && bouton('renvoi', d.kind === 'avoir' ? "Renvoyer l'avoir" : 'Renvoyer la facture', renvoyer),
    facture && d.kind !== 'avoir' && d.statut === 'annulee' && d.numero && bouton('refaire', 'Refaire cette facture', refaire),
    d.type === 'devis' && bouton('dup', 'Dupliquer', dupliquer, 'ghost'),
    lien && bouton('lien', 'Copier le lien', () => copy(lien, notify, 'Lien client copié'), 'ghost'),
    bouton('print', 'Imprimer / PDF', () => window.print(), 'ghost'),
    facture && d.statut === 'payee' && d.montant !== 0 && bouton('impayee', 'Paiement noté par erreur', impayee, 'ghost'),
    d.type === 'devis' && d.statut === 'envoye' && bouton('refuse', 'Refusé par le client', refuser, 'ghost danger'),
    facture && d.kind !== 'avoir' && ['emise', 'payee'].includes(d.statut) && bouton('avoir', 'Annuler (avoir)', annuler, 'ghost danger'),
    brouillon && ['devis', 'facture'].includes(d.type) && bouton('del', 'Supprimer', supprimer, 'ghost danger'),
  ].filter(Boolean);
  const envoi = d.envoi?.statut;
  const interrompu = envoi === 'a_envoyer' && Date.now() - new Date(d.envoi.le) > 2 * 60_000;
  return (
    <div className="stack">
      {fenetre}
      <div className="row between no-print"><button className="btn ghost" onClick={onClose}>← Retour</button><StatutDoc s={d.statut_affiche} /></div>
      <div className="doc-actions no-print">{actions}</div>
      {(envoi === 'erreur' || interrompu) && <div className="notice no-print">{envoi === 'erreur' ? `L'e-mail n'est pas parti : ${d.envoi.erreur || 'erreur inconnue'}.` : "L'envoi de l'e-mail a été interrompu : il n'est peut-être pas arrivé."} Le document est bien enregistré, tu peux le renvoyer.</div>}
      {envoi === 'sans_adresse' && ['emise', 'envoye'].includes(d.statut) && <div className="notice no-print">Pas d'adresse e-mail pour {nom} : copie le lien et envoie-le lui.</div>}
      {d.note_interne && <div className="card no-print"><p className="eyebrow">Note pour vous deux (jamais montrée au client)</p><p className="pre small" style={{ margin: 0 }}>{d.note_interne}</p></div>}
      {facture && brouillon && <AvantEmission d={d} busy={busy} act={act} />}
      {d.type === 'devis' && d.retractation && <div className="notice info no-print">Signé après un rendez-vous sur place : le client a 14 jours pour se rétracter, et aucun acompte n'est demandé pendant 7 jours. Article et formulaire à faire relire une fois par un juriste.{d.statut === 'signe' ? ` Le client ${d.demarrage_anticipe ? 'a demandé' : "n'a pas demandé"} à commencer avant la fin du délai.` : ''}</div>}
      {d.type === 'devis' && d.statut === 'signe' && d.total_mensuel > 0 && (
        <div className="card row between no-print">
          <span>Abonnement de <b>{euro(d.total_mensuel)}/mois</b> : {d.abonnement?.actif ? `actif depuis le ${dateFr(d.abonnement.debut)}, facturé au début de chaque mois${d.abonnement.fin ? `. Dernier mois facturé : ${nomMois(d.abonnement.fin.slice(0, 7))}` : ''}.` : d.abonnement?.fin ? `arrêté le ${dateFr(d.abonnement.fin)}.` : 'à démarrer à la mise en service.'}</span>
          {d.abonnement?.actif ? (d.abonnement.fin ? bouton('abo', 'Continuer finalement', () => act('abo', () => api.post(`/gestion/devis/${d.id}/abonnement`, { actif: true }), "L'abonnement continue")) : bouton('abo', 'Arrêter', arreter, 'ghost danger')) : bouton('abo', d.abonnement?.fin ? 'Reprendre' : 'Démarrer', demarrer, 'primary')}
        </div>
      )}
      <Liens d={d} open={open} busy={busy} />
      <DocView data={{ ...d, document: d }} />
      {d.type === 'devis' && d.articles && <><h2 className="public-h2">Contrat de prestation (joint au devis)</h2><DocView data={{ ...d, document: { type: 'contrat', numero: '(établi à la signature)', date_doc: d.date_doc, devis_numero: d.numero, articles: d.articles, signe_client: d.signe_client, demarrage_anticipe: d.demarrage_anticipe } }} /></>}
    </div>
  );
}

// Ce qui manque avant d'émettre, dit clairement, et la date de la prestation.
function AvantEmission({ d, busy, act }) {
  const { bloquants = [], conseils = [] } = d.controle || {};
  const [le, setLe] = useState(d.prestation?.achevee_le || '');
  return (
    <div className="card stack no-print">
      <p className="eyebrow" style={{ margin: 0 }}>Avant d'émettre</p>
      {bloquants.map((x) => <div key={x} className="notice">{x}</div>)}
      {conseils.map((x) => <p key={x} className="small" style={{ margin: 0 }}>• {x}</p>)}
      {!bloquants.length && !conseils.length && <p className="small" style={{ margin: 0 }}>Tout est complet : tu peux l'émettre.</p>}
      {['libre', 'solde'].includes(d.kind) && (
        <div className="row aligne-bas">
          <Field label="Prestation achevée le" hint="Obligatoire si ce n'est pas le jour de la facture"><input type="date" value={le} onChange={(e) => setLe(e.target.value)} /></Field>
          <button className="btn" disabled={!!busy || !le || le === d.prestation?.achevee_le} onClick={() => act('date', () => api.patch(`/gestion/factures/${d.id}`, { prestation_le: le }), 'Date enregistrée')}>Enregistrer la date</button>
        </div>
      )}
    </div>
  );
}

function Liens({ d, open, busy }) {
  const autres = [
    d.devis_id && { id: d.devis_id, label: 'Voir le devis' },
    d.avoir?.id && { id: d.avoir.id, label: `Avoir ${d.avoir.numero}` },
    d.annule?.id && { id: d.annule.id, label: `Facture annulée ${d.annule.numero}` },
  ].filter(Boolean);
  if (!d.liees?.length && !autres.length) return null;
  return (
    <div className="card no-print">
      <p className="eyebrow">Documents liés</p>
      <div className="chips">
        {autres.map((x) => <button key={x.id} className="chip" disabled={!!busy} onClick={() => open(x.id)}>{x.label}</button>)}
        {(d.liees || []).map((x) => <button key={x.id} className="chip" disabled={!!busy} onClick={() => open(x.id)}>{x.type === 'contrat' ? 'Contrat' : KINDS[x.kind] || 'Facture'} {x.numero || '(brouillon)'} · {euro(x.montant)} · {(STATUTS_DOC[x.statut_affiche] || [x.statut_affiche])[0]}</button>)}
      </div>
    </div>
  );
}
