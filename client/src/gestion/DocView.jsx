// Document au format papier : devis, contrat de prestation, facture ou avoir, avec les mentions obligatoires d'une
// micro-entreprise (EI, SIRET, mention de TVA, pénalités de retard, indemnité de 40 €). Les mentions qui dépendent de la
// date (TVA) viennent toutes faites du serveur : fiscal.js.
import React from 'react';
import { euro, dateFr, addDays, nomMois, KINDS, MODES_PAIEMENT } from './format.js';

const nomEI = (p) => `${p?.nom || 'SK Automation'}${p?.nom && p?.mention ? ` (${p.mention})` : ''}`;
const siretDe = (p) => (p?.siret ? `SIRET ${p.siret}` : 'SIRET en cours d\'attribution');
const delaiTexte = (j) => (Number(j) > 0 ? `sous ${j} jours` : 'à réception de la facture');

// En-tête : la micro-entreprise qui émet (avec la marque commune), ou les deux en co-traitance.
function Emetteur({ emetteur, marque, prestataires }) {
  const e = emetteur || {};
  if (prestataires?.length > 1) {
    return (
      <div className="d-emetteur">
        <img src="/sk-mark.png" alt="" className="d-logo" />
        <p>
          <b>{marque || prestataires.map((p) => p.nom).join(' et ')}</b>
          <br />Co-traitance entre :
          {prestataires.map((p) => <React.Fragment key={p.id}><br />{nomEI(p)} · {siretDe(p)}{p.adresse ? ` · ${p.adresse}` : ''}</React.Fragment>)}
          {(e.email || e.telephone) && <><br />{[e.email, e.telephone].filter(Boolean).join(' · ')}</>}
          {e.site && <><br />{e.site}</>}
        </p>
      </div>
    );
  }
  return (
    <div className="d-emetteur">
      <img src="/sk-mark.png" alt="" className="d-logo" />
      <p>
        <b>{nomEI(e)}</b>
        {marque && e.nom && marque !== e.nom && <><br />Sous la marque {marque}</>}
        {e.adresse && <><br />{e.adresse}</>}
        <br />{siretDe(e)}
        {(e.email || e.telephone) && <><br />{[e.email, e.telephone].filter(Boolean).join(' · ')}</>}
        {e.site && <><br />{e.site}</>}
      </p>
    </div>
  );
}

function Client({ client, titre }) {
  return (
    <div className="d-client">
      <p className="d-eyebrow">{titre}</p>
      <p><b>{client?.nom}</b>
        {client?.adresse && <><br />{client.adresse}</>}
        {client?.siren && <><br />SIREN {client.siren}</>}
        {client?.contact && <><br />{client.contact}</>}
      </p>
    </div>
  );
}

function Lignes({ lignes = [], acompte, acompteMontant, tva, prestataires, net }) {
  const par = prestataires?.length > 1 ? Object.fromEntries(prestataires.map((p) => [p.id, (p.nom || '').split(' ')[0] || p.id])) : null;
  const unique = lignes.filter((l) => l.mode !== 'mensuel');
  const mensuel = lignes.filter((l) => l.mode === 'mensuel');
  const sum = (ls) => ls.reduce((t, l) => t + (Number(l.total ?? l.quantite * l.prix) || 0), 0);
  const table = (ls, titre) => (
    <>
      {titre && <p className="d-eyebrow" style={{ marginTop: 14 }}>{titre}</p>}
      <table className="d-table">
        <thead><tr><th>Désignation</th>{par && <th>Par</th>}<th className="n">Qté</th><th className="n">Prix unitaire</th><th className="n">Total</th></tr></thead>
        <tbody>{ls.map((l, i) => <tr key={i}><td>{l.libelle}</td>{par && <td>{l.prestataire === 'partage' ? `${par.principal} ${l.part ?? 50} % · ${par.cotraitant} ${100 - (l.part ?? 50)} %` : par[l.prestataire || 'principal']}</td>}<td className="n">{l.quantite}</td><td className="n">{euro(l.prix)}</td><td className="n">{euro(l.total ?? l.quantite * l.prix)}</td></tr>)}</tbody>
      </table>
    </>
  );
  return (
    <div>
      {unique.length > 0 && table(unique, mensuel.length ? 'Mise en place (une fois)' : null)}
      {mensuel.length > 0 && table(mensuel, net ? null : 'Services mensuels')}
      <div className="d-totaux">
        {net ? (
          <>
            <p><span>Total HT</span><b>{euro(sum(lignes))}</b></p>
            <p className="d-small d-tva">{tva}</p>
            <p className="d-net"><span>{net}</span><b>{euro(Math.abs(sum(lignes)))}</b></p>
          </>
        ) : (
          <>
            {unique.length > 0 && <p><span>{mensuel.length ? 'Total HT, mise en place' : 'Total HT'}</span><b>{euro(sum(unique))}</b></p>}
            {mensuel.length > 0 && <p><span>Total HT, chaque mois</span><b>{euro(sum(mensuel))} / mois</b></p>}
            <p className="d-small d-tva">{tva}</p>
            {acompte > 0 && unique.length > 0 && <p className="d-small"><span>Acompte ({acompte} %)</span><b>{euro(acompteMontant ?? (sum(unique) * acompte) / 100)}</b></p>}
          </>
        )}
      </div>
    </div>
  );
}

