// Page vue par le client, sans compte : /signer/<lien> (lire le devis et le contrat, signer)
// ou /doc/<lien> (consulter et imprimer une facture, un avoir ou un contrat).
import React, { useEffect, useRef, useState } from 'react';
import DocView from './DocView.jsx';
import SignaturePad from './SignaturePad.jsx';
import { dateFr } from './format.js';
import './gestion.css';

const token = () => location.pathname.split('/').filter(Boolean)[1] || '';

async function call(method, url, body) {
  const res = await fetch(`/api/public/doc/${token()}${url}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Erreur ${res.status}`), { status: res.status });
  return data;
}

// Au téléphone, la signature est tout en bas : un bouton y mène, tant qu'elle n'est pas à l'écran.
function AllerSigner({ cible }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!cible.current || !window.IntersectionObserver) return undefined;
    const o = new IntersectionObserver(([e]) => setVisible(!e.isIntersecting));
    o.observe(cible.current);
    return () => o.disconnect();
  }, [cible]);
  if (!visible) return null;
  return <div className="aller-signer no-print"><button className="btn primary" onClick={() => cible.current.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Aller à la signature ↓</button></div>;
}

export default function PublicDoc() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [nom, setNom] = useState('');
  const [accepte, setAccepte] = useState(false);
  const [demarrage, setDemarrage] = useState(false);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const zone = useRef(null);

  const load = () => call('GET', '').then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const sign = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await call('POST', '/sign', { nom, accepte, signature, version: data.version, demarrage_anticipe: demarrage });
      setDone(r);
      await load();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      // Devis mis à jour ou déjà signé pendant la lecture : on affiche la dernière version, à relire avant de signer.
      if (e.status === 409) { setAccepte(false); await load(); }
      setErr(e.status === 409 && /mis à jour/.test(e.message) ? "Le devis ou le contrat vient d'être mis à jour : la dernière version est affichée ci-dessus. Relisez-la, puis cochez à nouveau la case pour signer." : e.message);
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
        <button className="btn" onClick={() => window.print()}>Imprimer / PDF</button>
      </div>
      {done && (
        <div className="notice ok no-print">
          Merci {nom.split(' ')[0]} ! Le devis et le contrat{done.contrat ? ` ${done.contrat}` : ''} sont signés. Vous allez recevoir une confirmation par e-mail.
          {done.lien && <> <a href={done.lien}>Voir et imprimer mon contrat signé</a></>}
        </div>
      )}
      {d.type === 'devis' && d.statut === 'signe' && !done && <div className="notice ok no-print">Ce devis a été signé le {dateFr(d.signe_client?.signe_le)}. Merci !</div>}
      {d.type === 'devis' && ['refuse', 'annulee'].includes(d.statut) && <div className="notice no-print">Ce devis n'est plus disponible à la signature. Contactez-nous si vous souhaitez en recevoir un nouveau.</div>}
      {data.expire && <div className="notice no-print">Ce devis a expiré le {dateFr(d.expire_le)}. Contactez-nous pour en recevoir une nouvelle version.</div>}
      {d.avoir && <div className="notice no-print">Cette facture est annulée par l'avoir {d.avoir.numero} : vous n'avez rien à payer.</div>}
      <DocView data={data} />
      {d.type === 'devis' && (
        <>
          <h2 className="public-h2">Contrat de prestation</h2>
          <DocView data={{ ...data, document: { type: 'contrat', numero: d.statut === 'signe' ? '(voir le contrat signé)' : '(établi à la signature)', date_doc: d.date_doc, devis_numero: d.numero, articles: data.articles, signe_client: d.signe_client, demarrage_anticipe: d.demarrage_anticipe } }} />
        </>
      )}
      {aSigner && (
        <section ref={zone} id="signature" className="public-sign no-print">
          <h2 className="public-h2">Signer le devis et le contrat</h2>
          <label className="check"><input type="checkbox" checked={accepte} onChange={(e) => setAccepte(e.target.checked)} /> <span>J'ai lu le devis et le contrat de prestation : bon pour accord.</span></label>
          {data.case_demarrage && (
            <div className="public-option">
              <label className="check"><input type="checkbox" checked={demarrage} onChange={(e) => setDemarrage(e.target.checked)} /> <span>{data.case_demarrage}</span></label>
              <p className="small">Facultatif. Sans cette demande, nous commencerons après le délai de rétractation de 14 jours.</p>
            </div>
          )}
          <label className="f"><span>Nom et prénom du signataire</span><input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Jean Dupont" autoComplete="name" /></label>
          <SignaturePad label="Signez ici, au doigt ou à la souris" value={signature} onChange={setSignature} />
          {err && <div className="notice" role="alert">{err}</div>}
          <button className="btn primary" disabled={busy || !accepte || !nom.trim() || !signature} onClick={sign}>{busy ? 'Signature…' : 'Signer'}</button>
          <p className="small">En signant, vous acceptez le devis et le contrat ci-dessus. La date, l'heure, votre nom et votre adresse de connexion sont enregistrés avec votre signature.</p>
        </section>
      )}
      {!aSigner && err && <div className="notice no-print" role="alert">{err}</div>}
      {aSigner && <AllerSigner cible={zone} />}
    </div>
  );
}
