// Passage commun entre une requête Netlify et les routes du QG (server/api.js), pour les deux fonctions : api.mjs
// (l'équipe, avec compte) et public.mjs (liens privés des clients et prospects, sans compte).
import { handle, setKicker } from '../../server/api.js';
import { requireUser, json, workerSecret } from './auth.mjs';

// Corps d'une demande publique : une signature dessinée pèse au plus 400 Ko, le reste quelques lignes.
export const CORPS_PUBLIC_MAX = 1_000_000;
const PUBLIQUE = /^\/api\/public(?:\/|$)/;

async function lireCorps(req, publique) {
  if (['GET', 'HEAD'].includes(req.method)) return {};
  const trop = () => Object.assign(new Error('Demande trop lourde'), { status: 413 });
  if (publique && +(req.headers.get('content-length') || 0) > CORPS_PUBLIC_MAX) throw trop();
  const texte = await req.text();
  if (publique && texte.length > CORPS_PUBLIC_MAX) throw trop();
  try { return JSON.parse(texte); } catch { return {}; /* corps vide */ }
}

export async function traiter(req, context) {
  const url = new URL(req.url);
  // Pages du client (lire et signer un devis, consulter une facture, aperçu) : accès par lien privé, sans compte.
  const publique = PUBLIQUE.test(url.pathname);
  let body;
  try {
    if (!publique) await requireUser(req);
    body = await lireCorps(req, publique);
  } catch (err) {
    return json(err.status || 401, { error: err.message });
  }
  const siteUrl = context?.site?.url || process.env.URL;
  // Chasse lancée : la fonction en arrière-plan prend le relais (jusqu'à 15 minutes).
  setKicker(() => fetch(`${siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } }));
  const out = await handle({
    method: req.method,
    path: url.pathname.replace(/^\/api/, '') || '/',
    query: Object.fromEntries(url.searchParams),
    body,
    meta: { ip: context?.ip || null, userAgent: req.headers.get('user-agent') || '' },
  });
  if (out.text != null) return new Response(out.text, { status: out.status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...out.headers } });
  return json(out.status, out.json, out.headers);
}
