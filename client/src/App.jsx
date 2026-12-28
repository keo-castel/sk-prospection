import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import Home from './pages/Home.jsx';
import Office from './pages/Office.jsx';
import Hunt from './pages/Hunt.jsx';
import Review from './pages/Review.jsx';
import LinkedIn from './pages/LinkedIn.jsx';
import Calls from './pages/Calls.jsx';
import Tracker from './pages/Tracker.jsx';
import Autopilot from './pages/Autopilot.jsx';
import Visits from './pages/Visits.jsx';
import Results from './pages/Results.jsx';
import Closing from './pages/Closing.jsx';
import Gestion from './pages/Gestion.jsx';
import Marche from './pages/Marche.jsx';
import Appels from './pages/Appels.jsx';
import Comptes from './pages/Comptes.jsx';
import Projets from './pages/Projets.jsx';
import Com from './pages/Com.jsx';
import Ines from './pages/Ines.jsx';
import Settings from './pages/Settings.jsx';

// 19 pages rangées en rubriques : une ligne de rubriques, puis les pages de la rubrique ouverte.
// Les identifiants de page restent ceux d'avant (#review, #hunt…) : les liens et go('…') ne changent pas.
const SECTIONS = [
  { id: 'accueil', label: 'Accueil', pages: [['home', 'Accueil']] },
  { id: 'equipe', label: 'Équipe', pages: [
    ['office', 'Bureau', (s) => (s?.hunt.running ? '●' : null)],
    ['ines', 'Inès', (s) => s?.ines?.questions || null],
  ] },
  { id: 'prospection', label: 'Prospection', pages: [
    ['hunt', 'Chasse', (s) => (s?.hunt.running ? '…' : null)],
    ['review', 'À valider', (s) => s?.stats.aValider],
    ['linkedin', 'LinkedIn', (s) => s?.stats.linkedinAInviter],
    ['calls', 'À appeler', (s) => s?.stats.aAppeler],
    ['visits', 'À visiter'],
    ['tracker', 'Suivi', (s) => s?.stats.repondus || null],
    ['autopilot', 'Autopilote', (s) => (s?.autopilot.running ? 'ON' : null)],
    ['results', 'Résultats'],
  ] },
  { id: 'ventes', label: 'Ventes', pages: [
    ['appels', 'Appels', (s) => (s?.appels ? (s.appels.sansBrief + s.appels.aAnalyser) || null : null)],
    ['comptes', 'Comptes'],
    ['closing', 'Closing'],
  ] },
  { id: 'clients', label: 'Clients', pages: [
    ['gestion', 'Gestion'],
    ['projets', 'Projets', (s) => (s?.projets ? (s.projets.aLancer + s.projets.aRelire) || null : null)],
  ] },
  { id: 'marketing', label: 'Marketing', pages: [
    ['com', 'Communication', (s) => s?.communication?.aRelire || null],
    ['marche', 'Marché'],
  ] },
];
const PAGES = { home: Home, office: Office, ines: Ines, hunt: Hunt, review: Review, linkedin: LinkedIn, calls: Calls, visits: Visits, tracker: Tracker, autopilot: Autopilot, results: Results, appels: Appels, comptes: Comptes, closing: Closing, gestion: Gestion, projets: Projets, com: Com, marche: Marche, settings: Settings };
const sectionOf = (page) => SECTIONS.find((sec) => sec.pages.some(([id]) => id === page)) || null;
// #prospection (rubrique) ouvre sa première page ; un identifiant inconnu ramène à l'accueil.
const pageFromHash = () => {
  const h = location.hash.slice(1);
  if (PAGES[h]) return h;
  return SECTIONS.find((sec) => sec.id === h)?.pages[0][0] || 'home';
};
// Dernière page ouverte dans chaque rubrique (on y revient en cliquant la rubrique).
const DERNIERES = 'qg-dernieres-pages';
const lireDernieres = () => { try { return JSON.parse(sessionStorage.getItem(DERNIERES)) || {}; } catch { return {}; } };
const vide = (b) => b === null || b === undefined || b === 0 || b === false || b === '';

