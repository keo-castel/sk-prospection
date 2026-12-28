// Tâche planifiée : toutes les 5 minutes, les jours ouvrés entre 6 h et 19 h 59 UTC
// (7 h–21 h à Paris en hiver, 8 h–22 h en été). Ne réveille le worker en arrière-plan
// que s'il y a du travail : chaque réveil inutile consomme des crédits Netlify.
import { workerSecret } from '../lib/auth.mjs';
import { needsWorker, routines, noterPassage, noterReveil } from '../../server/autopilot.js';

export default async (req, context) => {
  const siteUrl = context?.site?.url || process.env.URL;
  // Trace de passage : le veilleur externe (/api/public/sante) prévient si la tâche planifiée ne tourne plus.
  await noterPassage().catch((err) => console.error('veille :', err.message));
  // Le worker d'abord : si les routines sont longues (relectures d'Inès) et que la fonction est coupée à sa limite
  // de temps, les envois et la relève du courrier ne sont plus retardés.
  const reason = await needsWorker().catch((err) => `vérification impossible (${err.message})`);
  if (reason) {
    // Réveil noté avant l'appel : si le worker ne finit jamais, on le voit (alerte et veilleur externe).
    await noterReveil().catch((err) => console.error('veille :', err.message));
    await fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } })
      .then((res) => console.log(`worker (${reason}) : ${res.status}`))
      .catch((err) => console.error(`worker (${reason}) : ${err.message}`));
  }
  // Factures d'abonnement et ronde de la superviseure : faites ici sans réveiller le worker.
  await routines({ baseUrl: siteUrl }).catch((err) => console.error('routines :', err.message));
};

export const config = { schedule: '*/5 6-19 * * 1-5' };
