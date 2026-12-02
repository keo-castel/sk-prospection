// Page vue par le client, sans compte : /signer/<lien> (lire le devis et le contrat, signer)
// ou /doc/<lien> (consulter et imprimer une facture ou un contrat).
import React, { useEffect, useState } from 'react';
import DocView from './DocView.jsx';
import SignaturePad from './SignaturePad.jsx';

const token = () => location.pathname.split('/').filter(Boolean)[1] || '';

async function call(method, url, body) {
  const res = await fetch(`/api/public/doc/${token()}${url}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

export default function PublicDoc() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [nom, setNom] = useState('');
  const [accepte, setAccepte] = useState(false);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const load = () => call('GET', '').then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const sign = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await call('POST', '/sign', { nom, accepte, signature });
      setDone(r);
      await load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="public-wrap"><div className="public-bar"><img src="/sk-mark.png" alt="SK Automation" /></div>{err ? <div className="notice">{err}</div> : <p className="small">Chargement…</p>}</div>;
  const d = data.document;
  const aSigner = d.type === 'devis' && d.statut === 'envoye' && !data.expire;
  return (
    <div className="public-wrap">
      <div className="public-bar no-print">
        <img src="/sk-mark.png" alt="SK Automation" />
        <button className="btn sm" onClick={() => window.print()}>Imprimer / PDF</button>
      </div>
      {done && <div className="notice ok no-print">Merci {nom.split(' ')[0]} ! Le devis et le contrat ({done.contrat}) sont signés. Vous allez recevoir une confirmation par e-mail.</div>}
      {d.type === 'devis' && d.statut === 'signe' && !done && <div className="notice ok no-print">Ce devis a été signé le {new Date(d.signe_client?.signe_le).toLocaleDateString('fr-FR')}. Merci !</div>}
      {data.expire && <div className="notice no-print">Ce devis a expiré. Contactez-nous pour en recevoir une nouvelle version.</div>}
      <DocView data={data} />
      {d.type === 'devis' && (
        <>
          <h2 className="public-h2">Contrat de prestation</h2>
          <DocView data={{ ...data, document: { type: 'contrat', numero: '(établi à la signature)', date_doc: d.date_doc, devis_numero: d.numero, articles: data.articles, signe_client: d.signe_client } }} />
        </>
      )}
      {aSigner && (
        <section className="public-sign no-print">
          <h2 className="public-h2">Signer le devis et le contrat</h2>
          <label className="check"><input type="checkbox" checked={accepte} onChange={(e) => setAccepte(e.target.checked)} /> J'ai lu le devis et le contrat de prestation : bon pour accord.</label>
          <label className="f"><span>Nom et prénom du signataire</span><input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Jean Dupont" autoComplete="name" /></label>
          <SignaturePad label="Signez ici, au doigt ou à la souris" value={signature} onChange={setSignature} />
          {err && <div className="notice">{err}</div>}
          <button className="btn primary" disabled={busy || !accepte || !nom.trim() || !signature} onClick={sign}>{busy ? 'Signature…' : 'Signer'}</button>
          <p className="small">En signant, vous acceptez le devis et le contrat ci-dessus. La date, l'heure et votre nom sont enregistrés avec votre signature.</p>
        </section>
      )}
    </div>
  );
}
