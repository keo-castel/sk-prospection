import { accessToken } from './supabase.js';

async function headers(json) {
  const h = json ? { 'Content-Type': 'application/json' } : {};
  const token = await accessToken();
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function call(method, url, body) {
  const res = await fetch(`/api${url}`, { method, headers: await headers(!!body), body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  // data : détails utiles à l'écran (ex. un refus du validateur qu'on peut lever).
  if (!res.ok) throw Object.assign(new Error(data.error || (res.status === 429 ? "Trop de demandes d'affilée : attends une minute, puis réessaie" : `Erreur ${res.status}`)), { data });
  return data;
}

// Téléchargement d'un fichier de l'API (l'en-tête de connexion ne passe pas par un simple lien).
export async function download(url) {
  const res = await fetch(`/api${url}`, { headers: await headers(false) });
  if (!res.ok) throw new Error(`Erreur ${res.status}`);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'export.csv';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export const api = {
  get: (url) => call('GET', url),
  post: (url, body = {}) => call('POST', url, body),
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

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '—');
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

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
