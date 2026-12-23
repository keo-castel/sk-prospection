// Vérification d'une adresse e-mail juste avant le premier envoi (service NeverBounce).
// Une adresse affichée sur un site peut ne plus exister : l'écrire quand même fait revenir le message en erreur et
// abîme la réputation de la boîte d'envoi. Sans clé NEVERBOUNCE_API_KEY, rien n'est vérifié (comportement d'avant).
// Coût : un crédit NeverBounce par adresse ; le résultat est gardé sur la fiche pour ne jamais payer deux fois.

export const verificationActive = () => !!process.env.NEVERBOUNCE_API_KEY;

// valid → ok ; invalid, disposable → invalide (on n'écrit pas) ; catchall, unknown → incertain (on écrit : beaucoup
// de petites entreprises ont un domaine qui accepte tout, et « inconnu » veut dire que le serveur n'a pas répondu).
const VERDICTS = { valid: 'ok', invalid: 'invalide', disposable: 'invalide', catchall: 'incertain', unknown: 'incertain' };

export async function verifierEmail(email, { timeoutS = 15 } = {}) {
  const key = process.env.NEVERBOUNCE_API_KEY;
  if (!key) return null;
  const url = `https://api.neverbounce.com/v4.2/single/check?key=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&timeout=${timeoutS}`;
  const res = await fetch(url, { signal: AbortSignal.timeout((timeoutS + 15) * 1000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.status !== 'success') {
    // Clé refusée, crédits épuisés, service en panne : l'appelant décide (le message d'erreur ne contient jamais la clé).
    throw new Error(`vérification d'adresse impossible (${j.status || res.status}${j.message ? ` : ${j.message}` : ''})`);
  }
  return { email: String(email).toLowerCase(), resultat: j.result, verdict: VERDICTS[j.result] || 'incertain', at: new Date().toISOString() };
}

// Pour « Tester les connexions » : la clé est-elle acceptée, et combien de vérifications reste-t-il ?
export async function soldeVerification() {
  const key = process.env.NEVERBOUNCE_API_KEY;
  const res = await fetch(`https://api.neverbounce.com/v4.2/account/info?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.status !== 'success') throw new Error(`clé refusée ou service indisponible (${j.status || res.status})`);
  const c = j.credits_info || {};
  const reste = (Number(c.paid_credits_remaining) || 0) + (Number(c.free_credits_remaining) || 0);
  return `clé acceptée · ${reste} vérification${reste > 1 ? 's' : ''} restante${reste > 1 ? 's' : ''}`;
}
