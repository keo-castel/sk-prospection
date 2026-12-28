// API en ligne de l'équipe : toutes les routes /api/*, sauf /api/public/* (public.mjs). Accès réservé aux comptes
// Supabase dont l'e-mail est dans ALLOWED_EMAILS.
import { traiter } from '../lib/passerelle.mjs';

export default (req, context) => traiter(req, context);

// Limite par adresse IP, appliquée par Netlify avant la fonction (valeurs écrites en dur : Netlify les lit sans
// exécuter le code). Un onglet ouvert fait environ 120 demandes en trois minutes : une douzaine d'onglets passent.
export const config = {
  path: '/api/*',
  excludedPath: '/api/public/*',
  rateLimit: { windowSize: 180, windowLimit: 1500, aggregateBy: ['ip', 'domain'] },
};
