import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Chargement } from './ui.jsx';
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
import { SECTIONS } from './rubriques.js';
import { RAISONS, panne, tourVoulue, useMode } from './mode.js';
import { defilerA } from './cadre.js';
import Secours from './Secours.jsx';
import { noterVisite } from './absence.js';
import { FenetreRecherche, useRaccourci } from './Recherche.jsx';

// Chargée à part : la version simple ne porte pas le poids de la tour.
const Immeuble = lazy(() => import('./office/siege/Immeuble.jsx'));

const PAGES = { home: Home, office: Office, ines: Ines, hunt: Hunt, review: Review, linkedin: LinkedIn, calls: Calls, visits: Visits, tracker: Tracker, autopilot: Autopilot, results: Results, appels: Appels, comptes: Comptes, closing: Closing, gestion: Gestion, projets: Projets, com: Com, marche: Marche, settings: Settings,
  jour: Home }; // la liste du jour : c'est l'accueil de la version simple, et une page comme une autre dans la tour
const sectionOf = (page) => SECTIONS.find((sec) => sec.pages.some(([id]) => id === page)) || null;
// L'adresse dit où l'on est : #tracker, ou #tracker/<fiche> pour une fiche ouverte. #prospection (rubrique) ouvre sa
// première page ; un identifiant inconnu ramène à l'accueil.
const lireAdresse = () => {
  const [h, ...reste] = location.hash.slice(1).split('/');
  if (PAGES[h]) { let detail = null; try { detail = decodeURIComponent(reste.join('/')) || null; } catch { /* adresse abîmée */ } return { page: h, detail }; }
  return { page: SECTIONS.find((sec) => sec.id === h)?.pages[0][0] || 'home', detail: null };
};
const ecrireAdresse = ({ page, detail }) => `#${page}${detail ? `/${encodeURIComponent(detail)}` : ''}`;
// Dernière page ouverte dans chaque rubrique (on y revient en cliquant la rubrique).
const DERNIERES = 'qg-dernieres-pages';
const lireDernieres = () => { try { return JSON.parse(sessionStorage.getItem(DERNIERES)) || {}; } catch { return {}; } };
const vide = (b) => b === null || b === undefined || b === 0 || b === false || b === '';

