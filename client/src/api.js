import { accessToken } from './supabase.js';

async function headers(json) {
  const h = json ? { 'Content-Type': 'application/json' } : {};
  const token = await accessToken();
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

// Une erreur se dit toujours en français simple. detail : le message brut, pour qui doit réparer. reessayer : la panne
// vient du réseau ou du serveur, la même demande peut marcher plus tard.
const francais = (t) => /[éèêàâçùûîô«]|\b(?:le|la|les|des|une|pas|est|dans|pour)\b/i.test(t || '');
const panne = (message, detail, plus = {}) => Object.assign(new Error(message), { detail, reessayer: true, ...plus });
function erreurDe(status, data) {
  const brut = data.error || '';
  if (status === 401 || status === 408 || status === 429) return panne(status === 429 ? 'Trop de demandes à la fois. Réessaie dans une minute.' : status === 401 ? brut || 'Ta connexion a expiré : reconnecte-toi.' : 'Le serveur ne répond pas. Réessaie dans une minute.', brut, { status, data });
  if (status >= 500) return panne(francais(brut) ? brut : status === 500 ? 'Le serveur a eu un problème. Réessaie dans un instant.' : 'Le serveur ne répond pas. Réessaie dans une minute.', brut || `Erreur ${status}`, { status, data });
  // data : détails utiles à l'écran (ex. un refus du contrôle qu'on peut lever).
  return Object.assign(new Error(brut || 'Demande refusée par le serveur'), { status, data });
}

// delai : au bout de ce temps (en ms) sans réponse, on arrête d'attendre.
async function call(method, url, body, { delai } = {}) {
  let res;
  try {
    res = await fetch(`/api${url}`, { method, headers: await headers(!!body), body: body ? JSON.stringify(body) : undefined, ...(delai && AbortSignal.timeout ? { signal: AbortSignal.timeout(delai) } : {}) });
  } catch (err) {
    throw panne('Pas de connexion : vérifie ton réseau, puis réessaie.', err.message);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw erreurDe(res.status, data);
  return data;
}

// Téléchargement d'un fichier de l'API (l'en-tête de connexion ne passe pas par un simple lien).
export async function download(url) {
  const res = await fetch(`/api${url}`, { headers: await headers(false) }).catch((err) => { throw panne('Pas de connexion : vérifie ton réseau, puis réessaie.', err.message); });
  if (!res.ok) throw erreurDe(res.status, await res.json().catch(() => ({})));
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'export.csv';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export const api = {
  get: (url, options) => call('GET', url, undefined, options),
  post: (url, body = {}, options) => call('POST', url, body, options),
  patch: (url, body) => call('PATCH', url, body),
  put: (url, body) => call('PUT', url, body),
  del: (url) => call('DELETE', url),
};

export const STATUT_LABELS = {
  a_valider: 'À valider',
  a_appeler: 'À appeler',
  approuve: 'Approuvé · part bientôt',
  envoye: 'Envoyé',
  relance: 'Relancé',
  repondu: 'A répondu',
  rdv: 'RDV pris',
  devis: 'Devis envoyé',
  signe: 'Signé',
  refuse: 'Pas intéressé',
  stop: 'Stop',
  ecarte: 'Écarté',
  erreur: 'Erreur',
};

export const STATUT_TONE = {
  a_valider: 'amber', a_appeler: 'amber', approuve: 'copper', envoye: 'line', relance: 'line', repondu: 'green', rdv: 'green',
  devis: 'green', signe: 'green', refuse: 'red', stop: 'line', ecarte: 'red', erreur: 'red',
};

export const CANAL_LABELS = { email: 'E-mail', sms: 'SMS', appel: 'Appel' };
export const TEMP_LABELS = { chaud: 'Chaud', tiede: 'Tiède', froid: 'Froid' };

// Début d'un texte, coupé entre deux mots.
export const couper = (t, n) => { const x = String(t || '').replace(/\s+/g, ' ').trim(); if (x.length <= n) return x; const i = x.lastIndexOf(' ', n); return `${x.slice(0, i > 0 ? i : n)}…`; };

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '');
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

// Même règle que le serveur (server/rules.js, adresseValide) : on prévient pendant la saisie.
export const adresseValide = (e) => /^[^\s@,;:<>()"']+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[a-z]{2,}$/iu.test(String(e || '').trim()) && !/\.\.|\.@|^\./.test(String(e).trim());

export const RESULTAT_LABELS = { rdv: 'RDV pris', rappeler: 'à rappeler', injoignable: 'pas joint', email: 'e-mail envoyé', mauvais_numero: 'mauvais numéro', pas_interesse: 'pas intéressé' };

// Historique : les anciennes lignes citent le nom interne du statut (« Statut → repondu »).
export const lireAction = (t) => String(t || '')
  .replace(/Statut → (\w+)/g, (_, s) => `Statut : ${STATUT_LABELS[s] || s}`)
  .replace(/retour à « (\w+) »/g, (_, s) => `retour à « ${STATUT_LABELS[s] || s} »`)
  .replace(/\bvalidateur\b/g, 'contrôle')
  .replace(/ — /g, ' : ');

// « Annuler » après Stop, Refusé ou Écarté : la fiche reprend son statut d'avant (rien à proposer si elle était déjà
// arrêtée, par exemple Stop puis Refusé).
export const annulerStatut = (r, notify, apres) => (!r.statut_avant || ['stop', 'refuse', 'ecarte'].includes(r.statut_avant) ? null : {
  label: 'Annuler',
  run: async () => {
    try {
      const fiche = await api.post(`/prospects/${r.id}/retablir`, { statut: r.statut_avant, retirer_opposition: !!r.opposition_ajoutee });
      notify('Annulé : la fiche a repris son statut');
      apres?.(fiche);
    } catch (e) { notify(e.message, true); }
  },
});
