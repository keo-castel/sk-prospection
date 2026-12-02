export const euro = (n) => `${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
export const dateFr = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
export const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

export const STATUTS_DOC = {
  brouillon: ['Brouillon', 'line'],
  envoye: ['Envoyé, en attente de signature', 'amber'],
  signe: ['Signé', 'green'],
  refuse: ['Refusé', 'red'],
  emise: ['Émise, en attente de paiement', 'amber'],
  en_retard: ['En retard', 'red'],
  payee: ['Payée', 'green'],
  annulee: ['Annulée', 'line'],
};
export const KINDS = { acompte: "Facture d'acompte", solde: 'Facture de solde', mensuelle: "Facture d'abonnement", libre: 'Facture' };
