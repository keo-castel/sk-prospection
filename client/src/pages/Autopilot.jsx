import React, { useCallback, useState } from 'react';
import { api, fmtTime } from '../api.js';
import { useRafraichir } from '../rafraichir.js';
import { Stat, Spinner } from '../ui.jsx';

export default function Autopilot({ notify, refresh, go }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(null);
  const [testTo, setTestTo] = useState('');

  const load = useCallback(() => api.get('/autopilot').then(setSt), []);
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

  if (!st) return null;
  const next = st.nextAt && st.running ? Math.max(0, Math.round((st.nextAt - Date.now()) / 60000)) : null;

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <h1 className="title">Autopilote</h1>
        <p className="subtitle">
          Il envoie seul les messages approuvés (les meilleurs scores d'abord) et les relances à J+4 et J+10, depuis ta boîte mail,
          aux heures de bureau, avec quelques minutes d'écart entre deux envois. Il lit les réponses et arrête les relances dès qu'un prospect répond.
        </p>
      </div>

      {!st.smtp && (
        <div className="notice">
          Boîte d'envoi non configurée. Dans <span className="mono">.env</span> : <span className="mono">SMTP_HOST</span>, <span className="mono">SMTP_USER</span>, <span className="mono">SMTP_PASS</span> (mot de passe d'application),
          et pour lire les réponses <span className="mono">IMAP_HOST</span>. Voir le README.
        </div>
      )}
      {st.pausedReason && <div className="notice">En pause : {st.pausedReason}</div>}
      {st.dryRun && <div className="notice info">Mode test : chaque e-mail arrive dans ta boîte ({st.from}) avec le destinataire prévu dans l'objet. Aucun prospect ne reçoit rien. À désactiver dans Réglages.</div>}
      {st.boites?.length > 1 && (
        <div className="notice info">
          Deux boîtes : les nouvelles conversations partent de <b>{st.boites.find((b) => b.nouvelles)?.adresse}</b>.
          {' '}Celles commencées avec {st.boites.filter((b) => !b.nouvelles).map((b) => b.adresse).join(', ')} s'y terminent (relances, réponses), et le QG lit les réponses dans les deux.
          {st.rampeSk ? ` Boîte neuve en montée en charge : ${st.rampeSk.envoyes} e-mail${st.rampeSk.envoyes > 1 ? 's' : ''} sur ${st.rampeSk.plafond} aujourd'hui (+2 par jour d'envoi).` : ''}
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
              {st.running && (st.inWindow ? (next != null ? `prochain envoi dans ~${next} min` : '') : 'hors heures de bureau : reprise demain matin')}
            </span>
          </div>
          <div className="row">
            <button className="btn" disabled={!!busy || !st.smtp} onClick={() => act('test', '/autopilot/test-email', (r) => `E-mail de test envoyé à ${r.to}`)}>{busy === 'test' ? <Spinner /> : null}Tester la boîte</button>
            {st.imap && <button className="btn" disabled={!!busy} onClick={() => act('inbox', '/autopilot/inbox', (r) => `${r.replies} réponse(s), ${r.bounces} erreur(s)`)}>{busy === 'inbox' ? <Spinner /> : null}Lire les réponses</button>}
            {st.running
              ? <button className="btn danger" onClick={() => act('stop', '/autopilot/stop', 'Autopilote arrêté')}>Arrêter</button>
              : <button className="btn primary" disabled={!st.smtp} onClick={() => act('start', '/autopilot/start', 'Autopilote démarré')}>Démarrer</button>}
          </div>
        </div>
      </div>

      <div className="grid g4">
        <Stat label={`Nouveaux e-mails aujourd'hui (plafond ${st.emailCap})`} value={st.premiersToday ?? st.sentToday} tone="copper" />
        <Stat label={`Relances aujourd'hui (plafond ${st.relanceCap ?? '—'})`} value={st.relancesToday ?? '—'} />
        <Stat label={`SMS aujourd'hui (plafond ${st.smsCap})`} value={st.sms ? st.smsToday : '—'} />
        <Stat label="Réponses lues" value={st.imap ? (st.lastInbox ? fmtTime(st.lastInbox) : '…') : 'IMAP non branché'} />
        <Stat label="Dernier envoi" value={st.lastAction ? st.lastAction.nom : '—'} />
      </div>
      {st.file && st.file.enAttente > 0 && (
        <p className="small">
          <b>File d'attente :</b> {st.file.enAttente} message{st.file.enAttente > 1 ? 's' : ''} prêt{st.file.enAttente > 1 ? 's' : ''} à partir, soit environ {st.file.jours} jour{st.file.jours > 1 ? 's' : ''} d'envoi
          {st.file.parJour < st.emailCap ? ` (à peu près ${st.file.parJour} nouveaux messages par jour, le temps de la montée en charge)` : ''}.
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
            <button className="btn" disabled={!!busy || !testTo.includes('@')} onClick={() => act('exemple', '/autopilot/test-email', (r) => `Message de « ${r.nom} » envoyé en exemple à ${r.to}`, { to: testTo.trim(), exemple: true })}>{busy === 'exemple' ? <Spinner /> : null}Envoyer un vrai message</button>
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
