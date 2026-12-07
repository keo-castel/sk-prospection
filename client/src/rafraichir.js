import { useEffect } from 'react';

// Rafraîchissement automatique d'une page : chaque appel au serveur consomme du quota (Netlify, Supabase).
// Onglet caché : on n'interroge plus le serveur ; on rattrape dès que l'onglet revient au premier plan.
export function useRafraichir(load, ms) {
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, ms);
    const retour = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', retour);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', retour); };
  }, [load, ms]);
}
