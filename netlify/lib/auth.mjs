// Vérifie la session Supabase envoyée par le navigateur et réserve l'accès aux adresses de ALLOWED_EMAILS.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// Réponses de l'API : jamais gardées par un navigateur ou un relais (fiches, devis, signatures), sauf mention contraire.
export const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

let client;
const supabase = () => (client ||= createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }));

const allowed = () => (process.env.ALLOWED_EMAILS || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

// Compte autorisé : adresse dans la liste ET adresse confirmée par e-mail (sinon, quelqu'un pourrait créer un compte
// au nom d'une adresse autorisée qui n'a pas encore le sien).
export const compteAutorise = (user, liste = allowed()) => !!user?.email && !!(user.email_confirmed_at || user.confirmed_at)
  && liste.includes(user.email.toLowerCase());

export async function requireUser(req) {
  if (!allowed().length) throw Object.assign(new Error("ALLOWED_EMAILS n'est pas réglé : ajoute ton adresse e-mail dans les réglages du QG en ligne."), { status: 503 });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw Object.assign(new Error("Tu n'es pas connecté"), { status: 401 });
  const { data, error } = await supabase().auth.getUser(token);
  if (error || !data?.user) throw Object.assign(new Error('Session expirée, reconnecte-toi'), { status: 401 });
  if (!compteAutorise(data.user)) throw Object.assign(new Error("Ce compte n'a pas accès à l'outil"), { status: 403 });
  return data.user;
}

// Secret partagé entre l'API, la tâche planifiée et le worker (dérivé de la clé serveur : rien de plus à régler).
export const workerSecret = () => process.env.WORKER_SECRET
  || crypto.createHash('sha256').update(`skp-worker:${process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`).digest('hex');

// Réveille le travail en arrière-plan : la fonction « worker » du site, ou, sur notre serveur (serveur/index.mjs), la
// machine elle-même (QG_INTERNE) sans repasser par Internet.
export const reveillerWorker = (siteUrl) => fetch(`${process.env.QG_INTERNE || siteUrl}/.netlify/functions/worker`, { method: 'POST', headers: { 'x-worker-secret': workerSecret() } });
