// API en ligne : toutes les routes /api/*. Accès réservé aux comptes Supabase dont l'e-mail est dans ALLOWED_EMAILS.
import { handle, setKicker } from '../../server/api.js';
import { requireUser, json, workerSecret } from '../lib/auth.mjs';

export default async (req, context) => {
  const url = new URL(req.url);
  // Pages du client (lire et signer un devis, consulter une facture) : accès par lien privé, sans compte.
  const isPublic = url.pathname.startsWith('/api/public/');
  if (!isPublic) {
    try {
      await requireUser(req);
    } catch (err) {
      return json(err.status || 401, { error: err.message });
    }
  }
  const siteUrl = context?.site?.url || process.env.URL;
  // Chasse lancée : la fonction en arrière-plan prend le relais (jusqu'à 15 minutes).
  setKicker(() => fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } }));
  let body = {};
  if (!['GET', 'HEAD'].includes(req.method)) {
    try { body = await req.json(); } catch { /* corps vide */ }
  }
  const out = await handle({
    method: req.method,
    path: url.pathname.replace(/^\/api/, '') || '/',
    query: Object.fromEntries(url.searchParams),
    body,
    meta: { ip: context?.ip || null, userAgent: req.headers.get('user-agent') || '' },
  });
  if (out.text != null) return new Response(out.text, { status: out.status, headers: out.headers });
  return json(out.status, out.json);
};

export const config = { path: '/api/*' };
