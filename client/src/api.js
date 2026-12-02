async function call(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

export const api = {
  get: (url) => call('GET', url),
  post: (url, body = {}) => call('POST', url, body),
  patch: (url, body) => call('PATCH', url, body),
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
