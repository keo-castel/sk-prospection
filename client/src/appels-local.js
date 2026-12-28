// Ce que le téléphone garde pour les appels : le brouillon de note de chaque fiche, la séance du jour (qui a été
// appelé, qui a été passé) et les comptes rendus pas encore enregistrés. Un résultat noté n'est jamais perdu : sans
// réseau, il attend ici et part tout seul dès que la connexion revient.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const lire = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
const ecrire = (cle, v) => { try { if (v === null) localStorage.removeItem(cle); else localStorage.setItem(cle, JSON.stringify(v)); } catch { /* navigation privée : rien n'est gardé, l'écran marche quand même */ } };

// ---------- Brouillons, un par fiche ----------
const BROUILLON = 'qg-appel-brouillon:';
export const lireBrouillon = (id) => lire(BROUILLON + id, {});
export const garderBrouillon = (id, patch) => {
  const b = { ...lireBrouillon(id), ...patch, le: Date.now() };
  // Rien d'écrit : rien à garder.
  ecrire(BROUILLON + id, b.notes || b.appele || b.mail ? b : null);
};
export const effacerBrouillon = (id) => ecrire(BROUILLON + id, null);
export function purgerBrouillons(jours = 30) {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(BROUILLON) && Date.now() - (lire(k, {}).le || 0) > jours * 86400_000) localStorage.removeItem(k);
  } catch { /* navigation privée */ }
}

// ---------- Séance du jour ----------
const SEANCE = 'qg-appels-seance';
const jour = () => new Date().toLocaleDateString('fr-CA');
export function lireSeance() {
  const s = lire(SEANCE, null);
  return s?.jour === jour() ? s : { jour: jour(), faits: [], passes: [], courant: null };
}
export const garderSeance = (s) => ecrire(SEANCE, s);

// ---------- Comptes rendus à envoyer ----------
const ENVOIS = 'qg-appels-a-envoyer';
export const lireEnvois = () => lire(ENVOIS, []);

// apres(envoi, fiche) : rappelé quand le serveur a enregistré un compte rendu.
export function useEnvois(apres) {
  const [attente, setAttente] = useState(lireEnvois);
  const rappel = useRef(apres);
  rappel.current = apres;
  const travail = useRef(null); // envoi en cours : { cle, promesse }
  const maj = useCallback((fn) => { const l = fn(lireEnvois()); ecrire(ENVOIS, l.length ? l : null); setAttente(l); }, []);

  const vider = useCallback(() => {
    if (travail.current) return travail.current.promesse;
    const t = { cle: null };
    travail.current = t;
    t.promesse = (async () => {
      for (let e = lireEnvois().find((x) => !x.refus); e; e = lireEnvois().find((x) => !x.refus)) {
        t.cle = e.cle;
        try {
          const r = await api.post(`/prospects/${e.id}/appel`, { ...e.corps, cle: e.cle, fait_le: e.fait_le }, { delai: 20000 });
          maj((l) => l.filter((x) => x.cle !== e.cle));
          rappel.current?.(e, r);
        } catch (err) {
          // Réseau ou serveur en panne : on garde et on réessaiera. Vrai refus (date impossible…) : à toi de voir.
          maj((l) => l.map((x) => (x.cle === e.cle ? { ...x, essais: (x.essais || 0) + 1, ...(err.reessayer ? {} : { refus: err.message }) } : x)));
          if (err.reessayer) break;
        }
      }
    })().finally(() => { travail.current = null; });
    return t.promesse;
  }, [maj]);

  const ajouter = useCallback((e) => { maj((l) => [...l, e]); vider(); }, [maj, vider]);

  const annuler = useCallback(async (e) => {
    if (travail.current?.cle === e.cle) await travail.current.promesse;
    const encore = lireEnvois().find((x) => x.cle === e.cle);
    if (encore) maj((l) => l.filter((x) => x.cle !== e.cle));
    if (encore && !encore.essais) return null; // jamais parti
    try { return await api.post(`/prospects/${e.id}/appel/annuler`, { cle: e.cle }); } catch (err) {
      if (encore) return null; // l'envoi n'était pas arrivé : rien à défaire
      throw err;
    }
  }, [maj]);

  const oublier = useCallback((cle) => maj((l) => l.filter((x) => x.cle !== cle)), [maj]);

  // Nouvel essai au retour du réseau, au retour sur la page, et toutes les 20 secondes tant qu'il reste quelque chose.
  const reste = attente.some((x) => !x.refus);
  useEffect(() => {
    if (!reste) return undefined;
    const essai = () => { if (!document.hidden) vider(); };
    essai();
    const t = setInterval(essai, 20000);
    window.addEventListener('online', essai);
    document.addEventListener('visibilitychange', essai);
    return () => { clearInterval(t); window.removeEventListener('online', essai); document.removeEventListener('visibilitychange', essai); };
  }, [reste, vider]);

  return { attente, ajouter, annuler, oublier, vider };
}

export const nouvelleCle = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
