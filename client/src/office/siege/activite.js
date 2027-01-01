// Ce que l'équipe fait en ce moment, lu dans le journal réel des agents. Rien n'est inventé : sans événement, on le dit.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

export const OCCUPE_MS = 45_000; // après sa dernière action, un agent reste « au travail » ce temps-là

// Toutes les 15 secondes tant qu'il se passe quelque chose ; toutes les 45 quand l'équipe ne fait rien depuis 5 minutes.
export const rythme = (derniere, now) => (now - new Date(derniere || 0).getTime() < 5 * 60_000 ? 1 : 3);

// Lecture légère pour l'accueil (le Bureau a déjà la sienne, plus rapide). Onglet caché : on n'interroge plus le serveur.
export function useActivite(periode = 15_000) {
  const [events, setEvents] = useState([]);
  const [state, setState] = useState({});
  const [now, setNow] = useState(Date.now());
  const dernier = useRef(0); const recent = useRef(null); const passage = useRef(0);
  useEffect(() => {
    let fini = false;
    const lire = async () => {
      setNow(Date.now());
      if (document.hidden) return;
      try {
        const r = await api.get(`/activity${dernier.current ? `?after=${dernier.current}` : ''}`);
        if (fini) return;
        setState({ autopilot: r.autopilot, hunt: r.hunt, projets: r.projets });
        const neufs = r.events.filter((e) => !dernier.current || (e.id || 0) > dernier.current);
        if (neufs.length) {
          dernier.current = Math.max(dernier.current, ...neufs.map((e) => e.id || 0));
          recent.current = neufs[0].date;
          setEvents((avant) => [...neufs, ...avant].slice(0, 200));
        }
        setNow(Date.now());
      } catch { /* hors ligne : on réessaie au prochain tour */ }
    };
    lire();
    const t = setInterval(() => { passage.current += 1; if (passage.current % rythme(recent.current, Date.now()) === 0) lire(); else setNow(Date.now()); }, periode);
    document.addEventListener('visibilitychange', lire);
    return () => { fini = true; clearInterval(t); document.removeEventListener('visibilitychange', lire); };
  }, [periode]);
  return { events, state, now };
}

// Où en est un agent : sa dernière action (les événements arrivent du plus récent au plus ancien) et s'il y est encore.
export function etatDe(id, { events, state, now }) {
  const e = events.find((x) => x.agent === id);
  const occupe = (!!e && now - new Date(e.date).getTime() < OCCUPE_MS) || (id === 'developpeur' && state?.projets?.enCours > 0);
  return { occupe, msg: e?.msg || null, date: e?.date || null };
}

export function depuis(iso, now) {
  const min = Math.floor(Math.max(0, now - new Date(iso)) / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  if (min < 24 * 60) return `il y a ${Math.floor(min / 60)} h`;
  return `le ${new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
}
