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
import Closing from './pages/Closing.jsx';
import Gestion from './pages/Gestion.jsx';
import Marche from './pages/Marche.jsx';
import Appels from './pages/Appels.jsx';
import Comptes from './pages/Comptes.jsx';
import Projets from './pages/Projets.jsx';
import Com from './pages/Com.jsx';
import Ines from './pages/Ines.jsx';
import Settings from './pages/Settings.jsx';

const TABS = [
  ['home', 'Accueil'],
  ['office', 'Bureau', (s) => (s?.hunt.running ? '●' : null)],
  ['ines', 'Inès', (s) => s?.ines?.questions || null],
  ['hunt', 'Chasse', (s) => (s?.hunt.running ? '…' : null)],
  ['review', 'À valider', (s) => s?.stats.aValider],
  ['linkedin', 'LinkedIn', (s) => s?.stats.linkedinAInviter],
  ['calls', 'À appeler', (s) => s?.stats.aAppeler],
  ['tracker', 'Suivi', (s) => s?.stats.repondus || null],
  ['autopilot', 'Autopilote', (s) => (s?.autopilot.running ? 'ON' : null)],
  ['appels', 'Appels', (s) => (s?.appels ? (s.appels.sansBrief + s.appels.aAnalyser) || null : null)],
  ['closing', 'Closing'],
  ['comptes', 'Comptes'],
  ['projets', 'Projets', (s) => (s?.projets ? (s.projets.aLancer + s.projets.aRelire) || null : null)],
  ['com', 'Com', (s) => s?.communication?.aRelire || null],
  ['marche', 'Marché'],
  ['gestion', 'Gestion'],
  ['settings', 'Réglages'],
];

export default function App({ user, onLogout }) {
  const [tab, setTab] = useState(() => location.hash.slice(1) || 'home');
  const [status, setStatus] = useState(null);
  const [rules, setRules] = useState(null);
  const [toast, setToast] = useState(null);

  const notify = useCallback((msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), err ? 6000 : 2800);
  }, []);

  const [apiError, setApiError] = useState(null);
  const refresh = useCallback(() => api.get('/status').then((s) => { setStatus(s); setApiError(null); }).catch((e) => setApiError(e.message)), []);

  useEffect(() => {
    api.get('/rules').then(setRules).catch((e) => setApiError(e.message));
    refresh();
    const t = setInterval(refresh, 8000);
    return () => clearInterval(t);
  }, [refresh]);

  const go = (id) => {
    setTab(id);
    history.replaceState(null, '', `#${id}`);
  };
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
          </div>
        )}
        {user && <button className="btn sm ghost" title={user.email} onClick={onLogout}>Déconnexion</button>}
      </header>
      <nav className="nav">
        {TABS.map(([id, label, badge]) => {
          const b = badge?.(status);
          return (
            <button key={id} className={tab === id ? 'on' : ''} onClick={() => go(id)}>
              {label}
              {b ? <span className="count">{b}</span> : null}
            </button>
          );
        })}
      </nav>
      {apiError && <div className="notice" style={{ marginTop: 20 }}>{apiError}</div>}
      {rules && (
        <main className="page">
          {tab === 'home' && <Home {...ctx} />}
          {tab === 'office' && <Office {...ctx} />}
          {tab === 'ines' && <Ines {...ctx} />}
          {tab === 'hunt' && <Hunt {...ctx} />}
          {tab === 'review' && <Review {...ctx} />}
          {tab === 'linkedin' && <LinkedIn {...ctx} />}
          {tab === 'calls' && <Calls {...ctx} />}
          {tab === 'tracker' && <Tracker {...ctx} />}
          {tab === 'autopilot' && <Autopilot {...ctx} />}
          {tab === 'closing' && <Closing {...ctx} />}
          {tab === 'appels' && <Appels {...ctx} />}
          {tab === 'comptes' && <Comptes {...ctx} />}
          {tab === 'projets' && <Projets {...ctx} />}
          {tab === 'com' && <Com {...ctx} />}
          {tab === 'gestion' && <Gestion {...ctx} />}
          {tab === 'marche' && <Marche {...ctx} />}
          {tab === 'settings' && <Settings {...ctx} />}
        </main>
      )}
      <div className="footer-line">
        <span>BTP · Immobilier · PME</span>
        <span>Sites web · CRM · Automatisations</span>
      </div>
      {toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}
    </div>
  );
}
