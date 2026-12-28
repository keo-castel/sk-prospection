// Connexion (version en ligne). En local, sans VITE_SUPABASE_URL, l'outil s'ouvre directement.
import { createClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const authEnabled = /^https:\/\/[^\s/]+$/.test(url) && !!key;
export const supabase = authEnabled ? createClient(url, key) : null;

// Longueur demandée pour un nouveau mot de passe (les anciens, plus courts, permettent toujours de se connecter).
export const MDP_MIN = 12;
const MESSAGES = [
  [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
  [/email not confirmed/i, "E-mail pas encore confirmé : clique sur le lien reçu par e-mail."],
  [/user already registered|already been registered/i, 'Un compte existe déjà avec cet e-mail : connecte-toi.'],
  [/password should be at least/i, `Mot de passe trop court (${MDP_MIN} caractères au moins).`],
  [/weak.?password|password is known|easy to guess|pwned/i, 'Mot de passe trop facile à deviner : choisis-en un autre.'],
  [/rate limit|too many requests|security purposes/i, 'Trop de tentatives. Attends une minute.'],
  [/failed to fetch|networkerror|load failed/i, 'Impossible de joindre Supabase : vérifie VITE_SUPABASE_URL.'],
];
export const friendly = (err) => {
  const msg = err?.message || String(err || '');
  return MESSAGES.find(([re]) => re.test(msg))?.[1] || msg;
};

export async function accessToken() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}