export default function App({ user, onLogout }) {
  const [tab, setTab] = useState(pageFromHash);
  const [dernieres, setDernieres] = useState(lireDernieres);
  const [status, setStatus] = useState(null);
  const [rules, setRules] = useState(null);
  const [toast, setToast] = useState(null);

  // notify(message, erreur, action) : action = { label, run } affiche un bouton dans le message (« Annuler »…).
  const notify = useCallback((msg, err = false, action = null) => {
    const id = Date.now() + Math.random();
    setToast({ id, msg, err, action });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), action ? 8000 : err ? 6000 : 2800);
  }, []);

  const [apiError, setApiError] = useState(null);
  const refresh = useCallback(() => api.get('/status').then((s) => { setStatus(s); setApiError(null); }).catch((e) => setApiError(e.message)), []);

  useEffect(() => {
    api.get('/rules').then(setRules).catch((e) => setApiError(e.message));
    refresh();
    // Onglet caché : on n'interroge plus le serveur (chaque appel consomme du quota) ; on rattrape au retour.
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 12000);
    const retour = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', retour);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', retour); };
  }, [refresh]);

  const go = (id) => {
    const page = PAGES[id] ? id : SECTIONS.find((sec) => sec.id === id)?.pages[0][0] || 'home';
    setTab(page);
    history.replaceState(null, '', `#${page}`);
  };
  // Mémorise la page ouverte dans sa rubrique, quelle que soit la façon d'y arriver (clic, lien, adresse).
  useEffect(() => {
    if (location.hash.slice(1) !== tab) history.replaceState(null, '', `#${tab}`);
    const sec = sectionOf(tab);
    if (!sec) return;
    setDernieres((d) => {
      if (d[sec.id] === tab) return d;
      const n = { ...d, [sec.id]: tab };
      try { sessionStorage.setItem(DERNIERES, JSON.stringify(n)); } catch { /* navigation privée */ }
      return n;
    });
  }, [tab]);
  useEffect(() => {
    const onHash = () => setTab(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // Sur téléphone, les lignes d'onglets défilent : l'onglet ouvert reste visible.
  useEffect(() => {
    document.querySelectorAll('.nav .on, .subnav .on').forEach((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }));
  }, [tab]);
  const section = sectionOf(tab);
  const Page = PAGES[tab] || Home;
  const ctx = { status, rules, refresh, notify, go };
  const ap = status?.autopilot;

  return (
    <div className="shell">
      <header className="topbar">
        <a className="logo" href="#home" onClick={(e) => { e.preventDefault(); go('home'); }}>
          <img src="/sk-mark.png" alt="SK Automation" />
          <span>Le QG</span>
        </a>
        {status && (
          <div className="health">
            <span className="pill"><span className={`dot ${ap?.running ? 'on' : ''}`} /> Autopilote {ap?.running ? (ap.dryRun ? 'en test' : 'actif') : 'arrêté'}</span>
            <span className="pill"><span className={`dot ${status.ai.configured ? 'on' : 'off'}`} /> IA {status.ai.label}</span>
            <span className="pill"><span className={`dot ${ap?.smtp ? 'on' : 'off'}`} /> E-mail</span>
            {status.coutIA && <PastilleCout c={status.coutIA} onClick={() => go('settings')} />}
          </div>
        )}
        <div className="topbar-actions">
          <button className={`btn sm ghost ${tab === 'settings' ? 'on' : ''}`} aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>Réglages</button>
          {user && <button className="btn sm ghost" title={user.email} onClick={onLogout}>Déconnexion</button>}
        </div>
      </header>
      <nav className="nav" aria-label="Rubriques">
        {SECTIONS.map((sec) => {
          const actif = section?.id === sec.id;
          const alerte = !actif && sec.pages.some(([, , badge]) => !vide(badge?.(status)));
          return (
            <button key={sec.id} className={actif ? 'on' : ''} aria-current={actif ? 'true' : undefined} onClick={() => go(dernieres[sec.id] || sec.pages[0][0])}>
              {sec.label}
              {alerte ? <span className="nav-dot" aria-label="quelque chose à voir" /> : null}
            </button>
          );
        })}
      </nav>
      {section && section.pages.length > 1 && (
        <nav className="subnav" aria-label={`Pages : ${section.label}`}>
          {section.pages.map(([id, label, badge]) => {
            const b = badge?.(status);
            return (
              <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
                {label}
                {!vide(b) ? <span className="count">{b}</span> : null}
              </button>
            );
          })}
        </nav>
      )}
      {apiError && <div className="notice" style={{ marginTop: 20 }}>{apiError}</div>}
      {rules && (
        <main className="page">
          <Page {...ctx} />
        </main>
      )}
      <div className="footer-line">
        <span>BTP · Immobilier · PME</span>
        <span>Sites web · CRM · Automatisations</span>
      </div>
      {toast && (
        <div className={`toast ${toast.err ? 'err' : ''}`} role="status">
          {toast.msg}
          {toast.action && <button className="btn sm toast-action" onClick={() => { const a = toast.action; setToast(null); a.run(); }}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  );
}

// Coût de l'IA du mois face au budget, toujours visible : orange à 80 %, rouge une fois le budget atteint.
function PastilleCout({ c, onClick }) {
  const part = c.budget ? c.mois / c.budget : 0;
  const ton = !c.budget ? '' : part >= 1 ? 'red' : part >= 0.8 ? 'amber' : '';
  const montant = `${c.mois.toFixed(2).replace('.', ',')} $`;
  return (
    <button type="button" className={`pill ${ton}`} onClick={onClick} style={{ cursor: 'pointer', fontFamily: 'inherit' }}
      title="Coût de l'IA ce mois-ci, calculé par le QG. Détail et budget dans Réglages.">
      IA ce mois : {montant}{c.budget ? ` / ${c.budget} $` : ''}
    </button>
  );
}
