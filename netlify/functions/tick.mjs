// Tâche planifiée : toutes les 5 minutes, réveille la fonction en arrière-plan (envois, relances, réponses, chasse).
import { workerSecret } from '../lib/auth.mjs';

export default async (req, context) => {
  const siteUrl = context?.site?.url || process.env.URL;
  const res = await fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } });
  console.log(`worker : ${res.status}`);
};

export const config = { schedule: '*/5 * * * *' };
