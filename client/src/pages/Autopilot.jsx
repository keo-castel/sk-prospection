import React, { useCallback, useState } from 'react';
import { api, fmtTime, adresseValide } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Stat, Spinner, Chargement, Technique } from '../ui.jsx';

export default function Autopilot({ notify, refresh, go }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(null);
  const [testTo, setTestTo] = useState('');

  const [erreur, setErreur] = useState(null);
  const load = useCallback(() => api.get('/autopilot').then((r) => { setSt(r); setErreur(null); }).catch(setErreur), []);
  useRafraichir(load, 10000);

  const act = async (key, url, ok, body) => {
    setBusy(key);
    try {
      const r = await api.post(url, body);
      notify(typeof ok === 'function' ? ok(r) : ok);
      load();
      refresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setBusy(null);
    }
  };

  if (!st) return <Chargement erreur={erreur} onRetry={load} quoi="l'autopilote" />;
  const next = st.nextAt && st.running ? Math.max(0, Math.round((st.nextAt - Date.now()) / 60000)) : null;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Autopilote</h1>
        <p className="subtitle">
          Il envoie seul les messages approuvés (les plus prometteurs d'abord), puis relance ceux qui ne répondent pas 4 jours et 10 jours après, depuis ta boîte mail,
          aux heures de bureau, avec quelques minutes d'écart entre deux envois. Il lit les réponses et arrête les relances dès qu'un prospect répond.
        </p>
      </div>

      {!st.smtp && (
        <div className="notice">
          La boîte d'envoi n'est pas branchée : aucun e-mail ne part.
          <Technique>Variables SMTP_HOST, SMTP_USER et SMTP_PASS (mot de passe d'application) ; pour lire les réponses, IMAP_HOST. Dans les réglages du serveur pour le site en ligne, dans le fichier .env sur ton ordinateur (voir le README).</Technique>
        </div>
      )}
      {st.pausedReason && <div className="notice">En pause : {st.pausedReason}</div>}
      {st.dryRun && <div className="notice info">Mode test : chaque e-mail arrive dans ta boîte ({st.from}) avec le destinataire prévu dans l'objet. Aucun prospect ne reçoit rien. À désactiver dans Réglages.</div>}
      {st.boites?.length > 1 && (
        <div className="notice info">
          Deux boîtes : les nouvelles conversations partent de <b>{st.boites.find((b) => b.nouvelles)?.adresse}</b>.
          {' '}Celles commencées avec {st.boites.filter((b) => !b.nouvelles).map((b) => b.adresse).join(', ')} s'y terminent (relances, réponses), et le QG lit les réponses dans les deux.
          {st.rampeSk ? ` Boîte neuve, on augmente peu à peu : ${st.rampeSk.envoyes} e-mail${st.rampeSk.envoyes > 1 ? 's' : ''} sur ${st.rampeSk.plafond} aujourd'hui (+2 par jour d'envoi).` : ''}
        </div>
      )}
      {st.lectureKo?.length > 0 && <div className="notice">Le courrier d'une boîte n'a pas pu être lu à la dernière relève : ses relances attendent la prochaine lecture réussie. Le détail est dans le journal.</div>}
      {st.boitesPause?.map((b) => (
        <div className="notice" key={b.boite}>
          La boîte <b>{b.adresse}</b> refuse d'envoyer pour l'instant ({b.motif}). Je réessaie {new Date(b.jusqua).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} : les messages en attente gardent leur place.
        </div>
      ))}

      <div className="card">
        <div className="row between">
          <div className="row">
            <span className={`dot ${st.running ? 'on' : ''}`} />
            <b>{st.running ? 'En marche' : 'Arrêté'}</b>
            <span className="small">
              {st.running && (st.inWindow ? (next != null ? `prochain envoi dans environ ${next} min` : '') : 'hors heures de bureau : reprise aux prochaines heures de bureau')}
            </span>
          </div>
          <div className="row">
            <button className="btn" disabled={!!busy || !st.smtp} onClick={() => act('test', '/autopilot/test-email', (r) => `E-mail de test envoyé à ${r.to}`)}>{busy === 'test' ? <Spinner /> : null}Tester la boîte</button>
            {st.imap && <button className="btn" disabled={!!busy} onClick={() => act('inbox', '/autopilot/inbox', (r) => r.replies || r.bounces ? `${r.replies} réponse${r.replies > 1 ? 's' : ''}, ${r.bounces} adresse${r.bounces > 1 ? 's' : ''} en erreur` : 'Aucune nouvelle réponse')}>{busy === 'inbox' ? <Spinner /> : null}Lire les réponses</button>}
            {st.running
              ? <button className="btn danger" disabled={!!busy} onClick={() => confirm('Arrêter l\'autopilote ?\n\nPlus aucun message ni relance ne partira tant que tu ne l\'auras pas redémarré.') && act('stop', '/autopilot/stop', 'Autopilote arrêté')}>{busy === 'stop' ? <Spinner /> : null}Arrêter</button>
              : <button className="btn primary" disabled={!!busy || !st.smtp} onClick={() => act('start', '/autopilot/start', 'Autopilote démarré')}>{busy === 'start' ? <Spinner /> : null}Démarrer</button>}
          </div>
        </div>
      </div>

      <div className="grid g4">
        <Stat label={`Nouveaux e-mails aujourd'hui (${st.emailCap} au plus)`} value={st.premiersToday ?? st.sentToday} tone="copper" />
        <Stat label={`Relances aujourd'hui (${st.relanceCap ?? '?'} au plus)`} value={st.relancesToday ?? 0} />
        <Stat label={`SMS aujourd'hui (${st.smsCap} au plus)`} value={st.sms ? st.smsToday : 'pas branché'} />
        <Stat label="Dernière lecture des réponses" value={st.imap ? (st.lastInbox ? fmtTime(st.lastInbox) : 'bientôt') : 'pas branché'} />
        <Stat label="Dernier envoi" value={st.lastAction ? st.lastAction.nom : 'aucun'} />
      </div>
      {st.file && st.file.enAttente > 0 && (
        <p className="small">
          <b>File d'attente :</b> {st.file.enAttente} message{st.file.enAttente > 1 ? 's' : ''} prêt{st.file.enAttente > 1 ? 's' : ''} à partir, soit environ {st.file.jours} jour{st.file.jours > 1 ? 's' : ''} d'envoi
          {st.file.parJour < st.emailCap ? ` (à peu près ${st.file.parJour} nouveaux messages par jour, le temps que la boîte se fasse connaître)` : ''}.
          {st.file.pleine ? ' La chasse du jour attend que la file redescende sous une semaine.' : ''}
        </p>
      )}
      <p className="small">Deux plafonds : les nouveaux e-mails et les relances ont chacun le leur. Une boîte neuve démarre doucement (10 e-mails le premier jour, puis +2 chaque jour d'envoi) : une adresse qui écrit d'un coup à 50 inconnus finit en spam. <a href="#settings" onClick={(e) => { e.preventDefault(); go('settings'); }}>Réglages</a></p>

      {st.smtp && (
        <div className="card">
          <p className="eyebrow">Tes e-mails arrivent-ils bien ?</p>
          <ol className="small" style={{ paddingLeft: 20, margin: '0 0 12px' }}>
            <li>Ouvre <a href="https://www.mail-tester.com" target="_blank" rel="noreferrer">mail-tester.com</a> et copie l'adresse qu'il affiche.</li>
            <li>Colle-la ici et envoie : le QG y envoie un vrai message de prospection (le prochain de la file, avec ta signature). La fiche ne bouge pas et le prospect ne reçoit rien.</li>
            <li>Reviens sur le site et demande ton score. Vise 9/10 ou plus ; en dessous, le site explique ce qui coince.</li>
          </ol>
          <div className="row">
            <input type="email" placeholder="Adresse donnée par mail-tester.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} aria-label="Adresse de test" style={{ flex: '1 1 240px' }} />
            <button className="btn" disabled={!!busy || !adresseValide(testTo)} onClick={() => act('exemple', '/autopilot/test-email', (r) => `Message de « ${r.nom} » envoyé en exemple à ${r.to}`, { to: testTo.trim(), exemple: true })}>{busy === 'exemple' ? <Spinner /> : null}Envoyer un vrai message</button>
          </div>
        </div>
      )}

      <div className="card">
        <p className="eyebrow">Journal</p>
        <div className="log">
          {st.journal.map((j, i) => <div key={i} className={j.level}><time>{fmtTime(j.date)}</time>{j.msg}</div>)}
        </div>
      </div>
    </div>
  );
}
