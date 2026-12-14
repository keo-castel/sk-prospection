import React from 'react';
import { Stat } from '../ui.jsx';

export default function Home({ status, go }) {
  if (!status) return null;
  const s = status.stats;
  const ap = status.autopilot;
  const todo = [];
  if (!status.ai.configured) todo.push(['Ajouter une clé IA dans .env (ANTHROPIC_API_KEY ou GEMINI_API_KEY) pour des messages personnalisés. Sans IA, l\'outil utilise ses modèles.', 'settings']);
  if (!ap.smtp) todo.push(["Brancher la boîte d'envoi (SMTP_HOST, SMTP_USER, SMTP_PASS dans .env) : sans elle, rien ne part.", 'autopilot']);
  if (!ap.imap && ap.smtp) todo.push(['Brancher la lecture des réponses (IMAP_HOST) : les relances s\'arrêtent alors seules quand un prospect répond.', 'autopilot']);
  if (!status.search.configured) todo.push(['Ajouter TAVILY_API_KEY (gratuit) pour retrouver les sites et les profils LinkedIn des dirigeants.', 'settings']);
  if (ap.smtp && !ap.running) todo.push(["Démarrer l'autopilote : les messages approuvés partiront seuls, aux heures de bureau.", 'autopilot']);

  return (
    <div className="stack" style={{ gap: 28 }}>
      <div>
        <p className="eyebrow">SK Automation : Le QG</p>
        <h1 className="display">Trouver les entreprises <em>qui ont besoin de nous</em>.</h1>
        <p className="lede">
          L'outil cherche des entreprises du BTP, de l'immobilier et des PME dans l'annuaire officiel, analyse leur site,
          repère ce qui leur manque (site, CRM, automatisations), écrit un message personnalisé et l'envoie tout seul par e-mail, avec les relances.
          LinkedIn et les appels sont préparés pour toi.
        </p>
      </div>

      {todo.length > 0 && (
        <div className="card">
          <p className="eyebrow">Pour démarrer</p>
          <div className="stack" style={{ gap: 8 }}>
            {todo.map(([t, tab]) => (
              <div key={t} className="row between">
                <span>{t}</span>
                <button className="btn sm" onClick={() => go(tab)}>Ouvrir</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid g4">
        <Stat label="Entreprises analysées" value={s.total} />
        <Stat label="Messages envoyés" value={s.envoyes} tone="copper" />
        <Stat label="Réponses" value={s.repondus} tone="green" />
        <Stat label="RDV, devis, signés" value={s.rdv} tone="green" />
      </div>

      <div className="grid g3">
        <button className="card raised" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('review')}>
          <p className="eyebrow">À valider</p>
          <b style={{ fontSize: 28 }}>{s.aValider}</b>
          <p className="small">Messages que le validateur n'a pas pu approuver seul.</p>
        </button>
        <button className="card raised" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('linkedin')}>
          <p className="eyebrow">LinkedIn du jour</p>
          <b style={{ fontSize: 28 }}>{s.linkedinInvitesAujourdhui}<span className="small"> / {s.linkedinAInviter + s.linkedinInvitesAujourdhui} prêtes</span></b>
          <p className="small">Invitations rédigées : copier, coller, envoyer.</p>
        </button>
        <button className="card raised" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('calls')}>
          <p className="eyebrow">À appeler</p>
          <b style={{ fontSize: 28 }}>{s.aAppeler}</b>
          <p className="small">Entreprises sans e-mail : script d'appel prêt.</p>
        </button>
      </div>

      <div className="card">
        <div className="row between">
          <div>
            <p className="eyebrow">Autopilote</p>
            <div>
              {ap.running ? (ap.dryRun ? 'En marche, en mode test.' : 'En marche.') : 'Arrêté.'} {ap.premiersToday ?? ap.sentToday} / {ap.emailCap} nouveaux e-mails et {ap.relancesToday ?? 0} / {ap.relanceCap ?? '–'} relances aujourd'hui
              {ap.inWindow ? '' : ' · hors heures de bureau'}. {s.approuves} message(s) en file, {s.relancesDues} relance(s) due(s).
            </div>
          </div>
          <button className="btn" onClick={() => go('autopilot')}>Voir</button>
        </div>
      </div>
    </div>
  );
}