function Sig({ titre, s }) {
  return (
    <div className="d-sig">
      <p className="d-eyebrow">{titre}</p>
      {s?.signature ? <img src={s.signature} alt={`Signature de ${s.nom}`} /> : <div className="d-sig-empty" />}
      <p className="d-small">{s ? `${s.nom}, le ${dateFr(s.signe_le)}` : 'Lu et approuvé, bon pour accord'}</p>
    </div>
  );
}

const Article = ({ a, titre }) => (
  <section className="d-article">
    <h4>{titre}</h4>
    {(a.paras || []).map((p, j) => <p key={j}>{p}</p>)}
    {a.puces && <ul>{a.puces.map((p, j) => <li key={j}>{p}</li>)}</ul>}
  </section>
);

function Contrat({ data, co }) {
  const { document: d, client, emetteur, articles, marque, case_demarrage: demarrage } = data;
  const tous = d.articles || articles || [];
  const arts = tous.filter((a) => !a.annexe);
  const annexes = tous.filter((a) => a.annexe);
  const sigs = d.signe_prestataires || (co ? co.map((p) => ({ id: p.id, nom: p.nom })) : null);
  return (
    <article className="paper">
      <header className="d-head"><Emetteur emetteur={emetteur} marque={marque} prestataires={co} /><div className="d-ref"><p className="d-type">Contrat de prestation</p><p>N° {d.numero}</p><p className="d-small">Établi le {dateFr(d.date_doc)}{d.devis_numero ? ` · devis ${d.devis_numero}` : ''}</p></div></header>
      <p className="d-parties">Entre {co
        ? <>{co.map((p, i) => <React.Fragment key={p.id}>{i > 0 ? ' et ' : ''}<b>{nomEI(p)}</b>{p.siret ? `, SIRET ${p.siret}` : ''}{p.adresse ? `, ${p.adresse}` : ''}</React.Fragment>)}, agissant en co-traitance{marque ? <> sous la marque commune « {marque} »</> : ''}, ci-après ensemble « les Prestataires » et chacun « le Prestataire », et</>
        : <><b>{emetteur?.nom || 'SK Automation'}</b>{emetteur?.mention ? ` (${emetteur.mention})` : ''}{emetteur?.siret ? `, SIRET ${emetteur.siret}` : ''}{emetteur?.adresse ? `, ${emetteur.adresse}` : ''}, ci-après « le Prestataire », et</>} <b>{client?.nom}</b>{client?.siren ? `, SIREN ${client.siren}` : ''}{client?.adresse ? `, ${client.adresse}` : ''}{client?.contact ? `, représenté par ${client.contact}` : ''}, ci-après « le Client ».</p>
      {arts.map((a, i) => <Article key={a.titre} a={a} titre={`Article ${i + 1} · ${a.titre}`} />)}
      {d.demarrage_anticipe && demarrage && <Article a={{ paras: [`Le Client a coché la case suivante : « ${demarrage} »`] }} titre="Démarrage avant la fin du délai de rétractation" />}
      <div className={`d-sigs${sigs?.length > 1 ? ' d-sigs3' : ''}`}>
        {sigs?.length > 1
          ? sigs.map((s) => <Sig key={s.id} titre={`Le Prestataire · ${s.nom || ''}`} s={s.signature ? s : null} />)
          : <Sig titre="Le Prestataire" s={d.signe_prestataire} />}
        <Sig titre="Le Client" s={d.signe_client} />
      </div>
      {annexes.map((a) => <div key={a.titre} className="d-annexe"><Article a={a} titre={`Annexe · ${a.titre}`} /></div>)}
    </article>
  );
}

function ConditionsDevis({ d, co, delaiPaiement }) {
  const acompte = d.retractation ? `acompte de ${d.acompte_pct} % facturé au plus tôt huit jours après la signature, solde à la livraison` : `acompte de ${d.acompte_pct} % à la signature, solde à la livraison`;
  return (
    <div className="d-conditions">
      {d.delai && <p><b>Délai de réalisation :</b> {d.delai}</p>}
      {d.notes && <p className="d-notes">{d.notes}</p>}
      <p className="d-small">Conditions : {d.total_unique > 0 || !d.total_mensuel ? `${d.acompte_pct > 0 ? acompte : 'paiement à la livraison'}${d.total_mensuel > 0 ? ', ' : ''}` : ''}{d.total_mensuel > 0 ? 'services mensuels facturés chaque mois à compter de la mise en service, sans engagement de durée' : ''}. Paiement par virement {delaiTexte(delaiPaiement)}.{co ? ' Chaque prestataire facture directement sa part.' : ''} La signature de ce devis vaut acceptation du contrat de prestation joint.</p>
      <div className="d-sigs"><div /><Sig titre="Le Client" s={d.signe_client} /></div>
    </div>
  );
}

