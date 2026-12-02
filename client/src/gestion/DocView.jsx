// Document au format papier : devis, contrat de prestation ou facture, avec les mentions obligatoires
// d'une micro-entreprise (EI, SIRET, TVA non applicable, pénalités de retard, indemnité de 40 €).
import React from 'react';
import { euro, dateFr, addDays, KINDS } from './format.js';

function Emetteur({ emetteur }) {
  const e = emetteur || {};
  return (
    <div className="d-emetteur">
      <img src="/sk-mark.png" alt="" className="d-logo" />
      <p>
        <b>{e.nom || 'SK Automation'}{e.nom && e.mention ? ` (${e.mention})` : ''}</b>
        {e.adresse && <><br />{e.adresse}</>}
        <br />{e.siret ? `SIRET ${e.siret}` : 'SIRET en cours d\'attribution'}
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

function Lignes({ lignes = [], acompte, tva }) {
  const unique = lignes.filter((l) => l.mode !== 'mensuel');
  const mensuel = lignes.filter((l) => l.mode === 'mensuel');
  const sum = (ls) => ls.reduce((t, l) => t + (Number(l.total ?? l.quantite * l.prix) || 0), 0);
  const table = (ls, titre) => (
    <>
      {titre && <p className="d-eyebrow" style={{ marginTop: 14 }}>{titre}</p>}
      <table className="d-table">
        <thead><tr><th>Désignation</th><th className="n">Qté</th><th className="n">Prix unitaire</th><th className="n">Total</th></tr></thead>
        <tbody>{ls.map((l, i) => <tr key={i}><td>{l.libelle}</td><td className="n">{l.quantite}</td><td className="n">{euro(l.prix)}</td><td className="n">{euro(l.total ?? l.quantite * l.prix)}</td></tr>)}</tbody>
      </table>
    </>
  );
  return (
    <div>
      {unique.length > 0 && table(unique, mensuel.length ? 'Mise en place (une fois)' : null)}
      {mensuel.length > 0 && table(mensuel, 'Services mensuels')}
      <div className="d-totaux">
        {unique.length > 0 && <p><span>{mensuel.length ? 'Total mise en place' : 'Total'}</span><b>{euro(sum(unique))}</b></p>}
        {mensuel.length > 0 && <p><span>Total mensuel</span><b>{euro(sum(mensuel))} / mois</b></p>}
        {acompte > 0 && unique.length > 0 && <p className="d-small"><span>Acompte à la signature ({acompte} %)</span><b>{euro((sum(unique) * acompte) / 100)}</b></p>}
        <p className="d-small">{tva === 'franchise' ? 'TVA non applicable, article 293 B du CGI' : 'Montants hors taxes'}</p>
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

export default function DocView({ data }) {
  const { document: d, client, emetteur, banque, tva = 'franchise', delaiPaiement = 30, articles, ville } = data;
  if (d.type === 'contrat') {
    const arts = d.articles || articles || [];
    return (
      <article className="paper">
        <header className="d-head"><Emetteur emetteur={emetteur} /><div className="d-ref"><p className="d-type">Contrat de prestation</p><p>N° {d.numero}</p><p className="d-small">Établi le {dateFr(d.date_doc)}{d.devis_numero ? ` · devis ${d.devis_numero}` : ''}</p></div></header>
        <p className="d-parties">Entre <b>{emetteur?.nom || 'SK Automation'}</b>{emetteur?.mention ? ` (${emetteur.mention})` : ''}{emetteur?.siret ? `, SIRET ${emetteur.siret}` : ''}{emetteur?.adresse ? `, ${emetteur.adresse}` : ''}, ci-après « le Prestataire », et <b>{client?.nom}</b>{client?.siren ? `, SIREN ${client.siren}` : ''}{client?.adresse ? `, ${client.adresse}` : ''}{client?.contact ? `, représenté par ${client.contact}` : ''}, ci-après « le Client ».</p>
        {arts.map((a, i) => (
          <section key={a.titre} className="d-article">
            <h4>Article {i + 1} · {a.titre}</h4>
            {(a.paras || []).map((p, j) => <p key={j}>{p}</p>)}
            {a.puces && <ul>{a.puces.map((p, j) => <li key={j}>{p}</li>)}</ul>}
          </section>
        ))}
        <div className="d-sigs"><Sig titre="Le Prestataire" s={d.signe_prestataire} /><Sig titre="Le Client" s={d.signe_client} /></div>
      </article>
    );
  }
  const isDevis = d.type === 'devis';
  return (
    <article className="paper">
      <header className="d-head">
        <Emetteur emetteur={emetteur} />
        <div className="d-ref">
          <p className="d-type">{isDevis ? 'Devis' : KINDS[d.kind] || 'Facture'}</p>
          <p>{d.numero ? `N° ${d.numero}` : 'Brouillon (non numéroté)'}</p>
          <p className="d-small">
            {isDevis ? 'Établi le' : 'Émise le'} {dateFr(d.date_doc)}
            {isDevis && <><br />Valable jusqu'au {dateFr(d.expire_le || addDays(d.date_doc, d.validite_jours || 30))}</>}
            {!isDevis && d.echeance && <><br />À régler avant le {dateFr(d.echeance)}</>}
            {d.periode && <><br />Période : {new Date(`${d.periode}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</>}
          </p>
        </div>
      </header>
      <Client client={client} titre={isDevis ? 'Pour' : 'Facturé à'} />
      {isDevis && d.objet && <p className="d-objet"><span className="d-eyebrow">Objet</span><br />{d.objet}</p>}
      <Lignes lignes={d.lignes} acompte={isDevis ? d.acompte_pct : 0} tva={tva} />
      {isDevis ? (
        <div className="d-conditions">
          {d.delai && <p><b>Délai de réalisation :</b> {d.delai}</p>}
          {d.notes && <p>{d.notes}</p>}
          <p className="d-small">Conditions : {d.acompte_pct > 0 ? `acompte de ${d.acompte_pct} % à la signature, solde à la livraison` : 'paiement à la livraison'}{d.total_mensuel > 0 ? ', services mensuels facturés chaque mois à compter de la mise en service, sans engagement de durée' : ''}. Paiement par virement sous {delaiPaiement} jours. La signature de ce devis vaut acceptation du contrat de prestation joint.</p>
          <div className="d-sigs"><div /><Sig titre="Le Client" s={d.signe_client} /></div>
        </div>
      ) : (
        <div className="d-conditions">
          <p><b>Échéance :</b> {d.echeance ? dateFr(d.echeance) : `à ${delaiPaiement} jours`} · paiement par virement{banque?.iban ? <> sur le compte <b>{banque.iban}</b>{banque.bic ? ` (BIC ${banque.bic})` : ''}{banque.titulaire ? `, titulaire ${banque.titulaire}` : ''}</> : ''}.</p>
          <p className="d-small">En cas de retard de paiement, des pénalités égales à trois fois le taux d'intérêt légal sont exigibles, ainsi qu'une indemnité forfaitaire de 40 € pour frais de recouvrement (articles L441-10 et D441-5 du Code de commerce). Pas d'escompte pour paiement anticipé.</p>
          {d.statut === 'payee' && <p className="d-paid">Payée le {dateFr(d.paye_le)}</p>}
        </div>
      )}
      {ville && <p className="d-small" style={{ marginTop: 18 }}>Fait à {ville}.</p>}
    </article>
  );
}
