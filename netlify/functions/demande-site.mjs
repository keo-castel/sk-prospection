// Reçoit les demandes du formulaire de skautomation.fr (webhook Netlify « submission_created », signé).
// Réglage : la même clé secrète dans la notification du site et dans la variable DEMANDE_SECRET du QG.
import { signatureValide, recevoirDemande } from '../../server/demandes.js';
import { json, workerSecret } from '../lib/auth.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode refusée' });
  const corps = await req.text();
  if (corps.length > 60_000) return json(413, { error: 'Trop long' });
  if (!signatureValide(req.headers.get('x-webhook-signature'), corps, process.env.DEMANDE_SECRET)) return json(403, { error: 'Signature refusée' });
  let payload;
  try { payload = JSON.parse(corps); } catch { return json(400, { error: 'Illisible' }); }
  const r = await recevoirDemande(payload);
  if (r.id) {
    // La suite (registre, analyse du site) se fait en arrière-plan, sans attendre la prochaine tâche planifiée.
    const siteUrl = context?.site?.url || process.env.URL;
    await fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } }).catch(() => {});
  }
  return json(200, { ok: true });
};

export const config = { path: '/hooks/demande-site' };