function ConditionsFacture({ d, banque, client, delaiPaiement }) {
  const avoir = d.kind === 'avoir';
  const compte = banque?.iban ? <> sur le compte <b>{banque.iban}</b>{banque.bic ? ` (BIC ${banque.bic})` : ''}{banque.titulaire ? `, titulaire ${banque.titulaire}` : ''}</> : '';
  const aPayer = !avoir && d.montant > 0 && !['payee', 'annulee'].includes(d.statut);
  return (
    <div className="d-conditions">
      {avoir && <p><b>Cet avoir annule la facture {d.annule?.numero} du {dateFr(d.annule?.date)}.</b>{d.motif ? ` Motif : ${d.motif}.` : ''} {d.a_rembourser ? (d.statut === 'payee' ? `Remboursé le ${dateFr(d.paye_le)}.` : 'Le montant sera remboursé par virement.') : "Il n'y a rien à payer."}</p>}
      {aPayer && <p><b>Échéance :</b> {d.echeance ? (d.echeance > d.date_doc ? dateFr(d.echeance) : 'à réception') : Number(delaiPaiement) > 0 ? `à ${delaiPaiement} jours` : 'à réception'} · paiement par virement{compte}.</p>}
      {!avoir && d.montant === 0 && <p>Entièrement réglée par l'acompte : il n'y a rien à payer.</p>}
      {(d.nature || d.statut === 'brouillon') && <p className="d-small">Nature de l'opération : {d.nature || 'prestation de services'}.</p>}
      {!avoir && !client?.particulier && <p className="d-small">En cas de retard de paiement, des pénalités égales à trois fois le taux d'intérêt légal sont exigibles, ainsi qu'une indemnité forfaitaire de 40 € pour frais de recouvrement (articles L441-10 et D441-5 du Code de commerce). Pas d'escompte pour paiement anticipé.</p>}
      {d.statut === 'payee' && !avoir && d.montant > 0 && <p className="d-paid">Payée le {dateFr(d.paye_le)}{d.mode_paiement ? ` · ${MODES_PAIEMENT[d.mode_paiement] || d.mode_paiement}` : ''}</p>}
      {d.statut === 'annulee' && d.avoir && <p className="d-paid d-annulee">Annulée par l'avoir {d.avoir.numero} du {dateFr(d.avoir.date)}</p>}
    </div>
  );
}

export default function DocView({ data }) {
  const { document: d, client, emetteur, banque, delaiPaiement = 30, ville, marque, prestataires, mention_tva: tva, acompte_montant: acompteMontant } = data;
  const co = d.type !== 'facture' && prestataires?.length > 1 ? prestataires : null;
  if (d.type === 'contrat') return <Contrat data={data} co={co} />;
  const isDevis = d.type === 'devis';
  const avoir = d.kind === 'avoir';
  const p = d.prestation;
  return (
    <article className="paper">
      <header className="d-head">
        <Emetteur emetteur={emetteur} marque={marque} prestataires={co} />
        <div className="d-ref">
          <p className="d-type">{isDevis ? 'Devis' : KINDS[d.kind] || 'Facture'}</p>
          <p>{d.numero ? `N° ${d.numero}` : 'Brouillon (non numéroté)'}</p>
          <p className="d-small">
            {isDevis || avoir ? 'Établi le' : d.statut === 'brouillon' ? 'Préparée le' : 'Émise le'} {dateFr(d.date_doc)}
            {isDevis && <><br />Valable jusqu'au {dateFr(d.expire_le || addDays(d.date_doc, d.validite_jours || 30))}</>}
            {!isDevis && !avoir && d.echeance && d.montant > 0 && <><br />{d.echeance > d.date_doc ? `À régler avant le ${dateFr(d.echeance)}` : 'À régler à réception'}</>}
            {p?.du ? <><br />Prestation du {dateFr(p.du)} au {dateFr(p.au)}</> : d.periode ? <><br />Période : {nomMois(d.periode)}</> : null}
            {p?.achevee_le && <><br />Prestation achevée le {dateFr(p.achevee_le)}</>}
          </p>
        </div>
      </header>
      <Client client={client} titre={isDevis ? 'Pour' : avoir ? 'Pour' : 'Facturé à'} />
      {isDevis && d.objet && <p className="d-objet"><span className="d-eyebrow">Objet</span><br />{d.objet}</p>}
      <Lignes lignes={d.lignes} acompte={isDevis ? d.acompte_pct : 0} acompteMontant={acompteMontant} tva={tva} prestataires={co} net={isDevis ? null : avoir ? (d.a_rembourser ? 'Net à rembourser' : 'Montant annulé') : 'Net à payer'} />
      {isDevis ? <ConditionsDevis d={d} co={co} delaiPaiement={delaiPaiement} /> : <ConditionsFacture d={d} banque={banque} client={client} delaiPaiement={delaiPaiement} />}
      {ville && isDevis && <p className="d-small" style={{ marginTop: 18 }}>Fait à {ville}.</p>}
    </article>
  );
}
