// Fonction en arrière-plan (15 minutes max) : un tour d'autopilote puis la file de la chasse.
// Appelée par la tâche planifiée (tick) et par l'API quand une chasse démarre. Protégée par un secret.
import { tick, noterWorker } from '../../server/autopilot.js';
import { workerSecret } from '../lib/auth.mjs';

export default async (req, context) => {
  if (req.headers.get('x-worker-secret') !== workerSecret()) return new Response('Interdit', { status: 403 });
  try {
    await tick({ deadline: Date.now() + 14 * 60_000, jobs: true, baseUrl: context?.site?.url || process.env.URL });
    await noterWorker();
  } catch (err) {
    console.error('worker :', err);
    await noterWorker(err.message).catch(() => {});
  }
};

export const config = { background: true };
