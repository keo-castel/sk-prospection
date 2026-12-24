// Vérification d'une adresse e-mail juste avant le premier envoi, avec les quotas gratuits de deux services :
// Hunter (HUNTER_API_KEY, 100 vérifications par mois) puis ZeroBounce (ZEROBOUNCE_API_KEY, 100 par mois).
// Seules les adresses douteuses sont vérifiées (contact@, commercial@…) : les adresses perso (Gmail, Orange…) et les
// prénom.nom@ ne sont jamais revenues en erreur, elles partent sans vérification pour garder les quotas.
// Sans clé, ou quand les deux quotas du mois sont épuisés, l'e-mail part comme avant : on ne paie jamais rien.
// Le résultat est gardé sur la fiche pour ne jamais vérifier deux fois la même adresse.

const SERVICES = [
  { id: 'hunter', label: 'Hunter', env: 'HUNTER_API_KEY' },
  { id: 'zerobounce', label: 'ZeroBounce', env: 'ZEROBOUNCE_API_KEY' },
];
const servicesBranches = () => SERVICES.filter((s) => process.env[s.env]);
export const verificationActive = () => servicesBranches().length > 0;
export const servicesVerification = () => servicesBranches().map(({ id, label }) => ({ id, label }));

const PERSO = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|orange|wanadoo|free|sfr|neuf|laposte|bbox|numericable|club-internet|gmx|protonmail|proton)\./i;
// Adresse sûre : boîte perso (le patron la lit) ou prénom.nom@ (une personne, trouvée sur le site).
export function adresseSure(email) {
  const [local = '', domaine = ''] = String(email).toLowerCase().split('@');
  if (PERSO.test(domaine)) return true;
  return /^[a-zà-ÿ]{2,}[.\-_][a-zà-ÿ]{2,}$/.test(local);
}

// Quota du mois épuisé (ou clé refusée) : on passe au service suivant. Retenu jusqu'au 1er du mois suivant.
const epuises = new Map();
const moisCourant = () => new Date().toISOString().slice(0, 7);
const estEpuise = (id) => epuises.get(id) === moisCourant();
export function oublierQuotas() { epuises.clear(); }
class QuotaEpuise extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function hunter(email, key) {
  const url = `https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(email)}`;
  for (let essai = 0; essai < 3; essai++) {
    const res = await fetch(url, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(30000) });
    if (res.status === 202) { await sleep(4000); continue; } // vérification en cours : on redemande
    if (res.status === 222) return { resultat: 'smtp_injoignable', verdict: 'incertain' };
    if (res.status === 429 || res.status === 401) throw new QuotaEpuise(res.status === 401 ? 'clé refusée' : 'quota du mois épuisé');
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.data?.status) throw new Error(`répond ${res.status}`);
    const s = j.data.status;
    return { resultat: s, verdict: ['valid', 'webmail'].includes(s) ? 'ok' : ['invalid', 'disposable'].includes(s) ? 'invalide' : 'incertain' };
  }
  return { resultat: 'en_cours', verdict: 'incertain' };
}

async function zerobounce(email, key) {
  const url = `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&ip_address=&timeout=20`;
  const res = await fetch(url, { signal: AbortSignal.timeout(40000) });
  const j = await res.json().catch(() => ({}));
  if (j.error || !j.status) {
    if (/credit|api key/i.test(j.error || '')) throw new QuotaEpuise(/credit/i.test(j.error) ? 'quota du mois épuisé' : 'clé refusée');
    throw new Error(`répond ${res.status}`);
  }
  // « do_not_mail » couvre aussi les adresses de rôle (contact@) : seules les jetables/toxiques sont écartées.
  const s = j.status;
  const invalide = ['invalid', 'spamtrap', 'abuse'].includes(s) || (s === 'do_not_mail' && ['disposable', 'toxic'].includes(j.sub_status));
  return { resultat: j.sub_status ? `${s}/${j.sub_status}` : s, verdict: s === 'valid' ? 'ok' : invalide ? 'invalide' : 'incertain' };
}
const APPELS = { hunter, zerobounce };

// Renvoie { email, service, resultat, verdict, at }, ou null quand aucun service n'a pu répondre
// (pas de clé, quotas épuisés, panne) : l'appelant envoie alors comme avant. Les messages ne contiennent jamais de clé.
export async function verifierEmail(email, { log = async () => {} } = {}) {
  for (const s of servicesBranches()) {
    if (estEpuise(s.id)) continue;
    try {
      const r = await APPELS[s.id](email, process.env[s.env]);
      return { email: String(email).toLowerCase(), service: s.id, ...r, at: new Date().toISOString() };
    } catch (err) {
      if (err instanceof QuotaEpuise) { epuises.set(s.id, moisCourant()); await log(`Vérification ${s.label} : ${err.message}, je passe au service suivant`); }
      else await log(`Vérification ${s.label} indisponible (${err.message})`);
    }
  }
  return null;
}

// Pour « Tester les connexions » : la clé est-elle acceptée, et combien de vérifications reste-t-il ce mois-ci ?
export async function soldeVerification(id) {
  const key = process.env[SERVICES.find((s) => s.id === id).env];
  if (id === 'hunter') {
    const res = await fetch('https://api.hunter.io/v2/account', { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(15000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.data) throw new Error(`clé refusée ou service indisponible (${res.status})`);
    const v = j.data.requests?.verifications;
    return v ? `clé acceptée · ${v.remaining} vérifications restantes ce mois-ci` : 'clé acceptée';
  }
  const res = await fetch(`https://api.zerobounce.net/v2/getcredits?api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
  const j = await res.json().catch(() => ({}));
  const n = Number(j.Credits);
  if (!res.ok || !Number.isFinite(n) || n < 0) throw new Error('clé refusée ou service indisponible');
  return `clé acceptée · ${n} vérifications restantes`;
}
