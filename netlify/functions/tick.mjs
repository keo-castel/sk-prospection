// Tâche planifiée : toutes les 5 minutes, les jours ouvrés entre 6 h et 19 h 59 UTC
// (7 h–21 h à Paris en hiver, 8 h–22 h en été). Ne réveille le worker en arrière-plan
// que s'il y a du travail : chaque réveil inutile consomme des crédits Netlify.
import { workerSecret } from '../lib/auth.mjs';
import { needsWorker } from '../../server/autopilot.js';

export default async (req, context) => {
  const reason = await needsWorker().catch((err) => `vérification impossible (${err.message})`);
  if (!reason) return;
  const siteUrl = context?.site?.url || process.env.URL;
  const res = await fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } });
  console.log(`worker (${reason}) : ${res.status}`);
};

export const config = { schedule: '*/5 6-19 * * 1-5' };
