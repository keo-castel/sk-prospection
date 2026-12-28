export const euro = (n) => `${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
export const dateFr = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');
export const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Le jour à l'heure de Paris, comme sur les documents.
export const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const nomMois = (mois) => new Date(`${mois}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export const STATUTS_DOC = {
  brouillon: ['Brouillon', 'line'],
  envoye: ['Envoyé, en attente de signature', 'amber'],
  expire: ['Expiré, à renvoyer', 'red'],
  signe: ['Signé', 'green'],
  refuse: ['Refusé', 'red'],
  emise: ['Émise, en attente de paiement', 'amber'],
  en_retard: ['En retard', 'red'],
  payee: ['Payée', 'green'],
  annulee: ['Annulée par un avoir', 'line'],
  a_rembourser: ['À rembourser', 'red'],
  rembourse: ['Remboursé', 'green'],
  avoir_emis: ['Avoir émis', 'line'],
};
export const KINDS = { acompte: "Facture d'acompte", solde: 'Facture de solde', mensuelle: "Facture d'abonnement", libre: 'Facture', avoir: 'Avoir' };
export const MODES_PAIEMENT = { virement: 'Virement', cheque: 'Chèque', especes: 'Espèces', carte: 'Carte', prelevement: 'Prélèvement', autre: 'Autre' };