export default function App({ user, onLogout }) {
  const [{ page: demandee, detail }, setRoute] = useState(lireAdresse);
  const mode = useMode();
  const tab = !mode.tour && demandee === 'jour' ? 'home' : demandee;
  // Taille réelle de la liste d'appels, dès qu'une page l'a lue ; au bout d'une demi-heure, on revient au compte du statut.
  const [nbAppels, setNb] = useState(null);
  const perime = useRef(null);
  const setNbAppels = useCallback((n) => { setNb(n); clearTimeout(perime.current); perime.current = setTimeout(() => setNb(null), 1800_000); }, []);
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
  const enChasse = useRef(false);
  const refresh = useCallback(() => { if (!document.hidden) noterVisite(); return api.get('/status').then((s) => { enChasse.current = !!s.hunt?.running; setStatus(s); setApiError(null); }).catch(setApiError); }, []);
  const lireRegles = useCallback(() => api.get('/rules').then((r) => { setRules(r); setApiError(null); }).catch(setApiError), []);

  useEffect(() => {
    lireRegles();
    refresh();
    // Onglet caché : on n'interroge plus le serveur (chaque appel consomme du quota) ; on rattrape au retour. Une chasse
    // en cours se suit de près ; le reste du temps, une fois par demi-minute suffit (chaque action relit déjà l'état).
    let passage = 0;
    const t = setInterval(() => { passage += 1; if (!document.hidden && (enChasse.current || passage % 3 === 0)) refresh(); }, 10_000);
    const retour = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', retour);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', retour); };
  }, [refresh, lireRegles]);

  // go('tracker') change de page, go('tracker', id) y ouvre une fiche. Chaque pas est gardé dans l'historique : le bouton
  // Retour du téléphone revient à l'écran d'avant au lieu de quitter le QG. retour : bouton « ← » d'une page, qui recule
  // vraiment quand l'écran d'avant est celui visé.
  const go = useCallback((id, fiche = null, { replace = false, retour = false } = {}) => {
    const route = { page: PAGES[id] ? id : SECTIONS.find((sec) => sec.id === id)?.pages[0][0] || 'home', detail: fiche };
    const adresse = ecrireAdresse(route);
    if (retour && history.state?.avant === adresse) { history.back(); return; }
    if (location.hash !== adresse) history[replace || retour ? 'replaceState' : 'pushState'](replace || retour ? history.state : { avant: ecrireAdresse(lireAdresse()) }, '', adresse);
    setRoute((r) => (r.page === route.page && r.detail === route.detail ? r : route));
    if (!replace && !retour) defilerA(0);
  }, []);
  // Mémorise la page ouverte dans sa rubrique, quelle que soit la façon d'y arriver (clic, lien, adresse).
  useEffect(() => {
    if (lireAdresse().page !== tab || !PAGES[location.hash.slice(1).split('/')[0]]) history.replaceState(null, '', `#${tab}`);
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
    const suivre = () => setRoute((r) => { const n = lireAdresse(); return n.page === r.page && n.detail === r.detail ? r : n; });
    window.addEventListener('hashchange', suivre);
    window.addEventListener('popstate', suivre);
    return () => { window.removeEventListener('hashchange', suivre); window.removeEventListener('popstate', suivre); };
  }, []);
  // Sur téléphone, les lignes d'onglets défilent : l'onglet ouvert reste visible.
  useEffect(() => {
    document.querySelectorAll('.nav .on, .subnav .on').forEach((el) => el.scrollIntoView({ block: 'nearest', inline: 'center' }));
  }, [tab, !!status]); // eslint-disable-line react-hooks/exhaustive-deps -- les compteurs élargissent la ligne quand ils arrivent
  const section = sectionOf(tab);

  // La tour peine ou plante : la version simple prend le relais. Demandée à la main, elle reste, et on propose le relais.
  const { choisir, relais } = mode;
  const revenir = useCallback((raison) => { if (raison === 'reseau') location.reload(); else choisir(true); }, [choisir]);
  const lent = useCallback((raison) => {
    if (raison === 'lent' && tourVoulue()) { notify('La tour rame un peu sur cet appareil.', false, { label: 'Version simple', run: () => relais('lent') }); return; }
    relais(raison);
    notify(`Te voilà en version simple : ${RAISONS[raison]}.`, false, { label: 'Revenir à la tour', run: () => revenir(raison) });
  }, [relais, revenir, notify]);
  const [cherche, setCherche] = useState(false); // la tour a sa propre recherche, dans l'annuaire
  useRaccourci(() => { if (!mode.tour) setCherche(true); });
  const Page = PAGES[tab] || Home;
  const ctx = { status, rules, refresh, notify, go, detail, setNbAppels };
  const ap = status?.autopilot;

  const voyants = status && (
    <div className="health">
      <span className="pill"><span className={`dot ${ap?.running ? 'on' : ''}`} /> Autopilote {ap?.running ? (ap.dryRun ? 'en test' : 'actif') : 'arrêté'}</span>
      <span className="pill"><span className={`dot ${status.ai.configured ? 'on' : 'off'}`} /> IA {status.ai.label}</span>
      <span className="pill"><span className={`dot ${ap?.smtp ? 'on' : 'off'}`} /> E-mail</span>
      {status.coutIA && <PastilleCout c={status.coutIA} onClick={() => go('settings')} />}
    </div>
  );
  const coupure = apiError && rules && <div className="notice row between" role="alert"><span>{apiError.message}</span><button className="btn sm" onClick={refresh}>Réessayer</button></div>;
  const contenu = (props) => (rules ? <Page {...ctx} {...props} /> : <Chargement erreur={apiError} onRetry={() => Promise.all([lireRegles(), refresh()])} quoi="le QG" />);
  const message = toast && (
    <div className={`toast ${toast.err ? 'err' : ''}`} role="status">
      {toast.msg}
      {toast.action && <button className="btn sm toast-action" onClick={() => { const a = toast.action; setToast(null); a.run(); }}>{toast.action.label}</button>}
    </div>
  );

  if (mode.tour) {
    return (
      <>
        <Secours surErreur={(e) => lent(panne(e))}>
          <Suspense fallback={<div className="immeuble" />}>
            <Immeuble tab={tab} detail={detail} status={status} nbAppels={nbAppels} setNbAppels={setNbAppels} go={go} simple={() => choisir(false)} lent={lent} onLogout={user ? onLogout : null} voyants={voyants}>
              {(accueil) => <>{coupure}{contenu(accueil ? { accueil } : null)}</>}
            </Immeuble>
          </Suspense>
        </Secours>
        {message}
      </>
    );
  }

  return (
    <div className={`shell${rules ? ` page-${tab}${tab === 'tracker' && detail ? ' avec-fiche' : ''}` : ''}`}>
      <header className="topbar">
        <a className="logo" href="#home" onClick={(e) => { e.preventDefault(); go('home'); }}>
          <img src="/sk-mark.png" alt="SK Automation" />
          <span>Le QG</span>
        </a>
        {voyants}
        <div className="topbar-actions">
          <button className="btn sm ghost" onClick={() => setCherche(true)}>Chercher</button>
          <button className="btn sm ghost" title={mode.raison ? `Version simple : ${RAISONS[mode.raison]}` : undefined} onClick={() => revenir(mode.raison)}>Voir la tour</button>
          <button className={`btn sm ghost ${tab === 'settings' ? 'on' : ''}`} aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>Réglages</button>
          {user && <button className="btn sm ghost" title={user.email} onClick={onLogout}>Déconnexion</button>}
        </div>
      </header>
      <nav className="nav" aria-label="Rubriques">
        {SECTIONS.map((sec) => {
          const actif = section?.id === sec.id;
          const alerte = !actif && sec.pages.some(([, , badge]) => !vide(badge?.(status, nbAppels)));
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
            const b = badge?.(status, nbAppels);
            return (
              <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
                {label}
                {!vide(b) ? <span className="count">{b}</span> : null}
              </button>
            );
          })}
        </nav>
      )}
      {coupure && <div style={{ marginTop: 20 }}>{coupure}</div>}
      <main className="page">
        {contenu()}
      </main>
      <div className="footer-line">
        <span>BTP · Immobilier · PME</span>
        <span>Sites web · CRM · Automatisations</span>
      </div>
      {cherche && <FenetreRecherche go={go} fermer={() => setCherche(false)} />}
      {message}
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
